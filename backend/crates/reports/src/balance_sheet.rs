use std::collections::HashMap;

use chrono::NaiveDate;
use rusqlite::Connection;

use crate::model::{
    BalanceSheetAccountItem, BalanceSheetBucket, BalanceSheetBucketKey,
    BalanceSheetPhysicalAssetItem, BalanceSheetReport, BalanceSheetSide,
};
use ledger_accounts::balance::list_account_balances_with_visibility;
use ledger_dashboard::{DashboardOverview, read_dashboard_overview};
use ledger_infra::db::query::{FromRow, query_all};
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::{AppError, Result};
use ledger_investment::staleness::beijing_today;
use ledger_physical_asset::list_physical_assets;
use ledger_transaction::amount;

const BUCKET_ORDER: &[(BalanceSheetBucketKey, BalanceSheetSide)] = &[
    (BalanceSheetBucketKey::Cash, BalanceSheetSide::Asset),
    (BalanceSheetBucketKey::Bank, BalanceSheetSide::Asset),
    (BalanceSheetBucketKey::Ewallet, BalanceSheetSide::Asset),
    (BalanceSheetBucketKey::Investment, BalanceSheetSide::Asset),
    (BalanceSheetBucketKey::Receivable, BalanceSheetSide::Asset),
    (BalanceSheetBucketKey::Other, BalanceSheetSide::Asset),
    (
        BalanceSheetBucketKey::PhysicalAsset,
        BalanceSheetSide::Asset,
    ),
    (BalanceSheetBucketKey::Credit, BalanceSheetSide::Liability),
    (BalanceSheetBucketKey::Debt, BalanceSheetSide::Liability),
];

struct HoldingRow {
    account_id: String,
    account_name: String,
    account_type: String,
    currency_code: String,
    is_archived: bool,
    is_hidden: bool,
    market_value_cents: Option<i64>,
}

impl FromRow for HoldingRow {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(HoldingRow {
            account_id: row.get(0)?,
            account_name: row.get(1)?,
            account_type: row.get(2)?,
            currency_code: row.get(3)?,
            is_archived: row.get::<_, i64>(4)? != 0,
            is_hidden: row.get::<_, i64>(5)? != 0,
            market_value_cents: row.get(6)?,
        })
    }
}

struct HoldingAgg {
    account_name: String,
    account_type: String,
    currency_code: String,
    is_archived: bool,
    is_hidden: bool,
    native_value_cents: i64,
    unpriced_count: i64,
}

fn bucket_index(account_type: &str) -> usize {
    match account_type {
        "cash" => 0,
        "bank" => 1,
        "ewallet" => 2,
        "investment" => 3,
        "receivable" => 4,
        "credit" => 7,
        "debt" => 8,
        _ => 5,
    }
}

pub fn balance_sheet_report(conn: &Connection) -> Result<BalanceSheetReport> {
    ensure_transaction(conn, || {
        let overview = read_dashboard_overview(conn)?;
        balance_sheet_within_tx(conn, &overview, beijing_today())
    })
}

pub(crate) fn balance_sheet_within_tx(
    conn: &Connection,
    overview: &DashboardOverview,
    as_of: NaiveDate,
) -> Result<BalanceSheetReport> {
    let mut buckets: Vec<BalanceSheetBucket> = BUCKET_ORDER
        .iter()
        .map(|&(key, side)| BalanceSheetBucket {
            key,
            side,
            total_native_cents: 0,
            accounts: Vec::new(),
            physical_assets: Vec::new(),
        })
        .collect();

    let holding_rows: Vec<HoldingRow> = query_all(
        conn,
        "SELECT h.account_id, a.name, a.type, a.currency_code, a.is_archived, a.is_hidden, \
                h.market_value_cents \
         FROM v_holdings h JOIN accounts a ON a.id = h.account_id \
         ORDER BY a.created_at, a.id",
        [],
    )?;

    let mut holdings_by_account: HashMap<String, HoldingAgg> = HashMap::new();
    let mut holdings_sum = 0i64;
    let mut unpriced_holding_count = 0i64;
    for row in holding_rows {
        let entry = holdings_by_account
            .entry(row.account_id)
            .or_insert_with(|| HoldingAgg {
                account_name: row.account_name,
                account_type: row.account_type,
                currency_code: row.currency_code.clone(),
                is_archived: row.is_archived,
                is_hidden: row.is_hidden,
                native_value_cents: 0,
                unpriced_count: 0,
            });
        match row.market_value_cents {
            Some(mv) => {
                let native = amount::convert_to_native_current(conn, mv, &row.currency_code)?;
                entry.native_value_cents += native;
                holdings_sum += native;
            }
            None => {
                entry.unpriced_count += 1;
                unpriced_holding_count += 1;
            }
        }
    }

    let mut accounts_sum = 0i64;
    for ab in list_account_balances_with_visibility(conn, false)? {
        let native_balance_cents =
            amount::convert_to_native_current(conn, ab.balance_cents, &ab.account.currency_code)?;
        let (holdings_native_cents, account_unpriced) = holdings_by_account
            .remove(&ab.account.id)
            .map_or((0, 0), |h| (h.native_value_cents, h.unpriced_count));
        let total_native_cents = native_balance_cents + holdings_native_cents;
        let account_type = ab.account.kind.to_string();
        let idx = bucket_index(&account_type);
        buckets[idx].total_native_cents += total_native_cents;
        buckets[idx].accounts.push(BalanceSheetAccountItem {
            account_id: ab.account.id,
            account_name: ab.account.name,
            account_type,
            currency_code: ab.account.currency_code,
            balance_cents: ab.balance_cents,
            native_balance_cents,
            holdings_native_cents,
            total_native_cents,
            is_archived: ab.account.is_archived,
            is_hidden: false,
            unpriced_holding_count: account_unpriced,
        });
        accounts_sum += native_balance_cents;
    }

    let mut hidden_holdings_native_cents = 0i64;
    let mut hidden_entries: Vec<(String, HoldingAgg)> = holdings_by_account.into_iter().collect();
    hidden_entries.sort_by(|a, b| a.0.cmp(&b.0));
    for (account_id, agg) in hidden_entries {
        if agg.native_value_cents == 0 && agg.unpriced_count == 0 {
            continue;
        }
        buckets[3].total_native_cents += agg.native_value_cents;
        buckets[3].accounts.push(BalanceSheetAccountItem {
            account_id,
            account_name: agg.account_name,
            account_type: agg.account_type,
            currency_code: agg.currency_code,
            balance_cents: 0,
            native_balance_cents: 0,
            holdings_native_cents: agg.native_value_cents,
            total_native_cents: agg.native_value_cents,
            is_archived: agg.is_archived,
            is_hidden: agg.is_hidden,
            unpriced_holding_count: agg.unpriced_count,
        });
        hidden_holdings_native_cents += agg.native_value_cents;
    }

    let physical_list = list_physical_assets(conn, None)?;
    let mut physical_sum = 0i64;
    for asset in physical_list.assets {
        let Some(native_valuation_cents) = asset.current_valuation_native_cents else {
            continue;
        };
        buckets[6].total_native_cents += native_valuation_cents;
        buckets[6]
            .physical_assets
            .push(BalanceSheetPhysicalAssetItem {
                asset_id: asset.id,
                name: asset.name,
                currency_code: asset.current_valuation_currency_code,
                valuation_cents: asset.current_valuation_cents,
                valuation_date: asset.current_valuation_date,
                native_valuation_cents,
            });
        physical_sum += native_valuation_cents;
    }

    let total_assets_cents: i64 = buckets
        .iter()
        .filter(|b| b.side == BalanceSheetSide::Asset)
        .map(|b| b.total_native_cents)
        .sum();
    let liability_signed_cents: i64 = buckets
        .iter()
        .filter(|b| b.side == BalanceSheetSide::Liability)
        .map(|b| b.total_native_cents)
        .sum();
    let total_liabilities_cents = -liability_signed_cents;
    let breakdown_net_worth = total_assets_cents - total_liabilities_cents;

    if accounts_sum != overview.accounts_balance_cents
        || holdings_sum != overview.holdings_market_value_cents
        || physical_sum != overview.physical_assets_value_cents
        || breakdown_net_worth != overview.net_worth_cents
    {
        return Err(AppError::codedp(
            "reports.balance-sheet-mismatch",
            format!(
                "资产负债表拆解合计（{breakdown_net_worth}）与首页净资产（{}）不一致",
                overview.net_worth_cents
            ),
            &[
                &breakdown_net_worth.to_string(),
                &overview.net_worth_cents.to_string(),
            ],
        ));
    }

    Ok(BalanceSheetReport {
        native_currency: overview.native_currency.clone(),
        as_of_date: as_of.format("%Y-%m-%d").to_string(),
        total_assets_cents,
        total_liabilities_cents,
        net_worth_cents: overview.net_worth_cents,
        accounts_balance_cents: overview.accounts_balance_cents,
        holdings_market_value_cents: overview.holdings_market_value_cents,
        physical_assets_value_cents: overview.physical_assets_value_cents,
        hidden_holdings_native_cents,
        unpriced_holding_count,
        buckets,
    })
}
