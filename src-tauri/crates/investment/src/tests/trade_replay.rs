use ledger_transaction::amount::TransactionKind;
use ledger_transaction::command::{ConvertCommandFields, InvestmentCommandFields};
use ledger_transaction::{NormalizedTransaction, create_transaction_internal};

use super::super::*;
use super::common::*;
use tauri_app_lib::test_support::{open, seed_account, seed_instrument};

fn replay_row(kind: TransactionKind, account_id: &str, amount_cents: i64) -> NormalizedTransaction {
    NormalizedTransaction {
        kind,
        amount_cents,
        currency_code: "CNY".into(),
        amount_native_cents: amount_cents,
        fx_rate_used: None,
        fx_rate_source: None,
        account_id: Some(account_id.into()),
        to_account_id: None,
        funding_account_id: None,
        funding: Vec::new(),
        purchases: Vec::new(),
        category_id: None,
        merchant_id: None,
        policy_id: None,
        loan_id: None,
        refund_of_transaction_id: None,
        note: None,
        source_order_no: None,
        date: "2026-01-10".into(),
    }
}

fn replay_fields(instrument_id: &str, quantity: f64) -> InvestmentCommandFields {
    InvestmentCommandFields {
        instrument_id: instrument_id.into(),
        quantity,
        price_cents: 10_000,
        fee_cents: 0,
        cost_per_unit_cents: Some(10_000),
        origin: None,
    }
}

#[test]
fn replay_buy_multi_failure_uses_local_guard_order() {
    let conn = open();
    seed_account(&conn, "acc-rp", "基金户", "investment", "CNY", 0);
    let mut row = replay_row(TransactionKind::Buy, "acc-rp", 1_000);
    row.to_account_id = Some("acc-other".into());
    let err = trade::replay_plan(
        &conn,
        TransactionKind::Buy,
        &row,
        &replay_fields("missing-inst", 0.0),
    )
    .err()
    .expect("多守卫同时失败的重放买入应被拒绝");
    assert_eq!(
        err.code(),
        Some("trade.buy-instrument-not-found"),
        "规范序以本地序为准：先查标的存在，再拒转入账户与数量"
    );
}

#[test]
fn replay_sell_without_holding_is_rejected_by_lot_planning() {
    let conn = open();
    seed_account(&conn, "acc-rp", "基金户", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-rp", "600519", "样本股", "CNY", "sh");
    let row = replay_row(TransactionKind::Sell, "acc-rp", 1_000);
    let err = trade::replay_plan(
        &conn,
        TransactionKind::Sell,
        &row,
        &replay_fields("inst-rp", 1.0),
    )
    .err()
    .expect("无持仓时重放卖出应被批次规划拒绝");
    assert!(
        err.is_code("trade.insufficient-holding"),
        "实际 err: {err:?}"
    );
}

#[test]
fn replay_dividend_multi_failure_uses_local_guard_order() {
    let conn = open();
    seed_account(&conn, "acc-rp", "现金户", "other", "CNY", 0);
    seed_instrument(&conn, "inst-rp", "600519", "样本股", "CNY", "sh");
    let mut row = replay_row(TransactionKind::Dividend, "acc-rp", 0);
    row.to_account_id = Some("acc-other".into());
    let err = trade::replay_plan(
        &conn,
        TransactionKind::Dividend,
        &row,
        &replay_fields("inst-rp", 0.0),
    )
    .err()
    .expect("多守卫同时失败的重放分红应被拒绝");
    assert_eq!(
        err.code(),
        Some("trade.dividend-to-account-forbidden"),
        "规范序以本地序为准：拒转入账户先于金额正数守卫"
    );
}

#[test]
fn replay_convert_with_divergent_carried_cost_parks_with_coded_error() {
    let conn = open();
    seed_account(&conn, "acc-rp", "基金户", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-out", "006793", "转出基金", "CNY", "unknown");
    seed_instrument(&conn, "inst-in", "519700", "转入基金", "CNY", "unknown");
    create_transaction_internal(
        &conn,
        make_trade_input(
            TransactionKind::Buy,
            "acc-rp",
            "inst-out",
            10.0,
            10_000,
            "2026-01-10",
        ),
    )
    .unwrap();

    let row = replay_row(TransactionKind::Convert, "acc-rp", 999_999);
    let fields = ConvertCommandFields {
        instrument_id: "inst-out".into(),
        quantity: 10.0,
        to_instrument_id: "inst-in".into(),
        to_quantity: 10.0,
        out_amount_cents: 1_100,
        in_amount_cents: 1_100,
        fee_cents: 0,
        carried_cost_cents: 999_999,
    };
    let err = trade::replay_convert_plan(&conn, &row, &fields)
        .err()
        .expect("源端结转成本与本机重建不一致时应挂起");
    assert!(
        err.is_code("transaction.convert-carried-cost-mismatch"),
        "实际 err: {err:?}"
    );
}
