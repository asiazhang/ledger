use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;

use crate::api_server::error::ErrorResponse;
use crate::api_server::state::{EmitterSlot, ReadConn};
use crate::shell_support::read_entry::read_entry;
use crate::shell_support::write_entry::{Outcome, write_entry};
use ledger_infra::db::DbWriteHandle;
use ledger_infra::error::AppError;
use ledger_infra::signals::WriteOp;
use ledger_savings_goal::{SavingsGoalInput, SavingsGoalProgress, SavingsGoalUpdateInput};

#[utoipa::path(
    get,
    path = "/api/v1/savings-goals",
    tag = "savings-goals",
    summary = "列出储蓄目标及蓄水进度",
    description = "唯一列表读口：同一读事务内返回全部未删除储蓄目标及基于当前日期的蓄水进度。\
                  已存金额为关联真实账户余额（投资账户加实时持仓市值）折本位币汇总；\
                  已归档或已删关联账户不计入并列于 `excluded_account_ids`，未估值持仓数列于 `unpriced_holdings_count`。\
                  手填 `planned_monthly_cents` 优先（`pace_source: \"manual\"`），否则汇总目标外转入的生效定时转账计划折本位币月存（`pace_source: \"plan\"`）。",
    responses(
        (status = 200, description = "储蓄目标与进度列表", body = [SavingsGoalProgress]),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn list_savings_goal_progress_handler(
    State(read): State<ReadConn>,
) -> Result<Json<Vec<SavingsGoalProgress>>, AppError> {
    read_entry("GET /api/v1/savings-goals", read.0, move |conn| {
        let rows = ledger_savings_goal::list_savings_goal_progress(
            conn,
            chrono::Local::now().date_naive(),
        )?;
        Ok(Json(rows))
    })
    .await
}

#[utoipa::path(
    post,
    path = "/api/v1/savings-goals",
    tag = "savings-goals",
    summary = "创建储蓄目标",
    description = "创建虚拟储蓄目标，可在同一请求内传入 `account_ids`（0 至多个真实账户，类型限 cash/bank/ewallet/investment/other 且未归档、未隐藏、未删）\
                  与 `planned_monthly_cents` 原子落库。名称为空返回 400 `savings-goal.name-required`；\
                  账户不可关联返回 `savings-goal.account-type-not-allowed`，账户被其他活跃目标占用返回 `savings-goal.account-already-bound`。\
                  成功返回 201 与目标 ID。",
    request_body = SavingsGoalInput,
    responses(
        (status = 201, description = "创建成功，返回目标 ID", body = String),
        (status = 400, description = "参数错误（如名称为空、目标金额非正、计划月存非正、账户不可关联或被占用）", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn create_savings_goal_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Json(input): Json<SavingsGoalInput>,
) -> Result<(StatusCode, Json<String>), AppError> {
    let id = write_entry(
        "POST /api/v1/savings-goals",
        conn,
        emitter.as_deref(),
        WriteOp::CreateSavingsGoal,
        move |conn| ledger_savings_goal::create_savings_goal(conn, &input).map(Outcome::Silent),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(id)))
}

#[utoipa::path(
    put,
    path = "/api/v1/savings-goals/{id}",
    tag = "savings-goals",
    summary = "更新储蓄目标",
    description = "按 `id` 更新目标名称、目标金额、截止日期、手动计划月存 `planned_monthly_cents` 与关联账户名单 `account_ids`（全量替换）。\
                  名称会 trim；不联动修改真实账户。不存在返回 404，成功返回 204 No Content。",
    request_body = SavingsGoalUpdateInput,
    params(
        ("id" = String, Path, description = "储蓄目标 ID")
    ),
    responses(
        (status = 204, description = "更新成功（无响应体）"),
        (status = 400, description = "参数错误（如名称为空、目标金额或计划月存非正）", body = ErrorResponse),
        (status = 404, description = "目标不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn update_savings_goal_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
    Json(input): Json<SavingsGoalUpdateInput>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "PUT /api/v1/savings-goals/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::UpdateSavingsGoal,
        move |conn| {
            ledger_savings_goal::update_savings_goal(conn, &id, &input).map(Outcome::Silent)
        },
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/v1/savings-goals/{id}/archive",
    tag = "savings-goals",
    summary = "归档储蓄目标",
    description = "将储蓄目标状态置为 `archived`，记录归档时刻余额快照 `archived_saved_cents` 并释放账户互斥占用。已归档时返回 400 `savings-goal.already-archived`；不存在返回 404，成功返回 204 No Content。",
    params(
        ("id" = String, Path, description = "储蓄目标 ID")
    ),
    responses(
        (status = 204, description = "归档成功（无响应体）"),
        (status = 400, description = "目标已归档（savings-goal.already-archived）", body = ErrorResponse),
        (status = 404, description = "目标不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn archive_savings_goal_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "POST /api/v1/savings-goals/{id}/archive",
        conn,
        emitter.as_deref(),
        WriteOp::ArchiveSavingsGoal,
        move |conn| ledger_savings_goal::archive_savings_goal(conn, &id).map(Outcome::Silent),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/v1/savings-goals/{id}/unarchive",
    tag = "savings-goals",
    summary = "取消归档储蓄目标",
    description = "将储蓄目标状态恢复为 `active` 并清空归档余额快照。原关联账户已被其他活跃目标占用时返回 400 `savings-goal.unarchive-account-conflict`；已是进行中状态时返回 400 `savings-goal.already-active`。不存在返回 404，成功返回 204 No Content。",
    params(
        ("id" = String, Path, description = "储蓄目标 ID")
    ),
    responses(
        (status = 204, description = "取消归档成功（无响应体）"),
        (status = 400, description = "原关联账户被其他活跃目标占用（savings-goal.unarchive-account-conflict）", body = ErrorResponse),
        (status = 400, description = "目标已是进行中状态（savings-goal.already-active）", body = ErrorResponse),
        (status = 404, description = "目标不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn unarchive_savings_goal_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "POST /api/v1/savings-goals/{id}/unarchive",
        conn,
        emitter.as_deref(),
        WriteOp::UnarchiveSavingsGoal,
        move |conn| ledger_savings_goal::unarchive_savings_goal(conn, &id).map(Outcome::Silent),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    delete,
    path = "/api/v1/savings-goals/{id}",
    tag = "savings-goals",
    summary = "删除储蓄目标（仅软删除目标）",
    description = "软删除目标及其账户关联关系，不删除关联真实账户、不要求余额为零。不存在返回 404，成功返回 204 No Content。",
    params(
        ("id" = String, Path, description = "储蓄目标 ID")
    ),
    responses(
        (status = 204, description = "删除成功（无响应体）"),
        (status = 404, description = "目标不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn delete_savings_goal_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "DELETE /api/v1/savings-goals/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::DeleteSavingsGoal,
        move |conn| ledger_savings_goal::delete_savings_goal(conn, &id).map(Outcome::Silent),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
