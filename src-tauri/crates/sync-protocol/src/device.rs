use rusqlite::{Connection, OptionalExtension, params};

use ledger_infra::db::{new_uuid, now_iso};
use ledger_infra::error::Result;

pub fn device_id(conn: &Connection) -> Result<String> {
    let existing: Option<String> = conn
        .query_row("SELECT id FROM sync_device LIMIT 1", [], |r| r.get(0))
        .optional()?;
    if let Some(id) = existing {
        return Ok(id);
    }
    let id = new_uuid();
    let now = now_iso();
    conn.execute(
        "INSERT INTO sync_device (id, logical_clock, lww_clock, created_at, updated_at) \
         VALUES (?1, 0, 0, ?2, ?2)",
        params![id, now],
    )?;
    tracing::debug!(device_id = %id, "首次使用：已生成本机设备标识");
    Ok(id)
}

pub fn next_clocks(conn: &Connection) -> Result<(i64, i64)> {
    conn.query_row(
        "UPDATE sync_device \
         SET logical_clock = logical_clock + 1, lww_clock = lww_clock + 1, updated_at = ?1 \
         RETURNING logical_clock, lww_clock",
        params![now_iso()],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .map_err(Into::into)
}

pub fn merge_lww_clock(conn: &Connection, incoming_lww_clock: i64) -> Result<()> {
    let _ = device_id(conn)?;
    conn.execute(
        "UPDATE sync_device SET lww_clock = ?1, updated_at = ?2 WHERE lww_clock < ?1",
        params![incoming_lww_clock, now_iso()],
    )?;
    Ok(())
}

pub fn reseed_after_bootstrap(
    conn: &Connection,
    own_device: &str,
    own_clock: i64,
    own_lww_clock: i64,
) -> Result<()> {
    let max_seen: i64 = conn.query_row(
        "SELECT MAX(v) FROM ( \
            SELECT ?1 AS v \
            UNION ALL SELECT COALESCE(MAX(lww_clock), 0) FROM sync_device \
            UNION ALL SELECT COALESCE(MAX(max_lww_clock), 0) FROM sync_subject_stamps \
            UNION ALL SELECT COALESCE(MAX(lww_clock), 0) FROM sync_ops \
         )",
        params![own_lww_clock],
        |r| r.get(0),
    )?;
    conn.execute("DELETE FROM sync_device", [])?;
    conn.execute(
        "INSERT INTO sync_device (id, logical_clock, lww_clock, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?4)",
        params![own_device, own_clock, max_seen, now_iso()],
    )?;
    Ok(())
}
