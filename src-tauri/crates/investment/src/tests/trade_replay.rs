use ledger_transaction::amount::TransactionKind;
use ledger_transaction::command::{
    ConvertCommandFields, InvestmentCommandFields, SplitCommandFields,
};
use ledger_transaction::{NormalizedTransaction, create_transaction_internal};

use super::super::*;
use super::common::*;
use ledger_test_support::{seed_account, seed_instrument};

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
    let conn = super::common::open();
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
    let conn = super::common::open();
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
    let conn = super::common::open();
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
    let conn = super::common::open();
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

#[test]
fn replay_planners_reject_deleted_and_missing_accounts_with_account_not_found() {
    let conn = super::common::open();
    seed_account(&conn, "acc-dead", "已删投资户", "investment", "CNY", 0);
    seed_instrument(&conn, "inst-out", "006793", "转出基金", "CNY", "unknown");
    seed_instrument(&conn, "inst-in", "519700", "转入基金", "CNY", "unknown");
    create_transaction_internal(
        &conn,
        make_trade_input(
            TransactionKind::Buy,
            "acc-dead",
            "inst-out",
            10.0,
            10_000,
            "2026-01-10",
        ),
    )
    .unwrap();
    conn.execute("UPDATE accounts SET is_deleted=1 WHERE id='acc-dead'", [])
        .unwrap();

    for target in ["acc-dead", "acc-missing"] {
        let buy_err = trade::replay_plan(
            &conn,
            TransactionKind::Buy,
            &replay_row(TransactionKind::Buy, target, 1_000),
            &replay_fields("inst-out", 1.0),
        )
        .err()
        .expect("重放买入应拒绝已删/缺失账户");
        assert_eq!(
            buy_err.code(),
            Some("account.not-found"),
            "buy {target}: {buy_err:?}"
        );

        let sell_err = trade::replay_plan(
            &conn,
            TransactionKind::Sell,
            &replay_row(TransactionKind::Sell, target, 1_000),
            &replay_fields("inst-out", 1.0),
        )
        .err()
        .expect("重放卖出应拒绝已删/缺失账户");
        assert_eq!(
            sell_err.code(),
            Some("account.not-found"),
            "sell {target}: {sell_err:?}"
        );

        let convert_err = trade::replay_convert_plan(
            &conn,
            &replay_row(TransactionKind::Convert, target, 1_000),
            &ConvertCommandFields {
                instrument_id: "inst-out".into(),
                quantity: 10.0,
                to_instrument_id: "inst-in".into(),
                to_quantity: 10.0,
                out_amount_cents: 1_000,
                in_amount_cents: 1_000,
                fee_cents: 0,
                carried_cost_cents: 1_000,
            },
        )
        .err()
        .expect("重放转换应拒绝已删/缺失账户");
        assert_eq!(
            convert_err.code(),
            Some("account.not-found"),
            "convert {target}: {convert_err:?}"
        );

        let split_err = trade::replay_split_plan(
            &conn,
            &replay_row(TransactionKind::Split, target, 0),
            &SplitCommandFields {
                instrument_id: "inst-out".into(),
                delta_quantity: 1.0,
                final_quantity: 11.0,
                total_cost_cents: 1_000,
            },
            None,
        )
        .err()
        .expect("重放份额调整应拒绝已删/缺失账户");
        assert_eq!(
            split_err.code(),
            Some("account.not-found"),
            "split {target}: {split_err:?}"
        );
    }
}
