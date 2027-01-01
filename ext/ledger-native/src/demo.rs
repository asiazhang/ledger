use std::io::Read;
use std::path::Path;

use flate2::read::GzDecoder;
use ledger_app_core::ledger_infra::db::data_location::DB_FILE_NAME;
use ledger_app_core::ledger_infra::db::migrate::MIGRATION_COUNT;
use ledger_app_core::ledger_infra::db::schema_version;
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
        std::fs::write(&tmp, &raw)?;
        let conn = Connection::open_with_flags(&tmp, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let version = schema_version(&conn)?;
        if version != MIGRATION_COUNT as i64 {
            return Err(demo_error(
                "book.demo-snapshot-version",
                format!("演示账本快照版本 {version} 与当前应用 {MIGRATION_COUNT} 不一致"),
            ));
        }
        Ok(())
    })();
    if let Err(err) = outcome {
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
}
