use chrono::Local;
use ledger_app_core::ledger_infra::signals::WriteOp;
use ledger_app_core::ledger_item::domain as item_domain;
use ledger_app_core::ledger_pension as pension_domain;
use ledger_app_core::ledger_physical_asset as physical_asset_domain;
use ledger_app_core::ledger_policy as policy_domain;
use ledger_app_core::write_entry::Outcome;
use nsh_core::JsonValue;
use nsh_core::prelude::*;

use crate::support::{
    from_json, gated_read, gated_write, gated_write_string, gated_write_unit, to_js_error,
};

#[module]
pub struct LedgerInsurer;

#[module]
impl LedgerInsurer {
    pub async fn list_insurers(include_deleted: Option<bool>) -> Result<JsonValue, JsError> {
        let flag = include_deleted.unwrap_or(false);
        gated_read("list_insurers", move |conn| {
            policy_domain::list_insurers(conn, flag)
        })
        .await
    }

    pub async fn create_insurer(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string("create_insurer", WriteOp::CreateInsurer, move |conn| {
            policy_domain::create_insurer(conn, input).map(Outcome::Silent)
        })
        .await
    }

    pub async fn update_insurer(id: String, input: JsonValue) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit("update_insurer", WriteOp::UpdateInsurer, move |conn| {
            policy_domain::update_insurer(conn, &id, input).map(Outcome::Silent)
        })
        .await
    }

    pub async fn delete_insurer(id: String) -> Result<(), JsError> {
        gated_write_unit("delete_insurer", WriteOp::DeleteInsurer, move |conn| {
            policy_domain::delete_insurer(conn, &id).map(Outcome::Silent)
        })
        .await
    }
}

#[module]
pub struct LedgerPolicy;

#[module]
impl LedgerPolicy {
    pub async fn list_policies() -> Result<JsonValue, JsError> {
        gated_read("list_policies", policy_domain::list_policies).await
    }

    pub async fn list_policy_stats() -> Result<JsonValue, JsError> {
        gated_read("list_policy_stats", |conn| {
            policy_domain::policy_stats(conn, Local::now().date_naive())
        })
        .await
    }

    pub async fn create_policy(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string("create_policy", WriteOp::CreatePolicy, move |conn| {
            policy_domain::create_policy(conn, input, &mut || {}).map(Outcome::Silent)
        })
        .await
    }

    pub async fn update_policy(id: String, input: JsonValue) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit("update_policy", WriteOp::UpdatePolicy, move |conn| {
            policy_domain::update_policy(conn, &id, input, &mut || {}).map(Outcome::Silent)
        })
        .await
    }

    pub async fn delete_policy(id: String) -> Result<(), JsError> {
        gated_write_unit("delete_policy", WriteOp::DeletePolicy, move |conn| {
            policy_domain::delete_policy(conn, &id, &mut || {}).map(Outcome::Silent)
        })
        .await
    }
}

#[module]
pub struct LedgerItem;

#[module]
impl LedgerItem {
    pub async fn list_items() -> Result<JsonValue, JsError> {
        gated_read("list_items", item_domain::list_items).await
    }

    pub async fn calculate_item_cost(
        id: String,
        reference_date: Option<String>,
    ) -> Result<JsonValue, JsError> {
        gated_read("calculate_item_cost", move |conn| {
            item_domain::calculate_item_cost(conn, &id, reference_date.as_deref())
        })
        .await
    }

    pub async fn create_item(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string("create_item", WriteOp::CreateItem, move |conn| {
            item_domain::create_item(conn, input, &mut || {}).map(Outcome::Silent)
        })
        .await
    }

    pub async fn update_item(id: String, input: JsonValue) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit("update_item", WriteOp::UpdateItem, move |conn| {
            item_domain::update_item(conn, &id, input, &mut || {}).map(Outcome::Silent)
        })
        .await
    }

    pub async fn dispose_item(id: String, input: JsonValue) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit("dispose_item", WriteOp::DisposeItem, move |conn| {
            item_domain::dispose_item(conn, &id, input, &mut || {}).map(Outcome::Silent)
        })
        .await
    }

    pub async fn delete_item(id: String) -> Result<(), JsError> {
        gated_write_unit("delete_item", WriteOp::DeleteItem, move |conn| {
            item_domain::delete_item(conn, &id, &mut || {}).map(Outcome::Silent)
        })
        .await
    }
}

#[module]
pub struct LedgerPhysicalAsset;

#[module]
impl LedgerPhysicalAsset {
    pub async fn list_physical_assets(status: Option<String>) -> Result<JsonValue, JsError> {
        gated_read("list_physical_assets", move |conn| {
            physical_asset_domain::list_physical_assets(conn, status.as_deref())
        })
        .await
    }

    pub async fn get_physical_asset(id: String) -> Result<JsonValue, JsError> {
        gated_read("get_physical_asset", move |conn| {
            physical_asset_domain::get_physical_asset(conn, &id)
        })
        .await
    }

    pub async fn create_physical_asset(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string(
            "create_physical_asset",
            WriteOp::CreatePhysicalAsset,
            move |conn| {
                physical_asset_domain::create_physical_asset(conn, input, &mut || {})
                    .map(Outcome::Silent)
            },
        )
        .await
    }

    pub async fn update_physical_asset(id: String, input: JsonValue) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit(
            "update_physical_asset",
            WriteOp::UpdatePhysicalAsset,
            move |conn| {
                physical_asset_domain::update_physical_asset(conn, &id, input, &mut || {})
                    .map(Outcome::Silent)
            },
        )
        .await
    }

    pub async fn dispose_physical_asset(id: String, input: JsonValue) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit(
            "dispose_physical_asset",
            WriteOp::DisposePhysicalAsset,
            move |conn| {
                physical_asset_domain::dispose_physical_asset(conn, &id, input, &mut || {})
                    .map(Outcome::Silent)
            },
        )
        .await
    }

    pub async fn delete_physical_asset(id: String) -> Result<(), JsError> {
        gated_write_unit(
            "delete_physical_asset",
            WriteOp::DeletePhysicalAsset,
            move |conn| {
                physical_asset_domain::delete_physical_asset(conn, &id, &mut || {})
                    .map(Outcome::Silent)
            },
        )
        .await
    }

    pub async fn update_physical_asset_valuation(
        id: String,
        input: JsonValue,
    ) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit(
            "update_physical_asset_valuation",
            WriteOp::UpdatePhysicalAssetValuation,
            move |conn| {
                physical_asset_domain::update_physical_asset_valuation(conn, &id, input, &mut || {})
                    .map(Outcome::Silent)
            },
        )
        .await
    }
}

#[module]
pub struct LedgerPension;

#[module]
impl LedgerPension {
    pub async fn get_pension_profile() -> Result<JsonValue, JsError> {
        gated_read(
            "get_pension_profile",
            pension_domain::get_pension_profile_snapshot,
        )
        .await
    }

    pub async fn estimate_pension(input: JsonValue) -> Result<JsonValue, JsError> {
        let input: pension_domain::PensionProfileInput = from_json(input).map_err(to_js_error)?;
        let today = Local::now().date_naive();
        gated_read("estimate_pension", move |conn| {
            pension_domain::estimate_pension(conn, &input, today)
        })
        .await
    }

    pub async fn save_pension_profile(input: JsonValue) -> Result<JsonValue, JsError> {
        let input: pension_domain::PensionProfileInput = from_json(input).map_err(to_js_error)?;
        gated_write(
            "save_pension_profile",
            WriteOp::SavePensionProfile,
            move |conn| pension_domain::save_pension_profile(conn, &input).map(Outcome::Silent),
        )
        .await
    }
}
