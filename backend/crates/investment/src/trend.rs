use std::collections::{BTreeMap, BTreeSet, HashMap};

use chrono::NaiveDate;
use rusqlite::Connection;

use super::constant_price::{
    ConstantPriceValue, load_constant_prices, week_monday, weekly_samples,
};
use super::fx_week::{fx_rate_at_week, load_fx_week_history_for_pairs};
use super::holdings::holdings_legs_by_instrument;
use super::model::{PortfolioTrendPoint, PortfolioValueTrend, TrendRange};
use super::prices::PRICE_UNITS_PER_FEN;
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::{AppError, Result};
use ledger_transaction::amount::default_currency_code;

fn validate_range(range: &TrendRange) -> Result<()> {
    let parse = |label: &str, code: &str, raw: &Option<String>| -> Result<Option<NaiveDate>> {
        raw.as_deref()
            .map(|s| {
                NaiveDate::parse_from_str(s, "%Y-%m-%d")
                    .map_err(|_| AppError::codedp(code, format!("{label}日期格式无效: {s}"), &[s]))
            })
            .transpose()
    };
    let start = parse(
        "起始",
        "instrument.trend-start-date-invalid",
        &range.start_date,
    )?;
    let end = parse("截止", "instrument.trend-end-date-invalid", &range.end_date)?;
    if let (Some(s), Some(e)) = (start, end)
        && s > e
    {
        return Err(AppError::coded(
            "instrument.trend-range-invalid",
            "起始日期不能晚于截止日期",
        ));
    }
    Ok(())
}

fn constant_sample_window(
    constant: &ConstantPriceValue,
    range: &TrendRange,
    today: chrono::NaiveDate,
) -> (chrono::NaiveDate, chrono::NaiveDate) {
    let parse = |raw: &Option<String>| {
        raw.as_deref()
            .and_then(|s| chrono::NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").ok())
    };
    let start =
        parse(&range.start_date).map_or(constant.anchor_date, |s| s.max(constant.anchor_date));
    let end = parse(&range.end_date).unwrap_or(today);
    (start, end)
}

struct PriceRow {
    inst_idx: usize,
    trade_date: String,
    week_start: String,
    price_cents: i64,
    ccy_idx: usize,
}

fn intern_id(map: &mut HashMap<String, usize>, list: &mut Vec<String>, value: String) -> usize {
    if let Some(&idx) = map.get(&value) {
        return idx;
    }
    let idx = list.len();
    map.insert(value.clone(), idx);
    list.push(value);
    idx
}

pub fn query_portfolio_value_trend(
    conn: &Connection,
    range: &TrendRange,
) -> Result<PortfolioValueTrend> {
    query_portfolio_value_trend_on(conn, range, super::staleness::beijing_today())
}

pub fn query_portfolio_value_trend_on(
    conn: &Connection,
    range: &TrendRange,
    today: chrono::NaiveDate,
) -> Result<PortfolioValueTrend> {
    ensure_transaction(conn, || portfolio_value_trend_within_tx(conn, range, today))
}

fn load_relevant_instrument_ids(conn: &Connection) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT st.instrument_id FROM security_transactions st \
         JOIN transactions t ON t.id = st.transaction_id \
         WHERE t.is_deleted = 0 AND st.action IN ('buy','sell','convert','split') \
         UNION \
         SELECT st.to_instrument_id FROM security_transactions st \
         JOIN transactions t ON t.id = st.transaction_id \
         WHERE t.is_deleted = 0 AND st.action = 'convert' AND st.to_instrument_id IS NOT NULL",
    )?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    out.sort();
    out.dedup();
    Ok(out)
}

fn portfolio_value_trend_within_tx(
    conn: &Connection,
    range: &TrendRange,
    today: chrono::NaiveDate,
) -> Result<PortfolioValueTrend> {
    validate_range(range)?;
    let native = default_currency_code(conn)?;

    let relevant_instruments = load_relevant_instrument_ids(conn)?;
    let mut conditions: Vec<String> = vec![
        "1=1".to_string(),
        "instrument_id NOT IN \
         (SELECT id FROM instruments WHERE constant_unit_price IS NOT NULL)"
            .to_string(),
    ];
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
    if relevant_instruments.is_empty() {
        conditions.push("1=0".to_string());
    } else {
        let placeholders = vec!["?"; relevant_instruments.len()].join(",");
        for instrument_id in &relevant_instruments {
            params.push(Box::new(instrument_id.clone()));
        }
        conditions.push(format!("instrument_id IN ({placeholders})"));
    }
    if let Some(start) = &range.start_date {
        params.push(Box::new(start.clone()));
        conditions.push(format!("trade_date>=?{}", params.len()));
    }
    if let Some(end) = &range.end_date {
        params.push(Box::new(end.clone()));
        conditions.push(format!("trade_date<=?{}", params.len()));
    }
    let price_sql = format!(
        "SELECT instrument_id, trade_date, price_cents, currency_code \
         FROM price_history WHERE {} ORDER BY trade_date",
        conditions.join(" AND ")
    );

    let mut inst_map: HashMap<String, usize> = HashMap::new();
    let mut inst_ids: Vec<String> = Vec::new();
    let mut ccy_map: HashMap<String, usize> = HashMap::new();
    let mut ccy_codes: Vec<String> = Vec::new();
    let mut price_rows: Vec<PriceRow> = Vec::new();
    {
        let mut stmt = conn.prepare(&price_sql)?;
        let param_refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|b| b.as_ref()).collect();
        let rows = stmt.query_map(param_refs.as_slice(), |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?;
        let mut week_cache: HashMap<String, String> = HashMap::new();
        for row in rows {
            let (inst_id, trade_date, price_cents, currency_code) = row?;
            let week_start = if let Some(cached) = week_cache.get(&trade_date) {
                cached.clone()
            } else {
                let computed = NaiveDate::parse_from_str(&trade_date, "%Y-%m-%d")
                    .map(|d| week_monday(d).format("%Y-%m-%d").to_string())
                    .unwrap_or_else(|_| trade_date.clone());
                week_cache.insert(trade_date.clone(), computed.clone());
                computed
            };
            let inst_idx = intern_id(&mut inst_map, &mut inst_ids, inst_id);
            let ccy_idx = intern_id(&mut ccy_map, &mut ccy_codes, currency_code);
            price_rows.push(PriceRow {
                inst_idx,
                trade_date,
                week_start,
                price_cents,
                ccy_idx,
            });
        }
    }

    for constant in load_constant_prices(conn)? {
        let inst_idx = intern_id(&mut inst_map, &mut inst_ids, constant.instrument_id.clone());
        let ccy_idx = intern_id(&mut ccy_map, &mut ccy_codes, constant.currency_code.clone());
        let (start, end) = constant_sample_window(&constant, range, today);
        for (week_start, trade_date) in weekly_samples(start, end, today) {
            price_rows.push(PriceRow {
                inst_idx,
                trade_date,
                week_start,
                price_cents: constant.price_cents,
                ccy_idx,
            });
        }
    }

    let legs_by_instrument = holdings_legs_by_instrument(conn)?;
    let inst_count = inst_ids.len();
    let mut rows_by_inst: Vec<Vec<usize>> = vec![Vec::new(); inst_count];
    let mut needs_sort: Vec<bool> = vec![false; inst_count];
    let mut week_cut_map: BTreeMap<&str, &str> = BTreeMap::new();

    for (row_idx, row) in price_rows.iter().enumerate() {
        let bucket = &mut rows_by_inst[row.inst_idx];
        if let Some(&prev_idx) = bucket.last()
            && price_rows[prev_idx].trade_date > row.trade_date
        {
            needs_sort[row.inst_idx] = true;
        }
        bucket.push(row_idx);
        week_cut_map
            .entry(row.week_start.as_str())
            .and_modify(|cut| {
                if row.trade_date.as_str() > *cut {
                    *cut = row.trade_date.as_str();
                }
            })
            .or_insert(row.trade_date.as_str());
    }

    let weeks: Vec<&str> = week_cut_map.keys().copied().collect();
    let week_cuts: Vec<&str> = week_cut_map.values().copied().collect();
    let week_count = weeks.len();
    let week_idx_map: HashMap<&str, usize> =
        weeks.iter().enumerate().map(|(idx, &w)| (w, idx)).collect();

    let fx_pairs: BTreeSet<(String, String)> = ccy_codes
        .iter()
        .filter(|c| c.as_str() != native)
        .map(|c| (c.clone(), native.clone()))
        .collect();
    let fx = load_fx_week_history_for_pairs(
        conn,
        &fx_pairs,
        weeks.first().copied(),
        weeks.last().copied(),
    )?;

    let mut fx_carried: Vec<Vec<Option<f64>>> = Vec::with_capacity(ccy_codes.len());
    for currency in &ccy_codes {
        let mut carried_rates: Vec<Option<f64>> = vec![None; week_count];
        if currency == &native {
            carried_rates.fill(Some(1.0));
        } else {
            let mut last: Option<f64> = None;
            for (week_idx, &week) in weeks.iter().enumerate() {
                if let Some(rate) = fx_rate_at_week(&fx, currency, &native, week).or(last) {
                    carried_rates[week_idx] = Some(rate);
                    last = Some(rate);
                }
            }
        }
        fx_carried.push(carried_rates);
    }

    let mut by_week: Vec<(i64, bool)> = vec![(0, false); week_count];
    for (inst_idx, mut row_indices) in rows_by_inst.into_iter().enumerate() {
        if row_indices.is_empty() {
            continue;
        }
        if needs_sort[inst_idx] {
            row_indices.sort_by(|&a, &b| price_rows[a].trade_date.cmp(&price_rows[b].trade_date));
        }
        let legs = legs_by_instrument
            .get(inst_ids[inst_idx].as_str())
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        let mut row_cursor = 0usize;
        let mut leg_cursor = 0usize;
        let mut quantity = 0.0f64;
        let mut carried: Option<&PriceRow> = None;
        let mut next_row_week = Some(week_idx_map[price_rows[row_indices[0]].week_start.as_str()]);

        for (week_idx, &week_cut) in week_cuts.iter().enumerate() {
            let mut has_this_week = false;
            while next_row_week == Some(week_idx) {
                carried = Some(&price_rows[row_indices[row_cursor]]);
                has_this_week = true;
                row_cursor += 1;
                next_row_week = row_indices
                    .get(row_cursor)
                    .map(|&idx| week_idx_map[price_rows[idx].week_start.as_str()]);
            }
            let Some(price) = carried else { continue };
            let sample = if has_this_week {
                price.trade_date.as_str()
            } else {
                week_cut
            };
            while leg_cursor < legs.len() && legs[leg_cursor].0.as_str() <= sample {
                quantity += legs[leg_cursor].1;
                leg_cursor += 1;
            }
            let Some(rate) = fx_carried[price.ccy_idx][week_idx] else {
                continue;
            };
            let entry = &mut by_week[week_idx];
            if quantity != 0.0 {
                let value =
                    (quantity * price.price_cents as f64 / PRICE_UNITS_PER_FEN).round() as i64;
                entry.0 += (value as f64 * rate).round() as i64;
            }
            entry.1 = true;
        }
    }

    let points: Vec<PortfolioTrendPoint> = by_week
        .into_iter()
        .enumerate()
        .filter(|(_, (_, contributed))| *contributed)
        .map(|(week_idx, (market_value_cents, _))| PortfolioTrendPoint {
            date: weeks[week_idx].to_string(),
            market_value_cents,
        })
        .collect();

    let backfill = if points.is_empty() {
        super::backfill::portfolio_trend_backfill_status(conn)?
    } else {
        None
    };

    Ok(PortfolioValueTrend {
        currency_code: native,
        points,
        backfill,
    })
}
