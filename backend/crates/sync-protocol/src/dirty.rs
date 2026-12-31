use rusqlite::{Connection, params};

use ledger_infra::error::Result;

use super::row_schema::{ENTITY_TABLES, SYNC_SETTINGS_ALLOWLIST};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DirtyEntry {
    pub entity_type: String,
    pub entity_id: String,
    pub op: String,
    pub change_seq: i64,
}

pub fn is_empty(conn: &Connection) -> Result<bool> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM sync_dirty", [], |r| r.get(0))?;
    Ok(count == 0)
}

pub fn read_pending(conn: &Connection, limit: usize) -> Result<Vec<DirtyEntry>> {
    let mut stmt = conn.prepare(
        "SELECT entity_type, entity_id, op, change_seq \
         FROM sync_dirty \
         ORDER BY change_seq ASC \
         LIMIT ?1",
    )?;
    let rows = stmt.query_map(params![limit as i64], |r| {
        Ok(DirtyEntry {
            entity_type: r.get(0)?,
            entity_id: r.get(1)?,
            op: r.get(2)?,
            change_seq: r.get(3)?,
        })
    })?;
    let mut entries = Vec::new();
    for row in rows {
        entries.push(row?);
    }
    Ok(entries)
}

pub fn clear_entries_through(conn: &Connection, entries: &[DirtyEntry]) -> Result<usize> {
    let mut deleted = 0usize;
    let mut stmt = conn.prepare(
        "DELETE FROM sync_dirty \
         WHERE entity_type = ?1 AND entity_id = ?2 AND change_seq <= ?3",
    )?;
    for entry in entries {
        deleted += stmt.execute(params![
            entry.entity_type,
            entry.entity_id,
            entry.change_seq
        ])?;
    }
    Ok(deleted)
}

pub fn clear_all(conn: &Connection) -> Result<()> {
    conn.execute("DELETE FROM sync_dirty", [])?;
    Ok(())
}

pub fn mark_all_existing_rows(conn: &Connection) -> Result<usize> {
    let mut marked = 0usize;
    for spec in ENTITY_TABLES {
        let mut ids: Vec<String> = Vec::new();
        if spec.table == "app_settings" {
            for key in SYNC_SETTINGS_ALLOWLIST {
                let exists: bool = conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM app_settings WHERE key = ?1)",
                    params![key],
                    |r| r.get(0),
                )?;
                if exists {
                    ids.push((*key).to_string());
                }
            }
        } else {
            let mut stmt =
                conn.prepare(&format!("SELECT {} FROM {}", spec.pk_column, spec.table))?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
            for row in rows {
                ids.push(row?);
            }
        }
        for id in ids {
            conn.execute(
                "UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1",
                [],
            )?;
            conn.execute(
                "INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq) \
                 VALUES (?1, ?2, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1)) \
                 ON CONFLICT(entity_type, entity_id) DO UPDATE SET \
                     op = 'upsert', change_seq = excluded.change_seq",
                params![spec.table, id],
            )?;
            marked += 1;
        }
    }
    Ok(marked)
}
