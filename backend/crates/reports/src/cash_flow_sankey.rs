use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::{Connection, params};

use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::Result;

use super::model::{CashFlowSankeyReport, SankeyNode};
use super::parse_iso_date;

const SANKEY_TOP_N: usize = 8;

struct CategoryRow {
    id: String,
    name: String,
    parent_id: Option<String>,
}

struct Bucket {
    node_type: String,
    category_id: Option<String>,
    label: String,
    amount: i64,
}

fn resolve_root<'a>(
    category_id: Option<&str>,
    by_id: &'a HashMap<String, CategoryRow>,
) -> Option<&'a CategoryRow> {
    let mut cur = by_id.get(category_id?)?;
    let mut visited: HashSet<&str> = HashSet::new();
    while let Some(parent_id) = cur.parent_id.as_deref() {
        if !visited.insert(cur.id.as_str()) {
            break;
        }
        match by_id.get(parent_id) {
            Some(parent) => cur = parent,
            None => break,
        }
    }
    Some(cur)
}

fn add_bucket(
    map: &mut BTreeMap<String, Bucket>,
    key: String,
    node_type: &str,
    category_id: Option<String>,
    label: String,
    delta: i64,
) {
    let entry = map.entry(key).or_insert_with(|| Bucket {
        node_type: node_type.to_string(),
        category_id,
        label,
        amount: 0,
    });
    entry.amount += delta;
}

fn rollup_top_nodes(mut nodes: Vec<SankeyNode>, side: &str, top_n: usize) -> Vec<SankeyNode> {
    nodes.retain(|n| n.amount_cents > 0);
    nodes.sort_by(|a, b| {
        b.amount_cents
            .cmp(&a.amount_cents)
            .then_with(|| a.id.cmp(&b.id))
    });
    if nodes.len() <= top_n {
        return nodes;
    }
    let tail = nodes.split_off(top_n);
    let other_count = tail.len() as i64;
    let other_amount: i64 = tail.iter().map(|n| n.amount_cents).sum();
    nodes.push(SankeyNode {
        id: format!("{side}-other"),
        side: side.to_string(),
        node_type: "other".to_string(),
        category_id: None,
        label: "其他".to_string(),
        amount_cents: other_amount,
        other_count,
    });
    nodes
}

pub fn cash_flow_sankey_report(
    conn: &Connection,
    from: &str,
    to: &str,
) -> Result<CashFlowSankeyReport> {
    parse_iso_date(from)?;
    parse_iso_date(to)?;

    ensure_transaction(conn, || {
        let mut cat_stmt = conn.prepare("SELECT id, name, parent_id FROM categories")?;
        let mut categories: HashMap<String, CategoryRow> = HashMap::new();
        let mut cat_rows = cat_stmt.query([])?;
        while let Some(r) = cat_rows.next()? {
            let id: String = r.get(0)?;
            let name: String = r.get(1)?;
            let parent_id: Option<String> = r.get(2)?;
            categories.insert(
                id.clone(),
                CategoryRow {
                    id,
                    name,
                    parent_id,
                },
            );
        }

        let mut tx_stmt = conn.prepare(
            "SELECT kind, category_id, SUM(amount_native_cents) \
             FROM transactions \
             WHERE is_deleted=0 AND date>=?1 AND date<=?2 \
               AND kind IN ('income', 'dividend', 'expense', 'refund') \
             GROUP BY kind, category_id",
        )?;
        let mut inflow_buckets: BTreeMap<String, Bucket> = BTreeMap::new();
        let mut outflow_buckets: BTreeMap<String, Bucket> = BTreeMap::new();
        let mut total_income_cents = 0i64;
        let mut total_expense_cents = 0i64;

        let mut tx_rows = tx_stmt.query(params![from, to])?;
        while let Some(r) = tx_rows.next()? {
            let kind: String = r.get(0)?;
            let category_id: Option<String> = r.get(1)?;
            let amount: i64 = r.get::<_, Option<i64>>(2)?.unwrap_or(0);

            match kind.as_str() {
                "income" | "dividend" => {
                    total_income_cents += amount;
                    if kind == "dividend" && category_id.is_none() {
                        add_bucket(
                            &mut inflow_buckets,
                            "dividend".to_string(),
                            "dividend",
                            None,
                            "分红".to_string(),
                            amount,
                        );
                    } else if let Some(root) = resolve_root(category_id.as_deref(), &categories) {
                        add_bucket(
                            &mut inflow_buckets,
                            format!("cat:{}", root.id),
                            "category",
                            Some(root.id.clone()),
                            root.name.clone(),
                            amount,
                        );
                    } else {
                        add_bucket(
                            &mut inflow_buckets,
                            "uncategorized".to_string(),
                            "uncategorized",
                            None,
                            "未分类".to_string(),
                            amount,
                        );
                    }
                }
                "expense" | "refund" => {
                    let delta = if kind == "expense" { amount } else { -amount };
                    total_expense_cents += delta;
                    if let Some(root) = resolve_root(category_id.as_deref(), &categories) {
                        add_bucket(
                            &mut outflow_buckets,
                            format!("cat:{}", root.id),
                            "category",
                            Some(root.id.clone()),
                            root.name.clone(),
                            delta,
                        );
                    } else {
                        add_bucket(
                            &mut outflow_buckets,
                            "uncategorized".to_string(),
                            "uncategorized",
                            None,
                            "未分类".to_string(),
                            delta,
                        );
                    }
                }
                _ => {}
            }
        }

        let mut raw_inflows: Vec<SankeyNode> = Vec::new();
        let mut raw_outflows: Vec<SankeyNode> = Vec::new();

        for (key, b) in inflow_buckets {
            if b.amount > 0 {
                raw_inflows.push(SankeyNode {
                    id: format!("in:{key}"),
                    side: "inflow".to_string(),
                    node_type: b.node_type,
                    category_id: b.category_id,
                    label: b.label,
                    amount_cents: b.amount,
                    other_count: 0,
                });
            } else if b.amount < 0 {
                raw_outflows.push(SankeyNode {
                    id: format!("out:rev:{key}"),
                    side: "outflow".to_string(),
                    node_type: b.node_type,
                    category_id: b.category_id,
                    label: b.label,
                    amount_cents: -b.amount,
                    other_count: 0,
                });
            }
        }

        for (key, b) in outflow_buckets {
            if b.amount > 0 {
                raw_outflows.push(SankeyNode {
                    id: format!("out:{key}"),
                    side: "outflow".to_string(),
                    node_type: b.node_type,
                    category_id: b.category_id,
                    label: b.label,
                    amount_cents: b.amount,
                    other_count: 0,
                });
            } else if b.amount < 0 {
                raw_inflows.push(SankeyNode {
                    id: format!("in:refund:{key}"),
                    side: "inflow".to_string(),
                    node_type: "net_refund".to_string(),
                    category_id: b.category_id,
                    label: b.label,
                    amount_cents: -b.amount,
                    other_count: 0,
                });
            }
        }

        let mut inflows = rollup_top_nodes(raw_inflows, "inflow", SANKEY_TOP_N);
        let mut outflows = rollup_top_nodes(raw_outflows, "outflow", SANKEY_TOP_N);

        let inflow_sum: i64 = inflows.iter().map(|n| n.amount_cents).sum();
        let outflow_sum: i64 = outflows.iter().map(|n| n.amount_cents).sum();
        let mut surplus_cents = 0i64;
        let mut deficit_cents = 0i64;

        if inflow_sum > outflow_sum {
            surplus_cents = inflow_sum - outflow_sum;
            outflows.push(SankeyNode {
                id: "surplus".to_string(),
                side: "outflow".to_string(),
                node_type: "surplus".to_string(),
                category_id: None,
                label: "当期结余".to_string(),
                amount_cents: surplus_cents,
                other_count: 0,
            });
        } else if outflow_sum > inflow_sum {
            deficit_cents = outflow_sum - inflow_sum;
            inflows.push(SankeyNode {
                id: "deficit".to_string(),
                side: "inflow".to_string(),
                node_type: "deficit".to_string(),
                category_id: None,
                label: "动用结余/赤字".to_string(),
                amount_cents: deficit_cents,
                other_count: 0,
            });
        }

        Ok(CashFlowSankeyReport {
            inflows,
            outflows,
            pool_total_cents: inflow_sum.max(outflow_sum),
            total_income_cents,
            total_expense_cents,
            surplus_cents,
            deficit_cents,
        })
    })
}
