use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use serde::Deserialize;

use crate::api_server::error::ErrorResponse;
use crate::api_server::state::{EmitterSlot, ReadConn};
use crate::read_entry::read_entry;
use crate::write_entry::{Outcome, write_entry};
use ledger_infra::db::DbWriteHandle;
use ledger_infra::error::AppError;
use ledger_infra::signals::WriteOp;
use ledger_item::{ItemDailyCost, ItemDisposeInput, ItemInput, ItemWithDailyCost};

#[derive(Debug, Deserialize)]
pub struct ItemCostQuery {
    pub reference_date: Option<String>,
}

#[utoipa::path(
    get,
    path = "/api/v1/items",
    tag = "item",
    summary = "列出所有在用及已处置物品",
    description = "返回未删除物品及其日均使用成本字段；在用物品算至今天，已处置物品停算至 disposal_date 并扣除残值。",
    responses(
        (status = 200, description = "物品列表", body = [ItemWithDailyCost]),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn list_items_handler(
    State(read): State<ReadConn>,
) -> Result<Json<Vec<ItemWithDailyCost>>, AppError> {
    read_entry("GET /api/v1/items", read.0, move |conn| {
        Ok(Json(ledger_item::list_items(conn)?))
    })
    .await
}

#[utoipa::path(
    get,
    path = "/api/v1/items/{id}/cost",
    tag = "item",
    summary = "测算单件物品日均使用成本",
    description = "可选 `reference_date`（`YYYY-MM-DD`）指定结算日；缺省时在用物品算至今天，已处置物品算至 `disposal_date`。",
    params(
        ("id" = String, Path, description = "物品 ID"),
        ("reference_date" = Option<String>, Query, description = "参考截止日期（YYYY-MM-DD）")
    ),
    responses(
        (status = 200, description = "日均使用成本", body = ItemDailyCost),
        (status = 400, description = "日期非法或早于购买日", body = ErrorResponse),
        (status = 404, description = "物品不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn calculate_item_cost_handler(
    State(read): State<ReadConn>,
    Path(id): Path<String>,
    Query(query): Query<ItemCostQuery>,
) -> Result<Json<ItemDailyCost>, AppError> {
    read_entry("GET /api/v1/items/{id}/cost", read.0, move |conn| {
        Ok(Json(ledger_item::calculate_item_cost(
            conn,
            &id,
            query.reference_date.as_deref(),
        )?))
    })
    .await
}

#[utoipa::path(
    post,
    path = "/api/v1/items",
    tag = "item",
    summary = "创建物品（须绑定已有支出交易）",
    description = "`purchase_transaction_id` 必填且指向未删除的 `expense` 交易（1:1 唯一）；创建时以该交易覆盖 `purchase_date`、`total_cost_cents` 与 `currency_code`。缺失/非支出/查无或已删/重复绑定分别返回 `item.purchase-link-required`、`item.purchase-tx-not-expense`、`item.purchase-tx-not-found`（400）、`item.purchase-link-taken`。",
    request_body = ItemInput,
    responses(
        (status = 201, description = "创建成功，返回物品 ID", body = String),
        (status = 400, description = "参数或溯源校验失败", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn create_item_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Json(input): Json<ItemInput>,
) -> Result<(StatusCode, Json<String>), AppError> {
    let id = write_entry(
        "POST /api/v1/items",
        conn,
        emitter.as_deref(),
        WriteOp::CreateItem,
        move |conn| ledger_item::create_item(conn, input, &mut || {}).map(Outcome::Silent),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(id)))
}

#[utoipa::path(
    put,
    path = "/api/v1/items/{id}",
    tag = "item",
    summary = "更新物品（自包含总成本）",
    description = "更新物品档案与自包含 `total_cost_cents`；`purchase_transaction_id` 传 `null` 保留既有溯源链接，传新 ID 则按新建规则重新校验并覆盖日期/金额/币种。不存在返回 404，成功返回 204。",
    request_body = ItemInput,
    params(
        ("id" = String, Path, description = "物品 ID")
    ),
    responses(
        (status = 204, description = "更新成功（无响应体）"),
        (status = 400, description = "参数或溯源校验失败", body = ErrorResponse),
        (status = 404, description = "物品不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn update_item_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
    Json(input): Json<ItemInput>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "PUT /api/v1/items/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::UpdateItem,
        move |conn| ledger_item::update_item(conn, &id, input, &mut || {}).map(Outcome::Silent),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/v1/items/{id}/dispose",
    tag = "item",
    summary = "处置物品",
    description = "将物品置为 `disposed`，记录 `disposal_date`（`YYYY-MM-DD`，不得早于购买日或晚于今天）、必填处置方式 `disposal_method`（`scrapped`/`gifted`/`lost` 强制残值归空）、可选非负残值 `residual_value_cents` 与可选处置备注 `disposal_note`。缺失处置方式返回 `item.disposal-method-required`（400），不存在返回 404，成功返回 204。",
    request_body = ItemDisposeInput,
    params(
        ("id" = String, Path, description = "物品 ID")
    ),
    responses(
        (status = 204, description = "处置成功（无响应体）"),
        (status = 400, description = "处置参数非法", body = ErrorResponse),
        (status = 404, description = "物品不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn dispose_item_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
    Json(input): Json<ItemDisposeInput>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "POST /api/v1/items/{id}/dispose",
        conn,
        emitter.as_deref(),
        WriteOp::DisposeItem,
        move |conn| ledger_item::dispose_item(conn, &id, input, &mut || {}).map(Outcome::Silent),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/v1/items/{id}/restore",
    tag = "item",
    summary = "恢复物品为在用状态",
    description = "撤销处置状态，将物品置回 `in_use` 并清空处置日期、残值、处置方式与处置备注。不存在返回 404，成功返回 204。",
    params(
        ("id" = String, Path, description = "物品 ID")
    ),
    responses(
        (status = 204, description = "恢复成功（无响应体）"),
        (status = 404, description = "物品不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn restore_item_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "POST /api/v1/items/{id}/restore",
        conn,
        emitter.as_deref(),
        WriteOp::RestoreItem,
        move |conn| ledger_item::restore_item(conn, &id, &mut || {}).map(Outcome::Silent),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    delete,
    path = "/api/v1/items/{id}",
    tag = "item",
    summary = "删除物品（软删除）",
    description = "按 `id` 软删除物品并释放对应购买交易的溯源占用。不存在或已软删返回 404，成功返回 204。",
    params(
        ("id" = String, Path, description = "物品 ID")
    ),
    responses(
        (status = 204, description = "删除成功（无响应体）"),
        (status = 404, description = "物品不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn delete_item_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "DELETE /api/v1/items/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::DeleteItem,
        move |conn| ledger_item::delete_item(conn, &id, &mut || {}).map(Outcome::Silent),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
