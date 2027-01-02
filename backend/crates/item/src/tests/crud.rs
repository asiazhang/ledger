use rusqlite::Connection;

use crate::domain::{
    create_item, delete_item, dispose_item, list_items, restore_item, update_item,
};
use crate::model::{ItemDisposalMethod, ItemDisposeInput, ItemInput, ItemStatus};
use ledger_transaction::TransactionInput;
use ledger_transaction::amount::TransactionKind;
use ledger_transaction::create_transaction_internal;

fn conn() -> Connection {
    ledger_currencies::install_base_currency_hook();
    ledger_accounts::balance::install_balance_refresh_hook();
    ledger_test_support::open_bare()
}

fn input(name: &str, date: &str, cost_cents: i64) -> ItemInput {
    ItemInput {
        name: name.into(),
        purchase_date: date.into(),
        total_cost_cents: cost_cents,
        currency_code: "CNY".into(),
        note: None,
        purchase_transaction_id: None,
    }
}

fn seed_purchase_tx(conn: &Connection, date: &str, cost_cents: i64, currency: &str) -> String {
    seed_purchase_tx_with_rate(conn, date, cost_cents, currency, None)
}

pub(super) fn seed_purchase_tx_with_rate(
    conn: &Connection,
    date: &str,
    cost_cents: i64,
    currency: &str,
    fx_rate: Option<f64>,
) -> String {
    let scaffold_exists: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM accounts WHERE id='acc-item-scaffold'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    if scaffold_exists == 0 {
        ledger_test_support::seed_account(
            conn,
            "acc-item-scaffold",
            "物品脚手架",
            "cash",
            currency,
            0,
        );
    }
    create_transaction_internal(
        conn,
        TransactionInput {
            funding: Vec::new(),
            merchant_name: None,
            policy_id: None,
            loan_id: None,
            kind: TransactionKind::Expense,
            amount_cents: cost_cents,
            currency_code: currency.into(),
            account_id: Some("acc-item-scaffold".into()),
            to_account_id: None,
            category_id: None,
            merchant_id: None,
            refund_of_transaction_id: None,
            funding_account_id: None,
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
            fx_rate,
            purchases: Vec::new(),
        },
    )
    .unwrap()
    .id
}

fn linked_input(name: &str, date: &str, cost_cents: i64, tx_id: &str) -> ItemInput {
    ItemInput {
        purchase_transaction_id: Some(tx_id.into()),
        ..input(name, date, cost_cents)
    }
}

fn seed(conn: &Connection, name: &str, date: &str, cost_cents: i64) -> String {
    let tx = seed_purchase_tx(conn, date, cost_cents, "CNY");
    create_item(conn, linked_input(name, date, cost_cents, &tx), &mut || {}).unwrap()
}

#[test]
fn update_item_persists_fields_and_increments_version() {
    let conn = conn();
    let id = seed(&conn, "iPhone", "2026-01-15", 599_900);
    let before = &list_items(&conn).unwrap()[0].item;
    let created_at = before.created_at.clone();

    let mut fired = 0;
    update_item(
        &conn,
        &id,
        input("iPhone 15", "2026-01-20", 800_000),
        &mut || fired += 1,
    )
    .unwrap();
    assert_eq!(fired, 1, "修改成功应恰好发出一次失效信号");

    let items = list_items(&conn).unwrap();
    let item = &items[0].item;
    assert_eq!(item.id, id, "id 不变");
    assert_eq!(item.name, "iPhone 15");
    assert_eq!(item.purchase_date, "2026-01-20");
    assert_eq!(item.total_cost_cents, 800_000);
    assert_eq!(item.cost_native_cents, 800_000);
    assert_eq!(item.version, 2, "版本应递增");
    assert_eq!(item.created_at, created_at, "created_at 应保留");
    assert!(item.updated_at >= created_at, "updated_at 应刷新");
    assert_eq!(item.status, ItemStatus::InUse, "状态不动");
    assert_eq!(item.disposal_date, None, "处置字段不动");
    assert_eq!(item.residual_value_cents, None);
    assert!(!item.is_deleted);
}

#[test]
fn update_item_replaces_note_whole_field() {
    let conn = conn();
    let id = seed(&conn, "水杯", "2026-01-15", 5_000);
    update_item(&conn, &id, input("水杯", "2026-01-15", 5_000), &mut || {}).unwrap();
    assert_eq!(list_items(&conn).unwrap()[0].item.note, None);
    let mut inp2 = input("水杯", "2026-01-15", 5_000);
    inp2.note = Some("陶瓷".into());
    update_item(&conn, &id, inp2, &mut || {}).unwrap();
    assert_eq!(
        list_items(&conn).unwrap()[0].item.note.as_deref(),
        Some("陶瓷")
    );
}

#[test]
fn update_item_rejects_missing_id() {
    let conn = conn();
    let mut fired = 0;
    let err = update_item(
        &conn,
        "no-such-id",
        input("幽灵", "2026-01-15", 100),
        &mut || fired += 1,
    )
    .unwrap_err();
    assert!(err.to_string().contains("物品不存在"));
    assert_eq!(fired, 0, "失败不应发出失效信号");
}

#[test]
fn update_item_rejects_soft_deleted_id() {
    let conn = conn();
    let id = seed(&conn, "耳机", "2026-03-01", 20_000);
    conn.execute("UPDATE items SET is_deleted=1", []).unwrap();
    let err = update_item(&conn, &id, input("耳机", "2026-03-01", 20_000), &mut || {}).unwrap_err();
    assert!(err.to_string().contains("物品不存在"));
}

#[test]
fn update_item_validates_like_create() {
    let conn = conn();
    let id = seed(&conn, "耳机", "2026-03-01", 20_000);
    for bad in [
        input("  ", "2026-03-01", 20_000),
        input("耳机", "2026-03-01", 0),
        input("耳机", "2026/03/01", 20_000),
    ] {
        let err = update_item(&conn, &id, bad, &mut || {}).unwrap_err();
        assert!(
            err.to_string().contains("不能为空")
                || err.to_string().contains("必须大于 0")
                || err.to_string().contains("日期格式无效"),
            "应报校验错误: {err}"
        );
    }
    let mut inp = input("耳机", "2026-03-01", 20_000);
    inp.currency_code = "XYZ".into();
    let err = update_item(&conn, &id, inp, &mut || {}).unwrap_err();
    assert!(err.to_string().contains("汇率"));
}

#[test]
fn update_item_rejects_purchase_date_after_disposal_date() {
    let conn = conn();
    let id = seed(&conn, "旧手机", "2025-01-01", 300_000);
    conn.execute(
        "UPDATE items SET status='disposed', disposal_date='2025-06-01' WHERE id=?1",
        [&id],
    )
    .unwrap();
    let err = update_item(
        &conn,
        &id,
        input("旧手机", "2025-06-02", 300_000),
        &mut || {},
    )
    .unwrap_err();
    assert!(err.to_string().contains("晚于处置日期"));
    assert_eq!(list_items(&conn).unwrap()[0].item.version, 1);
}

#[test]
fn create_item_rejects_blank_name() {
    let conn = conn();
    let tx = seed_purchase_tx(&conn, "2026-01-15", 100, "CNY");
    let mut fired = 0;
    let err = create_item(
        &conn,
        linked_input("  ", "2026-01-15", 100, &tx),
        &mut || fired += 1,
    )
    .unwrap_err();
    assert!(err.to_string().contains("物品名称不能为空"));
    assert_eq!(fired, 0, "校验失败不应发出失效信号");
    assert!(list_items(&conn).unwrap().is_empty());
}

#[test]
fn delete_item_soft_deletes_and_filters_from_list() {
    let conn = conn();
    let old = seed(&conn, "旧手机", "2025-06-01", 300_000);
    seed(&conn, "新手机", "2026-01-15", 599_900);

    let mut fired = 0;
    delete_item(&conn, &old, &mut || fired += 1).unwrap();
    assert_eq!(fired, 1, "删除成功应恰好发出一次失效信号");

    let items = list_items(&conn).unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].item.name, "新手机");

    let (is_deleted, version): (i64, i64) = conn
        .query_row(
            "SELECT is_deleted, version FROM items WHERE id=?1",
            rusqlite::params![old],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(is_deleted, 1, "应为软删除标记而非物理移除");
    assert_eq!(version, 2, "删除应自增 version");
}

#[test]
fn delete_item_missing_id_errors_without_signal() {
    let conn = conn();
    let mut fired = 0;
    let err = delete_item(&conn, "no-such-id", &mut || fired += 1).unwrap_err();
    assert!(err.to_string().contains("物品不存在"));
    assert_eq!(fired, 0, "删除失败不应发出失效信号");

    let id = seed(&conn, "水杯", "2026-01-15", 100);
    delete_item(&conn, &id, &mut || {}).unwrap();
    let err = delete_item(&conn, &id, &mut || fired += 1).unwrap_err();
    assert!(err.to_string().contains("物品不存在"));
    assert_eq!(fired, 0);
}

fn dispose_input(date: &str, residual: Option<i64>) -> ItemDisposeInput {
    ItemDisposeInput {
        disposal_date: date.into(),
        residual_value_cents: residual,
        disposal_method: Some(ItemDisposalMethod::Sold),
        disposal_note: None,
    }
}

#[test]
fn dispose_item_rejects_missing_and_soft_deleted() {
    let conn = conn();
    let id = seed(&conn, "耳机", "2026-03-01", 20_000);
    conn.execute("UPDATE items SET is_deleted=1", []).unwrap();
    for id in ["no-such-id", id.as_str()] {
        let mut fired = 0;
        let err = dispose_item(&conn, id, dispose_input("2026-03-05", None), &mut || {
            fired += 1
        })
        .unwrap_err();
        assert!(err.to_string().contains("物品不存在"), "应报不存在: {err}");
        assert_eq!(fired, 0, "失败不应发出失效信号");
    }
}

#[test]
fn dispose_item_validates_date_and_residual() {
    let conn = conn();
    let id = seed(&conn, "手机", "2026-01-01", 100_000);
    for (bad, fragment) in [
        (dispose_input("2026/01/10", None), "日期格式无效"),
        (dispose_input("2025-12-31", None), "早于购买日期"),
        (dispose_input("2099-12-31", None), "不能晚于今天"),
        (dispose_input("2026-01-10", Some(-1)), "残值不能为负"),
    ] {
        let err = dispose_item(&conn, &id, bad, &mut || {}).unwrap_err();
        assert!(
            err.to_string().contains(fragment),
            "应含「{fragment}」: {err}"
        );
    }
    let item = &list_items(&conn).unwrap()[0].item;
    assert_eq!(item.status, ItemStatus::InUse);
    assert_eq!(item.version, 1);
}

#[test]
fn dispose_item_requires_disposal_method() {
    let conn = conn();
    let id = seed(&conn, "平板", "2026-01-01", 300_000);
    let mut fired = 0;
    let err = dispose_item(
        &conn,
        &id,
        ItemDisposeInput {
            disposal_date: "2026-01-10".into(),
            residual_value_cents: None,
            disposal_method: None,
            disposal_note: None,
        },
        &mut || fired += 1,
    )
    .unwrap_err();
    assert_eq!(err.code(), Some("item.disposal-method-required"));
    assert_eq!(fired, 0);
}

#[test]
fn dispose_method_note_zero_residual_and_restore() {
    let conn = conn();
    let id = seed(&conn, "相机", "2026-01-01", 500_000);

    dispose_item(
        &conn,
        &id,
        ItemDisposeInput {
            disposal_date: "2026-01-10".into(),
            residual_value_cents: Some(200_000),
            disposal_method: Some(ItemDisposalMethod::Sold),
            disposal_note: Some("  闲鱼出  ".into()),
        },
        &mut || {},
    )
    .unwrap();
    let item = &list_items(&conn).unwrap()[0].item;
    assert_eq!(item.status, ItemStatus::Disposed);
    assert_eq!(item.disposal_method, Some(ItemDisposalMethod::Sold));
    assert_eq!(item.residual_value_cents, Some(200_000));
    assert_eq!(item.disposal_note.as_deref(), Some("闲鱼出"));

    dispose_item(
        &conn,
        &id,
        ItemDisposeInput {
            disposal_date: "2026-01-11".into(),
            residual_value_cents: Some(99_999),
            disposal_method: Some(ItemDisposalMethod::Scrapped),
            disposal_note: Some("  ".into()),
        },
        &mut || {},
    )
    .unwrap();
    let item = &list_items(&conn).unwrap()[0].item;
    assert_eq!(item.disposal_method, Some(ItemDisposalMethod::Scrapped));
    assert_eq!(item.residual_value_cents, None);
    assert_eq!(item.disposal_note, None);

    let mut fired = 0;
    restore_item(&conn, &id, &mut || fired += 1).unwrap();
    assert_eq!(fired, 1);
    let item = &list_items(&conn).unwrap()[0].item;
    assert_eq!(item.status, ItemStatus::InUse);
    assert_eq!(item.disposal_date, None);
    assert_eq!(item.residual_value_cents, None);
    assert_eq!(item.disposal_method, None);
    assert_eq!(item.disposal_note, None);
}

#[test]
fn list_items_exposes_source_transaction_category_id() {
    let conn = conn();
    let now = ledger_infra::db::now_iso();
    conn.execute(
        "INSERT INTO categories (id, name, kind, created_at, updated_at, version, device_id, is_deleted) \
         VALUES ('cat-digital', '数码', 'expense', ?1, ?1, 1, 'd1', 0)",
        [&now],
    )
    .unwrap();
    let tx_id = seed_purchase_tx(&conn, "2026-01-01", 800_000, "CNY");
    conn.execute(
        "UPDATE transactions SET category_id='cat-digital' WHERE id=?1",
        [&tx_id],
    )
    .unwrap();
    create_item(
        &conn,
        ItemInput {
            purchase_transaction_id: Some(tx_id.clone()),
            ..input("相机", "2026-01-01", 800_000)
        },
        &mut || {},
    )
    .unwrap();

    let rows = list_items(&conn).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].category_id.as_deref(), Some("cat-digital"));

    conn.execute(
        "UPDATE transactions SET category_id=NULL WHERE id=?1",
        [&tx_id],
    )
    .unwrap();
    let rows = list_items(&conn).unwrap();
    assert_eq!(rows[0].category_id, None);
}
