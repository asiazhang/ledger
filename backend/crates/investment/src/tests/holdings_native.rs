use ledger_transaction::amount::TransactionKind;
use ledger_transaction::create_transaction_internal;

use super::super::*;
use super::common::*;
use ledger_test_support::{
    seed_account, seed_exchange_rate, seed_fx_history_weeks, seed_instrument, seed_market_price,
};

#[test]
fn holdings_native_columns_identity_for_base_currency_account() {
    let conn = super::common::open();
    seed_account(&conn, "acc-cny", "境内账户", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-cny", "510300", "沪深300ETF", "CNY", "sh");
    create_transaction_internal(
        &conn,
        make_trade_input(
            TransactionKind::Buy,
            "acc-cny",
            "inst-cny",
            10.0,
            1_000_000,
            "2026-01-10",
        ),
    )
    .unwrap();
    seed_market_price(&conn, "inst-cny", 1_200_000, "CNY");

    let holdings = list_holdings(&conn).unwrap();
    assert_eq!(holdings.len(), 1);
    assert_eq!(holdings[0].market_value_cents, Some(120_000));
    assert_eq!(holdings[0].native_market_value_cents, Some(120_000));
    assert_eq!(holdings[0].unrealized_pnl_cents, Some(20_000));
    assert_eq!(holdings[0].native_unrealized_pnl_cents, Some(20_000));
}

#[test]
fn holdings_native_columns_convert_at_current_rate() {
    let conn = super::common::open();
    seed_account(&conn, "acc-usd", "美股账户", "investment", "USD", 0);
    seed_fx_history_weeks(&conn, "USD", "CNY", 7.0, &["2026-01-10"]);
    seed_exchange_rate(&conn, "USD", "CNY", 7.0);
    seed_instrument(&conn, "inst-usd", "AAPL", "Apple", "USD", "nasdaq");
    create_transaction_internal(
        &conn,
        make_buy_input("acc-usd", "inst-usd", 2.0, 500_000, 0),
    )
    .unwrap();
    seed_market_price(&conn, "inst-usd", 600_000, "USD");

    let holdings = list_holdings(&conn).unwrap();
    assert_eq!(holdings.len(), 1);
    assert_eq!(holdings[0].market_value_cents, Some(12_000));
    assert_eq!(holdings[0].native_market_value_cents, Some(84_000));
    assert_eq!(holdings[0].unrealized_pnl_cents, Some(2_000));
    assert_eq!(holdings[0].native_unrealized_pnl_cents, Some(14_000));
}

#[test]
fn holdings_native_columns_missing_rate_soft_null() {
    let conn = super::common::open();
    seed_account(&conn, "acc-usd", "美股账户", "investment", "USD", 0);
    seed_fx_history_weeks(&conn, "USD", "CNY", 7.0, &["2026-01-10"]);
    seed_instrument(&conn, "inst-usd", "AAPL", "Apple", "USD", "nasdaq");
    create_transaction_internal(
        &conn,
        make_buy_input("acc-usd", "inst-usd", 2.0, 500_000, 0),
    )
    .unwrap();
    seed_market_price(&conn, "inst-usd", 600_000, "USD");

    let holdings = list_holdings(&conn).unwrap();
    assert_eq!(holdings.len(), 1);
    assert_eq!(holdings[0].market_value_cents, Some(12_000));
    assert_eq!(holdings[0].unrealized_pnl_cents, Some(2_000));
    assert_eq!(holdings[0].native_market_value_cents, None);
    assert_eq!(holdings[0].native_unrealized_pnl_cents, None);
}

#[test]
fn holdings_native_columns_missing_price_stay_null() {
    let conn = super::common::open();
    seed_account(&conn, "acc-cny", "境内账户", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-cny", "510300", "沪深300ETF", "CNY", "sh");
    create_transaction_internal(
        &conn,
        make_trade_input(
            TransactionKind::Buy,
            "acc-cny",
            "inst-cny",
            10.0,
            1_000_000,
            "2026-01-10",
        ),
    )
    .unwrap();

    let holdings = list_holdings(&conn).unwrap();
    assert_eq!(holdings.len(), 1);
    assert_eq!(holdings[0].market_value_cents, None);
    assert_eq!(holdings[0].native_market_value_cents, None);
    assert_eq!(holdings[0].unrealized_pnl_cents, None);
    assert_eq!(holdings[0].native_unrealized_pnl_cents, None);
}

#[test]
fn cumulative_pnl_native_total_converts_legs_at_current_rate() {
    let conn = super::common::open();
    seed_account(&conn, "acc-usd", "美股账户", "investment", "USD", 0);
    seed_fx_history_weeks(
        &conn,
        "USD",
        "CNY",
        7.0,
        &["2026-01-10", "2026-01-20", "2026-02-01", "2026-02-10"],
    );
    seed_exchange_rate(&conn, "USD", "CNY", 7.0);
    seed_instrument(&conn, "inst-usd", "AAPL", "Apple", "USD", "unknown");
    create_transaction_internal(
        &conn,
        make_buy_input("acc-usd", "inst-usd", 10.0, 1_000_000, 0),
    )
    .unwrap();
    create_transaction_internal(
        &conn,
        make_sell_input("acc-usd", "inst-usd", 5.0, 1_200_000, 200),
    )
    .unwrap();
    seed_market_price(&conn, "inst-usd", 1_100_000, "USD");
    seed_account(&conn, "acc-cny", "A 股账户", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-cny", "510300", "沪深300ETF", "CNY", "sh");
    create_transaction_internal(
        &conn,
        make_dividend_input("acc-cny", "inst-cny", 2_000, "CNY"),
    )
    .unwrap();

    let total = query_cumulative_pnl_native_total(&conn).unwrap();
    assert_eq!(total.native_currency, "CNY");
    assert_eq!(total.total_cents, 14_800 * 7 + 2_000);
}

#[test]
fn cumulative_pnl_native_total_includes_hidden_accounts() {
    let conn = super::common::open();
    seed_account(&conn, "acc-h", "隐藏投资账户", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-h", "HID", "隐藏标的", "CNY", "sh");
    create_transaction_internal(&conn, make_dividend_input("acc-h", "inst-h", 4_000, "CNY"))
        .unwrap();
    conn.execute("UPDATE accounts SET is_hidden=1 WHERE id='acc-h'", [])
        .unwrap();

    let total = query_cumulative_pnl_native_total(&conn).unwrap();
    assert_eq!(total.total_cents, 4_000, "隐藏账户的分红腿照常计入");
}

#[test]
fn cumulative_pnl_native_total_missing_rate_raises_coded_error() {
    let conn = super::common::open();
    seed_account(&conn, "acc-usd", "美股账户", "investment", "USD", 0);
    seed_fx_history_weeks(&conn, "USD", "CNY", 7.0, &["2026-02-10"]);
    seed_instrument(&conn, "inst-usd", "AAPL", "Apple", "USD", "unknown");
    create_transaction_internal(
        &conn,
        make_dividend_input("acc-usd", "inst-usd", 1_000, "USD"),
    )
    .unwrap();

    let err = query_cumulative_pnl_native_total(&conn).unwrap_err();
    assert!(
        err.is_code("fx.rate-missing"),
        "缺汇率应报 fx.rate-missing，实际 {err:?}"
    );
}

#[test]
fn cumulative_pnl_native_total_skips_unpriced_holding() {
    let conn = super::common::open();
    seed_account(&conn, "acc-cny", "境内账户", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-cny", "510300", "沪深300ETF", "CNY", "sh");
    create_transaction_internal(
        &conn,
        make_trade_input(
            TransactionKind::Buy,
            "acc-cny",
            "inst-cny",
            10.0,
            1_000_000,
            "2026-01-10",
        ),
    )
    .unwrap();
    create_transaction_internal(
        &conn,
        make_dividend_input("acc-cny", "inst-cny", 2_500, "CNY"),
    )
    .unwrap();

    let total = query_cumulative_pnl_native_total(&conn).unwrap();
    assert_eq!(total.total_cents, 2_500);
}

#[test]
fn cumulative_pnl_native_total_aggregates_per_currency_before_converting() {
    let conn = super::common::open();
    seed_account(&conn, "acc-usd", "美股账户", "investment", "USD", 0);
    seed_account(&conn, "acc-hkd", "港股账户", "investment", "HKD", 0);
    seed_account(&conn, "acc-cny", "A股账户", "investment", "CNY", 0);
    seed_fx_history_weeks(&conn, "USD", "CNY", 7.3, &["2026-02-10"]);
    seed_fx_history_weeks(&conn, "HKD", "CNY", 0.92, &["2026-02-10"]);
    seed_exchange_rate(&conn, "USD", "CNY", 7.3);
    seed_exchange_rate(&conn, "HKD", "CNY", 0.92);
    seed_instrument(&conn, "inst-usd", "AAPL", "Apple", "USD", "unknown");
    seed_instrument(&conn, "inst-hkd", "00700", "Tencent", "HKD", "hk");
    seed_instrument(&conn, "inst-cny", "510300", "沪深300ETF", "CNY", "sh");

    for _ in 0..3 {
        create_transaction_internal(&conn, make_dividend_input("acc-usd", "inst-usd", 1, "USD"))
            .unwrap();
    }
    create_transaction_internal(
        &conn,
        make_dividend_input("acc-hkd", "inst-hkd", 100, "HKD"),
    )
    .unwrap();
    create_transaction_internal(
        &conn,
        make_dividend_input("acc-cny", "inst-cny", 500, "CNY"),
    )
    .unwrap();

    let total = query_cumulative_pnl_native_total(&conn).unwrap();
    assert_eq!(total.native_currency, "CNY");
    assert_eq!(total.total_cents, 22 + 92 + 500);
}

#[test]
fn cumulative_pnl_native_total_missing_rate_errors_even_when_currency_nets_to_zero() {
    let conn = super::common::open();
    seed_account(&conn, "acc-usd", "美股账户", "investment", "USD", 0);
    seed_fx_history_weeks(&conn, "USD", "CNY", 7.0, &["2026-01-10", "2026-02-10"]);
    seed_instrument(&conn, "inst-usd", "AAPL", "Apple", "USD", "unknown");
    create_transaction_internal(
        &conn,
        make_buy_input("acc-usd", "inst-usd", 10.0, 1_000_000, 0),
    )
    .unwrap();
    seed_market_price(&conn, "inst-usd", 999_000, "USD");
    create_transaction_internal(
        &conn,
        make_dividend_input("acc-usd", "inst-usd", 1_000, "USD"),
    )
    .unwrap();

    let err = query_cumulative_pnl_native_total(&conn).unwrap_err();
    assert!(
        err.is_code("fx.rate-missing"),
        "外币净额为 0 但缺汇率仍应报 fx.rate-missing，实际 {err:?}"
    );
}

#[test]
fn cumulative_pnl_native_total_reads_base_currency_and_fx_rate_once_per_currency() {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    let mut conn = super::common::open();
    seed_account(&conn, "acc-usd", "美股账户", "investment", "USD", 0);
    seed_account(&conn, "acc-cny", "A股账户", "investment", "CNY", 0);
    seed_fx_history_weeks(&conn, "USD", "CNY", 7.0, &["2026-02-10"]);
    seed_exchange_rate(&conn, "USD", "CNY", 7.0);
    seed_instrument(&conn, "inst-usd", "AAPL", "Apple", "USD", "unknown");
    seed_instrument(&conn, "inst-cny", "510300", "沪深300ETF", "CNY", "sh");

    for _ in 0..5 {
        create_transaction_internal(
            &conn,
            make_dividend_input("acc-usd", "inst-usd", 100, "USD"),
        )
        .unwrap();
        create_transaction_internal(
            &conn,
            make_dividend_input("acc-cny", "inst-cny", 100, "CNY"),
        )
        .unwrap();
    }

    let base_currency_reads = Arc::new(AtomicUsize::new(0));
    let fx_rate_reads = Arc::new(AtomicUsize::new(0));
    let base_clone = Arc::clone(&base_currency_reads);
    let fx_clone = Arc::clone(&fx_rate_reads);
    conn.trace_v2(
        rusqlite::trace::TraceEventCodes::SQLITE_TRACE_STMT,
        Some(move |ev: rusqlite::trace::TraceEvent<'_>| {
            if let rusqlite::trace::TraceEvent::Stmt(_, sql) = ev {
                if sql.contains("app_settings") {
                    base_clone.fetch_add(1, Ordering::Relaxed);
                }
                if sql.contains("FROM exchange_rates") {
                    fx_clone.fetch_add(1, Ordering::Relaxed);
                }
            }
        }),
    )
    .unwrap();

    let total = query_cumulative_pnl_native_total(&conn).unwrap();
    conn.trace_v2(
        rusqlite::trace::TraceEventCodes::empty(),
        None::<fn(rusqlite::trace::TraceEvent<'_>)>,
    )
    .unwrap();
    assert_eq!(total.total_cents, 500 * 7 + 500);
    assert_eq!(
        base_currency_reads.load(Ordering::Relaxed),
        1,
        "base_currency 应只查 1 次"
    );
    assert_eq!(
        fx_rate_reads.load(Ordering::Relaxed),
        1,
        "USD 汇率应只查 1 次"
    );
}
