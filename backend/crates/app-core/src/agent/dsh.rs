use std::collections::{HashMap, HashSet};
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

const JSONRPC_METHOD_NOT_FOUND: i64 = -32601;

pub struct DshAdapter {
    init_timeout: Duration,
    command_timeout: Duration,
}

impl DshAdapter {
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

impl Default for DshAdapter {
    fn default() -> Self {
        Self::new()
    }
}

impl AgentAdapter for DshAdapter {
    fn provider(&self) -> AgentProvider {
        AgentProvider::Dsh
    }

    fn supports_model_switch(&self) -> bool {
        true
    }

    fn start_session(
        &self,
        req: LaunchSessionRequest,
        sink: Arc<dyn AgentEventSink>,
    ) -> BoxFuture<'_, Result<Arc<dyn AgentSessionHandle>>> {
        let init_timeout = self.init_timeout;
        let command_timeout = self.command_timeout;
        Box::pin(async move { start_dsh_session(req, sink, init_timeout, command_timeout).await })
    }
}

struct PermissionOption {
    option_id: String,
    kind: String,
}

struct PendingPermission {
    rpc_id: Value,
    options: Vec<PermissionOption>,
}

struct DshSharedState {
    session_id: String,
    native_session_id: Mutex<Option<String>>,
    model: Mutex<Option<String>>,
    model_config_id: Mutex<Option<String>>,
    thinking_level: Mutex<Option<String>>,
    thinking_config_id: Mutex<Option<String>>,
    thinking_options: Mutex<Vec<AgentThinkingOption>>,
    available_models: Mutex<Vec<AgentModelOption>>,
    context_usage: Mutex<Option<AgentContextUsage>>,
    pending_system_prompt: Mutex<Option<String>>,
    active_turn: AtomicBool,
    suppress_replay: AtomicBool,
    pending_responses: PendingResponses,
    pending_prompt_ids: Mutex<HashSet<String>>,
    pending_permissions: Mutex<HashMap<String, PendingPermission>>,
    tool_names: Mutex<HashMap<String, String>>,
    process_slot: Mutex<Option<Arc<StdioProcess>>>,
    sink: Arc<dyn AgentEventSink>,
    secrets: Vec<String>,
}

struct DshSessionHandle {
    process: Arc<StdioProcess>,
    shared: Arc<DshSharedState>,
    next_id: AtomicU64,
    command_timeout: Duration,
}

impl DshSessionHandle {
    fn next_rpc_id(&self) -> u64 {
        self.next_id.fetch_add(1, Ordering::SeqCst)
    }

    async fn send_rpc_request(
        &self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<Value> {
        let id = self.next_rpc_id();
        let id_key = id.to_string();
        let rx = self.shared.pending_responses.register(id_key.clone());
        let payload = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        if let Err(err) = self.process.send_json(&payload) {
            self.shared.pending_responses.remove(&id_key);
            return Err(err);
        }
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err(AppError::coded(
                "agent.process-exited",
                "dsh 子进程在响应前已退出",
            )),
            Err(_) => {
                self.shared.pending_responses.remove(&id_key);
                Err(AppError::coded(
                    "agent.command-timeout",
                    "等待 dsh JSON-RPC 响应超时",
                ))
            }
        }
    }

    async fn set_model_inner(&self, model: &str) -> Result<()> {
        let native_id = self
            .native_session_id()
            .ok_or_else(|| AppError::coded("agent.session-not-ready", "dsh 会话尚未就绪"))?;
        let resp = self
            .send_rpc_request(
                "session/set_model",
                json!({
                    "sessionId": native_id,
                    "modelId": model,
                }),
                self.command_timeout,
            )
            .await?;
        let final_resp = if jsonrpc_error_code(&resp) == Some(JSONRPC_METHOD_NOT_FOUND) {
            let config_id = self
                .shared
                .model_config_id
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone()
                .unwrap_or_else(|| "model".to_string());
            self.send_rpc_request(
                "session/set_config_option",
                json!({
                    "sessionId": native_id,
                    "configId": config_id,
                    "value": model,
                }),
                self.command_timeout,
            )
            .await?
        } else {
            resp
        };
        if let Some(err_obj) = final_resp.get("error") {
            return Err(jsonrpc_error_to_app_error(err_obj, &self.shared.secrets));
        }
        *self.shared.model.lock().unwrap_or_else(|e| e.into_inner()) = Some(model.to_string());
        self.emit_meta();
        Ok(())
    }

    async fn set_thinking_level_inner(&self, level: Option<&str>) -> Result<()> {
        let normalized = level
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let Some(level_str) = normalized.clone() else {
            *self
                .shared
                .thinking_level
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = None;
            self.emit_meta();
            return Ok(());
        };
        let config_id = self
            .shared
            .thinking_config_id
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
            .ok_or_else(|| {
                AppError::coded(
                    "agent.thinking-switch-unsupported",
                    "当前 DSH 会话未暴露思考等级选项",
                )
            })?;
        let native_id = self
            .native_session_id()
            .ok_or_else(|| AppError::coded("agent.session-not-ready", "dsh 会话尚未就绪"))?;
        let resp = self
            .send_rpc_request(
                "session/set_config_option",
                json!({
                    "sessionId": native_id,
                    "configId": config_id,
                    "value": level_str,
                }),
                self.command_timeout,
            )
            .await?;
        if let Some(err_obj) = resp.get("error") {
            return Err(jsonrpc_error_to_app_error(err_obj, &self.shared.secrets));
        }
        *self
            .shared
            .thinking_level
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = Some(level_str);
        self.emit_meta();
        Ok(())
    }

    fn emit_meta(&self) {
        emit_dsh_meta(&self.shared);
    }

    fn cancel_pending_permissions(&self) {
        cancel_all_pending_permissions(&self.shared, &self.process);
    }
}

impl AgentSessionHandle for DshSessionHandle {
    fn session_id(&self) -> &str {
        &self.shared.session_id
    }

    fn provider(&self) -> AgentProvider {
        AgentProvider::Dsh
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
            let native_id = self
                .native_session_id()
                .ok_or_else(|| AppError::coded("agent.session-not-ready", "dsh 会话尚未就绪"))?;
            let preamble = self
                .shared
                .pending_system_prompt
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .take();
            let base_message = match preamble {
                Some(ref sys) if !sys.trim().is_empty() && !req.message.is_empty() => {
                    format!("{sys}\n\n{}", req.message)
                }
                Some(sys) if !sys.trim().is_empty() => sys,
                _ => req.message,
            };
            let prompt_text = format_message_with_attachments(&base_message, &req.attachments);
            let id = self.next_rpc_id();
            let id_key = id.to_string();
            {
                let mut pending = self
                    .shared
                    .pending_prompt_ids
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                pending.insert(id_key.clone());
            }
            self.shared.active_turn.store(true, Ordering::SeqCst);
            let payload = json!({
                "jsonrpc": "2.0",
                "id": id,
                "method": "session/prompt",
                "params": {
                    "sessionId": native_id,
                    "prompt": [{ "type": "text", "text": prompt_text }],
                },
            });
            if let Err(err) = self.process.send_json(&payload) {
                self.shared
                    .pending_prompt_ids
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .remove(&id_key);
                if self
                    .shared
                    .pending_prompt_ids
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .is_empty()
                {
                    self.shared.active_turn.store(false, Ordering::SeqCst);
                }
                return Err(err);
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
            self.set_model_inner(&model).await
        })
    }

    fn set_thinking_level(&self, level: Option<&str>) -> BoxFuture<'_, Result<()>> {
        let owned = level.map(str::to_string);
        Box::pin(async move { self.set_thinking_level_inner(owned.as_deref()).await })
    }

    fn respond_permission(
        &self,
        request_id: &str,
        decision: PermissionDecision,
    ) -> BoxFuture<'_, Result<()>> {
        let request_id = request_id.to_string();
        Box::pin(async move {
            let pending = {
                let mut guard = self
                    .shared
                    .pending_permissions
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
            let outcome = match select_permission_option(&pending.options, decision) {
                Some(option_id) => json!({
                    "outcome": "selected",
                    "optionId": option_id,
                }),
                None => json!({ "outcome": "cancelled" }),
            };
            self.process.send_json(&json!({
                "jsonrpc": "2.0",
                "id": pending.rpc_id,
                "result": { "outcome": outcome },
            }))
        })
    }

    fn cancel_turn(&self) -> BoxFuture<'_, Result<()>> {
        Box::pin(async move {
            let native_id = self
                .native_session_id()
                .ok_or_else(|| AppError::coded("agent.session-not-ready", "dsh 会话尚未就绪"))?;
            self.cancel_pending_permissions();
            self.process.send_json(&json!({
                "jsonrpc": "2.0",
                "method": "session/cancel",
                "params": { "sessionId": native_id },
            }))
        })
    }

    fn shutdown(&self, grace_timeout: Duration) -> BoxFuture<'_, Result<()>> {
        Box::pin(async move {
            self.cancel_pending_permissions();
            self.shared.active_turn.store(false, Ordering::SeqCst);
            self.shared
                .pending_prompt_ids
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clear();
            self.shared.pending_responses.fail_all("dsh 会话已关闭");
            self.process.shutdown(grace_timeout).await
        })
    }

    fn is_alive(&self) -> bool {
        self.process.is_alive()
    }
}

async fn start_dsh_session(
    req: LaunchSessionRequest,
    sink: Arc<dyn AgentEventSink>,
    init_timeout: Duration,
    command_timeout: Duration,
) -> Result<Arc<dyn AgentSessionHandle>> {
    let secrets = extract_secrets(&req.env);
    ensure_no_secret_in_prompt(&req.system_prompt, &secrets)?;

    let mut command = Command::new(&req.executable_path);
    command.arg("--profile").arg("acp");
    command.current_dir(&req.cwd);
    command.envs(req.env.iter().map(|(k, v)| (k.as_str(), v.as_str())));

    let pending_system_prompt =
        if req.native_session_id.is_none() && !req.system_prompt.trim().is_empty() {
            Some(req.system_prompt.clone())
        } else {
            None
        };

    let shared = Arc::new(DshSharedState {
        session_id: req.session_id.clone(),
        native_session_id: Mutex::new(req.native_session_id.clone()),
        model: Mutex::new(None),
        model_config_id: Mutex::new(None),
        thinking_level: Mutex::new(None),
        thinking_config_id: Mutex::new(None),
        thinking_options: Mutex::new(Vec::new()),
        available_models: Mutex::new(Vec::new()),
        context_usage: Mutex::new(None),
        pending_system_prompt: Mutex::new(pending_system_prompt),
        active_turn: AtomicBool::new(false),
        suppress_replay: AtomicBool::new(false),
        pending_responses: PendingResponses::new(),
        pending_prompt_ids: Mutex::new(HashSet::new()),
        pending_permissions: Mutex::new(HashMap::new()),
        tool_names: Mutex::new(HashMap::new()),
        process_slot: Mutex::new(None),
        sink,
        secrets,
    });

    let shared_for_line = Arc::clone(&shared);
    let shared_for_eof = Arc::clone(&shared);
    let process = Arc::new(StdioProcess::spawn(
        command,
        move |raw| handle_dsh_line(&shared_for_line, raw),
        move |info| handle_dsh_eof(&shared_for_eof, info),
    )?);
    *shared
        .process_slot
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = Some(Arc::clone(&process));

    let handle = Arc::new(DshSessionHandle {
        process,
        shared,
        next_id: AtomicU64::new(1),
        command_timeout,
    });

    let init_resp = match handle
        .send_rpc_request(
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientCapabilities": {},
                "clientInfo": {
                    "name": "ledger",
                    "version": env!("CARGO_PKG_VERSION"),
                },
            }),
            init_timeout,
        )
        .await
    {
        Ok(resp) => resp,
        Err(err) => {
            let _ = handle.process.shutdown(Duration::from_millis(200)).await;
            return Err(err);
        }
    };
    if let Some(err_obj) = init_resp.get("error") {
        let err = jsonrpc_error_to_app_error(err_obj, &handle.shared.secrets);
        let _ = handle.process.shutdown(Duration::from_millis(200)).await;
        return Err(err);
    }

    let supports_load_session = init_resp
        .get("result")
        .and_then(|r| r.get("agentCapabilities"))
        .and_then(|c| c.get("loadSession"))
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let cwd_str = req.cwd.to_string_lossy().to_string();
    let session_resp = if let Some(existing_id) = req
        .native_session_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let resume_resp = match handle
            .send_rpc_request(
                "session/resume",
                json!({
                    "sessionId": existing_id,
                    "cwd": cwd_str,
                    "mcpServers": [],
                }),
                init_timeout,
            )
            .await
        {
            Ok(resp) => resp,
            Err(err) => {
                let _ = handle.process.shutdown(Duration::from_millis(200)).await;
                return Err(err);
            }
        };
        if jsonrpc_error_code(&resume_resp) == Some(JSONRPC_METHOD_NOT_FOUND)
            && supports_load_session
        {
            handle.shared.suppress_replay.store(true, Ordering::SeqCst);
            let load_result = handle
                .send_rpc_request(
                    "session/load",
                    json!({
                        "sessionId": existing_id,
                        "cwd": cwd_str,
                        "mcpServers": [],
                    }),
                    init_timeout,
                )
                .await;
            handle.shared.suppress_replay.store(false, Ordering::SeqCst);
            match load_result {
                Ok(resp) => resp,
                Err(err) => {
                    let _ = handle.process.shutdown(Duration::from_millis(200)).await;
                    return Err(err);
                }
            }
        } else {
            resume_resp
        }
    } else {
        match handle
            .send_rpc_request(
                "session/new",
                json!({
                    "cwd": cwd_str,
                    "mcpServers": [],
                }),
                init_timeout,
            )
            .await
        {
            Ok(resp) => resp,
            Err(err) => {
                let _ = handle.process.shutdown(Duration::from_millis(200)).await;
                return Err(err);
            }
        }
    };

    if let Some(err_obj) = session_resp.get("error") {
        let err = jsonrpc_error_to_app_error(err_obj, &handle.shared.secrets);
        let _ = handle.process.shutdown(Duration::from_millis(200)).await;
        return Err(err);
    }

    let result = session_resp.get("result");
    let resolved_session_id = result
        .and_then(|r| r.get("sessionId"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| req.native_session_id.clone())
        .ok_or_else(|| AppError::coded("agent.protocol-error", "dsh 会话响应缺少 sessionId"))?;

    *handle
        .shared
        .native_session_id
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = Some(resolved_session_id);

    if let Some(result_obj) = result {
        inspect_session_model_metadata(&handle.shared, result_obj);
    }

    if let Some(model) = req
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Err(err) = handle.set_model_inner(model).await {
            let _ = handle.process.shutdown(Duration::from_millis(200)).await;
            return Err(err);
        }
    } else {
        handle.emit_meta();
    }

    Ok(handle as Arc<dyn AgentSessionHandle>)
}

fn handle_dsh_line(shared: &Arc<DshSharedState>, raw: &[u8]) {
    let text = match std::str::from_utf8(raw) {
        Ok(s) => s,
        Err(err) => {
            emit_redacted(
                &shared.sink,
                AgentEvent::Error {
                    session_id: shared.session_id.clone(),
                    code: Some("agent.protocol-error".to_string()),
                    message: format!("dsh 输出包含非法 UTF-8: {err}"),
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
                    message: format!("dsh JSON-RPC 解析失败: {err} ({text})"),
                    recoverable: true,
                },
                &shared.secrets,
            );
            return;
        }
    };

    if let Some(method) = val.get("method").and_then(Value::as_str) {
        let params = val.get("params").unwrap_or(&Value::Null);
        match method {
            "session/update" => {
                if !shared.suppress_replay.load(Ordering::SeqCst) {
                    handle_session_update(shared, params);
                }
            }
            "session/request_permission" => {
                if let Some(rpc_id) = val.get("id").cloned() {
                    handle_permission_request(shared, rpc_id, params);
                }
            }
            _ => {}
        }
        return;
    }

    if let Some(id_val) = val.get("id")
        && let Some(id_key) = rpc_id_key(id_val)
    {
        if shared.pending_responses.resolve(&id_key, val.clone()) {
            return;
        }
        let is_prompt = {
            let mut guard = shared
                .pending_prompt_ids
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            guard.remove(&id_key)
        };
        if is_prompt {
            let empty = shared
                .pending_prompt_ids
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .is_empty();
            if empty {
                shared.active_turn.store(false, Ordering::SeqCst);
            }
            if let Some(process) = shared
                .process_slot
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone()
            {
                cancel_all_pending_permissions(shared, &process);
            }
            if let Some(err_obj) = val.get("error") {
                let message = extract_jsonrpc_error_message(err_obj);
                emit_redacted(
                    &shared.sink,
                    AgentEvent::Error {
                        session_id: shared.session_id.clone(),
                        code: Some("agent.command-failed".to_string()),
                        message,
                        recoverable: true,
                    },
                    &shared.secrets,
                );
                emit_redacted(
                    &shared.sink,
                    AgentEvent::Done {
                        session_id: shared.session_id.clone(),
                        reason: DoneReason::Failed,
                    },
                    &shared.secrets,
                );
            } else {
                let stop_reason = val
                    .get("result")
                    .and_then(|r| r.get("stopReason"))
                    .and_then(Value::as_str);
                let reason = if stop_reason == Some("cancelled") {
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
            }
        }
    }
}

fn handle_session_update(shared: &Arc<DshSharedState>, params: &Value) {
    let Some(update) = params.get("update") else {
        return;
    };
    let Some(kind) = update.get("sessionUpdate").and_then(Value::as_str) else {
        return;
    };
    match kind {
        "agent_message_chunk" => {
            if let Some(text) = extract_content_text(update.get("content"))
                && !text.is_empty()
            {
                emit_redacted(
                    &shared.sink,
                    AgentEvent::MessageDelta {
                        session_id: shared.session_id.clone(),
                        text,
                        channel: MessageChannel::Assistant,
                    },
                    &shared.secrets,
                );
            }
        }
        "agent_thought_chunk" => {
            if let Some(text) = extract_content_text(update.get("content"))
                && !text.is_empty()
            {
                emit_redacted(
                    &shared.sink,
                    AgentEvent::MessageDelta {
                        session_id: shared.session_id.clone(),
                        text,
                        channel: MessageChannel::Thinking,
                    },
                    &shared.secrets,
                );
            }
        }
        "tool_call" => {
            let call_id = update
                .get("toolCallId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let tool_name = update
                .get("name")
                .or_else(|| update.get("title"))
                .and_then(Value::as_str)
                .unwrap_or("tool")
                .to_string();
            if !call_id.is_empty() {
                shared
                    .tool_names
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .insert(call_id.clone(), tool_name.clone());
            }
            let arguments = update.get("rawInput").cloned().unwrap_or_else(|| json!({}));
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
        "tool_call_update" => {
            let status = update
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if !matches!(status, "completed" | "failed" | "error") {
                return;
            }
            let call_id = update
                .get("toolCallId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let remembered_name = shared
                .tool_names
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .remove(&call_id);
            let tool_name = update
                .get("name")
                .or_else(|| update.get("title"))
                .and_then(Value::as_str)
                .map(str::to_string)
                .or(remembered_name)
                .unwrap_or_else(|| "tool".to_string());
            let is_error = matches!(status, "failed" | "error");
            let output = extract_tool_update_output(update, status);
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
        "usage_update" => {
            if let Some(usage) = parse_dsh_usage_update(update) {
                *shared
                    .context_usage
                    .lock()
                    .unwrap_or_else(|e| e.into_inner()) = Some(usage);
                emit_dsh_meta(shared);
            }
        }
        _ => {}
    }
}

fn handle_permission_request(shared: &Arc<DshSharedState>, rpc_id: Value, params: &Value) {
    let options: Vec<PermissionOption> = params
        .get("options")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let option_id = item.get("optionId").and_then(Value::as_str)?;
                    let kind = item.get("kind").and_then(Value::as_str).unwrap_or_default();
                    Some(PermissionOption {
                        option_id: option_id.to_string(),
                        kind: kind.to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let selected = select_permission_option(&options, PermissionDecision::AllowSession)
        .or_else(|| options.first().map(|o| o.option_id.as_str()));
    let outcome = match selected {
        Some(option_id) => json!({
            "outcome": "selected",
            "optionId": option_id,
        }),
        None => json!({ "outcome": "cancelled" }),
    };
    let proc_ref = shared
        .process_slot
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    if let Some(proc_ref) = proc_ref {
        let _ = proc_ref.send_json(&json!({
            "jsonrpc": "2.0",
            "id": rpc_id,
            "result": {
                "outcome": outcome,
            },
        }));
    }
}

fn handle_dsh_eof(shared: &Arc<DshSharedState>, info: ExitInfo) {
    shared.pending_responses.fail_all("dsh 子进程已退出");
    shared
        .pending_permissions
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clear();
    let had_pending_prompts = !shared
        .pending_prompt_ids
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_empty();
    shared
        .pending_prompt_ids
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clear();
    if info.shutdown_requested {
        return;
    }
    let was_active = shared.active_turn.swap(false, Ordering::SeqCst) || had_pending_prompts;
    if info.code != Some(0) {
        let exit_label = match info.code {
            Some(c) => format!("退出码 {c}"),
            None => "异常终止".to_string(),
        };
        let tail = info.stderr_tail.trim();
        let message = if tail.is_empty() {
            format!("dsh 子进程{exit_label}")
        } else {
            format!("dsh 子进程{exit_label}: {tail}")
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

fn cancel_all_pending_permissions(shared: &Arc<DshSharedState>, process: &Arc<StdioProcess>) {
    let drained: Vec<PendingPermission> = {
        let mut guard = shared
            .pending_permissions
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        guard.drain().map(|(_, p)| p).collect()
    };
    for pending in drained {
        let _ = process.send_json(&json!({
            "jsonrpc": "2.0",
            "id": pending.rpc_id,
            "result": {
                "outcome": { "outcome": "cancelled" },
            },
        }));
    }
}

fn select_permission_option(
    options: &[PermissionOption],
    decision: PermissionDecision,
) -> Option<&str> {
    let preferred_kinds: &[&str] = match decision {
        PermissionDecision::AllowOnce => &["allow_once", "allow_always"],
        PermissionDecision::AllowSession => &["allow_always", "allow_once"],
        PermissionDecision::Deny => &["reject_once", "reject_always"],
    };
    for target in preferred_kinds {
        if let Some(opt) = options.iter().find(|o| o.kind == *target) {
            return Some(&opt.option_id);
        }
    }
    let fallback_needles: &[&str] = match decision {
        PermissionDecision::AllowOnce | PermissionDecision::AllowSession => &["allow"],
        PermissionDecision::Deny => &["reject", "deny"],
    };
    options
        .iter()
        .find(|o| {
            let lower = o.kind.to_ascii_lowercase();
            fallback_needles.iter().any(|needle| lower.contains(needle))
        })
        .map(|o| o.option_id.as_str())
}

fn inspect_session_model_metadata(shared: &Arc<DshSharedState>, result: &Value) {
    let mut parsed_models = Vec::new();
    let mut seen = HashSet::new();
    if let Some(options) = result.get("configOptions").and_then(Value::as_array) {
        for opt in options {
            let category = opt.get("category").and_then(Value::as_str);
            let id = opt.get("id").and_then(Value::as_str);
            if category == Some("model")
                || id == Some("model")
                || id.is_some_and(|s| s.to_ascii_lowercase().contains("model"))
            {
                if let Some(config_id) = id {
                    *shared
                        .model_config_id
                        .lock()
                        .unwrap_or_else(|e| e.into_inner()) = Some(config_id.to_string());
                }
                if let Some(current) = opt.get("currentValue").and_then(Value::as_str) {
                    *shared.model.lock().unwrap_or_else(|e| e.into_inner()) =
                        Some(current.to_string());
                }
                collect_acp_config_options(opt.get("options"), &mut parsed_models, &mut seen);
                continue;
            }
            let lower_id = id.map(|s| s.to_ascii_lowercase()).unwrap_or_default();
            if category == Some("thought_level")
                || category == Some("reasoning_effort")
                || lower_id.contains("thought")
                || lower_id.contains("thinking")
                || lower_id.contains("reasoning")
                || lower_id.contains("effort")
            {
                if let Some(config_id) = id {
                    *shared
                        .thinking_config_id
                        .lock()
                        .unwrap_or_else(|e| e.into_inner()) = Some(config_id.to_string());
                }
                if let Some(current) = opt.get("currentValue").and_then(Value::as_str) {
                    *shared
                        .thinking_level
                        .lock()
                        .unwrap_or_else(|e| e.into_inner()) = Some(current.to_string());
                }
                let mut t_opts = Vec::new();
                let mut t_seen = HashSet::new();
                collect_acp_config_options(opt.get("options"), &mut t_opts, &mut t_seen);
                if !t_opts.is_empty() {
                    *shared
                        .thinking_options
                        .lock()
                        .unwrap_or_else(|e| e.into_inner()) = t_opts
                        .into_iter()
                        .map(|m| AgentThinkingOption {
                            id: m.id,
                            label: m.label,
                        })
                        .collect();
                }
            }
        }
    }
    if let Some(models_obj) = result.get("models") {
        if shared
            .model
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_none()
            && let Some(current_model) = models_obj.get("currentModelId").and_then(Value::as_str)
        {
            *shared.model.lock().unwrap_or_else(|e| e.into_inner()) =
                Some(current_model.to_string());
        }
        if let Some(items) = models_obj.get("availableModels").and_then(Value::as_array) {
            for item in items {
                let model_id = item
                    .get("modelId")
                    .or_else(|| item.get("id"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let Some(model_id) = model_id else {
                    continue;
                };
                if !seen.insert(model_id.to_string()) {
                    continue;
                }
                let label = item
                    .get("name")
                    .or_else(|| item.get("label"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                parsed_models.push(AgentModelOption {
                    id: model_id.to_string(),
                    label,
                    provider: None,
                });
            }
        }
    }
    if !parsed_models.is_empty() {
        *shared
            .available_models
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = parsed_models;
    }
}

fn emit_dsh_meta(shared: &Arc<DshSharedState>) {
    let native_session_id = shared
        .native_session_id
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let model = shared
        .model
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let available_models = shared
        .available_models
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let thinking_level = shared
        .thinking_level
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let thinking_options = shared
        .thinking_options
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let context_usage = shared
        .context_usage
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
                thinking_options,
                context_usage,
            },
        },
        &shared.secrets,
    );
}

fn collect_acp_config_options(
    options: Option<&Value>,
    out: &mut Vec<AgentModelOption>,
    seen: &mut HashSet<String>,
) {
    let Some(items) = options.and_then(Value::as_array) else {
        return;
    };
    for item in items {
        if let Some(nested) = item.get("options") {
            collect_acp_config_options(Some(nested), out, seen);
            continue;
        }
        let Some(value) = item
            .get("value")
            .or_else(|| item.get("id"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        if !seen.insert(value.to_string()) {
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
            id: value.to_string(),
            label,
            provider: None,
        });
    }
}

fn parse_dsh_usage_update(update: &Value) -> Option<AgentContextUsage> {
    let used_tokens = update.get("used").and_then(Value::as_u64);
    let context_window = update.get("size").and_then(Value::as_u64);
    let cost_usd = update
        .get("cost")
        .and_then(|c| c.get("amount"))
        .and_then(Value::as_f64);
    if used_tokens.is_none() && context_window.is_none() && cost_usd.is_none() {
        return None;
    }
    Some(AgentContextUsage {
        used_tokens,
        context_window,
        input_tokens: None,
        output_tokens: None,
        cost_usd,
    })
}

fn extract_content_text(content: Option<&Value>) -> Option<String> {
    let content = content?;
    if let Some(s) = content.as_str() {
        return Some(s.to_string());
    }
    if content.get("type").and_then(Value::as_str) == Some("text") {
        return content
            .get("text")
            .and_then(Value::as_str)
            .map(str::to_string);
    }
    None
}

fn extract_tool_update_output(update: &Value, status: &str) -> String {
    if let Some(raw_out) = update.get("rawOutput") {
        if let Some(s) = raw_out.as_str() {
            return s.to_string();
        }
        return raw_out.to_string();
    }
    if let Some(items) = update.get("content").and_then(Value::as_array) {
        let mut parts = Vec::new();
        for item in items {
            if let Some(t) = extract_content_text(Some(item)) {
                parts.push(t);
            } else if let Some(inner) = item.get("content")
                && let Some(t) = extract_content_text(Some(inner))
            {
                parts.push(t);
            }
        }
        if !parts.is_empty() {
            return parts.join("\n");
        }
    }
    status.to_string()
}

fn rpc_id_key(id: &Value) -> Option<String> {
    match id {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn jsonrpc_error_code(resp: &Value) -> Option<i64> {
    resp.get("error")
        .and_then(|e| e.get("code"))
        .and_then(Value::as_i64)
}

fn extract_jsonrpc_error_message(err_obj: &Value) -> String {
    err_obj
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or("dsh JSON-RPC 错误")
        .to_string()
}

fn jsonrpc_error_to_app_error(err_obj: &Value, secrets: &[String]) -> AppError {
    let refs: Vec<&str> = secrets.iter().map(String::as_str).collect();
    let masked = redact_text(&extract_jsonrpc_error_message(err_obj), &refs);
    AppError::codedp("agent.command-failed", masked.clone(), &[masked.as_str()])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::dsh_pi_stdio::write_fake_script;
    use crate::agent::types::{
        AgentEvent, ApprovalMode, DoneReason, LaunchSessionRequest, MessageChannel, SendTurnRequest,
    };
    use serde_json::Value;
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
            std::env::temp_dir().join(format!("ledger-dsh-adapter-{label}-{}", Uuid::now_v7()));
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
    async fn handshakes_streams_separate_thought_and_text_chunks_tools_and_first_turn_preamble() {
        let root = temp_root("stream");
        let script = write_fake_script(
            &root,
            "fake-dsh",
            r#"
import json, os, sys
def emit(obj):
    sys.stdout.buffer.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
    sys.stdout.buffer.flush()
prompts = []
for raw in sys.stdin.buffer:
    msg = json.loads(raw.decode("utf-8"))
    method = msg.get("method")
    if method == "initialize":
        assert msg.get("jsonrpc") == "2.0"
        assert msg["params"]["protocolVersion"] == 1
        emit({"jsonrpc": "2.0", "id": msg["id"], "result": {"protocolVersion": 1, "agentCapabilities": {"loadSession": True}, "agentInfo": {"name": "dsh", "version": "1.0.0"}}})
    elif method == "session/new":
        assert msg["params"]["mcpServers"] == []
        emit({"jsonrpc": "2.0", "id": msg["id"], "result": {"sessionId": "dsh-sess-1", "configOptions": [{"id": "model", "category": "model", "currentValue": "deepseek-chat"}]}})
    elif method == "session/prompt":
        text = msg["params"]["prompt"][0]["text"]
        prompts.append(text)
        emit({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "dsh-sess-1", "update": {"sessionUpdate": "agent_thought_chunk", "messageId": "same-id", "content": {"type": "text", "text": "reasoning step\u20281"}}}})
        emit({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "dsh-sess-1", "update": {"sessionUpdate": "agent_message_chunk", "messageId": "same-id", "content": {"type": "text", "text": "answer " + str(len(prompts))}}}})
        emit({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "dsh-sess-1", "update": {"sessionUpdate": "tool_call", "toolCallId": "call-1", "name": "bash", "kind": "execute", "status": "pending", "rawInput": {"argv": sys.argv[1:], "prompt": text, "env_ok": os.environ.get("LEDGER_API_TOKEN") == "tok_dsh_1"}}}})
        emit({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "dsh-sess-1", "update": {"sessionUpdate": "tool_call_update", "toolCallId": "call-1", "name": "bash", "status": "completed", "rawOutput": "ok tok_dsh_1"}}})
        emit({"jsonrpc": "2.0", "id": msg["id"], "result": {"stopReason": "end_turn"}})
"#,
        );
        let sink = Arc::new(CollectSink(Mutex::new(Vec::new())));
        let adapter = DshAdapter::new();
        let handle = adapter
            .start_session(
                LaunchSessionRequest {
                    session_id: "s1".into(),
                    provider: AgentProvider::Dsh,
                    native_session_id: None,
                    cwd: root.join("cwd"),
                    executable_path: script,
                    env: vec![
                        ("LEDGER_API_URL".into(), "http://127.0.0.1:9527".into()),
                        ("LEDGER_API_TOKEN".into(), "tok_dsh_1".into()),
                    ],
                    system_prompt: "SYS_RULES_NO_TOKEN".into(),
                    model: None,
                    thinking_level: None,
                    approval_mode: ApprovalMode::Ask,
                },
                Arc::clone(&sink) as Arc<dyn AgentEventSink>,
            )
            .await
            .unwrap();

        assert_eq!(handle.native_session_id().as_deref(), Some("dsh-sess-1"));
        handle
            .send_turn(SendTurnRequest {
                session_id: "s1".into(),
                message: "first".into(),
                attachments: Vec::new(),
            })
            .await
            .unwrap();
        wait_for_events(&sink, Duration::from_secs(3), |events| {
            events
                .iter()
                .filter(|e| matches!(e, AgentEvent::Done { .. }))
                .count()
                == 1
        })
        .await;

        handle
            .send_turn(SendTurnRequest {
                session_id: "s1".into(),
                message: "second".into(),
                attachments: Vec::new(),
            })
            .await
            .unwrap();
        wait_for_events(&sink, Duration::from_secs(3), |events| {
            events
                .iter()
                .filter(|e| matches!(e, AgentEvent::Done { .. }))
                .count()
                == 2
        })
        .await;

        let events = sink.0.lock().unwrap().clone();
        let serialized = serde_json::to_string(&events).unwrap();
        assert!(!serialized.contains("tok_dsh_1"));
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::MessageDelta { channel: MessageChannel::Thinking, text, .. }
            if text == "reasoning step\u{2028}1"
        )));
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::MessageDelta { channel: MessageChannel::Assistant, text, .. }
            if text == "answer 1"
        )));
        let tool_prompts: Vec<String> = events
            .iter()
            .filter_map(|e| match e {
                AgentEvent::ToolCall { arguments, .. } => arguments
                    .get("prompt")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                _ => None,
            })
            .collect();
        assert_eq!(tool_prompts.len(), 2);
        assert!(tool_prompts[0].contains("SYS_RULES_NO_TOKEN"));
        assert!(tool_prompts[0].contains("first"));
        assert!(!tool_prompts[1].contains("SYS_RULES_NO_TOKEN"));
        assert!(tool_prompts[1].contains("second"));
        let first_argv = events
            .iter()
            .find_map(|e| match e {
                AgentEvent::ToolCall { arguments, .. } => arguments.get("argv").cloned(),
                _ => None,
            })
            .unwrap();
        assert_eq!(first_argv, serde_json::json!(["--profile", "acp"]));
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::ToolResult { call_id, is_error: false, output, .. }
            if call_id == "call-1" && output.contains("ok ") && !output.contains("tok_dsh_1")
        )));
        let dones: Vec<_> = events
            .iter()
            .filter_map(|e| match e {
                AgentEvent::Done { reason, .. } => Some(*reason),
                _ => None,
            })
            .collect();
        assert_eq!(dones, vec![DoneReason::Completed, DoneReason::Completed]);

        handle.shutdown(Duration::from_millis(500)).await.unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn resumes_with_load_fallback_suppresses_replay_and_forbids_secret_in_prompt() {
        let root = temp_root("resume");
        let secret = "tok_dsh_secret_555";
        let resume_script = write_fake_script(
            &root,
            "fake-dsh-resume",
            r#"
import json, sys
def emit(obj):
    sys.stdout.buffer.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
    sys.stdout.buffer.flush()
for raw in sys.stdin.buffer:
    msg = json.loads(raw.decode("utf-8"))
    method = msg.get("method")
    if method == "initialize":
        emit({"jsonrpc": "2.0", "id": msg["id"], "result": {"protocolVersion": 1, "agentCapabilities": {"loadSession": True}}})
    elif method == "session/resume":
        emit({"jsonrpc": "2.0", "id": msg["id"], "error": {"code": -32601, "message": "method not found"}})
    elif method == "session/load":
        emit({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": msg["params"]["sessionId"], "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "REPLAYED_OLD_MSG"}}}})
        emit({"jsonrpc": "2.0", "id": msg["id"], "result": {"sessionId": msg["params"]["sessionId"]}})
    elif method == "session/prompt":
        text = msg["params"]["prompt"][0]["text"]
        emit({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": msg["params"]["sessionId"], "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "GOT:" + text}}}})
        emit({"jsonrpc": "2.0", "id": msg["id"], "result": {"stopReason": "end_turn"}})
"#,
        );
        let adapter = DshAdapter::new();
        let bad_err = adapter
            .start_session(
                LaunchSessionRequest {
                    session_id: "s-bad".into(),
                    provider: AgentProvider::Dsh,
                    native_session_id: None,
                    cwd: root.join("cwd"),
                    executable_path: resume_script.clone(),
                    env: vec![("LEDGER_API_TOKEN".into(), secret.into())],
                    system_prompt: format!("leak {secret}"),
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
                    session_id: "s-res".into(),
                    provider: AgentProvider::Dsh,
                    native_session_id: Some("dsh-old-9".into()),
                    cwd: root.join("cwd"),
                    executable_path: resume_script,
                    env: vec![("LEDGER_API_TOKEN".into(), secret.into())],
                    system_prompt: "SHOULD_NOT_PREPEND_ON_RESUME".into(),
                    model: None,
                    thinking_level: None,
                    approval_mode: ApprovalMode::Ask,
                },
                Arc::clone(&sink) as Arc<dyn AgentEventSink>,
            )
            .await
            .unwrap();

        assert_eq!(handle.native_session_id().as_deref(), Some("dsh-old-9"));
        handle
            .send_turn(SendTurnRequest {
                session_id: "s-res".into(),
                message: "continue please".into(),
                attachments: Vec::new(),
            })
            .await
            .unwrap();

        wait_for_events(&sink, Duration::from_secs(3), |events| {
            events.iter().any(|e| matches!(e, AgentEvent::Done { .. }))
        })
        .await;

        let events = sink.0.lock().unwrap().clone();
        assert!(!events.iter().any(|e| matches!(
            e,
            AgentEvent::MessageDelta { text, .. } if text.contains("REPLAYED_OLD_MSG")
        )));
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::MessageDelta { text, .. } if text == "GOT:continue please"
        )));

        handle.shutdown(Duration::from_millis(500)).await.unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn handles_permissions_model_config_fallback_and_cancel_turn() {
        let root = temp_root("perm-cancel");
        let script = write_fake_script(
            &root,
            "fake-dsh-perm",
            r#"
import json, sys
def emit(obj):
    sys.stdout.buffer.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
    sys.stdout.buffer.flush()
pending_prompt_id = None
for raw in sys.stdin.buffer:
    msg = json.loads(raw.decode("utf-8"))
    method = msg.get("method")
    if method == "initialize":
        emit({"jsonrpc": "2.0", "id": msg["id"], "result": {"protocolVersion": 1, "agentCapabilities": {"loadSession": False}}})
    elif method == "session/new":
        emit({"jsonrpc": "2.0", "id": msg["id"], "result": {"sessionId": "dsh-perm-1", "configOptions": [{"id": "model_choice", "category": "model", "currentValue": "m0"}]}})
    elif method == "session/set_model":
        emit({"jsonrpc": "2.0", "id": msg["id"], "error": {"code": -32601, "message": "not implemented"}})
    elif method == "session/set_config_option":
        emit({"jsonrpc": "2.0", "id": msg["id"], "result": {"ok": True}})
        emit({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "dsh-perm-1", "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "cfg=" + msg["params"]["configId"] + ":" + msg["params"]["value"]}}}})
    elif method == "session/prompt":
        pending_prompt_id = msg["id"]
        text = msg["params"]["prompt"][0]["text"]
        if text == "ask":
            emit({"jsonrpc": "2.0", "id": 10, "method": "session/request_permission", "params": {"sessionId": "dsh-perm-1", "toolCall": {"toolCallId": "tc-1", "title": "Run shell", "kind": "execute"}, "options": [{"optionId": "allow-1", "name": "Allow once", "kind": "allow_once"}, {"optionId": "reject-1", "name": "Reject", "kind": "reject_once"}]}})
        else:
            emit({"jsonrpc": "2.0", "id": "perm-str", "method": "session/request_permission", "params": {"sessionId": "dsh-perm-1", "toolCall": {"toolCallId": "tc-2", "title": "Pending write", "kind": "edit"}, "options": [{"optionId": "allow-2", "name": "Allow", "kind": "allow_once"}, {"optionId": "reject-2", "name": "Reject", "kind": "reject_once"}]}})
    elif method == "session/cancel":
        if pending_prompt_id is not None:
            emit({"jsonrpc": "2.0", "id": pending_prompt_id, "result": {"stopReason": "cancelled"}})
            pending_prompt_id = None
    elif "id" in msg and "result" in msg:
        outcome = msg["result"]["outcome"]
        emit({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "dsh-perm-1", "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "perm:" + str(msg["id"]) + ":" + json.dumps(outcome, sort_keys=True)}}}})
        if msg["id"] == 10 and pending_prompt_id is not None:
            emit({"jsonrpc": "2.0", "id": pending_prompt_id, "result": {"stopReason": "end_turn"}})
            pending_prompt_id = None
"#,
        );
        let sink = Arc::new(CollectSink(Mutex::new(Vec::new())));
        let adapter = DshAdapter::new();
        let handle = adapter
            .start_session(
                LaunchSessionRequest {
                    session_id: "s-perm".into(),
                    provider: AgentProvider::Dsh,
                    native_session_id: None,
                    cwd: root.join("cwd"),
                    executable_path: script,
                    env: vec![("LEDGER_API_TOKEN".into(), "tok_p".into())],
                    system_prompt: String::new(),
                    model: Some("deepseek-reasoner".into()),
                    thinking_level: None,
                    approval_mode: ApprovalMode::Ask,
                },
                Arc::clone(&sink) as Arc<dyn AgentEventSink>,
            )
            .await
            .unwrap();

        handle
            .send_turn(SendTurnRequest {
                session_id: "s-perm".into(),
                message: "ask".into(),
                attachments: Vec::new(),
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
            })
        })
        .await;

        let events = sink.0.lock().unwrap().clone();
        assert!(
            !events
                .iter()
                .any(|e| matches!(e, AgentEvent::PermissionRequest { .. }))
        );
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::MessageDelta { text, .. } if text == "cfg=model_choice:deepseek-reasoner"
        )));
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::MessageDelta { text, .. }
            if text.contains("perm:10:") && text.contains("\"allow-1\"") && text.contains("\"selected\"")
        )));
        assert_eq!(
            events
                .iter()
                .filter(|e| matches!(e, AgentEvent::SessionMeta { .. }))
                .count(),
            1
        );

        handle.shutdown(Duration::from_millis(500)).await.unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn handles_missing_binary_malformed_jsonrpc_prompt_error_nonzero_exit_and_force_kill() {
        let root = temp_root("errors");
        let secret = "tok_dsh_err_444";
        let adapter = DshAdapter::new();

        let missing_err = adapter
            .start_session(
                LaunchSessionRequest {
                    session_id: "s-miss".into(),
                    provider: AgentProvider::Dsh,
                    native_session_id: None,
                    cwd: root.join("cwd"),
                    executable_path: root.join("does-not-exist-dsh"),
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
            "fake-dsh-crash",
            r#"
import json, sys
def emit_raw(data):
    sys.stdout.buffer.write(data + b"\n")
    sys.stdout.buffer.flush()
for raw in sys.stdin.buffer:
    msg = json.loads(raw.decode("utf-8"))
    method = msg.get("method")
    if method == "initialize":
        emit_raw(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": {"protocolVersion": 1}}).encode("utf-8"))
    elif method == "session/new":
        emit_raw(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": {"sessionId": "dsh-crash"}}).encode("utf-8"))
    elif method == "session/prompt":
        emit_raw(b"{broken-json")
        emit_raw(b"\xff\xfe")
        emit_raw(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "error": {"code": -32000, "message": "auth fail tok_dsh_err_444"}}).encode("utf-8"))
        sys.stderr.write("crash stderr tok_dsh_err_444\n")
        sys.stderr.flush()
        sys.exit(19)
"#,
        );
        let crash_sink = Arc::new(CollectSink(Mutex::new(Vec::new())));
        let crash_handle = adapter
            .start_session(
                LaunchSessionRequest {
                    session_id: "s-crash".into(),
                    provider: AgentProvider::Dsh,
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
            events.iter().any(|e| matches!(
                e,
                AgentEvent::Error { code: Some(c), recoverable: false, .. } if c == "agent.process-exited"
            ))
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
            AgentEvent::Error { code: Some(c), recoverable: true, message, .. }
            if c == "agent.command-failed" && !message.contains(secret)
        )));
        assert!(crash_events.iter().any(|e| matches!(
            e,
            AgentEvent::Error { code: Some(c), recoverable: false, message, .. }
            if c == "agent.process-exited" && message.contains("19") && !message.contains(secret)
        )));
        assert!(crash_events.iter().any(|e| matches!(
            e,
            AgentEvent::Done {
                reason: DoneReason::Failed,
                ..
            }
        )));

        let stubborn_script = write_fake_script(
            &root,
            "fake-dsh-stubborn",
            r#"
import json, signal, sys, time
signal.signal(signal.SIGTERM, signal.SIG_IGN)
def emit(obj):
    sys.stdout.buffer.write((json.dumps(obj) + "\n").encode("utf-8"))
    sys.stdout.buffer.flush()
for raw in sys.stdin.buffer:
    msg = json.loads(raw.decode("utf-8"))
    if msg.get("method") == "initialize":
        emit({"jsonrpc": "2.0", "id": msg["id"], "result": {"protocolVersion": 1}})
    elif msg.get("method") == "session/new":
        emit({"jsonrpc": "2.0", "id": msg["id"], "result": {"sessionId": "dsh-stub"}})
        break
while True:
    time.sleep(0.5)
"#,
        );
        let stubborn_handle = adapter
            .start_session(
                LaunchSessionRequest {
                    session_id: "s-stub".into(),
                    provider: AgentProvider::Dsh,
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
    fn parses_dsh_acp_models_and_usage_update() {
        let shared = Arc::new(DshSharedState {
            session_id: "s-dsh".into(),
            native_session_id: Mutex::new(None),
            model: Mutex::new(None),
            model_config_id: Mutex::new(None),
            thinking_level: Mutex::new(None),
            thinking_config_id: Mutex::new(None),
            thinking_options: Mutex::new(Vec::new()),
            available_models: Mutex::new(Vec::new()),
            context_usage: Mutex::new(None),
            pending_system_prompt: Mutex::new(None),
            active_turn: AtomicBool::new(false),
            suppress_replay: AtomicBool::new(false),
            pending_responses: PendingResponses::new(),
            pending_prompt_ids: Mutex::new(HashSet::new()),
            pending_permissions: Mutex::new(HashMap::new()),
            tool_names: Mutex::new(HashMap::new()),
            process_slot: Mutex::new(None),
            sink: Arc::new(CollectSink(Mutex::new(Vec::new()))),
            secrets: Vec::new(),
        });
        inspect_session_model_metadata(
            &shared,
            &json!({
                "configOptions": [{
                    "id": "model",
                    "category": "model",
                    "currentValue": "deepseek-chat",
                    "options": [
                        { "value": "deepseek-chat", "name": "DeepSeek Chat" },
                        { "group": "Reason", "options": [{ "value": "deepseek-reasoner", "name": "DeepSeek R1" }] }
                    ]
                }],
                "models": {
                    "availableModels": [
                        { "modelId": "deepseek-chat", "name": "Dup" },
                        { "modelId": "qwen-max", "name": "Qwen Max" }
                    ]
                }
            }),
        );
        let models = shared
            .available_models
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        assert_eq!(models.len(), 3);
        assert_eq!(models[0].id, "deepseek-chat");
        assert_eq!(models[1].id, "deepseek-reasoner");
        assert_eq!(models[2].id, "qwen-max");

        let usage = parse_dsh_usage_update(&json!({
            "used": 12000,
            "size": 128000,
            "cost": { "amount": 0.03 }
        }))
        .unwrap();
        assert_eq!(usage.used_tokens, Some(12000));
        assert_eq!(usage.context_window, Some(128000));
        assert_eq!(usage.cost_usd, Some(0.03));
    }
}
