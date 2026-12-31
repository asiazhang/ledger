use std::path::Path;
use std::time::Duration;

use rusqlite::Connection;

use super::migrate::init_db;
use super::perf_trace;
use super::runtime::DbState;
use crate::error::{AppError, Result};

pub const DB_FILE_NAME: &str = "ledger.db";

pub fn is_main_db_path(path: &Path) -> bool {
    path.file_name() == Some(std::ffi::OsStr::new(DB_FILE_NAME))
}

pub const SYNC_DB_FILE_NAME: &str = "sync.db";

pub const SYNC_MOUNT_FAILED: &str = "db.sync-mount-failed";

pub const SYNC_SPLIT_USER_VERSION: i64 = 35;

pub fn sync_db_path(main_db_path: &Path) -> std::path::PathBuf {
    main_db_path.with_file_name(SYNC_DB_FILE_NAME)
}

pub const SYNC_TABLES: [&str; 5] = [
    "sync_device",
    "sync_ops",
    "sync_parked_ops",
    "sync_stream_positions",
    "sync_subject_stamps",
];
pub(crate) fn sync_alias_attached(conn: &Connection) -> bool {
    conn.query_row(
        "SELECT count(*) FROM pragma_database_list WHERE name = 'sync'",
        [],
        |r| r.get::<_, i64>(0),
    )
    .map(|n| n > 0)
    .unwrap_or(false)
}

pub fn snapshot_sync_tables_into(conn: &Connection, path: &Path) -> Result<()> {
    conn.execute(
        "VACUUM sync INTO ?1",
        rusqlite::params![path.to_string_lossy()],
    )?;
    Ok(())
}

pub const CONCURRENT_BUSY_TIMEOUT: Duration = Duration::from_secs(5);
pub const READ_POOL_SIZE: usize = 3;

pub fn open_connection_in(db_dir: &Path) -> Result<Connection> {
    let db_path = db_dir.join(DB_FILE_NAME);
    tracing::info!(db_path = %db_path.display(), "打开数据库");
    let mut conn = open_connection(db_path)?;
    init_db(&mut conn)?;
    Ok(conn)
}

pub fn open_db_in(db_dir: &Path) -> Result<DbState> {
    let conn = open_connection_in(db_dir)?;
    let read_conns = open_readonly_pool_in(db_dir, READ_POOL_SIZE)?;
    DbState::from_parts(conn, read_conns)
}

pub fn reset_db_in(db_dir: &Path) -> Result<DbState> {
    let conn = reset_db_file(db_dir)?;
    let read_conns = open_readonly_pool_in(db_dir, READ_POOL_SIZE)?;
    DbState::from_parts(conn, read_conns)
}

pub fn reset_db_file(db_dir: &Path) -> Result<Connection> {
    let db_path = db_dir.join(DB_FILE_NAME);
    let sync_path = sync_db_path(&db_path);
    if sync_path.exists() {
        std::fs::rename(&sync_path, sync_path.with_extension("db.bak"))?;
    }
    let bak_path = db_path.with_extension("db.bak");
    crate::fs_util::remove_sqlite_sidecars(&db_path);
    std::fs::rename(&db_path, &bak_path).ok();
    tracing::info!(bak = %bak_path.display(), "已备份原数据库并重置");
    let mut conn = open_connection(&db_path)?;
    init_db(&mut conn)?;
    check_integrity(&conn)?;
    Ok(conn)
}

pub fn check_integrity(conn: &Connection) -> Result<()> {
    let result: String = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(AppError::from)?;
    if result != "ok" {
        return Err(AppError::codedp(
            "db.integrity-check-failed",
            format!("数据库完整性检查失败: {result}"),
            &[result.as_str()],
        ));
    }
    Ok(())
}

pub fn open_connection<P: AsRef<Path>>(path: P) -> Result<Connection> {
    let path = path.as_ref();
    finish_open(Connection::open(path)?, None, Some(path))
}

pub fn open_connection_with_passphrase<P: AsRef<Path>>(
    path: P,
    passphrase: &str,
) -> Result<Connection> {
    let path = path.as_ref();
    finish_open(Connection::open(path)?, Some(passphrase), Some(path))
}

pub fn open_connection_unmounted<P: AsRef<Path>>(path: P) -> Result<Connection> {
    let path = path.as_ref();
    finish_open(Connection::open(path)?, None, None)
}

pub fn open_connection_with_passphrase_unmounted<P: AsRef<Path>>(
    path: P,
    passphrase: &str,
) -> Result<Connection> {
    let path = path.as_ref();
    finish_open(Connection::open(path)?, Some(passphrase), None)
}

pub fn open_connection_readonly<P: AsRef<Path>>(path: P) -> Result<Connection> {
    let path = path.as_ref();
    finish_open_readonly(
        Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?,
        None,
        Some(path),
    )
}

pub fn open_connection_readonly_with_passphrase<P: AsRef<Path>>(
    path: P,
    passphrase: &str,
) -> Result<Connection> {
    let path = path.as_ref();
    finish_open_readonly(
        Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?,
        Some(passphrase),
        Some(path),
    )
}

pub fn open_connection_readonly_in(db_dir: &Path) -> Result<Connection> {
    open_connection_readonly(db_dir.join(DB_FILE_NAME))
}

pub fn open_readonly_pool<P: AsRef<Path>>(path: P, size: usize) -> Result<Vec<Connection>> {
    open_readonly_pool_impl(path.as_ref(), None, size)
}

pub fn open_readonly_pool_with_passphrase<P: AsRef<Path>>(
    path: P,
    passphrase: &str,
    size: usize,
) -> Result<Vec<Connection>> {
    open_readonly_pool_impl(path.as_ref(), Some(passphrase), size)
}

pub fn open_readonly_pool_in(db_dir: &Path, size: usize) -> Result<Vec<Connection>> {
    open_readonly_pool(db_dir.join(DB_FILE_NAME), size)
}

pub fn open_placeholder_read_pool(size: usize) -> Result<Vec<Connection>> {
    if size == 0 {
        return Err(AppError::Db("只读连接池大小必须大于 0".into()));
    }
    let mut conns = Vec::with_capacity(size);
    for _ in 0..size {
        conns.push(open_in_memory()?);
    }
    Ok(conns)
}

fn open_readonly_pool_impl(
    path: &Path,
    passphrase: Option<&str>,
    size: usize,
) -> Result<Vec<Connection>> {
    if size == 0 {
        return Err(AppError::Db("只读连接池大小必须大于 0".into()));
    }
    let open_one = || match passphrase {
        Some(pass) => open_connection_readonly_with_passphrase(path, pass),
        None => open_connection_readonly(path),
    };
    if size == 1 {
        return Ok(vec![open_one()?]);
    }
    std::thread::scope(|scope| {
        let handles: Vec<_> = (0..size).map(|_| scope.spawn(open_one)).collect();
        let mut conns = Vec::with_capacity(size);
        for handle in handles {
            let conn = handle
                .join()
                .map_err(|_| AppError::Io("并行初始化只读连接线程 panic".into()))??;
            conns.push(conn);
        }
        Ok(conns)
    })
}

pub(crate) fn sql_string_literal(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

#[cfg_attr(any(test, feature = "test-utils"), allow(dead_code))]
pub(crate) const PRODUCTION_KDF_ITERATIONS: u32 = 256_000;

fn effective_kdf_iterations() -> u32 {
    #[cfg(any(test, feature = "test-utils"))]
    {
        crate::test_utils::TEST_KDF_ITERATIONS
    }
    #[cfg(not(any(test, feature = "test-utils")))]
    {
        PRODUCTION_KDF_ITERATIONS
    }
}

pub(crate) fn apply_passphrase(conn: &Connection, passphrase: &str) -> Result<()> {
    conn.pragma_update(None, "key", passphrase)?;
    let kdf_iter = effective_kdf_iterations();
    conn.pragma_update(None, "kdf_iter", kdf_iter)?;
    conn.pragma_update(None, "cipher_default_kdf_iter", kdf_iter)?;
    Ok(())
}

pub(crate) fn apply_attached_pragmas(conn: &Connection, schema: &str) -> Result<()> {
    #[cfg(any(test, feature = "test-utils"))]
    conn.pragma_update(
        Some(schema),
        "kdf_iter",
        crate::test_utils::TEST_KDF_ITERATIONS,
    )?;
    #[cfg(not(any(test, feature = "test-utils")))]
    let _ = (conn, schema);
    Ok(())
}

pub(crate) fn passphrase_incorrect_error() -> AppError {
    AppError::coded(
        "encryption.passphrase-incorrect",
        "口令错误或文件损坏，请重试",
    )
}

pub(crate) fn is_not_a_database_error(e: &rusqlite::Error) -> bool {
    matches!(
        e,
        rusqlite::Error::SqliteFailure(f, _)
            if f.extended_code == rusqlite::ffi::SQLITE_NOTADB
    )
}

fn verify_passphrase_if_set(conn: &Connection, passphrase: Option<&str>) -> Result<()> {
    if passphrase.is_some()
        && let Err(e) =
            conn.query_row::<i64, _, _>("SELECT count(*) FROM sqlite_master", [], |r| r.get(0))
    {
        if is_not_a_database_error(&e) {
            return Err(passphrase_incorrect_error());
        }
        return Err(e.into());
    }
    Ok(())
}

const SQLITE_CACHE_SIZE_PRAGMA: &str = "PRAGMA cache_size = -16384;";

fn finish_open_readonly(
    mut conn: Connection,
    passphrase: Option<&str>,
    _main_db_path: Option<&Path>,
) -> Result<Connection> {
    if let Some(passphrase) = passphrase {
        apply_passphrase(&conn, passphrase)?;
    }
    conn.busy_timeout(CONCURRENT_BUSY_TIMEOUT)?;
    verify_passphrase_if_set(&conn, passphrase)?;
    conn.execute_batch(SQLITE_CACHE_SIZE_PRAGMA)?;
    conn.execute("PRAGMA foreign_keys = ON", [])?;
    perf_trace::install_perf_trace(&mut conn, perf_trace::DEFAULT_SLOW_QUERY_THRESHOLD);
    Ok(conn)
}

fn finish_open(
    mut conn: Connection,
    passphrase: Option<&str>,
    main_db_path: Option<&Path>,
) -> Result<Connection> {
    if let Some(passphrase) = passphrase {
        apply_passphrase(&conn, passphrase)?;
    }
    conn.busy_timeout(CONCURRENT_BUSY_TIMEOUT)?;
    verify_passphrase_if_set(&conn, passphrase)?;
    if main_db_path.is_some() {
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;")?;
        conn.execute_batch(SQLITE_CACHE_SIZE_PRAGMA)?;
    }
    conn.execute("PRAGMA foreign_keys = ON", [])?;
    perf_trace::install_perf_trace(&mut conn, perf_trace::DEFAULT_SLOW_QUERY_THRESHOLD);
    Ok(conn)
}

pub fn open_in_memory() -> Result<Connection> {
    finish_open(Connection::open_in_memory()?, None, None)
}
pub fn open_in_memory_initialized() -> Result<Connection> {
    use std::sync::OnceLock;

    static TEMPLATE: OnceLock<std::result::Result<Vec<u8>, String>> = OnceLock::new();
    fn derive_template() -> std::result::Result<Vec<u8>, String> {
        let mut conn = open_in_memory().map_err(|e| e.to_string())?;
        init_db(&mut conn).map_err(|e| e.to_string())?;
        Ok(conn.serialize("main").map_err(|e| e.to_string())?.to_vec())
    }
    let template = TEMPLATE.get_or_init(derive_template);
    let Ok(template) = template.as_ref() else {
        let reason = match template {
            Err(reason) => reason.clone(),
            Ok(_) => String::new(),
        };
        return Err(AppError::coded(
            "db.template-init-failed",
            format!("内存模板库构建失败，无法还原测试库：{reason}"),
        ));
    };
    let mut conn = open_in_memory()?;
    conn.deserialize_read_exact("main", template.as_slice(), template.len(), false)?;
    Ok(conn)
}

#[cfg(test)]
mod kdf_guard_tests {
    use super::PRODUCTION_KDF_ITERATIONS;

    #[test]
    fn production_kdf_iterations_match_sqlcipher_default() {
        assert_eq!(PRODUCTION_KDF_ITERATIONS, 256_000);
    }
}
