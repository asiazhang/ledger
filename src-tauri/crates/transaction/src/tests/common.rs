use ledger_transaction::TransactionInput;
use ledger_transaction::amount::TransactionKind;

use ledger_categories::{CategoryInput, create_category};
use rusqlite::Connection;

pub(crate) fn open_wired() -> Connection {
    ledger_currencies::install_base_currency_hook();
    ledger_accounts::balance::install_balance_refresh_hook();
    ledger_accounts::install_funding_account_hook();
    ledger_investment::install_transaction_hooks();
    ledger_merchants::install_merchant_hooks();
    ledger_item::install_source_hook();
    ledger_policy::install_source_hook();
    ledger_loan::install_source_hook();
    ledger_scheduled::install_plan_source_hook();
    ledger_backup::install_after_commit_hook();
    ledger_test_support::open_bare()
}

pub(crate) fn open_file_wired(db_dir: &std::path::Path) -> Connection {
    ledger_currencies::install_base_currency_hook();
    ledger_accounts::balance::install_balance_refresh_hook();
    ledger_accounts::install_funding_account_hook();
    ledger_investment::install_transaction_hooks();
    ledger_merchants::install_merchant_hooks();
    ledger_item::install_source_hook();
    ledger_policy::install_source_hook();
    ledger_loan::install_source_hook();
    ledger_scheduled::install_plan_source_hook();
    ledger_test_support::open_file_bare(db_dir)
}

pub(crate) fn open_file_scratch_wired(tag: &str) -> (Connection, ledger_test_support::ScratchDir) {
    let dir = ledger_test_support::ScratchDir::new(tag);
    let conn = open_file_wired(dir.path());
    (conn, dir)
}

pub(crate) fn make_input(
    account_id: &str,
    kind: TransactionKind,
    amount: i64,
    date: &str,
) -> TransactionInput {
    TransactionInput {
        funding: Vec::new(),
        merchant_name: None,
        policy_id: None,
        loan_id: None,
        kind,
        amount_cents: amount,
        currency_code: "CNY".into(),
        account_id: Some(account_id.into()),
        to_account_id: None,
        funding_account_id: None,
        category_id: None,
        merchant_id: None,
        refund_of_transaction_id: None,
        source_order_no: None,
        note: None,
        date: date.into(),
        instrument_id: None,
        quantity: None,
        price_cents: None,
        fee_cents: None,
        to_instrument_id: None,
        to_quantity: None,
        out_amount_cents: None,
        in_amount_cents: None,
        idempotency_key: None,
        origin: None,
        fx_rate: None,
        purchases: Vec::new(),
    }
}

pub(crate) fn make_buy_input(
    account_id: &str,
    instrument_id: &str,
    qty: f64,
    price: i64,
    fee: i64,
) -> TransactionInput {
    TransactionInput {
        funding: Vec::new(),
        merchant_name: None,
        policy_id: None,
        loan_id: None,
        kind: TransactionKind::Buy,
        amount_cents: 0,
        currency_code: "USD".into(),
        account_id: Some(account_id.into()),
        to_account_id: None,
        funding_account_id: None,
        category_id: None,
        merchant_id: None,
        refund_of_transaction_id: None,
        source_order_no: None,
        note: None,
        date: "2026-01-10".into(),
        instrument_id: Some(instrument_id.into()),
        quantity: Some(qty),
        price_cents: Some(price),
        fee_cents: Some(fee),
        to_instrument_id: None,
        to_quantity: None,
        out_amount_cents: None,
        in_amount_cents: None,
        idempotency_key: None,
        origin: None,
        fx_rate: None,
        purchases: Vec::new(),
    }
}

pub(crate) fn seed_category(conn: &Connection, name: &str, kind: &str) -> String {
    create_category(
        conn,
        CategoryInput {
            name: name.into(),
            kind: kind.into(),
            parent_id: None,
            icon: None,
        },
    )
    .unwrap()
}
