use std::collections::{BTreeMap, BTreeSet};

use rusqlite::types::Value;
use rusqlite::{Connection, params};
use serde_json::Value as JsonValue;

use ledger_infra::error::Result;
use ledger_sync_protocol::device;
use ledger_sync_protocol::position;
use ledger_sync_protocol::row_schema::{find_entity_spec, is_allowed_setting_key};
use ledger_sync_protocol::stamps;

use super::export::{json_to_value, table_columns};
use super::model::{ChangeBatch, ChangeRecord, RowApplyReport, RowOp};

fn upsert_row(conn: &Connection, table: &str, row: &BTreeMap<String, JsonValue>) -> Result<()> {
    let existing_cols: BTreeSet<String> = table_columns(conn, table)?.into_iter().collect();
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

fn apply_record(
    conn: &Connection,
    record: &ChangeRecord,
    affected_accounts: &mut BTreeSet<String>,
    needs_full: &mut bool,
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
                *needs_full = true;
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
            collect_account_ids_from_row(&record.entity_type, row, affected_accounts);
            if matches!(
                spec.table,
                "transactions" | "currencies" | "exchange_rates" | "app_settings"
            ) {
                *needs_full = true;
            }
            upsert_row(conn, spec.table, row)?;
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
                        upsert_row(conn, child.table, child_row)?;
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

pub fn apply_batch(conn: &Connection, batch: &ChangeBatch) -> Result<RowApplyReport> {
    let mut report = RowApplyReport::default();
    let mut affected_accounts = BTreeSet::new();
    let mut needs_full = false;

    let tx = conn.unchecked_transaction()?;
    tx.execute_batch("PRAGMA defer_foreign_keys = ON")?;
    device::set_applying(&tx, true)?;

    for record in &batch.records {
        match apply_record(&tx, record, &mut affected_accounts, &mut needs_full)? {
            Some(RowOp::Upsert) => report.applied += 1,
            Some(RowOp::Delete) => report.deleted += 1,
            None => report.skipped += 1,
        }
    }

    position::advance(&tx, &batch.device_id, batch.seq)?;
    device::set_applying(&tx, false)?;
    tx.commit()?;

    if needs_full {
        ledger_accounts::balance::refresh_all_account_balances(conn)?;
    } else if !affected_accounts.is_empty() {
        let ids: Vec<String> = affected_accounts.iter().cloned().collect();
        let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
        ledger_accounts::balance::refresh_account_balances(conn, &refs)?;
    }
    report.affected_accounts = affected_accounts.into_iter().collect();
    report.needs_full_recompute = needs_full;
    Ok(report)
}
