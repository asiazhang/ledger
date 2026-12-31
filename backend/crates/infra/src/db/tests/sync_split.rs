use ledger_test_support::{FIXED_NOW, ScratchDir};

use crate::db::connection::{DB_FILE_NAME, SYNC_DB_FILE_NAME, SYNC_SPLIT_USER_VERSION};
use crate::db::{migrations, open_connection_in};

fn temp_dir(tag: &str) -> ScratchDir {
    ScratchDir::new(&format!("db-sync-single-{tag}"))
}

#[test]
fn upgrade_from_pre_split_reaches_single_db_without_sync_db() {
    let dir = temp_dir("upgrade-from-v035");
    let seed = dir.path().join("seed.db");
    {
        let mut conn = crate::db::open_connection_unmounted(&seed).expect("裸连接");
        migrations()
            .to_version(&mut conn, (SYNC_SPLIT_USER_VERSION - 1) as usize)
            .expect("停在 V035");
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES ('probe.key', 'probe-value')",
            [],
        )
        .unwrap();
        drop(conn);
        std::fs::rename(&seed, dir.path().join(DB_FILE_NAME)).unwrap();
    }

    let conn = open_connection_in(dir.path()).expect("升级到最新单库应成功");
    assert!(!dir.path().join(SYNC_DB_FILE_NAME).exists());
    let val: String = conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = 'probe.key'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(val, "probe-value");
    let enabled: i64 = conn
        .query_row("SELECT enabled FROM sync_state WHERE id = 1", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(enabled, 0);
}

#[test]
fn sync_dirty_triggers_respect_enabled_and_applying_flags() {
    let dir = temp_dir("dirty-triggers");
    let conn = open_connection_in(dir.path()).unwrap();
    ledger_test_support::seed_account(&conn, "acc-1", "现金", "cash", "CNY", 0);

    let count = |c: &rusqlite::Connection| -> i64 {
        c.query_row("SELECT COUNT(*) FROM sync_dirty", [], |r| r.get(0))
            .unwrap()
    };
    assert_eq!(count(&conn), 0, "未开启同步时不应写入 sync_dirty");

    conn.execute("UPDATE sync_state SET enabled = 1 WHERE id = 1", [])
        .unwrap();
    conn.execute(
        &format!(
            "INSERT INTO transactions (id, kind, date, amount_cents, amount_native_cents, currency_code, account_id, device_id, created_at, updated_at) \
             VALUES ('tx-1', 'expense', '2026-01-01', 100, 100, 'CNY', 'acc-1', 'dev-1', '{FIXED_NOW}', '{FIXED_NOW}')"
        ),
        [],
    )
    .unwrap();
    assert_eq!(count(&conn), 1);

    conn.execute(
        "INSERT INTO transaction_fundings (transaction_id, sort, account_id, amount_cents) \
         VALUES ('tx-1', 0, 'acc-1', 100)",
        [],
    )
    .unwrap();
    assert_eq!(
        count(&conn),
        1,
        "附表变更应反标并去重到父聚合根 transactions"
    );

    conn.execute("UPDATE sync_state SET applying = 1 WHERE id = 1", [])
        .unwrap();
    conn.execute(
        &format!(
            "INSERT INTO transactions (id, kind, date, amount_cents, amount_native_cents, currency_code, account_id, device_id, created_at, updated_at) \
             VALUES ('tx-remote', 'expense', '2026-01-02', 200, 200, 'CNY', 'acc-1', 'dev-2', '{FIXED_NOW}', '{FIXED_NOW}')"
        ),
        [],
    )
    .unwrap();
    conn.execute("UPDATE sync_state SET applying = 0 WHERE id = 1", [])
        .unwrap();
    assert_eq!(count(&conn), 1, "applying=1 时触发器必须跳过防回环");

    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES ('ui.theme', 'amber')",
        [],
    )
    .unwrap();
    assert_eq!(
        count(&conn),
        1,
        "非白名单 app_settings 键不应触发 sync_dirty"
    );

    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES ('ledger.base_currency', 'USD')",
        [],
    )
    .unwrap();
    assert_eq!(
        count(&conn),
        2,
        "白名单键 ledger.base_currency 应触发 sync_dirty"
    );

    conn.execute("DELETE FROM transactions WHERE id = 'tx-1'", [])
        .unwrap();
    let op: String = conn
        .query_row(
            "SELECT op FROM sync_dirty WHERE entity_type = 'transactions' AND entity_id = 'tx-1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(op, "delete", "父表级联删除后应保持 op='delete'");
}
