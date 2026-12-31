use chrono::Local;
use ledger_app_core::cross_book_summary::{
    collect_other_books, merge_book_readings, read_active_book_and_merge,
};
use ledger_app_core::ledger_budget as budget_domain;
use ledger_app_core::ledger_dashboard as dashboard_domain;
use ledger_app_core::ledger_infra::db::{book_registry, run_db, schema_version};
use ledger_app_core::ledger_infra::error::AppError;
use ledger_app_core::ledger_infra::signals::WriteOp;
use ledger_app_core::ledger_investment as investment_domain;
use ledger_app_core::ledger_reports as reports_domain;
use ledger_app_core::ledger_savings_goal as savings_goal_domain;
use ledger_app_core::read_entry::read_entry;
use ledger_app_core::write_entry::Outcome;
use nsh_core::JsonValue;
use nsh_core::prelude::*;

use crate::support::{
    check_gate, finish_json, from_json, gated_read, gated_read_on_write, gated_write_string,
    gated_write_unit, to_js_error,
};

#[module]
#[doc = "仪表盘总览查询模块。"]
pub struct LedgerDashboard;

#[module]
impl LedgerDashboard {
    #[doc = "查询仪表盘总览数据。"]
    pub async fn dashboard_overview() -> Result<JsonValue, JsError> {
        gated_read_on_write(
            "dashboard_overview",
            dashboard_domain::query_dashboard_overview,
        )
        .await
    }
}

#[module]
#[doc = "收支与资产报表查询模块。"]
pub struct LedgerReports;

#[module]
impl LedgerReports {
    #[doc = "查询按月汇总的收支报表。"]
    pub async fn monthly_summary(
        year: i64,
        from: Option<String>,
        to: Option<String>,
    ) -> Result<JsonValue, JsError> {
        gated_read("monthly_summary", move |conn| {
            reports_domain::monthly_summary_rows(conn, year, from.as_deref(), to.as_deref())
        })
        .await
    }

    #[doc = "查询商户收支占比报表。"]
    pub async fn merchant_shares(
        year: i64,
        from: Option<String>,
        to: Option<String>,
        top_n: Option<i64>,
    ) -> Result<JsonValue, JsError> {
        gated_read("merchant_shares", move |conn| {
            reports_domain::merchant_shares_report(
                conn,
                year,
                from.as_deref(),
                to.as_deref(),
                top_n,
            )
        })
        .await
    }

    #[doc = "查询报表可用的起止日期范围。"]
    pub async fn report_date_range() -> Result<JsonValue, JsError> {
        gated_read("report_date_range", reports_domain::query_report_date_range).await
    }

    #[doc = "查询分类收支占比报表。"]
    pub async fn category_shares(
        kind: String,
        month: Option<String>,
        year: Option<i64>,
        from: Option<String>,
        to: Option<String>,
    ) -> Result<JsonValue, JsError> {
        gated_read("category_shares", move |conn| {
            reports_domain::category_shares_rows(
                conn,
                &kind,
                month.as_deref(),
                year,
                from.as_deref(),
                to.as_deref(),
            )
        })
        .await
    }

    #[doc = "查询日期范围内的消费节奏报表。"]
    pub async fn spending_rhythm(
        from: String,
        to: String,
        top_n: Option<i64>,
    ) -> Result<JsonValue, JsError> {
        gated_read("spending_rhythm", move |conn| {
            reports_domain::spending_rhythm_report(conn, &from, &to, top_n)
        })
        .await
    }

    #[doc = "查询账户资金流向汇总。"]
    pub async fn account_flow_summary(from: String, to: String) -> Result<JsonValue, JsError> {
        gated_read("account_flow_summary", move |conn| {
            reports_domain::account_flow_summary_report(conn, &from, &to)
        })
        .await
    }

    #[doc = "查询现金流桑基图数据。"]
    pub async fn cash_flow_sankey(from: String, to: String) -> Result<JsonValue, JsError> {
        gated_read("cash_flow_sankey", move |conn| {
            reports_domain::cash_flow_sankey_report(conn, &from, &to)
        })
        .await
    }

    #[doc = "查询固定支出与可变支出对比报表。"]
    pub async fn fixed_vs_variable(from: String, to: String) -> Result<JsonValue, JsError> {
        gated_read("fixed_vs_variable", move |conn| {
            reports_domain::fixed_vs_variable_report(conn, &from, &to)
        })
        .await
    }

    #[doc = "查询资产负债表。"]
    pub async fn balance_sheet() -> Result<JsonValue, JsError> {
        gated_read("balance_sheet", reports_domain::balance_sheet_report).await
    }

    #[doc = "查询日期范围内的净资产趋势。"]
    pub async fn net_worth_trend(from: String, to: String) -> Result<JsonValue, JsError> {
        gated_read("net_worth_trend", move |conn| {
            reports_domain::net_worth_trend_report(conn, &from, &to)
        })
        .await
    }

    #[doc = "查询仪表盘概览聚合只读快照（总览、资产负债表与净资产趋势）。"]
    pub async fn dashboard_net_worth_snapshot(
        from: String,
        to: String,
    ) -> Result<JsonValue, JsError> {
        gated_read("dashboard_net_worth_snapshot", move |conn| {
            reports_domain::dashboard_net_worth_snapshot(conn, &from, &to)
        })
        .await
    }
}

#[module]
#[doc = "预算管理与执行进度模块。"]
pub struct LedgerBudget;

#[module]
impl LedgerBudget {
    #[doc = "查询全部预算列表。"]
    pub async fn list_budgets() -> Result<JsonValue, JsError> {
        gated_read("list_budgets", budget_domain::list_budgets).await
    }

    #[doc = "创建预算并返回预算 ID。"]
    pub async fn create_budget(input: JsonValue) -> Result<String, JsError> {
        let input: budget_domain::BudgetInput = from_json(input).map_err(to_js_error)?;
        gated_write_string("create_budget", WriteOp::CreateBudget, move |conn| {
            budget_domain::crud::create_budget(conn, &input).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "更新指定预算金额与周期。"]
    pub async fn update_budget(id: String, input: JsonValue) -> Result<(), JsError> {
        let input: budget_domain::BudgetUpdateInput = from_json(input).map_err(to_js_error)?;
        gated_write_unit("update_budget", WriteOp::UpdateBudget, move |conn| {
            budget_domain::crud::update_budget(conn, &id, input.amount_cents, input.period)
                .map(Outcome::Silent)
        })
        .await
    }

    #[doc = "删除指定预算。"]
    pub async fn delete_budget(id: String) -> Result<(), JsError> {
        gated_write_unit("delete_budget", WriteOp::DeleteBudget, move |conn| {
            budget_domain::crud::delete_budget(conn, &id).map(Outcome::Silent)
        })
        .await
    }

    #[doc = "查询指定年份的预算执行进度。"]
    pub async fn budget_progress(year: Option<i32>) -> Result<JsonValue, JsError> {
        gated_read("budget_progress", move |conn| {
            budget_domain::budget_progress_rows_for_year(conn, Local::now().date_naive(), year)
        })
        .await
    }

    #[doc = "查询指定年份的预算年度汇总。"]
    pub async fn budget_annual_summary(year: Option<i32>) -> Result<JsonValue, JsError> {
        gated_read("budget_annual_summary", move |conn| {
            budget_domain::budget_annual_summary_for_year(conn, Local::now().date_naive(), year)
        })
        .await
    }
}

#[module]
#[doc = "储蓄目标管理与进度模块。"]
pub struct LedgerSavingsGoal;

#[module]
impl LedgerSavingsGoal {
    #[doc = "查询储蓄目标进度列表。"]
    pub async fn savings_goal_progress() -> Result<JsonValue, JsError> {
        gated_read("savings_goal_progress", |conn| {
            savings_goal_domain::list_savings_goal_progress(conn, Local::now().date_naive())
        })
        .await
    }

    #[doc = "创建储蓄目标并返回目标 ID。"]
    pub async fn create_savings_goal(input: JsonValue) -> Result<String, JsError> {
        let input: savings_goal_domain::SavingsGoalInput = from_json(input).map_err(to_js_error)?;
        gated_write_string(
            "create_savings_goal",
            WriteOp::CreateSavingsGoal,
            move |conn| savings_goal_domain::create_savings_goal(conn, &input).map(Outcome::Silent),
        )
        .await
    }

    #[doc = "更新指定储蓄目标。"]
    pub async fn update_savings_goal(id: String, input: JsonValue) -> Result<(), JsError> {
        let input: savings_goal_domain::SavingsGoalUpdateInput =
            from_json(input).map_err(to_js_error)?;
        gated_write_unit(
            "update_savings_goal",
            WriteOp::UpdateSavingsGoal,
            move |conn| {
                savings_goal_domain::update_savings_goal(conn, &id, &input).map(Outcome::Silent)
            },
        )
        .await
    }

    #[doc = "归档指定储蓄目标。"]
    pub async fn archive_savings_goal(id: String) -> Result<(), JsError> {
        gated_write_unit(
            "archive_savings_goal",
            WriteOp::ArchiveSavingsGoal,
            move |conn| savings_goal_domain::archive_savings_goal(conn, &id).map(Outcome::Silent),
        )
        .await
    }

    #[doc = "取消归档指定储蓄目标。"]
    pub async fn unarchive_savings_goal(id: String) -> Result<(), JsError> {
        gated_write_unit(
            "unarchive_savings_goal",
            WriteOp::UnarchiveSavingsGoal,
            move |conn| savings_goal_domain::unarchive_savings_goal(conn, &id).map(Outcome::Silent),
        )
        .await
    }

    #[doc = "删除指定储蓄目标。"]
    pub async fn delete_savings_goal(id: String) -> Result<(), JsError> {
        gated_write_unit(
            "delete_savings_goal",
            WriteOp::DeleteSavingsGoal,
            move |conn| savings_goal_domain::delete_savings_goal(conn, &id).map(Outcome::Silent),
        )
        .await
    }
}

#[module]
#[doc = "跨账本汇总查询模块。"]
pub struct LedgerCrossBook;

#[module]
impl LedgerCrossBook {
    #[doc = "汇总当前及其他账本的投资概况。"]
    pub async fn cross_book_investment_summary() -> Result<JsonValue, JsError> {
        let rt = check_gate("cross_book_investment_summary").map_err(to_js_error)?;
        let default_dir = rt.default_data_dir().to_path_buf();
        let registry =
            run_db(
                "cross_book_summary:registry",
                move || match book_registry::read_registry(&default_dir) {
                    book_registry::RegistryRead::Resolved(registry) => Ok(registry),
                    _ => Err(AppError::coded(
                        "book.registry-unavailable",
                        "账本注册表尚未就绪，请重启应用后再试",
                    )),
                },
            )
            .await
            .map_err(to_js_error)?;
        let read_handle = rt.read_handle().map_err(to_js_error)?;
        let active_schema_version = read_entry(
            "cross_book_summary:schema_version",
            read_handle.clone(),
            schema_version,
        )
        .await
        .map_err(to_js_error)?;
        let active_is_demo = registry.active().is_some_and(book_registry::is_demo_book);
        let books = registry.books;
        let active_id = registry.active_id;
        let (rows, readings) = run_db("cross_book_summary:books", move || {
            Ok(collect_other_books(
                &books,
                &active_id,
                active_schema_version,
            ))
        })
        .await
        .map_err(to_js_error)?;
        finish_json(
            read_entry("cross_book_summary", read_handle, move |conn| {
                if active_is_demo {
                    merge_book_readings(readings, rows, conn)
                } else {
                    read_active_book_and_merge(readings, rows, conn)
                }
            })
            .await,
        )
    }
}

#[module]
#[doc = "财务自由度测算模块。"]
pub struct LedgerFinancialFreedom;

#[module]
impl LedgerFinancialFreedom {
    #[doc = "查询财务自由度测算结果。"]
    pub async fn financial_freedom() -> Result<JsonValue, JsError> {
        gated_read(
            "financial_freedom",
            investment_domain::query_financial_freedom,
        )
        .await
    }
}
