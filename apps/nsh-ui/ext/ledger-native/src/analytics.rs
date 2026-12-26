use chrono::Local;
use ledger_app_core::cross_book_summary::{collect_other_books, read_active_book_and_merge};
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
pub struct LedgerDashboard;

#[module]
impl LedgerDashboard {
    pub async fn dashboard_overview() -> Result<JsonValue, JsError> {
        gated_read_on_write(
            "dashboard_overview",
            dashboard_domain::query_dashboard_overview,
        )
        .await
    }
}

#[module]
pub struct LedgerReports;

#[module]
impl LedgerReports {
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

    pub async fn report_date_range() -> Result<JsonValue, JsError> {
        gated_read("report_date_range", reports_domain::query_report_date_range).await
    }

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

    pub async fn account_flow_summary(from: String, to: String) -> Result<JsonValue, JsError> {
        gated_read("account_flow_summary", move |conn| {
            reports_domain::account_flow_summary_report(conn, &from, &to)
        })
        .await
    }

    pub async fn cash_flow_sankey(from: String, to: String) -> Result<JsonValue, JsError> {
        gated_read("cash_flow_sankey", move |conn| {
            reports_domain::cash_flow_sankey_report(conn, &from, &to)
        })
        .await
    }

    pub async fn fixed_vs_variable(from: String, to: String) -> Result<JsonValue, JsError> {
        gated_read("fixed_vs_variable", move |conn| {
            reports_domain::fixed_vs_variable_report(conn, &from, &to)
        })
        .await
    }

    pub async fn balance_sheet() -> Result<JsonValue, JsError> {
        gated_read("balance_sheet", reports_domain::balance_sheet_report).await
    }

    pub async fn net_worth_trend(from: String, to: String) -> Result<JsonValue, JsError> {
        gated_read("net_worth_trend", move |conn| {
            reports_domain::net_worth_trend_report(conn, &from, &to)
        })
        .await
    }
}

#[module]
pub struct LedgerBudget;

#[module]
impl LedgerBudget {
    pub async fn list_budgets() -> Result<JsonValue, JsError> {
        gated_read("list_budgets", budget_domain::list_budgets).await
    }

    pub async fn create_budget(input: JsonValue) -> Result<String, JsError> {
        let input: budget_domain::BudgetInput = from_json(input).map_err(to_js_error)?;
        gated_write_string("create_budget", WriteOp::CreateBudget, move |conn| {
            budget_domain::crud::create_budget(conn, &input).map(Outcome::Silent)
        })
        .await
    }

    pub async fn update_budget(id: String, input: JsonValue) -> Result<(), JsError> {
        let input: budget_domain::BudgetUpdateInput = from_json(input).map_err(to_js_error)?;
        gated_write_unit("update_budget", WriteOp::UpdateBudget, move |conn| {
            budget_domain::crud::update_budget(conn, &id, input.amount_cents, input.period)
                .map(Outcome::Silent)
        })
        .await
    }

    pub async fn delete_budget(id: String) -> Result<(), JsError> {
        gated_write_unit("delete_budget", WriteOp::DeleteBudget, move |conn| {
            budget_domain::crud::delete_budget(conn, &id).map(Outcome::Silent)
        })
        .await
    }

    pub async fn budget_progress(year: Option<i32>) -> Result<JsonValue, JsError> {
        gated_read("budget_progress", move |conn| {
            budget_domain::budget_progress_rows_for_year(conn, Local::now().date_naive(), year)
        })
        .await
    }

    pub async fn budget_annual_summary(year: Option<i32>) -> Result<JsonValue, JsError> {
        gated_read("budget_annual_summary", move |conn| {
            budget_domain::budget_annual_summary_for_year(conn, Local::now().date_naive(), year)
        })
        .await
    }
}

#[module]
pub struct LedgerSavingsGoal;

#[module]
impl LedgerSavingsGoal {
    pub async fn savings_goal_progress() -> Result<JsonValue, JsError> {
        gated_read("savings_goal_progress", |conn| {
            savings_goal_domain::list_savings_goal_progress(conn, Local::now().date_naive())
        })
        .await
    }

    pub async fn create_savings_goal(input: JsonValue) -> Result<String, JsError> {
        let input: savings_goal_domain::SavingsGoalInput = from_json(input).map_err(to_js_error)?;
        gated_write_string(
            "create_savings_goal",
            WriteOp::CreateSavingsGoal,
            move |conn| savings_goal_domain::create_savings_goal(conn, &input).map(Outcome::Silent),
        )
        .await
    }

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

    pub async fn archive_savings_goal(id: String) -> Result<(), JsError> {
        gated_write_unit(
            "archive_savings_goal",
            WriteOp::ArchiveSavingsGoal,
            move |conn| savings_goal_domain::archive_savings_goal(conn, &id).map(Outcome::Silent),
        )
        .await
    }

    pub async fn unarchive_savings_goal(id: String) -> Result<(), JsError> {
        gated_write_unit(
            "unarchive_savings_goal",
            WriteOp::UnarchiveSavingsGoal,
            move |conn| savings_goal_domain::unarchive_savings_goal(conn, &id).map(Outcome::Silent),
        )
        .await
    }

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
pub struct LedgerCrossBook;

#[module]
impl LedgerCrossBook {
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
                read_active_book_and_merge(readings, rows, conn)
            })
            .await,
        )
    }
}

#[module]
pub struct LedgerFinancialFreedom;

#[module]
impl LedgerFinancialFreedom {
    pub async fn financial_freedom() -> Result<JsonValue, JsError> {
        gated_read(
            "financial_freedom",
            investment_domain::query_financial_freedom,
        )
        .await
    }
}
