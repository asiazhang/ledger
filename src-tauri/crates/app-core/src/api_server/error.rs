use axum::response::{IntoResponse, Response};
use ledger_infra::error::AppError;
use utoipa::ToSchema;

#[derive(ToSchema)]
#[schema(
    description = "统一错误响应格式：`{ \"kind\": \"<ErrorKind>\", \"message\": \"<中文描述>\" }`；码化错误额外携带稳定 `code` 与可选 `params`（issue #342 二期 / ADR-0050，只增不改）。"
)]
#[allow(dead_code)]
pub struct ErrorResponse {
    #[doc = "错误类型枚举：`Db` / `NotFound` / `Invalid` / `Parse` / `Io`"]
    kind: String,
    #[doc = "中文错误描述"]
    message: String,
    #[doc = "稳定错误码（可选，仅码化错误与系统类错误携带），领域语言命名如 `transfer.to-account-required`"]
    code: Option<String>,
    #[doc = "插值参数（可选，按消息中动态值出现顺序）"]
    params: Option<Vec<String>>,
}

pub fn jit_error_hint(code: &str) -> Option<&'static str> {
    match code {
        "instrument.fund-market-forbidden" => Some(
            "；创建或更新 type: \"fund\" 时请省略 market 或设为 unknown（详见 GET /api/v1/knowledge/investment）",
        ),
        "trade.split-amount-forbidden" => Some(
            "：请在 split 请求中将 amount_cents 设为 0 后重试（详见 GET /api/v1/knowledge/investment/split）",
        ),
        "trade.split-price-forbidden" => Some(
            "：请在 split 请求中移除 price_cents 后重试（详见 GET /api/v1/knowledge/investment/split）",
        ),
        "trade.split-fee-forbidden" => Some(
            "：请在 split 请求中移除 fee_cents 或设为 0 后重试（详见 GET /api/v1/knowledge/investment/split）",
        ),
        "transaction.funding-account-conflict" => Some(
            "：使用 funding 时请移除 account_id，单账户付款则移除 funding 后重试（详见 GET /api/v1/knowledge/orders）",
        ),
        "transaction.merchant-unsupported" => Some(
            "：投资类型请移除 merchant_name 与 merchant_id 后重试（详见 GET /api/v1/knowledge/investment）",
        ),
        "transaction.merchant-id-and-name-conflict" => {
            Some("：请只保留其中之一后重试（详见 GET /api/v1/knowledge）")
        }
        "transaction.currency-mismatch" => Some(
            "：请先查 GET /api/v1/accounts 并将 currency_code 对齐目标账户币种，换汇请拆成两笔同币种记录（详见 GET /api/v1/knowledge）",
        ),
        "transaction.page-size-over-cap" => {
            Some("：请将 page_size 调至 <= 100 并结合 page 翻页读全（详见 GET /api/v1/knowledge）")
        }
        "transaction.limit-out-of-range" => Some(
            "：请将 limit 设为 0..=100 或改用 page/page_size 分页（详见 GET /api/v1/knowledge）",
        ),
        _ => None,
    }
}

pub fn enrich_jit_message(code: &str, message: String) -> String {
    match jit_error_hint(code) {
        Some(hint) => format!("{message}{hint}"),
        None => message,
    }
}

pub fn enrich_jit_error(err: AppError) -> AppError {
    match err {
        AppError::Coded {
            class,
            code,
            message,
            params,
        } => {
            let message = enrich_jit_message(&code, message);
            AppError::Coded {
                class,
                code,
                message,
                params,
            }
        }
        other => other,
    }
}

pub struct ApiError(pub AppError);

impl From<AppError> for ApiError {
    fn from(err: AppError) -> Self {
        Self(err)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        enrich_jit_error(self.0).into_response()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enrich_jit_error_appends_hints_for_all_ten_codes_and_leaves_others_untouched() {
        let codes = [
            "instrument.fund-market-forbidden",
            "trade.split-amount-forbidden",
            "trade.split-price-forbidden",
            "trade.split-fee-forbidden",
            "transaction.funding-account-conflict",
            "transaction.merchant-unsupported",
            "transaction.merchant-id-and-name-conflict",
            "transaction.currency-mismatch",
            "transaction.page-size-over-cap",
            "transaction.limit-out-of-range",
        ];
        for code in codes {
            let hint = jit_error_hint(code).expect("expected JIT hint");
            let enriched = enrich_jit_error(AppError::coded(code, "基础消息"));
            assert_eq!(enriched.code(), Some(code));
            assert_eq!(enriched.to_string(), format!("基础消息{hint}"));
            assert_eq!(
                enrich_jit_message(code, "基础消息".to_owned()),
                format!("基础消息{hint}")
            );
        }

        let untouched = enrich_jit_error(AppError::coded("account.not-found", "账户不存在"));
        assert_eq!(untouched.to_string(), "账户不存在");
        assert!(jit_error_hint("account.not-found").is_none());
    }
}
