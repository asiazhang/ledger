use ledger_test_support as test_support;
use ledger_transaction::TransactionInput;
use ledger_transaction::TransactionPurchaseInput;
use ledger_transaction::amount::TransactionKind;

use crate::tests::common::make_input;

fn item(name: &str, quantity: i64, unit_price_cents: Option<i64>) -> TransactionPurchaseInput {
    TransactionPurchaseInput {
        name: name.into(),
        quantity,
        category_id: None,
        unit_price_cents,
    }
}

fn multi_item_input() -> TransactionInput {
    TransactionInput {
        purchases: vec![
            item("猫粮", 1, Some(5990)),
            item("洗衣液", 2, None),
            item("纸巾", 3, None),
        ],
        ..make_input("acc-a", TransactionKind::Expense, 10000, "2026-01-01")
    }
}

fn seed(conn: &rusqlite::Connection) {
    test_support::seed_account(conn, "acc-a", "现金", "cash", "CNY", 0);
}

#[test]
fn create_marks_parent_transaction_dirty_with_purchases() {
    let conn = crate::tests::common::open_wired();
    conn.execute("UPDATE sync_state SET enabled = 1 WHERE id = 1", [])
        .unwrap();
    seed(&conn);
    conn.execute("DELETE FROM sync_dirty", []).unwrap();
    let created =
        ledger_transaction::create_transaction_internal(&conn, multi_item_input()).unwrap();

    let dirty: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sync_dirty WHERE entity_type = 'transactions' AND entity_id = ?1",
            rusqlite::params![created.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(dirty, 1);
    let saved = ledger_transaction::get_transaction_internal(&conn, &created.id).unwrap();
    assert_eq!(saved.purchases.len(), 3);
    assert_eq!(saved.purchases[0].name, "猫粮");
    assert_eq!(saved.purchases[0].unit_price_cents, Some(5990));
    assert_eq!(saved.purchases[1].unit_price_cents, None);
}

#[test]
fn create_rejects_purchases_on_investment_kinds() {
    let conn = crate::tests::common::open_wired();
    test_support::seed_account(&conn, "acc-inv", "acc-inv", "investment", "CNY", 0);
    let mut input = crate::tests::common::make_buy_input("acc-inv", "inst-guard", 1.0, 100, 0);
    input.purchases = vec![item("猫粮", 1, None)];
    let err = ledger_transaction::create(&conn, input).unwrap_err();
    assert_eq!(err.code(), Some("transaction.purchase-item-unsupported"));
}

#[test]
fn delete_invalidates_purchases_without_deleting_rows() {
    let conn = crate::tests::common::open_wired();
    seed(&conn);
    let created =
        ledger_transaction::create_transaction_internal(&conn, multi_item_input()).unwrap();

    ledger_transaction::delete_transaction_internal(&conn, &created.id).unwrap();

    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM transaction_purchases WHERE transaction_id=?1",
            rusqlite::params![created.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 3, "软删不改写子行");
}
