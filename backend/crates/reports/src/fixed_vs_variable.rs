use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::{Connection, params};

use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::Result;

use super::model::{FixedExpenseSourceRow, FixedVsVariableMonth, FixedVsVariableReport};
use super::parse_iso_date;

struct RawExpenseTxn {
    id: String,
    kind: String,
    date: String,
    amount_native_cents: i64,
    category_id: Option<String>,
    merchant_id: Option<String>,
    policy_id: Option<String>,
    refund_of_transaction_id: Option<String>,
}

struct PlanLink {
    source_kind: String,
    source_id: String,
    source_name: String,
    merchant_id: Option<String>,
}

struct FixedClassification {
    source_kind: String,
    source_id: String,
    source_name: String,
    category_id: Option<String>,
    merchant_id: Option<String>,
}

fn load_plan_links(conn: &Connection, tx_ids: &[String]) -> Result<HashMap<String, PlanLink>> {
    let mut map: HashMap<String, PlanLink> = HashMap::new();
    if tx_ids.is_empty() {
        return Ok(map);
    }
    for chunk in tx_ids.chunks(500) {
        let placeholders = vec!["?"; chunk.len()].join(",");
        let sql = format!(
            "SELECT o.transaction_id, p.id, p.kind, p.note, \
                    COALESCE(s.merchant_id, i.merchant_id) AS merchant_id, \
                    m.name AS merchant_name \
             FROM scheduled_transaction_occurrences o \
             JOIN scheduled_transactions p ON p.id = o.scheduled_transaction_id \
             LEFT JOIN subscription_plans s ON s.scheduled_transaction_id = p.id \
             LEFT JOIN installment_plans i ON i.scheduled_transaction_id = p.id \
             LEFT JOIN merchants m ON m.id = COALESCE(s.merchant_id, i.merchant_id) \
             WHERE o.is_deleted=0 AND o.transaction_id IN ({placeholders}) \
               AND p.kind IN ('subscription', 'installment')"
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut rows = stmt.query(rusqlite::params_from_iter(chunk.iter()))?;
        while let Some(r) = rows.next()? {
            let tx_id: String = r.get(0)?;
            let plan_id: String = r.get(1)?;
            let kind: String = r.get(2)?;
            let note: Option<String> = r.get(3)?;
            let merchant_id: Option<String> = r.get(4)?;
            let merchant_name: Option<String> = r.get(5)?;
            let source_name = note
                .filter(|s| !s.is_empty())
                .or(merchant_name)
                .unwrap_or_else(|| plan_id.clone());
            map.insert(
                tx_id,
                PlanLink {
                    source_kind: kind,
                    source_id: plan_id,
                    source_name,
                    merchant_id,
                },
            );
        }
    }
    Ok(map)
}

fn load_parent_txns(
    conn: &Connection,
    parent_ids: &[String],
) -> Result<HashMap<String, RawExpenseTxn>> {
    let mut map: HashMap<String, RawExpenseTxn> = HashMap::new();
    if parent_ids.is_empty() {
        return Ok(map);
    }
    for chunk in parent_ids.chunks(500) {
        let placeholders = vec!["?"; chunk.len()].join(",");
        let sql = format!(
            "SELECT id, kind, date, amount_native_cents, category_id, merchant_id, \
                    policy_id, refund_of_transaction_id \
             FROM transactions \
             WHERE is_deleted=0 AND id IN ({placeholders})"
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut rows = stmt.query(rusqlite::params_from_iter(chunk.iter()))?;
        while let Some(r) = rows.next()? {
            let row = RawExpenseTxn {
                id: r.get(0)?,
                kind: r.get(1)?,
                date: r.get(2)?,
                amount_native_cents: r.get(3)?,
                category_id: r.get(4)?,
                merchant_id: r.get(5)?,
                policy_id: r.get(6)?,
                refund_of_transaction_id: r.get(7)?,
            };
            map.insert(row.id.clone(), row);
        }
    }
    Ok(map)
}

fn classify_fixed(
    txn: &RawExpenseTxn,
    policy_names: &HashMap<String, String>,
    plan_links: &HashMap<String, PlanLink>,
) -> Option<FixedClassification> {
    if let Some(policy_id) = txn.policy_id.as_deref().filter(|s| !s.is_empty()) {
        let source_name = policy_names
            .get(policy_id)
            .cloned()
            .unwrap_or_else(|| policy_id.to_string());
        return Some(FixedClassification {
            source_kind: "policy".to_string(),
            source_id: policy_id.to_string(),
            source_name,
            category_id: txn.category_id.clone(),
            merchant_id: txn.merchant_id.clone(),
        });
    }
    if let Some(link) = plan_links.get(&txn.id) {
        return Some(FixedClassification {
            source_kind: link.source_kind.clone(),
            source_id: link.source_id.clone(),
            source_name: link.source_name.clone(),
            category_id: txn.category_id.clone(),
            merchant_id: txn.merchant_id.clone().or_else(|| link.merchant_id.clone()),
        });
    }
    None
}

pub fn fixed_vs_variable_report(
    conn: &Connection,
    from: &str,
    to: &str,
) -> Result<FixedVsVariableReport> {
    parse_iso_date(from)?;
    parse_iso_date(to)?;

    ensure_transaction(conn, || {
        let mut tx_stmt = conn.prepare(
            "SELECT id, kind, date, amount_native_cents, category_id, merchant_id, \
                    policy_id, refund_of_transaction_id \
             FROM transactions \
             WHERE is_deleted=0 AND date>=?1 AND date<=?2 \
               AND kind IN ('expense', 'refund')",
        )?;
        let txns: Vec<RawExpenseTxn> = tx_stmt
            .query_map(params![from, to], |r| {
                Ok(RawExpenseTxn {
                    id: r.get(0)?,
                    kind: r.get(1)?,
                    date: r.get(2)?,
                    amount_native_cents: r.get(3)?,
                    category_id: r.get(4)?,
                    merchant_id: r.get(5)?,
                    policy_id: r.get(6)?,
                    refund_of_transaction_id: r.get(7)?,
                })
            })?
            .collect::<std::result::Result<_, _>>()?;

        let period_by_id: HashMap<&str, &RawExpenseTxn> =
            txns.iter().map(|t| (t.id.as_str(), t)).collect();
        let mut missing_parent_ids: Vec<String> = Vec::new();
        let mut seen_missing: HashSet<String> = HashSet::new();
        for t in &txns {
            if t.kind == "refund"
                && let Some(parent_id) = t.refund_of_transaction_id.as_deref()
                && !period_by_id.contains_key(parent_id)
                && seen_missing.insert(parent_id.to_string())
            {
                missing_parent_ids.push(parent_id.to_string());
            }
        }
        let external_parents = load_parent_txns(conn, &missing_parent_ids)?;

        let mut lookup_ids: Vec<String> = Vec::with_capacity(txns.len() + external_parents.len());
        let mut seen_lookup: HashSet<String> = HashSet::new();
        for t in &txns {
            if t.kind == "expense" && seen_lookup.insert(t.id.clone()) {
                lookup_ids.push(t.id.clone());
            }
        }
        for p in external_parents.values() {
            if p.kind == "expense" && seen_lookup.insert(p.id.clone()) {
                lookup_ids.push(p.id.clone());
            }
        }
        let plan_links = load_plan_links(conn, &lookup_ids)?;

        let mut policy_names: HashMap<String, String> = HashMap::new();
        let mut pol_stmt = conn.prepare("SELECT id, product_name FROM policies")?;
        let mut pol_rows = pol_stmt.query([])?;
        while let Some(r) = pol_rows.next()? {
            policy_names.insert(r.get(0)?, r.get(1)?);
        }

        let mut cat_names: HashMap<String, String> = HashMap::new();
        let mut cat_stmt = conn.prepare("SELECT id, name FROM categories")?;
        let mut cat_rows = cat_stmt.query([])?;
        while let Some(r) = cat_rows.next()? {
            cat_names.insert(r.get(0)?, r.get(1)?);
        }

        let mut merchant_names: HashMap<String, String> = HashMap::new();
        let mut mch_stmt = conn.prepare("SELECT id, name FROM merchants")?;
        let mut mch_rows = mch_stmt.query([])?;
        while let Some(r) = mch_rows.next()? {
            merchant_names.insert(r.get(0)?, r.get(1)?);
        }

        let mut month_map: BTreeMap<String, FixedVsVariableMonth> = BTreeMap::new();
        let mut source_map: BTreeMap<String, FixedExpenseSourceRow> = BTreeMap::new();
        let mut fixed_total_cents = 0i64;
        let mut variable_total_cents = 0i64;

        let mut apply_source = |cls: FixedClassification, is_refund: bool, amount: i64| {
            let key = format!("{}:{}", cls.source_kind, cls.source_id);
            let entry = source_map
                .entry(key)
                .or_insert_with(|| FixedExpenseSourceRow {
                    source_kind: cls.source_kind,
                    source_id: cls.source_id,
                    source_name: cls.source_name,
                    category_name: cls
                        .category_id
                        .as_deref()
                        .and_then(|id| cat_names.get(id))
                        .cloned()
                        .unwrap_or_else(|| "未分类".to_string()),
                    category_id: cls.category_id,
                    merchant_name: cls
                        .merchant_id
                        .as_deref()
                        .and_then(|id| merchant_names.get(id))
                        .cloned(),
                    merchant_id: cls.merchant_id,
                    gross_expense_cents: 0,
                    refund_cents: 0,
                    net_expense_cents: 0,
                    transaction_count: 0,
                });
            if is_refund {
                entry.refund_cents += amount;
                entry.net_expense_cents -= amount;
            } else {
                entry.gross_expense_cents += amount;
                entry.net_expense_cents += amount;
            }
            entry.transaction_count += 1;
        };

        for t in &txns {
            let month_key = t.date.get(..7).unwrap_or(&t.date).to_string();
            let month_entry =
                month_map
                    .entry(month_key.clone())
                    .or_insert_with(|| FixedVsVariableMonth {
                        month: month_key,
                        fixed_cents: 0,
                        variable_cents: 0,
                        total_cents: 0,
                    });
            if t.kind == "expense" {
                if let Some(cls) = classify_fixed(t, &policy_names, &plan_links) {
                    month_entry.fixed_cents += t.amount_native_cents;
                    fixed_total_cents += t.amount_native_cents;
                    apply_source(cls, false, t.amount_native_cents);
                } else {
                    month_entry.variable_cents += t.amount_native_cents;
                    variable_total_cents += t.amount_native_cents;
                }
                month_entry.total_cents += t.amount_native_cents;
            } else {
                let parent = t.refund_of_transaction_id.as_deref().and_then(|pid| {
                    period_by_id
                        .get(pid)
                        .copied()
                        .or_else(|| external_parents.get(pid))
                });
                let fixed_cls = parent.and_then(|p| classify_fixed(p, &policy_names, &plan_links));
                if let Some(cls) = fixed_cls {
                    month_entry.fixed_cents -= t.amount_native_cents;
                    fixed_total_cents -= t.amount_native_cents;
                    apply_source(cls, true, t.amount_native_cents);
                } else {
                    month_entry.variable_cents -= t.amount_native_cents;
                    variable_total_cents -= t.amount_native_cents;
                }
                month_entry.total_cents -= t.amount_native_cents;
            }
        }

        let months: Vec<FixedVsVariableMonth> = month_map.into_values().collect();
        let mut sources: Vec<FixedExpenseSourceRow> = source_map.into_values().collect();
        sources.sort_by(|a, b| {
            b.net_expense_cents
                .cmp(&a.net_expense_cents)
                .then_with(|| a.source_kind.cmp(&b.source_kind))
                .then_with(|| a.source_name.cmp(&b.source_name))
                .then_with(|| a.source_id.cmp(&b.source_id))
        });

        Ok(FixedVsVariableReport {
            months,
            fixed_total_cents,
            variable_total_cents,
            total_net_expense_cents: fixed_total_cents + variable_total_cents,
            sources,
        })
    })
}
