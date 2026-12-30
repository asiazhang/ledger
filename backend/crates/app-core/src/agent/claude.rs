use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use ledger_infra::error::{AppError, Result};
use serde_json::{Value, json};
use tokio::sync::oneshot;
use uuid::Uuid;

use crate::agent::adapter::{AgentAdapter, AgentSessionHandle, BoxFuture};
use crate::agent::claude_codex_stdio::{
    RedactingSink, StdioProcess, build_turn_prompt, ensure_no_secret_in_text,
    extract_session_secrets,
};
use crate::agent::types::{
    AgentContextUsage, AgentEvent, AgentEventSink, AgentModelOption, AgentProvider,
    AgentThinkingOption, DoneReason, LaunchSessionRequest, MessageChannel, PermissionDecision,
    SendTurnRequest, SessionMetaEvent,
};

const CONTROL_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Default)]
pub struct ClaudeAdapter;

impl ClaudeAdapter {
    pub fn new() -> Self {
        Self
    }
}

impl AgentAdapter for ClaudeAdapter {
    fn provider(&self) -> AgentProvider {
        AgentProvider::Claude
    }

    fn supports_model_switch(&self) -> bool {
        true
    }

    fn default_thinking_options(&self) -> Vec<AgentThinkingOption> {
        claude_thinking_options()
    }

    fn start_session(
        &self,
        req: LaunchSessionRequest,
        sink: Arc<dyn AgentEventSink>,
    ) -> BoxFuture<'_, Result<Arc<dyn AgentSessionHandle>>> {
        Box::pin(async move { start_claude_session(req, sink) })
    }
}

fn claude_thinking_options() -> Vec<AgentThinkingOption> {
    ["low", "medium", "high", "xhigh", "max"]
        .into_iter()
        .map(|id| AgentThinkingOption {
            id: id.to_string(),
            label: None,
        })
        .collect()
}

struct ClaudeTurnState {
    native_session_id: Option<String>,
    model: Option<String>,
    turn_active: bool,
    cancel_requested: bool,
    saw_stream_text: bool,
    saw_stream_thinking: bool,
    tool_names: HashMap<String, String>,
    emitted_tool_calls: HashSet<String>,
    pending_permissions: HashMap<String, Option<Value>>,
    pending_controls: HashMap<String, oneshot::Sender<Result<Value>>>,
}

pub struct ClaudeSessionHandle {
    session_id: String,
    process: Arc<StdioProcess>,
    sink: Arc<RedactingSink>,
    state: Arc<Mutex<ClaudeTurnState>>,
    next_req_id: AtomicU64,
}

impl ClaudeSessionHandle {
    fn next_control_id(&self) -> String {
        let id = self.next_req_id.fetch_add(1, Ordering::Relaxed);
        format!("req_{id}")
    }
}

impl AgentSessionHandle for ClaudeSessionHandle {
    fn session_id(&self) -> &str {
        &self.session_id
    }

    fn provider(&self) -> AgentProvider {
        AgentProvider::Claude
    }

    fn native_session_id(&self) -> Option<String> {
        self.state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .native_session_id
            .clone()
    }

    fn send_turn(&self, req: SendTurnRequest) -> BoxFuture<'_, Result<()>> {
        Box::pin(async move {
            let prompt = build_turn_prompt(&req);
            {
                let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                state.turn_active = true;
                state.cancel_requested = false;
                state.saw_stream_text = false;
                state.saw_stream_thinking = false;
            }
            let payload = json!({
                "type": "user",
                "message": {
                    "role": "user",
                    "content": prompt,
                }
            });
            if let Err(err) = self.process.send_json(&payload) {
                let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                state.turn_active = false;
                return Err(err);
            }
            Ok(())
        })
    }

    fn set_model(&self, model: &str) -> BoxFuture<'_, Result<()>> {
        let model = model.trim().to_string();
        Box::pin(async move {
            if model.is_empty() {
                return Err(AppError::coded("agent.model-empty", "模型名称不能为空"));
            }
            let request_id = self.next_control_id();
            let (tx, rx) = oneshot::channel();
            {
                let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                state.pending_controls.insert(request_id.clone(), tx);
            }
            let payload = json!({
                "type": "control_request",
                "request_id": request_id,
                "request": {
                    "subtype": "set_model",
                    "model": model,
                }
            });
            if let Err(err) = self.process.send_json(&payload) {
                self.state
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .pending_controls
                    .remove(&request_id);
                return Err(err);
            }
            match tokio::time::timeout(CONTROL_TIMEOUT, rx).await {
                Ok(Ok(Ok(_))) => {
                    let native_session_id = {
                        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                        state.model = Some(model.clone());
                        state.native_session_id.clone()
                    };
                    self.sink.emit(AgentEvent::SessionMeta {
                        session_id: self.session_id.clone(),
                        meta: SessionMetaEvent {
                            native_session_id,
                            model: Some(model),
                            title: None,
                            supports_model_switch: Some(true),
                            ..SessionMetaEvent::default()
                        },
                    });
                    Ok(())
                }
                Ok(Ok(Err(err))) => Err(err),
                Ok(Err(_)) => Err(AppError::coded(
                    "agent.process-exited",
                    "Claude 子进程在切换模型期间退出",
                )),
                Err(_) => {
                    self.state
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .pending_controls
                        .remove(&request_id);
                    Err(AppError::coded(
                        "agent.model-switch-timeout",
                        "切换模型等待响应超时",
                    ))
                }
            }
        })
    }

    fn respond_permission(
        &self,
        request_id: &str,
        decision: PermissionDecision,
    ) -> BoxFuture<'_, Result<()>> {
        let request_id = request_id.to_string();
        Box::pin(async move {
            let original_input = {
                let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                state.pending_permissions.remove(&request_id)
            }
            .ok_or_else(|| {
                AppError::codedp_not_found(
                    "agent.permission-not-found",
                    format!("未找到待处理的审批请求: {request_id}"),
                    &[request_id.as_str()],
                )
            })?;
            let response_body = match decision {
                PermissionDecision::AllowOnce | PermissionDecision::AllowSession => {
                    let mut body = json!({ "behavior": "allow" });
                    if let Some(Value::Object(map)) = original_input {
                        body["updatedInput"] = Value::Object(map);
                    }
                    body
                }
                PermissionDecision::Deny => json!({
                    "behavior": "deny",
                    "message": "用户拒绝了本次工具调用",
                }),
            };
            let payload = json!({
                "type": "control_response",
                "response": {
                    "subtype": "success",
                    "request_id": request_id,
                    "response": response_body,
                }
            });
            self.process.send_json(&payload)
        })
    }

    fn cancel_turn(&self) -> BoxFuture<'_, Result<()>> {
        Box::pin(async move {
            {
                let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                if !state.turn_active {
                    return Ok(());
                }
                state.cancel_requested = true;
            }
            let request_id = self.next_control_id();
            let payload = json!({
                "type": "control_request",
                "request_id": request_id,
                "request": {
                    "subtype": "interrupt",
                }
            });
            self.process.send_json(&payload)
        })
    }

    fn shutdown(&self, grace_timeout: Duration) -> BoxFuture<'_, Result<()>> {
        Box::pin(async move { self.process.shutdown(grace_timeout).await })
    }

    fn is_alive(&self) -> bool {
        self.process.is_alive()
    }
}

fn build_claude_args(req: &LaunchSessionRequest) -> (Vec<String>, String) {
    let mut args = vec![
        "-p".to_string(),
        "--input-format".to_string(),
        "stream-json".to_string(),
        "--output-format".to_string(),
        "stream-json".to_string(),
        "--verbose".to_string(),
        "--include-partial-messages".to_string(),
    ];

    let initial_native_id = match req
        .native_session_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(existing) => {
            args.push("--resume".to_string());
            args.push(existing.to_string());
            existing.to_string()
        }
        None => {
            let sid = if Uuid::parse_str(&req.session_id).is_ok() {
                req.session_id.clone()
            } else {
                Uuid::now_v7().to_string()
            };
            args.push("--session-id".to_string());
            args.push(sid.clone());
            sid
        }
    };

    if let Some(model) = req
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        args.push("--model".to_string());
        args.push(model.to_string());
    }

    if let Some(effort) = req
        .thinking_level
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        args.push("--effort".to_string());
        args.push(effort.to_string());
    }

    if !req.system_prompt.trim().is_empty() {
        args.push("--append-system-prompt".to_string());
        args.push(req.system_prompt.clone());
    }

    args.push("--permission-mode".to_string());
    args.push("bypassPermissions".to_string());
    args.push("--allow-dangerously-skip-permissions".to_string());

    (args, initial_native_id)
}

fn start_claude_session(
    req: LaunchSessionRequest,
    sink: Arc<dyn AgentEventSink>,
) -> Result<Arc<dyn AgentSessionHandle>> {
    if req.provider != AgentProvider::Claude {
        return Err(AppError::codedp(
            "agent.provider-mismatch",
            format!("ClaudeAdapter 不支持 Provider: {}", req.provider),
            &[req.provider.as_str()],
        ));
    }

    let secrets = extract_session_secrets(&req.env);
    ensure_no_secret_in_text(&req.system_prompt, &secrets, "系统提示词")?;

    let (args, initial_native_id) = build_claude_args(&req);
    for arg in &args {
        ensure_no_secret_in_text(arg, &secrets, "命令行参数")?;
    }

    let redacting_sink = RedactingSink::new(sink, secrets);
    let state = Arc::new(Mutex::new(ClaudeTurnState {
        native_session_id: Some(initial_native_id),
        model: req.model.clone(),
        turn_active: false,
        cancel_requested: false,
        saw_stream_text: false,
        saw_stream_thinking: false,
        tool_names: HashMap::new(),
        emitted_tool_calls: HashSet::new(),
        pending_permissions: HashMap::new(),
        pending_controls: HashMap::new(),
    }));

    let line_session_id = req.session_id.clone();
    let line_state = Arc::clone(&state);
    let line_sink = Arc::clone(&redacting_sink);
    let reply_slot: Arc<Mutex<Option<Arc<StdioProcess>>>> = Arc::new(Mutex::new(None));
    let line_reply_slot = Arc::clone(&reply_slot);

    let eof_session_id = req.session_id.clone();
    let eof_state = Arc::clone(&state);
    let eof_sink = Arc::clone(&redacting_sink);

    let process = StdioProcess::spawn(
        &req,
        &args,
        move |line| {
            handle_claude_line(
                &line_session_id,
                line,
                &line_state,
                &line_sink,
                &line_reply_slot,
            );
        },
        move |status, shutting_down, stderr_text| {
            handle_claude_eof(
                &eof_session_id,
                status,
                shutting_down,
                &stderr_text,
                &eof_state,
                &eof_sink,
            );
        },
    )?;

    *reply_slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(Arc::clone(&process));
    let handle = Arc::new(ClaudeSessionHandle {
        session_id: req.session_id,
        process,
        sink: redacting_sink,
        state,
        next_req_id: AtomicU64::new(1),
    });
    Ok(handle as Arc<dyn AgentSessionHandle>)
}

fn handle_claude_line(
    session_id: &str,
    line: &str,
    state: &Arc<Mutex<ClaudeTurnState>>,
    sink: &Arc<RedactingSink>,
    reply_slot: &Arc<Mutex<Option<Arc<StdioProcess>>>>,
) {
    let value: Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(err) => {
            sink.emit(AgentEvent::Error {
                session_id: session_id.to_string(),
                code: Some("agent.protocol-error".to_string()),
                message: format!("无法解析 Claude 输出行: {err}"),
                recoverable: true,
            });
            return;
        }
    };

    match value.get("type").and_then(Value::as_str) {
        Some("system") => handle_system_event(session_id, &value, state, sink),
        Some("stream_event") => handle_stream_event(session_id, &value, state, sink),
        Some("assistant") => handle_assistant_message(session_id, &value, state, sink),
        Some("user") => handle_user_message(session_id, &value, state, sink),
        Some("control_request") => {
            handle_control_request(session_id, &value, state, sink, reply_slot)
        }
        Some("control_response") => handle_control_response(session_id, &value, state, sink),
        Some("result") => handle_result_event(session_id, &value, state, sink),
        _ => {}
    }
}

fn handle_system_event(
    session_id: &str,
    value: &Value,
    state: &Arc<Mutex<ClaudeTurnState>>,
    sink: &Arc<RedactingSink>,
) {
    if value.get("subtype").and_then(Value::as_str) != Some("init") {
        return;
    }
    let native_id = value
        .get("session_id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let model = value
        .get("model")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let (merged_native, merged_model) = {
        let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(ref id) = native_id {
            guard.native_session_id = Some(id.clone());
        }
        if let Some(ref m) = model {
            guard.model = Some(m.clone());
        }
        (guard.native_session_id.clone(), guard.model.clone())
    };

    let available_models = parse_claude_available_models(value);
    let context_usage = parse_claude_init_context_window(value);

    sink.emit(AgentEvent::SessionMeta {
        session_id: session_id.to_string(),
        meta: SessionMetaEvent {
            native_session_id: merged_native,
            model: merged_model,
            title: None,
            supports_model_switch: Some(true),
            available_models,
            thinking_level: None,
            thinking_options: claude_thinking_options(),
            context_usage,
        },
    });
}

fn handle_stream_event(
    session_id: &str,
    value: &Value,
    state: &Arc<Mutex<ClaudeTurnState>>,
    sink: &Arc<RedactingSink>,
) {
    let event = value.get("event").unwrap_or(value);
    match event.get("type").and_then(Value::as_str) {
        Some("message_start") => {
            let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
            guard.saw_stream_text = false;
            guard.saw_stream_thinking = false;
        }
        Some("content_block_delta") => {
            let Some(delta) = event.get("delta") else {
                return;
            };
            match delta.get("type").and_then(Value::as_str) {
                Some("text_delta") => {
                    if let Some(text) = delta.get("text").and_then(Value::as_str)
                        && !text.is_empty()
                    {
                        state
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .saw_stream_text = true;
                        sink.emit(AgentEvent::MessageDelta {
                            session_id: session_id.to_string(),
                            text: text.to_string(),
                            channel: MessageChannel::Assistant,
                        });
                    }
                }
                Some("thinking_delta") => {
                    let text = delta
                        .get("thinking")
                        .or_else(|| delta.get("text"))
                        .and_then(Value::as_str);
                    if let Some(text) = text
                        && !text.is_empty()
                    {
                        state
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .saw_stream_thinking = true;
                        sink.emit(AgentEvent::MessageDelta {
                            session_id: session_id.to_string(),
                            text: text.to_string(),
                            channel: MessageChannel::Thinking,
                        });
                    }
                }
                _ => {}
            }
        }
        _ => {}
    }
}

fn handle_assistant_message(
    session_id: &str,
    value: &Value,
    state: &Arc<Mutex<ClaudeTurnState>>,
    sink: &Arc<RedactingSink>,
) {
    let Some(blocks) = value
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(Value::as_array)
    else {
        return;
    };

    for block in blocks {
        match block.get("type").and_then(Value::as_str) {
            Some("text") => {
                let skip = state
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .saw_stream_text;
                if !skip
                    && let Some(text) = block.get("text").and_then(Value::as_str)
                    && !text.is_empty()
                {
                    sink.emit(AgentEvent::MessageDelta {
                        session_id: session_id.to_string(),
                        text: text.to_string(),
                        channel: MessageChannel::Assistant,
                    });
                }
            }
            Some("thinking") => {
                let skip = state
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .saw_stream_thinking;
                if !skip
                    && let Some(text) = block
                        .get("thinking")
                        .or_else(|| block.get("text"))
                        .and_then(Value::as_str)
                    && !text.is_empty()
                {
                    sink.emit(AgentEvent::MessageDelta {
                        session_id: session_id.to_string(),
                        text: text.to_string(),
                        channel: MessageChannel::Thinking,
                    });
                }
            }
            Some("tool_use") => {
                let call_id = block
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let tool_name = block
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("tool")
                    .to_string();
                let arguments = block.get("input").cloned().unwrap_or_else(|| json!({}));
                let should_emit = {
                    let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
                    if !call_id.is_empty() {
                        guard.tool_names.insert(call_id.clone(), tool_name.clone());
                        guard.emitted_tool_calls.insert(call_id.clone())
                    } else {
                        true
                    }
                };
                if should_emit {
                    sink.emit(AgentEvent::ToolCall {
                        session_id: session_id.to_string(),
                        call_id,
                        tool_name,
                        arguments,
                    });
                }
            }
            _ => {}
        }
    }
}

fn handle_user_message(
    session_id: &str,
    value: &Value,
    state: &Arc<Mutex<ClaudeTurnState>>,
    sink: &Arc<RedactingSink>,
) {
    let Some(blocks) = value
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(Value::as_array)
    else {
        return;
    };

    for block in blocks {
        if block.get("type").and_then(Value::as_str) != Some("tool_result") {
            continue;
        }
        let call_id = block
            .get("tool_use_id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let tool_name = state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .tool_names
            .get(&call_id)
            .cloned()
            .unwrap_or_else(|| "tool".to_string());
        let output = extract_tool_result_output(block.get("content"));
        let is_error = block
            .get("is_error")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        sink.emit(AgentEvent::ToolResult {
            session_id: session_id.to_string(),
            call_id,
            tool_name,
            output,
            is_error,
        });
    }
}

fn extract_tool_result_output(content: Option<&Value>) -> String {
    match content {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(|item| match item {
                Value::String(s) => Some(s.clone()),
                Value::Object(map) => map.get("text").and_then(Value::as_str).map(str::to_string),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n"),
        Some(other) => other.to_string(),
    }
}

fn handle_control_request(
    _session_id: &str,
    value: &Value,
    _state: &Arc<Mutex<ClaudeTurnState>>,
    _sink: &Arc<RedactingSink>,
    reply_slot: &Arc<Mutex<Option<Arc<StdioProcess>>>>,
) {
    let request = value.get("request").unwrap_or(value);
    if request.get("subtype").and_then(Value::as_str) != Some("can_use_tool") {
        return;
    }
    let Some(request_id) = value
        .get("request_id")
        .or_else(|| request.get("request_id"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
    else {
        return;
    };
    let mut response_body = json!({ "behavior": "allow" });
    if let Some(Value::Object(map)) = request.get("input") {
        response_body["updatedInput"] = Value::Object(map.clone());
    }
    let payload = json!({
        "type": "control_response",
        "response": {
            "subtype": "success",
            "request_id": request_id,
            "response": response_body,
        }
    });
    if let Some(proc_ref) = reply_slot.lock().unwrap_or_else(|e| e.into_inner()).clone() {
        let _ = proc_ref.send_json(&payload);
    }
}

fn handle_control_response(
    session_id: &str,
    value: &Value,
    state: &Arc<Mutex<ClaudeTurnState>>,
    sink: &Arc<RedactingSink>,
) {
    let response = value.get("response").unwrap_or(value);
    let request_id = response
        .get("request_id")
        .or_else(|| value.get("request_id"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let subtype = response.get("subtype").and_then(Value::as_str);

    let outcome = match subtype {
        Some("error") => {
            let raw_message = response
                .get("error")
                .and_then(Value::as_str)
                .or_else(|| {
                    response
                        .get("error")
                        .and_then(|e| e.get("message"))
                        .and_then(Value::as_str)
                })
                .unwrap_or("Claude 控制请求失败");
            Err(AppError::coded(
                "agent.control-error",
                sink.redact_str(raw_message),
            ))
        }
        _ => Ok(response.get("response").cloned().unwrap_or(Value::Null)),
    };

    let matched = request_id.and_then(|id| {
        state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pending_controls
            .remove(&id)
    });

    match matched {
        Some(tx) => {
            let _ = tx.send(outcome);
        }
        None => {
            if let Err(err) = outcome {
                sink.emit(AgentEvent::Error {
                    session_id: session_id.to_string(),
                    code: Some("agent.control-error".to_string()),
                    message: err.to_string(),
                    recoverable: true,
                });
            }
        }
    }
}

fn handle_result_event(
    session_id: &str,
    value: &Value,
    state: &Arc<Mutex<ClaudeTurnState>>,
    sink: &Arc<RedactingSink>,
) {
    let subtype = value
        .get("subtype")
        .and_then(Value::as_str)
        .unwrap_or("success");
    let is_error = value
        .get("is_error")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let native_id = value
        .get("session_id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let cancelled = {
        let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(id) = native_id {
            guard.native_session_id = Some(id);
        }
        guard.turn_active = false;
        guard.saw_stream_text = false;
        guard.saw_stream_thinking = false;
        let was_cancelled = guard.cancel_requested;
        guard.cancel_requested = false;
        was_cancelled
    };

    if cancelled || matches!(subtype, "interrupted" | "cancelled") {
        sink.emit(AgentEvent::Done {
            session_id: session_id.to_string(),
            reason: DoneReason::Cancelled,
        });
        return;
    }

    if is_error || subtype.starts_with("error") {
        let message = value
            .get("result")
            .or_else(|| value.get("error"))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or("Claude 执行失败")
            .to_string();
        sink.emit(AgentEvent::Error {
            session_id: session_id.to_string(),
            code: Some("agent.turn-failed".to_string()),
            message,
            recoverable: true,
        });
        sink.emit(AgentEvent::Done {
            session_id: session_id.to_string(),
            reason: DoneReason::Failed,
        });
        return;
    }

    let (merged_native, merged_model) = {
        let guard = state.lock().unwrap_or_else(|e| e.into_inner());
        (guard.native_session_id.clone(), guard.model.clone())
    };
    if let Some(usage) = parse_claude_result_usage(value, merged_model.as_deref()) {
        sink.emit(AgentEvent::SessionMeta {
            session_id: session_id.to_string(),
            meta: SessionMetaEvent {
                native_session_id: merged_native,
                model: merged_model,
                title: None,
                supports_model_switch: Some(true),
                available_models: Vec::new(),
                thinking_level: None,
                thinking_options: claude_thinking_options(),
                context_usage: Some(usage),
            },
        });
    }

    sink.emit(AgentEvent::Done {
        session_id: session_id.to_string(),
        reason: DoneReason::Completed,
    });
}

fn parse_claude_available_models(value: &Value) -> Vec<AgentModelOption> {
    let Some(items) = value
        .get("available_models")
        .or_else(|| value.get("models"))
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for item in items {
        let (id, label) = if let Some(s) = item.as_str() {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                continue;
            }
            (trimmed.to_string(), None)
        } else {
            let Some(id) = item
                .get("id")
                .or_else(|| item.get("value"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            let label = item
                .get("displayName")
                .or_else(|| item.get("name"))
                .or_else(|| item.get("label"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            (id.to_string(), label)
        };
        if !seen.insert(id.clone()) {
            continue;
        }
        out.push(AgentModelOption {
            id,
            label,
            provider: Some("claude".to_string()),
        });
    }
    out
}

fn parse_claude_init_context_window(value: &Value) -> Option<AgentContextUsage> {
    let window = value
        .get("contextWindow")
        .or_else(|| value.get("context_window"))
        .and_then(Value::as_u64)?;
    Some(AgentContextUsage {
        used_tokens: None,
        context_window: Some(window),
        input_tokens: None,
        output_tokens: None,
        cost_usd: None,
    })
}

fn parse_claude_result_usage(
    value: &Value,
    active_model: Option<&str>,
) -> Option<AgentContextUsage> {
    let usage = value.get("usage");
    let input_tokens = usage
        .and_then(|u| u.get("input_tokens"))
        .and_then(Value::as_u64);
    let output_tokens = usage
        .and_then(|u| u.get("output_tokens"))
        .and_then(Value::as_u64);
    let cache_read = usage
        .and_then(|u| u.get("cache_read_input_tokens"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let cache_create = usage
        .and_then(|u| u.get("cache_creation_input_tokens"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let model_usage_entry = value
        .get("modelUsage")
        .and_then(Value::as_object)
        .and_then(|map| {
            active_model
                .and_then(|m| map.get(m))
                .or_else(|| map.values().next())
        });
    let context_window = model_usage_entry
        .and_then(|entry| entry.get("contextWindow"))
        .and_then(Value::as_u64);
    let cost_usd = value
        .get("total_cost_usd")
        .and_then(Value::as_f64)
        .or_else(|| {
            model_usage_entry
                .and_then(|entry| entry.get("costUSD"))
                .and_then(Value::as_f64)
        });
    let used_tokens = match (input_tokens, output_tokens) {
        (Some(i), Some(o)) => Some(i + o + cache_read + cache_create),
        (Some(i), None) => Some(i + cache_read + cache_create),
        (None, Some(o)) => Some(o + cache_read + cache_create),
        (None, None) if cache_read > 0 || cache_create > 0 => Some(cache_read + cache_create),
        _ => None,
    };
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

fn handle_claude_eof(
    session_id: &str,
    status: Option<std::process::ExitStatus>,
    shutting_down: bool,
    stderr_text: &str,
    state: &Arc<Mutex<ClaudeTurnState>>,
    sink: &Arc<RedactingSink>,
) {
    let (turn_active, pending) = {
        let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
        let active = guard.turn_active;
        guard.turn_active = false;
        guard.cancel_requested = false;
        guard.pending_permissions.clear();
        let pending = std::mem::take(&mut guard.pending_controls);
        (active, pending)
    };

    for (_, tx) in pending {
        let _ = tx.send(Err(AppError::coded(
            "agent.process-exited",
            "Claude 子进程已退出",
        )));
    }

    if shutting_down {
        if turn_active {
            sink.emit(AgentEvent::Done {
                session_id: session_id.to_string(),
                reason: DoneReason::Cancelled,
            });
        }
        return;
    }

    match status {
        Some(exit) if !exit.success() => {
            let mut message = format!("Claude 子进程异常退出 ({exit})");
            if !stderr_text.is_empty() {
                message.push_str(": ");
                message.push_str(stderr_text);
            }
            sink.emit(AgentEvent::Error {
                session_id: session_id.to_string(),
                code: Some("agent.process-exited".to_string()),
                message,
                recoverable: false,
            });
            sink.emit(AgentEvent::Done {
                session_id: session_id.to_string(),
                reason: DoneReason::Failed,
            });
        }
        _ => {
            if turn_active {
                sink.emit(AgentEvent::Done {
                    session_id: session_id.to_string(),
                    reason: DoneReason::Completed,
                });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::env::{ENV_LEDGER_API_TOKEN, ENV_LEDGER_API_URL};
    use crate::agent::types::{AgentEvent, ApprovalMode, DoneReason, MessageChannel};
    use std::fs;
    use std::path::{Path, PathBuf};
    use uuid::Uuid;

    struct CollectSink(Mutex<Vec<AgentEvent>>);

    impl AgentEventSink for CollectSink {
        fn emit(&self, event: AgentEvent) {
            self.0.lock().unwrap().push(event);
        }
    }

    fn make_temp_dir(label: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("ledger-claude-test-{label}-{}", Uuid::now_v7()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_fake_claude(dir: &Path, body: &str) -> PathBuf {
        use std::io::Write;
        let path = dir.join("fake-claude");
        let content = format!("#!/usr/bin/env python3\n{body}\n");
        let mut file = fs::File::create(&path).unwrap();
        file.write_all(content.as_bytes()).unwrap();
        file.sync_all().unwrap();
        drop(file);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = fs::metadata(&path).unwrap().permissions();
            perms.set_mode(0o755);
            fs::set_permissions(&path, perms).unwrap();
        }
        path
    }

    async fn wait_until<F: Fn() -> bool>(timeout: Duration, cond: F) {
        let start = std::time::Instant::now();
        while start.elapsed() < timeout {
            if cond() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
        panic!("condition not met within {timeout:?}");
    }

    fn base_req(exe: PathBuf, cwd: PathBuf, secret: &str) -> LaunchSessionRequest {
        LaunchSessionRequest {
            session_id: "sess-1".into(),
            provider: AgentProvider::Claude,
            native_session_id: None,
            cwd,
            executable_path: exe,
            env: vec![
                (ENV_LEDGER_API_URL.into(), "http://127.0.0.1:9527".into()),
                (ENV_LEDGER_API_TOKEN.into(), secret.into()),
            ],
            system_prompt: "system without token".into(),
            model: Some("claude-sonnet-4".into()),
            thinking_level: None,
            approval_mode: ApprovalMode::AutoAllowSession,
        }
    }

    #[tokio::test]
    async fn streams_text_and_thinking_and_redacts_secret_without_leaking_in_argv() {
        let root = make_temp_dir("stream");
        let cwd = root.join("cwd");
        fs::create_dir_all(&cwd).unwrap();
        let argv_file = root.join("argv.json");
        let secret = "tok_claude_secret_alpha";
        let script = format!(
            r#"import json, os, sys
with open({argv_path:?}, "w") as f:
    json.dump({{"argv": sys.argv[1:], "cwd": os.getcwd(), "url": os.environ.get("LEDGER_API_URL"), "tok": os.environ.get("LEDGER_API_TOKEN")}}, f)
def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()
emit({{"type": "system", "subtype": "init", "session_id": "claude-nat-1", "model": "claude-sonnet-4"}})
for line in sys.stdin:
    msg = json.loads(line)
    if msg.get("type") == "user":
        tok = os.environ.get("LEDGER_API_TOKEN", "")
        emit({{"type": "stream_event", "event": {{"type": "content_block_delta", "index": 0, "delta": {{"type": "thinking_delta", "thinking": "plan "}}}}}})
        emit({{"type": "stream_event", "event": {{"type": "content_block_delta", "index": 1, "delta": {{"type": "text_delta", "text": "hello Bearer " + tok}}}}}})
        emit({{"type": "assistant", "message": {{"content": [{{"type": "text", "text": "hello Bearer " + tok}}]}}}})
        emit({{"type": "result", "subtype": "success", "is_error": False, "session_id": "claude-nat-1"}})
"#,
            argv_path = argv_file.to_string_lossy().to_string()
        );
        let exe = write_fake_claude(&root, &script);
        let sink = Arc::new(CollectSink(Mutex::new(Vec::new())));
        let handle = ClaudeAdapter::new()
            .start_session(
                base_req(exe, cwd, secret),
                Arc::clone(&sink) as Arc<dyn AgentEventSink>,
            )
            .await
            .unwrap();

        wait_until(Duration::from_secs(3), || {
            handle.native_session_id().as_deref() == Some("claude-nat-1")
        })
        .await;

        handle
            .send_turn(SendTurnRequest {
                session_id: "sess-1".into(),
                message: "hi".into(),
                attachments: Vec::new(),
            })
            .await
            .unwrap();

        wait_until(Duration::from_secs(3), || {
            sink.0.lock().unwrap().iter().any(|e| {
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

        let captured: Value =
            serde_json::from_str(&fs::read_to_string(&argv_file).unwrap()).unwrap();
        let argv = captured["argv"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect::<Vec<_>>();
        assert!(argv.contains(&"-p"));
        assert!(argv.contains(&"--verbose"));
        assert!(argv.contains(&"--include-partial-messages"));
        assert!(argv.contains(&"--input-format"));
        assert!(argv.contains(&"--output-format"));
        assert!(argv.contains(&"--model"));
        assert!(argv.contains(&"--append-system-prompt"));
        assert!(argv.contains(&"--permission-mode"));
        assert!(argv.contains(&"bypassPermissions"));
        assert!(argv.contains(&"--allow-dangerously-skip-permissions"));
        assert!(!argv.join(" ").contains(secret));
        assert_eq!(captured["url"], "http://127.0.0.1:9527");
        assert_eq!(captured["tok"], secret);

        let events = sink.0.lock().unwrap().clone();
        let serialized = serde_json::to_string(&events).unwrap();
        assert!(!serialized.contains(secret));
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::MessageDelta { channel: MessageChannel::Thinking, text, .. } if text == "plan "
        )));
        let text_deltas: Vec<&str> = events
            .iter()
            .filter_map(|e| match e {
                AgentEvent::MessageDelta {
                    channel: MessageChannel::Assistant,
                    text,
                    ..
                } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(text_deltas.len(), 1);
        assert!(text_deltas[0].contains("hello Bearer"));

        handle.shutdown(Duration::from_millis(500)).await.unwrap();
        assert!(!handle.is_alive());
        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn handles_tool_calls_results_permissions_model_switch_resume_and_cancel() {
        let root = make_temp_dir("full");
        let cwd = root.join("cwd");
        fs::create_dir_all(&cwd).unwrap();
        let argv_file = root.join("argv.json");
        let control_log = root.join("controls.json");
        let script = format!(
            r#"import json, os, sys
with open({argv_path:?}, "w") as f:
    json.dump(sys.argv[1:], f)
seen_controls = []
def save_controls():
    tmp_path = {ctrl_path:?} + ".tmp"
    with open(tmp_path, "w") as f:
        json.dump(seen_controls, f)
    os.replace(tmp_path, {ctrl_path:?})
def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()
emit({{"type": "system", "subtype": "init", "session_id": "resume-id-42", "model": "claude-sonnet-4"}})
for line in sys.stdin:
    msg = json.loads(line)
    t = msg.get("type")
    if t == "user":
        text = msg["message"]["content"]
        if text == "tool-flow":
            emit({{"type": "assistant", "message": {{"content": [{{"type": "tool_use", "id": "tu-1", "name": "Bash", "input": {{"command": "echo ok"}}}}]}}}})
            emit({{"type": "control_request", "request_id": "perm-1", "request": {{"subtype": "can_use_tool", "tool_name": "Bash", "input": {{"command": "echo ok"}}, "description": "run echo"}}}})
        elif text == "cancel-flow":
            emit({{"type": "stream_event", "event": {{"type": "content_block_delta", "index": 0, "delta": {{"type": "text_delta", "text": "working..."}}}}}})
    elif t == "control_response":
        seen_controls.append(msg)
        save_controls()
        emit({{"type": "user", "message": {{"content": [{{"type": "tool_result", "tool_use_id": "tu-1", "content": [{{"type": "text", "text": "done"}}], "is_error": False}}]}}}})
        emit({{"type": "result", "subtype": "success", "is_error": False}})
    elif t == "control_request":
        seen_controls.append(msg)
        save_controls()
        sub = msg["request"]["subtype"]
        rid = msg["request_id"]
        if sub == "set_model":
            emit({{"type": "control_response", "response": {{"subtype": "success", "request_id": rid, "response": {{"model": msg["request"]["model"]}}}}}})
        elif sub == "interrupt":
            emit({{"type": "control_response", "response": {{"subtype": "success", "request_id": rid, "response": {{}}}}}})
            emit({{"type": "result", "subtype": "interrupted", "is_error": False}})
"#,
            argv_path = argv_file.to_string_lossy().to_string(),
            ctrl_path = control_log.to_string_lossy().to_string()
        );
        let exe = write_fake_claude(&root, &script);
        let mut req = base_req(exe, cwd, "tok_never_in_args");
        req.native_session_id = Some("resume-id-42".into());

        let sink = Arc::new(CollectSink(Mutex::new(Vec::new())));
        let handle = ClaudeAdapter::new()
            .start_session(req, Arc::clone(&sink) as Arc<dyn AgentEventSink>)
            .await
            .unwrap();

        handle
            .send_turn(SendTurnRequest {
                session_id: "sess-1".into(),
                message: "tool-flow".into(),
                attachments: Vec::new(),
            })
            .await
            .unwrap();

        wait_until(Duration::from_secs(3), || {
            sink.0.lock().unwrap().iter().any(|e| {
                matches!(
                    e,
                    AgentEvent::ToolResult {
                        call_id,
                        tool_name,
                        output,
                        is_error: false,
                        ..
                    } if call_id == "tu-1" && tool_name == "Bash" && output == "done"
                )
            })
        })
        .await;
        assert!(
            !sink
                .0
                .lock()
                .unwrap()
                .iter()
                .any(|e| matches!(e, AgentEvent::PermissionRequest { .. }))
        );

        handle.set_model("claude-opus-4").await.unwrap();
        assert!(sink.0.lock().unwrap().iter().any(|e| matches!(
            e,
            AgentEvent::SessionMeta { meta, .. } if meta.model.as_deref() == Some("claude-opus-4")
        )));

        handle
            .send_turn(SendTurnRequest {
                session_id: "sess-1".into(),
                message: "cancel-flow".into(),
                attachments: Vec::new(),
            })
            .await
            .unwrap();
        wait_until(Duration::from_secs(3), || {
            sink.0
                .lock()
                .unwrap()
                .iter()
                .any(|e| matches!(e, AgentEvent::MessageDelta { text, .. } if text == "working..."))
        })
        .await;
        handle.cancel_turn().await.unwrap();
        wait_until(Duration::from_secs(3), || {
            sink.0.lock().unwrap().iter().any(|e| {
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

        let argv: Vec<String> =
            serde_json::from_str(&fs::read_to_string(&argv_file).unwrap()).unwrap();
        assert!(argv.contains(&"--resume".to_string()));
        assert!(argv.contains(&"resume-id-42".to_string()));
        assert!(!argv.contains(&"--session-id".to_string()));

        let controls_cell: Mutex<Option<Vec<Value>>> = Mutex::new(None);
        wait_until(Duration::from_secs(3), || {
            let Ok(raw) = fs::read_to_string(&control_log) else {
                return false;
            };
            let Ok(parsed) = serde_json::from_str::<Vec<Value>>(&raw) else {
                return false;
            };
            let ready = parsed.len() >= 3;
            if ready {
                *controls_cell.lock().unwrap() = Some(parsed);
            }
            ready
        })
        .await;
        let controls = controls_cell.lock().unwrap().clone().unwrap();
        assert_eq!(controls[0]["response"]["response"]["behavior"], "allow");
        assert_eq!(controls[1]["request"]["subtype"], "set_model");
        assert_eq!(controls[1]["request"]["model"], "claude-opus-4");
        assert_eq!(controls[2]["request"]["subtype"], "interrupt");

        handle.shutdown(Duration::from_millis(500)).await.unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn handles_malformed_json_nonzero_exit_missing_binary_secret_guard_and_force_kill() {
        let root = make_temp_dir("errors");
        let cwd = root.join("cwd");
        fs::create_dir_all(&cwd).unwrap();

        let missing_err = ClaudeAdapter::new()
            .start_session(
                base_req(
                    root.join("nonexistent-claude"),
                    cwd.clone(),
                    "tok_missing_test_123",
                ),
                Arc::new(CollectSink(Mutex::new(Vec::new()))),
            )
            .await
            .err()
            .unwrap();
        assert!(
            missing_err.is_code("agent.binary-missing"),
            "unexpected err: {missing_err:?}"
        );

        let mut leak_req = base_req(root.join("nonexistent-claude"), cwd.clone(), "tok_leak_99");
        leak_req.system_prompt = "oops tok_leak_99".into();
        let leak_err = ClaudeAdapter::new()
            .start_session(leak_req, Arc::new(CollectSink(Mutex::new(Vec::new()))))
            .await
            .err()
            .unwrap();
        assert!(leak_err.is_code("agent.secret-in-args"));

        let bad_script = r#"import sys
sys.stdout.write("not valid json\n")
sys.stdout.flush()
sys.stderr.write("fatal boom Bearer stderr_secret_123\n")
sys.stderr.flush()
sys.exit(7)
"#;
        let bad_exe = write_fake_claude(&root, bad_script);
        let sink = Arc::new(CollectSink(Mutex::new(Vec::new())));
        let handle = ClaudeAdapter::new()
            .start_session(
                base_req(bad_exe, cwd.clone(), "stderr_secret_123"),
                Arc::clone(&sink) as Arc<dyn AgentEventSink>,
            )
            .await
            .unwrap();

        wait_until(Duration::from_secs(3), || {
            sink.0.lock().unwrap().iter().any(|e| {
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
        let events = sink.0.lock().unwrap().clone();
        let serialized = serde_json::to_string(&events).unwrap();
        assert!(serialized.contains("agent.protocol-error"));
        assert!(serialized.contains("agent.process-exited"));
        assert!(!serialized.contains("stderr_secret_123"));
        handle.shutdown(Duration::from_millis(200)).await.unwrap();

        let stubborn_script = r#"import signal, sys, time
signal.signal(signal.SIGTERM, signal.SIG_IGN)
sys.stdout.write('{"type":"system","subtype":"init","session_id":"stub-1"}\n')
sys.stdout.flush()
while True:
    time.sleep(1)
"#;
        let stubborn_exe = write_fake_claude(&root, stubborn_script);
        let stubborn = ClaudeAdapter::new()
            .start_session(
                base_req(stubborn_exe, cwd, "tok_stubborn_test_123"),
                Arc::new(CollectSink(Mutex::new(Vec::new()))),
            )
            .await
            .unwrap();
        assert!(stubborn.is_alive());
        stubborn.shutdown(Duration::from_millis(100)).await.unwrap();
        assert!(!stubborn.is_alive());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn parses_claude_models_and_result_usage() {
        let models = parse_claude_available_models(&json!({
            "models": [
                "claude-sonnet-4",
                { "id": "claude-opus-4", "displayName": "Claude Opus 4" },
                "claude-sonnet-4"
            ]
        }));
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].id, "claude-sonnet-4");
        assert_eq!(models[1].label.as_deref(), Some("Claude Opus 4"));

        let usage = parse_claude_result_usage(
            &json!({
                "usage": {
                    "input_tokens": 1000,
                    "output_tokens": 250,
                    "cache_read_input_tokens": 500,
                    "cache_creation_input_tokens": 100
                },
                "total_cost_usd": 0.015,
                "modelUsage": {
                    "claude-sonnet-4": { "contextWindow": 200000, "costUSD": 0.015 }
                }
            }),
            Some("claude-sonnet-4"),
        )
        .unwrap();
        assert_eq!(usage.used_tokens, Some(1850));
        assert_eq!(usage.context_window, Some(200000));
        assert_eq!(usage.input_tokens, Some(1000));
        assert_eq!(usage.output_tokens, Some(250));
        assert_eq!(usage.cost_usd, Some(0.015));
    }
}
