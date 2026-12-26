use ledger_app_core::ledger_categories as category_domain;
use ledger_app_core::ledger_currencies as currency_domain;
use ledger_app_core::ledger_infra::signals::WriteOp;
use ledger_app_core::ledger_merchants as merchant_domain;
use ledger_app_core::write_entry::Outcome;
use nsh_core::JsonValue;
use nsh_core::prelude::*;

use crate::support::{from_json, gated_read, gated_write_string, gated_write_unit, to_js_error};

#[module]
pub struct LedgerCategories;

#[module]
impl LedgerCategories {
    pub async fn list_categories(include_deleted: Option<bool>) -> Result<JsonValue, JsError> {
        let flag = include_deleted.unwrap_or(false);
        gated_read("list_categories", move |conn| {
            category_domain::list_categories(conn, flag)
        })
        .await
    }

    pub async fn create_category(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string("create_category", WriteOp::CreateCategory, move |conn| {
            category_domain::create_category(conn, input).map(Outcome::Silent)
        })
        .await
    }

    pub async fn update_category(id: String, input: JsonValue) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit("update_category", WriteOp::UpdateCategory, move |conn| {
            category_domain::update_category(conn, &id, input).map(Outcome::Silent)
        })
        .await
    }

    pub async fn reorder_categories(items: JsonValue) -> Result<(), JsError> {
        let items = from_json(items).map_err(to_js_error)?;
        gated_write_unit(
            "reorder_categories",
            WriteOp::ReorderCategories,
            move |conn| category_domain::reorder_categories(conn, items).map(Outcome::Silent),
        )
        .await
    }

    pub async fn delete_category(id: String) -> Result<(), JsError> {
        gated_write_unit("delete_category", WriteOp::DeleteCategory, move |conn| {
            category_domain::delete_category(conn, &id).map(Outcome::Silent)
        })
        .await
    }
}

#[module]
pub struct LedgerMerchants;

#[module]
impl LedgerMerchants {
    pub async fn list_merchants(include_deleted: Option<bool>) -> Result<JsonValue, JsError> {
        let flag = include_deleted.unwrap_or(false);
        gated_read("list_merchants", move |conn| {
            merchant_domain::list_merchants(conn, flag)
        })
        .await
    }

    pub async fn list_merchant_transaction_counts() -> Result<JsonValue, JsError> {
        gated_read(
            "list_merchant_transaction_counts",
            merchant_domain::transaction_counts,
        )
        .await
    }

    pub async fn create_merchant(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string("create_merchant", WriteOp::CreateMerchant, move |conn| {
            merchant_domain::create_merchant(conn, input).map(Outcome::Silent)
        })
        .await
    }

    pub async fn update_merchant(id: String, input: JsonValue) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit("update_merchant", WriteOp::UpdateMerchant, move |conn| {
            merchant_domain::update_merchant(conn, &id, input).map(Outcome::Silent)
        })
        .await
    }

    pub async fn delete_merchant(id: String) -> Result<(), JsError> {
        gated_write_unit("delete_merchant", WriteOp::DeleteMerchant, move |conn| {
            merchant_domain::delete_merchant(conn, &id).map(Outcome::Silent)
        })
        .await
    }
}

#[module]
pub struct LedgerCurrencies;

#[module]
impl LedgerCurrencies {
    pub async fn list_currencies() -> Result<JsonValue, JsError> {
        gated_read("list_currencies", currency_domain::list_currencies).await
    }
}
