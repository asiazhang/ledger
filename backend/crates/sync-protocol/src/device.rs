use rusqlite::{Connection, params};

use ledger_infra::db::new_uuid;
use ledger_infra::error::Result;

pub fn ensure_state_row(conn: &Connection) -> Result<()> {
    conn.execute("INSERT OR IGNORE INTO sync_state (id) VALUES (1)", [])?;
    Ok(())
}

pub fn is_enabled(conn: &Connection) -> Result<bool> {
    ensure_state_row(conn)?;
    let enabled: i64 = conn.query_row("SELECT enabled FROM sync_state WHERE id = 1", [], |r| {
        r.get(0)
    })?;
    Ok(enabled == 1)
}

pub fn set_enabled(conn: &Connection, enabled: bool) -> Result<()> {
    ensure_state_row(conn)?;
    conn.execute(
        "UPDATE sync_state SET enabled = ?1 WHERE id = 1",
        params![i64::from(enabled)],
    )?;
    Ok(())
}

pub fn set_applying(conn: &Connection, applying: bool) -> Result<()> {
    ensure_state_row(conn)?;
    conn.execute(
        "UPDATE sync_state SET applying = ?1 WHERE id = 1",
        params![i64::from(applying)],
    )?;
    Ok(())
}

pub fn device_id(conn: &Connection) -> Result<String> {
    ensure_state_row(conn)?;
    let existing: String =
        conn.query_row("SELECT device_id FROM sync_state WHERE id = 1", [], |r| {
            r.get(0)
        })?;
    if !existing.is_empty() {
        return Ok(existing);
    }
    let id = new_uuid();
    conn.execute(
        "UPDATE sync_state SET device_id = ?1 WHERE id = 1",
        params![id],
    )?;
    Ok(id)
}

pub fn current_lww_clock(conn: &Connection) -> Result<i64> {
    ensure_state_row(conn)?;
    Ok(
        conn.query_row("SELECT lww_clock FROM sync_state WHERE id = 1", [], |r| {
            r.get(0)
        })?,
    )
}

pub fn current_next_seq(conn: &Connection) -> Result<i64> {
    ensure_state_row(conn)?;
    Ok(
        conn.query_row("SELECT next_seq FROM sync_state WHERE id = 1", [], |r| {
            r.get(0)
        })?,
    )
}

pub fn next_lww_clock(conn: &Connection) -> Result<i64> {
    ensure_state_row(conn)?;
    Ok(conn.query_row(
        "UPDATE sync_state SET lww_clock = lww_clock + 1 WHERE id = 1 RETURNING lww_clock",
        [],
        |r| r.get(0),
    )?)
}

pub fn next_segment_seq(conn: &Connection) -> Result<i64> {
    ensure_state_row(conn)?;
    Ok(conn.query_row(
        "UPDATE sync_state SET next_seq = next_seq + 1 WHERE id = 1 RETURNING next_seq - 1",
        [],
        |r| r.get(0),
    )?)
}

pub fn next_clocks(conn: &Connection) -> Result<(i64, i64)> {
    let seq = next_segment_seq(conn)?;
    let lww = next_lww_clock(conn)?;
    Ok((seq, lww))
}

pub fn merge_lww_clock(conn: &Connection, incoming_lww_clock: i64) -> Result<()> {
    ensure_state_row(conn)?;
    conn.execute(
        "UPDATE sync_state SET lww_clock = ?1 WHERE id = 1 AND lww_clock < ?1",
        params![incoming_lww_clock],
    )?;
    Ok(())
}

pub fn reseed_after_bootstrap(
    conn: &Connection,
    own_device: &str,
    own_clock: i64,
    own_lww_clock: i64,
) -> Result<()> {
    ensure_state_row(conn)?;
    let max_seen: i64 = conn.query_row(
        "SELECT MAX(v) FROM ( \
            SELECT ?1 AS v \
            UNION ALL SELECT COALESCE(lww_clock, 0) FROM sync_state WHERE id = 1 \
            UNION ALL SELECT COALESCE(MAX(max_lww_clock), 0) FROM sync_row_stamps \
         )",
        params![own_lww_clock],
        |r| r.get(0),
    )?;
    conn.execute(
        "UPDATE sync_state \
         SET device_id = ?1, next_seq = ?2, lww_clock = ?3, applying = 0, last_pushed_seq = 0 \
         WHERE id = 1",
        params![own_device, own_clock.max(1), max_seen],
    )?;
    Ok(())
}
