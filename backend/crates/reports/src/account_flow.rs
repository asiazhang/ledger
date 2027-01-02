use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::{Connection, params};

use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::Result;

use super::model::{AccountFlowReport, AccountFlowRow};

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

struct SplitGroup {
    tx_id: String,
    kind: String,
    amount_native_cents: i64,
    fundings: Vec<(String, i64)>,
}

fn apply_split_group(agg: &mut BTreeMap<String, (i64, i64, i64)>, group: SplitGroup) {
    let weights: Vec<i64> = group.fundings.iter().map(|(_, w)| *w).collect();
    let shares = allocate_by_weight(group.amount_native_cents, &weights);
    let mut touched: HashSet<&str> = HashSet::new();
    for ((account_id, _), share) in group.fundings.iter().zip(shares) {
        let entry = agg.entry(account_id.clone()).or_insert((0, 0, 0));
        match group.kind.as_str() {
            "income" | "dividend" => entry.0 += share,
            "expense" => entry.1 += share,
            "refund" => entry.1 -= share,
            _ => {}
        }
        if touched.insert(account_id.as_str()) {
            entry.2 += 1;
        }
    }
}

pub fn account_flow_summary_report(
    conn: &Connection,
    from: &str,
    to: &str,
) -> Result<AccountFlowReport> {
    ensure_transaction(conn, || {
        let mut agg: BTreeMap<String, (i64, i64, i64)> = BTreeMap::new();

        let mut regular_stmt = conn.prepare(
            "WITH split_txs AS ( \
                 SELECT DISTINCT p.rowid AS tx_rowid \
                 FROM transaction_fundings f \
                 CROSS JOIN transactions p ON p.id = f.transaction_id \
                 WHERE p.is_deleted = 0 AND p.date >= ?1 AND p.date <= ?2 \
             ) \
             SELECT t.account_id, \
                    COALESCE(SUM(CASE WHEN t.kind IN ('income', 'dividend') THEN t.amount_native_cents ELSE 0 END), 0), \
                    COALESCE(SUM(CASE WHEN t.kind = 'expense' THEN t.amount_native_cents \
                                      WHEN t.kind = 'refund' THEN -t.amount_native_cents \
                                      ELSE 0 END), 0), \
                    COUNT(*) \
             FROM transactions t INDEXED BY idx_transactions_date_flow_covering \
             LEFT JOIN split_txs s ON s.tx_rowid = t.rowid \
             WHERE t.is_deleted = 0 AND t.date >= ?1 AND t.date <= ?2 \
               AND t.kind IN ('income', 'dividend', 'expense', 'refund') \
               AND t.account_id IS NOT NULL \
               AND s.tx_rowid IS NULL \
             GROUP BY t.account_id",
        )?;
        let mut regular_rows = regular_stmt.query(params![from, to])?;
        while let Some(r) = regular_rows.next()? {
            let account_id: String = r.get(0)?;
            let income_cents: i64 = r.get(1)?;
            let expense_cents: i64 = r.get(2)?;
            let tx_count: i64 = r.get(3)?;
            let entry = agg.entry(account_id).or_insert((0, 0, 0));
            entry.0 += income_cents;
            entry.1 += expense_cents;
            entry.2 += tx_count;
        }

        let mut split_stmt = conn.prepare(
            "SELECT t.id, t.kind, t.amount_native_cents, f.account_id, f.amount_cents, f.sort \
             FROM transaction_fundings f \
             CROSS JOIN transactions t ON t.id = f.transaction_id \
             WHERE t.is_deleted = 0 AND t.date >= ?1 AND t.date <= ?2 \
               AND t.kind IN ('income', 'dividend', 'expense', 'refund') \
             UNION ALL \
             SELECT t.id, t.kind, t.amount_native_cents, f.account_id, f.amount_cents, f.sort \
             FROM transactions t \
             JOIN transactions p ON p.id = t.refund_of_transaction_id AND p.is_deleted = 0 \
             JOIN transaction_fundings f ON f.transaction_id = p.id \
             WHERE t.is_deleted = 0 AND t.date >= ?1 AND t.date <= ?2 \
               AND t.kind = 'refund' AND t.account_id IS NULL \
               AND t.refund_of_transaction_id IS NOT NULL \
               AND t.id NOT IN (SELECT fo.transaction_id FROM transaction_fundings fo) \
             ORDER BY 1, 6",
        )?;
        let mut split_rows = split_stmt.query(params![from, to])?;
        let mut current: Option<SplitGroup> = None;
        while let Some(r) = split_rows.next()? {
            let tx_id: String = r.get(0)?;
            let kind: String = r.get(1)?;
            let amount_native_cents: i64 = r.get(2)?;
            let account_id: String = r.get(3)?;
            let weight: i64 = r.get(4)?;
            match current.as_mut() {
                Some(group) if group.tx_id == tx_id => {
                    group.fundings.push((account_id, weight));
                }
                _ => {
                    if let Some(prev) = current.take() {
                        apply_split_group(&mut agg, prev);
                    }
                    current = Some(SplitGroup {
                        tx_id,
                        kind,
                        amount_native_cents,
                        fundings: vec![(account_id, weight)],
                    });
                }
            }
        }
        if let Some(prev) = current.take() {
            apply_split_group(&mut agg, prev);
        }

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
