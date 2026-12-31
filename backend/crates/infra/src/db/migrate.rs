use std::sync::OnceLock;

use rusqlite::Connection;
use rusqlite_migration::{M, Migrations, SchemaVersion};

use super::schema_guard;
use crate::error::{AppError, Result};

pub const BOOT_SCHEMA_AHEAD: &str = "boot.schema-ahead";

pub const SINGLE_DB_SYNC_VERSION: i64 = 45;

include!(concat!(env!("OUT_DIR"), "/migration_chain.rs"));

pub fn migrations() -> &'static Migrations<'static> {
    static MIGRATIONS: OnceLock<Migrations<'static>> = OnceLock::new();
    MIGRATIONS
        .get_or_init(|| Migrations::new(MIGRATION_CHAIN.iter().map(|sql| M::up(sql)).collect()))
}

pub fn guard_schema_ahead(conn: &Connection) -> Result<()> {
    if let SchemaVersion::Outside(v) = migrations().current_version(conn)? {
        tracing::warn!(
            db_version = v,
            "库 schema 版本超前于应用迁移链（账本曾由更新版本的应用打开），拒绝迁移"
        );
        return Err(AppError::coded(
            BOOT_SCHEMA_AHEAD,
            "账本由更新版本的应用创建，请升级应用后重试",
        ));
    }
    Ok(())
}

pub fn init_db(conn: &mut Connection) -> Result<()> {
    tracing::info!("开始执行数据库迁移");
    guard_schema_ahead(conn)?;
    let current = schema_version(conn)?;
    let temp_sync =
        current < SINGLE_DB_SYNC_VERSION && !super::connection::sync_alias_attached(conn);
    if temp_sync {
        conn.execute_batch("ATTACH DATABASE ':memory:' AS sync")
            .map_err(AppError::from)?;
    }
    conn.execute("PRAGMA foreign_keys = OFF", [])
        .map_err(AppError::from)?;
    let migrate_result = migrations().to_latest(conn);
    if temp_sync {
        let _ = conn.execute_batch("DETACH DATABASE sync");
    }
    migrate_result?;
    tracing::info!("数据库迁移完成");
    schema_guard::verify_schema(conn)?;
    conn.execute("PRAGMA foreign_keys = ON", [])
        .map_err(AppError::from)?;
    Ok(())
}

pub fn schema_version(conn: &Connection) -> Result<i64> {
    conn.query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(AppError::from)
}
