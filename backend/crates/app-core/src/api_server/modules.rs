use std::collections::{BTreeMap, BTreeSet};

use utoipa::openapi::schema::Schema;
use utoipa::openapi::{OpenApi, RefOr};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EndpointRef {
    pub method: &'static str,
    pub path: &'static str,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SchemaFieldExtension {
    pub schema: &'static str,
    pub fields: &'static [&'static str],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CapabilityModule {
    pub slug: &'static str,
    pub knowledge_path: &'static str,
    pub contract_path: &'static str,
    pub title: &'static str,
    pub trigger: &'static str,
    pub requires: &'static [&'static str],
    pub endpoints: &'static [EndpointRef],
    pub schemas: &'static [&'static str],
    pub schema_field_extensions: &'static [SchemaFieldExtension],
}

const CORE_ENDPOINTS: &[EndpointRef] = &[
    EndpointRef {
        method: "GET",
        path: "/api/v1/accounts",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/accounts",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/accounts/{id}",
    },
    EndpointRef {
        method: "PUT",
        path: "/api/v1/accounts/{id}",
    },
    EndpointRef {
        method: "DELETE",
        path: "/api/v1/accounts/{id}",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/accounts/{id}/balance-adjustments",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/accounts/balances",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/accounts/balances/audit",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/categories",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/categories",
    },
    EndpointRef {
        method: "PUT",
        path: "/api/v1/categories/{id}",
    },
    EndpointRef {
        method: "DELETE",
        path: "/api/v1/categories/{id}",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/currencies",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/currencies/base",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/merchants",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/merchants",
    },
    EndpointRef {
        method: "PUT",
        path: "/api/v1/merchants/{id}",
    },
    EndpointRef {
        method: "DELETE",
        path: "/api/v1/merchants/{id}",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/merchants/transaction-counts",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/transactions",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/transactions/search",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/transactions/batch",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/transactions/{id}",
    },
    EndpointRef {
        method: "PUT",
        path: "/api/v1/transactions/{id}",
    },
    EndpointRef {
        method: "DELETE",
        path: "/api/v1/transactions/{id}",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/knowledge",
    },
];

const CORE_SCHEMAS: &[&str] = &[
    "Account",
    "AccountBalance",
    "AccountBalanceAdjustInput",
    "AccountInput",
    "AccountType",
    "AccountUpdateInput",
    "BalanceCacheAudit",
    "BalanceCacheDrift",
    "BaseCurrencyState",
    "Category",
    "CategoryInput",
    "CategoryUpdateInput",
    "Currency",
    "DeleteTransactionResult",
    "Merchant",
    "MerchantInput",
    "MerchantTransactionCount",
    "MerchantUpdateInput",
    "Transaction",
    "TransactionInput",
    "UpdateTransactionInput",
    "TransactionBatchInput",
    "TransactionListResult",
    "TransactionSearchResult",
    "TransactionSearchSummary",
    "TransactionSource",
    "TransactionSourceKind",
    "TransactionSourceStatus",
    "CreateTransactionResult",
    "TransactionKind",
    "FxRateSource",
    "ErrorResponse",
];

const ORDERS_SCHEMAS: &[&str] = &[
    "TransactionFunding",
    "TransactionFundingInput",
    "TransactionPurchase",
    "TransactionPurchaseInput",
    "OrderAccountContribution",
    "TransactionOrderSummary",
];

const ORDERS_EXTENSIONS: &[SchemaFieldExtension] = &[
    SchemaFieldExtension {
        schema: "Transaction",
        fields: &["fundings", "purchases", "source_order_no"],
    },
    SchemaFieldExtension {
        schema: "TransactionInput",
        fields: &["funding", "purchases", "source_order_no"],
    },
    SchemaFieldExtension {
        schema: "UpdateTransactionInput",
        fields: &["funding", "purchases", "source_order_no"],
    },
];

const CREDIT_EXTENSIONS: &[SchemaFieldExtension] = &[
    SchemaFieldExtension {
        schema: "Account",
        fields: &["credit_limit_cents", "statement_day", "due_day"],
    },
    SchemaFieldExtension {
        schema: "AccountInput",
        fields: &["credit_limit_cents", "statement_day", "due_day"],
    },
    SchemaFieldExtension {
        schema: "AccountUpdateInput",
        fields: &["credit_limit_cents", "statement_day", "due_day"],
    },
];

const INVESTMENT_ENDPOINTS: &[EndpointRef] = &[
    EndpointRef {
        method: "GET",
        path: "/api/v1/instruments",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/instruments",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/instruments/{id}",
    },
    EndpointRef {
        method: "PUT",
        path: "/api/v1/instruments/{id}",
    },
    EndpointRef {
        method: "DELETE",
        path: "/api/v1/instruments/{id}",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/transactions/{id}/trade",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/funds/{code}",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/stocks/{code}",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/knowledge/investment",
    },
];

const INVESTMENT_SCHEMAS: &[&str] = &[
    "FundLookup",
    "Instrument",
    "InstrumentCreateInput",
    "InstrumentListResult",
    "InstrumentType",
    "InstrumentUpdateInput",
    "PriceChannel",
    "StockLookup",
    "SecurityOrigin",
    "TransactionTrade",
];

const INVESTMENT_EXTENSIONS: &[SchemaFieldExtension] = &[
    SchemaFieldExtension {
        schema: "Transaction",
        fields: &["funding_account_id"],
    },
    SchemaFieldExtension {
        schema: "TransactionInput",
        fields: &[
            "funding_account_id",
            "instrument_id",
            "quantity",
            "price_cents",
            "fee_cents",
            "origin",
        ],
    },
    SchemaFieldExtension {
        schema: "UpdateTransactionInput",
        fields: &[
            "funding_account_id",
            "instrument_id",
            "quantity",
            "price_cents",
            "fee_cents",
            "origin",
        ],
    },
];

const CONVERT_SCHEMAS: &[&str] = &["ConvertFields", "TransactionConvert"];

const CONVERT_EXTENSIONS: &[SchemaFieldExtension] = &[
    SchemaFieldExtension {
        schema: "Transaction",
        fields: &["convert"],
    },
    SchemaFieldExtension {
        schema: "TransactionInput",
        fields: &[
            "to_instrument_id",
            "to_quantity",
            "out_amount_cents",
            "in_amount_cents",
        ],
    },
    SchemaFieldExtension {
        schema: "UpdateTransactionInput",
        fields: &[
            "to_instrument_id",
            "to_quantity",
            "out_amount_cents",
            "in_amount_cents",
        ],
    },
];

const ORDERS_ENDPOINTS: &[EndpointRef] = &[
    EndpointRef {
        method: "GET",
        path: "/api/v1/transactions/orders/{source_order_no}",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/knowledge/orders",
    },
];

const LENDING_ENDPOINTS: &[EndpointRef] = &[EndpointRef {
    method: "GET",
    path: "/api/v1/knowledge/lending",
}];

const CREDIT_ENDPOINTS: &[EndpointRef] = &[EndpointRef {
    method: "GET",
    path: "/api/v1/knowledge/credit",
}];

const CONVERT_ENDPOINTS: &[EndpointRef] = &[
    EndpointRef {
        method: "GET",
        path: "/api/v1/transactions/{id}/convert",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/knowledge/investment/convert",
    },
];

const SPLIT_ENDPOINTS: &[EndpointRef] = &[
    EndpointRef {
        method: "GET",
        path: "/api/v1/transactions/{id}/split",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/knowledge/investment/split",
    },
];

const DIVIDEND_ENDPOINTS: &[EndpointRef] = &[EndpointRef {
    method: "GET",
    path: "/api/v1/knowledge/investment/dividend",
}];

const INSURANCE_ENDPOINTS: &[EndpointRef] = &[
    EndpointRef {
        method: "GET",
        path: "/api/v1/policies",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/policies/stats",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/policies",
    },
    EndpointRef {
        method: "PUT",
        path: "/api/v1/policies/{id}",
    },
    EndpointRef {
        method: "DELETE",
        path: "/api/v1/policies/{id}",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/insurers",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/insurers",
    },
    EndpointRef {
        method: "PUT",
        path: "/api/v1/insurers/{id}",
    },
    EndpointRef {
        method: "DELETE",
        path: "/api/v1/insurers/{id}",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/knowledge/insurance",
    },
];

const INSURANCE_SCHEMAS: &[&str] = &[
    "Insurer",
    "InsurerInput",
    "InsurerUpdateInput",
    "Policy",
    "PolicyInput",
    "PolicyStats",
];

const ITEM_ENDPOINTS: &[EndpointRef] = &[
    EndpointRef {
        method: "GET",
        path: "/api/v1/items",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/items/{id}/cost",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/items",
    },
    EndpointRef {
        method: "PUT",
        path: "/api/v1/items/{id}",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/items/{id}/dispose",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/items/{id}/restore",
    },
    EndpointRef {
        method: "DELETE",
        path: "/api/v1/items/{id}",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/knowledge/item",
    },
];

const ITEM_SCHEMAS: &[&str] = &[
    "Item",
    "ItemDailyCost",
    "ItemDisposalMethod",
    "ItemDisposeInput",
    "ItemInput",
    "ItemStatus",
    "ItemWithDailyCost",
];

const SAVINGS_GOAL_ENDPOINTS: &[EndpointRef] = &[
    EndpointRef {
        method: "GET",
        path: "/api/v1/savings-goals",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/savings-goals",
    },
    EndpointRef {
        method: "PUT",
        path: "/api/v1/savings-goals/{id}",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/savings-goals/{id}/archive",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/savings-goals/{id}/unarchive",
    },
    EndpointRef {
        method: "DELETE",
        path: "/api/v1/savings-goals/{id}",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/knowledge/savings-goal",
    },
];

const SAVINGS_GOAL_SCHEMAS: &[&str] = &[
    "SavingsGoal",
    "SavingsGoalInput",
    "SavingsGoalPaceSource",
    "SavingsGoalProgress",
    "SavingsGoalStatus",
    "SavingsGoalUpdateInput",
];

const BUDGET_ENDPOINTS: &[EndpointRef] = &[
    EndpointRef {
        method: "GET",
        path: "/api/v1/budgets",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/budgets",
    },
    EndpointRef {
        method: "PUT",
        path: "/api/v1/budgets/{id}",
    },
    EndpointRef {
        method: "DELETE",
        path: "/api/v1/budgets/{id}",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/budgets/progress",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/budgets/annual-summary",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/knowledge/budget",
    },
];

const BUDGET_SCHEMAS: &[&str] = &[
    "Budget",
    "BudgetAnnualSummary",
    "BudgetInput",
    "BudgetPeriod",
    "BudgetProgress",
    "BudgetUnallocatedPool",
    "BudgetUpdateInput",
];

const PHYSICAL_ASSET_ENDPOINTS: &[EndpointRef] = &[
    EndpointRef {
        method: "GET",
        path: "/api/v1/physical-assets",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/physical-assets/{id}",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/physical-assets",
    },
    EndpointRef {
        method: "PUT",
        path: "/api/v1/physical-assets/{id}",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/physical-assets/{id}/valuations",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/physical-assets/{id}/dispose",
    },
    EndpointRef {
        method: "DELETE",
        path: "/api/v1/physical-assets/{id}",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/knowledge/physical-asset",
    },
];

const PHYSICAL_ASSET_SCHEMAS: &[&str] = &[
    "PhysicalAsset",
    "PhysicalAssetDisposeInput",
    "PhysicalAssetInput",
    "PhysicalAssetList",
    "PhysicalAssetStatus",
    "PhysicalAssetUpdateInput",
    "PhysicalAssetValuationInput",
    "PhysicalAssetValuationPoint",
];

const PENSION_ENDPOINTS: &[EndpointRef] = &[
    EndpointRef {
        method: "GET",
        path: "/api/v1/pension",
    },
    EndpointRef {
        method: "PUT",
        path: "/api/v1/pension",
    },
    EndpointRef {
        method: "POST",
        path: "/api/v1/pension/estimate",
    },
    EndpointRef {
        method: "GET",
        path: "/api/v1/knowledge/pension",
    },
];

const PENSION_SCHEMAS: &[&str] = &[
    "BoundEntityState",
    "BoundEntityStatus",
    "DelayedFulfillmentReference",
    "ExpenseCoverageTier",
    "ParticipantCategory",
    "PensionEstimate",
    "PensionProfile",
    "PensionProfileInput",
    "PensionProfileSnapshot",
    "PersonalSavingsSource",
    "StatutoryRetirementSchedule",
];

pub const MODULES: &[CapabilityModule] = &[
    CapabilityModule {
        slug: "core",
        knowledge_path: "/api/v1/knowledge",
        contract_path: "/api/v1/contract",
        title: "记账基座",
        trigger: "日常收支、转账、退款、账户/分类/商户/币种管理、幂等去重与对账纠错",
        requires: &[],
        endpoints: CORE_ENDPOINTS,
        schemas: CORE_SCHEMAS,
        schema_field_extensions: &[],
    },
    CapabilityModule {
        slug: "orders",
        knowledge_path: "/api/v1/knowledge/orders",
        contract_path: "/api/v1/contract/orders",
        title: "订单与组合支付",
        trigger: "流水含多账户组合支付（funding）、来源订单号（source_order_no）或多商品购买项（purchases）时读取",
        requires: &["core"],
        endpoints: ORDERS_ENDPOINTS,
        schemas: ORDERS_SCHEMAS,
        schema_field_extensions: ORDERS_EXTENSIONS,
    },
    CapabilityModule {
        slug: "lending",
        knowledge_path: "/api/v1/knowledge/lending",
        contract_path: "/api/v1/contract/lending",
        title: "个人间借贷",
        trigger: "涉及借出、借入、收回或归还本金及利息（receivable / debt 账户）时读取",
        requires: &["core"],
        endpoints: LENDING_ENDPOINTS,
        schemas: &[],
        schema_field_extensions: &[],
    },
    CapabilityModule {
        slug: "credit",
        knowledge_path: "/api/v1/knowledge/credit",
        contract_path: "/api/v1/contract/credit",
        title: "信用卡档案",
        trigger: "创建或修改信用卡/花呗/白条账户的额度、账单日或还款日时读取",
        requires: &["core"],
        endpoints: CREDIT_ENDPOINTS,
        schemas: &[],
        schema_field_extensions: CREDIT_EXTENSIONS,
    },
    CapabilityModule {
        slug: "investment",
        knowledge_path: "/api/v1/knowledge/investment",
        contract_path: "/api/v1/contract/investment",
        title: "投资交易与基金申赎",
        trigger: "涉及投资标的解析或 buy / sell / 场外基金申赎流水时读取",
        requires: &["core"],
        endpoints: INVESTMENT_ENDPOINTS,
        schemas: INVESTMENT_SCHEMAS,
        schema_field_extensions: INVESTMENT_EXTENSIONS,
    },
    CapabilityModule {
        slug: "investment/convert",
        knowledge_path: "/api/v1/knowledge/investment/convert",
        contract_path: "/api/v1/contract/investment/convert",
        title: "基金转换",
        trigger: "涉及场外基金转换（convert）两腿或结转成本分摊时读取",
        requires: &["core", "investment"],
        endpoints: CONVERT_ENDPOINTS,
        schemas: CONVERT_SCHEMAS,
        schema_field_extensions: CONVERT_EXTENSIONS,
    },
    CapabilityModule {
        slug: "investment/split",
        knowledge_path: "/api/v1/knowledge/investment/split",
        contract_path: "/api/v1/contract/investment/split",
        title: "份额调整",
        trigger: "涉及基金折算/结转或股票送股/缩股（split）非现金份额调整时读取",
        requires: &["core", "investment"],
        endpoints: SPLIT_ENDPOINTS,
        schemas: &["TransactionSplit"],
        schema_field_extensions: &[],
    },
    CapabilityModule {
        slug: "investment/dividend",
        knowledge_path: "/api/v1/knowledge/investment/dividend",
        contract_path: "/api/v1/contract/investment/dividend",
        title: "现金分红与红利再投",
        trigger: "涉及股息、基金/投顾组合现金分红（dividend）或红利再投时读取",
        requires: &["core", "investment"],
        endpoints: DIVIDEND_ENDPOINTS,
        schemas: &[],
        schema_field_extensions: &[],
    },
    CapabilityModule {
        slug: "insurance",
        knowledge_path: "/api/v1/knowledge/insurance",
        contract_path: "/api/v1/contract/insurance",
        title: "保险档案",
        trigger: "涉及保司字典、保单档案管理或保单统计查询时读取",
        requires: &["core"],
        endpoints: INSURANCE_ENDPOINTS,
        schemas: INSURANCE_SCHEMAS,
        schema_field_extensions: &[],
    },
    CapabilityModule {
        slug: "item",
        knowledge_path: "/api/v1/knowledge/item",
        contract_path: "/api/v1/contract/item",
        title: "物品与日均成本",
        trigger: "涉及耐用消费品物品建档、成本测算、维修成本更新、处置或删除时读取",
        requires: &["core"],
        endpoints: ITEM_ENDPOINTS,
        schemas: ITEM_SCHEMAS,
        schema_field_extensions: &[],
    },
    CapabilityModule {
        slug: "savings-goal",
        knowledge_path: "/api/v1/knowledge/savings-goal",
        contract_path: "/api/v1/contract/savings-goal",
        title: "储蓄目标",
        trigger: "涉及储蓄/攒钱目标的进度查询、创建、修改、归档或删除时读取",
        requires: &["core"],
        endpoints: SAVINGS_GOAL_ENDPOINTS,
        schemas: SAVINGS_GOAL_SCHEMAS,
        schema_field_extensions: &[],
    },
    CapabilityModule {
        slug: "budget",
        knowledge_path: "/api/v1/knowledge/budget",
        contract_path: "/api/v1/contract/budget",
        title: "预算管理",
        trigger: "查询或维护月度/年度支出预算、当前周期进度或年度预算汇总时读取",
        requires: &["core"],
        endpoints: BUDGET_ENDPOINTS,
        schemas: BUDGET_SCHEMAS,
        schema_field_extensions: &[],
    },
    CapabilityModule {
        slug: "physical-asset",
        knowledge_path: "/api/v1/knowledge/physical-asset",
        contract_path: "/api/v1/contract/physical-asset",
        title: "实物资产",
        trigger: "涉及大件实物估值档案的查询、建档、编辑、估值追加、处置或删除时读取",
        requires: &["core"],
        endpoints: PHYSICAL_ASSET_ENDPOINTS,
        schemas: PHYSICAL_ASSET_SCHEMAS,
        schema_field_extensions: &[],
    },
    CapabilityModule {
        slug: "pension",
        knowledge_path: "/api/v1/knowledge/pension",
        contract_path: "/api/v1/contract/pension",
        title: "养老规划",
        trigger: "涉及单账本养老档案读取/保存、退休时间表或养老金缺口测算时读取",
        requires: &["core"],
        endpoints: PENSION_ENDPOINTS,
        schemas: PENSION_SCHEMAS,
        schema_field_extensions: &[],
    },
];

pub fn find_module(slug: &str) -> Option<&'static CapabilityModule> {
    MODULES.iter().find(|module| module.slug == slug)
}

pub fn validate_registry(modules: &[CapabilityModule], doc: &OpenApi) -> Result<(), Vec<String>> {
    let mut errors = Vec::new();
    if modules.is_empty() {
        errors.push("模块注册表不得为空".to_owned());
        return Err(errors);
    }

    let doc_endpoints = collect_doc_endpoints(doc);
    let doc_schemas = collect_doc_schemas(doc);

    let mut seen_slugs = BTreeSet::new();
    let mut endpoint_owners: BTreeMap<(&str, &str), &str> = BTreeMap::new();
    let mut schema_owners: BTreeMap<&str, &str> = BTreeMap::new();
    let mut field_owners: BTreeMap<(&str, &str), &str> = BTreeMap::new();

    for module in modules {
        validate_module_metadata(module, &mut seen_slugs, &mut errors);
        validate_module_endpoints(module, &doc_endpoints, &mut endpoint_owners, &mut errors);
        validate_module_schemas(module, &doc_schemas, &mut schema_owners, &mut errors);
        validate_module_extensions(module, &doc_schemas, &mut field_owners, &mut errors);
    }

    for module in modules {
        validate_module_requires(module, &seen_slugs, &mut errors);
    }

    let source_paths =
        crate::api_server::sources::registered_source_paths(crate::api_server::sources::SOURCES);
    for (method, path) in &doc_endpoints {
        if method == "GET" && source_paths.contains(path) {
            if endpoint_owners.contains_key(&(method.as_str(), path.as_str())) {
                errors.push(format!(
                    "来源知识端点不得重复归属能力域模块: {method} {path}"
                ));
            }
            continue;
        }
        if !endpoint_owners.contains_key(&(method.as_str(), path.as_str())) {
            errors.push(format!("ApiDoc 端点未归属任何模块: {method} {path}"));
        }
    }
    for name in doc_schemas.keys() {
        if !schema_owners.contains_key(name.as_str()) {
            errors.push(format!("ApiDoc schema 未归属任何模块: {name}"));
        }
    }

    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors)
    }
}

fn validate_module_metadata<'a>(
    module: &'a CapabilityModule,
    seen_slugs: &mut BTreeSet<&'a str>,
    errors: &mut Vec<String>,
) {
    if module.slug.trim().is_empty() {
        errors.push("存在空模块 slug".to_owned());
        return;
    }
    if !seen_slugs.insert(module.slug) {
        errors.push(format!("重复模块 slug: {}", module.slug));
    }

    let (expected_knowledge, expected_contract) = if module.slug == "core" {
        (
            "/api/v1/knowledge".to_owned(),
            "/api/v1/contract".to_owned(),
        )
    } else {
        (
            format!("/api/v1/knowledge/{}", module.slug),
            format!("/api/v1/contract/{}", module.slug),
        )
    };
    if module.knowledge_path != expected_knowledge {
        errors.push(format!(
            "模块 {} 的 knowledge_path 非法: 期望 {}，实际 {}",
            module.slug, expected_knowledge, module.knowledge_path
        ));
    }
    if module.contract_path != expected_contract {
        errors.push(format!(
            "模块 {} 的 contract_path 非法: 期望 {}，实际 {}",
            module.slug, expected_contract, module.contract_path
        ));
    }
    if module.title.trim().is_empty() {
        errors.push(format!("模块 {} 缺少 title", module.slug));
    }
    if module.trigger.trim().is_empty() {
        errors.push(format!("模块 {} 缺少 trigger", module.slug));
    }
}

fn validate_module_requires(
    module: &CapabilityModule,
    known_slugs: &BTreeSet<&str>,
    errors: &mut Vec<String>,
) {
    if module.slug == "core" && !module.requires.is_empty() {
        errors.push(format!(
            "core 模块的 requires 必须为空，实际: {:?}",
            module.requires
        ));
    }
    let mut seen = BTreeSet::new();
    for req in module.requires {
        if *req == module.slug {
            errors.push(format!("模块 {} 的 requires 不得自引用", module.slug));
        }
        if !seen.insert(*req) {
            errors.push(format!(
                "模块 {} 的 requires 存在重复项: {req}",
                module.slug
            ));
        }
        if !known_slugs.contains(req) {
            errors.push(format!(
                "模块 {} 的 requires 引用了不存在的模块: {req}",
                module.slug
            ));
        }
    }
}

fn validate_module_endpoints<'a>(
    module: &'a CapabilityModule,
    doc_endpoints: &BTreeSet<(String, String)>,
    endpoint_owners: &mut BTreeMap<(&'a str, &'a str), &'a str>,
    errors: &mut Vec<String>,
) {
    for endpoint in module.endpoints {
        let key = (endpoint.method, endpoint.path);
        if let Some(prev) = endpoint_owners.insert(key, module.slug) {
            errors.push(format!(
                "端点重复归属: {} {}（{} 与 {}）",
                endpoint.method, endpoint.path, prev, module.slug
            ));
        }
        if !doc_endpoints.contains(&(endpoint.method.to_owned(), endpoint.path.to_owned())) {
            errors.push(format!(
                "模块 {} 声明了不存在于 ApiDoc 的端点: {} {}",
                module.slug, endpoint.method, endpoint.path
            ));
        }
    }
}

fn validate_module_schemas<'a>(
    module: &'a CapabilityModule,
    doc_schemas: &BTreeMap<String, Option<BTreeSet<String>>>,
    schema_owners: &mut BTreeMap<&'a str, &'a str>,
    errors: &mut Vec<String>,
) {
    for schema in module.schemas {
        if let Some(prev) = schema_owners.insert(schema, module.slug) {
            errors.push(format!(
                "schema 重复归属: {schema}（{prev} 与 {}）",
                module.slug
            ));
        }
        if !doc_schemas.contains_key(*schema) {
            errors.push(format!(
                "模块 {} 声明了不存在于 ApiDoc 的 schema: {schema}",
                module.slug
            ));
        }
    }
}

fn validate_module_extensions<'a>(
    module: &'a CapabilityModule,
    doc_schemas: &BTreeMap<String, Option<BTreeSet<String>>>,
    field_owners: &mut BTreeMap<(&'a str, &'a str), &'a str>,
    errors: &mut Vec<String>,
) {
    for ext in module.schema_field_extensions {
        if module.schemas.contains(&ext.schema) {
            errors.push(format!(
                "模块 {} 不得扩展自身独占 schema: {}",
                module.slug, ext.schema
            ));
        }
        if ext.fields.is_empty() {
            errors.push(format!(
                "模块 {} 对 {} 声明了空字段扩展",
                module.slug, ext.schema
            ));
            continue;
        }
        let Some(Some(properties)) = doc_schemas.get(ext.schema) else {
            errors.push(format!(
                "模块 {} 扩展的目标 schema 不存在或非对象: {}",
                module.slug, ext.schema
            ));
            continue;
        };
        for field in ext.fields {
            if !properties.contains(*field) {
                errors.push(format!(
                    "模块 {} 声明了不存在于 {} 的字段: {}",
                    module.slug, ext.schema, field
                ));
            }
            if let Some(prev) = field_owners.insert((ext.schema, field), module.slug) {
                errors.push(format!(
                    "共享 schema 字段重复声明: {}.{}（{} 与 {}）",
                    ext.schema, field, prev, module.slug
                ));
            }
        }
    }
}

fn collect_doc_endpoints(doc: &OpenApi) -> BTreeSet<(String, String)> {
    let mut endpoints = BTreeSet::new();
    for (path, item) in &doc.paths.paths {
        for (method, present) in [
            ("GET", item.get.is_some()),
            ("PUT", item.put.is_some()),
            ("POST", item.post.is_some()),
            ("DELETE", item.delete.is_some()),
            ("PATCH", item.patch.is_some()),
        ] {
            if present {
                endpoints.insert((method.to_owned(), path.clone()));
            }
        }
    }
    endpoints
}

fn collect_doc_schemas(doc: &OpenApi) -> BTreeMap<String, Option<BTreeSet<String>>> {
    let mut schemas = BTreeMap::new();
    if let Some(components) = &doc.components {
        for (name, schema) in &components.schemas {
            let properties = match schema {
                RefOr::T(Schema::Object(object)) if object.enum_values.is_none() => {
                    Some(object.properties.keys().cloned().collect())
                }
                _ => None,
            };
            schemas.insert(name.clone(), properties);
        }
    }
    schemas
}

#[cfg(test)]
mod tests {
    use utoipa::OpenApi as _;

    use super::*;
    use crate::api_server::openapi::ApiDoc;

    const EXPECTED_SLUGS: [&str; 14] = [
        "core",
        "orders",
        "lending",
        "credit",
        "investment",
        "investment/convert",
        "investment/split",
        "investment/dividend",
        "insurance",
        "item",
        "savings-goal",
        "budget",
        "physical-asset",
        "pension",
    ];

    #[test]
    fn registry_contains_expected_modules_and_passes_apidoc_validation() {
        let actual_slugs: Vec<&str> = MODULES.iter().map(|m| m.slug).collect();
        assert_eq!(actual_slugs, EXPECTED_SLUGS);
        let doc = ApiDoc::openapi();
        let result = validate_registry(MODULES, &doc);
        assert!(result.is_ok(), "registry validation failed: {result:?}");
    }

    #[test]
    fn find_module_returns_registered_modules_and_none_for_unknown() {
        for slug in EXPECTED_SLUGS {
            let module = find_module(slug).expect("expected module to be registered");
            assert_eq!(module.slug, slug);
        }
        assert!(find_module("unknown").is_none());
    }

    #[test]
    fn validate_registry_rejects_unmapped_apidoc_endpoint() {
        let mut modified = MODULES.to_vec();
        let shortened = &CORE_ENDPOINTS[1..];
        modified[0].endpoints = shortened;
        let err = validate_registry(&modified, &ApiDoc::openapi()).unwrap_err();
        assert!(
            err.iter()
                .any(|e| e.contains("未归属任何模块") && e.contains("/api/v1/accounts")),
            "expected unmapped endpoint error, got: {err:?}"
        );
    }

    #[test]
    fn validate_registry_rejects_duplicate_endpoint_across_modules() {
        const DUP_ENDPOINT: &[EndpointRef] = &[EndpointRef {
            method: "GET",
            path: "/api/v1/accounts",
        }];
        let mut modified = MODULES.to_vec();
        modified[1].endpoints = DUP_ENDPOINT;
        let err = validate_registry(&modified, &ApiDoc::openapi()).unwrap_err();
        assert!(
            err.iter()
                .any(|e| e.contains("端点重复归属") && e.contains("/api/v1/accounts")),
            "expected duplicate endpoint error, got: {err:?}"
        );
    }

    #[test]
    fn validate_registry_rejects_duplicate_schema_extension_field() {
        const DUP_EXT: &[SchemaFieldExtension] = &[SchemaFieldExtension {
            schema: "TransactionInput",
            fields: &["funding"],
        }];
        let mut modified = MODULES.to_vec();
        modified[2].schema_field_extensions = DUP_EXT;
        let err = validate_registry(&modified, &ApiDoc::openapi()).unwrap_err();
        assert!(
            err.iter().any(|e| e.contains("共享 schema 字段重复声明")
                && e.contains("TransactionInput.funding")),
            "expected duplicate field extension error, got: {err:?}"
        );
    }

    #[test]
    fn validate_registry_rejects_nonexistent_schema_extension_field() {
        const BAD_EXT: &[SchemaFieldExtension] = &[SchemaFieldExtension {
            schema: "TransactionInput",
            fields: &["does_not_exist"],
        }];
        let mut modified = MODULES.to_vec();
        modified[2].schema_field_extensions = BAD_EXT;
        let err = validate_registry(&modified, &ApiDoc::openapi()).unwrap_err();
        assert!(
            err.iter()
                .any(|e| e.contains("不存在于 TransactionInput") && e.contains("does_not_exist")),
            "expected nonexistent field error, got: {err:?}"
        );
    }

    #[test]
    fn validate_registry_rejects_duplicate_slug_bad_paths_and_empty_trigger() {
        let mut modified = MODULES.to_vec();
        modified[2].slug = "orders";
        modified[2].knowledge_path = "/api/v1/docs/lending";
        modified[2].contract_path = "/api/v1/openapi/lending";
        modified[2].trigger = "   ";
        let err = validate_registry(&modified, &ApiDoc::openapi()).unwrap_err();
        assert!(
            err.iter().any(|e| e.contains("重复模块 slug: orders")),
            "expected duplicate slug error, got: {err:?}"
        );
        assert!(
            err.iter().any(|e| e.contains("knowledge_path 非法")),
            "expected knowledge_path error, got: {err:?}"
        );
        assert!(
            err.iter().any(|e| e.contains("contract_path 非法")),
            "expected contract_path error, got: {err:?}"
        );
        assert!(
            err.iter().any(|e| e.contains("缺少 trigger")),
            "expected empty trigger error, got: {err:?}"
        );
    }

    #[test]
    fn validate_registry_rejects_unmapped_schema_and_self_extension() {
        const SELF_EXT: &[SchemaFieldExtension] = &[SchemaFieldExtension {
            schema: "TransactionPurchase",
            fields: &["name"],
        }];
        let mut modified = MODULES.to_vec();
        modified[1].schemas = &ORDERS_SCHEMAS[1..];
        modified[1].schema_field_extensions = SELF_EXT;
        let err = validate_registry(&modified, &ApiDoc::openapi()).unwrap_err();
        assert!(
            err.iter()
                .any(|e| e.contains("schema 未归属任何模块: TransactionFunding")),
            "expected unmapped schema error, got: {err:?}"
        );
        assert!(
            err.iter()
                .any(|e| e.contains("不得扩展自身独占 schema: TransactionPurchase")),
            "expected self extension error, got: {err:?}"
        );
    }

    #[test]
    fn validate_registry_rejects_invalid_requires_entries() {
        let mut modified = MODULES.to_vec();
        modified[0].requires = &["orders"];
        modified[5].requires = &[
            "core",
            "investment",
            "investment",
            "missing",
            "investment/convert",
        ];
        let err = validate_registry(&modified, &ApiDoc::openapi()).unwrap_err();
        assert!(
            err.iter()
                .any(|e| e.contains("core 模块的 requires 必须为空")),
            "expected core non-empty requires error, got: {err:?}"
        );
        assert!(
            err.iter()
                .any(|e| e.contains("investment/convert") && e.contains("不得自引用")),
            "expected self-reference error, got: {err:?}"
        );
        assert!(
            err.iter()
                .any(|e| e.contains("investment/convert") && e.contains("存在重复项: investment")),
            "expected duplicate requires error, got: {err:?}"
        );
        assert!(
            err.iter()
                .any(|e| e.contains("investment/convert") && e.contains("不存在的模块: missing")),
            "expected nonexistent requires error, got: {err:?}"
        );
    }
}
