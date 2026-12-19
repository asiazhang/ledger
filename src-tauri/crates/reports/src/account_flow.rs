use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::{Connection, params};

use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::Result;

use super::model::{AccountFlowReport, AccountFlowRow};

struct RawTxn {
    id: String,
    kind: String,
    amount_native_cents: i64,
    account_id: Option<String>,
    refund_of_transaction_id: Option<String>,
}

fn allocate_by_weight(total: i64, weights: &[i64]) -> Vec<i64> {
    let sum: i128 = weights.iter().map(|w| i128::from(*w)).sum();
    if sum <= 0 || weights.is_empty() {
        return Vec::new();
    }
    let mut out: Vec<i64> = weights
        .iter()
        .map(|w| (i128::from(total) * i128::from(*w) / sum) as i64)
        .collect();
    let allocated: i64 = out.iter().sum();
    let remainder = total - allocated;
    if remainder != 0
        && let Some(first) = out.first_mut()
    {
        *first += remainder;
    }
    out
}

fn load_fundings(
    conn: &Connection,
    tx_ids: &[String],
) -> Result<HashMap<String, Vec<(String, i64)>>> {
    let mut map: HashMap<String, Vec<(String, i64)>> = HashMap::new();
    if tx_ids.is_empty() {
        return Ok(map);
    }
    for chunk in tx_ids.chunks(500) {
        let placeholders = vec!["?"; chunk.len()].join(",");
        let sql = format!(
            "SELECT f.transaction_id, f.account_id, f.amount_cents \
             FROM transaction_fundings f \
             JOIN transactions t ON t.id = f.transaction_id \
             WHERE f.transaction_id IN ({placeholders}) AND t.is_deleted=0 \
             ORDER BY f.transaction_id, f.sort"
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut rows = stmt.query(rusqlite::params_from_iter(chunk.iter()))?;
        while let Some(r) = rows.next()? {
            let tx_id: String = r.get(0)?;
            let account_id: String = r.get(1)?;
            let amount_cents: i64 = r.get(2)?;
            map.entry(tx_id)
                .or_default()
                .push((account_id, amount_cents));
        }
    }
    Ok(map)
}

pub fn account_flow_summary_report(
    conn: &Connection,
    from: &str,
    to: &str,
) -> Result<AccountFlowReport> {
    ensure_transaction(conn, || {
        let mut stmt = conn.prepare(
            "SELECT id, kind, amount_native_cents, account_id, refund_of_transaction_id \
             FROM transactions \
             WHERE is_deleted=0 AND date>=?1 AND date<=?2 \
               AND kind IN ('income', 'dividend', 'expense', 'refund')",
        )?;
        let txns: Vec<RawTxn> = stmt
            .query_map(params![from, to], |r| {
                Ok(RawTxn {
                    id: r.get(0)?,
                    kind: r.get(1)?,
                    amount_native_cents: r.get(2)?,
                    account_id: r.get(3)?,
                    refund_of_transaction_id: r.get(4)?,
                })
            })?
            .collect::<std::result::Result<_, _>>()?;

        let mut lookup_ids: Vec<String> = Vec::with_capacity(txns.len());
        let mut seen_ids: HashSet<String> = HashSet::new();
        for t in &txns {
            if seen_ids.insert(t.id.clone()) {
                lookup_ids.push(t.id.clone());
            }
            if t.kind == "refund"
                && t.account_id.is_none()
                && let Some(ref_id) = t.refund_of_transaction_id.as_ref()
                && seen_ids.insert(ref_id.clone())
            {
                lookup_ids.push(ref_id.clone());
            }
        }
        let fundings_by_tx = load_fundings(conn, &lookup_ids)?;

        let mut acc_stmt = conn.prepare("SELECT id, name, type, is_archived FROM accounts")?;
        let mut accounts: HashMap<String, (String, String, bool)> = HashMap::new();
        let mut acc_rows = acc_stmt.query([])?;
        while let Some(r) = acc_rows.next()? {
            let id: String = r.get(0)?;
            let name: String = r.get(1)?;
            let account_type: String = r.get(2)?;
            let is_archived: i64 = r.get(3)?;
            accounts.insert(id, (name, account_type, is_archived != 0));
        }

        let mut agg: BTreeMap<String, (i64, i64, i64)> = BTreeMap::new();

        for t in &txns {
            let allocations: Vec<(String, i64)> = if let Some(list) = fundings_by_tx.get(&t.id)
                && !list.is_empty()
            {
                let weights: Vec<i64> = list.iter().map(|(_, w)| *w).collect();
                let shares = allocate_by_weight(t.amount_native_cents, &weights);
                list.iter()
                    .zip(shares)
                    .map(|((account_id, _), share)| (account_id.clone(), share))
                    .collect()
            } else if t.kind == "refund"
                && t.account_id.is_none()
                && let Some(ref_id) = t.refund_of_transaction_id.as_deref()
                && let Some(orig) = fundings_by_tx.get(ref_id)
                && !orig.is_empty()
            {
                let weights: Vec<i64> = orig.iter().map(|(_, w)| *w).collect();
                let shares = allocate_by_weight(t.amount_native_cents, &weights);
                orig.iter()
                    .zip(shares)
                    .map(|((account_id, _), share)| (account_id.clone(), share))
                    .collect()
            } else if let Some(account_id) = t.account_id.as_deref() {
                vec![(account_id.to_string(), t.amount_native_cents)]
            } else {
                Vec::new()
            };

            let mut touched: HashSet<String> = HashSet::new();
            for (account_id, amount_cents) in allocations {
                let entry = agg.entry(account_id.clone()).or_insert((0, 0, 0));
                match t.kind.as_str() {
                    "income" | "dividend" => entry.0 += amount_cents,
                    "expense" => entry.1 += amount_cents,
                    "refund" => entry.1 -= amount_cents,
                    _ => {}
                }
                if touched.insert(account_id) {
                    entry.2 += 1;
                }
            }
        }

        let mut rows: Vec<AccountFlowRow> = agg
            .into_iter()
            .filter_map(
                |(account_id, (income_cents, expense_cents, transaction_count))| {
                    if income_cents == 0 && expense_cents == 0 && transaction_count == 0 {
                        return None;
                    }
                    let (account_name, account_type, is_archived) = accounts
                        .get(&account_id)
                        .cloned()
                        .unwrap_or_else(|| (account_id.clone(), "other".to_string(), false));
                    Some(AccountFlowRow {
                        account_id,
                        account_name,
                        account_type,
                        is_archived,
                        income_cents,
                        expense_cents,
                        transaction_count,
                    })
                },
            )
            .collect();

        rows.sort_by(|a, b| {
            b.expense_cents
                .cmp(&a.expense_cents)
                .then_with(|| b.income_cents.cmp(&a.income_cents))
                .then_with(|| a.account_name.cmp(&b.account_name))
                .then_with(|| a.account_id.cmp(&b.account_id))
        });

        let total_income_cents = rows.iter().map(|r| r.income_cents).sum();
        let total_expense_cents = rows.iter().map(|r| r.expense_cents).sum();

        Ok(AccountFlowReport {
            rows,
            total_income_cents,
            total_expense_cents,
        })
    })
}
