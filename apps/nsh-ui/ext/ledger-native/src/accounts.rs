use ledger_app_core::ledger_accounts as account_domain;
use ledger_app_core::ledger_infra::signals::{WriteEvidence, WriteOp};
use ledger_app_core::write_entry::Outcome;
use nsh_core::JsonValue;
use nsh_core::prelude::*;

use crate::support::{
    from_json, gated_read, gated_read_on_write, gated_write_string, gated_write_unit, to_js_error,
};

#[module]
pub struct LedgerAccounts;

#[module]
impl LedgerAccounts {
    pub async fn list_accounts() -> Result<JsonValue, JsError> {
        gated_read("list_accounts", account_domain::list_accounts).await
    }

    pub async fn create_account(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string("create_account", WriteOp::CreateAccount, move |conn| {
            account_domain::create_account(conn, input).map(Outcome::Silent)
        })
        .await
    }

    pub async fn delete_account(id: String) -> Result<(), JsError> {
        gated_write_unit("delete_account", WriteOp::DeleteAccount, move |conn| {
            account_domain::delete_account(conn, &id).map(Outcome::Silent)
        })
        .await
    }

    pub async fn update_account(id: String, input: JsonValue) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit("update_account", WriteOp::UpdateAccount, move |conn| {
            account_domain::update_account(conn, &id, input).map(Outcome::Silent)
        })
        .await
    }

    pub async fn archive_account(id: String) -> Result<(), JsError> {
        gated_write_unit("archive_account", WriteOp::ArchiveAccount, move |conn| {
            account_domain::set_account_archived(conn, &id, true).map(Outcome::Silent)
        })
        .await
    }

    pub async fn unarchive_account(id: String) -> Result<(), JsError> {
        gated_write_unit(
            "unarchive_account",
            WriteOp::UnarchiveAccount,
            move |conn| account_domain::set_account_archived(conn, &id, false).map(Outcome::Silent),
        )
        .await
    }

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

    pub async fn list_account_balances() -> Result<JsonValue, JsError> {
        gated_read("list_account_balances", |conn| {
            account_domain::list_account_balances_with_visibility(conn, false)
        })
        .await
    }

    pub async fn audit_balance_cache() -> Result<JsonValue, JsError> {
        gated_read_on_write("audit_balance_cache", account_domain::audit_balance_cache).await
    }
}
