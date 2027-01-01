use std::collections::{BTreeMap, HashSet};

use rusqlite::{Connection, params};

use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::Result;

use super::model::{FixedExpenseSourceRow, FixedVsVariableMonth, FixedVsVariableReport};
use super::parse_iso_date;

pub fn fixed_vs_variable_report(
    conn: &Connection,
    from: &str,
    to: &str,
) -> Result<FixedVsVariableReport> {
    parse_iso_date(from)?;
    parse_iso_date(to)?;

    ensure_transaction(conn, || {
        let mut month_map: BTreeMap<String, FixedVsVariableMonth> = BTreeMap::new();
        let mut total_stmt = conn.prepare(
            "SELECT substr(t.date, 1, 7) AS month, \
                    COALESCE(SUM(CASE WHEN t.kind = 'expense' THEN t.amount_native_cents \
                                      ELSE -t.amount_native_cents END), 0) \
             FROM transactions t \
             WHERE t.is_deleted = 0 AND t.date >= ?1 AND t.date <= ?2 \
               AND t.kind IN ('expense', 'refund') \
             GROUP BY month",
        )?;
        let mut total_rows = total_stmt.query(params![from, to])?;
        while let Some(r) = total_rows.next()? {
            let month: String = r.get(0)?;
            let total_cents: i64 = r.get(1)?;
            month_map.insert(
                month.clone(),
                FixedVsVariableMonth {
                    month,
                    fixed_cents: 0,
                    variable_cents: 0,
                    total_cents,
                },
            );
        }

        let mut source_map: BTreeMap<String, FixedExpenseSourceRow> = BTreeMap::new();
        let mut seen_fixed_tx: HashSet<String> = HashSet::new();
        let mut fixed_total_cents = 0i64;

        let mut fixed_stmt = conn.prepare(
            "SELECT t.id, substr(t.date, 1, 7), 0, t.amount_native_cents, \
                    'policy', t.policy_id, COALESCE(pol.product_name, t.policy_id), \
                    t.category_id, COALESCE(c.name, '未分类'), \
                    t.merchant_id, m.name \
             FROM transactions t \
             LEFT JOIN policies pol ON pol.id = t.policy_id \
             LEFT JOIN categories c ON c.id = t.category_id \
             LEFT JOIN merchants m ON m.id = t.merchant_id \
             WHERE t.is_deleted = 0 AND t.date >= ?1 AND t.date <= ?2 \
               AND t.kind = 'expense' \
               AND t.policy_id IS NOT NULL AND t.policy_id != '' \
             UNION ALL \
             SELECT t.id, substr(t.date, 1, 7), 0, t.amount_native_cents, \
                    p.kind, p.id, COALESCE(NULLIF(p.note, ''), pm.name, p.id), \
                    t.category_id, COALESCE(c.name, '未分类'), \
                    COALESCE(t.merchant_id, s.merchant_id, i.merchant_id), fm.name \
             FROM scheduled_transaction_occurrences o \
             JOIN scheduled_transactions p ON p.id = o.scheduled_transaction_id \
             JOIN transactions t ON t.id = o.transaction_id \
             LEFT JOIN subscription_plans s ON s.scheduled_transaction_id = p.id \
             LEFT JOIN installment_plans i ON i.scheduled_transaction_id = p.id \
             LEFT JOIN merchants pm ON pm.id = COALESCE(s.merchant_id, i.merchant_id) \
             LEFT JOIN categories c ON c.id = t.category_id \
             LEFT JOIN merchants fm ON fm.id = COALESCE(t.merchant_id, s.merchant_id, i.merchant_id) \
             WHERE o.is_deleted = 0 AND p.kind IN ('subscription', 'installment') \
               AND t.is_deleted = 0 AND t.date >= ?1 AND t.date <= ?2 \
               AND t.kind = 'expense' \
               AND (t.policy_id IS NULL OR t.policy_id = '') \
             UNION ALL \
             SELECT t.id, substr(t.date, 1, 7), 1, t.amount_native_cents, \
                    CASE WHEN pt.policy_id IS NOT NULL AND pt.policy_id != '' THEN 'policy' ELSE p.kind END, \
                    CASE WHEN pt.policy_id IS NOT NULL AND pt.policy_id != '' THEN pt.policy_id ELSE p.id END, \
                    CASE WHEN pt.policy_id IS NOT NULL AND pt.policy_id != '' \
                         THEN COALESCE(pol.product_name, pt.policy_id) \
                         ELSE COALESCE(NULLIF(p.note, ''), pm.name, p.id) END, \
                    pt.category_id, COALESCE(c.name, '未分类'), \
                    CASE WHEN pt.policy_id IS NOT NULL AND pt.policy_id != '' THEN pt.merchant_id \
                         ELSE COALESCE(pt.merchant_id, s.merchant_id, i.merchant_id) END, \
                    CASE WHEN pt.policy_id IS NOT NULL AND pt.policy_id != '' THEN tm.name \
                         ELSE fm.name END \
             FROM transactions t \
             JOIN transactions pt ON pt.id = t.refund_of_transaction_id AND pt.is_deleted = 0 \
             LEFT JOIN policies pol ON pol.id = pt.policy_id \
             LEFT JOIN scheduled_transaction_occurrences o \
               ON o.is_deleted = 0 AND o.transaction_id = pt.id \
               AND pt.kind = 'expense' \
               AND (pt.policy_id IS NULL OR pt.policy_id = '') \
             LEFT JOIN scheduled_transactions p \
               ON p.id = o.scheduled_transaction_id AND p.kind IN ('subscription', 'installment') \
             LEFT JOIN subscription_plans s ON s.scheduled_transaction_id = p.id \
             LEFT JOIN installment_plans i ON i.scheduled_transaction_id = p.id \
             LEFT JOIN merchants pm ON pm.id = COALESCE(s.merchant_id, i.merchant_id) \
             LEFT JOIN categories c ON c.id = pt.category_id \
             LEFT JOIN merchants tm ON tm.id = pt.merchant_id \
             LEFT JOIN merchants fm ON fm.id = COALESCE(pt.merchant_id, s.merchant_id, i.merchant_id) \
             WHERE t.is_deleted = 0 AND t.date >= ?1 AND t.date <= ?2 \
               AND t.kind = 'refund' \
               AND t.refund_of_transaction_id IS NOT NULL \
               AND ((pt.policy_id IS NOT NULL AND pt.policy_id != '') OR p.id IS NOT NULL)",
        )?;
        let mut fixed_rows = fixed_stmt.query(params![from, to])?;
        while let Some(r) = fixed_rows.next()? {
            let tx_id: String = r.get(0)?;
            if !seen_fixed_tx.insert(tx_id) {
                continue;
            }
            let month_key: String = r.get(1)?;
            let is_refund: bool = r.get::<_, i64>(2)? != 0;
            let amount: i64 = r.get(3)?;
            let source_kind: String = r.get(4)?;
            let source_id: String = r.get(5)?;
            let source_name: String = r.get(6)?;
            let category_id: Option<String> = r.get(7)?;
            let category_name: String = r.get(8)?;
            let merchant_id: Option<String> = r.get(9)?;
            let merchant_name: Option<String> = r.get(10)?;

            let signed = if is_refund { -amount } else { amount };
            let month_entry =
                month_map
                    .entry(month_key.clone())
                    .or_insert_with(|| FixedVsVariableMonth {
                        month: month_key,
                        fixed_cents: 0,
                        variable_cents: 0,
                        total_cents: 0,
                    });
            month_entry.fixed_cents += signed;
            fixed_total_cents += signed;

            let key = format!("{source_kind}:{source_id}");
            let entry = source_map
                .entry(key)
                .or_insert_with(|| FixedExpenseSourceRow {
                    source_kind,
                    source_id,
                    source_name,
                    category_id,
                    category_name,
                    merchant_id,
                    merchant_name,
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
        }

        let mut variable_total_cents = 0i64;
        let months: Vec<FixedVsVariableMonth> = month_map
            .into_values()
            .map(|mut m| {
                m.variable_cents = m.total_cents - m.fixed_cents;
                variable_total_cents += m.variable_cents;
                m
            })
            .collect();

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
