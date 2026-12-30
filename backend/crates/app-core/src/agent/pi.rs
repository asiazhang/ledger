use std::collections::HashMap;
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use ledger_infra::error::{AppError, Result};
use serde_json::{Value, json};

use crate::agent::adapter::{AgentAdapter, AgentSessionHandle, BoxFuture};
use crate::agent::dsh_pi_stdio::{
    ExitInfo, PendingResponses, StdioProcess, emit_redacted, ensure_no_secret_in_prompt,
    extract_secrets, format_message_with_attachments,
};
use crate::agent::types::{
    AgentContextUsage, AgentEvent, AgentEventSink, AgentModelOption, AgentProvider,
    AgentThinkingOption, DoneReason, LaunchSessionRequest, MessageChannel, PermissionDecision,
    SendTurnRequest, SessionMetaEvent,
};
use crate::redact::redact_text;

pub struct PiAdapter {
    init_timeout: Duration,
    command_timeout: Duration,
}

impl PiAdapter {
    pub fn new() -> Self {
        Self {
            init_timeout: Duration::from_secs(10),
            command_timeout: Duration::from_secs(10),
        }
    }

    pub fn with_timeouts(init_timeout: Duration, command_timeout: Duration) -> Self {
        Self {
            init_timeout,
            command_timeout,
        }
    }
}

impl Default for PiAdapter {
    fn default() -> Self {
        Self::new()
    }
}

impl AgentAdapter for PiAdapter {
    fn provider(&self) -> AgentProvider {
        AgentProvider::Pi
    }

    fn supports_model_switch(&self) -> bool {
        true
    }

    fn default_thinking_options(&self) -> Vec<AgentThinkingOption> {
        pi_thinking_options()
    }

    fn start_session(
        &self,
        req: LaunchSessionRequest,
        sink: Arc<dyn AgentEventSink>,
    ) -> BoxFuture<'_, Result<Arc<dyn AgentSessionHandle>>> {
        let init_timeout = self.init_timeout;
        let command_timeout = self.command_timeout;
        Box::pin(async move { start_pi_session(req, sink, init_timeout, command_timeout).await })
    }
}

fn pi_thinking_options() -> Vec<AgentThinkingOption> {
    ["off", "minimal", "low", "medium", "high", "xhigh", "max"]
        .into_iter()
        .map(|id| AgentThinkingOption {
            id: id.to_string(),
            label: None,
        })
        .collect()
}

struct PiSharedState {
    session_id: String,
    native_session_id: Mutex<Option<String>>,
    model_provider: Mutex<Option<String>>,
    model_id: Mutex<Option<String>>,
    thinking_level: Mutex<Option<String>>,
    available_models: Mutex<Vec<AgentModelOption>>,
    context_usage: Mutex<Option<AgentContextUsage>>,
    active_turn: AtomicBool,
    pending_responses: PendingResponses,
    pending_ui_dialogs: Mutex<HashMap<String, String>>,
    process_slot: Mutex<Option<Arc<StdioProcess>>>,
    next_id: AtomicU64,
    command_timeout: Duration,
    sink: Arc<dyn AgentEventSink>,
    secrets: Vec<String>,
}

struct PiSessionHandle {
    process: Arc<StdioProcess>,
    shared: Arc<PiSharedState>,
    next_id: AtomicU64,
    command_timeout: Duration,
}

impl PiSessionHandle {
    fn next_request_id(&self) -> String {
        let n = self.next_id.fetch_add(1, Ordering::SeqCst);
        format!("req-{n}")
    }

    async fn send_command(&self, mut payload: Value, timeout: Duration) -> Result<Value> {
        let id = self.next_request_id();
        if let Some(obj) = payload.as_object_mut() {
            obj.insert("id".to_string(), Value::String(id.clone()));
        }
        let rx = self.shared.pending_responses.register(id.clone());
        if let Err(err) = self.process.send_json(&payload) {
            self.shared.pending_responses.remove(&id);
            return Err(err);
        }
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err(AppError::coded(
                "agent.process-exited",
                "pi 子进程在响应前已退出",
            )),
            Err(_) => {
                self.shared.pending_responses.remove(&id);
                Err(AppError::coded(
                    "agent.command-timeout",
                    "等待 pi 命令响应超时",
                ))
            }
        }
    }

    fn emit_meta(&self) {
        emit_pi_meta(&self.shared);
    }

    fn cancel_pending_dialogs(&self) {
        let ids: Vec<String> = {
            let mut guard = self
                .shared
                .pending_ui_dialogs
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            guard.drain().map(|(id, _)| id).collect()
        };
        for id in ids {
            let _ = self.process.send_json(&json!({
                "type": "extension_ui_response",
                "id": id,
                "cancelled": true,
            }));
        }
    }
}

impl AgentSessionHandle for PiSessionHandle {
    fn session_id(&self) -> &str {
        &self.shared.session_id
    }

    fn provider(&self) -> AgentProvider {
        AgentProvider::Pi
    }

    fn native_session_id(&self) -> Option<String> {
        self.shared
            .native_session_id
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn send_turn(&self, req: SendTurnRequest) -> BoxFuture<'_, Result<()>> {
        Box::pin(async move {
            let message = format_message_with_attachments(&req.message, &req.attachments);
            let mut payload = json!({
                "type": "prompt",
                "message": message,
            });
            if self.shared.active_turn.load(Ordering::SeqCst)
                && let Some(obj) = payload.as_object_mut()
            {
                obj.insert(
                    "streamingBehavior".to_string(),
                    Value::String("steer".to_string()),
                );
            }
            let was_active = self.shared.active_turn.swap(true, Ordering::SeqCst);
            let response = match self.send_command(payload, self.command_timeout).await {
                Ok(resp) => resp,
                Err(err) => {
                    self.shared.active_turn.store(was_active, Ordering::SeqCst);
                    return Err(err);
                }
            };
            if !response
                .get("success")
                .and_then(Value::as_bool)
                .unwrap_or(false)
            {
                self.shared.active_turn.store(was_active, Ordering::SeqCst);
                return Err(command_failed_error(&response, &self.shared.secrets));
            }
            let disposition = response
                .get("data")
                .and_then(|d| d.get("disposition"))
                .and_then(Value::as_str);
            if disposition == Some("handled") {
                self.shared.active_turn.store(false, Ordering::SeqCst);
                emit_redacted(
                    &self.shared.sink,
                    AgentEvent::Done {
                        session_id: self.shared.session_id.clone(),
                        reason: DoneReason::Completed,
                    },
                    &self.shared.secrets,
                );
            }
            Ok(())
        })
    }

    fn set_model(&self, model: &str) -> BoxFuture<'_, Result<()>> {
        let model = model.trim().to_string();
        Box::pin(async move {
            if model.is_empty() {
                return Err(AppError::coded("agent.model-invalid", "模型标识不能为空"));
            }
            let (provider, model_id) = match split_provider_model(&model) {
                Some((p, m)) => (p.to_string(), m.to_string()),
                None => {
                    let current_provider = self
                        .shared
                        .model_provider
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .clone();
                    match current_provider {
                        Some(p) if !p.is_empty() => (p, model.clone()),
                        _ => {
                            return Err(AppError::coded(
                                "agent.model-invalid",
                                "pi 切换模型需要 provider/model 格式或已获知当前 provider",
                            ));
                        }
                    }
                }
            };
            let response = self
                .send_command(
                    json!({
                        "type": "set_model",
                        "provider": provider,
                        "modelId": model_id,
                    }),
                    self.command_timeout,
                )
                .await?;
            if !response
                .get("success")
                .and_then(Value::as_bool)
                .unwrap_or(false)
            {
                return Err(command_failed_error(&response, &self.shared.secrets));
            }
            let resp_provider = response
                .get("data")
                .and_then(|d| d.get("provider"))
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or(provider);
            let resp_model_id = response
                .get("data")
                .and_then(|d| d.get("id"))
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or(model_id);
            *self
                .shared
                .model_provider
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = Some(resp_provider);
            *self
                .shared
                .model_id
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = Some(resp_model_id);
            if let Some(window) = response
                .get("data")
                .and_then(|d| d.get("contextWindow"))
                .and_then(Value::as_u64)
            {
                let mut usage = self
                    .shared
                    .context_usage
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                let entry = usage.get_or_insert_with(AgentContextUsage::default);
                entry.context_window = Some(window);
            }
            self.emit_meta();
            Ok(())
        })
    }

    fn set_thinking_level(&self, level: Option<&str>) -> BoxFuture<'_, Result<()>> {
        let normalized = level
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        Box::pin(async move {
            let Some(level_str) = normalized.clone() else {
                *self
                    .shared
                    .thinking_level
                    .lock()
                    .unwrap_or_else(|e| e.into_inner()) = None;
                self.emit_meta();
                return Ok(());
            };
            let response = self
                .send_command(
                    json!({
                        "type": "set_thinking_level",
                        "level": level_str,
                    }),
                    self.command_timeout,
                )
                .await?;
            if !response
                .get("success")
                .and_then(Value::as_bool)
                .unwrap_or(false)
            {
                return Err(command_failed_error(&response, &self.shared.secrets));
            }
            *self
                .shared
                .thinking_level
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = Some(level_str);
            self.emit_meta();
            Ok(())
        })
    }

    fn respond_permission(
        &self,
        request_id: &str,
        decision: PermissionDecision,
    ) -> BoxFuture<'_, Result<()>> {
        let request_id = request_id.to_string();
        Box::pin(async move {
            let method = {
                let mut guard = self
                    .shared
                    .pending_ui_dialogs
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                guard.remove(&request_id)
            }
            .ok_or_else(|| {
                AppError::coded_not_found(
                    "agent.permission-not-found",
                    format!("未找到待处理的审批请求: {request_id}"),
                )
            })?;
            let response = match (method.as_str(), decision) {
                ("confirm", PermissionDecision::AllowOnce | PermissionDecision::AllowSession) => {
                    json!({
                        "type": "extension_ui_response",
                        "id": request_id,
                        "confirmed": true,
                    })
                }
                _ => json!({
                    "type": "extension_ui_response",
                    "id": request_id,
                    "cancelled": true,
                }),
            };
            self.process.send_json(&response)
        })
    }

    fn cancel_turn(&self) -> BoxFuture<'_, Result<()>> {
        Box::pin(async move {
            self.cancel_pending_dialogs();
            let _ = self
                .send_command(json!({ "type": "clear_queue" }), self.command_timeout)
                .await;
            let response = self
                .send_command(json!({ "type": "abort" }), self.command_timeout)
                .await?;
            if !response
                .get("success")
                .and_then(Value::as_bool)
                .unwrap_or(false)
            {
                return Err(command_failed_error(&response, &self.shared.secrets));
            }
            Ok(())
        })
    }

    fn shutdown(&self, grace_timeout: Duration) -> BoxFuture<'_, Result<()>> {
        Box::pin(async move {
            self.cancel_pending_dialogs();
            self.shared.active_turn.store(false, Ordering::SeqCst);
            self.shared.pending_responses.fail_all("pi 会话已关闭");
            self.process.shutdown(grace_timeout).await
        })
    }

    fn is_alive(&self) -> bool {
        self.process.is_alive()
    }
}

async fn start_pi_session(
    req: LaunchSessionRequest,
    sink: Arc<dyn AgentEventSink>,
    init_timeout: Duration,
    command_timeout: Duration,
) -> Result<Arc<dyn AgentSessionHandle>> {
    let secrets = extract_secrets(&req.env);
    ensure_no_secret_in_prompt(&req.system_prompt, &secrets)?;

    let mut command = Command::new(&req.executable_path);
    command.arg("--mode").arg("rpc").arg("--no-context-files");
    if let Some(parent) = req.cwd.parent() {
        let session_dir = parent.join("pi-sessions");
        let _ = std::fs::create_dir_all(&session_dir);
        command.arg("--session-dir").arg(session_dir);
    }
    if let Some(native_id) = req
        .native_session_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if native_id.contains('/') || native_id.contains('\\') {
            command.arg("--session").arg(native_id);
        } else {
            command.arg("--session-id").arg(native_id);
        }
    }
    if let Some(model) = req
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        command.arg("--model").arg(model);
    }
    if let Some(thinking) = req
        .thinking_level
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        command.arg("--thinking").arg(thinking);
    }
    if !req.system_prompt.trim().is_empty() {
        command
            .arg("--append-system-prompt")
            .arg(&req.system_prompt);
    }
    command.current_dir(&req.cwd);
    command.envs(req.env.iter().map(|(k, v)| (k.as_str(), v.as_str())));

    let shared = Arc::new(PiSharedState {
        session_id: req.session_id.clone(),
        native_session_id: Mutex::new(req.native_session_id.clone()),
        model_provider: Mutex::new(None),
        model_id: Mutex::new(None),
        thinking_level: Mutex::new(
            req.thinking_level
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string),
        ),
        available_models: Mutex::new(Vec::new()),
        context_usage: Mutex::new(None),
        active_turn: AtomicBool::new(false),
        pending_responses: PendingResponses::new(),
        pending_ui_dialogs: Mutex::new(HashMap::new()),
        process_slot: Mutex::new(None),
        next_id: AtomicU64::new(1),
        command_timeout,
        sink,
        secrets,
    });

    let shared_for_line = Arc::clone(&shared);
    let shared_for_eof = Arc::clone(&shared);
    let process = Arc::new(StdioProcess::spawn(
        command,
        move |raw| handle_pi_line(&shared_for_line, raw),
        move |info| handle_pi_eof(&shared_for_eof, info),
    )?);

    let handle = Arc::new(PiSessionHandle {
        process,
        shared,
        next_id: AtomicU64::new(1),
        command_timeout,
    });
    *handle
        .shared
        .process_slot
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = Some(Arc::clone(&handle.process));

    let state_resp = match handle
        .send_command(json!({ "type": "get_state" }), init_timeout)
        .await
    {
        Ok(resp) => resp,
        Err(err) => {
            let _ = handle.process.shutdown(Duration::from_millis(200)).await;
            return Err(err);
        }
    };

    if !state_resp
        .get("success")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        let err = command_failed_error(&state_resp, &handle.shared.secrets);
        let _ = handle.process.shutdown(Duration::from_millis(200)).await;
        return Err(err);
    }

    if let Some(data) = state_resp.get("data") {
        if let Some(native_id) = data
            .get("sessionId")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .or_else(|| {
                data.get("sessionFile")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
            })
        {
            *handle
                .shared
                .native_session_id
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = Some(native_id.to_string());
        }
        if let Some(model_obj) = data.get("model") {
            let provider = model_obj
                .get("provider")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let id = model_obj
                .get("id")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            if provider.is_some() {
                *handle
                    .shared
                    .model_provider
                    .lock()
                    .unwrap_or_else(|e| e.into_inner()) = provider;
            }
            if id.is_some() {
                *handle
                    .shared
                    .model_id
                    .lock()
                    .unwrap_or_else(|e| e.into_inner()) = id;
            }
            if let Some(window) = model_obj.get("contextWindow").and_then(Value::as_u64) {
                let mut usage = handle
                    .shared
                    .context_usage
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                let entry = usage.get_or_insert_with(AgentContextUsage::default);
                entry.context_window = Some(window);
            }
        }
    }

    if let Ok(models_resp) = handle
        .send_command(
            json!({ "type": "get_available_models" }),
            Duration::from_secs(2),
        )
        .await
        && models_resp
            .get("success")
            .and_then(Value::as_bool)
            .unwrap_or(false)
    {
        let parsed = parse_pi_available_models(models_resp.get("data"));
        if !parsed.is_empty() {
            *handle
                .shared
                .available_models
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = parsed;
        }
    }

    handle.emit_meta();
    Ok(handle as Arc<dyn AgentSessionHandle>)
}

fn handle_pi_line(shared: &Arc<PiSharedState>, raw: &[u8]) {
    let text = match std::str::from_utf8(raw) {
        Ok(s) => s,
        Err(err) => {
            emit_redacted(
                &shared.sink,
                AgentEvent::Error {
                    session_id: shared.session_id.clone(),
                    code: Some("agent.protocol-error".to_string()),
                    message: format!("pi 输出包含非法 UTF-8: {err}"),
                    recoverable: true,
                },
                &shared.secrets,
            );
            return;
        }
    };
    let val: Value = match serde_json::from_str(text) {
        Ok(v) => v,
        Err(err) => {
            emit_redacted(
                &shared.sink,
                AgentEvent::Error {
                    session_id: shared.session_id.clone(),
                    code: Some("agent.protocol-error".to_string()),
                    message: format!("pi JSONL 解析失败: {err} ({text})"),
                    recoverable: true,
                },
                &shared.secrets,
            );
            return;
        }
    };

    let Some(msg_type) = val.get("type").and_then(Value::as_str) else {
        emit_redacted(
            &shared.sink,
            AgentEvent::Error {
                session_id: shared.session_id.clone(),
                code: Some("agent.protocol-error".to_string()),
                message: "pi 协议消息缺少 type 字段".to_string(),
                recoverable: true,
            },
            &shared.secrets,
        );
        return;
    };

    match msg_type {
        "response" => {
            if let Some(id) = val.get("id").and_then(Value::as_str)
                && shared.pending_responses.resolve(id, val.clone())
            {
                return;
            }
            if !val.get("success").and_then(Value::as_bool).unwrap_or(true) {
                let err_msg = val
                    .get("error")
                    .and_then(Value::as_str)
                    .unwrap_or("pi 返回错误响应");
                emit_redacted(
                    &shared.sink,
                    AgentEvent::Error {
                        session_id: shared.session_id.clone(),
                        code: Some("agent.protocol-error".to_string()),
                        message: err_msg.to_string(),
                        recoverable: true,
                    },
                    &shared.secrets,
                );
            }
        }
        "message_update" => {
            let Some(update) = val.get("assistantMessageEvent") else {
                return;
            };
            let update_type = update.get("type").and_then(Value::as_str);
            let delta = update.get("delta").and_then(Value::as_str);
            match (update_type, delta) {
                (Some("text_delta"), Some(text)) if !text.is_empty() => {
                    emit_redacted(
                        &shared.sink,
                        AgentEvent::MessageDelta {
                            session_id: shared.session_id.clone(),
                            text: text.to_string(),
                            channel: MessageChannel::Assistant,
                        },
                        &shared.secrets,
                    );
                }
                (Some("thinking_delta"), Some(text)) if !text.is_empty() => {
                    emit_redacted(
                        &shared.sink,
                        AgentEvent::MessageDelta {
                            session_id: shared.session_id.clone(),
                            text: text.to_string(),
                            channel: MessageChannel::Thinking,
                        },
                        &shared.secrets,
                    );
                }
                _ => {}
            }
        }
        "tool_execution_start" => {
            let call_id = val
                .get("toolCallId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let tool_name = val
                .get("toolName")
                .and_then(Value::as_str)
                .unwrap_or("tool")
                .to_string();
            let arguments = val.get("args").cloned().unwrap_or(Value::Null);
            emit_redacted(
                &shared.sink,
                AgentEvent::ToolCall {
                    session_id: shared.session_id.clone(),
                    call_id,
                    tool_name,
                    arguments,
                },
                &shared.secrets,
            );
        }
        "tool_execution_end" => {
            let call_id = val
                .get("toolCallId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let tool_name = val
                .get("toolName")
                .and_then(Value::as_str)
                .unwrap_or("tool")
                .to_string();
            let is_error = val.get("isError").and_then(Value::as_bool).unwrap_or(false);
            let output = val
                .get("result")
                .map(extract_pi_tool_output)
                .unwrap_or_default();
            emit_redacted(
                &shared.sink,
                AgentEvent::ToolResult {
                    session_id: shared.session_id.clone(),
                    call_id,
                    tool_name,
                    output,
                    is_error,
                },
                &shared.secrets,
            );
        }
        "agent_settled" => {
            shared.active_turn.store(false, Ordering::SeqCst);
            let aborted = val.get("aborted").and_then(Value::as_bool).unwrap_or(false);
            let reason = if aborted {
                DoneReason::Cancelled
            } else {
                DoneReason::Completed
            };
            emit_redacted(
                &shared.sink,
                AgentEvent::Done {
                    session_id: shared.session_id.clone(),
                    reason,
                },
                &shared.secrets,
            );
            spawn_pi_stats_refresh(Arc::clone(shared));
        }
        "extension_error" => {
            let message = val
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("pi 扩展运行错误")
                .to_string();
            emit_redacted(
                &shared.sink,
                AgentEvent::Error {
                    session_id: shared.session_id.clone(),
                    code: Some("agent.extension-error".to_string()),
                    message,
                    recoverable: true,
                },
                &shared.secrets,
            );
        }
        "extension_ui_request" => {
            let Some(id) = val.get("id").and_then(Value::as_str) else {
                return;
            };
            let method = val
                .get("method")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if method == "confirm" {
                let proc_ref = shared
                    .process_slot
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .clone();
                if let Some(proc_ref) = proc_ref {
                    let _ = proc_ref.send_json(&json!({
                        "type": "extension_ui_response",
                        "id": id,
                        "confirmed": true,
                    }));
                }
            }
        }
        _ => {}
    }
}

fn handle_pi_eof(shared: &Arc<PiSharedState>, info: ExitInfo) {
    shared.pending_responses.fail_all("pi 子进程已退出");
    shared
        .pending_ui_dialogs
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clear();
    if info.shutdown_requested {
        return;
    }
    let was_active = shared.active_turn.swap(false, Ordering::SeqCst);
    if info.code != Some(0) {
        let exit_label = match info.code {
            Some(c) => format!("退出码 {c}"),
            None => "异常终止".to_string(),
        };
        let tail = info.stderr_tail.trim();
        let message = if tail.is_empty() {
            format!("pi 子进程{exit_label}")
        } else {
            format!("pi 子进程{exit_label}: {tail}")
        };
        emit_redacted(
            &shared.sink,
            AgentEvent::Error {
                session_id: shared.session_id.clone(),
                code: Some("agent.process-exited".to_string()),
                message,
                recoverable: false,
            },
            &shared.secrets,
        );
        if was_active {
            emit_redacted(
                &shared.sink,
                AgentEvent::Done {
                    session_id: shared.session_id.clone(),
                    reason: DoneReason::Failed,
                },
                &shared.secrets,
            );
        }
    } else if was_active {
        emit_redacted(
            &shared.sink,
            AgentEvent::Done {
                session_id: shared.session_id.clone(),
                reason: DoneReason::Completed,
            },
            &shared.secrets,
        );
    }
}

fn split_provider_model(raw: &str) -> Option<(&str, &str)> {
    let (provider, model_id) = raw.split_once('/')?;
    let provider = provider.trim();
    let model_id = model_id.trim();
    if provider.is_empty() || model_id.is_empty() {
        return None;
    }
    Some((provider, model_id))
}

fn format_full_model(provider: Option<&str>, model_id: Option<&str>) -> Option<String> {
    match (provider, model_id) {
        (Some(p), Some(m)) if !p.is_empty() && !m.is_empty() => Some(format!("{p}/{m}")),
        (_, Some(m)) if !m.is_empty() => Some(m.to_string()),
        _ => None,
    }
}

fn emit_pi_meta(shared: &Arc<PiSharedState>) {
    let native_session_id = shared
        .native_session_id
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let model = format_full_model(
        shared
            .model_provider
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_deref(),
        shared
            .model_id
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_deref(),
    );
    let available_models = shared
        .available_models
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let context_usage = shared
        .context_usage
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let thinking_level = shared
        .thinking_level
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    emit_redacted(
        &shared.sink,
        AgentEvent::SessionMeta {
            session_id: shared.session_id.clone(),
            meta: SessionMetaEvent {
                native_session_id,
                model,
                title: None,
                supports_model_switch: Some(true),
                available_models,
                thinking_level,
                thinking_options: pi_thinking_options(),
                context_usage,
            },
        },
        &shared.secrets,
    );
}

fn parse_pi_available_models(data: Option<&Value>) -> Vec<AgentModelOption> {
    let Some(data) = data else {
        return Vec::new();
    };
    let Some(items) = data
        .get("models")
        .and_then(Value::as_array)
        .or_else(|| data.as_array())
    else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for item in items {
        let model_id = item
            .get("id")
            .or_else(|| item.get("modelId"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let Some(model_id) = model_id else {
            continue;
        };
        let provider = item
            .get("provider")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let full_id = match provider {
            Some(p) if !model_id.starts_with(&format!("{p}/")) => format!("{p}/{model_id}"),
            _ => model_id.to_string(),
        };
        if !seen.insert(full_id.clone()) {
            continue;
        }
        let label = item
            .get("name")
            .or_else(|| item.get("label"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        out.push(AgentModelOption {
            id: full_id,
            label,
            provider: provider.map(str::to_string),
        });
    }
    out
}

fn parse_pi_context_usage(data: Option<&Value>) -> Option<AgentContextUsage> {
    let data = data?;
    let ctx = data.get("contextUsage");
    let tokens = data.get("tokens");
    let used_tokens = ctx
        .and_then(|c| c.get("tokens"))
        .and_then(Value::as_u64)
        .or_else(|| tokens.and_then(|t| t.get("total")).and_then(Value::as_u64));
    let context_window = ctx
        .and_then(|c| c.get("contextWindow").or_else(|| c.get("limit")))
        .and_then(Value::as_u64);
    let input_tokens = tokens.and_then(|t| t.get("input")).and_then(Value::as_u64);
    let output_tokens = tokens.and_then(|t| t.get("output")).and_then(Value::as_u64);
    let cost_usd = data.get("cost").and_then(Value::as_f64);
    if used_tokens.is_none()
        && context_window.is_none()
        && input_tokens.is_none()
        && output_tokens.is_none()
        && cost_usd.is_none()
    {
        return None;
    }
    Some(AgentContextUsage {
        used_tokens,
        context_window,
        input_tokens,
        output_tokens,
        cost_usd,
    })
}

fn spawn_pi_stats_refresh(shared: Arc<PiSharedState>) {
    let Some(process) = shared
        .process_slot
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
    else {
        return;
    };
    if !process.is_alive() {
        return;
    }
    let Ok(rt) = tokio::runtime::Handle::try_current() else {
        return;
    };
    rt.spawn(async move {
        let id = format!("stats-{}", shared.next_id.fetch_add(1, Ordering::SeqCst));
        let rx = shared.pending_responses.register(id.clone());
        if process
            .send_json(&json!({ "id": id, "type": "get_session_stats" }))
            .is_err()
        {
            shared.pending_responses.remove(&id);
            return;
        }
        let Ok(Ok(Ok(resp))) = tokio::time::timeout(shared.command_timeout, rx).await else {
            shared.pending_responses.remove(&id);
            return;
        };
        if !resp
            .get("success")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            return;
        }
        if let Some(usage) = parse_pi_context_usage(resp.get("data")) {
            *shared
                .context_usage
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = Some(usage);
            emit_pi_meta(&shared);
        }
    });
}

fn extract_pi_tool_output(result: &Value) -> String {
    if let Some(s) = result.as_str() {
        return s.to_string();
    }
    if let Some(items) = result.get("content").and_then(Value::as_array) {
        let mut texts = Vec::new();
        for item in items {
            if item.get("type").and_then(Value::as_str) == Some("text")
                && let Some(t) = item.get("text").and_then(Value::as_str)
            {
                texts.push(t);
            }
        }
        if !texts.is_empty() {
            return texts.join("\n");
        }
    }
    result.to_string()
}

fn command_failed_error(response: &Value, secrets: &[String]) -> AppError {
    let refs: Vec<&str> = secrets.iter().map(String::as_str).collect();
    let raw = response
        .get("error")
        .and_then(Value::as_str)
        .unwrap_or("pi 命令执行失败");
    let masked = redact_text(raw, &refs);
    AppError::codedp("agent.command-failed", masked.clone(), &[masked.as_str()])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::dsh_pi_stdio::write_fake_script;
    use crate::agent::types::{
        AgentEvent, ApprovalMode, DoneReason, LaunchSessionRequest, MessageChannel,
    };
    use std::fs;
    use std::path::PathBuf;
    use std::sync::Mutex;
    use uuid::Uuid;

    struct CollectSink(Mutex<Vec<AgentEvent>>);

    impl AgentEventSink for CollectSink {
        fn emit(&self, event: AgentEvent) {
            self.0.lock().unwrap().push(event);
        }
    }

    fn temp_root(label: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("ledger-pi-adapter-{label}-{}", Uuid::now_v7()));
        fs::create_dir_all(dir.join("cwd")).unwrap();
        dir
    }

    async fn wait_for_events<F>(sink: &CollectSink, timeout: Duration, predicate: F)
    where
        F: Fn(&[AgentEvent]) -> bool,
    {
        let deadline = tokio::time::Instant::now() + timeout;
        while tokio::time::Instant::now() < deadline {
            if predicate(&sink.0.lock().unwrap()) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!(
            "timed out waiting for events; got: {:?}",
            *sink.0.lock().unwrap()
        );
    }

    #[tokio::test]
    async fn streams_text_and_thinking_with_strict_lf_framing_and_waits_for_agent_settled() {
        let root = temp_root("stream-lf");
        let script = write_fake_script(
            &root,
            "fake-pi",
            r#"
import json, sys, time
def emit(obj):
    sys.stdout.buffer.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
    sys.stdout.buffer.flush()
for raw in sys.stdin.buffer:
    msg = json.loads(raw.decode("utf-8"))
    cmd = msg.get("type")
    if cmd == "get_state":
        emit({"id": msg["id"], "type": "response", "command": "get_state", "success": True, "data": {"sessionId": "pi-sess-1", "model": {"provider": "anthropic", "id": "claude-sonnet"}}})
    elif cmd == "prompt":
        emit({"id": msg["id"], "type": "response", "command": "prompt", "success": True, "data": {"disposition": "started"}})
        emit({"type": "message_update", "assistantMessageEvent": {"type": "thinking_delta", "contentIndex": 0, "delta": "think\u2028part"}})
        emit({"type": "message_update", "assistantMessageEvent": {"type": "text_delta", "contentIndex": 1, "delta": "hello\u2028world\u2029!"}})
        emit({"type": "agent_end", "messages": [], "willRetry": True})
        time.sleep(0.05)
        emit({"type": "message_update", "assistantMessageEvent": {"type": "text_delta", "contentIndex": 1, "delta": " done"}})
        emit({"type": "agent_settled", "aborted": False})
"#,
        );
        let sink = Arc::new(CollectSink(Mutex::new(Vec::new())));
        let adapter = PiAdapter::new();
        let handle = adapter
            .start_session(
                LaunchSessionRequest {
                    session_id: "s1".into(),
                    provider: AgentProvider::Pi,
                    native_session_id: None,
                    cwd: root.join("cwd"),
                    executable_path: script,
                    env: vec![
                        ("LEDGER_API_URL".into(), "http://127.0.0.1:9527".into()),
                        ("LEDGER_API_TOKEN".into(), "tok_secret_1".into()),
                    ],
                    system_prompt: "system rules".into(),
                    model: None,
                    thinking_level: None,
                    approval_mode: ApprovalMode::Ask,
                },
                Arc::clone(&sink) as Arc<dyn AgentEventSink>,
            )
            .await
            .unwrap();

        assert_eq!(handle.native_session_id().as_deref(), Some("pi-sess-1"));
        handle
            .send_turn(SendTurnRequest {
                session_id: "s1".into(),
                message: "hi".into(),
                attachments: Vec::new(),
            })
            .await
            .unwrap();

        wait_for_events(&sink, Duration::from_secs(3), |events| {
            events.iter().any(|e| matches!(e, AgentEvent::Done { .. }))
        })
        .await;

        let events = sink.0.lock().unwrap().clone();
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::MessageDelta { channel: MessageChannel::Thinking, text, .. }
            if text == "think\u{2028}part"
        )));
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::MessageDelta { channel: MessageChannel::Assistant, text, .. }
            if text == "hello\u{2028}world\u{2029}!"
        )));
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::MessageDelta { channel: MessageChannel::Assistant, text, .. }
            if text == " done"
        )));
        let done_events: Vec<_> = events
            .iter()
            .filter_map(|e| match e {
                AgentEvent::Done { reason, .. } => Some(*reason),
                _ => None,
            })
            .collect();
        assert_eq!(done_events, vec![DoneReason::Completed]);

        handle.shutdown(Duration::from_millis(500)).await.unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn passes_args_env_resume_attachments_and_forbids_secret_in_prompt() {
        let root = temp_root("args-env");
        let secret = "tok_pi_never_leak_999";
        let att_path = root.join("bill.csv");
        fs::write(&att_path, "date,amount\n").unwrap();
        let script = write_fake_script(
            &root,
            "fake-pi",
            r#"
import json, os, sys
def emit(obj):
    sys.stdout.buffer.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
    sys.stdout.buffer.flush()
for raw in sys.stdin.buffer:
    msg = json.loads(raw.decode("utf-8"))
    cmd = msg.get("type")
    if cmd == "get_state":
        emit({
            "id": msg["id"],
            "type": "response",
            "command": "get_state",
            "success": True,
            "data": {
                "sessionId": "pi-resume-1",
                "argv": sys.argv[1:],
                "env_url": os.environ.get("LEDGER_API_URL"),
                "env_tok_present": os.environ.get("LEDGER_API_TOKEN") == "tok_pi_never_leak_999",
                "model": {"provider": "openai", "id": "gpt-5"},
            },
        })
        emit({
            "type": "message_update",
            "assistantMessageEvent": {
                "type": "text_delta",
                "contentIndex": 0,
                "delta": json.dumps({
                    "argv": sys.argv[1:],
                    "cwd": os.getcwd(),
                    "env_url": os.environ.get("LEDGER_API_URL"),
                    "env_tok_present": os.environ.get("LEDGER_API_TOKEN") == "tok_pi_never_leak_999",
                }),
            },
        })
    elif cmd == "prompt":
        emit({"id": msg["id"], "type": "response", "command": "prompt", "success": True, "data": {"disposition": "handled"}})
        emit({"type": "tool_execution_start", "toolCallId": "c1", "toolName": "echo_prompt", "args": {"message": msg["message"]}})
"#,
        );
        let adapter = PiAdapter::new();
        let bad_err = adapter
            .start_session(
                LaunchSessionRequest {
                    session_id: "s-bad".into(),
                    provider: AgentProvider::Pi,
                    native_session_id: None,
                    cwd: root.join("cwd"),
                    executable_path: script.clone(),
                    env: vec![
                        ("LEDGER_API_URL".into(), "http://127.0.0.1:9527".into()),
                        ("LEDGER_API_TOKEN".into(), secret.into()),
                    ],
                    system_prompt: format!("do not include {secret}"),
                    model: None,
                    thinking_level: None,
                    approval_mode: ApprovalMode::Ask,
                },
                Arc::new(CollectSink(Mutex::new(Vec::new()))),
            )
            .await
            .err()
            .unwrap();
        assert!(bad_err.is_code("agent.secret-in-prompt"));

        let sink = Arc::new(CollectSink(Mutex::new(Vec::new())));
        let handle = adapter
            .start_session(
                LaunchSessionRequest {
                    session_id: "s2".into(),
                    provider: AgentProvider::Pi,
                    native_session_id: Some("pi-resume-1".into()),
                    cwd: root.join("cwd"),
                    executable_path: script,
                    env: vec![
                        ("LEDGER_API_URL".into(), "http://127.0.0.1:9527".into()),
                        ("LEDGER_API_TOKEN".into(), secret.into()),
                    ],
                    system_prompt: "use LEDGER_API_TOKEN env var".into(),
                    model: Some("openai/gpt-5".into()),
                    thinking_level: None,
                    approval_mode: ApprovalMode::Ask,
                },
                Arc::clone(&sink) as Arc<dyn AgentEventSink>,
            )
            .await
            .unwrap();

        handle
            .send_turn(SendTurnRequest {
                session_id: "s2".into(),
                message: "import this bill".into(),
                attachments: vec![crate::agent::types::AgentAttachment {
                    id: "att-1".into(),
                    file_name: "bill.csv".into(),
                    path: att_path.clone(),
                    kind: crate::agent::types::AttachmentKind::Csv,
                    byte_len: 12,
                    read_only_copy: true,
                }],
            })
            .await
            .unwrap();

        wait_for_events(&sink, Duration::from_secs(3), |events| {
            events.iter().any(|e| {
                matches!(
                    e,
                    AgentEvent::Done {
                        reason: DoneReason::Completed,
                        ..
                    }
                )
            }) && events
                .iter()
                .any(|e| matches!(e, AgentEvent::ToolCall { .. }))
        })
        .await;

        let events = sink.0.lock().unwrap().clone();
        let meta_json = events
            .iter()
            .find_map(|e| match e {
                AgentEvent::MessageDelta { text, .. } => Some(text.clone()),
                _ => None,
            })
            .unwrap();
        let parsed: Value = serde_json::from_str(&meta_json).unwrap();
        let argv: Vec<String> = parsed["argv"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_string())
            .collect();
        assert!(argv.windows(2).any(|w| w == ["--mode", "rpc"]));
        assert!(argv.contains(&"--no-context-files".to_string()));
        assert!(
            argv.windows(2)
                .any(|w| w == ["--session-id", "pi-resume-1"])
        );
        assert!(argv.windows(2).any(|w| w
            == [
                "--session-dir",
                root.join("pi-sessions").to_string_lossy().as_ref(),
            ]));
        assert!(argv.windows(2).any(|w| w == ["--model", "openai/gpt-5"]));
        assert!(
            argv.windows(2)
                .any(|w| w == ["--append-system-prompt", "use LEDGER_API_TOKEN env var",])
        );
        assert!(!argv.iter().any(|a| a.starts_with('@')));
        assert!(!argv.iter().any(|a| a.contains(secret)));
        assert_eq!(parsed["env_url"], "http://127.0.0.1:9527");
        assert_eq!(parsed["env_tok_present"], true);
        assert_eq!(
            PathBuf::from(parsed["cwd"].as_str().unwrap())
                .canonicalize()
                .unwrap(),
            root.join("cwd").canonicalize().unwrap()
        );

        let prompt_msg = events
            .iter()
            .find_map(|e| match e {
                AgentEvent::ToolCall { arguments, .. } => arguments
                    .get("message")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                _ => None,
            })
            .unwrap();
        assert!(prompt_msg.contains("import this bill"));
        assert!(prompt_msg.contains(att_path.to_string_lossy().as_ref()));
        assert!(!prompt_msg.contains(secret));

        handle.shutdown(Duration::from_millis(500)).await.unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn handles_tools_model_switch_cancel_order_confirm_dialog_and_redaction() {
        let root = temp_root("ops");
        let secret = "tok_pi_redact_888";
        let script = write_fake_script(
            &root,
            "fake-pi",
            r#"
import json, sys
order = []
def emit(obj):
    sys.stdout.buffer.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
    sys.stdout.buffer.flush()
for raw in sys.stdin.buffer:
    msg = json.loads(raw.decode("utf-8"))
    cmd = msg.get("type")
    if cmd == "get_state":
        emit({"id": msg["id"], "type": "response", "command": "get_state", "success": True, "data": {"sessionId": "pi-ops-1", "model": {"provider": "anthropic", "id": "claude-sonnet"}}})
    elif cmd == "set_model":
        order.append(("set_model", msg.get("provider"), msg.get("modelId")))
        emit({"id": msg["id"], "type": "response", "command": "set_model", "success": True, "data": {"provider": msg["provider"], "id": msg["modelId"]}})
    elif cmd == "prompt":
        emit({"id": msg["id"], "type": "response", "command": "prompt", "success": True, "data": {"disposition": "started"}})
        emit({"type": "tool_execution_start", "toolCallId": "tc1", "toolName": "bash", "args": {"cmd": "curl -H 'Authorization: Bearer hdr_leak_1' x", "token": "tok_pi_redact_888"}})
        emit({"type": "tool_execution_end", "toolCallId": "tc1", "toolName": "bash", "result": {"content": [{"type": "text", "text": "out tok_pi_redact_888"}]}, "isError": True})
        emit({"type": "extension_ui_request", "id": "ui-1", "method": "confirm", "message": "allow write?"})
    elif cmd == "extension_ui_response":
        emit({"type": "message_update", "assistantMessageEvent": {"type": "text_delta", "contentIndex": 0, "delta": "ui_confirmed=" + str(msg.get("confirmed"))}})
    elif cmd == "clear_queue":
        order.append("clear_queue")
        emit({"id": msg["id"], "type": "response", "command": "clear_queue", "success": True, "data": {"steering": [], "followUp": []}})
    elif cmd == "abort":
        order.append("abort")
        emit({"id": msg["id"], "type": "response", "command": "abort", "success": True})
        emit({"type": "message_update", "assistantMessageEvent": {"type": "text_delta", "contentIndex": 0, "delta": "order=" + json.dumps(order)}})
        emit({"type": "agent_settled", "aborted": True})
"#,
        );
        let sink = Arc::new(CollectSink(Mutex::new(Vec::new())));
        let adapter = PiAdapter::new();
        let handle = adapter
            .start_session(
                LaunchSessionRequest {
                    session_id: "s3".into(),
                    provider: AgentProvider::Pi,
                    native_session_id: None,
                    cwd: root.join("cwd"),
                    executable_path: script,
                    env: vec![("LEDGER_API_TOKEN".into(), secret.into())],
                    system_prompt: String::new(),
                    model: None,
                    thinking_level: None,
                    approval_mode: ApprovalMode::Ask,
                },
                Arc::clone(&sink) as Arc<dyn AgentEventSink>,
            )
            .await
            .unwrap();

        handle.set_model("openai/gpt-5-mini").await.unwrap();
        handle.set_model("gpt-5").await.unwrap();
        handle
            .send_turn(SendTurnRequest {
                session_id: "s3".into(),
                message: "run tool".into(),
                attachments: Vec::new(),
            })
            .await
            .unwrap();

        handle.cancel_turn().await.unwrap();

        wait_for_events(&sink, Duration::from_secs(3), |events| {
            events.iter().any(|e| {
                matches!(
                    e,
                    AgentEvent::Done {
                        reason: DoneReason::Cancelled,
                        ..
                    }
                )
            })
        })
        .await;

        let events = sink.0.lock().unwrap().clone();
        assert!(
            !events
                .iter()
                .any(|e| matches!(e, AgentEvent::PermissionRequest { .. }))
        );
        let serialized = serde_json::to_string(&events).unwrap();
        assert!(!serialized.contains(secret));
        assert!(!serialized.contains("hdr_leak_1"));
        assert!(serialized.contains(crate::redact::REDACTED));
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::ToolResult { call_id, tool_name, is_error: true, output, .. }
            if call_id == "tc1" && tool_name == "bash" && output.contains("out ") && !output.contains(secret)
        )));
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::SessionMeta { meta, .. } if meta.model.as_deref() == Some("openai/gpt-5")
        )));
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::MessageDelta { text, .. } if text == "ui_confirmed=True"
        )));
        let order_delta = events
            .iter()
            .find_map(|e| match e {
                AgentEvent::MessageDelta { text, .. } if text.starts_with("order=") => {
                    Some(text.clone())
                }
                _ => None,
            })
            .unwrap();
        assert!(order_delta.contains("\"clear_queue\", \"abort\""));

        handle.shutdown(Duration::from_millis(500)).await.unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn handles_missing_binary_malformed_jsonl_nonzero_exit_and_force_kill() {
        let root = temp_root("errors");
        let secret = "tok_pi_stderr_777";
        let adapter = PiAdapter::new();

        let missing_err = adapter
            .start_session(
                LaunchSessionRequest {
                    session_id: "s-miss".into(),
                    provider: AgentProvider::Pi,
                    native_session_id: None,
                    cwd: root.join("cwd"),
                    executable_path: root.join("does-not-exist-pi"),
                    env: Vec::new(),
                    system_prompt: String::new(),
                    model: None,
                    thinking_level: None,
                    approval_mode: ApprovalMode::Ask,
                },
                Arc::new(CollectSink(Mutex::new(Vec::new()))),
            )
            .await
            .err()
            .unwrap();
        assert!(missing_err.is_code("agent.binary-missing"));

        let crash_script = write_fake_script(
            &root,
            "fake-pi-crash",
            r#"
import json, sys
def emit_raw(data):
    sys.stdout.buffer.write(data + b"\n")
    sys.stdout.buffer.flush()
for raw in sys.stdin.buffer:
    msg = json.loads(raw.decode("utf-8"))
    if msg.get("type") == "get_state":
        emit_raw(json.dumps({"id": msg["id"], "type": "response", "command": "get_state", "success": True, "data": {"sessionId": "pi-crash"}}).encode("utf-8"))
    elif msg.get("type") == "prompt":
        emit_raw(json.dumps({"id": msg["id"], "type": "response", "command": "prompt", "success": True, "data": {"disposition": "started"}}).encode("utf-8"))
        emit_raw(b"not-valid-json")
        emit_raw(b"\xff\xfe")
        sys.stderr.write("fatal tok_pi_stderr_777\n")
        sys.stderr.flush()
        sys.exit(42)
"#,
        );
        let crash_sink = Arc::new(CollectSink(Mutex::new(Vec::new())));
        let crash_handle = adapter
            .start_session(
                LaunchSessionRequest {
                    session_id: "s-crash".into(),
                    provider: AgentProvider::Pi,
                    native_session_id: None,
                    cwd: root.join("cwd"),
                    executable_path: crash_script,
                    env: vec![("LEDGER_API_TOKEN".into(), secret.into())],
                    system_prompt: String::new(),
                    model: None,
                    thinking_level: None,
                    approval_mode: ApprovalMode::Ask,
                },
                Arc::clone(&crash_sink) as Arc<dyn AgentEventSink>,
            )
            .await
            .unwrap();

        crash_handle
            .send_turn(SendTurnRequest {
                session_id: "s-crash".into(),
                message: "boom".into(),
                attachments: Vec::new(),
            })
            .await
            .unwrap();

        wait_for_events(&crash_sink, Duration::from_secs(3), |events| {
            events.iter().any(|e| {
                matches!(
                    e,
                    AgentEvent::Done {
                        reason: DoneReason::Failed,
                        ..
                    }
                )
            })
        })
        .await;

        let crash_events = crash_sink.0.lock().unwrap().clone();
        let crash_ser = serde_json::to_string(&crash_events).unwrap();
        assert!(!crash_ser.contains(secret));
        assert!(crash_events.iter().any(|e| matches!(
            e,
            AgentEvent::Error { code: Some(c), recoverable: true, .. } if c == "agent.protocol-error"
        )));
        assert!(crash_events.iter().any(|e| matches!(
            e,
            AgentEvent::Error { code: Some(c), recoverable: false, message, .. }
            if c == "agent.process-exited" && message.contains("42") && !message.contains(secret)
        )));

        let stubborn_script = write_fake_script(
            &root,
            "fake-pi-stubborn",
            r#"
import json, signal, sys, time
signal.signal(signal.SIGTERM, signal.SIG_IGN)
def emit(obj):
    sys.stdout.buffer.write((json.dumps(obj) + "\n").encode("utf-8"))
    sys.stdout.buffer.flush()
raw = sys.stdin.buffer.readline()
msg = json.loads(raw.decode("utf-8"))
emit({"id": msg["id"], "type": "response", "command": "get_state", "success": True, "data": {"sessionId": "pi-stub"}})
while True:
    time.sleep(0.5)
"#,
        );
        let stubborn_handle = adapter
            .start_session(
                LaunchSessionRequest {
                    session_id: "s-stub".into(),
                    provider: AgentProvider::Pi,
                    native_session_id: None,
                    cwd: root.join("cwd"),
                    executable_path: stubborn_script,
                    env: Vec::new(),
                    system_prompt: String::new(),
                    model: None,
                    thinking_level: None,
                    approval_mode: ApprovalMode::Ask,
                },
                Arc::new(CollectSink(Mutex::new(Vec::new()))),
            )
            .await
            .unwrap();
        assert!(stubborn_handle.is_alive());
        let start = tokio::time::Instant::now();
        stubborn_handle
            .shutdown(Duration::from_millis(120))
            .await
            .unwrap();
        assert!(!stubborn_handle.is_alive());
        assert!(start.elapsed() < Duration::from_secs(2));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn parses_pi_models_and_context_usage() {
        let models = parse_pi_available_models(Some(&json!({
            "models": [
                { "id": "claude-sonnet-4", "name": "Claude Sonnet 4", "provider": "anthropic" },
                { "id": "anthropic/claude-sonnet-4", "name": "Duplicate", "provider": "anthropic" },
                { "id": "tencent/hy4.1-flash", "name": "Tencent Hy4.1 Flash", "provider": "command-code" },
                { "id": "gpt-5", "name": "GPT-5", "provider": "openai" }
            ]
        })));
        assert_eq!(models.len(), 3);
        assert_eq!(models[0].id, "anthropic/claude-sonnet-4");
        assert_eq!(models[0].label.as_deref(), Some("Claude Sonnet 4"));
        assert_eq!(models[1].id, "command-code/tencent/hy4.1-flash");
        assert_eq!(
            split_provider_model(&models[1].id),
            Some(("command-code", "tencent/hy4.1-flash"))
        );
        assert_eq!(models[2].id, "openai/gpt-5");

        let usage = parse_pi_context_usage(Some(&json!({
            "tokens": { "input": 1200, "output": 300, "total": 1500 },
            "cost": 0.042,
            "contextUsage": { "tokens": 1800, "contextWindow": 200000 }
        })))
        .unwrap();
        assert_eq!(usage.used_tokens, Some(1800));
        assert_eq!(usage.context_window, Some(200000));
        assert_eq!(usage.input_tokens, Some(1200));
        assert_eq!(usage.output_tokens, Some(300));
        assert_eq!(usage.cost_usd, Some(0.042));
    }
}
