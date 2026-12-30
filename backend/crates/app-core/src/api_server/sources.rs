use std::collections::BTreeSet;

use utoipa::openapi::OpenApi;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SourceKnowledge {
    pub slug: &'static str,
    pub path: &'static str,
    pub title: &'static str,
    pub group: &'static str,
    pub trigger: &'static str,
}

pub const SOURCES_OVERVIEW_PATH: &str = "/api/v1/knowledge/sources";

pub const SOURCES: &[SourceKnowledge] = &[
    SourceKnowledge {
        slug: "alipay",
        path: "/api/v1/knowledge/sources/alipay",
        title: "支付宝（含淘宝）",
        group: "支付渠道",
        trigger: "导出或导入支付宝手机端账单证明 CSV、淘宝订单/店铺归属及退款腿回溯时读取",
    },
    SourceKnowledge {
        slug: "weixin",
        path: "/api/v1/knowledge/sources/weixin",
        title: "微信支付",
        group: "支付渠道",
        trigger: "导出或导入微信年度 xlsx 账单、中性交易、亲属卡双侧配对或跨件退款时读取",
    },
    SourceKnowledge {
        slug: "jd",
        path: "/api/v1/knowledge/sources/jd",
        title: "京东",
        group: "电商订单",
        trigger: "导出回单/AI 抓取 PC 订单中心快照、按订单组落购买项/组合支付或核对白条时读取",
    },
    SourceKnowledge {
        slug: "pdd",
        path: "/api/v1/knowledge/sources/pdd",
        title: "拼多多（复核参考源）",
        group: "电商订单",
        trigger: "用 AI 抓取拼多多移动端订单快照，反哺微信先用后付或支付宝裸单号备注/分类时读取",
    },
    SourceKnowledge {
        slug: "bank-debit",
        path: "/api/v1/knowledge/sources/bank-debit",
        title: "借记卡流水",
        group: "银行账单",
        trigger: "解析招行/工行等借记卡 PDF 流水、校验余额链、补落工资/转账/代扣/结汇人民币侧时读取",
    },
    SourceKnowledge {
        slug: "bank-credit",
        path: "/api/v1/knowledge/sources/bank-credit",
        title: "信用卡月度账单",
        group: "银行账单",
        trigger: "解析招行等信用卡月度 PDF 账单、核对四项恒等式、分期跳过或外币订阅差额校对时读取",
    },
    SourceKnowledge {
        slug: "investment-common",
        path: "/api/v1/knowledge/sources/investment-common",
        title: "投资平台共享口径",
        group: "投资平台",
        trigger: "导入任意基金或券商平台前必读（FIFO 时序、资金渠道、货基池、RSU 与四项对账）",
    },
    SourceKnowledge {
        slug: "qieman",
        path: "/api/v1/knowledge/sources/qieman",
        title: "且慢",
        group: "投资平台",
        trigger: "用 AI 抓取且慢 GraphQL 快照、拆解组合子单、基金转换、货基池或年度份额结转时读取",
    },
    SourceKnowledge {
        slug: "danjuan",
        path: "/api/v1/knowledge/sources/danjuan",
        title: "雪球基金（蛋卷）",
        group: "投资平台",
        trigger: "用 AI 抓取雪球基金 API、处理直销/投顾粒度差异、分页游标坑或现金宝过路钱包时读取",
    },
    SourceKnowledge {
        slug: "moomoo",
        path: "/api/v1/knowledge/sources/moomoo",
        title: "富途牛牛",
        group: "投资平台",
        trigger: "导入富途 App 三件套 CSV（成交/资金/持仓）、T+2 费用匹配、RSU、实物分派或新股中签时读取",
    },
    SourceKnowledge {
        slug: "boci",
        path: "/api/v1/knowledge/sources/boci",
        title: "中银国际",
        group: "投资平台",
        trigger: "从 App 截图转录中银国际 RSU 交付/卖出记录并处理自动结汇同币种两笔落账时读取",
    },
];

pub fn find_source(slug: &str) -> Option<&'static SourceKnowledge> {
    SOURCES.iter().find(|source| source.slug == slug)
}

pub fn registered_source_paths(sources: &[SourceKnowledge]) -> BTreeSet<String> {
    let mut paths = BTreeSet::new();
    paths.insert(SOURCES_OVERVIEW_PATH.to_owned());
    for source in sources {
        paths.insert(source.path.to_owned());
    }
    paths
}

pub fn validate_sources_registry(
    sources: &[SourceKnowledge],
    doc: &OpenApi,
) -> Result<(), Vec<String>> {
    let mut errors = Vec::new();
    if sources.is_empty() {
        errors.push("账单来源注册表不得为空".to_owned());
        return Err(errors);
    }

    let mut seen_slugs = BTreeSet::new();
    for source in sources {
        if source.slug.trim().is_empty() {
            errors.push("存在空来源 slug".to_owned());
            continue;
        }
        if !seen_slugs.insert(source.slug) {
            errors.push(format!("重复来源 slug: {}", source.slug));
        }
        let expected_path = format!("{SOURCES_OVERVIEW_PATH}/{}", source.slug);
        if source.path != expected_path {
            errors.push(format!(
                "来源 {} 的 path 非法: 期望 {expected_path}，实际 {}",
                source.slug, source.path
            ));
        }
        if source.title.trim().is_empty() {
            errors.push(format!("来源 {} 缺少 title", source.slug));
        }
        if source.group.trim().is_empty() {
            errors.push(format!("来源 {} 缺少 group", source.slug));
        }
        if source.trigger.trim().is_empty() {
            errors.push(format!("来源 {} 缺少 trigger", source.slug));
        }
    }

    for path in registered_source_paths(sources) {
        let present = doc
            .paths
            .paths
            .get(&path)
            .and_then(|item| item.get.as_ref())
            .is_some();
        if !present {
            errors.push(format!("ApiDoc 缺少已登记的来源知识端点: GET {path}"));
        }
    }

    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors)
    }
}

#[cfg(test)]
mod tests {
    use utoipa::OpenApi as _;

    use super::*;
    use crate::api_server::openapi::ApiDoc;

    const EXPECTED_SLUGS: [&str; 11] = [
        "alipay",
        "weixin",
        "jd",
        "pdd",
        "bank-debit",
        "bank-credit",
        "investment-common",
        "qieman",
        "danjuan",
        "moomoo",
        "boci",
    ];

    #[test]
    fn sources_registry_contains_expected_slugs_and_passes_apidoc_validation() {
        let actual: Vec<&str> = SOURCES.iter().map(|s| s.slug).collect();
        assert_eq!(actual, EXPECTED_SLUGS);
        let result = validate_sources_registry(SOURCES, &ApiDoc::openapi());
        assert!(
            result.is_ok(),
            "sources registry validation failed: {result:?}"
        );
    }

    #[test]
    fn find_source_returns_registered_entry_and_none_for_unknown() {
        for slug in EXPECTED_SLUGS {
            let entry = find_source(slug).expect("expected source to be registered");
            assert_eq!(entry.slug, slug);
        }
        assert!(find_source("unknown").is_none());
    }

    #[test]
    fn validate_sources_registry_rejects_duplicate_slug_bad_path_and_empty_trigger() {
        let mut modified = SOURCES.to_vec();
        modified[1].slug = "alipay";
        modified[1].path = "/api/v1/knowledge/sources/wrong";
        modified[1].trigger = "   ";
        let err = validate_sources_registry(&modified, &ApiDoc::openapi()).unwrap_err();
        assert!(err.iter().any(|e| e.contains("重复来源 slug: alipay")));
        assert!(err.iter().any(|e| e.contains("path 非法")));
        assert!(err.iter().any(|e| e.contains("缺少 trigger")));
    }

    #[test]
    fn validate_sources_registry_rejects_missing_apidoc_endpoint() {
        let mut modified = SOURCES.to_vec();
        modified[0].slug = "ghost";
        modified[0].path = "/api/v1/knowledge/sources/ghost";
        let err = validate_sources_registry(&modified, &ApiDoc::openapi()).unwrap_err();
        assert!(
            err.iter().any(|e| e
                .contains("ApiDoc 缺少已登记的来源知识端点: GET /api/v1/knowledge/sources/ghost")),
            "expected missing ApiDoc endpoint error, got: {err:?}"
        );
    }
}
