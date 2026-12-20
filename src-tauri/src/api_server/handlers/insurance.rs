use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use serde::Deserialize;

use crate::api_server::error::ErrorResponse;
use crate::api_server::state::{EmitterSlot, ReadConn};
use crate::shell_support::read_entry::read_entry;
use crate::shell_support::write_entry::{Outcome, write_entry};
use ledger_infra::db::DbWriteHandle;
use ledger_infra::error::AppError;
use ledger_infra::signals::WriteOp;
use ledger_policy::{Insurer, InsurerInput, InsurerUpdateInput, Policy, PolicyInput, PolicyStats};

#[derive(Debug, Deserialize)]
pub struct ListInsurersQuery {
    pub include_deleted: Option<bool>,
}

#[utoipa::path(
    get,
    path = "/api/v1/policies",
    tag = "insurance",
    summary = "列出所有在用保单",
    description = "返回未删除的保单档案，按创建时间与 ID 排序。",
    responses(
        (status = 200, description = "保单列表", body = [Policy]),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn list_policies_handler(
    State(read): State<ReadConn>,
) -> Result<Json<Vec<Policy>>, AppError> {
    read_entry("GET /api/v1/policies", read.0, move |conn| {
        Ok(Json(ledger_policy::list_policies(conn)?))
    })
    .await
}

#[utoipa::path(
    get,
    path = "/api/v1/policies/stats",
    tag = "insurance",
    summary = "查询保单视角统计",
    description = "按在用保单汇总已付保费、已收理赔/返还、是否已过期，以及只读的 `next_charge_date`（来自桌面端已有订阅计划的待执行期次）。",
    responses(
        (status = 200, description = "保单统计列表", body = [PolicyStats]),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn policy_stats_handler(
    State(read): State<ReadConn>,
) -> Result<Json<Vec<PolicyStats>>, AppError> {
    read_entry("GET /api/v1/policies/stats", read.0, move |conn| {
        Ok(Json(ledger_policy::policy_stats(
            conn,
            chrono::Local::now().date_naive(),
        )?))
    })
    .await
}

#[utoipa::path(
    post,
    path = "/api/v1/policies",
    tag = "insurance",
    summary = "创建保单",
    description = "创建保单档案；`insurer_id` 须指向未删除保司，日期格式 `YYYY-MM-DD`。`coverage_amount_cents` 为空时 `coverage_currency_code` 归一为 `null`。成功返回 201 与保单 ID。",
    request_body = PolicyInput,
    responses(
        (status = 201, description = "创建成功，返回保单 ID", body = String),
        (status = 400, description = "参数错误", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn create_policy_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Json(input): Json<PolicyInput>,
) -> Result<(StatusCode, Json<String>), AppError> {
    let id = write_entry(
        "POST /api/v1/policies",
        conn,
        emitter.as_deref(),
        WriteOp::CreatePolicy,
        move |conn| ledger_policy::create_policy(conn, input, &mut || {}).map(Outcome::Silent),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(id)))
}

#[utoipa::path(
    put,
    path = "/api/v1/policies/{id}",
    tag = "insurance",
    summary = "更新保单",
    description = "按 `id` 更新保单档案；保司未变更时允许保留已软删的历史保司引用。不存在返回 404，成功返回 204。",
    request_body = PolicyInput,
    params(
        ("id" = String, Path, description = "保单 ID")
    ),
    responses(
        (status = 204, description = "更新成功（无响应体）"),
        (status = 400, description = "参数错误", body = ErrorResponse),
        (status = 404, description = "保单不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn update_policy_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
    Json(input): Json<PolicyInput>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "PUT /api/v1/policies/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::UpdatePolicy,
        move |conn| ledger_policy::update_policy(conn, &id, input, &mut || {}).map(Outcome::Silent),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    delete,
    path = "/api/v1/policies/{id}",
    tag = "insurance",
    summary = "删除保单（软删除）",
    description = "按 `id` 软删除保单，不做额外在用引用拦截。不存在或已软删返回 404，成功返回 204。",
    params(
        ("id" = String, Path, description = "保单 ID")
    ),
    responses(
        (status = 204, description = "删除成功（无响应体）"),
        (status = 404, description = "保单不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn delete_policy_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "DELETE /api/v1/policies/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::DeletePolicy,
        move |conn| ledger_policy::delete_policy(conn, &id, &mut || {}).map(Outcome::Silent),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    get,
    path = "/api/v1/insurers",
    tag = "insurance",
    summary = "列出保司",
    description = "默认返回未删除保司，按名称与创建时间排序；传 `include_deleted=true` 包含已软删保司。",
    params(
        ("include_deleted" = Option<bool>, Query, description = "是否包含已软删保司")
    ),
    responses(
        (status = 200, description = "保司列表", body = [Insurer]),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn list_insurers_handler(
    State(read): State<ReadConn>,
    Query(query): Query<ListInsurersQuery>,
) -> Result<Json<Vec<Insurer>>, AppError> {
    let include_deleted = query.include_deleted.unwrap_or(false);
    read_entry("GET /api/v1/insurers", read.0, move |conn| {
        Ok(Json(ledger_policy::list_insurers(conn, include_deleted)?))
    })
    .await
}

#[utoipa::path(
    post,
    path = "/api/v1/insurers",
    tag = "insurance",
    summary = "创建保司",
    description = "创建保司；名称为空或撞在用同名返回 400。成功返回 201 与保司 ID。",
    request_body = InsurerInput,
    responses(
        (status = 201, description = "创建成功，返回保司 ID", body = String),
        (status = 400, description = "参数错误", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn create_insurer_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Json(input): Json<InsurerInput>,
) -> Result<(StatusCode, Json<String>), AppError> {
    let id = write_entry(
        "POST /api/v1/insurers",
        conn,
        emitter.as_deref(),
        WriteOp::CreateInsurer,
        move |conn| ledger_policy::create_insurer(conn, input).map(Outcome::Silent),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(id)))
}

#[utoipa::path(
    put,
    path = "/api/v1/insurers/{id}",
    tag = "insurance",
    summary = "更新保司",
    description = "按 `id` 更新保司名称；`name` 缺省保留原值。不存在或已软删返回 404，成功返回 204。",
    request_body = InsurerUpdateInput,
    params(
        ("id" = String, Path, description = "保司 ID")
    ),
    responses(
        (status = 204, description = "更新成功（无响应体）"),
        (status = 400, description = "参数错误", body = ErrorResponse),
        (status = 404, description = "保司不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn update_insurer_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
    Json(input): Json<InsurerUpdateInput>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "PUT /api/v1/insurers/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::UpdateInsurer,
        move |conn| ledger_policy::update_insurer(conn, &id, input).map(Outcome::Silent),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    delete,
    path = "/api/v1/insurers/{id}",
    tag = "insurance",
    summary = "删除保司（软删除）",
    description = "按 `id` 软删除保司，不做额外在用引用拦截。不存在或已软删返回 404，成功返回 204。",
    params(
        ("id" = String, Path, description = "保司 ID")
    ),
    responses(
        (status = 204, description = "删除成功（无响应体）"),
        (status = 404, description = "保司不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn delete_insurer_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "DELETE /api/v1/insurers/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::DeleteInsurer,
        move |conn| ledger_policy::delete_insurer(conn, &id).map(Outcome::Silent),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
