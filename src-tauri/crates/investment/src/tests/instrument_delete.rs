use rusqlite::{Connection, params};

use super::super::*;
use super::common::*;
use ledger_test_support::seed_market_price;

fn count_instruments(conn: &Connection, id: &str) -> i64 {
    conn.query_row(
        "SELECT COUNT(*) FROM instruments WHERE id=?1",
        params![id],
        |r| r.get(0),
    )
    .unwrap()
}

#[test]
fn delete_manual_instrument_without_trades_succeeds() {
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
    seed_market_price(&conn, "inst-manual-1", 13_180, "CNY");

    delete_instrument(&conn, "inst-manual-1").unwrap();

    assert_eq!(
        count_instruments(&conn, "inst-manual-1"),
        0,
        "自建标的应被物理删除"
    );
    let mp: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM market_prices WHERE instrument_id='inst-manual-1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(mp, 0, "现价缓存应随标的删除级联消失");
}

#[test]
fn delete_missing_instrument_not_found() {
    let conn = super::common::open();
    let err = delete_instrument(&conn, "不存在的id").unwrap_err();
    assert!(
        err.to_string().contains("标的 不存在的id 不存在"),
        "删除不存在的标的应报 NotFound：{err}"
    );
}
