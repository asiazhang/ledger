use rusqlite::Connection;

use ledger_accounts::AccountType;
use ledger_accounts::balance::list_account_balances_with_visibility;
use ledger_infra::db::query::{FromRow, query_all};
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::Result;
use ledger_transaction::amount;

use super::model::FinancialFreedomOverview;

const SAFE_WITHDRAWAL_RATE: f64 = 0.03;

pub(crate) struct CurrencyTotals {
    pub currency_code: String,
    pub total_cents: i64,
}

impl FromRow for CurrencyTotals {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(CurrencyTotals {
            currency_code: row.get(0)?,
            total_cents: row.get(1)?,
        })
    }
}

pub(crate) const HOLDINGS_VISIBLE_FACET: &str = "FROM v_holdings h \
     JOIN accounts a ON a.id = h.account_id \
     WHERE a.is_deleted=0 AND a.is_hidden=0";

pub(crate) fn sum_currency_totals_to_native(
    conn: &Connection,
    native_currency: &str,
    groups: &[CurrencyTotals],
) -> Result<i64> {
    let mut sum = 0i64;
    for g in groups {
        sum += amount::convert_to_currency_current(
            conn,
            g.total_cents,
            &g.currency_code,
            native_currency,
        )?;
    }
    Ok(sum)
}

pub fn query_investable_assets_cash_leg_cents(conn: &Connection) -> Result<i64> {
    let native_currency = amount::default_currency_code(conn)?;
    let mut by_currency: std::collections::BTreeMap<String, i64> =
        std::collections::BTreeMap::new();
    for ab in list_account_balances_with_visibility(conn, false)? {
        if ab.account.kind == AccountType::Investment {
            *by_currency.entry(ab.account.currency_code).or_insert(0) += ab.balance_cents;
        }
    }
    let groups: Vec<CurrencyTotals> = by_currency
        .into_iter()
        .map(|(currency_code, total_cents)| CurrencyTotals {
            currency_code,
            total_cents,
        })
        .collect();
    sum_currency_totals_to_native(conn, &native_currency, &groups)
}

pub(crate) fn sum_holdings_facet_column_cents(conn: &Connection, column: &str) -> Result<i64> {
    let native_currency = amount::default_currency_code(conn)?;
    let sql = format!(
        "SELECT a.currency_code, SUM(h.{column}) {HOLDINGS_VISIBLE_FACET} \
         AND h.{column} IS NOT NULL GROUP BY a.currency_code ORDER BY a.currency_code"
    );
    let groups: Vec<CurrencyTotals> = query_all(conn, &sql, [])?;
    sum_currency_totals_to_native(conn, &native_currency, &groups)
}

pub struct AccountHoldingsMarketValue {
    pub market_value_cents: i64,
    pub unpriced_count: i64,
}

pub fn query_account_holdings_market_value(
    conn: &Connection,
    account_id: &str,
) -> Result<AccountHoldingsMarketValue> {
    let mut stmt =
        conn.prepare("SELECT market_value_cents FROM v_holdings WHERE account_id = ?1")?;
    let rows = stmt.query_map([account_id], |row| row.get::<_, Option<i64>>(0))?;
    let mut market_value_cents = 0i64;
    let mut unpriced_count = 0i64;
    for row in rows {
        match row? {
            Some(cents) => market_value_cents += cents,
            None => unpriced_count += 1,
        }
    }
    Ok(AccountHoldingsMarketValue {
        market_value_cents,
        unpriced_count,
    })
}

pub fn count_visible_unpriced_holdings(conn: &Connection) -> Result<i64> {
    let sql = format!("SELECT COUNT(*) {HOLDINGS_VISIBLE_FACET} AND h.market_value_cents IS NULL");
    conn.query_row(&sql, [], |r| r.get(0)).map_err(Into::into)
}

pub fn query_investable_assets_holdings_leg_cents(conn: &Connection) -> Result<i64> {
    sum_holdings_facet_column_cents(conn, "market_value_cents")
}

pub fn query_investable_assets_cents(conn: &Connection) -> Result<i64> {
    Ok(query_investable_assets_cash_leg_cents(conn)?
        + query_investable_assets_holdings_leg_cents(conn)?)
}

pub fn query_financial_freedom(conn: &Connection) -> Result<FinancialFreedomOverview> {
    ensure_transaction(conn, || {
        let numerator_cents = query_investable_assets_cents(conn)?;

        let denominator_cents = ledger_budget::annual_budget_total_cents(conn)?;

        let (ratio, coverage_years) = if denominator_cents == 0 {
            (0.0, 0.0)
        } else {
            (
                round1(
                    numerator_cents as f64 * SAFE_WITHDRAWAL_RATE / denominator_cents as f64
                        * 100.0,
                ),
                round1(numerator_cents as f64 / denominator_cents as f64),
            )
        };

        Ok(FinancialFreedomOverview {
            ratio,
            numerator_cents,
            denominator_cents,
            coverage_years,
            native_currency: amount::default_currency_code(conn)?,
        })
    })
}

fn round1(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}
