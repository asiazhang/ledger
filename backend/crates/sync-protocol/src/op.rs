use std::sync::OnceLock;

use rusqlite::Connection;

use ledger_infra::db::{new_uuid, schema_version};
use ledger_infra::error::Result;

use super::command::SyncCommand;
use super::device;
use super::stamps;

static AFTER_WRITE_HOOK: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();

pub fn install_after_write_hook(hook: impl Fn() + Send + Sync + 'static) -> bool {
    AFTER_WRITE_HOOK.set(Box::new(hook)).is_ok()
}

pub fn notify_after_write() {
    if let Some(hook) = AFTER_WRITE_HOOK.get() {
        hook();
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecordedOp {
    pub op_id: String,
    pub device_id: String,
    pub clock: i64,
    pub lww_clock: i64,
    pub schema_version: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpRow {
    pub op_id: String,
    pub device_id: String,
    pub clock: i64,
    pub lww_clock: i64,
    pub schema_version: i64,
    pub entity: String,
    pub entity_id: String,
    pub payload: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawOp {
    pub op_id: String,
    pub device_id: String,
    pub clock: i64,
    pub lww_clock: i64,
    pub schema_version: i64,
    pub payload: String,
}

pub fn record_local<C: SyncCommand>(conn: &Connection, _command: &C) -> Result<RecordedOp> {
    let schema_version = schema_version(conn)?;
    if device::is_enabled(conn)? {
        notify_after_write();
    }
    let device_id = device::device_id(conn)?;
    let lww_clock = device::current_lww_clock(conn)?;
    Ok(RecordedOp {
        op_id: new_uuid(),
        device_id,
        clock: 0,
        lww_clock,
        schema_version,
    })
}

pub fn insert_row(_conn: &Connection, _row: &OpRow) -> Result<()> {
    Ok(())
}

pub fn upsert_subject_stamp(
    conn: &Connection,
    entity: &str,
    entity_id: &str,
    lww_clock: i64,
    device_id: &str,
) -> Result<()> {
    stamps::upsert(conn, entity, entity_id, lww_clock, device_id)
}

pub fn stamps_is_empty(conn: &Connection) -> Result<bool> {
    stamps::is_empty(conn)
}

pub fn has_later_subject(
    conn: &Connection,
    entity: &str,
    entity_id: &str,
    lww_clock: i64,
    device_id: &str,
) -> Result<bool> {
    stamps::has_later(conn, entity, entity_id, lww_clock, device_id)
}

pub fn is_known(_conn: &Connection, _op_id: &str) -> Result<bool> {
    Ok(false)
}

pub fn is_known_at(_conn: &Connection, _device_id: &str, _clock: i64) -> Result<bool> {
    Ok(false)
}

pub fn delete_stream_before(
    _conn: &Connection,
    _device_id: &str,
    _through_position: i64,
) -> Result<usize> {
    Ok(0)
}

pub fn is_empty(_conn: &Connection) -> Result<bool> {
    Ok(true)
}

pub fn read_all_raw(_conn: &Connection) -> Result<Vec<RawOp>> {
    Ok(Vec::new())
}

pub fn read_own_since_raw(
    _conn: &Connection,
    _device_id: &str,
    _after_clock: i64,
) -> Result<Vec<RawOp>> {
    Ok(Vec::new())
}
