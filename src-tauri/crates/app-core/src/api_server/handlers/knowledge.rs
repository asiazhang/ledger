use std::sync::OnceLock;

use axum::http::{StatusCode, header};
use axum::response::IntoResponse;

use crate::api_server::modules::{CapabilityModule, MODULES};

const CORE_KNOWLEDGE: &str = include_str!("../../../../../prompts/knowledge/core.md");
const ORDERS_KNOWLEDGE: &str = include_str!("../../../../../prompts/knowledge/orders.md");
const LENDING_KNOWLEDGE: &str = include_str!("../../../../../prompts/knowledge/lending.md");
const CREDIT_KNOWLEDGE: &str = include_str!("../../../../../prompts/knowledge/credit.md");
const INVESTMENT_KNOWLEDGE: &str = include_str!("../../../../../prompts/knowledge/investment.md");
const INVESTMENT_CONVERT_KNOWLEDGE: &str =
    include_str!("../../../../../prompts/knowledge/investment-convert.md");
const INVESTMENT_SPLIT_KNOWLEDGE: &str =
    include_str!("../../../../../prompts/knowledge/investment-split.md");
const INVESTMENT_DIVIDEND_KNOWLEDGE: &str =
    include_str!("../../../../../prompts/knowledge/investment-dividend.md");
const INSURANCE_KNOWLEDGE: &str = include_str!("../../../../../prompts/knowledge/insurance.md");
const ITEM_KNOWLEDGE: &str = include_str!("../../../../../prompts/knowledge/item.md");
const SAVINGS_GOAL_KNOWLEDGE: &str =
    include_str!("../../../../../prompts/knowledge/savings-goal.md");
const BUDGET_KNOWLEDGE: &str = include_str!("../../../../../prompts/knowledge/budget.md");
const PHYSICAL_ASSET_KNOWLEDGE: &str =
    include_str!("../../../../../prompts/knowledge/physical-asset.md");
const PENSION_KNOWLEDGE: &str = include_str!("../../../../../prompts/knowledge/pension.md");

const MODULE_INDEX_HEADING: &str = "## 模块索引（按需获取）";

#[cfg(any(test, feature = "test-utils"))]
pub const SUBMODULE_HEADERS: [&str; 11] = [
    "## 组合支付",
    "## 来源订单号",
    "## 购买项",
    "# 个人间借贷",
    "# 信用卡档案",
    "## 投资交易",
    "## 基金申赎",
    "## 基金转换",
    "## 份额调整",
    "## 现金分红",
    "## 红利再投",
];

#[cfg(any(test, feature = "test-utils"))]
pub const SUBMODULE_EXCLUSIVE_WORDING: [&str; 22] = [
    "source_order_no",
    "purchases",
    "unit_price_cents",
    "derived: true",
    "借出·",
    "借入·",
    "坏账核销",
    "credit_limit_cents",
    "statement_day",
    "due_day",
    "tradingTarget",
    "convertAmount",
    "逐腿直读",
    "尾差末腿",
    "带符号份额增量",
    "红利再投",
    "到账账户",
    "一律不带商户",
    "entity_id",
    "display_name",
    "funding_account_id",
    "to_instrument_id",
];

fn plain_text_response(body: &'static str) -> impl IntoResponse {
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
        body,
    )
}

pub(crate) fn render_module_index(modules: &[CapabilityModule]) -> String {
    let mut out = String::from(MODULE_INDEX_HEADING);
    out.push_str("\n\n| 模块 | 触发条件 | 知识 | 契约 |\n| --- | --- | --- | --- |\n");
    for module in modules {
        if module.slug == "core" {
            continue;
        }
        out.push_str(&format!(
            "| {} | {} | `GET {}` | `GET {}` |\n",
            module.title, module.trigger, module.knowledge_path, module.contract_path
        ));
    }
    out
}

pub(crate) fn assemble_base_knowledge(base: &str, modules: &[CapabilityModule]) -> String {
    let trimmed = base.trim_end();
    let index = render_module_index(modules);
    format!("{trimmed}\n\n{index}")
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge",
    tag = "knowledge",
    summary = "记账基座知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_base_handler() -> impl IntoResponse {
    static BASE_WITH_INDEX: OnceLock<String> = OnceLock::new();
    let body = BASE_WITH_INDEX.get_or_init(|| assemble_base_knowledge(CORE_KNOWLEDGE, MODULES));
    plain_text_response(body.as_str())
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/orders",
    tag = "knowledge",
    summary = "订单与组合支付知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_orders_handler() -> impl IntoResponse {
    plain_text_response(ORDERS_KNOWLEDGE)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/lending",
    tag = "knowledge",
    summary = "个人间借贷知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_lending_handler() -> impl IntoResponse {
    plain_text_response(LENDING_KNOWLEDGE)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/credit",
    tag = "knowledge",
    summary = "信用卡档案知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_credit_handler() -> impl IntoResponse {
    plain_text_response(CREDIT_KNOWLEDGE)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/investment",
    tag = "knowledge",
    summary = "投资与基金申赎知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_investment_handler() -> impl IntoResponse {
    plain_text_response(INVESTMENT_KNOWLEDGE)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/investment/convert",
    tag = "knowledge",
    summary = "基金转换知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_investment_convert_handler() -> impl IntoResponse {
    plain_text_response(INVESTMENT_CONVERT_KNOWLEDGE)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/investment/split",
    tag = "knowledge",
    summary = "份额调整知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_investment_split_handler() -> impl IntoResponse {
    plain_text_response(INVESTMENT_SPLIT_KNOWLEDGE)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/investment/dividend",
    tag = "knowledge",
    summary = "分红与红利再投知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_investment_dividend_handler() -> impl IntoResponse {
    plain_text_response(INVESTMENT_DIVIDEND_KNOWLEDGE)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/insurance",
    tag = "knowledge",
    summary = "保险档案知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_insurance_handler() -> impl IntoResponse {
    plain_text_response(INSURANCE_KNOWLEDGE)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/item",
    tag = "knowledge",
    summary = "物品与日均成本知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_item_handler() -> impl IntoResponse {
    plain_text_response(ITEM_KNOWLEDGE)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/savings-goal",
    tag = "knowledge",
    summary = "储蓄目标知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_savings_goal_handler() -> impl IntoResponse {
    plain_text_response(SAVINGS_GOAL_KNOWLEDGE)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/budget",
    tag = "knowledge",
    summary = "预算知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_budget_handler() -> impl IntoResponse {
    plain_text_response(BUDGET_KNOWLEDGE)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/physical-asset",
    tag = "knowledge",
    summary = "实物资产知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_physical_asset_handler() -> impl IntoResponse {
    plain_text_response(PHYSICAL_ASSET_KNOWLEDGE)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/pension",
    tag = "knowledge",
    summary = "养老规划知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_pension_handler() -> impl IntoResponse {
    plain_text_response(PENSION_KNOWLEDGE)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn validate_core_and_index(
        core_body: &str,
        rendered_index: &str,
        modules: &[CapabilityModule],
    ) -> Result<(), Vec<String>> {
        let mut errors = Vec::new();
        for header in SUBMODULE_HEADERS {
            if core_body.contains(header) {
                errors.push(format!("core 正文混入子模块标题: {header}"));
            }
        }
        for wording in SUBMODULE_EXCLUSIVE_WORDING {
            if core_body.contains(wording) {
                errors.push(format!("core 正文混入子模块独有措辞: {wording}"));
            }
        }
        for module in modules {
            if module.slug == "core" {
                continue;
            }
            if module.trigger.trim().is_empty() {
                errors.push(format!("模块 {} 缺少触发条件", module.slug));
                continue;
            }
            if !rendered_index.contains(module.knowledge_path) {
                errors.push(format!("索引缺少模块知识路径: {}", module.knowledge_path));
            }
            if !rendered_index.contains(module.contract_path) {
                errors.push(format!("索引缺少模块契约路径: {}", module.contract_path));
            }
            if !rendered_index.contains(module.trigger) {
                errors.push(format!("索引缺少模块 {} 的触发条件", module.slug));
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }

    #[test]
    fn assembled_base_knowledge_passes_core_and_index_validation() {
        let index = render_module_index(MODULES);
        let assembled = assemble_base_knowledge(CORE_KNOWLEDGE, MODULES);
        assert!(assembled.contains(MODULE_INDEX_HEADING));
        assert!(
            validate_core_and_index(CORE_KNOWLEDGE, &index, MODULES).is_ok(),
            "base knowledge validation failed: {:?}",
            validate_core_and_index(CORE_KNOWLEDGE, &index, MODULES)
        );
    }

    #[test]
    fn validation_fails_when_module_trigger_is_removed_from_registry() {
        let mut modified = MODULES.to_vec();
        modified[1].trigger = "   ";
        let index = render_module_index(&modified);
        let err = validate_core_and_index(CORE_KNOWLEDGE, &index, &modified).unwrap_err();
        assert!(
            err.iter()
                .any(|e| e.contains("orders") && e.contains("缺少触发条件")),
            "expected missing trigger error, got: {err:?}"
        );
    }

    #[test]
    fn validation_fails_when_index_omits_module_trigger_text() {
        let index = render_module_index(&MODULES[..2]);
        let err = validate_core_and_index(CORE_KNOWLEDGE, &index, MODULES).unwrap_err();
        assert!(
            err.iter()
                .any(|e| e.contains("/api/v1/knowledge/investment")),
            "expected missing investment index entry error, got: {err:?}"
        );
    }

    #[test]
    fn validation_fails_when_submodule_header_leaks_into_core() {
        let leaked_core = format!("{CORE_KNOWLEDGE}\n## 基金转换\n- 混入正文\n");
        let index = render_module_index(MODULES);
        let err = validate_core_and_index(&leaked_core, &index, MODULES).unwrap_err();
        assert!(
            err.iter().any(|e| e.contains("## 基金转换")),
            "expected leaked header error, got: {err:?}"
        );
    }
}
