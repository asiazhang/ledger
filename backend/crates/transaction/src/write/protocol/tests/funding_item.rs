use ledger_test_support as test_support;
use ledger_transaction::TransactionFundingInput;
use ledger_transaction::TransactionInput;
use ledger_transaction::amount::TransactionKind;

use crate::tests::common::make_input;

fn item(account_id: &str, amount_cents: i64, label: Option<&str>) -> TransactionFundingInput {
    TransactionFundingInput {
        account_id: account_id.into(),
        amount_cents,
        label: label.map(String::from),
    }
}

fn combined_payment_input() -> TransactionInput {
    TransactionInput {
        account_id: None,
        funding: vec![
            item("acc-wallet", 2853, None),
            item("acc-balance", 25307, None),
        ],
        ..make_input("", TransactionKind::Expense, 28160, "2026-01-01")
    }
}

fn cached(conn: &rusqlite::Connection, id: &str) -> i64 {
    conn.query_row(
        "SELECT balance_cents FROM account_balance_cache WHERE account_id=?1",
        rusqlite::params![id],
        |r| r.get(0),
    )
    .unwrap()
}

fn seed(conn: &rusqlite::Connection) {
    test_support::seed_account(conn, "acc-wallet", "小金库", "cash", "CNY", 0);
    test_support::seed_account(conn, "acc-balance", "余额", "cash", "CNY", 0);
}

#[test]
fn create_marks_parent_transaction_dirty_with_funding_breakdown() {
    let conn = crate::tests::common::open_wired();
    conn.execute("UPDATE sync_state SET enabled = 1 WHERE id = 1", [])
        .unwrap();
    seed(&conn);
    conn.execute("DELETE FROM sync_dirty", []).unwrap();
    let created =
        ledger_transaction::create_transaction_internal(&conn, combined_payment_input()).unwrap();

    let dirty: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sync_dirty WHERE entity_type = 'transactions' AND entity_id = ?1",
            rusqlite::params![created.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(dirty, 1);
    let detail = ledger_transaction::get_transaction_internal(&conn, &created.id).unwrap();
    assert_eq!(detail.fundings.len(), 2);
    assert_eq!(detail.fundings[0].account_id, "acc-wallet");
    assert_eq!(detail.fundings[1].amount_cents, 25307);
}

#[test]
fn update_multi_to_single_conversion_restores_main_account() {
    let conn = crate::tests::common::open_wired();
    seed(&conn);
    let created =
        ledger_transaction::create_transaction_internal(&conn, combined_payment_input()).unwrap();

    ledger_transaction::update_transaction_internal(
        &conn,
        &created.id,
        make_input("acc-wallet", TransactionKind::Expense, 28160, "2026-01-01"),
    )
    .unwrap();
    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM transaction_fundings WHERE transaction_id=?1",
            rusqlite::params![created.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 0, "分解被全量语义移除");
    let detail = ledger_transaction::get_transaction_internal(&conn, &created.id).unwrap();
    assert_eq!(detail.account_id.as_deref(), Some("acc-wallet"));
    assert_eq!(
        cached(&conn, "acc-wallet"),
        -28160,
        "旧出资端 ∪ 新主端并集重算"
    );
    assert_eq!(cached(&conn, "acc-balance"), 0, "原出资端余额恢复");
}

#[test]
fn delete_funding_row_restores_all_funded_accounts() {
    let conn = crate::tests::common::open_wired();
    seed(&conn);
    let created =
        ledger_transaction::create_transaction_internal(&conn, combined_payment_input()).unwrap();

    ledger_transaction::delete_transaction_internal(&conn, &created.id).unwrap();

    assert_eq!(cached(&conn, "acc-wallet"), 0, "删除恢复小金库现金腿");
    assert_eq!(cached(&conn, "acc-balance"), 0, "删除恢复余额账户现金腿");
    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM transaction_fundings WHERE transaction_id=?1",
            rusqlite::params![created.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 2, "子行不随软删删除（失效由主行口径承载）");
}
