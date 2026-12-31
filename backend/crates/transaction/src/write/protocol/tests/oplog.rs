use ledger_infra::db::open_connection_in;
use ledger_test_support::{self as test_support, ScratchDir};

use crate::tests::common::make_input;
use ledger_transaction::TransactionKind;
use ledger_transaction::{create_transaction_internal, delete_transaction_internal};

fn dirty_count(conn: &rusqlite::Connection) -> i64 {
    conn.query_row(
        "SELECT COUNT(*) FROM sync_dirty WHERE entity_type = 'transactions'",
        [],
        |r| r.get(0),
    )
    .unwrap()
}

#[test]
fn file_db_create_and_delete_land_sync_dirty_when_enabled() {
    let dir = ScratchDir::new("tx-single-db-dirty");
    let conn = open_connection_in(dir.path()).unwrap();
    test_support::seed_account(&conn, "acc-file", "现金", "cash", "CNY", 0);
    conn.execute("UPDATE sync_state SET enabled = 1 WHERE id = 1", [])
        .unwrap();

    let created = create_transaction_internal(
        &conn,
        make_input("acc-file", TransactionKind::Expense, 500, "2026-01-10"),
    )
    .unwrap();
    assert_eq!(dirty_count(&conn), 1);

    delete_transaction_internal(&conn, &created.id).unwrap();
    assert_eq!(
        dirty_count(&conn),
        1,
        "同一交易创建后软删应合并为 1 条 sync_dirty"
    );
}

#[test]
fn file_db_failed_write_rolls_back_row_and_sync_dirty() {
    let dir = ScratchDir::new("tx-single-db-rollback");
    let conn = open_connection_in(dir.path()).unwrap();
    test_support::seed_account(&conn, "acc-file", "现金", "cash", "CNY", 0);
    test_support::block_op_writes(&conn);

    let err = create_transaction_internal(
        &conn,
        make_input("acc-file", TransactionKind::Expense, 500, "2026-01-10"),
    )
    .unwrap_err();
    test_support::assert_op_write_failure(&err);

    let tx_rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM transactions", [], |r| r.get(0))
        .unwrap();
    assert_eq!(tx_rows, 0, "sync_dirty 写失败时业务行必须随事务回滚");
    assert_eq!(dirty_count(&conn), 0);
}
