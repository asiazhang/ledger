use rusqlite::{Connection, OptionalExtension, params};

use ledger_infra::error::Result;

pub fn has_later(
    conn: &Connection,
    entity_type: &str,
    entity_id: &str,
    lww_clock: i64,
    device_id: &str,
) -> Result<bool> {
    let hit = conn
        .query_row(
            "SELECT 1 FROM sync_row_stamps \
             WHERE entity_type = ?1 AND entity_id = ?2 \
               AND (max_lww_clock > ?3 OR (max_lww_clock = ?3 AND max_device_id > ?4)) \
             LIMIT 1",
            params![entity_type, entity_id, lww_clock, device_id],
            |_| Ok(()),
        )
        .optional()?;
    Ok(hit.is_some())
}

pub fn has_same_or_later(
    conn: &Connection,
    entity_type: &str,
    entity_id: &str,
    lww_clock: i64,
    device_id: &str,
) -> Result<bool> {
    let hit = conn
        .query_row(
            "SELECT 1 FROM sync_row_stamps \
             WHERE entity_type = ?1 AND entity_id = ?2 \
               AND (max_lww_clock > ?3 OR (max_lww_clock = ?3 AND max_device_id >= ?4)) \
             LIMIT 1",
            params![entity_type, entity_id, lww_clock, device_id],
            |_| Ok(()),
        )
        .optional()?;
    Ok(hit.is_some())
}

pub fn upsert(
    conn: &Connection,
    entity_type: &str,
    entity_id: &str,
    lww_clock: i64,
    device_id: &str,
) -> Result<()> {
    conn.execute(
        "INSERT INTO sync_row_stamps (entity_type, entity_id, max_lww_clock, max_device_id) \
         VALUES (?1, ?2, ?3, ?4) \
         ON CONFLICT(entity_type, entity_id) DO UPDATE SET \
             max_lww_clock = excluded.max_lww_clock, \
             max_device_id = excluded.max_device_id \
         WHERE excluded.max_lww_clock > sync_row_stamps.max_lww_clock \
            OR (excluded.max_lww_clock = sync_row_stamps.max_lww_clock \
                AND excluded.max_device_id > sync_row_stamps.max_device_id)",
        params![entity_type, entity_id, lww_clock, device_id],
    )?;
    Ok(())
}

pub fn max_lww_clock(conn: &Connection) -> Result<i64> {
    Ok(conn.query_row(
        "SELECT COALESCE(MAX(max_lww_clock), 0) FROM sync_row_stamps",
        [],
        |r| r.get(0),
    )?)
}

pub fn is_empty(conn: &Connection) -> Result<bool> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM sync_row_stamps", [], |r| r.get(0))?;
    Ok(count == 0)
}
