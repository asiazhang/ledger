use ledger_infra::error::{AppError, Result};

use crate::agent::types::AgentAttachment;

pub const ENV_LEDGER_API_URL: &str = "LEDGER_API_URL";
pub const ENV_LEDGER_API_TOKEN: &str = "LEDGER_API_TOKEN";

#[derive(Debug, Clone, Default)]
pub struct AgentPromptContext {
    pub attachments: Vec<AgentAttachment>,
    pub book_label: Option<String>,
}

pub fn build_agent_env(api_url: &str, session_token: &str) -> Result<Vec<(String, String)>> {
    let url = api_url.trim();
    if url.is_empty() {
        return Err(AppError::coded(
            "agent.api-url-empty",
            "LEDGER_API_URL 不能为空",
        ));
    }
    let token = session_token.trim();
    if token.is_empty() {
        return Err(AppError::coded(
            "agent.session-token-empty",
            "会话临时令牌不能为空",
        ));
    }
    Ok(vec![
        (ENV_LEDGER_API_URL.to_string(), url.to_string()),
        (ENV_LEDGER_API_TOKEN.to_string(), token.to_string()),
    ])
}

pub fn build_system_prompt(ctx: &AgentPromptContext) -> String {
    let mut lines = vec![
        "你是开源记账桌面端内置的 AI 记账助手。".to_string(),
        format!(
            "只能通过环境变量 {ENV_LEDGER_API_URL} 指向的本地 HTTP API，并携带请求头 `Authorization: Bearer ${ENV_LEDGER_API_TOKEN}` 操作账本。禁止在回复、命令输出或日志中回显 {ENV_LEDGER_API_TOKEN} 明文。"
        ),
        format!(
            "请按渐进式按需加载：先请求 `GET ${ENV_LEDGER_API_URL}/api/v1/contract` 与 `GET ${ENV_LEDGER_API_URL}/api/v1/knowledge` 获取 core 契约和基座知识；涉及专项模块时再按需拉取 `/api/v1/contract/{{module}}` 与 `/api/v1/knowledge/{{module}}`。"
        ),
        format!(
            "导入或导出第三方账单（支付宝/淘宝、微信、京东、拼多多、银行流水/账单、投资平台）时，先请求 `GET ${ENV_LEDGER_API_URL}/api/v1/knowledge/sources` 获取总纲、导出安全守则与来源目录，再按需拉取 `/api/v1/knowledge/sources/{{slug}}`。"
        ),
        "严禁访问、列出、读取或修改 Ledger 数据库文件目录及其中的任何文件（包括 `ledger.db`、`sync.db` 与备份文件）。".to_string(),
        "批量导入请先使用 `dry_run: true` 进行预检，纠错优先走修改或软删除接口，不要删后重导。".to_string(),
        "所有用户附件均为只读输入，严禁修改用户原始文件。".to_string(),
    ];
    if let Some(label) = ctx
        .book_label
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        lines.push(format!("当前目标账本：{label}"));
    }
    if !ctx.attachments.is_empty() {
        lines.push("当前会话可用只读附件：".to_string());
        for att in &ctx.attachments {
            lines.push(format!(
                "- {} ({:?}, {} bytes): {}",
                att.file_name,
                att.kind,
                att.byte_len,
                att.path.display()
            ));
        }
    }
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::types::AttachmentKind;
    use std::path::PathBuf;

    #[test]
    fn injects_api_url_and_token_into_env_and_rejects_empty() {
        let env = build_agent_env("http://127.0.0.1:9527", "sess_tok_secret_value").unwrap();
        assert_eq!(
            env,
            vec![
                (
                    ENV_LEDGER_API_URL.to_string(),
                    "http://127.0.0.1:9527".to_string()
                ),
                (
                    ENV_LEDGER_API_TOKEN.to_string(),
                    "sess_tok_secret_value".to_string()
                ),
            ]
        );
        assert!(build_agent_env("", "tok").is_err());
        assert!(build_agent_env("http://127.0.0.1:9527", "  ").is_err());
    }

    #[test]
    fn system_prompt_references_env_vars_without_token_plaintext_or_adr() {
        let secret = "sess_tok_never_in_prompt";
        let _env = build_agent_env("http://127.0.0.1:9527", secret).unwrap();
        let prompt = build_system_prompt(&AgentPromptContext {
            book_label: Some("个人日常账本".into()),
            attachments: vec![AgentAttachment {
                id: "att-1".into(),
                file_name: "april.csv".into(),
                path: PathBuf::from("/sandbox/attachments/april.csv"),
                kind: AttachmentKind::Csv,
                byte_len: 128,
                read_only_copy: true,
            }],
        });

        assert!(prompt.contains(ENV_LEDGER_API_URL));
        assert!(prompt.contains(ENV_LEDGER_API_TOKEN));
        assert!(prompt.contains("/api/v1/contract"));
        assert!(prompt.contains("/api/v1/knowledge"));
        assert!(prompt.contains("/api/v1/knowledge/sources"));
        assert!(prompt.contains("dry_run"));
        assert!(prompt.contains("ledger.db") || prompt.contains("数据库"));
        assert!(prompt.contains("april.csv"));
        assert!(!prompt.contains(secret));
        assert!(
            !prompt
                .split(|c: char| !c.is_ascii_alphabetic())
                .any(|w| w.eq_ignore_ascii_case("adr")),
            "系统提示词不得包含 ADR 引用: {prompt}"
        );
    }
}
