use std::sync::OnceLock;

use axum::http::{StatusCode, header};
use axum::response::IntoResponse;

use crate::api_server::sources::{SOURCES, SourceKnowledge};

const SOURCES_OVERVIEW: &str = include_str!("../../../../../prompts/knowledge/sources/overview.md");
const SOURCE_ALIPAY: &str = include_str!("../../../../../prompts/knowledge/sources/alipay.md");
const SOURCE_WEIXIN: &str = include_str!("../../../../../prompts/knowledge/sources/weixin.md");
const SOURCE_JD: &str = include_str!("../../../../../prompts/knowledge/sources/jd.md");
const SOURCE_PDD: &str = include_str!("../../../../../prompts/knowledge/sources/pdd.md");
const SOURCE_BANK_DEBIT: &str =
    include_str!("../../../../../prompts/knowledge/sources/bank-debit.md");
const SOURCE_BANK_CREDIT: &str =
    include_str!("../../../../../prompts/knowledge/sources/bank-credit.md");
const SOURCE_INVESTMENT_COMMON: &str =
    include_str!("../../../../../prompts/knowledge/sources/investment-common.md");
const SOURCE_QIEMAN: &str = include_str!("../../../../../prompts/knowledge/sources/qieman.md");
const SOURCE_DANJUAN: &str = include_str!("../../../../../prompts/knowledge/sources/danjuan.md");
const SOURCE_MOOMOO: &str = include_str!("../../../../../prompts/knowledge/sources/moomoo.md");
const SOURCE_BOCI: &str = include_str!("../../../../../prompts/knowledge/sources/boci.md");

const SOURCE_INDEX_HEADING: &str = "## 来源目录（按需获取）";

fn plain_text_response(body: &'static str) -> impl IntoResponse {
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
        body,
    )
}

pub(crate) fn render_source_index(sources: &[SourceKnowledge]) -> String {
    let mut out = String::from(SOURCE_INDEX_HEADING);
    out.push_str("\n\n| 分组 | 来源 | 触发条件 | 知识路径 |\n| --- | --- | --- | --- |\n");
    for source in sources {
        out.push_str(&format!(
            "| {} | {} | {} | `GET {}` |\n",
            source.group, source.title, source.trigger, source.path
        ));
    }
    out
}

pub(crate) fn assemble_sources_overview(base: &str, sources: &[SourceKnowledge]) -> String {
    let trimmed = base.trim_end();
    let index = render_source_index(sources);
    format!("{trimmed}\n\n{index}")
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/sources",
    tag = "knowledge",
    summary = "账单来源导入总纲与目录",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_sources_overview_handler() -> impl IntoResponse {
    static OVERVIEW_WITH_INDEX: OnceLock<String> = OnceLock::new();
    let body =
        OVERVIEW_WITH_INDEX.get_or_init(|| assemble_sources_overview(SOURCES_OVERVIEW, SOURCES));
    plain_text_response(body.as_str())
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/sources/alipay",
    tag = "knowledge",
    summary = "支付宝与淘宝账单来源知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_source_alipay_handler() -> impl IntoResponse {
    plain_text_response(SOURCE_ALIPAY)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/sources/weixin",
    tag = "knowledge",
    summary = "微信支付账单来源知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_source_weixin_handler() -> impl IntoResponse {
    plain_text_response(SOURCE_WEIXIN)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/sources/jd",
    tag = "knowledge",
    summary = "京东账单与订单快照来源知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_source_jd_handler() -> impl IntoResponse {
    plain_text_response(SOURCE_JD)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/sources/pdd",
    tag = "knowledge",
    summary = "拼多多订单快照复核参考知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_source_pdd_handler() -> impl IntoResponse {
    plain_text_response(SOURCE_PDD)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/sources/bank-debit",
    tag = "knowledge",
    summary = "借记卡流水来源知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_source_bank_debit_handler() -> impl IntoResponse {
    plain_text_response(SOURCE_BANK_DEBIT)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/sources/bank-credit",
    tag = "knowledge",
    summary = "信用卡月度账单来源知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_source_bank_credit_handler() -> impl IntoResponse {
    plain_text_response(SOURCE_BANK_CREDIT)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/sources/investment-common",
    tag = "knowledge",
    summary = "投资平台共享导入与对账知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_source_investment_common_handler() -> impl IntoResponse {
    plain_text_response(SOURCE_INVESTMENT_COMMON)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/sources/qieman",
    tag = "knowledge",
    summary = "且慢投资账单来源知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_source_qieman_handler() -> impl IntoResponse {
    plain_text_response(SOURCE_QIEMAN)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/sources/danjuan",
    tag = "knowledge",
    summary = "雪球基金（蛋卷）来源知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_source_danjuan_handler() -> impl IntoResponse {
    plain_text_response(SOURCE_DANJUAN)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/sources/moomoo",
    tag = "knowledge",
    summary = "富途牛牛账单来源知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_source_moomoo_handler() -> impl IntoResponse {
    plain_text_response(SOURCE_MOOMOO)
}

#[utoipa::path(
    get,
    path = "/api/v1/knowledge/sources/boci",
    tag = "knowledge",
    summary = "中银国际账单来源知识",
    responses(
        (status = 200, description = "", content_type = "text/plain", body = String)
    )
)]
pub async fn knowledge_source_boci_handler() -> impl IntoResponse {
    plain_text_response(SOURCE_BOCI)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn assembled_overview_contains_all_registered_source_entries() {
        let overview = assemble_sources_overview(SOURCES_OVERVIEW, SOURCES);
        assert!(overview.contains(SOURCE_INDEX_HEADING));
        for source in SOURCES {
            assert!(
                overview.contains(source.path),
                "索引缺少来源路径: {}",
                source.path
            );
            assert!(
                overview.contains(source.trigger),
                "索引缺少来源 {} 的触发条件",
                source.slug
            );
        }
    }

    #[test]
    fn rendered_source_index_reflects_removed_entry() {
        let partial = render_source_index(&SOURCES[..1]);
        assert!(partial.contains("/api/v1/knowledge/sources/alipay"));
        assert!(!partial.contains("/api/v1/knowledge/sources/weixin"));
    }
}
