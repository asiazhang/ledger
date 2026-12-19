use ledger_infra::db::encryption::EncryptionGate;
use tauri::State;

use crate::api_server::{ApiServerState, ApiServerStatus, ApiToken};

const AI_PROMPT: &str = include_str!("../../prompts/ledger-api.md");
const API_TOKEN_PLACEHOLDER: &str = "{{API_TOKEN}}";

fn assemble_ai_prompt(token: &str) -> String {
    AI_PROMPT.replace(API_TOKEN_PLACEHOLDER, token)
}

#[tauri::command]
pub fn get_ai_prompt(token: State<'_, ApiToken>) -> String {
    assemble_ai_prompt(token.as_str())
}

#[tauri::command]
pub fn get_api_server_status(
    server_state: State<'_, ApiServerState>,
    lock_gate: State<'_, EncryptionGate>,
) -> ApiServerStatus {
    server_state.snapshot(lock_gate.is_locked())
}

#[cfg(test)]
mod tests {
    use super::{AI_PROMPT, API_TOKEN_PLACEHOLDER, assemble_ai_prompt};

    #[test]
    fn prompt_is_entry_skeleton_without_convention_details() {
        assert!(
            AI_PROMPT.contains("GET /api/v1/contract"),
            "应指引发现阶段：契约发现（紧凑方言）"
        );
        assert!(
            !AI_PROMPT.contains("openapi.json"),
            "旧契约发现地址应退役（issue #839 路径换轨）"
        );
        assert!(
            AI_PROMPT.contains("GET /api/v1/knowledge"),
            "应指引发现阶段：获取记账基座知识与模块索引"
        );
        assert!(
            !AI_PROMPT.contains(concat!("/api/v1/import", "/", "knowledge")),
            "旧知识端点路径应退役"
        );
        assert!(
            AI_PROMPT.len() <= 2048,
            "入口提示词应保持极简骨架（当前 {} 字节，预算 2048 字节）",
            AI_PROMPT.len()
        );
        assert!(AI_PROMPT.contains("AI 记账"), "应承认会话形态：AI 记账");
        assert!(AI_PROMPT.contains("数据迁移"), "应承认会话形态：数据迁移");
        assert!(
            !AI_PROMPT.contains("主要场景"),
            "迁移为主的措辞应退役（issue #1122）"
        );
        assert!(
            !AI_PROMPT.contains("也可直接录入记账"),
            "直录为辅的措辞应退役（issue #1122）"
        );
        assert!(AI_PROMPT.contains("不删后重导"), "应保留唯一入口级纪律");
        assert!(AI_PROMPT.contains("启动开源记账"), "应包含服务常驻排查提示");
        for banned in [
            "idempotency_key",
            "merchant_name",
            "merchants",
            "dedup",
            "sha256",
            "involving_account_id",
            "balances",
            "PUT /api/v1",
            "DELETE /api/v1",
            "对账不过",
            "错误响应",
            "系统提示词",
        ] {
            assert!(
                !AI_PROMPT.contains(banned),
                "入口提示词不应复述细节（卸载至导入知识/契约）：{banned}"
            );
        }
    }

    #[test]
    fn assembled_prompt_carries_current_token_and_401_guidance() {
        let token = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        let assembled = assemble_ai_prompt(token);
        assert!(
            AI_PROMPT.contains(API_TOKEN_PLACEHOLDER),
            "静态骨架以占位符承载令牌位，不得内嵌具体令牌值"
        );
        assert!(!AI_PROMPT.contains(token), "静态骨架不得内嵌具体令牌值");
        assert!(
            !assembled.contains(API_TOKEN_PLACEHOLDER),
            "组装后占位符应全部替换"
        );
        assert!(
            assembled.contains(&format!("Authorization: Bearer {token}")),
            "组装后提示词应写明每条请求的带令牌用法"
        );
        assert!(
            assembled.contains("curl -H \"Authorization: Bearer "),
            "组装后提示词应给出可直接执行的 curl 示例"
        );
        assert!(
            assembled.contains("401") && assembled.contains("重新在应用内复制本提示词"),
            "组装后提示词应引导 401 时重新复制提示词"
        );
    }

    #[test]
    fn prompt_distinguishes_app_stopped_from_port_failure_or_lock() {
        assert!(
            AI_PROMPT.contains("不要直接让用户重启"),
            "应避免在应用已运行时误导用户重启"
        );
        assert!(
            AI_PROMPT.contains("本地 API 状态卡"),
            "应指引用户查看本地 API 状态卡"
        );
        assert!(
            AI_PROMPT.contains("锁定中") && AI_PROMPT.contains("9527 端口绑定失败原因"),
            "应区分锁定中与 9527 端口绑定失败"
        );
    }

    #[test]
    fn api_server_status_json_distinguishes_locked_and_failed() {
        use crate::api_server::{ApiServerRunState, ApiServerState};
        let state = ApiServerState::new();
        let starting = serde_json::to_value(state.snapshot(false)).unwrap();
        assert_eq!(starting["state"], "starting");
        assert_eq!(starting["address"], "127.0.0.1:9527");
        assert_eq!(starting["locked"], false);

        state.set(ApiServerRunState::Running);
        let locked = serde_json::to_value(state.snapshot(true)).unwrap();
        assert_eq!(locked["state"], "running");
        assert_eq!(locked["locked"], true);

        state.set(ApiServerRunState::Failed {
            reason: "Address already in use".to_string(),
        });
        let failed = serde_json::to_value(state.snapshot(false)).unwrap();
        assert_eq!(failed["state"], "failed");
        assert_eq!(failed["reason"], "Address already in use");
        assert_eq!(failed["locked"], false);
    }
}
