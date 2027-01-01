#[cfg(any(target_os = "android", target_os = "ios"))]
use ledger_app_core::ledger_infra::error::AppError;
#[cfg(any(target_os = "android", target_os = "ios"))]
use ledger_app_core::runtime::AppRuntime;
use nsh_core::JsonValue;
use nsh_core::prelude::*;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod desktop;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod event_sink;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod parse;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod prefs;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub use desktop::{
    agent_service, initialize_agent_service, sync_active_book_fingerprint,
    teardown_current_agent_sessions,
};

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn initialize_agent_service(
    _rt: &AppRuntime,
    _bus: std::sync::Arc<crate::support::NativeEventBus>,
) {
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub async fn teardown_current_agent_sessions(_rt: &AppRuntime) {}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub async fn sync_active_book_fingerprint(_rt: &AppRuntime) {}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn mobile_unavailable_error() -> JsError {
    crate::support::to_js_error(AppError::coded(
        "agent.disabled-on-mobile",
        "移动端不支持内置本地 CLI Agent 对话",
    ))
}

#[module]
#[doc = "应用内本地 CLI Agent 会话编排、探测与写入审批模块（仅桌面端可用）。"]
pub struct LedgerAgent;

#[module]
impl LedgerAgent {
    #[doc = "探测四个内置 CLI Agent Provider 的本机可用状态。"]
    pub async fn probe_providers() -> Result<JsonValue, JsError> {
        let _rt =
            crate::support::check_gate("probe_providers").map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            crate::support::finish_json(Ok(svc.probe_providers().await))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "读取各 Provider 的自定义可执行文件路径覆盖设置。"]
    pub fn get_provider_executable_overrides() -> Result<JsonValue, JsError> {
        let _rt = crate::support::check_gate("get_provider_executable_overrides")
            .map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            crate::support::finish_json(Ok(svc.get_provider_overrides()))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "设置或清除指定 Provider 的自定义可执行文件路径并重新探测。"]
    pub async fn set_provider_executable_override(
        provider: String,
        path: Option<String>,
    ) -> Result<JsonValue, JsError> {
        let _rt = crate::support::check_gate("set_provider_executable_override")
            .map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let parsed = parse::parse_provider(&provider).map_err(crate::support::to_js_error)?;
            crate::support::finish_json(svc.set_provider_override(parsed, path).await)
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (provider, path);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "列出当前打开账本分桶下的 Agent 会话索引。"]
    pub async fn list_sessions() -> Result<JsonValue, JsError> {
        let rt =
            crate::support::check_gate("list_sessions").map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let fp = desktop::resolve_book_fingerprint_readonly(&rt)
                .await
                .map_err(crate::support::to_js_error)?;
            crate::support::finish_json(svc.list_sessions(fp.as_deref()))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = rt;
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "读取所有 AI 工具的完整偏好配置（启用状态、模型白名单、自定义模型与缓存）。"]
    pub fn get_provider_configs() -> Result<JsonValue, JsError> {
        let _rt = crate::support::check_gate("get_provider_configs")
            .map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            crate::support::finish_json(Ok(svc.get_provider_configs()))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "启用或停用指定 AI 工具。"]
    pub async fn set_provider_enabled(
        provider: String,
        enabled: bool,
    ) -> Result<JsonValue, JsError> {
        let _rt = crate::support::check_gate("set_provider_enabled")
            .map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let parsed = parse::parse_provider(&provider).map_err(crate::support::to_js_error)?;
            crate::support::finish_json(svc.set_provider_enabled(parsed, enabled).await)
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (provider, enabled);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "设置或重置指定 AI 工具的模型白名单（传 null 恢复显示全部探测模型）。"]
    pub fn set_provider_enabled_models(
        provider: String,
        models: Option<JsonValue>,
    ) -> Result<JsonValue, JsError> {
        let _rt = crate::support::check_gate("set_provider_enabled_models")
            .map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let parsed = parse::parse_provider(&provider).map_err(crate::support::to_js_error)?;
            let list: Option<Vec<String>> = match models {
                None => None,
                Some(val) => {
                    let parsed_list: Vec<String> = serde_json::from_value(val).map_err(|err| {
                        crate::support::to_js_error(
                            ledger_app_core::ledger_infra::error::AppError::from(err),
                        )
                    })?;
                    Some(parsed_list)
                }
            };
            crate::support::finish_json(svc.set_provider_enabled_models(parsed, list))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (provider, models);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "设置指定 AI 工具的自定义模型列表。"]
    pub fn set_provider_custom_models(
        provider: String,
        models: JsonValue,
    ) -> Result<JsonValue, JsError> {
        let _rt = crate::support::check_gate("set_provider_custom_models")
            .map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let parsed = parse::parse_provider(&provider).map_err(crate::support::to_js_error)?;
            let list: Vec<String> = serde_json::from_value(models).map_err(|err| {
                crate::support::to_js_error(ledger_app_core::ledger_infra::error::AppError::from(
                    err,
                ))
            })?;
            crate::support::finish_json(svc.set_provider_custom_models(parsed, list))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (provider, models);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "按需探测指定 AI 工具的可用模型与思考等级选项并刷新缓存。"]
    pub async fn refresh_provider_models(provider: String) -> Result<JsonValue, JsError> {
        let _rt = crate::support::check_gate("refresh_provider_models")
            .map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let parsed = parse::parse_provider(&provider).map_err(crate::support::to_js_error)?;
            crate::support::finish_json(svc.refresh_provider_models(parsed).await)
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = provider;
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "在当前账本分桶下新建 Agent 会话元数据记录。"]
    pub async fn create_session(
        provider: String,
        title: String,
        model: Option<String>,
        approval_mode: Option<String>,
        thinking_level: Option<String>,
    ) -> Result<JsonValue, JsError> {
        let rt =
            crate::support::check_gate("create_session").map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let parsed_provider =
                parse::parse_provider(&provider).map_err(crate::support::to_js_error)?;
            let parsed_mode = match approval_mode.as_deref() {
                Some(raw) => {
                    parse::parse_approval_mode(raw).map_err(crate::support::to_js_error)?
                }
                None => ledger_app_core::agent::ApprovalMode::AutoAllowSession,
            };
            let fp = desktop::resolve_book_fingerprint_persistent(&rt)
                .await
                .map_err(crate::support::to_js_error)?;
            crate::support::finish_json(svc.create_session(
                &fp,
                parsed_provider,
                title,
                model,
                thinking_level,
                parsed_mode,
            ))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (rt, provider, title, model, approval_mode, thinking_level);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "重命名当前账本分桶下的指定 Agent 会话。"]
    pub async fn rename_session(session_id: String, title: String) -> Result<JsonValue, JsError> {
        let rt =
            crate::support::check_gate("rename_session").map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let fp = desktop::resolve_book_fingerprint_persistent(&rt)
                .await
                .map_err(crate::support::to_js_error)?;
            crate::support::finish_json(svc.rename_session(&fp, &session_id, &title))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (rt, session_id, title);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "删除当前账本分桶下的指定会话并清理沙箱与临时令牌。"]
    pub async fn delete_session(session_id: String) -> Result<bool, JsError> {
        let rt =
            crate::support::check_gate("delete_session").map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let fp = desktop::resolve_book_fingerprint_persistent(&rt)
                .await
                .map_err(crate::support::to_js_error)?;
            svc.delete_session(&rt, &fp, &session_id)
                .await
                .map_err(crate::support::to_js_error)
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (rt, session_id);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "只读加载指定会话的本地脱敏历史转录（不启动 CLI 子进程）。"]
    pub async fn get_session_history(session_id: String) -> Result<JsonValue, JsError> {
        let rt = crate::support::check_gate("get_session_history")
            .map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let fp = desktop::resolve_book_fingerprint_persistent(&rt)
                .await
                .map_err(crate::support::to_js_error)?;
            crate::support::finish_json(svc.get_session_history(&fp, &session_id))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (rt, session_id);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "启动或恢复指定会话并签发绑定当前账本指纹的会话临时令牌。"]
    pub async fn resume_session(
        session_id: String,
        initial_attachments: Option<JsonValue>,
    ) -> Result<JsonValue, JsError> {
        let rt =
            crate::support::check_gate("resume_session").map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let attachments: Vec<ledger_app_core::agent::AgentAttachment> =
                crate::support::from_opt_json(initial_attachments)
                    .map_err(crate::support::to_js_error)?;
            let fp = desktop::resolve_book_fingerprint_persistent(&rt)
                .await
                .map_err(crate::support::to_js_error)?;
            let db_dir = rt.effective_db_dir();
            let book_label = desktop::active_book_label(&rt);
            let session = svc
                .resume_session(&rt, &fp, db_dir, book_label, &session_id, attachments)
                .await
                .map_err(crate::support::to_js_error)?;
            crate::support::finish_json(Ok(desktop::ResumeSessionOutcome {
                session,
                active: true,
            }))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (rt, session_id, initial_attachments);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "向活跃会话发送一条用户消息及可选附件。"]
    pub async fn send_message(
        session_id: String,
        message: String,
        attachments: Option<JsonValue>,
    ) -> Result<(), JsError> {
        let _rt =
            crate::support::check_gate("send_message").map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let parsed: Vec<ledger_app_core::agent::AgentAttachment> =
                crate::support::from_opt_json(attachments).map_err(crate::support::to_js_error)?;
            crate::support::finish_unit(svc.send_message(&session_id, message, parsed).await)
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (session_id, message, attachments);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "切换活跃会话使用的模型。"]
    pub async fn set_model(session_id: String, model: String) -> Result<(), JsError> {
        let rt = crate::support::check_gate("set_model").map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let fp = desktop::resolve_book_fingerprint_persistent(&rt)
                .await
                .map_err(crate::support::to_js_error)?;
            crate::support::finish_unit(svc.set_model(&fp, &session_id, model).await)
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (rt, session_id, model);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "设置指定会话的思考等级（支持动态下发时立即生效，否则持久化待下次启动生效）。"]
    pub async fn set_thinking_level(
        session_id: String,
        thinking_level: Option<String>,
    ) -> Result<JsonValue, JsError> {
        let rt = crate::support::check_gate("set_thinking_level")
            .map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let fp = desktop::resolve_book_fingerprint_persistent(&rt)
                .await
                .map_err(crate::support::to_js_error)?;
            crate::support::finish_json(
                svc.set_thinking_level(&fp, &session_id, thinking_level)
                    .await,
            )
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (rt, session_id, thinking_level);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "设置指定会话的写入审批模式并同步至活跃会话令牌。"]
    pub async fn set_approval_mode(session_id: String, mode: String) -> Result<JsonValue, JsError> {
        let rt =
            crate::support::check_gate("set_approval_mode").map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let parsed = parse::parse_approval_mode(&mode).map_err(crate::support::to_js_error)?;
            let fp = desktop::resolve_book_fingerprint_persistent(&rt)
                .await
                .map_err(crate::support::to_js_error)?;
            crate::support::finish_json(svc.set_approval_mode(&rt, &fp, &session_id, parsed))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (rt, session_id, mode);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "停止指定会话当前生成并 fail-closed 拒绝挂起写入审批。"]
    pub async fn stop_generation(session_id: String) -> Result<(), JsError> {
        let rt =
            crate::support::check_gate("stop_generation").map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            crate::support::finish_unit(svc.stop_generation(&rt, &session_id).await)
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (rt, session_id);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "停止指定会话子进程并吊销临时令牌（保留会话索引以便恢复）。"]
    pub async fn stop_session(session_id: String) -> Result<(), JsError> {
        let rt = crate::support::check_gate("stop_session").map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            crate::support::finish_unit(svc.stop_session(&rt, &session_id).await)
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (rt, session_id);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "将外部账单文件以只读拷贝或路径引用方式接入会话沙箱。"]
    pub async fn stage_attachment(
        session_id: String,
        source_path: String,
        copy_read_only: Option<bool>,
    ) -> Result<JsonValue, JsError> {
        let rt =
            crate::support::check_gate("stage_attachment").map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let db_dir = rt.effective_db_dir();
            crate::support::finish_json(svc.stage_attachment(
                &db_dir,
                &session_id,
                std::path::Path::new(&source_path),
                copy_read_only.unwrap_or(true),
            ))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (rt, session_id, source_path, copy_read_only);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "响应服务端写入审批门控请求。"]
    pub fn respond_approval(approval_id: String, decision: String) -> Result<bool, JsError> {
        let rt =
            crate::support::check_gate("respond_approval").map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let parsed = parse::parse_write_approval_decision(&decision)
                .map_err(crate::support::to_js_error)?;
            Ok(svc.respond_approval(&rt, &approval_id, parsed))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (rt, approval_id, decision);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "响应 CLI 原生权限回调请求。"]
    pub async fn respond_permission(
        session_id: String,
        request_id: String,
        decision: String,
    ) -> Result<(), JsError> {
        let _rt = crate::support::check_gate("respond_permission")
            .map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            let parsed =
                parse::parse_permission_decision(&decision).map_err(crate::support::to_js_error)?;
            crate::support::finish_unit(
                svc.respond_permission(&session_id, &request_id, parsed)
                    .await,
            )
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = (session_id, request_id, decision);
            Err(mobile_unavailable_error())
        }
    }

    #[doc = "查询是否存在活跃 Agent 会话或挂起写入审批。"]
    pub fn has_active_agent_work() -> Result<JsonValue, JsError> {
        let rt = crate::support::check_gate("has_active_agent_work")
            .map_err(crate::support::to_js_error)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let svc = agent_service().map_err(crate::support::to_js_error)?;
            crate::support::finish_json(Ok(svc.has_active_work(&rt)))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _ = rt;
            crate::support::finish_json(Ok(serde_json::json!({
                "active_sessions": 0,
                "pending_approvals": 0,
                "has_work": false,
            })))
        }
    }
}

#[cfg(all(test, not(any(target_os = "android", target_os = "ios"))))]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests;
