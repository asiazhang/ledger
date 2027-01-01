use std::collections::{BTreeMap, BTreeSet};

use chrono::NaiveDate;
use rusqlite::Connection;

use ledger_transaction::amount;

use super::financial_freedom::{
    CurrencyTotals, query_investable_assets_cash_leg_cents, sum_currency_totals_to_native,
};
use super::fx_week::{FxWeekHistory, load_fx_week_history_for_pairs, nearest_week_fx_rate};
use super::model::{
    AccountPnl, BookInvestmentFigures, CumulativePnlNativeTotal, CurrencyCumulativePnl,
    CurrencyHoldingTotals, PnlFilter, RealizedPnlSummary, YearPnl,
};
use ledger_infra::db::query::query_all;
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::{AppError, Result};

const CUMULATIVE_PNL_LEGS: &str = "SELECT a.currency_code AS currency_code, v.unrealized_pnl_cents AS amount_cents \
     FROM v_holdings v \
     JOIN accounts a ON a.id = v.account_id \
     WHERE v.unrealized_pnl_cents IS NOT NULL \
     UNION ALL \
     SELECT sls.currency_code AS currency_code, sls.realized_pnl_cents AS amount_cents \
     FROM security_lot_sales sls \
     JOIN transactions t ON t.id = sls.sell_transaction_id \
     JOIN accounts a ON a.id = t.account_id AND a.is_deleted = 0 \
     WHERE t.is_deleted = 0 \
     UNION ALL \
     SELECT t.currency_code AS currency_code, t.amount_cents AS amount_cents \
     FROM transactions t \
     JOIN security_transactions st ON st.transaction_id = t.id AND st.action='dividend' \
     JOIN accounts a ON a.id = t.account_id AND a.is_deleted = 0 \
     WHERE t.is_deleted = 0 AND t.kind='dividend'";

const REALIZED_DIVIDEND_LEGS: &str = "SELECT sls.currency_code AS currency_code, sls.realized_pnl_cents AS amount_cents \
     FROM security_lot_sales sls \
     JOIN transactions t ON t.id = sls.sell_transaction_id \
     JOIN accounts a ON a.id = t.account_id AND a.is_deleted = 0 \
     WHERE t.is_deleted = 0 \
     UNION ALL \
     SELECT t.currency_code AS currency_code, t.amount_cents AS amount_cents \
     FROM transactions t \
     JOIN security_transactions st ON st.transaction_id = t.id AND st.action='dividend' \
     JOIN accounts a ON a.id = t.account_id AND a.is_deleted = 0 \
     WHERE t.is_deleted = 0 AND t.kind='dividend'";

pub fn query_cumulative_pnl_summary(conn: &Connection) -> Result<Vec<CurrencyCumulativePnl>> {
    let sql = format!(
        "SELECT currency_code, SUM(amount_cents) FROM ({CUMULATIVE_PNL_LEGS}) \
         GROUP BY currency_code ORDER BY currency_code"
    );
    query_all(conn, &sql, [])
}

pub fn query_cumulative_pnl_native_total(conn: &Connection) -> Result<CumulativePnlNativeTotal> {
    ensure_transaction(conn, || {
        let native_currency = amount::default_currency_code(conn)?;
        let summaries = query_cumulative_pnl_summary(conn)?;
        let mut total = 0i64;
        for summary in summaries {
            total += amount::convert_to_currency_current(
                conn,
                summary.cumulative_pnl_cents,
                &summary.currency_code,
                &native_currency,
            )?;
        }
        Ok(CumulativePnlNativeTotal {
            total_cents: total,
            native_currency,
        })
    })
}

pub fn query_holdings_summary_by_currency(conn: &Connection) -> Result<Vec<CurrencyHoldingTotals>> {
    let sql = "SELECT currency_code, SUM(market_value_cents), SUM(unrealized_pnl_cents) FROM (\
                   SELECT a.currency_code AS currency_code, \
                          v.market_value_cents, v.unrealized_pnl_cents \
                   FROM v_holdings v \
                   JOIN accounts a ON a.id = v.account_id \
               ) \
               GROUP BY currency_code \
               HAVING SUM(market_value_cents) IS NOT NULL \
                   OR SUM(unrealized_pnl_cents) IS NOT NULL \
               ORDER BY currency_code";
    query_all(conn, sql, [])
}

pub fn query_book_investment_figures(conn: &Connection) -> Result<BookInvestmentFigures> {
    struct HoldingRow {
        currency_code: String,
        is_deleted: bool,
        is_hidden: bool,
        market_value_cents: Option<i64>,
        unrealized_pnl_cents: Option<i64>,
    }
    let mut stmt = conn.prepare(
        "SELECT a.currency_code, a.is_deleted, a.is_hidden, v.market_value_cents, v.unrealized_pnl_cents \
         FROM v_holdings v JOIN accounts a ON a.id = v.account_id",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(HoldingRow {
            currency_code: r.get(0)?,
            is_deleted: r.get::<_, i64>(1)? != 0,
            is_hidden: r.get::<_, i64>(2)? != 0,
            market_value_cents: r.get(3)?,
            unrealized_pnl_cents: r.get(4)?,
        })
    })?;
    let mut totals: BTreeMap<String, (Option<i64>, Option<i64>)> = BTreeMap::new();
    let mut visible_market_value: BTreeMap<String, i64> = BTreeMap::new();
    let mut cumulative: BTreeMap<String, i64> = BTreeMap::new();
    for row in rows {
        let row = row?;
        let entry = totals.entry(row.currency_code.clone()).or_default();
        if let Some(cents) = row.market_value_cents {
            entry.0 = Some(entry.0.unwrap_or(0) + cents);
        }
        if let Some(cents) = row.unrealized_pnl_cents {
            entry.1 = Some(entry.1.unwrap_or(0) + cents);
            *cumulative.entry(row.currency_code.clone()).or_insert(0) += cents;
        }
        if !row.is_deleted
            && !row.is_hidden
            && let Some(cents) = row.market_value_cents
        {
            *visible_market_value
                .entry(row.currency_code.clone())
                .or_insert(0) += cents;
        }
    }
    drop(stmt);
    let holding_totals: Vec<CurrencyHoldingTotals> = totals
        .into_iter()
        .filter(|(_, (market_value, unrealized))| market_value.is_some() || unrealized.is_some())
        .map(
            |(currency_code, (market_value, unrealized))| CurrencyHoldingTotals {
                currency_code,
                market_value_cents: market_value,
                unrealized_pnl_cents: unrealized,
            },
        )
        .collect();

    let realized_dividend_sql = format!(
        "SELECT currency_code, SUM(amount_cents) FROM ({REALIZED_DIVIDEND_LEGS}) \
         GROUP BY currency_code ORDER BY currency_code"
    );
    let mut leg_stmt = conn.prepare(&realized_dividend_sql)?;
    let leg_rows = leg_stmt.query_map([], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?))
    })?;
    for row in leg_rows {
        let (currency_code, total) = row?;
        if let Some(total) = total {
            *cumulative.entry(currency_code).or_insert(0) += total;
        }
    }
    drop(leg_stmt);
    let cumulative_pnl: Vec<CurrencyCumulativePnl> = cumulative
        .into_iter()
        .map(
            |(currency_code, cumulative_pnl_cents)| CurrencyCumulativePnl {
                currency_code,
                cumulative_pnl_cents,
            },
        )
        .collect();

    let native_currency = amount::default_currency_code(conn)?;
    let visible_groups: Vec<CurrencyTotals> = visible_market_value
        .into_iter()
        .map(|(currency_code, total_cents)| CurrencyTotals {
            currency_code,
            total_cents,
        })
        .collect();
    let holdings_leg = sum_currency_totals_to_native(conn, &native_currency, &visible_groups)?;
    let investable_assets_cents = query_investable_assets_cash_leg_cents(conn)? + holdings_leg;
    Ok(BookInvestmentFigures {
        holding_totals,
        cumulative_pnl,
        investable_assets_cents,
    })
}

type LegSums = BTreeMap<(String, String), i64>;

type LegGroups = BTreeMap<Vec<String>, LegSums>;

fn fetch_leg_groups(
    conn: &Connection,
    sql: &str,
    key_cols: usize,
    params: &[&dyn rusqlite::ToSql],
) -> Result<LegGroups> {
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(params, |row| {
        let mut key = Vec::with_capacity(key_cols);
        for col in 0..key_cols {
            key.push(row.get::<_, String>(col)?);
        }
        let currency: String = row.get(key_cols)?;
        let week: Option<String> = row.get(key_cols + 1)?;
        let total: i64 = row.get::<_, Option<i64>>(key_cols + 2)?.unwrap_or(0);
        Ok((key, currency, week.unwrap_or_default(), total))
    })?;
    let mut groups = LegGroups::new();
    for row in rows {
        let (key, currency, week, total) = row?;
        *groups
            .entry(key)
            .or_default()
            .entry((currency, week))
            .or_insert(0) += total;
    }
    Ok(groups)
}

fn fold_leg_native(fx: &FxWeekHistory, native: &str, groups: &LegSums) -> Result<Option<i64>> {
    let mut total = 0i64;
    for ((currency, week), cents) in groups {
        let rate = NaiveDate::parse_from_str(week, "%Y-%m-%d")
            .ok()
            .and_then(|date| nearest_week_fx_rate(fx, currency, native, date));
        match rate {
            Some(rate) => total += (*cents as f64 * rate).round() as i64,
            None => {
                if pair_has_no_history(fx, currency, native) {
                    return Err(missing_history_pair_error(currency, native));
                }
                return Ok(None);
            }
        }
    }
    Ok(Some(total))
}

fn assemble_row(
    fx: &FxWeekHistory,
    native: &str,
    realized: &LegSums,
    dividend: &LegSums,
) -> Result<(Option<i64>, Option<i64>, Option<i64>)> {
    let realized = fold_leg_native(fx, native, realized)?;
    let dividend = fold_leg_native(fx, native, dividend)?;
    let gain = match (realized, dividend) {
        (Some(realized), Some(dividend)) => Some(realized + dividend),
        _ => None,
    };
    if gain.is_none() {
        return Ok((None, None, None));
    }
    Ok((gain, realized, dividend))
}

fn pair_has_no_history(fx: &FxWeekHistory, base: &str, quote: &str) -> bool {
    !fx.contains_key(&(base.to_string(), quote.to_string()))
        && !fx.contains_key(&(quote.to_string(), base.to_string()))
}

fn missing_history_pair_error(base: &str, quote: &str) -> AppError {
    AppError::codedp(
        "fx.rate-missing",
        format!(
            "未找到 {base} -> {quote} 的汇率（正反向均无），可在设置页「币种」页签同步汇率后重试"
        ),
        &[base, quote],
    )
}

pub fn query_realized_pnl_summary(
    conn: &Connection,
    filter: &PnlFilter,
) -> Result<RealizedPnlSummary> {
    ensure_transaction(conn, || {
        let native = amount::default_currency_code(conn)?;

        let realized_from = "FROM security_lot_sales sls \
                     JOIN transactions t ON t.id = sls.sell_transaction_id \
                     JOIN security_transactions st ON st.transaction_id = sls.sell_transaction_id \
                     JOIN accounts a ON a.id = t.account_id AND a.is_deleted = 0";
        let dividend_from = "FROM transactions t \
                         JOIN security_transactions st ON st.transaction_id = t.id AND st.action='dividend' \
                         JOIN accounts a ON a.id = t.account_id AND a.is_deleted = 0";

        let mut conditions: Vec<String> = vec!["t.is_deleted=0".to_string()];
        let mut dividend_conditions: Vec<String> = vec![
            "t.is_deleted=0".to_string(),
            "t.kind='dividend'".to_string(),
        ];
        let mut params: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

        if let Some(acct_id) = &filter.account_id {
            params.push(Box::new(acct_id.clone()));
            let condition = format!("t.account_id=?{}", params.len());
            conditions.push(condition.clone());
            dividend_conditions.push(condition);
        }
        if let Some(inst_id) = &filter.instrument_id {
            params.push(Box::new(inst_id.clone()));
            let condition = format!("st.instrument_id=?{}", params.len());
            conditions.push(condition.clone());
            dividend_conditions.push(condition);
        }

        let where_clause = format!(" WHERE {}", conditions.join(" AND "));
        let dividend_where_clause = format!(" WHERE {}", dividend_conditions.join(" AND "));

        let week_of = "date(t.date, '-6 days', 'weekday 1')";
        let realized_year_sql = format!(
            "SELECT substr(t.date, 1, 4), sls.currency_code, {week_of}, SUM(sls.realized_pnl_cents) \
             {realized_from}{where_clause} \
             GROUP BY substr(t.date, 1, 4), sls.currency_code, {week_of}"
        );
        let dividend_year_sql = format!(
            "SELECT substr(t.date, 1, 4), t.currency_code, {week_of}, SUM(t.amount_cents) \
             {dividend_from}{dividend_where_clause} \
             GROUP BY substr(t.date, 1, 4), t.currency_code, {week_of}"
        );
        let realized_account_sql = format!(
            "SELECT a.id, a.name, sls.currency_code, {week_of}, SUM(sls.realized_pnl_cents) \
             {realized_from}{where_clause} \
             GROUP BY a.id, a.name, sls.currency_code, {week_of}"
        );
        let dividend_account_sql = format!(
            "SELECT a.id, a.name, t.currency_code, {week_of}, SUM(t.amount_cents) \
             {dividend_from}{dividend_where_clause} \
             GROUP BY a.id, a.name, t.currency_code, {week_of}"
        );

        let params_ref: Vec<&dyn rusqlite::ToSql> = params.iter().map(|b| b.as_ref()).collect();

        let realized_year = fetch_leg_groups(conn, &realized_year_sql, 1, &params_ref)?;
        let dividend_year = fetch_leg_groups(conn, &dividend_year_sql, 1, &params_ref)?;
        let realized_account = fetch_leg_groups(conn, &realized_account_sql, 2, &params_ref)?;
        let dividend_account = fetch_leg_groups(conn, &dividend_account_sql, 2, &params_ref)?;

        let mut fx_pairs: BTreeSet<(String, String)> = BTreeSet::new();
        for groups in [
            &realized_year,
            &dividend_year,
            &realized_account,
            &dividend_account,
        ] {
            for sums in groups.values() {
                for (currency, _) in sums.keys() {
                    if currency != &native {
                        fx_pairs.insert((currency.clone(), native.clone()));
                    }
                }
            }
        }
        let fx = load_fx_week_history_for_pairs(conn, &fx_pairs, None, None)?;

        let empty = BTreeMap::new();
        let mut year_keys: BTreeSet<&Vec<String>> = realized_year.keys().collect();
        year_keys.extend(dividend_year.keys());
        let mut by_year = Vec::with_capacity(year_keys.len());
        for key in &year_keys {
            let (gain, realized, dividend) = assemble_row(
                &fx,
                &native,
                realized_year.get(*key).unwrap_or(&empty),
                dividend_year.get(*key).unwrap_or(&empty),
            )?;
            by_year.push(YearPnl {
                year: key[0].clone(),
                native_currency: native.clone(),
                realized_pnl_cents: realized,
                dividend_cents: dividend,
                realized_gain_cents: gain,
            });
        }

        let mut account_keys: BTreeSet<&Vec<String>> = realized_account.keys().collect();
        account_keys.extend(dividend_account.keys());
        let mut by_account = Vec::with_capacity(account_keys.len());
        for key in &account_keys {
            let (gain, realized, dividend) = assemble_row(
                &fx,
                &native,
                realized_account.get(*key).unwrap_or(&empty),
                dividend_account.get(*key).unwrap_or(&empty),
            )?;
            by_account.push(AccountPnl {
                account_id: key[0].clone(),
                account_name: key[1].clone(),
                native_currency: native.clone(),
                realized_pnl_cents: realized,
                dividend_cents: dividend,
                realized_gain_cents: gain,
            });
        }
        by_account.sort_by(|x, y| {
            x.account_name
                .cmp(&y.account_name)
                .then_with(|| x.account_id.cmp(&y.account_id))
        });

        Ok(RealizedPnlSummary {
            by_year,
            by_account,
        })
    })
}
