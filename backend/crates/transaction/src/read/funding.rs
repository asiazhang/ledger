use std::collections::HashMap;

use rusqlite::Connection;

use ledger_infra::error::Result;

use crate::model::{Transaction, TransactionFunding};

pub fn attach_fundings(conn: &Connection, items: &mut [Transaction]) -> Result<()> {
    let ids: Vec<&str> = items.iter().map(|t| t.id.as_str()).collect();
    if ids.is_empty() {
        return Ok(());
    }
    let placeholders = vec!["?"; ids.len()].join(",");
    let sql = format!(
        "SELECT transaction_id, account_id, amount_cents, label \
         FROM transaction_fundings \
         WHERE transaction_id IN ({placeholders}) \
         ORDER BY transaction_id, sort"
    );
    let mut stmt = conn.prepare(&sql)?;
    let mut by_tx: HashMap<String, Vec<TransactionFunding>> = HashMap::new();
    let mut rows = stmt.query(rusqlite::params_from_iter(ids.iter()))?;
    while let Some(r) = rows.next()? {
        let tx_id: String = r.get(0)?;
        by_tx.entry(tx_id).or_default().push(TransactionFunding {
            account_id: r.get(1)?,
            amount_cents: r.get(2)?,
            label: r.get(3)?,
            derived: false,
        });
    }
    drop(rows);
    drop(stmt);

    let mut derive_targets: std::collections::HashSet<&str> = Default::default();
    for t in items.iter() {
        if by_tx.contains_key(&t.id) {
            continue;
        }
        if t.kind == crate::amount::TransactionKind::Refund
            && t.account_id.is_none()
            && let Some(ref_id) = t.refund_of_transaction_id.as_deref()
        {
            derive_targets.insert(ref_id);
        }
    }
    let originals = load_original_fundings(conn, &derive_targets)?;

    for t in items.iter_mut() {
        if let Some(fundings) = by_tx.remove(&t.id) {
            t.fundings = fundings;
            continue;
        }
        if t.kind == crate::amount::TransactionKind::Refund
            && t.account_id.is_none()
            && let Some(ref_id) = t.refund_of_transaction_id.as_deref()
        {
            let original = originals.get(ref_id).map(Vec::as_slice).unwrap_or(&[]);
            t.fundings = derive_from_original(original, t.amount_cents);
        }
    }
    Ok(())
}

type OriginalFunding = (String, i64, Option<String>);

type OriginalFundingsByTx = HashMap<String, Vec<OriginalFunding>>;

fn load_original_fundings(
    conn: &Connection,
    refund_of_ids: &std::collections::HashSet<&str>,
) -> Result<OriginalFundingsByTx> {
    let mut out: OriginalFundingsByTx = HashMap::new();
    if refund_of_ids.is_empty() {
        return Ok(out);
    }
    let ids: Vec<&&str> = refund_of_ids.iter().collect();
    let placeholders = vec!["?"; ids.len()].join(",");
    let sql = format!(
        "SELECT f.transaction_id, f.account_id, f.amount_cents, f.label \
         FROM transaction_fundings f \
         JOIN transactions t ON t.id = f.transaction_id \
         WHERE f.transaction_id IN ({placeholders}) AND t.is_deleted=0 \
         ORDER BY f.transaction_id, f.sort"
    );
    let mut stmt = conn.prepare(&sql)?;
    let mut rows = stmt.query(rusqlite::params_from_iter(ids.iter()))?;
    while let Some(r) = rows.next()? {
        let tx_id: String = r.get(0)?;
        out.entry(tx_id)
            .or_default()
            .push((r.get(1)?, r.get(2)?, r.get(3)?));
    }
    Ok(out)
}

fn derive_from_original(
    original: &[OriginalFunding],
    refund_total: i64,
) -> Vec<TransactionFunding> {
    if original.is_empty() {
        return Vec::new();
    }
    let original_total: i128 = original.iter().map(|(_, a, _)| *a as i128).sum();
    if original_total <= 0 {
        return Vec::new();
    }
    let mut derived: Vec<TransactionFunding> = original
        .iter()
        .map(|(account_id, amount_cents, label)| {
            let share = (refund_total as i128 * *amount_cents as i128 / original_total) as i64;
            TransactionFunding {
                account_id: account_id.clone(),
                amount_cents: share,
                label: label.clone(),
                derived: true,
            }
        })
        .collect();
    let allocated: i64 = derived.iter().map(|f| f.amount_cents).sum();
    let remainder = refund_total - allocated;
    if remainder != 0 {
        derived[0].amount_cents += remainder;
    }
    derived
}
