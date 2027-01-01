use std::collections::hash_map::Entry;
use std::collections::{BTreeMap, HashMap};
use std::io::{self, Write};

use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Number, Value as JsonValue};

use ledger_infra::db::now_iso;
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::device;
use ledger_sync_protocol::dirty::{self, DirtyEntry};
use ledger_sync_protocol::row_schema::{EntityTableSpec, find_entity_spec};
use ledger_sync_protocol::stamps;

use super::model::{
    ChangeBatch, ChangeRecord, MAX_SEGMENT_RAW_BYTES, MAX_SEGMENT_RECORDS, ROW_SYNC_BATCH_VERSION,
    RowOp,
};

#[derive(Debug, Clone)]
pub struct ExportedBatch {
    pub batch: ChangeBatch,
    pub dirty_entries: Vec<DirtyEntry>,
}

pub(crate) fn value_to_json(val: Value) -> JsonValue {
    match val {
        Value::Null => JsonValue::Null,
        Value::Integer(i) => JsonValue::Number(Number::from(i)),
        Value::Real(f) => Number::from_f64(f)
            .map(JsonValue::Number)
            .unwrap_or(JsonValue::Null),
        Value::Text(s) => JsonValue::String(s),
        Value::Blob(bytes) => {
            let mut hex = String::with_capacity(bytes.len() * 2);
            for b in bytes {
                use std::fmt::Write as _;
                let _ = write!(&mut hex, "{b:02x}");
            }
            let mut obj = Map::new();
            obj.insert("__blob_hex__".to_string(), JsonValue::String(hex));
            JsonValue::Object(obj)
        }
    }
}

pub(crate) fn json_to_value(val: &JsonValue) -> Result<Value> {
    match val {
        JsonValue::Null => Ok(Value::Null),
        JsonValue::Bool(b) => Ok(Value::Integer(i64::from(*b))),
        JsonValue::Number(n) => {
            if let Some(i) = n.as_i64() {
                Ok(Value::Integer(i))
            } else if let Some(u) = n.as_u64() {
                i64::try_from(u)
                    .map(Value::Integer)
                    .map_err(|_| AppError::Invalid(format!("数值超出 SQLite INTEGER 范围: {u}")))
            } else if let Some(f) = n.as_f64() {
                Ok(Value::Real(f))
            } else {
                Err(AppError::Invalid("无法转换未知 JSON 数值".to_string()))
            }
        }
        JsonValue::String(s) => Ok(Value::Text(s.clone())),
        JsonValue::Object(map) if map.len() == 1 && map.contains_key("__blob_hex__") => {
            let hex = map
                .get("__blob_hex__")
                .and_then(JsonValue::as_str)
                .ok_or_else(|| AppError::Invalid("BLOB 编码非法".to_string()))?;
            let mut bytes = Vec::with_capacity(hex.len() / 2);
            let raw = hex.as_bytes();
            if raw.len() % 2 != 0 {
                return Err(AppError::Invalid("BLOB 十六进制长度非偶数".to_string()));
            }
            for pair in raw.as_chunks::<2>().0 {
                let s = std::str::from_utf8(pair)
                    .map_err(|_| AppError::Invalid("BLOB 编码非 UTF-8".to_string()))?;
                let byte = u8::from_str_radix(s, 16)
                    .map_err(|_| AppError::Invalid("BLOB 十六进制字符非法".to_string()))?;
                bytes.push(byte);
            }
            Ok(Value::Blob(bytes))
        }
        other => Ok(Value::Text(other.to_string())),
    }
}

pub(crate) fn table_columns(conn: &Connection, table: &str) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(1))?;
    let mut cols = Vec::new();
    for row in rows {
        cols.push(row?);
    }
    Ok(cols)
}

fn cached_table_columns<'a>(
    conn: &Connection,
    cache: &'a mut HashMap<&'static str, Vec<String>>,
    table: &'static str,
) -> Result<&'a [String]> {
    match cache.entry(table) {
        Entry::Occupied(entry) => Ok(entry.into_mut().as_slice()),
        Entry::Vacant(entry) => Ok(entry.insert(table_columns(conn, table)?).as_slice()),
    }
}

struct ByteCounter(usize);

impl Write for ByteCounter {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0 += buf.len();
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn estimate_record_json_bytes(record: &ChangeRecord) -> usize {
    let mut counter = ByteCounter(0);
    if serde_json::to_writer(&mut counter, record).is_ok() {
        counter.0
    } else {
        0
    }
}

fn read_row_by_pk(
    conn: &Connection,
    cols_cache: &mut HashMap<&'static str, Vec<String>>,
    spec: &EntityTableSpec,
    entity_id: &str,
) -> Result<Option<BTreeMap<String, JsonValue>>> {
    let cols = cached_table_columns(conn, cols_cache, spec.table)?;
    let select_list = cols.join(", ");
    let sql = format!(
        "SELECT {select_list} FROM {} WHERE {} = ?1",
        spec.table, spec.pk_column
    );
    conn.query_row(&sql, params![entity_id], |r| {
        let mut row = BTreeMap::new();
        for (idx, col) in cols.iter().enumerate() {
            let val: Value = r.get(idx)?;
            row.insert(col.clone(), value_to_json(val));
        }
        Ok(row)
    })
    .optional()
    .map_err(Into::into)
}

fn read_child_rows(
    conn: &Connection,
    cols_cache: &mut HashMap<&'static str, Vec<String>>,
    table: &'static str,
    fk_column: &str,
    parent_id: &str,
) -> Result<Vec<BTreeMap<String, JsonValue>>> {
    let cols = cached_table_columns(conn, cols_cache, table)?;
    let select_list = cols.join(", ");
    let sql = format!("SELECT {select_list} FROM {table} WHERE {fk_column} = ?1");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![parent_id], |r| {
        let mut row = BTreeMap::new();
        for (idx, col) in cols.iter().enumerate() {
            let val: Value = r.get(idx)?;
            row.insert(col.clone(), value_to_json(val));
        }
        Ok(row)
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn export_pending_batches(conn: &Connection) -> Result<Vec<ExportedBatch>> {
    let all_pending = dirty::read_pending(conn, MAX_SEGMENT_RECORDS * 20)?;
    if all_pending.is_empty() {
        return Ok(Vec::new());
    }
    let dev_id = device::device_id(conn)?;
    let mut cols_cache: HashMap<&'static str, Vec<String>> = HashMap::new();
    let mut batches: Vec<ExportedBatch> = Vec::new();
    let mut cur_records: Vec<ChangeRecord> = Vec::new();
    let mut cur_dirty: Vec<DirtyEntry> = Vec::new();
    let mut cur_bytes = 0usize;

    let flush = |batches: &mut Vec<ExportedBatch>,
                 records: &mut Vec<ChangeRecord>,
                 entries: &mut Vec<DirtyEntry>,
                 bytes: &mut usize|
     -> Result<()> {
        if records.is_empty() {
            return Ok(());
        }
        let seq = device::next_segment_seq(conn)?;
        batches.push(ExportedBatch {
            batch: ChangeBatch {
                version: ROW_SYNC_BATCH_VERSION,
                device_id: dev_id.clone(),
                seq,
                created_at: now_iso(),
                records: std::mem::take(records),
            },
            dirty_entries: std::mem::take(entries),
        });
        *bytes = 0;
        Ok(())
    };

    for entry in all_pending {
        let Some(spec) = find_entity_spec(&entry.entity_type) else {
            cur_dirty.push(entry);
            continue;
        };
        let lww_clock = device::next_lww_clock(conn)?;
        stamps::upsert(
            conn,
            &entry.entity_type,
            &entry.entity_id,
            lww_clock,
            &dev_id,
        )?;

        let record = if entry.op == "delete" {
            ChangeRecord {
                entity_type: entry.entity_type.clone(),
                entity_id: entry.entity_id.clone(),
                op: RowOp::Delete,
                lww_clock,
                device_id: dev_id.clone(),
                row: None,
                children: BTreeMap::new(),
            }
        } else {
            match read_row_by_pk(conn, &mut cols_cache, spec, &entry.entity_id)? {
                None => ChangeRecord {
                    entity_type: entry.entity_type.clone(),
                    entity_id: entry.entity_id.clone(),
                    op: RowOp::Delete,
                    lww_clock,
                    device_id: dev_id.clone(),
                    row: None,
                    children: BTreeMap::new(),
                },
                Some(row) => {
                    let mut children = BTreeMap::new();
                    for child in spec.children {
                        let child_rows = read_child_rows(
                            conn,
                            &mut cols_cache,
                            child.table,
                            child.fk_column,
                            &entry.entity_id,
                        )?;
                        children.insert(child.table.to_string(), child_rows);
                    }
                    ChangeRecord {
                        entity_type: entry.entity_type.clone(),
                        entity_id: entry.entity_id.clone(),
                        op: RowOp::Upsert,
                        lww_clock,
                        device_id: dev_id.clone(),
                        row: Some(row),
                        children,
                    }
                }
            }
        };

        let est_size = estimate_record_json_bytes(&record);
        if !cur_records.is_empty()
            && (cur_records.len() >= MAX_SEGMENT_RECORDS
                || cur_bytes + est_size > MAX_SEGMENT_RAW_BYTES)
        {
            flush(
                &mut batches,
                &mut cur_records,
                &mut cur_dirty,
                &mut cur_bytes,
            )?;
        }
        cur_bytes += est_size;
        cur_records.push(record);
        cur_dirty.push(entry);
    }

    flush(
        &mut batches,
        &mut cur_records,
        &mut cur_dirty,
        &mut cur_bytes,
    )?;
    Ok(batches)
}
