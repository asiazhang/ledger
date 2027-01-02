use axum::Json;
use axum::response::IntoResponse;
use utoipa::OpenApi;
use utoipa::openapi::security::{HttpAuthScheme, HttpBuilder, SecurityScheme};

use ledger_accounts::{
    Account, AccountBalance, AccountBalanceAdjustInput, AccountInput, AccountType,
    AccountUpdateInput, BalanceCacheAudit, BalanceCacheDrift,
};
use ledger_budget::{
    Budget, BudgetAnnualSummary, BudgetInput, BudgetPeriod, BudgetProgress, BudgetUnallocatedPool,
    BudgetUpdateInput,
};
use ledger_categories::{Category, CategoryInput, CategoryUpdateInput};
use ledger_currencies::Currency;
use ledger_investment::{
    Instrument, InstrumentListResult, InstrumentType, TransactionConvert, TransactionSplit,
    TransactionTrade,
};
use ledger_item::{
    Item, ItemDailyCost, ItemDisposeInput, ItemInput, ItemStatus, ItemWithDailyCost,
};
use ledger_merchants::{Merchant, MerchantInput, MerchantTransactionCount, MerchantUpdateInput};
use ledger_pension::{
    BoundEntityState, BoundEntityStatus, DelayedFulfillmentReference, ExpenseCoverageTier,
    ParticipantCategory, PensionEstimate, PensionProfile, PensionProfileInput,
    PensionProfileSnapshot, PersonalSavingsSource, StatutoryRetirementSchedule,
};
use ledger_physical_asset::{
    PhysicalAsset, PhysicalAssetDisposeInput, PhysicalAssetInput, PhysicalAssetList,
    PhysicalAssetStatus, PhysicalAssetUpdateInput, PhysicalAssetValuationInput,
    PhysicalAssetValuationPoint,
};
use ledger_policy::{Insurer, InsurerInput, InsurerUpdateInput, Policy, PolicyInput, PolicyStats};
use ledger_savings_goal::{
    SavingsGoal, SavingsGoalInput, SavingsGoalPaceSource, SavingsGoalProgress, SavingsGoalStatus,
    SavingsGoalUpdateInput,
};
use ledger_transaction::amount::TransactionKind;
use ledger_transaction::{
    CreateTransactionResult, DeleteTransactionResult, OrderAccountContribution, Transaction,
    TransactionBatchInput, TransactionFunding, TransactionFundingInput, TransactionInput,
    TransactionListResult, TransactionOrderSummary, TransactionSearchResult,
    TransactionSearchSummary, TransactionSource, TransactionSourceKind, TransactionSourceStatus,
    UpdateTransactionInput,
};

use super::error::ErrorResponse;
use super::handlers;
use super::handlers::currencies::BaseCurrencyState;
use super::handlers::funds::FundLookup;
use super::handlers::instruments::{InstrumentCreateInput, InstrumentUpdateInput};
use super::handlers::stocks::StockLookup;

#[derive(OpenApi)]
#[openapi(
    info(
        title = "Ledger 记账 API",
        description = "Ledger 记账应用本地 API（基础地址 http://127.0.0.1:9527/api/v1），供 AI 编程助手读写记账数据\
                      （账户/分类/商户/交易/标的），主要场景为数据迁移，亦可直接录入。\
                      金额均以整数分（`_cents` 后缀）为单位；例外：buy/sell 的 `price_cents`（成交单价）\
                      与标的 `price_cents`（现价）以万分之一元为单位（元 × 10000，如 1.2345 元 → 12345），\
                      见 ADR-0038 价格刻度。\
                      场外基金（fund 类型标的）申赎以确认单为权威：请求体带整分金额（`amount_cents`）\
                      与确认份额（`quantity`），不带 `price_cents`——服务端按金额 ∓ 手续费 ÷ 份额反算净值。\
                      账户/分类按自然键幂等创建；交易可携带商户名字符串（后端精确匹配复用或即建）；\
                      批量交易默认去重，命中返回 `duplicate: true`。\
                      buy/sell 需携带标的 id：可先用标的搜索端点把流水中的标的描述解析为 id；\
                      场外基金例外——先按 6 位代码查询（`GET /api/v1/funds/{code}`）确认识别，\
                      再以真实代码创建标的（见 GET /api/v1/knowledge/investment「基金申赎」节），不走名称充代码；\
                      股票（沪深港）同理——先按代码查询（`GET /api/v1/stocks/{code}`，`market` 可选、\
                      缺省按代码形态推断）确认权威名称与最新价，再以真实代码与精确市场创建标的，\
                      创建经腾讯行情校验回填权威名称并落最新价现价（见 GET /api/v1/knowledge/investment 三步法）。",
        version = "0.1.0"
    ),
    security(("bearer_auth" = [])),
    modifiers(&BearerAuth),
    paths(
        handlers::accounts::list_accounts_handler,
        handlers::accounts::create_account_handler,
        handlers::accounts::get_account_handler,
        handlers::accounts::update_account_handler,
        handlers::accounts::delete_account_handler,
        handlers::accounts::adjust_account_balance_handler,
        handlers::accounts::list_account_balances_handler,
        handlers::accounts::audit_balance_cache_handler,
        handlers::budgets::list_budgets_handler,
        handlers::budgets::create_budget_handler,
        handlers::budgets::update_budget_handler,
        handlers::budgets::delete_budget_handler,
        handlers::budgets::budget_progress_handler,
        handlers::budgets::budget_annual_summary_handler,
        handlers::categories::list_categories_handler,
        handlers::categories::create_category_handler,
        handlers::categories::update_category_handler,
        handlers::categories::delete_category_handler,
        handlers::currencies::list_currencies_handler,
        handlers::currencies::get_base_currency_handler,
        handlers::instruments::search_instruments_handler,
        handlers::instruments::create_instrument_handler,
        handlers::instruments::get_instrument_handler,
        handlers::instruments::update_instrument_handler,
        handlers::instruments::delete_instrument_handler,
        handlers::funds::lookup_fund_handler,
        handlers::stocks::lookup_stock_handler,
        handlers::merchants::list_merchants_handler,
        handlers::merchants::create_merchant_handler,
        handlers::merchants::update_merchant_handler,
        handlers::merchants::delete_merchant_handler,
        handlers::merchants::list_merchant_transaction_counts_handler,
        handlers::insurance::list_policies_handler,
        handlers::insurance::policy_stats_handler,
        handlers::insurance::create_policy_handler,
        handlers::insurance::update_policy_handler,
        handlers::insurance::delete_policy_handler,
        handlers::insurance::list_insurers_handler,
        handlers::insurance::create_insurer_handler,
        handlers::insurance::update_insurer_handler,
        handlers::insurance::delete_insurer_handler,
        handlers::items::list_items_handler,
        handlers::items::calculate_item_cost_handler,
        handlers::items::create_item_handler,
        handlers::items::update_item_handler,
        handlers::items::dispose_item_handler,
        handlers::items::restore_item_handler,
        handlers::items::delete_item_handler,
        handlers::transactions::list_transactions_handler,
        handlers::transactions::search_transactions_handler,
        handlers::transactions::get_transaction_order_summary_handler,
        handlers::transactions::batch_create_transactions_handler,
        handlers::transactions::get_transaction_handler,
        handlers::transactions::update_transaction_handler,
        handlers::transactions::delete_transaction_handler,
        handlers::transactions::get_transaction_trade_handler,
        handlers::transactions::get_transaction_convert_handler,
        handlers::transactions::get_transaction_split_handler,
        handlers::knowledge::knowledge_base_handler,
        handlers::knowledge::knowledge_orders_handler,
        handlers::knowledge::knowledge_lending_handler,
        handlers::knowledge::knowledge_credit_handler,
        handlers::knowledge::knowledge_investment_handler,
        handlers::knowledge::knowledge_investment_convert_handler,
        handlers::knowledge::knowledge_investment_split_handler,
        handlers::knowledge::knowledge_investment_dividend_handler,
        handlers::knowledge::knowledge_insurance_handler,
        handlers::knowledge::knowledge_item_handler,
        handlers::knowledge::knowledge_savings_goal_handler,
        handlers::knowledge::knowledge_budget_handler,
        handlers::knowledge::knowledge_physical_asset_handler,
        handlers::knowledge::knowledge_pension_handler,
        handlers::knowledge_sources::knowledge_sources_overview_handler,
        handlers::knowledge_sources::knowledge_source_alipay_handler,
        handlers::knowledge_sources::knowledge_source_weixin_handler,
        handlers::knowledge_sources::knowledge_source_jd_handler,
        handlers::knowledge_sources::knowledge_source_pdd_handler,
        handlers::knowledge_sources::knowledge_source_bank_debit_handler,
        handlers::knowledge_sources::knowledge_source_bank_credit_handler,
        handlers::knowledge_sources::knowledge_source_investment_common_handler,
        handlers::knowledge_sources::knowledge_source_qieman_handler,
        handlers::knowledge_sources::knowledge_source_danjuan_handler,
        handlers::knowledge_sources::knowledge_source_moomoo_handler,
        handlers::knowledge_sources::knowledge_source_boci_handler,
        handlers::pension::get_pension_profile_handler,
        handlers::pension::save_pension_profile_handler,
        handlers::pension::estimate_pension_handler,
        handlers::physical_assets::list_physical_assets_handler,
        handlers::physical_assets::get_physical_asset_handler,
        handlers::physical_assets::create_physical_asset_handler,
        handlers::physical_assets::update_physical_asset_handler,
        handlers::physical_assets::update_physical_asset_valuation_handler,
        handlers::physical_assets::dispose_physical_asset_handler,
        handlers::physical_assets::delete_physical_asset_handler,
        handlers::savings_goals::list_savings_goal_progress_handler,
        handlers::savings_goals::create_savings_goal_handler,
        handlers::savings_goals::update_savings_goal_handler,
        handlers::savings_goals::archive_savings_goal_handler,
        handlers::savings_goals::unarchive_savings_goal_handler,
        handlers::savings_goals::delete_savings_goal_handler
    ),
    components(schemas(
        Account,
        AccountBalance,
        AccountBalanceAdjustInput,
        AccountInput,
        AccountType,
        AccountUpdateInput,
        BalanceCacheAudit,
        BalanceCacheDrift,
        BaseCurrencyState,
        BoundEntityState,
        BoundEntityStatus,
        Budget,
        BudgetAnnualSummary,
        BudgetInput,
        BudgetPeriod,
        BudgetProgress,
        BudgetUnallocatedPool,
        BudgetUpdateInput,
        Category,
        CategoryInput,
        CategoryUpdateInput,
        Currency,
        DelayedFulfillmentReference,
        DeleteTransactionResult,
        ExpenseCoverageTier,
        FundLookup,
        Instrument,
        InstrumentCreateInput,
        InstrumentListResult,
        InstrumentType,
        InstrumentUpdateInput,
        Insurer,
        InsurerInput,
        InsurerUpdateInput,
        Item,
        ItemDailyCost,
        ItemDisposeInput,
        ItemInput,
        ItemStatus,
        ItemWithDailyCost,
        Merchant,
        MerchantInput,
        MerchantTransactionCount,
        MerchantUpdateInput,
        OrderAccountContribution,
        ParticipantCategory,
        PensionEstimate,
        PensionProfile,
        PensionProfileInput,
        PensionProfileSnapshot,
        PersonalSavingsSource,
        PhysicalAsset,
        PhysicalAssetDisposeInput,
        PhysicalAssetInput,
        PhysicalAssetList,
        PhysicalAssetStatus,
        PhysicalAssetUpdateInput,
        PhysicalAssetValuationInput,
        PhysicalAssetValuationPoint,
        Policy,
        PolicyInput,
        PolicyStats,
        SavingsGoal,
        SavingsGoalInput,
        SavingsGoalPaceSource,
        SavingsGoalProgress,
        SavingsGoalStatus,
        SavingsGoalUpdateInput,
        StatutoryRetirementSchedule,
        StockLookup,
        Transaction,
        TransactionConvert,
        TransactionFunding,
        TransactionFundingInput,
        TransactionInput,
        UpdateTransactionInput,
        TransactionBatchInput,
        TransactionListResult,
        TransactionOrderSummary,
        TransactionSearchResult,
        TransactionSearchSummary,
        TransactionSource,
        TransactionSourceKind,
        TransactionSourceStatus,
        TransactionSplit,
        TransactionTrade,
        CreateTransactionResult,
        TransactionKind,
        ErrorResponse
    ))
)]
pub struct ApiDoc;

struct BearerAuth;

impl utoipa::Modify for BearerAuth {
    fn modify(&self, openapi: &mut utoipa::openapi::OpenApi) {
        if let Some(components) = openapi.components.as_mut() {
            components.add_security_scheme(
                "bearer_auth",
                SecurityScheme::Http(
                    HttpBuilder::new()
                        .scheme(HttpAuthScheme::Bearer)
                        .description(Some("本地 API 启动期随机令牌（每次启动轮换、仅存进程内存，经应用内入口提示词下发）；每条请求须带 Authorization: Bearer <令牌>"))
                        .build(),
                ),
            );
        }
    }
}

pub async fn openapi_json_handler() -> impl IntoResponse {
    Json(ApiDoc::openapi())
}
