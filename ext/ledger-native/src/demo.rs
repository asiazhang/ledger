use std::io::Read;
use std::path::Path;

use flate2::read::GzDecoder;
use ledger_app_core::ledger_accounts;
use ledger_app_core::ledger_infra::db::data_location::DB_FILE_NAME;
use ledger_app_core::ledger_infra::db::init_db;
use ledger_app_core::ledger_infra::error::{AppError, Result};
use ledger_app_core::ledger_infra::fs_util::{
    cleanup, remove_sqlite_sidecars, replace_file, temp_sibling,
};
use ledger_app_core::rusqlite::Connection;

pub const DEMO_BOOK_NAME: &str = "演示账本";

const DEMO_SEED_SQL_GZ: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/demo_seed.sql.gz"));

fn demo_error(code: &str, message: impl Into<String>) -> AppError {
    AppError::coded(code, message)
}

pub fn install_demo_snapshot(dir: &Path) -> Result<()> {
    install_demo_snapshot_with(dir, || Ok(()))
}

pub fn install_demo_snapshot_with(
    dir: &Path,
    before_replace: impl FnOnce() -> Result<()>,
) -> Result<()> {
    let mut decoder = GzDecoder::new(DEMO_SEED_SQL_GZ);
    let mut sql = String::new();
    decoder.read_to_string(&mut sql).map_err(|e| {
        demo_error(
            "book.demo-snapshot-corrupt",
            format!("演示账本种子解压失败：{e}"),
        )
    })?;
    install_seed_sql(&sql, dir, before_replace)
}

fn install_seed_sql(
    sql: &str,
    dir: &Path,
    before_replace: impl FnOnce() -> Result<()>,
) -> Result<()> {
    std::fs::create_dir_all(dir)?;
    let db_path = dir.join(DB_FILE_NAME);
    let tmp = temp_sibling(&db_path, "demo");
    let outcome = (|| -> Result<()> {
        let mut conn = Connection::open(&tmp)?;
        init_db(&mut conn)?;
        conn.execute_batch("PRAGMA foreign_keys = OFF;")?;
        let tx_result = (|| -> Result<()> {
            conn.execute_batch("BEGIN;")?;
            conn.execute_batch(sql)?;
            conn.execute_batch("DELETE FROM sync_dirty; DELETE FROM sync_row_stamps;")?;
            let account_ids: Vec<String> = {
                let mut stmt = conn.prepare("SELECT id FROM accounts WHERE is_deleted = 0")?;
                let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
                rows.collect::<std::result::Result<Vec<_>, _>>()?
            };
            let id_refs: Vec<&str> = account_ids.iter().map(String::as_str).collect();
            ledger_accounts::balance::refresh_account_balances(&conn, &id_refs)?;
            conn.execute_batch("COMMIT;")?;
            Ok(())
        })();
        if let Err(err) = tx_result {
            let _ = conn.execute_batch("ROLLBACK;");
            return Err(err);
        }
        conn.execute_batch("PRAGMA foreign_keys = ON;")?;
        let fk_violations: i64 = {
            let mut stmt = conn.prepare("PRAGMA foreign_key_check;")?;
            let mut rows = stmt.query([])?;
            let mut count = 0_i64;
            while rows.next()?.is_some() {
                count += 1;
            }
            count
        };
        if fk_violations > 0 {
            return Err(demo_error(
                "book.demo-snapshot-corrupt",
                format!("演示账本种子存在 {fk_violations} 处外键约束冲突"),
            ));
        }
        conn.execute_batch("ANALYZE;")?;
        Ok(())
    })();
    if let Err(err) = outcome {
        remove_sqlite_sidecars(&tmp);
        cleanup(&tmp);
        return Err(err);
    }
    if let Err(err) = before_replace() {
        remove_sqlite_sidecars(&tmp);
        cleanup(&tmp);
        return Err(err);
    }
    remove_sqlite_sidecars(&db_path);
    replace_file(&tmp, &db_path)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use ledger_app_core::ledger_infra::db::book_registry;
    use ledger_app_core::ledger_infra::db::migrate::MIGRATION_COUNT;
    use ledger_app_core::ledger_infra::db::schema_version;
    use ledger_app_core::ledger_item;

    fn temp_dir(prefix: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!(
            "{}-{}",
            prefix,
            ledger_app_core::ledger_infra::db::new_uuid()
        ))
    }

    #[test]
    fn embedded_seed_installs_clean_consistent_demo_book() {
        let dir = temp_dir("ledger-demo-test");
        install_demo_snapshot(&dir).unwrap();
        let conn = ledger_app_core::ledger_infra::db::open_connection_in(&dir).unwrap();
        let ro = ledger_app_core::ledger_infra::db::open_connection_readonly_in(&dir).unwrap();
        assert_eq!(schema_version(&conn).unwrap(), MIGRATION_COUNT as i64);
        assert_eq!(schema_version(&ro).unwrap(), MIGRATION_COUNT as i64);
        assert!(!dir.join("sync.db").exists());

        let tx_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM transactions", [], |r| r.get(0))
            .unwrap();
        assert!(tx_count > 4000);

        let items = ledger_item::list_items(&conn).unwrap();
        assert_eq!(items.len(), 16);
        let disposed = items
            .iter()
            .filter(|i| i.item.status == ledger_item::ItemStatus::Disposed)
            .count();
        assert_eq!(disposed, 5);

        for empty_table in [
            "fx_rate_history",
            "exchange_rates",
            "app_settings",
            "sync_dirty",
            "sync_row_stamps",
        ] {
            let count: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {empty_table}"), [], |r| {
                    r.get(0)
                })
                .unwrap();
            assert_eq!(count, 0, "{empty_table} 应为空");
        }

        let online_prices: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM price_history WHERE source IN ('sina','tencent','ecb','eastmoney')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(online_prices, 0);

        let manual_market_prices: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM market_prices WHERE source = 'manual'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(manual_market_prices, 10);

        let enabled: i64 = conn
            .query_row("SELECT enabled FROM sync_state WHERE id = 1", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(enabled, 0);

        let audit = ledger_accounts::audit_balance_cache(&conn).unwrap();
        assert!(audit.drifts.is_empty(), "余额缓存应一致：{audit:?}");
        assert!(!audit.repaired, "余额缓存不应修复：{audit:?}");
        assert!(audit.accounts_checked >= 13);

        drop(ro);
        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn registry_rejects_duplicate_demo_book() {
        let dir = temp_dir("ledger-demo-reg");
        std::fs::create_dir_all(&dir).unwrap();
        let first = book_registry::create_book_entry_with_kind(
            &dir,
            DEMO_BOOK_NAME,
            Some(book_registry::DEMO_BOOK_KIND),
        )
        .unwrap();
        assert!(book_registry::is_demo_book(&first));
        let err = book_registry::create_book_entry_with_kind(
            &dir,
            DEMO_BOOK_NAME,
            Some(book_registry::DEMO_BOOK_KIND),
        )
        .unwrap_err();
        assert_eq!(err.code(), Some("book.demo-already-exists"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reinstalling_snapshot_clears_stale_wal_sidecars() {
        let dir = temp_dir("ledger-demo-wal");
        install_demo_snapshot(&dir).unwrap();
        let db_path = dir.join(DB_FILE_NAME);
        let wal_path = dir.join(format!("{DB_FILE_NAME}-wal"));
        let shm_path = dir.join(format!("{DB_FILE_NAME}-shm"));
        let (wal_bytes, shm_bytes) = {
            let conn = ledger_app_core::ledger_infra::db::open_connection_in(&dir).unwrap();
            conn.execute_batch(
                "PRAGMA wal_autocheckpoint = 0; \
                 INSERT INTO app_settings (key, value) VALUES ('test.stale_wal', '1');",
            )
            .unwrap();
            (
                std::fs::read(&wal_path).unwrap(),
                std::fs::read(&shm_path).unwrap(),
            )
        };
        std::fs::write(&wal_path, wal_bytes).unwrap();
        std::fs::write(&shm_path, shm_bytes).unwrap();
        assert!(wal_path.exists());
        assert!(shm_path.exists());

        install_demo_snapshot(&dir).unwrap();
        assert!(!wal_path.exists());
        assert!(!shm_path.exists());

        let db = ledger_app_core::ledger_infra::db::open_db_in(&dir).unwrap();
        let conn = db.conn.lock().unwrap();
        let stale: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM app_settings WHERE key = 'test.stale_wal'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(stale, 0);
        assert!(db_path.exists());
        drop(conn);
        drop(db);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn corrupt_seed_leaves_no_partial_db() {
        let dir = temp_dir("ledger-demo-corrupt");
        let mut hook_called = false;
        let err = install_seed_sql("INSERT INTO nonexistent_table VALUES (1);", &dir, || {
            hook_called = true;
            Ok(())
        })
        .unwrap_err();
        assert!(!err.to_string().is_empty());
        assert!(!hook_called);
        assert!(!dir.join(DB_FILE_NAME).exists());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn install_hook_runs_before_replacing_existing_db() {
        let dir = temp_dir("ledger-demo-hook");
        install_demo_snapshot(&dir).unwrap();
        let mut order = Vec::new();
        install_demo_snapshot_with(&dir, || {
            order.push("before_replace");
            Ok(())
        })
        .unwrap();
        assert_eq!(order, vec!["before_replace"]);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
