use std::collections::HashMap;
use std::sync::OnceLock;

use rusqlite::Connection;

use ledger_infra::error::{AppError, Result};

use crate::model::TransactionSource;

type PlanSourceResolver = fn(&Connection, &[String]) -> Result<HashMap<String, TransactionSource>>;

static PLAN_SOURCE_RESOLVER: OnceLock<PlanSourceResolver> = OnceLock::new();

/// ```compile_fail
/// use ledger_scheduled::source_display_by_transaction_ids;
/// ```
pub fn register_plan_source_resolver(resolver: PlanSourceResolver) {
    let _ = PLAN_SOURCE_RESOLVER.set(resolver);
}

fn plan_source_resolver_missing_error() -> AppError {
    AppError::coded(
        "transaction.plan-source-resolver-unregistered",
        "计划来源解析器未注册：来源列的计划反查段被跳过（壳层启动接线缺失）",
    )
}

pub(crate) fn resolve_plan_sources(
    conn: &Connection,
    transaction_ids: &[String],
) -> Result<HashMap<String, TransactionSource>> {
    let resolver = PLAN_SOURCE_RESOLVER
        .get()
        .ok_or_else(plan_source_resolver_missing_error)?;
    resolver(conn, transaction_ids)
}

pub type PolicySourceResolver =
    fn(&Connection, &[String]) -> Result<HashMap<String, TransactionSource>>;

pub type ItemSourceResolver =
    fn(&Connection, &[String]) -> Result<HashMap<String, TransactionSource>>;

pub struct LinkedPurchaseSync {
    pub transaction_id: String,
    pub kind: crate::amount::TransactionKind,
    pub date: String,
    pub amount_cents: i64,
    pub currency_code: String,
    pub amount_native_cents: i64,
    pub old_note: Option<String>,
    pub new_note: Option<String>,
}

pub type ItemSyncHook = fn(&Connection, &LinkedPurchaseSync) -> Result<()>;

static POLICY_SOURCE_RESOLVER: OnceLock<PolicySourceResolver> = OnceLock::new();
static ITEM_SOURCE_RESOLVER: OnceLock<ItemSourceResolver> = OnceLock::new();
static ITEM_SYNC_HOOK: OnceLock<ItemSyncHook> = OnceLock::new();

pub fn register_policy_source_resolver(resolver: PolicySourceResolver) {
    let _ = POLICY_SOURCE_RESOLVER.set(resolver);
}

pub fn register_item_source_resolver(resolver: ItemSourceResolver) {
    let _ = ITEM_SOURCE_RESOLVER.set(resolver);
}

pub fn register_item_sync_hook(hook: ItemSyncHook) {
    let _ = ITEM_SYNC_HOOK.set(hook);
}

pub(crate) fn sync_linked_item_on_tx_update(
    conn: &Connection,
    sync: &LinkedPurchaseSync,
) -> Result<()> {
    let Some(hook) = ITEM_SYNC_HOOK.get() else {
        return Ok(());
    };
    hook(conn, sync)
}

pub(crate) fn resolve_policy_sources(
    conn: &Connection,
    policy_ids: &[String],
) -> Result<HashMap<String, TransactionSource>> {
    let resolver = POLICY_SOURCE_RESOLVER.get().ok_or_else(|| {
        AppError::coded(
            "transaction.policy-source-resolver-unregistered",
            "保单来源反查器未注册：来源列的保单直挂段被跳过（壳层启动接线缺失）",
        )
    })?;
    resolver(conn, policy_ids)
}

pub(crate) fn resolve_item_sources(
    conn: &Connection,
    transaction_ids: &[String],
) -> Result<HashMap<String, TransactionSource>> {
    let resolver = ITEM_SOURCE_RESOLVER.get().ok_or_else(|| {
        AppError::coded(
            "transaction.item-source-resolver-unregistered",
            "物品来源反查器未注册：来源列的物品反查段被跳过（壳层启动接线缺失）",
        )
    })?;
    resolver(conn, transaction_ids)
}

pub type LoanSourceResolver =
    fn(&Connection, &[String]) -> Result<HashMap<String, TransactionSource>>;

static LOAN_SOURCE_RESOLVER: OnceLock<LoanSourceResolver> = OnceLock::new();

pub fn register_loan_source_resolver(resolver: LoanSourceResolver) {
    let _ = LOAN_SOURCE_RESOLVER.set(resolver);
}

fn loan_source_resolver_missing_error() -> AppError {
    AppError::coded(
        "transaction.loan-source-resolver-unregistered",
        "贷款来源反查器未注册：来源列的贷款反查段被跳过（壳层启动接线缺失）",
    )
}

pub(crate) fn resolve_loan_sources(
    conn: &Connection,
    transaction_ids: &[String],
) -> Result<HashMap<String, TransactionSource>> {
    let resolver = LOAN_SOURCE_RESOLVER
        .get()
        .ok_or_else(loan_source_resolver_missing_error)?;
    resolver(conn, transaction_ids)
}

#[cfg(test)]
mod tests;
