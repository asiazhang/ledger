use rusqlite::{Connection, params};

use super::common::insert_instrument_with_source;
use crate::crud::update_instrument_manual;
use ledger_test_support::{assert_op_write_failure, block_op_writes};

fn row_of(conn: &Connection, id: &str) -> (String, String, String, i64) {
    conn.query_row(
        "SELECT symbol, name, market, version FROM instruments WHERE id=?1",
        params![id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )
    .unwrap()
}

#[test]
fn update_manual_instrument_changes_name_and_market_keeps_symbol() {
    let conn = super::common::open();
    insert_instrument_with_source(
        &conn,
        "inst-manual-1",
        "稳稳地幸福",
        "旧名",
        "CNY",
        "unknown",
        "other",
        "manual",
    );

    update_instrument_manual(&conn, "inst-manual-1", "  新名  ", "sh").unwrap();

    let (symbol, name, market, version) = row_of(&conn, "inst-manual-1");
    assert_eq!(symbol, "稳稳地幸福");
    assert_eq!(name, "新名");
    assert_eq!(market, "sh");
    assert_eq!(version, 2);
}

#[test]
fn update_sync_instrument_is_rejected() {
    let conn = super::common::open();
    insert_instrument_with_source(
        &conn,
        "inst-sync-1",
        "600000",
        "浦发银行",
        "CNY",
        "sh",
        "stock",
        "eastmoney",
    );

    let err = update_instrument_manual(&conn, "inst-sync-1", "改名", "sz").unwrap_err();
    assert_eq!(err.code(), Some("instrument.sync-update-forbidden"));
    let (_, name, market, version) = row_of(&conn, "inst-sync-1");
    assert_eq!(name, "浦发银行");
    assert_eq!(market, "sh");
    assert_eq!(version, 1);
}

#[test]
fn update_missing_instrument_not_found() {
    let conn = super::common::open();
    let err = update_instrument_manual(&conn, "不存在的id", "新名", "sh").unwrap_err();
    assert_eq!(err.code(), Some("instrument.not-found"));
}

#[test]
fn update_rejects_empty_name_and_unknown_market() {
    let conn = super::common::open();
    insert_instrument_with_source(
        &conn,
        "inst-manual-1",
        "稳稳地幸福",
        "旧名",
        "CNY",
        "unknown",
        "other",
        "manual",
    );

    let err = update_instrument_manual(&conn, "inst-manual-1", "   ", "sh").unwrap_err();
    assert_eq!(err.code(), Some("instrument.name-required"));

    let err = update_instrument_manual(&conn, "inst-manual-1", "新名", "moon").unwrap_err();
    assert_eq!(err.code(), Some("instrument.market-unknown"));

    let (_, name, market, _) = row_of(&conn, "inst-manual-1");
    assert_eq!(name, "旧名");
    assert_eq!(market, "unknown");
}

#[test]
fn update_fund_instrument_rejects_non_unknown_market() {
    let conn = super::common::open();
    insert_instrument_with_source(
        &conn,
        "inst-fund-1",
        "000001",
        "某基金",
        "CNY",
        "unknown",
        "fund",
        "manual",
    );

    let err = update_instrument_manual(&conn, "inst-fund-1", "某基金改名", "sh").unwrap_err();
    assert_eq!(err.code(), Some("instrument.fund-market-forbidden"));

    update_instrument_manual(&conn, "inst-fund-1", "某基金改名", "unknown").unwrap();
    let (_, name, market, _) = row_of(&conn, "inst-fund-1");
    assert_eq!(name, "某基金改名");
    assert_eq!(market, "unknown");
}

#[test]
fn update_unchanged_name_and_market_is_noop() {
    let conn = super::common::open();
    insert_instrument_with_source(
        &conn,
        "inst-manual-1",
        "稳稳地幸福",
        "稳稳地幸福",
        "CNY",
        "unknown",
        "other",
        "manual",
    );

    update_instrument_manual(&conn, "inst-manual-1", "稳稳地幸福", "unknown").unwrap();

    let (_, _, _, version) = row_of(&conn, "inst-manual-1");
    assert_eq!(version, 1, "名称与市场均未变化时不应 bump version");
}

#[test]
fn update_op_failure_keeps_old_name_and_market() {
    let conn = super::common::open();
    insert_instrument_with_source(
        &conn,
        "inst-manual-1",
        "稳稳地幸福",
        "旧名",
        "CNY",
        "unknown",
        "other",
        "manual",
    );
    block_op_writes(&conn);

    let err = update_instrument_manual(&conn, "inst-manual-1", "新名", "sh").unwrap_err();
    assert_op_write_failure(&err);

    let (_, name, market, version) = row_of(&conn, "inst-manual-1");
    assert_eq!(name, "旧名");
    assert_eq!(market, "unknown");
    assert_eq!(version, 1);
}

#[test]
fn update_records_instrument_dirty_row() {
    let conn = super::common::open();
    conn.execute("UPDATE sync_state SET enabled = 1 WHERE id = 1", [])
        .unwrap();
    insert_instrument_with_source(
        &conn,
        "inst-manual-1",
        "稳稳地幸福",
        "旧名",
        "CNY",
        "unknown",
        "other",
        "manual",
    );
    conn.execute("DELETE FROM sync_dirty", []).unwrap();

    update_instrument_manual(&conn, "inst-manual-1", "新名", "sz").unwrap();

    let dirty: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sync_dirty WHERE entity_type = 'instruments' AND entity_id = 'inst-manual-1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(dirty, 1, "手动编辑应由触发器记录 sync_dirty 供多端同步");
}
