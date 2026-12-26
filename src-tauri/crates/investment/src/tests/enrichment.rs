use std::cell::Cell;
use std::rc::Rc;

use ledger_infra::error::{AppError, Result};
use ledger_test_support::block_on;

use super::super::*;

fn fund_input<'a>(symbol: &'a str, name: Option<String>) -> InstrumentCreationInput<'a> {
    InstrumentCreationInput {
        symbol,
        kind: InstrumentType::Fund,
        name,
        market: None,
        currency_code: None,
    }
}

fn stock_input<'a>(symbol: &'a str, kind: InstrumentType) -> InstrumentCreationInput<'a> {
    InstrumentCreationInput {
        symbol,
        kind,
        name: None,
        market: None,
        currency_code: None,
    }
}

fn failing_fund_fetch(err: AppError) -> impl FnMut(&str) -> std::future::Ready<Result<Quote>> {
    move |_code: &str| std::future::ready(Err(err.clone()))
}

type CountingStockFetch = (
    Box<dyn FnMut(&str, StockRoute) -> std::future::Ready<Result<Quote>>>,
    Rc<Cell<usize>>,
);

fn counting_stock_fetch(err: AppError) -> CountingStockFetch {
    let calls = Rc::new(Cell::new(0usize));
    let tracked = Rc::clone(&calls);
    (
        Box::new(move |_code: &str, _route: StockRoute| {
            tracked.set(tracked.get() + 1);
            std::future::ready(Err(err.clone()))
        }),
        calls,
    )
}

fn unused_stock_fetch() -> impl FnMut(&str, StockRoute) -> std::future::Ready<Result<Quote>> {
    |_code: &str, _route: StockRoute| {
        std::future::ready(Err(AppError::coded("test.unused", "不应被拉取")))
    }
}

fn unused_fund_fetch() -> impl FnMut(&str) -> std::future::Ready<Result<Quote>> {
    |_code: &str| std::future::ready(Err(AppError::coded("test.unused", "不应被拉取")))
}

#[test]
fn degrade_policy_plans_and_commits_fund_creation_on_temporary_error() {
    let conn = super::common::open();
    let mut fund_fetch =
        failing_fund_fetch(AppError::coded("test.network-down", "行情源暂时不可达"));
    let mut stock_fetch = unused_stock_fetch();
    let plan = block_on(plan_instrument_creation(
        fund_input("000123", Some("AI 名称".to_string())),
        EnrichmentPolicy::Degrade,
        &mut fund_fetch,
        &mut stock_fetch,
    ))
    .unwrap();
    let outcome = commit_instrument_creation(&conn, plan).unwrap();
    assert!(!outcome.price_written);
    let (kind, currency, market, name): (String, String, String, Option<String>) = conn
        .query_row(
            "SELECT instrument_type, currency_code, market, name FROM instruments WHERE id=?1",
            rusqlite::params![outcome.instrument_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();
    assert_eq!(kind, "fund");
    assert_eq!(currency, "CNY");
    assert_eq!(market, "unknown");
    assert_eq!(name.as_deref(), Some("AI 名称"));
}

#[test]
fn fail_fast_policy_propagates_temporary_fund_fetch_error() {
    let mut fund_fetch =
        failing_fund_fetch(AppError::coded("test.network-down", "行情源暂时不可达"));
    let mut stock_fetch = unused_stock_fetch();
    let err = block_on(plan_instrument_creation(
        fund_input("000123", None),
        EnrichmentPolicy::FailFast,
        &mut fund_fetch,
        &mut stock_fetch,
    ))
    .err()
    .expect("FailFast 下临时错误必须上抛");
    assert!(err.is_code("test.network-down"), "实际 err: {err:?}");
}

#[test]
fn not_found_fund_fetch_error_is_never_degraded() {
    let mut fund_fetch = failing_fund_fetch(AppError::codedp(
        "sync.fund-not-found",
        "查无此基金代码",
        &["000123"],
    ));
    let mut stock_fetch = unused_stock_fetch();
    let err = block_on(plan_instrument_creation(
        fund_input("000123", None),
        EnrichmentPolicy::Degrade,
        &mut fund_fetch,
        &mut stock_fetch,
    ))
    .err()
    .expect("查无此码必须拒建行，不走降级");
    assert!(err.is_code("sync.fund-not-found"), "实际 err: {err:?}");
}

#[test]
fn beijing_stock_code_rejected_before_any_fetch() {
    let mut fund_fetch = unused_fund_fetch();
    let (mut stock_fetch, calls) =
        counting_stock_fetch(AppError::coded("test.network-down", "行情源暂时不可达"));
    let err = block_on(plan_instrument_creation(
        stock_input("830799", InstrumentType::Stock),
        EnrichmentPolicy::Degrade,
        &mut fund_fetch,
        &mut stock_fetch,
    ))
    .err()
    .expect("北交所代码必须零拉取拒绝");
    assert!(err.is_code("stock.bse-unsupported"), "实际 err: {err:?}");
    assert_eq!(calls.get(), 0, "拒绝必须发生在拉取之前");
}

#[test]
fn degrade_policy_commits_stock_creation_with_derived_market() {
    let conn = super::common::open();
    let mut fund_fetch = unused_fund_fetch();
    let (mut stock_fetch, _calls) =
        counting_stock_fetch(AppError::coded("test.network-down", "行情源暂时不可达"));
    let plan = block_on(plan_instrument_creation(
        stock_input("000001", InstrumentType::Stock),
        EnrichmentPolicy::Degrade,
        &mut fund_fetch,
        &mut stock_fetch,
    ))
    .unwrap();
    let outcome = commit_instrument_creation(&conn, plan).unwrap();
    assert!(!outcome.price_written);
    let (currency, market): (String, String) = conn
        .query_row(
            "SELECT currency_code, market FROM instruments WHERE id=?1",
            rusqlite::params![outcome.instrument_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(currency, "CNY");
    assert_eq!(market, "sz");
}
