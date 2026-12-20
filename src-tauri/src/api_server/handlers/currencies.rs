use axum::Json;
use axum::extract::State;
use serde::Serialize;
use utoipa::ToSchema;

use crate::api_server::error::ErrorResponse;
use crate::api_server::state::ReadConn;
use crate::shell_support::read_entry::read_entry;
use ledger_currencies::Currency;
use ledger_infra::error::AppError;

#[derive(Debug, Serialize, ToSchema)]
#[schema(description = "账本本位币（只读）。")]
pub struct BaseCurrencyState {
    #[doc = "当前本位币 ISO 代码（如 CNY / HKD / USD）。"]
    pub code: String,
}

#[utoipa::path(
    get,
    path = "/api/v1/currencies",
    tag = "currencies",
    summary = "列出所有币种",
    description = "返回全部种子币种清单（含 `人民币→CNY`、`港币→HKD`）。\
                  导入时可用它把源数据的中文币种名映射为 `currency_code`。",
    responses(
        (status = 200, description = "币种清单", body = [Currency]),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn list_currencies_handler(
    State(read): State<ReadConn>,
) -> Result<Json<Vec<Currency>>, AppError> {
    read_entry("GET /api/v1/currencies", read.0, move |conn| {
        Ok(Json(ledger_currencies::list_currencies(conn)?))
    })
    .await
}

#[utoipa::path(
    get,
    path = "/api/v1/currencies/base",
    tag = "currencies",
    summary = "查询账本本位币（只读）",
    description = "返回当前账本本位币代码。本接口只读，不支持通过 HTTP 修改本位币。",
    responses(
        (status = 200, description = "本位币", body = BaseCurrencyState),
        (status = 500, description = "数据库错误", body = ErrorResponse)
    )
)]
pub async fn get_base_currency_handler(
    State(read): State<ReadConn>,
) -> Result<Json<BaseCurrencyState>, AppError> {
    read_entry("GET /api/v1/currencies/base", read.0, move |conn| {
        let code = ledger_currencies::current_base_currency(conn)?;
        Ok(Json(BaseCurrencyState { code }))
    })
    .await
}
