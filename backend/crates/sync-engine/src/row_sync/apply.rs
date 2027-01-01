use std::collections::hash_map::Entry;
use std::collections::{BTreeMap, BTreeSet, HashMap};

use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value as JsonValue;

use ledger_infra::error::Result;
use ledger_sync_protocol::device;
use ledger_sync_protocol::position;
use ledger_sync_protocol::row_schema::{find_entity_spec, is_allowed_setting_key};
use ledger_sync_protocol::stamps;

use super::export::{json_to_value, table_columns};
use super::model::{ChangeBatch, ChangeRecord, RowApplyReport, RowOp};

fn cached_table_columns<'a>(
    conn: &Connection,
    cache: &'a mut HashMap<&'static str, BTreeSet<String>>,
    table: &'static str,
) -> Result<&'a BTreeSet<String>> {
    match cache.entry(table) {
        Entry::Occupied(entry) => Ok(entry.into_mut()),
        Entry::Vacant(entry) => {
            let cols = table_columns(conn, table)?.into_iter().collect();
            Ok(entry.insert(cols))
        }
    }
}

fn upsert_row(
    conn: &Connection,
    cols_cache: &mut HashMap<&'static str, BTreeSet<String>>,
    table: &'static str,
    row: &BTreeMap<String, JsonValue>,
) -> Result<()> {
    let existing_cols = cached_table_columns(conn, cols_cache, table)?;
    let mut cols = Vec::new();
    let mut vals: Vec<Value> = Vec::new();
    for (k, v) in row {
        if existing_cols.contains(k) {
            cols.push(k.as_str());
            vals.push(json_to_value(v)?);
        }
    }
    if cols.is_empty() {
        return Ok(());
    }
    let col_list = cols.join(", ");
    let placeholders = (1..=cols.len())
        .map(|i| format!("?{i}"))
        .collect::<Vec<_>>()
        .join(", ");
    let sql = format!("INSERT OR REPLACE INTO {table} ({col_list}) VALUES ({placeholders})");
    conn.execute(&sql, rusqlite::params_from_iter(vals))?;
    Ok(())
}

fn collect_account_ids_from_row(
    entity_type: &str,
    row: &BTreeMap<String, JsonValue>,
    affected: &mut BTreeSet<String>,
) {
    match entity_type {
        "accounts" => {
            if let Some(id) = row.get("id").and_then(JsonValue::as_str) {
                affected.insert(id.to_string());
            }
        }
        "transactions" => {
            for key in ["account_id", "to_account_id", "funding_account_id"] {
                if let Some(id) = row.get(key).and_then(JsonValue::as_str) {
                    affected.insert(id.to_string());
                }
            }
        }
        _ => {}
    }
}

fn collect_existing_transaction_accounts(
    conn: &Connection,
    txn_id: &str,
    affected: &mut BTreeSet<String>,
) -> Result<()> {
    let existing: Option<(Option<String>, Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT account_id, to_account_id, funding_account_id FROM transactions WHERE id = ?1",
            params![txn_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    if let Some((account_id, to_account_id, funding_account_id)) = existing {
        for id in [account_id, to_account_id, funding_account_id]
            .into_iter()
            .flatten()
        {
            affected.insert(id);
        }
    }
    let mut stmt =
        conn.prepare("SELECT account_id FROM transaction_fundings WHERE transaction_id = ?1")?;
    let rows = stmt.query_map(params![txn_id], |r| r.get::<_, Option<String>>(0))?;
    for row in rows {
        if let Some(id) = row? {
            affected.insert(id);
        }
    }
    Ok(())
}

fn apply_record(
    conn: &Connection,
    cols_cache: &mut HashMap<&'static str, BTreeSet<String>>,
    record: &ChangeRecord,
    affected_accounts: &mut BTreeSet<String>,
) -> Result<Option<RowOp>> {
    let Some(spec) = find_entity_spec(&record.entity_type) else {
        return Ok(None);
    };
    if spec.table == "app_settings" && !is_allowed_setting_key(&record.entity_id) {
        return Ok(None);
    }
    if stamps::has_same_or_later(
        conn,
        &record.entity_type,
        &record.entity_id,
        record.lww_clock,
        &record.device_id,
    )? {
        return Ok(None);
    }
    device::merge_lww_clock(conn, record.lww_clock)?;

    match record.op {
        RowOp::Delete => {
            if spec.table == "transactions" {
                collect_existing_transaction_accounts(conn, &record.entity_id, affected_accounts)?;
            }
            for child in spec.children {
                conn.execute(
                    &format!("DELETE FROM {} WHERE {} = ?1", child.table, child.fk_column),
                    params![record.entity_id],
                )?;
            }
            conn.execute(
                &format!("DELETE FROM {} WHERE {} = ?1", spec.table, spec.pk_column),
                params![record.entity_id],
            )?;
            stamps::upsert(
                conn,
                &record.entity_type,
                &record.entity_id,
                record.lww_clock,
                &record.device_id,
            )?;
            Ok(Some(RowOp::Delete))
        }
        RowOp::Upsert => {
            let Some(row) = record.row.as_ref() else {
                return Ok(None);
            };
            if spec.table == "transactions" {
                collect_existing_transaction_accounts(conn, &record.entity_id, affected_accounts)?;
            }
            collect_account_ids_from_row(&record.entity_type, row, affected_accounts);
            upsert_row(conn, cols_cache, spec.table, row)?;
            for child in spec.children {
                conn.execute(
                    &format!("DELETE FROM {} WHERE {} = ?1", child.table, child.fk_column),
                    params![record.entity_id],
                )?;
                if let Some(child_rows) = record.children.get(child.table) {
                    for child_row in child_rows {
                        if child.table == "transaction_fundings"
                            && let Some(id) =
                                child_row.get("account_id").and_then(JsonValue::as_str)
                        {
                            affected_accounts.insert(id.to_string());
                        }
                        upsert_row(conn, cols_cache, child.table, child_row)?;
                    }
                }
            }
            stamps::upsert(
                conn,
                &record.entity_type,
                &record.entity_id,
                record.lww_clock,
                &record.device_id,
            )?;
            Ok(Some(RowOp::Upsert))
        }
    }
}

pub(crate) fn refresh_affected_accounts(
    conn: &Connection,
    affected_accounts: &BTreeSet<String>,
) -> Result<()> {
    if affected_accounts.is_empty() {
        return Ok(());
    }
    let ids: Vec<String> = affected_accounts.iter().cloned().collect();
    let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
    ledger_accounts::balance::refresh_account_balances(conn, &refs)
}

fn apply_batch_tx(
    conn: &Connection,
    batch: &ChangeBatch,
    cols_cache: &mut HashMap<&'static str, BTreeSet<String>>,
    refresh_in_tx: bool,
) -> Result<RowApplyReport> {
    let mut report = RowApplyReport::default();
    let mut affected_accounts = BTreeSet::new();

    let tx = conn.unchecked_transaction()?;
    tx.execute_batch("PRAGMA defer_foreign_keys = ON")?;
    device::set_applying(&tx, true)?;

    for record in &batch.records {
        match apply_record(&tx, cols_cache, record, &mut affected_accounts)? {
            Some(RowOp::Upsert) => report.applied += 1,
            Some(RowOp::Delete) => report.deleted += 1,
            None => report.skipped += 1,
        }
    }

    position::advance(&tx, &batch.device_id, batch.seq)?;
    device::set_applying(&tx, false)?;
    if refresh_in_tx && !affected_accounts.is_empty() {
        refresh_affected_accounts(&tx, &affected_accounts)?;
    }
    tx.commit()?;

    report.affected_accounts = affected_accounts.into_iter().collect();
    report.needs_full_recompute = false;
    Ok(report)
}

pub(crate) fn apply_batch_deferred(
    conn: &Connection,
    batch: &ChangeBatch,
    cols_cache: &mut HashMap<&'static str, BTreeSet<String>>,
) -> Result<RowApplyReport> {
    apply_batch_tx(conn, batch, cols_cache, false)
}

pub fn apply_batch(conn: &Connection, batch: &ChangeBatch) -> Result<RowApplyReport> {
    let mut cols_cache = HashMap::new();
    apply_batch_tx(conn, batch, &mut cols_cache, true)
}
