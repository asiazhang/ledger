use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;

use crate::api_server::error::ErrorResponse;
use crate::api_server::state::{EmitterSlot, ReadConn};
use crate::read_entry::read_entry;
use crate::write_entry::{Outcome, write_entry};
use ledger_categories::{Category, CategoryInput, CategoryUpdateInput};
use ledger_infra::db::DbWriteHandle;
use ledger_infra::error::AppError;
use ledger_infra::signals::WriteOp;

#[utoipa::path(
    get,
    path = "/api/v1/categories",
    tag = "categories",
    summary = "列出所有分类",
    description = "返回全部分类（含种子数据），`kind` 为 `income` / `expense`，支持两级分类体系（`parent_id`）。",
    responses(
        (status = 200, description = "分类列表", body = [Category]),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn list_categories_handler(
    State(read): State<ReadConn>,
) -> Result<Json<Vec<ledger_categories::Category>>, AppError> {
    read_entry("GET /api/v1/categories", read.0, move |conn| {
        Ok(Json(ledger_categories::list_categories(conn, false)?))
    })
    .await
}

#[utoipa::path(
    post,
    path = "/api/v1/categories",
    tag = "categories",
    summary = "创建分类（按自然键幂等）",
    description = "按 `name` + `kind` + `parent_id` 幂等创建分类：已存在同名同类型同父分类且未删除的分类时，\
                  直接返回已有分类的 `id`，不重复插入、不报错。`parent_id` 为 `null` 表示顶级分类。",
    request_body = CategoryInput,
    responses(
        (status = 201, description = "创建成功，返回分类 ID", body = String),
        (status = 400, description = "参数错误", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn create_category_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    body: String,
) -> Result<(StatusCode, Json<String>), AppError> {
    let input: CategoryInput = serde_json::from_str(&body)
        .map_err(|e| AppError::coded("api.invalid-json", format!("请求体 JSON 无效: {e}")))?;
    write_entry(
        "POST /api/v1/categories",
        conn,
        emitter.as_deref(),
        WriteOp::CreateCategory,
        move |conn| ledger_categories::create_category_idempotent(conn, input).map(Outcome::Silent),
    )
    .await
    .map(|id| (StatusCode::CREATED, Json(id)))
}

#[utoipa::path(
    put,
    path = "/api/v1/categories/{id}",
    tag = "categories",
    summary = "修改分类（改名/图标/父级）",
    description = "按 `id` 更新分类，`parent_id` 与 `icon` 缺席表示不改、传 `null` 表示清空。\
                  不支持分类排序。不存在返回 404。",
    request_body = CategoryUpdateInput,
    params(
        ("id" = String, Path, description = "分类 ID")
    ),
    responses(
        (status = 200, description = "更新后的完整分类", body = Category),
        (status = 400, description = "参数错误（如自引用、父分类类型不一致、移动导致同分支预算周期不一致 `category.budget-period-mismatch`）", body = ErrorResponse),
        (status = 404, description = "分类或父分类不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn update_category_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
    Json(input): Json<CategoryUpdateInput>,
) -> Result<Json<Category>, AppError> {
    let updated = write_entry(
        "PUT /api/v1/categories/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::UpdateCategory,
        move |conn| {
            ledger_categories::update_category(conn, &id, input)?;
            let updated = ledger_categories::get_category(conn, &id)?;
            Ok(Outcome::Silent(updated))
        },
    )
    .await?;
    Ok(Json(updated))
}

#[utoipa::path(
    delete,
    path = "/api/v1/categories/{id}",
    tag = "categories",
    summary = "删除分类（软删除）",
    description = "按 `id` 软删除分类（`is_deleted=1`）。**不校验引用**（与 UI 行为一致）。\
                  不存在的 id 返回 404。成功返回 204 No Content。",
    params(
        ("id" = String, Path, description = "分类 ID")
    ),
    responses(
        (status = 204, description = "删除成功（无响应体）"),
        (status = 404, description = "分类不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn delete_category_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    write_entry(
        "DELETE /api/v1/categories/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::DeleteCategory,
        move |conn| ledger_categories::delete_category(conn, &id).map(Outcome::Silent),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
