use axum::Json;
use axum::extract::{Path, Query, State};
use serde::Deserialize;

use crate::api_server::error::{ApiError, ErrorResponse, enrich_jit_message};
use crate::api_server::state::{EmitterSlot, ReadConn};
use crate::read_entry::{read_entry, read_entry_on_write};
use crate::write_entry::{Outcome, write_entry};
use ledger_infra::db::DbWriteHandle;
use ledger_infra::error::AppError;
use ledger_infra::signals::WriteOp;
use ledger_investment::{TransactionConvert, TransactionSplit, TransactionTrade};
use ledger_transaction::amount::TransactionKind;
use ledger_transaction::{
    CreateTransactionResult, DeleteTransactionResult, Transaction, TransactionBatchInput,
    TransactionListFilter, TransactionListResult, TransactionOrderSummary, TransactionSearchResult,
    UpdateTransactionInput,
};

#[derive(Debug, Deserialize)]
pub struct TransactionSearchQuery {
    pub query: String,
    pub page: Option<usize>,
    pub page_size: Option<usize>,
    pub amount_min_cents: Option<i64>,
    pub amount_max_cents: Option<i64>,
    pub date_from: Option<String>,
    pub date_to: Option<String>,
}

const HTTP_MAX_PAGE_SIZE: usize = 100;

fn validate_http_page_size(page_size: usize) -> Result<(), AppError> {
    if page_size > HTTP_MAX_PAGE_SIZE {
        let requested = page_size.to_string();
        let cap = HTTP_MAX_PAGE_SIZE.to_string();
        return Err(AppError::codedp(
            "transaction.page-size-over-cap",
            format!("page_size {requested} 超过单页上限 {cap}"),
            &[&requested, &cap],
        ));
    }
    Ok(())
}

fn enforce_http_page_bounds(
    mut filter: TransactionListFilter,
) -> Result<TransactionListFilter, AppError> {
    if let Some(page_size) = filter.page_size {
        validate_http_page_size(page_size)?;
    } else if filter.limit.is_none() {
        filter.page_size = Some(HTTP_MAX_PAGE_SIZE);
    }
    if let Some(limit) = filter.limit
        && (limit < 0 || limit > HTTP_MAX_PAGE_SIZE as i64)
    {
        let requested = limit.to_string();
        let cap = HTTP_MAX_PAGE_SIZE.to_string();
        return Err(AppError::codedp(
            "transaction.limit-out-of-range",
            format!("limit {requested} 超出允许范围（0 到 {cap}，负值无上限仅限 IPC）"),
            &[&requested, &cap],
        ));
    }
    Ok(filter)
}

#[utoipa::path(
    get,
    path = "/api/v1/transactions",
    tag = "transactions",
    summary = "列出交易（可按日期/账户/类型过滤 + 服务端分页）",
    description = "读回/列表唯一入口：返回 `{items, total}`，过滤参数（from/to、account_id、\
                  involving_account_id、merchant_id、policy_id、category_id、instrument_id、refund_of_transaction_id、kinds、\
                  uncategorized_only、hide_investment_related、limit、page/page_size）全部可选；默认按日期倒序稳定排序。\
                  HTTP 单请求行数上限 100：缺省不再返回全部（等价 page_size=100），\
                  读全部须按 total 翻页取齐；超限或负值报 400 码化错误。\
                  读回与分页见 GET /api/v1/knowledge「对账与分页纪律」节；行携带 `source` 来源字段（读时反查推导），\
                  无来源交易为`null`。",
    params(
        ("from" = Option<String>, Query, description = "起始日期（含），YYYY-MM-DD"),
        ("to" = Option<String>, Query, description = "结束日期（含），YYYY-MM-DD"),
        ("account_id" = Option<String>, Query, description = "按转出账户过滤"),
        ("involving_account_id" = Option<String>, Query, description = "涉及账户过滤（account_id、to_account_id 或出资账户 funding_account_id 任一命中即算：含转账两侧与带出资账户买卖的出资端）"),
        ("merchant_id" = Option<String>, Query, description = "按商户过滤（含软删商户的历史交易）"),
        ("policy_id" = Option<String>, Query, description = "按保单 ID 过滤（命中 transactions.policy_id，含软删保单的历史交易）；与其余维度 AND 组合"),
        ("category_id" = Option<String>, Query, description = "按分类精确过滤（不含子分类，含软删分类的历史交易）"),
        ("uncategorized_only" = Option<bool>, Query, description = "true 时仅返回无分类交易；与 category_id 同携按 AND 组合"),
        ("hide_investment_related" = Option<bool>, Query, description = "true 时隐藏投资相关流水：转出 / 转入 / 出资三端任一端为投资类型账户的行被排除（按账户不按分类，ADR-0136）；与其余维度 AND 组合，缺省或 false 行为不变"),
        ("instrument_id" = Option<String>, Query, description = "按标的过滤（ADR-0107）：命中证券交易扩展表中该标的的 buy/sell 行，convert 任一腿命中即算（转入腿同算）；与其余维度 AND 组合"),
        ("refund_of_transaction_id" = Option<String>, Query, description = "按退款关联的原支出交易 ID 精确过滤（命中 refund_of_transaction_id = ?，复用索引 idx_transactions_refund）；与其余维度 AND 组合"),
        ("kinds" = Option<Vec<TransactionKind>>, Query, description = "交易类型集合过滤（唯一类型维度，手动多选与下钻共用）：逗号分隔单参数如 expense,refund（同时承担单值与多值，取代原单值 kind 参数），命中 kind IN (...)；与其余维度 AND 组合，非法值 4xx"),
        ("limit" = Option<i64>, Query, description = "取前 N 条，须在 0 到 100 之间，超范围报 400；与 page_size 互斥，仅携 limit 时按 limit 截取"),
        ("page" = Option<usize>, Query, description = "页码，从 1 开始，默认 1"),
        ("page_size" = Option<usize>, Query, description = "每页条数，上限 100，超过报 400 码化错误；缺省等价 page_size=100（total 恒返回）"),
        ("sort_by" = Option<String>, Query, description = "排序字段（可选）：date / kind / amount（amount 按本位币折算额 amount_native_cents 排序）；缺省按日期倒序稳定排序"),
        ("sort_dir" = Option<String>, Query, description = "排序方向（可选）：asc / desc；缺省随 sort_by（date/amount 为 desc，kind 为 asc）")
    ),
    responses(
        (status = 200, description = "交易分页结果 {items, total, summary}", body = TransactionListResult),
        (status = 400, description = "分页参数超上限：page_size > 100（transaction.page-size-over-cap）或 limit 超范围/负值（transaction.limit-out-of-range）", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn list_transactions_handler(
    State(read): State<ReadConn>,
    Query(query): Query<TransactionListFilter>,
) -> Result<Json<TransactionListResult>, ApiError> {
    let query = enforce_http_page_bounds(query)?;
    read_entry("GET /api/v1/transactions", read.0, move |conn| {
        let result = ledger_transaction::list_transactions_internal(conn, &query)?;
        Ok(Json(result))
    })
    .await
    .map_err(ApiError)
}

#[utoipa::path(
    post,
    path = "/api/v1/transactions/batch",
    tag = "transactions",
    summary = "批量创建交易（默认去重，支持 dry_run 预演）",
    description = "批量创建交易（`dedup` 默认 true）：幂等键优先、内容哈希兜底去重；\
                  单行校验失败返回 `success: false` 附中文 `error`、不影响其余行；非法 `kind` \
                  属请求体格式错误、整批 4xx。\
                  传 `dry_run: true` 时在事务内跑真实写路径后强制回滚，零落库、零信号副作用。",
    request_body = TransactionBatchInput,
    responses(
        (status = 200, description = "逐条创建或预演结果（含 duplicate 标记）", body = [CreateTransactionResult]),
        (status = 400, description = "请求体格式错误", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn batch_create_transactions_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Json(body): Json<TransactionBatchInput>,
) -> Result<Json<Vec<CreateTransactionResult>>, ApiError> {
    if body.dry_run {
        let results = read_entry_on_write(
            "POST /api/v1/transactions/batch (dry_run)",
            conn,
            move |conn| {
                ledger_transaction::TransactionBatch::dry_run_with_error_formatter(
                    conn,
                    body.transactions,
                    body.dedup,
                    enrich_jit_message,
                )
            },
        )
        .await?;
        return Ok(Json(results));
    }
    let results = write_entry(
        "POST /api/v1/transactions/batch",
        conn,
        emitter.as_deref(),
        WriteOp::BatchCreateTransactions,
        move |conn| {
            ledger_transaction::TransactionBatch::run_with_error_formatter(
                conn,
                body.transactions,
                body.dedup,
                enrich_jit_message,
            )
            .map(|outcome| Outcome::Evidenced(outcome.results, outcome.evidence))
        },
    )
    .await?;
    Ok(Json(results))
}

#[utoipa::path(
    get,
    path = "/api/v1/transactions/{id}",
    tag = "transactions",
    summary = "按 id 查询单笔交易",
    description = "返回单笔未删除交易明细（含 `fundings` / `purchases` / `source`）；不存在或已软删返回 404。",
    params(
        ("id" = String, Path, description = "交易 ID")
    ),
    responses(
        (status = 200, description = "交易详情", body = Transaction),
        (status = 404, description = "交易不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn get_transaction_handler(
    State(read): State<ReadConn>,
    Path(id): Path<String>,
) -> Result<Json<Transaction>, ApiError> {
    read_entry("GET /api/v1/transactions/{id}", read.0, move |conn| {
        Ok(Json(ledger_transaction::get_transaction_internal(
            conn, &id,
        )?))
    })
    .await
    .map_err(ApiError)
}

#[utoipa::path(
    get,
    path = "/api/v1/transactions/search",
    tag = "transactions",
    summary = "全文检索交易",
    description = "按关键词与可选金额/日期范围全文检索交易，返回当前页与全量命中本位币汇总；`page_size` 上限 100。",
    params(
        ("query" = String, Query, description = "检索关键词（可为空，配合范围过滤使用）"),
        ("page" = Option<usize>, Query, description = "页码，从 1 开始，默认 1"),
        ("page_size" = Option<usize>, Query, description = "每页条数，默认 20，上限 100"),
        ("amount_min_cents" = Option<i64>, Query, description = "本位币最小金额（分，含）"),
        ("amount_max_cents" = Option<i64>, Query, description = "本位币最大金额（分，含）"),
        ("date_from" = Option<String>, Query, description = "起始日期（含），YYYY-MM-DD"),
        ("date_to" = Option<String>, Query, description = "结束日期（含），YYYY-MM-DD")
    ),
    responses(
        (status = 200, description = "检索结果", body = TransactionSearchResult),
        (status = 400, description = "page_size 超上限", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn search_transactions_handler(
    State(read): State<ReadConn>,
    Query(query): Query<TransactionSearchQuery>,
) -> Result<Json<TransactionSearchResult>, ApiError> {
    let page_size = query.page_size.unwrap_or(20);
    validate_http_page_size(page_size).map_err(ApiError)?;
    let page = query.page.unwrap_or(1);
    read_entry("GET /api/v1/transactions/search", read.0, move |conn| {
        let result = ledger_transaction::search_transactions_internal(
            conn,
            &query.query,
            page,
            page_size,
            query.amount_min_cents,
            query.amount_max_cents,
            query.date_from.as_deref(),
            query.date_to.as_deref(),
        )?;
        Ok(Json(result))
    })
    .await
    .map_err(ApiError)
}

#[utoipa::path(
    get,
    path = "/api/v1/transactions/orders/{source_order_no}",
    tag = "transactions",
    summary = "按来源订单号汇总关联交易",
    description = "返回同一 `source_order_no` 下全部未删除交易及笔数、总额与各账户出资汇总。",
    params(
        ("source_order_no" = String, Path, description = "来源订单号")
    ),
    responses(
        (status = 200, description = "订单汇总", body = TransactionOrderSummary),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn get_transaction_order_summary_handler(
    State(read): State<ReadConn>,
    Path(source_order_no): Path<String>,
) -> Result<Json<TransactionOrderSummary>, ApiError> {
    read_entry(
        "GET /api/v1/transactions/orders/{source_order_no}",
        read.0,
        move |conn| {
            Ok(Json(ledger_transaction::get_transaction_order_summary(
                conn,
                &source_order_no,
            )?))
        },
    )
    .await
    .map_err(ApiError)
}

#[utoipa::path(
    put,
    path = "/api/v1/transactions/{id}",
    tag = "transactions",
    summary = "按 id 全字段替换交易（编辑）",
    description = "按 id 全字段替换交易（幂等键不可编辑，校验与创建一致）；\
                  已有部分卖出的买入拒绝修改；不存在的 id 返回 404。纠错纪律见 GET /api/v1/knowledge「纠错纪律」节。",
    request_body = UpdateTransactionInput,
    params(
        ("id" = String, Path, description = "交易 ID")
    ),
    responses(
        (status = 200, description = "更新后的完整交易", body = Transaction),
        (status = 400, description = "参数错误（如转账缺目标账户、部分卖出的买入、买卖标的不存在）", body = ErrorResponse),
        (status = 404, description = "交易不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn update_transaction_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
    Json(input): Json<UpdateTransactionInput>,
) -> Result<Json<Transaction>, ApiError> {
    let updated = write_entry(
        "PUT /api/v1/transactions/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::UpdateTransaction,
        move |conn| {
            let evidence =
                ledger_transaction::update_transaction_internal(conn, &id, input.into())?;
            let updated = ledger_transaction::get_transaction_internal(conn, &id)?;
            Ok(Outcome::Evidenced(updated, evidence))
        },
    )
    .await?;
    Ok(Json(updated))
}

#[utoipa::path(
    delete,
    path = "/api/v1/transactions/{id}",
    tag = "transactions",
    summary = "删除交易（软删除）",
    description = "按 `id` 软删除交易（`is_deleted=1`）。buy 交易同步清理关联持仓\
                  （`security_lots` / `security_transactions`）；部分卖出的买入会级联软删\
                  其持仓批次的在用 sell，并在响应体 `cascaded_sell_ids` 中精确返回被级联删除的 sell ID。\
                  sell 删除回补持仓扣减并清空卖出匹配。\
                  删除后该交易不再占用去重位，重跑批量导入会重新写入（`duplicate: false`）。\
                  不存在的 id 返回 404。成功返回 200 OK JSON。",
    params(
        ("id" = String, Path, description = "交易 ID")
    ),
    responses(
        (status = 200, description = "删除成功，返回被删交易 ID 与级联软删的 sell ID 列表", body = DeleteTransactionResult),
        (status = 404, description = "交易不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn delete_transaction_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
) -> Result<Json<DeleteTransactionResult>, ApiError> {
    let result = write_entry(
        "DELETE /api/v1/transactions/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::DeleteTransaction,
        move |conn| ledger_transaction::delete_with_cascades(conn, &id).map(Outcome::Silent),
    )
    .await?;
    Ok(Json(result))
}

#[utoipa::path(
    get,
    path = "/api/v1/transactions/{id}/trade",
    tag = "transactions",
    summary = "读取买卖交易明细（buy / sell）",
    params(
        ("id" = String, Path, description = "交易 ID")
    ),
    responses(
        (status = 200, description = "买卖明细", body = TransactionTrade),
        (status = 404, description = "交易不存在或非 buy/sell 类型（trade.detail-not-found）", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn get_transaction_trade_handler(
    State(read): State<ReadConn>,
    Path(id): Path<String>,
) -> Result<Json<TransactionTrade>, ApiError> {
    read_entry("GET /api/v1/transactions/{id}/trade", read.0, move |conn| {
        Ok(Json(ledger_investment::get_transaction_trade(conn, &id)?))
    })
    .await
    .map_err(ApiError)
}

#[utoipa::path(
    get,
    path = "/api/v1/transactions/{id}/convert",
    tag = "transactions",
    summary = "读取基金转换明细（convert）",
    params(
        ("id" = String, Path, description = "交易 ID")
    ),
    responses(
        (status = 200, description = "转换明细", body = TransactionConvert),
        (status = 404, description = "交易不存在或非 convert 类型（trade.convert-detail-not-found）", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn get_transaction_convert_handler(
    State(read): State<ReadConn>,
    Path(id): Path<String>,
) -> Result<Json<TransactionConvert>, ApiError> {
    read_entry(
        "GET /api/v1/transactions/{id}/convert",
        read.0,
        move |conn| Ok(Json(ledger_investment::get_transaction_convert(conn, &id)?)),
    )
    .await
    .map_err(ApiError)
}

#[utoipa::path(
    get,
    path = "/api/v1/transactions/{id}/split",
    tag = "transactions",
    summary = "读取份额调整明细（split）",
    params(
        ("id" = String, Path, description = "交易 ID")
    ),
    responses(
        (status = 200, description = "份额调整明细", body = TransactionSplit),
        (status = 404, description = "交易不存在或非 split 类型（trade.split-detail-not-found）", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn get_transaction_split_handler(
    State(read): State<ReadConn>,
    Path(id): Path<String>,
) -> Result<Json<TransactionSplit>, ApiError> {
    read_entry("GET /api/v1/transactions/{id}/split", read.0, move |conn| {
        Ok(Json(ledger_investment::get_transaction_split(conn, &id)?))
    })
    .await
    .map_err(ApiError)
}
