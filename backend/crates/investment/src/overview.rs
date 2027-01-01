use rusqlite::Connection;

use ledger_accounts::AccountType;
use ledger_accounts::balance::list_accounts_with_visibility;
use ledger_infra::db::query::query_all;
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::Result;
use ledger_transaction::amount;

use super::financial_freedom::{
    CurrencyTotals, HOLDINGS_VISIBLE_FACET, query_investable_assets_cash_leg_cents,
    sum_currency_totals_to_native,
};
use super::model::InvestmentOverview;

pub fn query_investment_overview(conn: &Connection) -> Result<InvestmentOverview> {
    ensure_transaction(conn, || {
        let native_currency = amount::default_currency_code(conn)?;
        let investment_cash_cents = query_investable_assets_cash_leg_cents(conn)?;
        let (holdings_market_value_cents, unrealized_pnl_cents, missing_price_holding_count) =
            query_holdings_facet_summary(conn, &native_currency)?;
        let realized_pnl_cents = query_realized_pnl_cents(conn, &native_currency)?;
        let dividend_total_cents = query_dividend_total_cents(conn, &native_currency)?;

        Ok(InvestmentOverview {
            native_currency,
            investable_assets_cents: investment_cash_cents + holdings_market_value_cents,
            investment_cash_cents,
            total_market_value_cents: holdings_market_value_cents,
            holdings_market_value_cents,
            unrealized_pnl_cents,
            cumulative_pnl_cents: unrealized_pnl_cents + realized_pnl_cents + dividend_total_cents,
            missing_price_holding_count,
            has_investment_account: has_investment_account(conn)?,
        })
    })
}

fn query_holdings_facet_summary(
    conn: &Connection,
    native_currency: &str,
) -> Result<(i64, i64, i64)> {
    let sql = format!(
        "SELECT a.currency_code, \
                SUM(h.market_value_cents), \
                SUM(h.unrealized_pnl_cents), \
                SUM(CASE WHEN h.market_value_cents IS NULL THEN 1 ELSE 0 END) \
         {HOLDINGS_VISIBLE_FACET} \
         GROUP BY a.currency_code ORDER BY a.currency_code"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Option<i64>>(1)?,
            row.get::<_, Option<i64>>(2)?,
            row.get::<_, i64>(3)?,
        ))
    })?;
    let mut market_value_cents = 0i64;
    let mut unrealized_pnl_cents = 0i64;
    let mut unpriced_count = 0i64;
    for row in rows {
        let (currency_code, mv, pnl, unpriced) = row?;
        if let Some(cents) = mv {
            market_value_cents +=
                amount::convert_to_currency_current(conn, cents, &currency_code, native_currency)?;
        }
        if let Some(cents) = pnl {
            unrealized_pnl_cents +=
                amount::convert_to_currency_current(conn, cents, &currency_code, native_currency)?;
        }
        unpriced_count += unpriced;
    }
    Ok((market_value_cents, unrealized_pnl_cents, unpriced_count))
}

fn sum_grouped_currency_cents(conn: &Connection, native_currency: &str, sql: &str) -> Result<i64> {
    let groups: Vec<CurrencyTotals> = query_all(conn, sql, [])?;
    sum_currency_totals_to_native(conn, native_currency, &groups)
}

fn query_realized_pnl_cents(conn: &Connection, native_currency: &str) -> Result<i64> {
    sum_grouped_currency_cents(
        conn,
        native_currency,
        "SELECT sls.currency_code, SUM(sls.realized_pnl_cents) \
         FROM security_lot_sales sls \
         JOIN transactions t ON t.id = sls.sell_transaction_id \
         JOIN accounts a ON a.id = t.account_id AND a.is_deleted=0 AND a.is_hidden=0 \
         WHERE t.is_deleted=0 \
         GROUP BY sls.currency_code ORDER BY sls.currency_code",
    )
}

fn query_dividend_total_cents(conn: &Connection, native_currency: &str) -> Result<i64> {
    sum_grouped_currency_cents(
        conn,
        native_currency,
        "SELECT t.currency_code, SUM(t.amount_cents) \
         FROM transactions t \
         JOIN security_transactions st ON st.transaction_id = t.id AND st.action='dividend' \
         JOIN accounts a ON a.id = t.account_id AND a.is_deleted=0 AND a.is_hidden=0 \
         WHERE t.is_deleted=0 AND t.kind='dividend' \
         GROUP BY t.currency_code ORDER BY t.currency_code",
    )
}

fn has_investment_account(conn: &Connection) -> Result<bool> {
    Ok(list_accounts_with_visibility(conn, true)?
        .iter()
        .any(|account| account.kind == AccountType::Investment))
}
