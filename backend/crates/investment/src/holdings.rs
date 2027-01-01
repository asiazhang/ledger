use chrono::NaiveDate;
use rusqlite::{Connection, params};
use std::collections::HashMap;

use ledger_infra::error::{AppError, Result};

pub const FIRST_POSITION_DATE: &str = "(SELECT MIN(x) FROM (\
  SELECT MIN(t.date) AS x FROM security_transactions st INDEXED BY idx_security_transactions_instrument \
    JOIN transactions t ON t.id = st.transaction_id \
    JOIN accounts a ON a.id = t.account_id \
   WHERE t.is_deleted = 0 AND a.is_deleted = 0 \
    AND st.action IN ('buy','sell','convert','split') AND st.quantity IS NOT NULL \
    AND st.instrument_id = i.id \
  UNION ALL \
  SELECT MIN(t.date) FROM security_transactions st INDEXED BY idx_security_transactions_to_instrument \
    JOIN transactions t ON t.id = st.transaction_id \
    JOIN accounts a ON a.id = t.account_id \
   WHERE t.is_deleted = 0 AND a.is_deleted = 0 \
    AND st.action = 'convert' AND st.to_quantity IS NOT NULL \
    AND st.to_instrument_id = i.id))";

pub fn first_position_date(conn: &Connection, instrument_id: &str) -> Result<Option<String>> {
    let sql = format!("SELECT {FIRST_POSITION_DATE} FROM instruments i WHERE i.id = ?1");
    let date: Option<String> = conn
        .query_row(&sql, params![instrument_id], |r| r.get(0))
        .map_err(AppError::from)?;
    Ok(date)
}

pub fn holdings_as_of(
    conn: &Connection,
    instrument_id: Option<&str>,
    as_of_date: &str,
) -> Result<f64> {
    holdings_as_of_in(conn, None, instrument_id, as_of_date)
}

pub fn holdings_as_of_in(
    conn: &Connection,
    account_id: Option<&str>,
    instrument_id: Option<&str>,
    as_of_date: &str,
) -> Result<f64> {
    NaiveDate::parse_from_str(as_of_date, "%Y-%m-%d").map_err(|_| {
        AppError::codedp(
            "instrument.as-of-date-invalid",
            format!("as-of 交易日格式无效: {as_of_date}"),
            &[as_of_date],
        )
    })?;

    let sql = "SELECT COALESCE(SUM(qty), 0.0) FROM (\
                   SELECT CASE st.action WHEN 'buy' THEN st.quantity ELSE -st.quantity END AS qty \
                   FROM security_transactions st \
                   JOIN transactions t ON t.id = st.transaction_id \
                   JOIN accounts a ON a.id = t.account_id \
                   WHERE st.action IN ('buy','sell') \
                     AND st.quantity IS NOT NULL \
                     AND t.is_deleted = 0 \
                     AND a.is_deleted = 0 \
                     AND st.instrument_id = COALESCE(?2, st.instrument_id) \
                     AND (?3 IS NULL OR t.account_id = ?3) \
                     AND t.date <= ?1 \
                   UNION ALL \
                   SELECT -st.quantity AS qty \
                   FROM security_transactions st \
                   JOIN transactions t ON t.id = st.transaction_id \
                   JOIN accounts a ON a.id = t.account_id \
                   WHERE st.action = 'convert' \
                     AND st.quantity IS NOT NULL \
                     AND t.is_deleted = 0 \
                     AND a.is_deleted = 0 \
                     AND st.instrument_id = COALESCE(?2, st.instrument_id) \
                     AND (?3 IS NULL OR t.account_id = ?3) \
                     AND t.date <= ?1 \
                   UNION ALL \
                   SELECT st.to_quantity AS qty \
                   FROM security_transactions st \
                   JOIN transactions t ON t.id = st.transaction_id \
                   JOIN accounts a ON a.id = t.account_id \
                   WHERE st.action = 'convert' \
                     AND st.to_quantity IS NOT NULL \
                     AND t.is_deleted = 0 \
                     AND a.is_deleted = 0 \
                     AND st.to_instrument_id = COALESCE(?2, st.to_instrument_id) \
                     AND (?3 IS NULL OR t.account_id = ?3) \
                     AND t.date <= ?1 \
                   UNION ALL \
                   SELECT st.quantity AS qty \
                   FROM security_transactions st \
                   JOIN transactions t ON t.id = st.transaction_id \
                   JOIN accounts a ON a.id = t.account_id \
                   WHERE st.action = 'split' \
                     AND st.quantity IS NOT NULL \
                     AND t.is_deleted = 0 \
                     AND a.is_deleted = 0 \
                     AND st.instrument_id = COALESCE(?2, st.instrument_id) \
                     AND (?3 IS NULL OR t.account_id = ?3) \
                     AND t.date <= ?1) \
               ";
    let quantity: f64 =
        conn.query_row(sql, params![as_of_date, instrument_id, account_id], |r| {
            r.get(0)
        })?;
    Ok(quantity)
}

pub type HoldingsLegStream = HashMap<String, Vec<(String, f64)>>;

pub type AccountHoldingsLegStream = HashMap<(String, String), Vec<(String, f64)>>;

pub fn holdings_legs_by_instrument(conn: &Connection) -> Result<HoldingsLegStream> {
    let sql = "SELECT st.action, st.instrument_id, st.quantity, st.to_instrument_id, st.to_quantity, t.date \
               FROM security_transactions st \
               JOIN transactions t ON t.id = st.transaction_id \
               JOIN accounts a ON a.id = t.account_id \
               WHERE st.action IN ('buy','sell','convert','split') \
                 AND t.is_deleted = 0 \
                 AND a.is_deleted = 0";
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<f64>>(2)?,
            r.get::<_, Option<String>>(3)?,
            r.get::<_, Option<f64>>(4)?,
            r.get::<_, String>(5)?,
        ))
    })?;
    let mut by_instrument: HoldingsLegStream = HashMap::new();
    for row in rows {
        let (action, instrument_id, quantity, to_instrument_id, to_quantity, date) = row?;
        match action.as_str() {
            "buy" => {
                if let Some(q) = quantity {
                    by_instrument
                        .entry(instrument_id)
                        .or_default()
                        .push((date, q));
                }
            }
            "sell" => {
                if let Some(q) = quantity {
                    by_instrument
                        .entry(instrument_id)
                        .or_default()
                        .push((date, -q));
                }
            }
            "convert" => {
                if let Some(q) = quantity {
                    by_instrument
                        .entry(instrument_id)
                        .or_default()
                        .push((date.clone(), -q));
                }
                if let (Some(to_inst), Some(to_q)) = (to_instrument_id, to_quantity) {
                    by_instrument.entry(to_inst).or_default().push((date, to_q));
                }
            }
            "split" => {
                if let Some(q) = quantity {
                    by_instrument
                        .entry(instrument_id)
                        .or_default()
                        .push((date, q));
                }
            }
            _ => {}
        }
    }
    for legs in by_instrument.values_mut() {
        legs.sort_by(|a, b| a.0.cmp(&b.0));
    }
    Ok(by_instrument)
}

pub fn holdings_legs_by_account_instrument(conn: &Connection) -> Result<AccountHoldingsLegStream> {
    let sql = "SELECT t.account_id, st.action, st.instrument_id, st.quantity, st.to_instrument_id, st.to_quantity, t.date \
               FROM security_transactions st \
               JOIN transactions t ON t.id = st.transaction_id \
               JOIN accounts a ON a.id = t.account_id \
               WHERE st.action IN ('buy','sell','convert','split') \
                 AND t.is_deleted = 0 \
                 AND a.is_deleted = 0";
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, Option<f64>>(3)?,
            r.get::<_, Option<String>>(4)?,
            r.get::<_, Option<f64>>(5)?,
            r.get::<_, String>(6)?,
        ))
    })?;
    let mut by_pair: AccountHoldingsLegStream = HashMap::new();
    for row in rows {
        let (account_id, action, instrument_id, quantity, to_instrument_id, to_quantity, date) =
            row?;
        match action.as_str() {
            "buy" => {
                if let Some(q) = quantity {
                    by_pair
                        .entry((account_id, instrument_id))
                        .or_default()
                        .push((date, q));
                }
            }
            "sell" => {
                if let Some(q) = quantity {
                    by_pair
                        .entry((account_id, instrument_id))
                        .or_default()
                        .push((date, -q));
                }
            }
            "convert" => {
                if let Some(q) = quantity {
                    by_pair
                        .entry((account_id.clone(), instrument_id))
                        .or_default()
                        .push((date.clone(), -q));
                }
                if let (Some(to_inst), Some(to_q)) = (to_instrument_id, to_quantity) {
                    by_pair
                        .entry((account_id, to_inst))
                        .or_default()
                        .push((date, to_q));
                }
            }
            "split" => {
                if let Some(q) = quantity {
                    by_pair
                        .entry((account_id, instrument_id))
                        .or_default()
                        .push((date, q));
                }
            }
            _ => {}
        }
    }
    for legs in by_pair.values_mut() {
        legs.sort_by(|a, b| a.0.cmp(&b.0));
    }
    Ok(by_pair)
}

pub fn qty_as_of_from_legs(legs: &[(String, f64)], as_of_date: &str) -> f64 {
    let mut sum = 0.0f64;
    for (date, qty) in legs {
        if date.as_str() <= as_of_date {
            sum += *qty;
        } else {
            break;
        }
    }
    sum
}
