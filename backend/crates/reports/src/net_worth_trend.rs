use std::collections::{BTreeMap, HashMap};

use chrono::{Datelike, Duration, NaiveDate};
use rusqlite::{Connection, params};

use crate::model::{NetWorthGranularity, NetWorthTrendPoint, NetWorthTrendReport};
use ledger_accounts::balance::list_account_balances_with_visibility;
use ledger_dashboard::{DashboardOverview, read_dashboard_overview};
use ledger_infra::db::query::{FromRow, query_all};
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::{AppError, Result};
use ledger_investment::constant_price::{load_constant_prices, week_monday};
use ledger_investment::fx_week::{
    FX_NEAREST_WINDOW_WEEKS, FxWeekHistory, fx_rate_at_week, load_fx_week_history,
    nearest_week_fx_rate,
};
use ledger_investment::holdings::holdings_legs_by_instrument;
use ledger_investment::prices::PRICE_UNITS_PER_FEN;
use ledger_investment::staleness::beijing_today;
use ledger_transaction::amount::{
    Measure, TransactionKind, TransferSide, default_currency_code, funding_item_flow_expr,
    signed_amount,
};

struct AccountFlowDelta {
    account_id: String,
    date: String,
    delta_cents: i64,
}

impl FromRow for AccountFlowDelta {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(AccountFlowDelta {
            account_id: row.get(0)?,
            date: row.get(1)?,
            delta_cents: row.get(2)?,
        })
    }
}

struct PhysicalAssetRow {
    id: String,
    status: String,
    disposal_date: Option<String>,
}

impl FromRow for PhysicalAssetRow {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(PhysicalAssetRow {
            id: row.get(0)?,
            status: row.get(1)?,
            disposal_date: row.get(2)?,
        })
    }
}

struct ValuationRow {
    asset_id: String,
    valuation_date: String,
    amount_cents: i64,
    currency_code: String,
}

impl FromRow for ValuationRow {
    fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(ValuationRow {
            asset_id: row.get(0)?,
            valuation_date: row.get(1)?,
            amount_cents: row.get(2)?,
            currency_code: row.get(3)?,
        })
    }
}

fn parse_date(raw: &str) -> Result<NaiveDate> {
    NaiveDate::parse_from_str(raw, "%Y-%m-%d")
        .map_err(|_| AppError::codedp("reports.date-invalid", format!("无效日期: {raw}"), &[raw]))
}

fn inclusive_months(from: NaiveDate, to: NaiveDate) -> i32 {
    ((to.year() - from.year()) * 12 + (to.month() as i32 - from.month() as i32) + 1).max(1)
}

fn last_day_of_month(year: i32, month: u32) -> Option<NaiveDate> {
    let (next_year, next_month) = if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    };
    NaiveDate::from_ymd_opt(next_year, next_month, 1)?.pred_opt()
}

fn build_sample_dates(
    from: NaiveDate,
    to: NaiveDate,
    today: NaiveDate,
) -> (NetWorthGranularity, Vec<NaiveDate>) {
    let effective_to = to.min(today);
    if from > effective_to {
        return (NetWorthGranularity::Month, Vec::new());
    }
    let months = inclusive_months(from, effective_to);
    let granularity = if months <= 18 {
        NetWorthGranularity::Month
    } else if months <= 60 {
        NetWorthGranularity::Quarter
    } else {
        NetWorthGranularity::Year
    };

    let mut dates = Vec::new();
    let mut y = from.year();
    let mut m = from.month();
    while (y, m) <= (effective_to.year(), effective_to.month()) {
        let include = match granularity {
            NetWorthGranularity::Month => true,
            NetWorthGranularity::Quarter => m.is_multiple_of(3),
            NetWorthGranularity::Year => m == 12,
        };
        if include
            && let Some(end_of_month) = last_day_of_month(y, m)
            && end_of_month >= from
            && end_of_month <= effective_to
        {
            dates.push(end_of_month);
        }
        m += 1;
        if m > 12 {
            m = 1;
            y += 1;
        }
    }
    if dates.last().copied() != Some(effective_to) {
        dates.push(effective_to);
    }
    (granularity, dates)
}

fn build_fx_sorted(fx: &FxWeekHistory) -> HashMap<(String, String), Vec<(String, f64)>> {
    let mut map: BTreeMap<(String, String), BTreeMap<String, f64>> = BTreeMap::new();
    for ((base, quote), weeks) in fx {
        for (week, &rate) in weeks {
            map.entry((base.clone(), quote.clone()))
                .or_default()
                .insert(week.clone(), rate);
            if rate > 0.0 {
                map.entry((quote.clone(), base.clone()))
                    .or_default()
                    .entry(week.clone())
                    .or_insert(1.0 / rate);
            }
        }
    }
    map.into_iter()
        .map(|(pair, weeks)| (pair, weeks.into_iter().collect()))
        .collect()
}

fn lookup_historical_fx(
    fx: &FxWeekHistory,
    fx_sorted: &HashMap<(String, String), Vec<(String, f64)>>,
    currency: &str,
    native: &str,
    sample_date: NaiveDate,
) -> Option<f64> {
    if currency == native {
        return Some(1.0);
    }
    let week_str = week_monday(sample_date).format("%Y-%m-%d").to_string();
    if let Some(rate) = fx_rate_at_week(fx, currency, native, &week_str) {
        return Some(rate);
    }
    if let Some(series) = fx_sorted.get(&(currency.to_string(), native.to_string())) {
        let idx = series.partition_point(|(w, _)| w.as_str() <= week_str.as_str());
        if idx > 0 {
            return Some(series[idx - 1].1);
        }
    }
    nearest_week_fx_rate(fx, currency, native, sample_date)
}

struct PriceQuote {
    trade_date: String,
    price_cents: i64,
    currency_code: String,
}

#[derive(Clone, Copy, Default)]
struct AccountsPointTotal {
    balance_cents: i64,
    missing_fx_count: i64,
}

struct PriceHistorySeries {
    by_instrument: HashMap<String, Vec<PriceQuote>>,
}

impl PriceHistorySeries {
    fn load(conn: &Connection, max_trade_date: &str) -> Result<Self> {
        let mut stmt = conn.prepare(
            "SELECT instrument_id, trade_date, price_cents, currency_code \
             FROM price_history \
             WHERE instrument_id NOT IN (SELECT id FROM instruments WHERE constant_unit_price IS NOT NULL) \
               AND trade_date <= ?1 \
             ORDER BY instrument_id, trade_date",
        )?;
        let mut by_instrument: HashMap<String, Vec<PriceQuote>> = HashMap::new();
        let mut rows = stmt.query(params![max_trade_date])?;
        while let Some(r) = rows.next()? {
            let instrument_id: String = r.get(0)?;
            by_instrument
                .entry(instrument_id)
                .or_default()
                .push(PriceQuote {
                    trade_date: r.get(1)?,
                    price_cents: r.get(2)?,
                    currency_code: r.get(3)?,
                });
        }
        Ok(Self { by_instrument })
    }

    fn lookup(
        &self,
        instrument_id: &str,
        sample_date: NaiveDate,
        sample_str: &str,
    ) -> Option<(i64, &str)> {
        let series = self.by_instrument.get(instrument_id)?;
        let idx = series.partition_point(|q| q.trade_date.as_str() <= sample_str);
        if idx > 0 {
            let q = &series[idx - 1];
            return Some((q.price_cents, q.currency_code.as_str()));
        }
        if let Some(q) = series.get(idx) {
            let fallback_upper = (sample_date + Duration::days(FX_NEAREST_WINDOW_WEEKS * 7))
                .format("%Y-%m-%d")
                .to_string();
            if q.trade_date.as_str() <= fallback_upper.as_str() {
                return Some((q.price_cents, q.currency_code.as_str()));
            }
        }
        None
    }
}

fn reconstruct_accounts_totals(
    conn: &Connection,
    dates: &[NaiveDate],
    date_strs: &[String],
    has_trailing_anchor: bool,
    fx: &FxWeekHistory,
    fx_sorted: &HashMap<(String, String), Vec<(String, f64)>>,
    native: &str,
) -> Result<Vec<AccountsPointTotal>> {
    let date_count = dates.len();
    let mut totals = vec![AccountsPointTotal::default(); date_count];
    let accounts = list_account_balances_with_visibility(conn, false)?;
    if accounts.is_empty() {
        return Ok(totals);
    }

    let account_index: HashMap<&str, usize> = accounts
        .iter()
        .enumerate()
        .map(|(i, ab)| (ab.account.id.as_str(), i))
        .collect();
    let mut deltas_after = vec![0i64; accounts.len() * date_count];
    accumulate_account_flows_after(
        conn,
        date_strs,
        &account_index,
        date_count,
        &mut deltas_after,
    )?;

    let mut running_balances: Vec<i64> = accounts.iter().map(|ab| ab.balance_cents).collect();
    for idx in (0..date_count).rev() {
        for (a_idx, bal) in running_balances.iter_mut().enumerate() {
            *bal -= deltas_after[a_idx * date_count + idx];
        }
        if has_trailing_anchor && idx + 1 == date_count {
            continue;
        }
        let date = dates[idx];
        let mut balance_cents = 0i64;
        let mut missing_fx_count = 0i64;
        for (a_idx, ab) in accounts.iter().enumerate() {
            let raw = running_balances[a_idx];
            if raw == 0 {
                continue;
            }
            match lookup_historical_fx(fx, fx_sorted, &ab.account.currency_code, native, date) {
                Some(rate) => {
                    balance_cents += (raw as f64 * rate).round() as i64;
                }
                None => {
                    missing_fx_count += 1;
                }
            }
        }
        totals[idx] = AccountsPointTotal {
            balance_cents,
            missing_fx_count,
        };
    }
    Ok(totals)
}

fn add_account_delta(
    account_index: &HashMap<&str, usize>,
    deltas_after: &mut [i64],
    date_count: usize,
    bucket: usize,
    account_id: &str,
    delta: i64,
) {
    if delta == 0 {
        return;
    }
    if let Some(&a_idx) = account_index.get(account_id) {
        deltas_after[a_idx * date_count + bucket] += delta;
    }
}

fn col_str<'a>(r: &'a rusqlite::Row<'_>, idx: usize) -> Result<&'a str> {
    r.get_ref(idx)?.as_str().map_err(|e| {
        AppError::from(rusqlite::Error::FromSqlConversionFailure(
            idx,
            rusqlite::types::Type::Text,
            Box::new(e),
        ))
    })
}

fn col_opt_str<'a>(r: &'a rusqlite::Row<'_>, idx: usize) -> Result<Option<&'a str>> {
    r.get_ref(idx)?.as_str_or_null().map_err(|e| {
        AppError::from(rusqlite::Error::FromSqlConversionFailure(
            idx,
            rusqlite::types::Type::Text,
            Box::new(e),
        ))
    })
}

fn accumulate_account_flows_after(
    conn: &Connection,
    date_strs: &[String],
    account_index: &HashMap<&str, usize>,
    date_count: usize,
    deltas_after: &mut [i64],
) -> Result<()> {
    let after_date = date_strs[0].as_str();
    let mut stmt = conn.prepare(
        "SELECT t.date, t.kind, t.account_id, t.to_account_id, t.funding_account_id, t.amount_cents \
         FROM transactions t INDEXED BY idx_transactions_date_flow_covering \
         WHERE t.is_deleted = 0 AND t.date > ?1",
    )?;
    let mut rows = stmt.query(params![after_date])?;
    while let Some(r) = rows.next()? {
        let kind_str = col_str(r, 1)?;
        let Ok(kind) = TransactionKind::parse(kind_str) else {
            continue;
        };
        let amount_cents: i64 = r.get(5)?;
        if amount_cents == 0 {
            continue;
        }
        let date = col_str(r, 0)?;
        let insert_idx = date_strs.partition_point(|d| d.as_str() < date);
        if insert_idx == 0 {
            continue;
        }
        let bucket = insert_idx - 1;
        let funding_ref = col_opt_str(r, 4)?;
        let has_funding = funding_ref.is_some();

        if let Some(account_id) = col_opt_str(r, 2)?
            && !(matches!(kind, TransactionKind::Buy | TransactionKind::Sell) && has_funding)
        {
            let delta = signed_amount(kind, amount_cents, Measure::AccountFlow(TransferSide::Out));
            add_account_delta(
                account_index,
                deltas_after,
                date_count,
                bucket,
                account_id,
                delta,
            );
        }
        if let Some(to_account_id) = col_opt_str(r, 3)? {
            let delta = signed_amount(kind, amount_cents, Measure::AccountFlow(TransferSide::In));
            add_account_delta(
                account_index,
                deltas_after,
                date_count,
                bucket,
                to_account_id,
                delta,
            );
        }
        if let Some(funding_account_id) = funding_ref {
            let delta = signed_amount(
                kind,
                amount_cents,
                Measure::AccountFlow(TransferSide::Funding),
            );
            add_account_delta(
                account_index,
                deltas_after,
                date_count,
                bucket,
                funding_account_id,
                delta,
            );
        }
    }

    let funding_sql = format!(
        "SELECT f.account_id, t.date, ({funding_item}) AS delta \
         FROM transaction_fundings f CROSS JOIN transactions t ON t.id = f.transaction_id \
         WHERE t.is_deleted = 0 AND t.date > ?1",
        funding_item = funding_item_flow_expr("f", "t"),
    );
    for row in query_all::<AccountFlowDelta, _>(conn, &funding_sql, params![after_date])? {
        let insert_idx = date_strs.partition_point(|d| d.as_str() < row.date.as_str());
        if insert_idx > 0 {
            add_account_delta(
                account_index,
                deltas_after,
                date_count,
                insert_idx - 1,
                row.account_id.as_str(),
                row.delta_cents,
            );
        }
    }
    Ok(())
}

pub fn net_worth_trend_report(
    conn: &Connection,
    from: &str,
    to: &str,
) -> Result<NetWorthTrendReport> {
    net_worth_trend_report_on(conn, from, to, beijing_today())
}

pub fn net_worth_trend_report_on(
    conn: &Connection,
    from: &str,
    to: &str,
    today: NaiveDate,
) -> Result<NetWorthTrendReport> {
    ensure_transaction(conn, || {
        net_worth_trend_within_tx(conn, from, to, today, None)
    })
}

pub(crate) fn net_worth_trend_within_tx(
    conn: &Connection,
    from: &str,
    to: &str,
    today: NaiveDate,
    preloaded_overview: Option<&DashboardOverview>,
) -> Result<NetWorthTrendReport> {
    let from_date = parse_date(from)?;
    let to_date = parse_date(to)?;
    if from_date > to_date {
        return Err(AppError::codedp(
            "reports.date-invalid",
            format!("起始日期 {from} 不能晚于截止日期 {to}"),
            &[from],
        ));
    }

    let native = match preloaded_overview {
        Some(ov) => ov.native_currency.clone(),
        None => default_currency_code(conn)?,
    };
    let anchor_to_today = to_date >= today;
    let (granularity, dates) = build_sample_dates(from_date, to_date, today);
    if dates.is_empty() {
        return Ok(NetWorthTrendReport {
            native_currency: native,
            granularity,
            points: Vec::new(),
            missing_price_total: 0,
            missing_fx_total: 0,
        });
    }
    let date_strs: Vec<String> = dates
        .iter()
        .map(|d| d.format("%Y-%m-%d").to_string())
        .collect();
    let has_trailing_anchor = anchor_to_today && dates.last().copied() == Some(today);
    let has_non_anchor = !has_trailing_anchor || dates.len() > 1;

    let fx = load_fx_week_history(conn)?;
    let fx_sorted = build_fx_sorted(&fx);

    let accounts_totals = if has_non_anchor {
        reconstruct_accounts_totals(
            conn,
            &dates,
            &date_strs,
            has_trailing_anchor,
            &fx,
            &fx_sorted,
            &native,
        )?
    } else {
        vec![AccountsPointTotal::default(); dates.len()]
    };

    let legs_by_instrument = holdings_legs_by_instrument(conn)?;
    let constant_prices: HashMap<String, _> = load_constant_prices(conn)?
        .into_iter()
        .map(|c| (c.instrument_id.clone(), c))
        .collect();
    let mut instrument_ids: Vec<String> = legs_by_instrument.keys().cloned().collect();
    instrument_ids.sort();
    let has_market_priced_instruments = instrument_ids
        .iter()
        .any(|id| !constant_prices.contains_key(id));
    let price_series = if has_non_anchor && has_market_priced_instruments {
        let last_non_anchor_idx = if has_trailing_anchor {
            dates.len() - 2
        } else {
            dates.len() - 1
        };
        let max_trade_date = (dates[last_non_anchor_idx]
            + Duration::days(FX_NEAREST_WINDOW_WEEKS * 7))
        .format("%Y-%m-%d")
        .to_string();
        Some(PriceHistorySeries::load(conn, &max_trade_date)?)
    } else {
        None
    };
    let mut instrument_cursors: Vec<usize> = vec![0; instrument_ids.len()];
    let mut instrument_quantities: Vec<f64> = vec![0.0; instrument_ids.len()];

    let physical_assets: Vec<PhysicalAssetRow> = query_all(
        conn,
        "SELECT id, status, disposal_date FROM physical_assets \
         WHERE is_deleted = 0 ORDER BY created_at, id",
        [],
    )?;
    let valuations: Vec<ValuationRow> = query_all(
        conn,
        "SELECT asset_id, valuation_date, amount_cents, currency_code \
         FROM physical_asset_valuations \
         ORDER BY asset_id, valuation_date, id",
        [],
    )?;
    let mut valuations_by_asset: HashMap<String, Vec<ValuationRow>> = HashMap::new();
    for val in valuations {
        valuations_by_asset
            .entry(val.asset_id.clone())
            .or_default()
            .push(val);
    }

    let mut points = Vec::with_capacity(dates.len());
    let mut missing_price_total = 0i64;
    let mut missing_fx_total = 0i64;

    for (idx, &date) in dates.iter().enumerate() {
        let date_str = &date_strs[idx];
        let is_anchor = has_trailing_anchor && idx + 1 == dates.len();

        for (i_idx, inst_id) in instrument_ids.iter().enumerate() {
            if let Some(legs) = legs_by_instrument.get(inst_id) {
                let cursor = &mut instrument_cursors[i_idx];
                while *cursor < legs.len() && legs[*cursor].0.as_str() <= date_str.as_str() {
                    instrument_quantities[i_idx] += legs[*cursor].1;
                    *cursor += 1;
                }
            }
        }

        if is_anchor {
            let overview = match preloaded_overview {
                Some(ov) => ov.clone(),
                None => read_dashboard_overview(conn)?,
            };
            points.push(NetWorthTrendPoint {
                date: date_str.clone(),
                accounts_balance_cents: overview.accounts_balance_cents,
                holdings_market_value_cents: overview.holdings_market_value_cents,
                physical_assets_value_cents: overview.physical_assets_value_cents,
                net_worth_cents: overview.net_worth_cents,
                missing_price_count: 0,
                missing_fx_count: 0,
                is_current_anchor: true,
            });
            continue;
        }

        let mut missing_price_count = 0i64;
        let AccountsPointTotal {
            balance_cents: accounts_balance_cents,
            mut missing_fx_count,
        } = accounts_totals[idx];

        let mut holdings_market_value_cents = 0i64;
        for (i_idx, inst_id) in instrument_ids.iter().enumerate() {
            let qty = instrument_quantities[i_idx];
            if qty.abs() <= 1e-9 {
                continue;
            }
            let (price_cents, currency_code) = if let Some(constant) = constant_prices.get(inst_id)
            {
                if date < constant.anchor_date {
                    continue;
                }
                (constant.price_cents, constant.currency_code.as_str())
            } else {
                let Some(series) = price_series.as_ref() else {
                    missing_price_count += 1;
                    continue;
                };
                let Some(quote) = series.lookup(inst_id, date, date_str) else {
                    missing_price_count += 1;
                    continue;
                };
                quote
            };
            match lookup_historical_fx(&fx, &fx_sorted, currency_code, &native, date) {
                Some(rate) => {
                    let value = (qty * price_cents as f64 / PRICE_UNITS_PER_FEN).round() as i64;
                    holdings_market_value_cents += (value as f64 * rate).round() as i64;
                }
                None => {
                    missing_fx_count += 1;
                }
            }
        }

        let mut physical_assets_value_cents = 0i64;
        for asset in &physical_assets {
            if asset.status == "disposed"
                && asset
                    .disposal_date
                    .as_deref()
                    .is_some_and(|dd| dd <= date_str.as_str())
            {
                continue;
            }
            let Some(vals) = valuations_by_asset.get(&asset.id) else {
                continue;
            };
            let v_idx = vals.partition_point(|v| v.valuation_date.as_str() <= date_str.as_str());
            if v_idx == 0 {
                continue;
            }
            let val = &vals[v_idx - 1];
            match lookup_historical_fx(&fx, &fx_sorted, &val.currency_code, &native, date) {
                Some(rate) => {
                    physical_assets_value_cents += (val.amount_cents as f64 * rate).round() as i64;
                }
                None => {
                    missing_fx_count += 1;
                }
            }
        }

        missing_price_total += missing_price_count;
        missing_fx_total += missing_fx_count;
        points.push(NetWorthTrendPoint {
            date: date_str.clone(),
            accounts_balance_cents,
            holdings_market_value_cents,
            physical_assets_value_cents,
            net_worth_cents: accounts_balance_cents
                + holdings_market_value_cents
                + physical_assets_value_cents,
            missing_price_count,
            missing_fx_count,
            is_current_anchor: false,
        });
    }

    Ok(NetWorthTrendReport {
        native_currency: native,
        granularity,
        points,
        missing_price_total,
        missing_fx_total,
    })
}
