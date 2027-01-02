use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use chrono::Local;
use serde::Deserialize;

use crate::api_server::error::ErrorResponse;
use crate::api_server::state::{EmitterSlot, ReadConn};
use crate::read_entry::read_entry;
use crate::write_entry::{Outcome, write_entry};
use ledger_budget::{Budget, BudgetAnnualSummary, BudgetInput, BudgetProgress, BudgetUpdateInput};
use ledger_infra::db::DbWriteHandle;
use ledger_infra::error::AppError;
use ledger_infra::signals::WriteOp;

#[utoipa::path(
    get,
    path = "/api/v1/budgets",
    tag = "budgets",
    summary = "列出所有预算",
    description = "返回全部未删除预算，按创建时间升序排列。",
    responses(
        (status = 200, description = "预算列表", body = [Budget]),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn list_budgets_handler(
    State(read): State<ReadConn>,
) -> Result<Json<Vec<Budget>>, AppError> {
    read_entry("GET /api/v1/budgets", read.0, move |conn| {
        Ok(Json(ledger_budget::list_budgets(conn)?))
    })
    .await
}

#[utoipa::path(
    post,
    path = "/api/v1/budgets",
    tag = "budgets",
    summary = "创建预算",
    description = "创建支出分类预算（`period` 缺省 `monthly`）。同分类限 1 条（`budget.duplicate-category`）；同分支周期须一致（`budget.period-mismatch`）；允许超额分配。非支出 400（`budget.category-not-expense`），缺失分类 404（`budget.category-not-found`）。",
    request_body = BudgetInput,
    responses(
        (status = 201, description = "创建成功，返回预算 ID", body = String),
        (status = 400, description = "参数错误", body = ErrorResponse),
        (status = 404, description = "分类不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn create_budget_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Json(input): Json<BudgetInput>,
) -> Result<(StatusCode, Json<String>), AppError> {
    let id = write_entry(
        "POST /api/v1/budgets",
        conn,
        emitter.as_deref(),
        WriteOp::CreateBudget,
        move |conn| ledger_budget::create_budget(conn, &input).map(Outcome::Silent),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(id)))
}

#[utoipa::path(
    put,
    path = "/api/v1/budgets/{id}",
    tag = "budgets",
    summary = "更新预算",
    description = "更新金额与可选周期（缺省保持原值）；同分支周期冲突返 400（`budget.period-mismatch`）；不可改 `category_id`；缺失返 404（`budget.not-found`）。",
    request_body = BudgetUpdateInput,
    params(
        ("id" = String, Path, description = "预算 ID")
    ),
    responses(
        (status = 200, description = "更新后的完整预算", body = Budget),
        (status = 400, description = "参数错误", body = ErrorResponse),
        (status = 404, description = "预算不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn update_budget_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
    Json(input): Json<BudgetUpdateInput>,
) -> Result<Json<Budget>, AppError> {
    let updated = write_entry(
        "PUT /api/v1/budgets/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::UpdateBudget,
        move |conn| {
            ledger_budget::update_budget(conn, &id, input.amount_cents, input.period)?;
            let updated = ledger_budget::get_budget(conn, &id)?;
            Ok(Outcome::Silent(updated))
        },
    )
    .await?;
    Ok(Json(updated))
}

#[utoipa::path(
    delete,
    path = "/api/v1/budgets/{id}",
    tag = "budgets",
    summary = "删除预算（软删除，缺失 ID 静默成功）",
    description = "按 `id` 软删除预算（`is_deleted=1`）。与桌面端口径一致，对不存在或已删除的 `id` 不校验存在性，直接静默返回 204 No Content。",
    params(
        ("id" = String, Path, description = "预算 ID")
    ),
    responses(
        (status = 204, description = "删除成功或目标本不存在（无响应体）"),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn delete_budget_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "DELETE /api/v1/budgets/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::DeleteBudget,
        move |conn| ledger_budget::delete_budget(conn, &id).map(Outcome::Silent),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct BudgetYearQuery {
    #[param(value_type = Option<i32>, example = 2025)]
    pub year: Option<String>,
}

fn parse_year_param(raw: Option<&str>) -> Result<Option<i32>, AppError> {
    let Some(s) = raw else {
        return Ok(None);
    };
    let trimmed = s.trim();
    let parsed = trimmed
        .parse::<i32>()
        .map_err(|_| AppError::codedp("budget.year-invalid", format!("年份无效: {s}"), &[s]))?;
    Ok(Some(parsed))
}

#[utoipa::path(
    get,
    path = "/api/v1/budgets/progress",
    tag = "budgets",
    summary = "查询预算进度",
    description = "当年按当月/当年计算净支出（含直接子类）；往年 `year` 按全年回顾且 `monthly` 以 `amount_cents*12` 为 `target_cents`（`amount_cents` 留原值）。仅返回真实预算行，附 `parent_id`/`parent_name`、`over_allocated_cents` 与 `unallocated_pool`（均与 `target_cents` 同单位）。",
    params(BudgetYearQuery),
    responses(
        (status = 200, description = "预算进度列表", body = [BudgetProgress]),
        (status = 400, description = "未来或非法年份", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn budget_progress_handler(
    State(read): State<ReadConn>,
    Query(query): Query<BudgetYearQuery>,
) -> Result<Json<Vec<BudgetProgress>>, AppError> {
    let year = parse_year_param(query.year.as_deref())?;
    read_entry("GET /api/v1/budgets/progress", read.0, move |conn| {
        Ok(Json(ledger_budget::budget_progress_rows_for_year(
            conn,
            Local::now().date_naive(),
            year,
        )?))
    })
    .await
}

#[utoipa::path(
    get,
    path = "/api/v1/budgets/annual-summary",
    tag = "budgets",
    summary = "查询年度预算汇总",
    description = "按顶级分支有效预算年化求和（父有预算取父，无预算取 `Σ子`，孤立/已删父子独立），零双计。`spent_cents` 对齐同口径（父有预算含父+全部直接子类，无预算仅含已设预算子类）。",
    params(BudgetYearQuery),
    responses(
        (status = 200, description = "年度预算汇总", body = BudgetAnnualSummary),
        (status = 400, description = "未来或非法年份", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn budget_annual_summary_handler(
    State(read): State<ReadConn>,
    Query(query): Query<BudgetYearQuery>,
) -> Result<Json<BudgetAnnualSummary>, AppError> {
    let year = parse_year_param(query.year.as_deref())?;
    read_entry("GET /api/v1/budgets/annual-summary", read.0, move |conn| {
        Ok(Json(ledger_budget::budget_annual_summary_for_year(
            conn,
            Local::now().date_naive(),
            year,
        )?))
    })
    .await
}
