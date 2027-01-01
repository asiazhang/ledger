use std::collections::HashMap;

use rusqlite::Connection;
use rusqlite::types::Value;

use crate::amount::{Measure, TransactionKind, expense_net_expr, income_net_expr, signed_amount};
use crate::model::{ROW_COLUMNS, Transaction, TransactionSearchResult, TransactionSearchSummary};
use ledger_infra::db::query::FromRow;
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::Result;

use crate::shared::search_text::{is_subsequence_in_groups, pinyin_initial_groups, split_terms};

pub use search_transactions_internal as search_transactions;

const MAX_PAGE_SIZE: usize = 200;
const MAX_PUSHED_HIT_IDS: usize = 20_000;

#[doc(hidden)]
pub struct TermLowered {
    pub lower: String,
}

pub(super) struct DictEntry {
    pub(super) name_lower: String,
    pub(super) initial_groups: Vec<String>,
}

impl DictEntry {
    fn new(name: String) -> Self {
        let name_lower = name.to_lowercase();
        let initial_groups = pinyin_initial_groups(&name);
        Self {
            name_lower,
            initial_groups,
        }
    }
}

pub(super) struct CategoryDictEntry {
    pub(super) entries: Vec<DictEntry>,
    pub(super) deleted: bool,
}

pub(super) struct InstrumentDictEntry {
    pub(super) symbol_lower: String,
    pub(super) name: Option<DictEntry>,
}

#[doc(hidden)]
pub struct SearchDicts {
    accounts: HashMap<String, (DictEntry, bool)>,
    categories: HashMap<String, CategoryDictEntry>,
    merchants: HashMap<String, DictEntry>,
    instruments: HashMap<String, InstrumentDictEntry>,
}

fn dict_rows<T>(
    conn: &Connection,
    sql: &str,
    map: impl FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<T>,
) -> Result<Vec<T>> {
    let mut stmt = conn.prepare(sql)?;
    let mapped = stmt.query_map([], map)?;
    Ok(mapped.collect::<rusqlite::Result<Vec<_>>>()?)
}

fn build_category_path(
    name: &str,
    parent_id: Option<&str>,
    raw: &HashMap<String, (String, Option<String>, bool)>,
) -> Option<String> {
    let mut parts: Vec<&str> = Vec::new();
    let mut current = parent_id;
    let mut depth = 0usize;
    while let Some(pid) = current {
        if depth >= 8 {
            break;
        }
        let Some((parent_name, next_parent, parent_deleted)) = raw.get(pid) else {
            break;
        };
        if *parent_deleted {
            break;
        }
        parts.push(parent_name.as_str());
        current = next_parent.as_deref();
        depth += 1;
    }
    if parts.is_empty() {
        return None;
    }
    parts.reverse();
    parts.push(name);
    Some(parts.join("/"))
}

#[doc(hidden)]
pub fn load_search_dicts(conn: &Connection) -> Result<SearchDicts> {
    let mut accounts = HashMap::new();
    for (id, name, deleted) in dict_rows(conn, "SELECT id, name, is_deleted FROM accounts", |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, i64>(2)?,
        ))
    })? {
        accounts.insert(id, (DictEntry::new(name), deleted != 0));
    }

    let raw_categories: HashMap<String, (String, Option<String>, bool)> = dict_rows(
        conn,
        "SELECT id, name, parent_id, is_deleted FROM categories",
        |r| {
            Ok((
                r.get::<_, String>(0)?,
                (
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, i64>(3)? != 0,
                ),
            ))
        },
    )?
    .into_iter()
    .collect();
    let mut categories = HashMap::with_capacity(raw_categories.len());
    for (id, (name, parent_id, deleted)) in &raw_categories {
        let mut entries = Vec::with_capacity(2);
        entries.push(DictEntry::new(name.clone()));
        if let Some(path) = build_category_path(name, parent_id.as_deref(), &raw_categories) {
            entries.push(DictEntry::new(path));
        }
        categories.insert(
            id.clone(),
            CategoryDictEntry {
                entries,
                deleted: *deleted,
            },
        );
    }

    let mut merchants = HashMap::new();
    for (id, name) in dict_rows(conn, "SELECT id, name FROM merchants", |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })? {
        merchants.insert(id, DictEntry::new(name));
    }

    let mut instruments = HashMap::new();
    for (id, symbol, name) in dict_rows(conn, "SELECT id, symbol, name FROM instruments", |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<String>>(2)?,
        ))
    })? {
        let name_entry = name.filter(|n| !n.is_empty()).map(DictEntry::new);
        instruments.insert(
            id,
            InstrumentDictEntry {
                symbol_lower: symbol.to_lowercase(),
                name: name_entry,
            },
        );
    }

    Ok(SearchDicts {
        accounts,
        categories,
        merchants,
        instruments,
    })
}

#[doc(hidden)]
#[derive(Clone)]
pub enum HitPush {
    Ids(Vec<String>),
    Exists,
}

#[doc(hidden)]
#[derive(Clone)]
pub struct TermHitPushes {
    pub purchase: HitPush,
    pub order: HitPush,
    pub to_account: HitPush,
    pub instrument: HitPush,
}

fn push_with_budget(ids: Vec<String>, remaining: &mut usize) -> HitPush {
    if ids.len() <= *remaining {
        *remaining -= ids.len();
        HitPush::Ids(ids)
    } else {
        HitPush::Exists
    }
}

fn load_purchase_hit_ids(
    conn: &Connection,
    term_lower: &str,
    category_ids: &[String],
) -> Result<Vec<String>> {
    if category_ids.is_empty() {
        let mut stmt = conn.prepare(
            "SELECT DISTINCT transaction_id FROM transaction_purchases \
             WHERE name LIKE ?1 ESCAPE '\\' ORDER BY transaction_id",
        )?;
        let rows = stmt.query_map([like_substring_pattern(term_lower)], |r| r.get(0))?;
        return Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?);
    }
    let placeholders = (0..category_ids.len())
        .map(|i| format!("?{}", i + 2))
        .collect::<Vec<_>>()
        .join(",");
    let sql = format!(
        "SELECT DISTINCT transaction_id FROM transaction_purchases \
         WHERE name LIKE ?1 ESCAPE '\\' OR category_id IN ({placeholders}) \
         ORDER BY transaction_id"
    );
    let mut params: Vec<Value> = Vec::with_capacity(category_ids.len() + 1);
    params.push(like_substring_pattern(term_lower).into());
    params.extend(category_ids.iter().cloned().map(Value::Text));
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(params.iter()), |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

#[doc(hidden)]
pub const LOAD_ORDER_HIT_IDS_SQL: &str = "SELECT id FROM transactions \
         INDEXED BY idx_transactions_source_order \
         WHERE source_order_no IS NOT NULL AND is_deleted = 0 \
         AND source_order_no LIKE ?1 ESCAPE '\\' ORDER BY id";

fn load_order_hit_ids(conn: &Connection, term_lower: &str) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(LOAD_ORDER_HIT_IDS_SQL)?;
    let rows = stmt.query_map([like_substring_pattern(term_lower)], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

fn load_to_account_hit_ids(conn: &Connection, account_ids: &[String]) -> Result<Vec<String>> {
    if account_ids.is_empty() {
        return Ok(Vec::new());
    }
    let placeholders = (0..account_ids.len())
        .map(|i| format!("?{}", i + 1))
        .collect::<Vec<_>>()
        .join(",");
    let sql = format!(
        "SELECT id FROM transactions \
         WHERE to_account_id IN ({placeholders}) AND is_deleted = 0 ORDER BY id"
    );
    let params: Vec<Value> = account_ids.iter().cloned().map(Value::Text).collect();
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(params.iter()), |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

fn load_instrument_hit_ids(conn: &Connection, instrument_ids: &[String]) -> Result<Vec<String>> {
    if instrument_ids.is_empty() {
        return Ok(Vec::new());
    }
    let placeholders = (0..instrument_ids.len())
        .map(|i| format!("?{}", i + 1))
        .collect::<Vec<_>>()
        .join(",");
    let sql = format!(
        "SELECT DISTINCT transaction_id FROM security_transactions \
         WHERE instrument_id IN ({placeholders}) OR to_instrument_id IN ({placeholders}) \
         ORDER BY transaction_id"
    );
    let params: Vec<Value> = instrument_ids.iter().cloned().map(Value::Text).collect();
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(params.iter()), |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

fn resolve_term_hit_pushes(
    conn: &Connection,
    term_lowers: &[TermLowered],
    dicts: &SearchDicts,
) -> Result<Vec<TermHitPushes>> {
    let mut remaining = MAX_PUSHED_HIT_IDS;
    term_lowers
        .iter()
        .map(|term| -> Result<TermHitPushes> {
            let account_ids = matched_account_ids(term, dicts);
            let category_ids = matched_category_ids(term, dicts);
            let instrument_ids = matched_instrument_ids(term, dicts);

            let purchase_ids = load_purchase_hit_ids(conn, &term.lower, &category_ids)?;
            let purchase = push_with_budget(purchase_ids, &mut remaining);

            let order_ids = load_order_hit_ids(conn, &term.lower)?;
            let order = push_with_budget(order_ids, &mut remaining);

            let to_account_ids = load_to_account_hit_ids(conn, &account_ids)?;
            let to_account = push_with_budget(to_account_ids, &mut remaining);

            let instrument_txn_ids = load_instrument_hit_ids(conn, &instrument_ids)?;
            let instrument = push_with_budget(instrument_txn_ids, &mut remaining);

            Ok(TermHitPushes {
                purchase,
                order,
                to_account,
                instrument,
            })
        })
        .collect()
}

fn escape_like(term: &str) -> String {
    let mut out = String::with_capacity(term.len() + 8);
    for ch in term.chars() {
        if matches!(ch, '\\' | '%' | '_') {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

fn like_substring_pattern(term_lower: &str) -> String {
    format!("%{}%", escape_like(term_lower))
}

fn term_matches_dict(term_lower: &str, entry: &DictEntry) -> bool {
    entry.name_lower.contains(term_lower)
        || is_subsequence_in_groups(term_lower, &entry.initial_groups)
}

fn term_matches_instrument(term_lower: &str, entry: &InstrumentDictEntry) -> bool {
    entry.symbol_lower.contains(term_lower)
        || entry
            .name
            .as_ref()
            .is_some_and(|n| term_matches_dict(term_lower, n))
}

fn matched_account_ids(term: &TermLowered, dicts: &SearchDicts) -> Vec<String> {
    dicts
        .accounts
        .iter()
        .filter(|(_, (entry, deleted))| !*deleted && term_matches_dict(&term.lower, entry))
        .map(|(id, _)| id.clone())
        .collect()
}

fn matched_category_ids(term: &TermLowered, dicts: &SearchDicts) -> Vec<String> {
    dicts
        .categories
        .iter()
        .filter(|(_, cat)| {
            !cat.deleted
                && cat
                    .entries
                    .iter()
                    .any(|entry| term_matches_dict(&term.lower, entry))
        })
        .map(|(id, _)| id.clone())
        .collect()
}

fn matched_merchant_ids(term: &TermLowered, dicts: &SearchDicts) -> Vec<String> {
    dicts
        .merchants
        .iter()
        .filter(|(_, entry)| term_matches_dict(&term.lower, entry))
        .map(|(id, _)| id.clone())
        .collect()
}

fn matched_instrument_ids(term: &TermLowered, dicts: &SearchDicts) -> Vec<String> {
    dicts
        .instruments
        .iter()
        .filter(|(_, entry)| term_matches_instrument(&term.lower, entry))
        .map(|(id, _)| id.clone())
        .collect()
}

#[doc(hidden)]
pub struct Stage1Query {
    pub sql: String,
    pub params: Vec<Value>,
}

#[doc(hidden)]
pub struct Stage1Filter {
    pub column: &'static str,
    pub op: &'static str,
    pub value: Value,
}

enum InClauseKind {
    In,
    NullableNotIn,
}

fn push_in_clause(
    col: &str,
    ids: Vec<Value>,
    params: &mut Vec<Value>,
    kind: InClauseKind,
) -> String {
    if ids.is_empty() {
        return match kind {
            InClauseKind::In => "0".into(),
            InClauseKind::NullableNotIn => "1".into(),
        };
    }
    let placeholders = ids
        .iter()
        .enumerate()
        .map(|(i, _)| format!("?{}", params.len() + i + 1))
        .collect::<Vec<_>>()
        .join(",");
    params.extend(ids);
    match kind {
        InClauseKind::In => format!("{col} IN ({placeholders})"),
        InClauseKind::NullableNotIn => {
            format!("({col} IS NULL OR {col} NOT IN ({placeholders}))")
        }
    }
}

fn push_placeholders(ids: &[String], params: &mut Vec<Value>) -> String {
    let start = params.len();
    params.extend(ids.iter().cloned().map(Value::Text));
    (0..ids.len())
        .map(|i| format!("?{}", start + i + 1))
        .collect::<Vec<_>>()
        .join(",")
}

fn push_hit_cte(
    hit_ids: Vec<Value>,
    params: &mut Vec<Value>,
    cte_defs: &mut Vec<String>,
) -> String {
    let start = params.len();
    let tuples = hit_ids
        .iter()
        .enumerate()
        .map(|(i, _)| format!("(?{})", start + i + 1))
        .collect::<Vec<_>>()
        .join(",");
    params.extend(hit_ids);
    let name = format!("h{}", cte_defs.len());
    cte_defs.push(format!("{name}(id) AS (VALUES {tuples})"));
    format!("t.id IN (SELECT id FROM {name})")
}

fn term_clause(
    term: &TermLowered,
    dicts: &SearchDicts,
    hits: &TermHitPushes,
    params: &mut Vec<Value>,
    cte_defs: &mut Vec<String>,
) -> String {
    let mut parts: Vec<String> = Vec::with_capacity(8);
    params.push(like_substring_pattern(&term.lower).into());
    let note_pattern_index = params.len();
    parts.push(format!("t.note LIKE ?{note_pattern_index} ESCAPE '\\'"));

    let account_ids = matched_account_ids(term, dicts);
    let account_values: Vec<Value> = account_ids.iter().cloned().map(Value::Text).collect();
    parts.push(push_in_clause(
        "t.account_id",
        account_values,
        params,
        InClauseKind::In,
    ));

    let merchant_values: Vec<Value> = matched_merchant_ids(term, dicts)
        .into_iter()
        .map(Value::Text)
        .collect();
    parts.push(push_in_clause(
        "t.merchant_id",
        merchant_values,
        params,
        InClauseKind::In,
    ));

    let category_ids = matched_category_ids(term, dicts);
    let category_values: Vec<Value> = category_ids.iter().cloned().map(Value::Text).collect();
    parts.push(push_in_clause(
        "t.category_id",
        category_values,
        params,
        InClauseKind::In,
    ));

    let mut pushed_ids: Vec<Value> = Vec::new();
    let collect_ids = |push: &HitPush, out: &mut Vec<Value>| {
        if let HitPush::Ids(ids) = push {
            out.extend(ids.iter().cloned().map(Value::Text));
        }
    };
    collect_ids(&hits.purchase, &mut pushed_ids);
    collect_ids(&hits.order, &mut pushed_ids);
    collect_ids(&hits.to_account, &mut pushed_ids);
    collect_ids(&hits.instrument, &mut pushed_ids);
    if !pushed_ids.is_empty() {
        parts.push(push_hit_cte(pushed_ids, params, cte_defs));
    }

    if matches!(hits.purchase, HitPush::Exists) {
        params.push(like_substring_pattern(&term.lower).into());
        let pattern_index = params.len();
        if category_ids.is_empty() {
            parts.push(format!(
                "EXISTS (SELECT 1 FROM transaction_purchases p WHERE p.transaction_id = t.id AND p.name LIKE ?{pattern_index} ESCAPE '\\')"
            ));
        } else {
            let placeholders = push_placeholders(&category_ids, params);
            parts.push(format!(
                "EXISTS (SELECT 1 FROM transaction_purchases p WHERE p.transaction_id = t.id AND (p.name LIKE ?{pattern_index} ESCAPE '\\' OR p.category_id IN ({placeholders})))"
            ));
        }
    }

    if matches!(hits.order, HitPush::Exists) {
        params.push(like_substring_pattern(&term.lower).into());
        let pattern_index = params.len();
        parts.push(format!(
            "EXISTS (SELECT 1 FROM transactions o WHERE o.id = t.id AND o.source_order_no LIKE ?{pattern_index} ESCAPE '\\')"
        ));
    }

    if matches!(hits.to_account, HitPush::Exists) && !account_ids.is_empty() {
        let placeholders = push_placeholders(&account_ids, params);
        parts.push(format!(
            "EXISTS (SELECT 1 FROM transactions ta WHERE ta.id = t.id AND ta.to_account_id IN ({placeholders}))"
        ));
    }

    if matches!(hits.instrument, HitPush::Exists) {
        let instrument_ids = matched_instrument_ids(term, dicts);
        if !instrument_ids.is_empty() {
            let placeholders = push_placeholders(&instrument_ids, params);
            parts.push(format!(
                "EXISTS (SELECT 1 FROM security_transactions s WHERE s.transaction_id = t.id AND (s.instrument_id IN ({placeholders}) OR s.to_instrument_id IN ({placeholders})))"
            ));
        }
    }

    format!("({})", parts.join(" OR "))
}

struct Stage1Where {
    cte_sql: String,
    where_sql: String,
    params: Vec<Value>,
}

fn build_stage1_where(
    term_lowers: &[TermLowered],
    dicts: &SearchDicts,
    hits: &[TermHitPushes],
    filters: &[Stage1Filter],
) -> Stage1Where {
    assert!(
        term_lowers.len() == hits.len(),
        "hits 与词条按下标一一对应（release 下 zip 静默截断会少拼子句、漏命中面）"
    );
    let mut params: Vec<Value> = Vec::new();
    let mut cte_defs: Vec<String> = Vec::new();
    let mut clauses: Vec<String> = Vec::with_capacity(term_lowers.len() + 4);
    clauses.push("t.is_deleted = 0".to_string());

    let deleted_account_ids: Vec<Value> = dicts
        .accounts
        .iter()
        .filter(|(_, (_, deleted))| *deleted)
        .map(|(id, _)| Value::Text(id.clone()))
        .collect();
    if !deleted_account_ids.is_empty() {
        clauses.push(push_in_clause(
            "t.account_id",
            deleted_account_ids,
            &mut params,
            InClauseKind::NullableNotIn,
        ));
    }

    let deleted_category_ids: Vec<Value> = dicts
        .categories
        .iter()
        .filter(|(_, cat)| cat.deleted)
        .map(|(id, _)| Value::Text(id.clone()))
        .collect();
    clauses.push(push_in_clause(
        "t.category_id",
        deleted_category_ids,
        &mut params,
        InClauseKind::NullableNotIn,
    ));

    for (term, hit) in term_lowers.iter().zip(hits) {
        clauses.push(term_clause(term, dicts, hit, &mut params, &mut cte_defs));
    }

    for f in filters {
        params.push(f.value.clone());
        clauses.push(format!("{} {} ?{}", f.column, f.op, params.len()));
    }

    let cte_sql = if cte_defs.is_empty() {
        String::new()
    } else {
        format!("WITH {} ", cte_defs.join(", "))
    };
    Stage1Where {
        cte_sql,
        where_sql: clauses.join(" AND "),
        params,
    }
}

#[doc(hidden)]
pub fn build_stage1_query(
    term_lowers: &[TermLowered],
    dicts: &SearchDicts,
    hits: &[TermHitPushes],
    filters: &[Stage1Filter],
) -> Stage1Query {
    let stage1 = build_stage1_where(term_lowers, dicts, hits, filters);
    Stage1Query {
        sql: format!(
            "{}SELECT t.id FROM transactions t INDEXED BY idx_transactions_note_search \
             WHERE {} \
             ORDER BY t.date DESC, t.created_at DESC, t.id DESC",
            stage1.cte_sql, stage1.where_sql
        ),
        params: stage1.params,
    }
}

pub(super) fn stage1_sql(where_clauses: &[&str]) -> String {
    format!(
        "SELECT t.id,t.note,t.account_id,t.merchant_id,t.category_id,t.kind,t.amount_native_cents \
         FROM transactions t \
         WHERE {} \
         ORDER BY t.date DESC, t.created_at DESC, t.id DESC",
        where_clauses.join(" AND ")
    )
}

fn accumulate_summary(
    summary: &mut TransactionSearchSummary,
    kind: TransactionKind,
    amount_native_cents: i64,
) {
    summary.income_net_cents += signed_amount(kind, amount_native_cents, Measure::IncomeNet);
    summary.expense_net_cents += signed_amount(kind, amount_native_cents, Measure::ExpenseNet);
    match kind {
        TransactionKind::Transfer => summary.transfer_cents += amount_native_cents,
        TransactionKind::Buy => summary.buy_cents += amount_native_cents,
        TransactionKind::Sell => summary.sell_cents += amount_native_cents,
        TransactionKind::Income
        | TransactionKind::Expense
        | TransactionKind::Refund
        | TransactionKind::Dividend
        | TransactionKind::Split
        | TransactionKind::Convert => {}
    }
}

fn query_keyword_total_and_summary(
    conn: &Connection,
    cte_sql: &str,
    where_sql: &str,
    params: &[Value],
) -> Result<(i64, TransactionSearchSummary)> {
    let income_expr = income_net_expr("t");
    let expense_expr = expense_net_expr("t");
    let sql = format!(
        "{cte_sql}SELECT \
         COUNT(*), \
         COALESCE(SUM({income_expr}), 0), \
         COALESCE(SUM({expense_expr}), 0), \
         COALESCE(SUM(CASE WHEN t.kind = 'transfer' THEN t.amount_native_cents ELSE 0 END), 0), \
         COALESCE(SUM(CASE WHEN t.kind = 'buy' THEN t.amount_native_cents ELSE 0 END), 0), \
         COALESCE(SUM(CASE WHEN t.kind = 'sell' THEN t.amount_native_cents ELSE 0 END), 0) \
         FROM transactions t WHERE {where_sql}"
    );
    let mut stmt = conn.prepare(&sql)?;
    let (total, income, expense, transfer, buy, sell): (i64, i64, i64, i64, i64, i64) = stmt
        .query_row(rusqlite::params_from_iter(params.iter()), |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
            ))
        })?;
    Ok((
        total,
        TransactionSearchSummary {
            income_net_cents: income,
            expense_net_cents: expense,
            transfer_cents: transfer,
            buy_cents: buy,
            sell_cents: sell,
        },
    ))
}

fn fetch_display_rows(conn: &Connection, page_ids: &[String]) -> Result<Vec<Transaction>> {
    if page_ids.is_empty() {
        return Ok(Vec::new());
    }
    let placeholders = page_ids
        .iter()
        .enumerate()
        .map(|(i, _)| format!("?{}", i + 1))
        .collect::<Vec<_>>()
        .join(",");
    let columns = ROW_COLUMNS
        .iter()
        .map(|c| format!("t.{c}"))
        .collect::<Vec<_>>()
        .join(",");
    let sql = format!("SELECT {columns} FROM transactions t WHERE t.id IN ({placeholders})");
    let mut stmt = conn.prepare(&sql)?;
    let params: Vec<Value> = page_ids.iter().map(|id| id.clone().into()).collect();
    let rows = stmt.query_map(
        rusqlite::params_from_iter(params.iter()),
        Transaction::from_row,
    )?;
    let mut by_id: HashMap<String, Transaction> = HashMap::with_capacity(page_ids.len());
    for row in rows {
        let txn = row?;
        by_id.insert(txn.id.clone(), txn);
    }
    Ok(page_ids
        .iter()
        .filter_map(|id| by_id.get(id).cloned())
        .collect())
}

#[allow(clippy::too_many_arguments)]
pub fn search_transactions_internal(
    conn: &Connection,
    query: &str,
    page: usize,
    page_size: usize,
    amount_min_cents: Option<i64>,
    amount_max_cents: Option<i64>,
    date_from: Option<&str>,
    date_to: Option<&str>,
) -> Result<TransactionSearchResult> {
    let terms = split_terms(query);
    let has_filter = amount_min_cents.is_some()
        || amount_max_cents.is_some()
        || date_from.is_some()
        || date_to.is_some();
    if terms.is_empty() && !has_filter {
        return Ok(TransactionSearchResult {
            items: Vec::new(),
            total: 0,
            summary: TransactionSearchSummary::default(),
        });
    }
    let page = page.max(1);
    let page_size = page_size.clamp(1, MAX_PAGE_SIZE);
    ensure_transaction(conn, || {
        let dicts = load_search_dicts(conn)?;

        let mut filters: Vec<Stage1Filter> = Vec::new();
        if let Some(min) = amount_min_cents {
            filters.push(Stage1Filter {
                column: "t.amount_native_cents",
                op: ">=",
                value: min.into(),
            });
        }
        if let Some(max) = amount_max_cents {
            filters.push(Stage1Filter {
                column: "t.amount_native_cents",
                op: "<=",
                value: max.into(),
            });
        }
        if let Some(from) = date_from {
            filters.push(Stage1Filter {
                column: "t.date",
                op: ">=",
                value: from.to_string().into(),
            });
        }
        if let Some(to) = date_to {
            filters.push(Stage1Filter {
                column: "t.date",
                op: "<=",
                value: to.to_string().into(),
            });
        }

        let offset = page.saturating_sub(1).saturating_mul(page_size);
        let mut total: i64 = 0;
        let mut page_ids: Vec<String> = Vec::with_capacity(page_size);
        let summary = if terms.is_empty() {
            let mut summary = TransactionSearchSummary::default();
            let mut where_clauses: Vec<String> = vec!["t.is_deleted = 0".to_string()];
            where_clauses.extend(filters.iter().map(|f| format!("{} {} ?", f.column, f.op)));
            let where_refs: Vec<&str> = where_clauses.iter().map(String::as_str).collect();
            let filter_params: Vec<Value> = filters.iter().map(|f| f.value.clone()).collect();
            let mut stmt = conn.prepare(&stage1_sql(&where_refs))?;
            let rows = stmt.query_map(rusqlite::params_from_iter(filter_params.iter()), |row| {
                let id = row.get_ref(0)?.as_str()?;
                let account_id = row.get_ref(2)?.as_str().ok();
                let category_id = row.get_ref(4)?.as_str().ok();
                let kind: TransactionKind = row.get(5)?;
                let amount_native_cents: i64 = row.get(6)?;

                if let Some(account_id) = account_id {
                    let Some((_, account_deleted)) = dicts.accounts.get(account_id) else {
                        return Ok(());
                    };
                    if *account_deleted {
                        return Ok(());
                    }
                }
                if let Some(cid) = category_id
                    && dicts.categories.get(cid).is_some_and(|cat| cat.deleted)
                {
                    return Ok(());
                }
                total += 1;
                accumulate_summary(&mut summary, kind, amount_native_cents);
                if total as usize > offset && page_ids.len() < page_size {
                    page_ids.push(id.to_string());
                }
                Ok(())
            })?;
            for row in rows {
                row?;
            }
            summary
        } else {
            let term_lowers: Vec<TermLowered> = terms
                .iter()
                .map(|t| TermLowered {
                    lower: t.to_lowercase(),
                })
                .collect();
            let hits = resolve_term_hit_pushes(conn, &term_lowers, &dicts)?;
            let mut stage1 = build_stage1_where(&term_lowers, &dicts, &hits, &filters);
            let (matched_total, summary) = query_keyword_total_and_summary(
                conn,
                &stage1.cte_sql,
                &stage1.where_sql,
                &stage1.params,
            )?;
            total = matched_total;
            if offset < matched_total as usize && matched_total > 0 {
                let limit_idx = stage1.params.len() + 1;
                let offset_idx = stage1.params.len() + 2;
                let page_sql = format!(
                    "{}SELECT t.id FROM transactions t INDEXED BY idx_transactions_note_search \
                     WHERE {} \
                     ORDER BY t.date DESC, t.created_at DESC, t.id DESC \
                     LIMIT ?{limit_idx} OFFSET ?{offset_idx}",
                    stage1.cte_sql, stage1.where_sql
                );
                stage1.params.push(Value::Integer(page_size as i64));
                stage1
                    .params
                    .push(Value::Integer(i64::try_from(offset).unwrap_or(i64::MAX)));
                let mut stmt = conn.prepare(&page_sql)?;
                let rows = stmt
                    .query_map(rusqlite::params_from_iter(stage1.params.iter()), |row| {
                        row.get::<_, String>(0)
                    })?;
                for row in rows {
                    page_ids.push(row?);
                }
            }
            summary
        };

        let mut items = fetch_display_rows(conn, &page_ids)?;
        crate::read::source::attach_sources(conn, &mut items)?;
        crate::read::source::attach_convert_fields(conn, &mut items)?;
        crate::read::funding::attach_fundings(conn, &mut items)?;
        crate::read::purchase::attach_purchases(conn, &mut items)?;

        Ok(TransactionSearchResult {
            items,
            total,
            summary,
        })
    })
}
