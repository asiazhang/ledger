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
#[doc = "保险公司参考数据维护模块。"]
pub struct LedgerInsurer;

#[module]
impl LedgerInsurer {
    #[doc = "查询保险公司列表，可选包含已删除项。"]
    pub async fn list_insurers(include_deleted: Option<bool>) -> Result<JsonValue, JsError> {
        let flag = include_deleted.unwrap_or(false);
        gated_read("list_insurers", move |conn| {
            policy_domain::list_insurers(conn, flag)
        })
        .await
    }

    #[doc = "创建保险公司并返回 ID。"]
    pub async fn create_insurer(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string("create_insurer", WriteOp::CreateInsurer, move |conn| {
            policy_domain::create_insurer(conn, input).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "更新指定保险公司信息。"]
    pub async fn update_insurer(id: String, input: JsonValue) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit("update_insurer", WriteOp::UpdateInsurer, move |conn| {
            policy_domain::update_insurer(conn, &id, input).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "删除指定保险公司。"]
    pub async fn delete_insurer(id: String) -> Result<(), JsError> {
        gated_write_unit("delete_insurer", WriteOp::DeleteInsurer, move |conn| {
            policy_domain::delete_insurer(conn, &id).map(Outcome::Silent)
        })
        .await
    }
}

#[module]
#[doc = "保单记录与统计模块。"]
pub struct LedgerPolicy;

#[module]
impl LedgerPolicy {
    #[doc = "查询全部保单列表。"]
    pub async fn list_policies() -> Result<JsonValue, JsError> {
        gated_read("list_policies", policy_domain::list_policies).await
    }

    #[doc = "查询保单统计汇总。"]
    pub async fn list_policy_stats() -> Result<JsonValue, JsError> {
        gated_read("list_policy_stats", |conn| {
            policy_domain::policy_stats(conn, Local::now().date_naive())
        })
        .await
    }

    #[doc = "创建保单并返回保单 ID。"]
    pub async fn create_policy(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string("create_policy", WriteOp::CreatePolicy, move |conn| {
            policy_domain::create_policy(conn, input, &mut || {}).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "更新指定保单信息。"]
    pub async fn update_policy(id: String, input: JsonValue) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit("update_policy", WriteOp::UpdatePolicy, move |conn| {
            policy_domain::update_policy(conn, &id, input, &mut || {}).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "删除指定保单。"]
    pub async fn delete_policy(id: String) -> Result<(), JsError> {
        gated_write_unit("delete_policy", WriteOp::DeletePolicy, move |conn| {
            policy_domain::delete_policy(conn, &id, &mut || {}).map(Outcome::Silent)
        })
        .await
    }
}

#[module]
#[doc = "耐用物品档案与折旧成本模块。"]
pub struct LedgerItem;

#[module]
impl LedgerItem {
    #[doc = "查询全部物品列表。"]
    pub async fn list_items() -> Result<JsonValue, JsError> {
        gated_read("list_items", item_domain::list_items).await
    }

    #[doc = "按参考日期测算物品持有成本。"]
    pub async fn calculate_item_cost(
        id: String,
        reference_date: Option<String>,
    ) -> Result<JsonValue, JsError> {
        gated_read("calculate_item_cost", move |conn| {
            item_domain::calculate_item_cost(conn, &id, reference_date.as_deref())
        })
        .await
    }

    #[doc = "创建物品记录并返回物品 ID。"]
    pub async fn create_item(input: JsonValue) -> Result<String, JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_string("create_item", WriteOp::CreateItem, move |conn| {
            item_domain::create_item(conn, input, &mut || {}).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "更新指定物品记录。"]
    pub async fn update_item(id: String, input: JsonValue) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit("update_item", WriteOp::UpdateItem, move |conn| {
            item_domain::update_item(conn, &id, input, &mut || {}).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "处置指定物品记录。"]
    pub async fn dispose_item(id: String, input: JsonValue) -> Result<(), JsError> {
        let input = from_json(input).map_err(to_js_error)?;
        gated_write_unit("dispose_item", WriteOp::DisposeItem, move |conn| {
            item_domain::dispose_item(conn, &id, input, &mut || {}).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "将已处置物品恢复为在用状态。"]
    pub async fn restore_item(id: String) -> Result<(), JsError> {
        gated_write_unit("restore_item", WriteOp::RestoreItem, move |conn| {
            item_domain::restore_item(conn, &id, &mut || {}).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "删除指定物品记录。"]
    pub async fn delete_item(id: String) -> Result<(), JsError> {
        gated_write_unit("delete_item", WriteOp::DeleteItem, move |conn| {
            item_domain::delete_item(conn, &id, &mut || {}).map(Outcome::Silent)
        })
        .await
    }
}

#[module]
#[doc = "实物资产档案与估值模块。"]
pub struct LedgerPhysicalAsset;

#[module]
impl LedgerPhysicalAsset {
    #[doc = "按可选状态筛选实物资产列表。"]
    pub async fn list_physical_assets(status: Option<String>) -> Result<JsonValue, JsError> {
        gated_read("list_physical_assets", move |conn| {
            physical_asset_domain::list_physical_assets(conn, status.as_deref())
        })
        .await
    }

    #[doc = "查询指定实物资产详情。"]
    pub async fn get_physical_asset(id: String) -> Result<JsonValue, JsError> {
        gated_read("get_physical_asset", move |conn| {
            physical_asset_domain::get_physical_asset(conn, &id)
        })
        .await
    }

    #[doc = "创建实物资产并返回资产 ID。"]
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

    #[doc = "更新指定实物资产信息。"]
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

    #[doc = "处置指定实物资产。"]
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

    #[doc = "删除指定实物资产。"]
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

    #[doc = "更新指定实物资产估值。"]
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
#[doc = "养老金档案与测算模块。"]
pub struct LedgerPension;

#[module]
impl LedgerPension {
    #[doc = "获取当前养老金档案快照。"]
    pub async fn get_pension_profile() -> Result<JsonValue, JsError> {
        gated_read(
            "get_pension_profile",
            pension_domain::get_pension_profile_snapshot,
        )
        .await
    }

    #[doc = "按输入档案测算养老金预估结果。"]
    pub async fn estimate_pension(input: JsonValue) -> Result<JsonValue, JsError> {
        let input: pension_domain::PensionProfileInput = from_json(input).map_err(to_js_error)?;
        let today = Local::now().date_naive();
        gated_read("estimate_pension", move |conn| {
            pension_domain::estimate_pension(conn, &input, today)
        })
        .await
    }

    #[doc = "保存养老金档案并返回更新后的快照。"]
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
