use std::collections::BTreeSet;
use std::sync::OnceLock;

use rusqlite::Connection;

use ledger_infra::error::{AppError, Result};

pub type BalanceRefreshHook = fn(&Connection, &[&str]) -> Result<()>;

#[derive(Debug, PartialEq, Eq)]
pub struct RowAccounts<'a> {
    pub account_id: Option<&'a str>,
    pub to_account_id: Option<&'a str>,
    pub funding_account_id: Option<&'a str>,
    pub funding_items: &'a [&'a str],
}

impl<'a> RowAccounts<'a> {
    fn for_each(&self, mut f: impl FnMut(&'a str)) {
        for reference in [self.account_id, self.to_account_id, self.funding_account_id]
            .into_iter()
            .flatten()
            .chain(self.funding_items.iter().copied())
        {
            f(reference);
        }
    }
}

#[derive(Debug, Default)]
pub(crate) struct DeferredBalanceBatch {
    account_ids: BTreeSet<String>,
}

impl DeferredBalanceBatch {
    pub(crate) fn record(&mut self, accounts: RowAccounts<'_>) {
        accounts.for_each(|id| {
            self.account_ids.insert(id.to_string());
        });
    }

    pub(crate) fn extend_from(&mut self, other: DeferredBalanceBatch) {
        self.account_ids.extend(other.account_ids);
    }

    pub(crate) fn flush(self, conn: &Connection) -> Result<()> {
        if self.account_ids.is_empty() {
            return Ok(());
        }
        let refs: Vec<&str> = self.account_ids.iter().map(String::as_str).collect();
        refresh_account_balances(conn, &refs)
    }
}

static BALANCE_REFRESH_HOOK: OnceLock<BalanceRefreshHook> = OnceLock::new();

pub fn register_balance_refresh_hook(hook: BalanceRefreshHook) {
    let _ = BALANCE_REFRESH_HOOK.set(hook);
}

fn balance_refresh_hook_missing_error() -> AppError {
    AppError::coded(
        "transaction.balance-refresh-hook-unregistered",
        "余额刷新钩子未注册：交易写入的余额缓存重算被跳过将产生缓存漂移（壳层启动接线缺失）",
    )
}

fn collect_affected_accounts<'a>(
    old: Option<RowAccounts<'a>>,
    new: Option<RowAccounts<'a>>,
) -> Vec<&'a str> {
    let mut affected: Vec<&'a str> = Vec::new();
    for row in [old, new].into_iter().flatten() {
        row.for_each(|reference| {
            if !affected.contains(&reference) {
                affected.push(reference);
            }
        });
    }
    affected
}

pub(crate) fn dispatch_account_refresh(
    hook: Option<BalanceRefreshHook>,
    conn: &Connection,
    account_ids: &[&str],
) -> Result<()> {
    match hook {
        Some(hook) => hook(conn, account_ids),
        None => Err(balance_refresh_hook_missing_error()),
    }
}

pub(crate) fn dispatch_balance_refresh(
    hook: Option<BalanceRefreshHook>,
    conn: &Connection,
    old: Option<RowAccounts<'_>>,
    new: Option<RowAccounts<'_>>,
) -> Result<()> {
    let affected = collect_affected_accounts(old, new);
    dispatch_account_refresh(hook, conn, &affected)
}

pub fn refresh_account_balances(conn: &Connection, account_ids: &[&str]) -> Result<()> {
    dispatch_account_refresh(BALANCE_REFRESH_HOOK.get().copied(), conn, account_ids)
}

pub fn refresh_affected_balances(
    conn: &Connection,
    old: Option<RowAccounts<'_>>,
    new: Option<RowAccounts<'_>>,
) -> Result<()> {
    dispatch_balance_refresh(BALANCE_REFRESH_HOOK.get().copied(), conn, old, new)
}

#[cfg(test)]
mod tests;
