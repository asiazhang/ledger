use std::io::Read;
use std::path::Path;

use flate2::read::GzDecoder;
use ledger_app_core::ledger_infra::db::data_location::DB_FILE_NAME;
use ledger_app_core::ledger_infra::db::migrate::MIGRATION_COUNT;
use ledger_app_core::ledger_infra::db::{init_db, schema_version};
use ledger_app_core::ledger_infra::error::{AppError, Result};
use ledger_app_core::ledger_infra::fs_util::{
    cleanup, remove_sqlite_sidecars, replace_file, temp_sibling,
};
use ledger_app_core::rusqlite::{Connection, OpenFlags};

pub const DEMO_BOOK_NAME: &str = "演示账本";

const DEMO_SNAPSHOT_GZ: &[u8] = include_bytes!("../assets/demo_ledger.db.gz");
const SQLITE_MAGIC: &[u8] = b"SQLite format 3\0";

fn demo_error(code: &str, message: impl Into<String>) -> AppError {
    AppError::coded(code, message)
}

pub fn install_demo_snapshot(dir: &Path) -> Result<()> {
    let mut decoder = GzDecoder::new(DEMO_SNAPSHOT_GZ);
    let mut raw = Vec::new();
    decoder.read_to_end(&mut raw).map_err(|e| {
        demo_error(
            "book.demo-snapshot-corrupt",
            format!("演示账本快照解压失败：{e}"),
        )
    })?;
    install_snapshot_bytes(&raw, dir)
}

fn install_snapshot_bytes(raw: &[u8], dir: &Path) -> Result<()> {
    if !raw.starts_with(SQLITE_MAGIC) {
        return Err(demo_error(
            "book.demo-snapshot-corrupt",
            "演示账本快照不是有效的 SQLite 数据库",
        ));
    }
    std::fs::create_dir_all(dir)?;
    let db_path = dir.join(DB_FILE_NAME);
    let tmp = temp_sibling(&db_path, "demo");
    let outcome = (|| -> Result<()> {
        std::fs::write(&tmp, raw)?;
        let current = MIGRATION_COUNT as i64;
        let version = {
            let conn = Connection::open_with_flags(&tmp, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            schema_version(&conn)?
        };
        if version > current {
            return Err(demo_error(
                "book.demo-snapshot-version",
                format!("演示账本快照版本 {version} 超前于当前应用 {current}，无法打开"),
            ));
        }
        if version < current {
            let mut conn = Connection::open(&tmp)?;
            init_db(&mut conn)?;
            let migrated = schema_version(&conn)?;
            drop(conn);
            if migrated != current {
                return Err(demo_error(
                    "book.demo-snapshot-version",
                    format!(
                        "演示账本快照版本 {version} 迁移后版本 {migrated} 与当前应用 {current} 不一致"
                    ),
                ));
            }
        }
        Ok(())
    })();
    if let Err(err) = outcome {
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
    use ledger_app_core::ledger_infra::db::schema_version;

    #[test]
    fn embedded_snapshot_has_current_schema_and_core_data() {
        let dir = std::env::temp_dir().join(format!(
            "ledger-demo-test-{}",
            ledger_app_core::ledger_infra::db::new_uuid()
        ));
        install_demo_snapshot(&dir).unwrap();
        let conn = ledger_app_core::ledger_infra::db::open_connection_in(&dir).unwrap();
        let ro = ledger_app_core::ledger_infra::db::open_connection_readonly_in(&dir).unwrap();
        assert_eq!(schema_version(&conn).unwrap(), MIGRATION_COUNT as i64);
        assert_eq!(schema_version(&ro).unwrap(), MIGRATION_COUNT as i64);
        assert!(!dir.join("sync.db").exists());
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM transactions", [], |r| r.get(0))
            .unwrap();
        assert!(count > 0);
        let enabled: i64 = conn
            .query_row("SELECT enabled FROM sync_state WHERE id = 1", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(enabled, 0);
        drop(ro);
        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn registry_rejects_duplicate_demo_book() {
        let dir = std::env::temp_dir().join(format!(
            "ledger-demo-reg-{}",
            ledger_app_core::ledger_infra::db::new_uuid()
        ));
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
        let dir = std::env::temp_dir().join(format!(
            "ledger-demo-wal-{}",
            ledger_app_core::ledger_infra::db::new_uuid()
        ));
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

    fn temp_dir(prefix: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!(
            "{}-{}",
            prefix,
            ledger_app_core::ledger_infra::db::new_uuid()
        ))
    }

    fn outdated_snapshot_bytes() -> Vec<u8> {
        let dir = temp_dir("ledger-demo-old");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("old.db");
        let mut conn = Connection::open(&path).unwrap();
        conn.execute_batch("PRAGMA foreign_keys = OFF; ATTACH DATABASE ':memory:' AS sync;")
            .unwrap();
        ledger_app_core::ledger_infra::db::migrations()
            .to_version(&mut conn, MIGRATION_COUNT - 1)
            .unwrap();
        conn.execute_batch("DETACH DATABASE sync; PRAGMA foreign_keys = ON;")
            .unwrap();
        drop(conn);
        let bytes = std::fs::read(&path).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
        bytes
    }

    #[test]
    fn outdated_snapshot_is_migrated_on_install() {
        let dir = temp_dir("ledger-demo-migrate");
        install_snapshot_bytes(&outdated_snapshot_bytes(), &dir).unwrap();
        let ro = ledger_app_core::ledger_infra::db::open_connection_readonly_in(&dir).unwrap();
        assert_eq!(schema_version(&ro).unwrap(), MIGRATION_COUNT as i64);
        drop(ro);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn newer_snapshot_is_rejected_without_installing() {
        use std::io::Read as _;

        let dir = temp_dir("ledger-demo-newer-src");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("newer.db");
        let mut raw = Vec::new();
        GzDecoder::new(DEMO_SNAPSHOT_GZ)
            .read_to_end(&mut raw)
            .unwrap();
        std::fs::write(&path, &raw).unwrap();
        {
            let conn = Connection::open(&path).unwrap();
            conn.pragma_update(None, "user_version", MIGRATION_COUNT as i64 + 1)
                .unwrap();
        }
        let bytes = std::fs::read(&path).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();

        let target = temp_dir("ledger-demo-newer");
        let err = install_snapshot_bytes(&bytes, &target).unwrap_err();
        assert_eq!(err.code(), Some("book.demo-snapshot-version"));
        assert!(!target.join(DB_FILE_NAME).exists());
        assert_eq!(std::fs::read_dir(&target).unwrap().count(), 0);
        std::fs::remove_dir_all(&target).unwrap();
    }
}
