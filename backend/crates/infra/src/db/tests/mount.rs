use ledger_test_support::ScratchDir;

use crate::db::connection::{DB_FILE_NAME, SYNC_DB_FILE_NAME};
use crate::db::{
    open_connection_in, open_connection_readonly_in, open_connection_with_passphrase, reset_db_file,
};

fn temp_dir(tag: &str) -> ScratchDir {
    ScratchDir::new(&format!("db-mount-{tag}"))
}

fn attached_aliases(conn: &rusqlite::Connection) -> Vec<String> {
    let mut stmt = conn
        .prepare("PRAGMA database_list")
        .expect("准备 database_list");
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(1))
        .expect("查询 database_list");
    rows.map(|r| r.expect("database_list 行")).collect()
}

fn main_tables(conn: &rusqlite::Connection) -> Vec<String> {
    let mut stmt = conn
        .prepare("SELECT name FROM main.sqlite_master WHERE type = 'table'")
        .expect("准备 main sqlite_master 查询");
    let rows = stmt.query_map([], |r| r.get::<_, String>(0)).expect("查询");
    rows.map(|r| r.expect("sqlite_master 行")).collect()
}

#[test]
fn fresh_install_lands_single_db_without_sync_db() {
    let dir = temp_dir("single-db");
    let conn = open_connection_in(dir.path()).expect("建连");

    let aliases = attached_aliases(&conn);
    assert!(
        !aliases.iter().any(|a| a == "sync"),
        "单库建连不应挂载 sync：实际 {aliases:?}"
    );
    assert!(
        !dir.path().join(SYNC_DB_FILE_NAME).exists(),
        "单库建连不应创建 sync.db 文件"
    );
    let tables = main_tables(&conn);
    for table in [
        "sync_state",
        "sync_peer_positions",
        "sync_dirty",
        "sync_row_stamps",
    ] {
        assert!(
            tables.iter().any(|t| t == table),
            "单库同步表 {table} 应在 main 中"
        );
    }
}

#[test]
fn encrypted_open_rejects_wrong_passphrase_without_sync_db() {
    let dir = temp_dir("enc-single");
    let db = dir.path().join(DB_FILE_NAME);
    {
        let mut conn = open_connection_with_passphrase(&db, "主口令-正确").expect("建连");
        crate::test_utils::init_test_db(&mut conn);
    }
    assert!(!dir.path().join(SYNC_DB_FILE_NAME).exists());

    let err = open_connection_with_passphrase(&db, "主口令-错误").expect_err("错口令应报错");
    assert_eq!(err.code(), Some("encryption.passphrase-incorrect"));
}

#[test]
fn readonly_connection_does_not_mount_sync_and_rejects_writes() {
    let dir = temp_dir("ro-main");
    drop(open_connection_in(dir.path()).expect("写侧建连"));
    let ro = open_connection_readonly_in(dir.path()).expect("只读建连");
    let aliases = attached_aliases(&ro);
    assert!(
        !aliases.iter().any(|a| a == "sync"),
        "只读连接不应挂载 sync：实际 {aliases:?}"
    );
    let err = ro
        .execute("CREATE TABLE mount_probe(x)", [])
        .expect_err("只读连接对主库写应被拒");
    assert!(
        matches!(
            err,
            rusqlite::Error::SqliteFailure(f, _) if f.code == rusqlite::ErrorCode::ReadOnly
        ),
        "应报只读库错误（SQLITE_READONLY）：{err}"
    );
}

#[test]
fn stale_or_corrupt_sync_db_file_does_not_block_open() {
    let dir = temp_dir("ignore-stale-sync");
    drop(open_connection_in(dir.path()).expect("建连"));
    std::fs::write(dir.path().join(SYNC_DB_FILE_NAME), b"corrupt bytes").expect("写遗留损坏文件");

    let conn = open_connection_in(dir.path()).expect("单库模式不应受遗留 sync.db 阻塞");
    drop(conn);
    let ro = open_connection_readonly_in(dir.path()).expect("只读侧也不应受遗留 sync.db 阻塞");
    drop(ro);
}

#[test]
fn reset_db_file_creates_clean_single_db() {
    let dir = temp_dir("reset-single");
    drop(open_connection_in(dir.path()).expect("初始建库"));
    let conn = reset_db_file(dir.path()).expect("重置应成功");
    drop(conn);

    assert!(dir.path().join("ledger.db.bak").exists());
    assert!(!dir.path().join(SYNC_DB_FILE_NAME).exists());
    let reopened = open_connection_in(dir.path()).expect("重置后应可正常打开");
    let tables = main_tables(&reopened);
    assert!(tables.iter().any(|t| t == "sync_dirty"));
}

#[test]
fn single_db_enables_wal_and_supports_concurrent_read_during_write_tx() {
    let dir = temp_dir("wal-mode");
    let writer = open_connection_in(dir.path()).expect("写侧建连");
    let mode: String = writer
        .query_row("PRAGMA journal_mode", [], |r| r.get(0))
        .unwrap();
    assert_eq!(mode.to_ascii_lowercase(), "wal");

    let reader = open_connection_readonly_in(dir.path()).expect("只读侧建连");
    writer
        .execute_batch(
            "BEGIN IMMEDIATE; INSERT INTO app_settings (key, value) VALUES ('wal.probe', '1');",
        )
        .unwrap();
    let seen: i64 = reader
        .query_row(
            "SELECT COUNT(*) FROM app_settings WHERE key = 'wal.probe'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(seen, 0, "WAL 下未提交写事务不阻塞只读快照读取");
    writer.execute_batch("COMMIT;").unwrap();
    let after: i64 = reader
        .query_row(
            "SELECT COUNT(*) FROM app_settings WHERE key = 'wal.probe'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(after, 1, "提交后只读连接立即可见");
}
