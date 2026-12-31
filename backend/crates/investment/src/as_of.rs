use std::collections::HashMap;

use chrono::NaiveDate;
use rusqlite::Connection;

#[cfg(test)]
use super::constant_price::load_constant_prices;
use super::constant_price::{ConstantPriceValue, week_monday};
#[cfg(test)]
use super::fx_week::load_fx_week_history;
use super::fx_week::{FxWeekHistory, fx_rate_at_week};

use ledger_infra::error::Result;

pub(crate) type AsOfPriceEntry = (String, String, i64, String);

pub(crate) struct AsOfPrices {
    latest_price: HashMap<String, AsOfPriceEntry>,
}

impl AsOfPrices {
    pub(crate) fn load(
        conn: &Connection,
        as_of: NaiveDate,
        constants: &[ConstantPriceValue],
    ) -> Result<Self> {
        let mut latest_price: HashMap<String, AsOfPriceEntry> = HashMap::new();
        {
            let mut stmt = conn.prepare(
                "SELECT ph.instrument_id, ph.trade_date, ph.week_start, ph.price_cents, ph.currency_code \
                 FROM price_history ph \
                 JOIN (SELECT instrument_id, MAX(trade_date) AS trade_date \
                       FROM price_history WHERE trade_date <= ?1 \
                       GROUP BY instrument_id) latest \
                   ON latest.instrument_id = ph.instrument_id \
                  AND latest.trade_date = ph.trade_date",
            )?;
            let rows = stmt.query_map([as_of.to_string()], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, String>(4)?,
                ))
            })?;
            for row in rows {
                let (instrument_id, trade_date, week_start, price_cents, currency) = row?;
                latest_price.insert(
                    instrument_id,
                    (trade_date, week_start, price_cents, currency),
                );
            }
        }
        Self::apply_constants(&mut latest_price, as_of, constants);
        Ok(AsOfPrices { latest_price })
    }

    pub(crate) fn apply_constants(
        latest_price: &mut HashMap<String, AsOfPriceEntry>,
        as_of: NaiveDate,
        constants: &[ConstantPriceValue],
    ) {
        let as_of_str = as_of.to_string();
        let monday_str = week_monday(as_of).to_string();
        for constant in constants {
            latest_price.insert(
                constant.instrument_id.clone(),
                (
                    as_of_str.clone(),
                    monday_str.clone(),
                    constant.price_cents,
                    constant.currency_code.clone(),
                ),
            );
        }
    }

    pub(crate) fn price_currency(&self, instrument_id: &str) -> Option<&str> {
        self.latest_price
            .get(instrument_id)
            .map(|(_, _, _, c)| c.as_str())
    }

    pub(crate) fn market_value(
        &self,
        fx: &FxWeekHistory,
        quantity: f64,
        instrument_id: &str,
        account_currency: &str,
    ) -> Option<i64> {
        let (_, week_start, price_cents, price_currency) = self.latest_price.get(instrument_id)?;
        let rate = fx_rate_at_week(fx, price_currency, account_currency, week_start)?;
        let value = (quantity * *price_cents as f64 / crate::prices::PRICE_UNITS_PER_FEN).round();
        Some((value * rate).round() as i64)
    }
}

pub(crate) fn load_latest_price_for_instrument(
    conn: &Connection,
    instrument_id: &str,
    as_of: NaiveDate,
) -> Result<Option<AsOfPriceEntry>> {
    let mut stmt = conn.prepare_cached(
        "SELECT trade_date, week_start, price_cents, currency_code \
         FROM price_history \
         WHERE instrument_id = ?1 AND trade_date <= ?2 \
         ORDER BY trade_date DESC LIMIT 1",
    )?;
    let mut rows = stmt.query_map(rusqlite::params![instrument_id, as_of.to_string()], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, i64>(2)?,
            r.get::<_, String>(3)?,
        ))
    })?;
    match rows.next() {
        Some(row) => Ok(Some(row?)),
        None => Ok(None),
    }
}

#[cfg(test)]
pub(crate) struct AsOfValues {
    prices: AsOfPrices,
    fx: FxWeekHistory,
}

#[cfg(test)]
impl AsOfValues {
    pub(crate) fn load(conn: &Connection, as_of: NaiveDate) -> Result<Self> {
        let constants = load_constant_prices(conn)?;
        let prices = AsOfPrices::load(conn, as_of, &constants)?;
        let fx = load_fx_week_history(conn)?;
        Ok(AsOfValues { prices, fx })
    }

    pub(crate) fn market_value(
        &self,
        quantity: f64,
        instrument_id: &str,
        account_currency: &str,
    ) -> Option<i64> {
        self.prices
            .market_value(&self.fx, quantity, instrument_id, account_currency)
    }
}
