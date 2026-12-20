use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use serde::Deserialize;

use crate::api_server::error::{ApiError, ErrorResponse};
use crate::api_server::handlers::funds::fetch_fund_quote_for_api;
use crate::api_server::handlers::stocks::fetch_stock_quote_for_api;
use crate::api_server::state::{ApiState, EmitterSlot, ReadConn};
use crate::shell_support::read_entry::read_entry;
use crate::shell_support::write_entry::{Outcome, write_entry};
use ledger_infra::db::DbWriteHandle;
use ledger_infra::signals::{WriteEvidence, WriteOp};
use ledger_investment::{
    Instrument, InstrumentInput, InstrumentListFilter, InstrumentListResult, InstrumentType,
    Market, Quote, StockCreateRoute, adopt_fund_quote, adopt_stock_quote, create_fund_degraded,
    create_stock_degraded, derive_quote_currency, is_six_digit_code, reject_carried_fund_market,
    route_stock_creation,
};

#[derive(Debug, Deserialize)]
pub struct InstrumentSearchQuery {
    query: Option<String>,
    limit: Option<i64>,
    market: Option<String>,
    #[serde(rename = "type")]
    kind: Option<InstrumentType>,
}

#[utoipa::path(
    get,
    path = "/api/v1/instruments",
    tag = "instruments",
    summary = "查询或列出标的（支持空 query 全量列表与关键词模糊搜索，封顶返回）",
    description = "`query` 可省或为空（返回按 symbol 排序的标的列表，受 `limit` 封顶）；\
                  携带 `query` 时按关键词统一模糊搜索，作名称消歧辅助，见 GET /api/v1/knowledge/investment。",
    params(
        ("query" = Option<String>, Query, description = "搜索关键词（可选；省略或空白时列出全部标的）"),
        ("limit" = Option<i64>, Query, description = "返回条数上限，缺省 20，最大 100（小于 1 视为 1）"),
        ("market" = Option<String>, Query, description = "交易市场精确过滤（sh / sz / hk / nasdaq / nyse / amex / unknown）"),
        ("type" = InstrumentType, Query, description = "标的类型过滤（stock/fund/bond/etf/other），同码异类型消歧用")
    ),
    responses(
        (status = 200, description = "命中标的 {items, total}", body = InstrumentListResult),
        (status = 400, description = "参数非法（如未知 type）", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn search_instruments_handler(
    State(read): State<ReadConn>,
    Query(params): Query<InstrumentSearchQuery>,
) -> Result<Json<InstrumentListResult>, ApiError> {
    let query = params
        .query
        .as_deref()
        .map(str::trim)
        .filter(|q| !q.is_empty())
        .map(str::to_string);
    let limit = params.limit.unwrap_or(20).clamp(1, 100);
    let filter = InstrumentListFilter {
        search: query,
        market: params.market.filter(|m| !m.is_empty()),
        kind: params.kind,
        only_invested: None,
        page: Some(1),
        page_size: Some(limit as usize),
        anchor_id: None,
    };
    read_entry("GET /api/v1/instruments", read.0, move |conn| {
        Ok(Json(ledger_investment::list_instruments(conn, &filter)?))
    })
    .await
    .map_err(ApiError)
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(description = "手动标的修改请求体（仅支持修改 name 与 market，同步来源标的拒绝修改）。")]
pub struct InstrumentUpdateInput {
    name: String,
    market: String,
}

#[utoipa::path(
    get,
    path = "/api/v1/instruments/{id}",
    tag = "instruments",
    summary = "按 id 查询单个标的",
    params(
        ("id" = String, Path, description = "标的 ID")
    ),
    responses(
        (status = 200, description = "标的详情", body = Instrument),
        (status = 404, description = "标的不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn get_instrument_handler(
    State(read): State<ReadConn>,
    Path(id): Path<String>,
) -> Result<Json<Instrument>, ApiError> {
    read_entry("GET /api/v1/instruments/{id}", read.0, move |conn| {
        Ok(Json(ledger_investment::get_instrument(conn, &id)?))
    })
    .await
    .map_err(ApiError)
}

#[utoipa::path(
    put,
    path = "/api/v1/instruments/{id}",
    tag = "instruments",
    summary = "修改手动标的（名称与市场）",
    description = "仅支持修改 `source=manual` 的手动标的；同步来源标的返回 400（`instrument.sync-update-forbidden`）。",
    request_body = InstrumentUpdateInput,
    params(
        ("id" = String, Path, description = "标的 ID")
    ),
    responses(
        (status = 200, description = "更新后的完整标的", body = Instrument),
        (status = 400, description = "参数非法或同步来源标的拒绝编辑", body = ErrorResponse),
        (status = 404, description = "标的不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn update_instrument_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
    Json(input): Json<InstrumentUpdateInput>,
) -> Result<Json<Instrument>, ApiError> {
    let updated = write_entry(
        "PUT /api/v1/instruments/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::UpdateInstrumentManual,
        move |conn| {
            ledger_investment::update_instrument_manual(conn, &id, &input.name, &input.market)?;
            let updated = ledger_investment::get_instrument(conn, &id)?;
            Ok(Outcome::Silent(updated))
        },
    )
    .await?;
    Ok(Json(updated))
}

#[utoipa::path(
    delete,
    path = "/api/v1/instruments/{id}",
    tag = "instruments",
    summary = "删除手动标的",
    description = "仅支持删除 `source=manual` 且无买卖流水的标的；否则返回 400（`instrument.sync-delete-forbidden` / `instrument.traded-delete-forbidden`）。",
    params(
        ("id" = String, Path, description = "标的 ID")
    ),
    responses(
        (status = 204, description = "删除成功（无响应体）"),
        (status = 400, description = "同步来源或已有流水的标的拒绝删除", body = ErrorResponse),
        (status = 404, description = "标的不存在", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn delete_instrument_handler(
    State(conn): State<DbWriteHandle>,
    State(emitter): State<EmitterSlot>,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    write_entry(
        "DELETE /api/v1/instruments/{id}",
        conn,
        emitter.as_deref(),
        WriteOp::DeleteInstrument,
        move |conn| ledger_investment::delete_instrument(conn, &id).map(Outcome::Silent),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(
    description = "标的创建请求体（`POST /api/v1/instruments`，issue #296 / ADR-0037）。\n\n与 IPC 侧 `InstrumentInput` 的差异仅在报价币种可省：缺省按市场推导（沪深→CNY、港→HKD、美股三市场→USD、未知→CNY，ADR-0081），显式传参可覆盖。"
)]
pub struct InstrumentCreateInput {
    #[doc = "标的代码（必填；源数据只有名称时以名称充当代码，ADR-0037 决策 3）"]
    symbol: String,
    #[serde(rename = "type")]
    #[doc = "标的类型（闭集：stock/fund/bond/etf/other；五类全开，不经自建标的的 UI 白名单）"]
    kind: InstrumentType,
    #[doc = "标的名称（可选）"]
    name: Option<String>,
    #[doc = "交易市场（可选，缺省 unknown；sh / sz / hk / nasdaq / nyse / amex）。fund 类型市场恒 unknown（场外基金无交易所市场概念，ADR-0038）：携带非 unknown 市场即 400（`instrument.fund-market-forbidden`）。"]
    market: Option<String>,
    #[doc = "报价币种（可选；缺省按市场推导：沪深→CNY、港→HKD、美股三市场→USD、未知→CNY）"]
    currency_code: Option<String>,
}

#[utoipa::path(
    post,
    path = "/api/v1/instruments",
    tag = "instruments",
    summary = "创建标的（按（代码，类型）幂等 find-or-create，fund/stock 类型经行情源增强）",
    description = "按（symbol + type）幂等 find-or-create 标的：同码同类型静默复用返回既有 id（\
                  201 + 裸 id 字符串）；fund/stock 类型经行情源校验回填权威名称与最新价，\
                  查无此码 400、临时不可达降级建行。三步法与降级细节见 GET /api/v1/knowledge/investment。",
    request_body = InstrumentCreateInput,
    responses(
        (status = 201, description = "创建或命中复用，返回标的 ID", body = String),
        (status = 400, description = "参数错误（如标的代码为空）", body = ErrorResponse),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn create_instrument_handler(
    State(state): State<ApiState>,
    Json(input): Json<InstrumentCreateInput>,
) -> Result<(StatusCode, Json<String>), ApiError> {
    enum Enrichment {
        FundAuthoritative(Quote),
        FundDegrade,
        StockAuthoritative {
            kind: InstrumentType,
            quote: Quote,
        },
        StockDegrade {
            kind: InstrumentType,
            market: Market,
            code: String,
        },
    }
    if input.kind == InstrumentType::Fund {
        reject_carried_fund_market(input.market.as_deref())?;
    }
    let enrichment: Option<Enrichment> = match input.kind {
        InstrumentType::Fund if is_six_digit_code(&input.symbol) => Some(
            match fetch_fund_quote_for_api(&state, &input.symbol).await {
                Ok(quote) => Enrichment::FundAuthoritative(quote),
                Err(e) if e.is_code("sync.fund-not-found") => return Err(e.into()),
                Err(_) => Enrichment::FundDegrade,
            },
        ),
        InstrumentType::Stock | InstrumentType::Etf => {
            match route_stock_creation(input.market.as_deref(), &input.symbol) {
                StockCreateRoute::Enhance(plan) => Some(
                    match fetch_stock_quote_for_api(
                        &state,
                        plan.candidate.route,
                        &plan.candidate.code,
                    )
                    .await
                    {
                        Ok(quote) => Enrichment::StockAuthoritative {
                            kind: input.kind,
                            quote,
                        },
                        Err(e) if e.is_code("sync.stock-not-found") => return Err(e.into()),
                        Err(_) => Enrichment::StockDegrade {
                            kind: input.kind,
                            market: plan.degrade_market,
                            code: plan.candidate.code,
                        },
                    },
                ),
                StockCreateRoute::Reject(e) => return Err(e.into()),
                StockCreateRoute::Generic => None,
            }
        }
        _ => None,
    };
    let currency_code = match input.currency_code {
        Some(currency_code) => currency_code,
        None => derive_quote_currency(match input.market.as_deref() {
            Some(m) => Market::parse(m)?,
            None => Market::Unknown,
        })
        .to_string(),
    };
    let instrument_id = write_entry(
        "POST /api/v1/instruments",
        state.write_handle(),
        state.emitter.as_deref(),
        WriteOp::CreateInstrument,
        move |conn| {
            let (instrument_id, price_written) = match &enrichment {
                Some(Enrichment::FundAuthoritative(quote)) => {
                    let r = adopt_fund_quote(conn, quote)?;
                    (r.instrument_id, r.price_written)
                }
                Some(Enrichment::FundDegrade) => {
                    let r = create_fund_degraded(conn, &input.symbol, input.name.clone())?;
                    (r.instrument_id, r.price_written)
                }
                Some(Enrichment::StockAuthoritative { kind, quote }) => {
                    let r = adopt_stock_quote(conn, *kind, quote)?;
                    (r.instrument_id, r.price_written)
                }
                Some(Enrichment::StockDegrade { kind, market, code }) => {
                    let r = create_stock_degraded(conn, *kind, *market, code, input.name.clone())?;
                    (r.instrument_id, r.price_written)
                }
                None => {
                    let generic_input = InstrumentInput {
                        symbol: input.symbol.clone(),
                        kind: input.kind,
                        name: input.name.clone(),
                        currency_code,
                        market: input.market.clone(),
                    };
                    (
                        ledger_investment::create_instrument(conn, generic_input)?,
                        false,
                    )
                }
            };
            let evidence = WriteEvidence::PriceWritten(price_written);
            Ok(Outcome::Evidenced(instrument_id, evidence))
        },
    )
    .await?;
    Ok((StatusCode::CREATED, Json(instrument_id)))
}
