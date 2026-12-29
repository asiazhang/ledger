use ledger_app_core::ledger_accounts as account_domain;
use ledger_app_core::ledger_infra::signals::{WriteEvidence, WriteOp};
use ledger_app_core::write_entry::Outcome;
use nsh_core::JsonValue;
use nsh_core::prelude::*;

use crate::support::{
    from_json, gated_read, gated_read_on_write, gated_write_string, gated_write_unit, to_js_error,
};

#[module]
#[doc = "账户查询、维护与余额审计模块。"]
pub struct LedgerAccounts;

#[module]
impl LedgerAccounts {
    #[doc = "查询账户列表，可选包含隐藏（黑洞）账户。"]
    pub async fn list_accounts(include_hidden: Option<bool>) -> Result<JsonValue, JsError> {
        let flag = include_hidden.unwrap_or(false);
        gated_read("list_accounts", move |conn| {
            account_domain::balance::list_accounts_with_visibility(conn, flag)
        })
        .await
    }

    #[doc = "创建新账户并返回账户 ID。"]
    pub async fn create_account(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string("create_account", WriteOp::CreateAccount, move |conn| {
            account_domain::create_account(conn, input).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "删除指定账户。"]
    pub async fn delete_account(id: String) -> Result<(), JsError> {
        gated_write_unit("delete_account", WriteOp::DeleteAccount, move |conn| {
            account_domain::delete_account(conn, &id).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "更新指定账户信息。"]
    pub async fn update_account(id: String, input: JsonValue) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit("update_account", WriteOp::UpdateAccount, move |conn| {
            account_domain::update_account(conn, &id, input).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "归档指定账户。"]
    pub async fn archive_account(id: String) -> Result<(), JsError> {
        gated_write_unit("archive_account", WriteOp::ArchiveAccount, move |conn| {
            account_domain::set_account_archived(conn, &id, true).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "取消归档指定账户。"]
    pub async fn unarchive_account(id: String) -> Result<(), JsError> {
        gated_write_unit(
            "unarchive_account",
            WriteOp::UnarchiveAccount,
            move |conn| account_domain::set_account_archived(conn, &id, false).map(Outcome::Silent),
        )
        .await
    }

    #[doc = "调整账户余额并返回生成的调整交易 ID。"]
    pub async fn adjust_account_balance(id: String, input: JsonValue) -> Result<String, JsError> {
        let input: account_domain::AccountBalanceAdjustInput =
            from_json(input).map_err(to_js_error)?;
        gated_write_string(
            "adjust_account_balance",
            WriteOp::AdjustAccountBalance,
            move |conn| {
                account_domain::adjust_account_balance(conn, &id, &input).map(|(tx_id, created)| {
                    Outcome::Evidenced(tx_id, WriteEvidence::BlackHoleCreated(created))
                })
            },
        )
        .await
    }

    #[doc = "查询可见账户及其当前余额。"]
    pub async fn list_account_balances() -> Result<JsonValue, JsError> {
        gated_read("list_account_balances", |conn| {
            account_domain::list_account_balances_with_visibility(conn, false)
        })
        .await
    }

    #[doc = "审计账户余额缓存一致性。"]
    pub async fn audit_balance_cache() -> Result<JsonValue, JsError> {
        gated_read_on_write("audit_balance_cache", account_domain::audit_balance_cache).await
    }
}
