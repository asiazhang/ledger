use rusqlite::{Connection, OptionalExtension, params};

use ledger_infra::db::now_iso;
use ledger_infra::error::Result;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StreamPosition {
    pub device_id: String,
    pub applied_through: i64,
}

pub fn is_empty(conn: &Connection) -> Result<bool> {
    let count: i64 =
        conn.query_row("SELECT COUNT(*) FROM sync_peer_positions", [], |r| r.get(0))?;
    Ok(count == 0)
}

pub fn list(conn: &Connection) -> Result<Vec<StreamPosition>> {
    let mut stmt =
        conn.prepare("SELECT device_id, last_seq FROM sync_peer_positions ORDER BY device_id ASC")?;
    let rows = stmt.query_map([], |r| {
        Ok(StreamPosition {
            device_id: r.get(0)?,
            applied_through: r.get(1)?,
        })
    })?;
    let mut positions = Vec::new();
    for row in rows {
        positions.push(row?);
    }
    Ok(positions)
}

pub fn position_of(conn: &Connection, device_id: &str) -> Result<Option<i64>> {
    Ok(conn
        .query_row(
            "SELECT last_seq FROM sync_peer_positions WHERE device_id = ?1",
            params![device_id],
            |r| r.get(0),
        )
        .optional()?)
}

pub fn advance(conn: &Connection, device_id: &str, decided_seq: i64) -> Result<()> {
    conn.execute(
        "INSERT INTO sync_peer_positions (device_id, last_seq, updated_at) \
         VALUES (?1, ?2, ?3) \
         ON CONFLICT(device_id) DO UPDATE SET \
             last_seq = MAX(sync_peer_positions.last_seq, excluded.last_seq), \
             updated_at = excluded.updated_at",
        params![device_id, decided_seq, now_iso()],
    )?;
    Ok(())
}

pub fn replace_all(conn: &Connection, positions: &[StreamPosition]) -> Result<()> {
    conn.execute("DELETE FROM sync_peer_positions", [])?;
    for position in positions {
        conn.execute(
            "INSERT INTO sync_peer_positions (device_id, last_seq, updated_at) \
             VALUES (?1, ?2, ?3)",
            params![position.device_id, position.applied_through, now_iso()],
        )?;
    }
    Ok(())
}
