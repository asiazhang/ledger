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
use ledger_physical_asset::{
    PhysicalAsset, PhysicalAssetDisposeInput, PhysicalAssetInput, PhysicalAssetList,
    PhysicalAssetUpdateInput, PhysicalAssetValuationInput,
};

#[derive(Debug, Deserialize)]
pub struct PhysicalAssetListQuery {
    pub status: Option<String>,
}

#[utoipa::path(
    get,
    path = "/api/v1/physical-assets",
    tag = "physical-assets",
    summary = "列出实物资产及持有总值",
    description = "按状态列出未删除的实物资产（`status` 缺省为 `holding`，合法值 `holding` / `disposed`）。\
                  `holding_total_native_cents` 始终汇总全部未删除 `holding` 资产折合本位币估值（即使查询 `status=disposed`）。",
    params(
        ("status" = Option<String>, Query, description = "资产状态过滤：holding / disposed（缺省 holding）")
    ),
    responses(
        (status = 200, description = "实物资产列表与持有总值", body = PhysicalAssetList),
        (status = 400, description = "status 非法（physical-asset.status-invalid）", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn list_physical_assets_handler(
    State(read): State<ReadConn>,
    Query(query): Query<PhysicalAssetListQuery>,
) -> Result<Json<PhysicalAssetList>, AppError> {
    read_entry("GET /api/v1/physical-assets", read.0, move |conn| {
        let list = ledger_physical_asset::list_physical_assets(conn, query.status.as_deref())?;
        Ok(Json(list))
    })
    .await
}

#[utoipa::path(
    get,
    path = "/api/v1/physical-assets/{id}",
    tag = "physical-assets",
    summary = "按 ID 获取实物资产详情",
    description = "返回未删除实物资产的档案及最新估值；已处置资产的 `current_valuation_native_cents` 为 `null`。",
    params(
        ("id" = String, Path, description = "实物资产 ID")
    ),
    responses(
        (status = 200, description = "实物资产详情", body = PhysicalAsset),
        (status = 404, description = "资产不存在（physical-asset.not-found）", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn get_physical_asset_handler(
    State(read): State<ReadConn>,
    Path(id): Path<String>,
) -> Result<Json<PhysicalAsset>, AppError> {
    read_entry("GET /api/v1/physical-assets/{id}", read.0, move |conn| {
        let asset = ledger_physical_asset::get_physical_asset(conn, &id)?;
        Ok(Json(asset))
    })
    .await
}

#[utoipa::path(
    post,
    path = "/api/v1/physical-assets",
    tag = "physical-assets",
    summary = "创建实物资产档案",
    description = "创建大件实物估值档案并写入初始估值记录。购买价可选（填写须 > 0 且带有效币种）；\
                  `initial_valuation_cents` 必填且 > 0，日期缺省今日且拒绝未来日期。成功返回 201 与资产 ID。",
    request_body = PhysicalAssetInput,
    responses(
        (status = 201, description = "创建成功，返回资产 ID", body = String),
        (status = 400, description = "参数错误（如名称为空、初始估值缺失/非正、未来日期、未知币种）", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn create_physical_asset_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Json(input): Json<PhysicalAssetInput>,
) -> Result<(StatusCode, Json<String>), AppError> {
    let id = write_entry(
        "POST /api/v1/physical-assets",
        conn,
        emitter.as_deref(),
        WriteOp::CreatePhysicalAsset,
        move |conn| {
            ledger_physical_asset::create_physical_asset(conn, input, &mut || {})
                .map(Outcome::Silent)
        },
    )
    .await?;
    Ok((StatusCode::CREATED, Json(id)))
}

#[utoipa::path(
    put,
    path = "/api/v1/physical-assets/{id}",
    tag = "physical-assets",
    summary = "更新实物资产基本信息",
    description = "更新名称及可选的购买日期、购买价与购买币种（不含估值与状态）。不存在返回 404，成功返回 204 No Content。",
    request_body = PhysicalAssetUpdateInput,
    params(
        ("id" = String, Path, description = "实物资产 ID")
    ),
    responses(
        (status = 204, description = "更新成功（无响应体）"),
        (status = 400, description = "参数错误", body = ErrorResponse),
        (status = 404, description = "资产不存在（physical-asset.not-found）", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn update_physical_asset_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
    Json(input): Json<PhysicalAssetUpdateInput>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "PUT /api/v1/physical-assets/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::UpdatePhysicalAsset,
        move |conn| {
            ledger_physical_asset::update_physical_asset(conn, &id, input, &mut || {})
                .map(Outcome::Silent)
        },
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/v1/physical-assets/{id}/valuations",
    tag = "physical-assets",
    summary = "追加实物资产估值记录",
    description = "追加一条估值记录（`amount_cents > 0`、币种必填、日期缺省今日且拒绝未来日期）。\
                  与既有行为一致，不拦截已 `disposed` 资产（其 `current_valuation_native_cents` 仍为 `null`）。\
                  不存在返回 404，成功返回 204 No Content。",
    request_body = PhysicalAssetValuationInput,
    params(
        ("id" = String, Path, description = "实物资产 ID")
    ),
    responses(
        (status = 204, description = "追加成功（无响应体）"),
        (status = 400, description = "参数错误（如估值缺失/非正、未来日期、未知币种）", body = ErrorResponse),
        (status = 404, description = "资产不存在（physical-asset.not-found）", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn update_physical_asset_valuation_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
    Json(input): Json<PhysicalAssetValuationInput>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "POST /api/v1/physical-assets/{id}/valuations",
        conn,
        emitter.as_deref(),
        WriteOp::UpdatePhysicalAssetValuation,
        move |conn| {
            ledger_physical_asset::update_physical_asset_valuation(conn, &id, input, &mut || {})
                .map(Outcome::Silent)
        },
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/v1/physical-assets/{id}/dispose",
    tag = "physical-assets",
    summary = "处置实物资产",
    description = "将资产标记为 `disposed` 并写入处置日期与可选处置价（允许为 0）。\
                  `disposal_date` 必填且不得为未来或早于购买日期；与既有行为一致，不拦截已 `disposed` 资产的重复处置。\
                  不存在返回 404，成功返回 204 No Content。",
    request_body = PhysicalAssetDisposeInput,
    params(
        ("id" = String, Path, description = "实物资产 ID")
    ),
    responses(
        (status = 204, description = "处置成功（无响应体）"),
        (status = 400, description = "参数错误（如处置日期缺失/未来/早于购买日期、处置价为负）", body = ErrorResponse),
        (status = 404, description = "资产不存在（physical-asset.not-found）", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn dispose_physical_asset_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
    Json(input): Json<PhysicalAssetDisposeInput>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "POST /api/v1/physical-assets/{id}/dispose",
        conn,
        emitter.as_deref(),
        WriteOp::DisposePhysicalAsset,
        move |conn| {
            ledger_physical_asset::dispose_physical_asset(conn, &id, input, &mut || {})
                .map(Outcome::Silent)
        },
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    delete,
    path = "/api/v1/physical-assets/{id}",
    tag = "physical-assets",
    summary = "删除实物资产（软删除）",
    description = "软删除指定实物资产。不存在或已删除返回 404，成功返回 204 No Content。",
    params(
        ("id" = String, Path, description = "实物资产 ID")
    ),
    responses(
        (status = 204, description = "删除成功（无响应体）"),
        (status = 404, description = "资产不存在（physical-asset.not-found）", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn delete_physical_asset_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "DELETE /api/v1/physical-assets/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::DeletePhysicalAsset,
        move |conn| {
            ledger_physical_asset::delete_physical_asset(conn, &id, &mut || {}).map(Outcome::Silent)
        },
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
