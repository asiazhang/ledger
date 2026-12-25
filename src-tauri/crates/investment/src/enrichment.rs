use std::future::Future;

use rusqlite::Connection;

use super::crud;
use super::fund::{
    adopt_fund_quote, create_fund_degraded, is_six_digit_code, reject_carried_fund_market,
};
use super::market::{Market, StockRoute, derive_quote_currency};
use super::model::{InstrumentInput, InstrumentType};
use super::quote::{InstrumentCreateOutcome, Quote};
use super::stock::{
    StockCreateRoute, adopt_stock_quote, create_stock_degraded, route_stock_creation,
};
use ledger_infra::error::Result;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EnrichmentPolicy {
    Degrade,
    FailFast,
}

pub struct InstrumentCreationInput<'a> {
    pub symbol: &'a str,
    pub kind: InstrumentType,
    pub name: Option<String>,
    pub market: Option<&'a str>,
    pub currency_code: Option<&'a str>,
}

pub enum InstrumentCreatePlan {
    AdoptFund {
        quote: Quote,
    },
    DegradeFund {
        symbol: String,
        name: Option<String>,
    },
    AdoptStock {
        kind: InstrumentType,
        quote: Quote,
    },
    DegradeStock {
        kind: InstrumentType,
        market: Market,
        code: String,
        name: Option<String>,
    },
    Generic {
        input: InstrumentInput,
    },
}

enum FetchClassified {
    Quote(Quote),
    Degraded,
}

fn classify_fetch(
    policy: EnrichmentPolicy,
    not_found_code: &str,
    result: Result<Quote>,
) -> Result<FetchClassified> {
    match result {
        Ok(quote) => Ok(FetchClassified::Quote(quote)),
        Err(e) if e.is_code(not_found_code) => Err(e),
        Err(e) => match policy {
            EnrichmentPolicy::Degrade => Ok(FetchClassified::Degraded),
            EnrichmentPolicy::FailFast => Err(e),
        },
    }
}

fn generic_plan(input: &InstrumentCreationInput<'_>) -> Result<InstrumentCreatePlan> {
    let currency_code = match input.currency_code {
        Some(currency_code) => currency_code.to_string(),
        None => derive_quote_currency(match input.market {
            Some(m) => Market::parse(m)?,
            None => Market::Unknown,
        })
        .to_string(),
    };
    Ok(InstrumentCreatePlan::Generic {
        input: InstrumentInput {
            symbol: input.symbol.to_string(),
            kind: input.kind,
            name: input.name.clone(),
            currency_code,
            market: input.market.map(str::to_string),
        },
    })
}

pub async fn plan_instrument_creation<FF, SF, FFut, SFut>(
    input: InstrumentCreationInput<'_>,
    policy: EnrichmentPolicy,
    fund_fetch: &mut FF,
    stock_fetch: &mut SF,
) -> Result<InstrumentCreatePlan>
where
    FF: FnMut(&str) -> FFut,
    FFut: Future<Output = Result<Quote>>,
    SF: FnMut(&str, StockRoute) -> SFut,
    SFut: Future<Output = Result<Quote>>,
{
    if input.kind == InstrumentType::Fund {
        reject_carried_fund_market(input.market)?;
    }
    match input.kind {
        InstrumentType::Fund if is_six_digit_code(input.symbol) => {
            let result = fund_fetch(input.symbol).await;
            match classify_fetch(policy, "sync.fund-not-found", result)? {
                FetchClassified::Quote(quote) => Ok(InstrumentCreatePlan::AdoptFund { quote }),
                FetchClassified::Degraded => Ok(InstrumentCreatePlan::DegradeFund {
                    symbol: input.symbol.to_string(),
                    name: input.name.clone(),
                }),
            }
        }
        InstrumentType::Stock | InstrumentType::Etf => {
            match route_stock_creation(input.market, input.symbol) {
                StockCreateRoute::Reject(e) => Err(e),
                StockCreateRoute::Generic => generic_plan(&input),
                StockCreateRoute::Enhance(plan) => {
                    let result = stock_fetch(&plan.candidate.code, plan.candidate.route).await;
                    match classify_fetch(policy, "sync.stock-not-found", result)? {
                        FetchClassified::Quote(quote) => Ok(InstrumentCreatePlan::AdoptStock {
                            kind: input.kind,
                            quote,
                        }),
                        FetchClassified::Degraded => Ok(InstrumentCreatePlan::DegradeStock {
                            kind: input.kind,
                            market: plan.degrade_market,
                            code: plan.candidate.code,
                            name: input.name.clone(),
                        }),
                    }
                }
            }
        }
        _ => generic_plan(&input),
    }
}

pub fn create_instrument_degraded(
    conn: &Connection,
    kind: InstrumentType,
    market: Market,
    currency_code: &str,
    symbol: &str,
    ai_name: Option<String>,
) -> Result<InstrumentCreateOutcome> {
    let existing_id: Option<String> = conn
        .query_row(
            "SELECT id FROM instruments WHERE symbol=?1 AND instrument_type=?2",
            rusqlite::params![symbol, kind],
            |r| r.get(0),
        )
        .ok();
    if let Some(instrument_id) = existing_id {
        return Ok(InstrumentCreateOutcome {
            instrument_id,
            price_written: false,
        });
    }
    let instrument_id = crud::create_instrument(
        conn,
        InstrumentInput {
            symbol: symbol.to_string(),
            kind,
            name: ai_name,
            currency_code: currency_code.to_string(),
            market: Some(market.as_str().to_string()),
        },
    )?;
    Ok(InstrumentCreateOutcome {
        instrument_id,
        price_written: false,
    })
}

pub fn commit_instrument_creation(
    conn: &Connection,
    plan: InstrumentCreatePlan,
) -> Result<InstrumentCreateOutcome> {
    match plan {
        InstrumentCreatePlan::AdoptFund { quote } => {
            let r = adopt_fund_quote(conn, &quote)?;
            Ok(InstrumentCreateOutcome {
                instrument_id: r.instrument_id,
                price_written: r.price_written,
            })
        }
        InstrumentCreatePlan::DegradeFund { symbol, name } => {
            create_fund_degraded(conn, &symbol, name)
        }
        InstrumentCreatePlan::AdoptStock { kind, quote } => adopt_stock_quote(conn, kind, &quote),
        InstrumentCreatePlan::DegradeStock {
            kind,
            market,
            code,
            name,
        } => create_stock_degraded(conn, kind, market, &code, name),
        InstrumentCreatePlan::Generic { input } => {
            let instrument_id = crud::create_instrument(conn, input)?;
            Ok(InstrumentCreateOutcome {
                instrument_id,
                price_written: false,
            })
        }
    }
}
