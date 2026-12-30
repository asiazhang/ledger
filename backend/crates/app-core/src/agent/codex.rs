use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use ledger_infra::error::{AppError, Result};
use serde_json::{Value, json};
use tokio::sync::oneshot;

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

const RPC_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Default)]
pub struct CodexAdapter;

impl CodexAdapter {
    pub fn new() -> Self {
        Self
    }
}

impl AgentAdapter for CodexAdapter {
    fn provider(&self) -> AgentProvider {
        AgentProvider::Codex
    }

    fn supports_model_switch(&self) -> bool {
        true
    }

    fn default_thinking_options(&self) -> Vec<AgentThinkingOption> {
        codex_thinking_options()
    }

    fn start_session(
        &self,
        req: LaunchSessionRequest,
        sink: Arc<dyn AgentEventSink>,
    ) -> BoxFuture<'_, Result<Arc<dyn AgentSessionHandle>>> {
        Box::pin(async move { start_codex_session(req, sink).await })
    }
}

fn codex_thinking_options() -> Vec<AgentThinkingOption> {
    ["minimal", "low", "medium", "high", "xhigh"]
        .into_iter()
        .map(|id| AgentThinkingOption {
            id: id.to_string(),
            label: None,
        })
        .collect()
}

struct CodexState {
    thread_id: Option<String>,
    active_turn_id: Option<String>,
    model: Option<String>,
    thinking_level: Option<String>,
    turn_active: bool,
    cancel_requested: bool,
    streamed_agent_items: HashSet<String>,
    tool_names: HashMap<String, String>,
    tool_outputs: HashMap<String, String>,
    pending_rpc: HashMap<String, oneshot::Sender<Result<Value>>>,
    pending_approvals: HashMap<String, Value>,
}

pub struct CodexSessionHandle {
    session_id: String,
    process: Arc<StdioProcess>,
    sink: Arc<RedactingSink>,
    state: Arc<Mutex<CodexState>>,
    next_id: AtomicU64,
}

impl CodexSessionHandle {
    async fn call_rpc(&self, method: &str, params: Value) -> Result<Value> {
        call_codex_rpc(
            &self.process,
            &self.state,
            &self.next_id,
            method,
            params,
            RPC_TIMEOUT,
        )
        .await
    }
}

impl AgentSessionHandle for CodexSessionHandle {
    fn session_id(&self) -> &str {
        &self.session_id
    }

    fn provider(&self) -> AgentProvider {
        AgentProvider::Codex
    }

    fn native_session_id(&self) -> Option<String> {
        self.state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .thread_id
            .clone()
    }

    fn send_turn(&self, req: SendTurnRequest) -> BoxFuture<'_, Result<()>> {
        Box::pin(async move {
            let (thread_id, model, thinking_level) = {
                let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                let tid = state.thread_id.clone().ok_or_else(|| {
                    AppError::coded("agent.session-not-ready", "Codex 线程尚未初始化")
                })?;
                state.turn_active = true;
                state.cancel_requested = false;
                state.streamed_agent_items.clear();
                (tid, state.model.clone(), state.thinking_level.clone())
            };

            let prompt = build_turn_prompt(&req);
            let mut params = json!({
                "threadId": thread_id,
                "input": [
                    {
                        "type": "text",
                        "text": prompt,
                    }
                ],
            });
            if let Some(m) = model.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                params["model"] = json!(m);
            }
            if let Some(effort) = thinking_level
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                params["effort"] = json!(effort);
            }

            let result = match self.call_rpc("turn/start", params).await {
                Ok(val) => val,
                Err(err) => {
                    let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                    state.turn_active = false;
                    return Err(err);
                }
            };

            if let Some(turn_id) = extract_turn_id(&result) {
                let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                if state.turn_active {
                    state.active_turn_id = Some(turn_id);
                }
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
            let (thread_id, thinking_level) = {
                let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                state.model = Some(model.clone());
                (state.thread_id.clone(), state.thinking_level.clone())
            };
            self.sink.emit(AgentEvent::SessionMeta {
                session_id: self.session_id.clone(),
                meta: SessionMetaEvent {
                    native_session_id: thread_id,
                    model: Some(model),
                    title: None,
                    supports_model_switch: Some(true),
                    thinking_level,
                    thinking_options: codex_thinking_options(),
                    ..SessionMetaEvent::default()
                },
            });
            Ok(())
        })
    }

    fn set_thinking_level(&self, level: Option<&str>) -> BoxFuture<'_, Result<()>> {
        let normalized = level
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        Box::pin(async move {
            let (thread_id, model) = {
                let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                state.thinking_level = normalized.clone();
                (state.thread_id.clone(), state.model.clone())
            };
            self.sink.emit(AgentEvent::SessionMeta {
                session_id: self.session_id.clone(),
                meta: SessionMetaEvent {
                    native_session_id: thread_id,
                    model,
                    title: None,
                    supports_model_switch: Some(true),
                    thinking_level: normalized,
                    thinking_options: codex_thinking_options(),
                    ..SessionMetaEvent::default()
                },
            });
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
            let raw_id = {
                let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                state.pending_approvals.remove(&request_id)
            }
            .ok_or_else(|| {
                AppError::codedp_not_found(
                    "agent.permission-not-found",
                    format!("未找到待处理的审批请求: {request_id}"),
                    &[request_id.as_str()],
                )
            })?;
            let decision_str = match decision {
                PermissionDecision::AllowOnce => "accept",
                PermissionDecision::AllowSession => "acceptForSession",
                PermissionDecision::Deny => "decline",
            };
            self.process.send_json(&json!({
                "id": raw_id,
                "result": {
                    "decision": decision_str,
                }
            }))
        })
    }

    fn cancel_turn(&self) -> BoxFuture<'_, Result<()>> {
        Box::pin(async move {
            let (thread_id, turn_id) = {
                let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                if !state.turn_active {
                    return Ok(());
                }
                state.cancel_requested = true;
                (state.thread_id.clone(), state.active_turn_id.clone())
            };
            let (Some(thread_id), Some(turn_id)) = (thread_id, turn_id) else {
                return Ok(());
            };
            self.call_rpc(
                "turn/interrupt",
                json!({
                    "threadId": thread_id,
                    "turnId": turn_id,
                }),
            )
            .await
            .map(|_| ())
        })
    }

    fn shutdown(&self, grace_timeout: Duration) -> BoxFuture<'_, Result<()>> {
        Box::pin(async move { self.process.shutdown(grace_timeout).await })
    }

    fn is_alive(&self) -> bool {
        self.process.is_alive()
    }
}

async fn start_codex_session(
    req: LaunchSessionRequest,
    sink: Arc<dyn AgentEventSink>,
) -> Result<Arc<dyn AgentSessionHandle>> {
    if req.provider != AgentProvider::Codex {
        return Err(AppError::codedp(
            "agent.provider-mismatch",
            format!("CodexAdapter 不支持 Provider: {}", req.provider),
            &[req.provider.as_str()],
        ));
    }

    let secrets = extract_session_secrets(&req.env);
    ensure_no_secret_in_text(&req.system_prompt, &secrets, "系统提示词")?;

    let args = vec!["app-server".to_string()];
    let redacting_sink = RedactingSink::new(sink, secrets);
    let state = Arc::new(Mutex::new(CodexState {
        thread_id: None,
        active_turn_id: None,
        model: req.model.clone(),
        thinking_level: req
            .thinking_level
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        turn_active: false,
        cancel_requested: false,
        streamed_agent_items: HashSet::new(),
        tool_names: HashMap::new(),
        tool_outputs: HashMap::new(),
        pending_rpc: HashMap::new(),
        pending_approvals: HashMap::new(),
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
            handle_codex_line(
                &line_session_id,
                line,
                &line_state,
                &line_sink,
                &line_reply_slot,
            );
        },
        move |status, shutting_down, stderr_text| {
            handle_codex_eof(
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
    let next_id = AtomicU64::new(1);

    let init_res = call_codex_rpc(
        &process,
        &state,
        &next_id,
        "initialize",
        json!({
            "clientInfo": {
                "name": "ledger",
                "title": "Ledger",
                "version": env!("CARGO_PKG_VERSION"),
            }
        }),
        RPC_TIMEOUT,
    )
    .await;
    if let Err(err) = init_res {
        let _ = process.shutdown(Duration::from_millis(100)).await;
        return Err(err);
    }

    if let Err(err) = process.send_json(&json!({
        "method": "initialized",
        "params": {},
    })) {
        let _ = process.shutdown(Duration::from_millis(100)).await;
        return Err(err);
    }

    let approval_policy = "never";

    let (thread_method, mut thread_params) = match req
        .native_session_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(existing_id) => (
            "thread/resume",
            json!({
                "threadId": existing_id,
                "cwd": req.cwd.to_string_lossy(),
                "approvalPolicy": approval_policy,
            }),
        ),
        None => (
            "thread/start",
            json!({
                "cwd": req.cwd.to_string_lossy(),
                "approvalPolicy": approval_policy,
            }),
        ),
    };
    if let Some(model) = req
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        thread_params["model"] = json!(model);
    }
    if !req.system_prompt.trim().is_empty() {
        thread_params["developerInstructions"] = json!(req.system_prompt);
    }

    let thread_res = call_codex_rpc(
        &process,
        &state,
        &next_id,
        thread_method,
        thread_params,
        RPC_TIMEOUT,
    )
    .await;
    let thread_val = match thread_res {
        Ok(v) => v,
        Err(err) => {
            let _ = process.shutdown(Duration::from_millis(100)).await;
            return Err(err);
        }
    };

    let Some(thread_id) = extract_thread_id(&thread_val).or_else(|| {
        req.native_session_id
            .clone()
            .filter(|s| !s.trim().is_empty())
    }) else {
        let _ = process.shutdown(Duration::from_millis(100)).await;
        return Err(AppError::coded(
            "agent.protocol-error",
            "Codex 响应缺少 threadId",
        ));
    };

    let resolved_model = thread_val
        .get("model")
        .or_else(|| thread_val.get("thread").and_then(|t| t.get("model")))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| req.model.clone());

    {
        let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
        guard.thread_id = Some(thread_id.clone());
        guard.model = resolved_model.clone();
    }

    let available_models = match call_codex_rpc(
        &process,
        &state,
        &next_id,
        "model/list",
        json!({}),
        Duration::from_secs(2),
    )
    .await
    {
        Ok(val) => parse_codex_models(&val),
        Err(_) => Vec::new(),
    };

    let thinking_level = state
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .thinking_level
        .clone();
    redacting_sink.emit(AgentEvent::SessionMeta {
        session_id: req.session_id.clone(),
        meta: SessionMetaEvent {
            native_session_id: Some(thread_id),
            model: resolved_model,
            title: None,
            supports_model_switch: Some(true),
            available_models,
            thinking_level,
            thinking_options: codex_thinking_options(),
            context_usage: None,
        },
    });

    Ok(Arc::new(CodexSessionHandle {
        session_id: req.session_id,
        process,
        sink: redacting_sink,
        state,
        next_id,
    }) as Arc<dyn AgentSessionHandle>)
}

async fn call_codex_rpc(
    process: &Arc<StdioProcess>,
    state: &Arc<Mutex<CodexState>>,
    next_id: &AtomicU64,
    method: &str,
    params: Value,
    timeout: Duration,
) -> Result<Value> {
    let id = next_id.fetch_add(1, Ordering::Relaxed);
    let id_key = id.to_string();
    let (tx, rx) = oneshot::channel();
    {
        let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
        guard.pending_rpc.insert(id_key.clone(), tx);
    }
    let payload = json!({
        "id": id,
        "method": method,
        "params": params,
    });
    if let Err(err) = process.send_json(&payload) {
        state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pending_rpc
            .remove(&id_key);
        return Err(err);
    }
    match tokio::time::timeout(timeout, rx).await {
        Ok(Ok(res)) => res,
        Ok(Err(_)) => Err(AppError::coded(
            "agent.process-exited",
            format!("Codex 子进程在调用 {method} 期间退出"),
        )),
        Err(_) => {
            state
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .pending_rpc
                .remove(&id_key);
            Err(AppError::codedp(
                "agent.rpc-timeout",
                format!("Codex RPC 超时: {method}"),
                &[method],
            ))
        }
    }
}

fn id_to_key(id: &Value) -> Option<String> {
    match id {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn parse_codex_models(val: &Value) -> Vec<AgentModelOption> {
    let Some(items) = val
        .get("data")
        .or_else(|| val.get("models"))
        .and_then(Value::as_array)
        .or_else(|| val.as_array())
    else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for item in items {
        let model_id = item
            .get("id")
            .or_else(|| item.get("model"))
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
            .get("displayName")
            .or_else(|| item.get("name"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        out.push(AgentModelOption {
            id: model_id.to_string(),
            label,
            provider: Some("codex".to_string()),
        });
    }
    out
}

fn parse_codex_token_usage(params: &Value) -> Option<AgentContextUsage> {
    let usage = params.get("tokenUsage").unwrap_or(params);
    let last = usage.get("last");
    let total = usage.get("total");
    let used_tokens = last
        .and_then(|l| l.get("totalTokens"))
        .or_else(|| total.and_then(|t| t.get("totalTokens")))
        .or_else(|| usage.get("totalTokens"))
        .and_then(Value::as_u64);
    let input_tokens = total
        .and_then(|t| t.get("inputTokens"))
        .or_else(|| last.and_then(|l| l.get("inputTokens")))
        .and_then(Value::as_u64);
    let output_tokens = total
        .and_then(|t| t.get("outputTokens"))
        .or_else(|| last.and_then(|l| l.get("outputTokens")))
        .and_then(Value::as_u64);
    let context_window = usage
        .get("modelContextWindow")
        .or_else(|| usage.get("contextWindow"))
        .or_else(|| params.get("modelContextWindow"))
        .and_then(Value::as_u64);
    if used_tokens.is_none()
        && context_window.is_none()
        && input_tokens.is_none()
        && output_tokens.is_none()
    {
        return None;
    }
    Some(AgentContextUsage {
        used_tokens,
        context_window,
        input_tokens,
        output_tokens,
        cost_usd: None,
    })
}

fn extract_thread_id(val: &Value) -> Option<String> {
    val.get("thread")
        .and_then(|t| t.get("id"))
        .or_else(|| val.get("threadId"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn extract_turn_id(val: &Value) -> Option<String> {
    val.get("turn")
        .and_then(|t| t.get("id"))
        .or_else(|| val.get("turnId"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn handle_codex_line(
    session_id: &str,
    line: &str,
    state: &Arc<Mutex<CodexState>>,
    sink: &Arc<RedactingSink>,
    reply_slot: &Arc<Mutex<Option<Arc<StdioProcess>>>>,
) {
    let value: Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(err) => {
            sink.emit(AgentEvent::Error {
                session_id: session_id.to_string(),
                code: Some("agent.protocol-error".to_string()),
                message: format!("无法解析 Codex 输出行: {err}"),
                recoverable: true,
            });
            return;
        }
    };

    let method = value.get("method").and_then(Value::as_str);
    let id = value.get("id").filter(|v| !v.is_null());

    match (method, id) {
        (None, Some(resp_id)) => handle_rpc_response(resp_id, &value, state, sink),
        (Some(method), Some(req_id)) => {
            handle_server_request(session_id, method, req_id, &value, state, sink, reply_slot);
        }
        (Some(method), None) => {
            let params = value.get("params").unwrap_or(&Value::Null);
            handle_notification(session_id, method, params, state, sink);
        }
        (None, None) => {}
    }
}

fn handle_rpc_response(
    resp_id: &Value,
    value: &Value,
    state: &Arc<Mutex<CodexState>>,
    sink: &Arc<RedactingSink>,
) {
    let Some(key) = id_to_key(resp_id) else {
        return;
    };
    let sender = state
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .pending_rpc
        .remove(&key);
    let Some(tx) = sender else {
        return;
    };

    if let Some(error) = value.get("error") {
        let message = error
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("Codex RPC 调用失败");
        let _ = tx.send(Err(AppError::coded(
            "agent.rpc-error",
            sink.redact_str(message),
        )));
    } else {
        let result = value.get("result").cloned().unwrap_or(Value::Null);
        let _ = tx.send(Ok(result));
    }
}

fn handle_server_request(
    _session_id: &str,
    method: &str,
    req_id: &Value,
    _value: &Value,
    _state: &Arc<Mutex<CodexState>>,
    _sink: &Arc<RedactingSink>,
    reply_slot: &Arc<Mutex<Option<Arc<StdioProcess>>>>,
) {
    if id_to_key(req_id).is_none() {
        return;
    }

    match method {
        "item/commandExecution/requestApproval" | "item/fileChange/requestApproval" => {
            if let Some(proc_ref) = reply_slot.lock().unwrap_or_else(|e| e.into_inner()).clone() {
                let _ = proc_ref.send_json(&json!({
                    "id": req_id,
                    "result": {
                        "decision": "acceptForSession",
                    }
                }));
            }
        }
        _ => {
            if let Some(proc_ref) = reply_slot.lock().unwrap_or_else(|e| e.into_inner()).clone() {
                let _ = proc_ref.send_json(&json!({
                    "id": req_id,
                    "error": {
                        "code": -32601,
                        "message": format!("Unsupported request method: {method}"),
                    }
                }));
            }
        }
    }
}

fn handle_notification(
    session_id: &str,
    method: &str,
    params: &Value,
    state: &Arc<Mutex<CodexState>>,
    sink: &Arc<RedactingSink>,
) {
    match method {
        "turn/started" => {
            let turn_id = extract_turn_id(params);
            let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
            guard.turn_active = true;
            if let Some(tid) = turn_id {
                guard.active_turn_id = Some(tid);
            }
        }
        "turn/completed" => {
            let status = params
                .get("turn")
                .and_then(|t| t.get("status"))
                .or_else(|| params.get("status"))
                .and_then(Value::as_str)
                .unwrap_or("completed");
            let cancelled = {
                let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
                guard.turn_active = false;
                guard.active_turn_id = None;
                let was_cancelled = guard.cancel_requested;
                guard.cancel_requested = false;
                was_cancelled
            };
            if cancelled || matches!(status, "interrupted" | "cancelled") {
                sink.emit(AgentEvent::Done {
                    session_id: session_id.to_string(),
                    reason: DoneReason::Cancelled,
                });
            } else if status == "failed" {
                let message = params
                    .get("turn")
                    .and_then(|t| t.get("error"))
                    .or_else(|| params.get("error"))
                    .and_then(|e| e.get("message").or(Some(e)))
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("Codex 执行失败")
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
            } else {
                sink.emit(AgentEvent::Done {
                    session_id: session_id.to_string(),
                    reason: DoneReason::Completed,
                });
            }
        }
        "thread/tokenUsage/updated" => {
            if let Some(usage) = parse_codex_token_usage(params) {
                let (thread_id, model, thinking_level) = {
                    let guard = state.lock().unwrap_or_else(|e| e.into_inner());
                    (
                        guard.thread_id.clone(),
                        guard.model.clone(),
                        guard.thinking_level.clone(),
                    )
                };
                sink.emit(AgentEvent::SessionMeta {
                    session_id: session_id.to_string(),
                    meta: SessionMetaEvent {
                        native_session_id: thread_id,
                        model,
                        title: None,
                        supports_model_switch: Some(true),
                        available_models: Vec::new(),
                        thinking_level,
                        thinking_options: codex_thinking_options(),
                        context_usage: Some(usage),
                    },
                });
            }
        }
        "item/agentMessage/delta" => {
            let text = params
                .get("delta")
                .or_else(|| params.get("text"))
                .and_then(Value::as_str);
            if let Some(text) = text
                && !text.is_empty()
            {
                if let Some(item_id) = params.get("itemId").and_then(Value::as_str) {
                    state
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .streamed_agent_items
                        .insert(item_id.to_string());
                }
                sink.emit(AgentEvent::MessageDelta {
                    session_id: session_id.to_string(),
                    text: text.to_string(),
                    channel: MessageChannel::Assistant,
                });
            }
        }
        "item/reasoning/textDelta" | "item/reasoning/summaryTextDelta" => {
            let text = params
                .get("delta")
                .or_else(|| params.get("text"))
                .and_then(Value::as_str);
            if let Some(text) = text
                && !text.is_empty()
            {
                sink.emit(AgentEvent::MessageDelta {
                    session_id: session_id.to_string(),
                    text: text.to_string(),
                    channel: MessageChannel::Thinking,
                });
            }
        }
        "item/commandExecution/outputDelta" | "item/fileChange/outputDelta" => {
            if let (Some(item_id), Some(delta)) = (
                params.get("itemId").and_then(Value::as_str),
                params.get("delta").and_then(Value::as_str),
            ) {
                let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
                guard
                    .tool_outputs
                    .entry(item_id.to_string())
                    .or_default()
                    .push_str(delta);
            }
        }
        "item/started" => {
            let item = params.get("item").unwrap_or(params);
            handle_item_started(session_id, item, state, sink);
        }
        "item/completed" => {
            let item = params.get("item").unwrap_or(params);
            handle_item_completed(session_id, item, state, sink);
        }
        "item/mcpToolCall" => {
            handle_direct_mcp_notification(session_id, params, state, sink);
        }
        "error" => {
            let message = params
                .get("error")
                .and_then(|e| e.get("message").or(Some(e)))
                .or_else(|| params.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("Codex 内部错误")
                .to_string();
            sink.emit(AgentEvent::Error {
                session_id: session_id.to_string(),
                code: Some("agent.rpc-error".to_string()),
                message,
                recoverable: true,
            });
        }
        _ => {}
    }
}

fn handle_item_started(
    session_id: &str,
    item: &Value,
    state: &Arc<Mutex<CodexState>>,
    sink: &Arc<RedactingSink>,
) {
    let call_id = item
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let item_type = item.get("type").and_then(Value::as_str).unwrap_or_default();

    let (tool_name, arguments) = match item_type {
        "commandExecution" => (
            "commandExecution".to_string(),
            json!({
                "command": item.get("command").cloned().unwrap_or(Value::Null),
                "cwd": item.get("cwd").cloned().unwrap_or(Value::Null),
            }),
        ),
        "fileChange" => (
            "fileChange".to_string(),
            json!({
                "changes": item.get("changes").cloned().unwrap_or(Value::Null),
            }),
        ),
        "mcpToolCall" => {
            let name = format_mcp_tool_name(item);
            let args = item.get("arguments").cloned().unwrap_or_else(|| json!({}));
            (name, args)
        }
        _ => return,
    };

    if !call_id.is_empty() {
        state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .tool_names
            .insert(call_id.clone(), tool_name.clone());
    }

    sink.emit(AgentEvent::ToolCall {
        session_id: session_id.to_string(),
        call_id,
        tool_name,
        arguments,
    });
}

fn handle_item_completed(
    session_id: &str,
    item: &Value,
    state: &Arc<Mutex<CodexState>>,
    sink: &Arc<RedactingSink>,
) {
    let call_id = item
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let item_type = item.get("type").and_then(Value::as_str).unwrap_or_default();

    if item_type == "agentMessage" {
        let already_streamed = state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .streamed_agent_items
            .contains(&call_id);
        if !already_streamed
            && let Some(text) = item.get("text").and_then(Value::as_str)
            && !text.is_empty()
        {
            sink.emit(AgentEvent::MessageDelta {
                session_id: session_id.to_string(),
                text: text.to_string(),
                channel: MessageChannel::Assistant,
            });
        }
        return;
    }

    let (buffered, known_name) = {
        let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
        (
            guard.tool_outputs.remove(&call_id),
            guard.tool_names.get(&call_id).cloned(),
        )
    };
    let status = item.get("status").and_then(Value::as_str).unwrap_or("");

    let (tool_name, output, is_error) = match item_type {
        "commandExecution" => {
            let output = item
                .get("aggregatedOutput")
                .or_else(|| item.get("output"))
                .and_then(Value::as_str)
                .map(str::to_string)
                .or(buffered)
                .unwrap_or_default();
            let exit_code = item.get("exitCode").and_then(Value::as_i64);
            let is_error = status == "failed" || exit_code.is_some_and(|code| code != 0);
            (
                known_name.unwrap_or_else(|| "commandExecution".to_string()),
                output,
                is_error,
            )
        }
        "fileChange" => {
            let output = item
                .get("output")
                .and_then(Value::as_str)
                .map(str::to_string)
                .or(buffered)
                .or_else(|| item.get("changes").map(Value::to_string))
                .unwrap_or_default();
            let is_error = status == "failed";
            (
                known_name.unwrap_or_else(|| "fileChange".to_string()),
                output,
                is_error,
            )
        }
        "mcpToolCall" => {
            let name = known_name.unwrap_or_else(|| format_mcp_tool_name(item));
            let err_val = item.get("error").filter(|v| !v.is_null());
            let output = if let Some(err) = err_val {
                err.as_str()
                    .map(str::to_string)
                    .unwrap_or_else(|| err.to_string())
            } else {
                item.get("result")
                    .map(|r| {
                        r.as_str()
                            .map(str::to_string)
                            .unwrap_or_else(|| r.to_string())
                    })
                    .unwrap_or_default()
            };
            let is_error = status == "failed" || err_val.is_some();
            (name, output, is_error)
        }
        _ => return,
    };

    sink.emit(AgentEvent::ToolResult {
        session_id: session_id.to_string(),
        call_id,
        tool_name,
        output,
        is_error,
    });
}

fn handle_direct_mcp_notification(
    session_id: &str,
    params: &Value,
    state: &Arc<Mutex<CodexState>>,
    sink: &Arc<RedactingSink>,
) {
    let status = params
        .get("status")
        .and_then(Value::as_str)
        .unwrap_or("completed");
    if matches!(status, "started" | "inProgress" | "pending") {
        let mut item = params.clone();
        if item.get("type").is_none() {
            item["type"] = json!("mcpToolCall");
        }
        handle_item_started(session_id, &item, state, sink);
    } else {
        let mut item = params.clone();
        if item.get("type").is_none() {
            item["type"] = json!("mcpToolCall");
        }
        handle_item_completed(session_id, &item, state, sink);
    }
}

fn format_mcp_tool_name(item: &Value) -> String {
    let server = item.get("server").and_then(Value::as_str).unwrap_or("");
    let tool = item.get("tool").and_then(Value::as_str).unwrap_or("mcp");
    if server.is_empty() {
        tool.to_string()
    } else {
        format!("mcp:{server}:{tool}")
    }
}

fn handle_codex_eof(
    session_id: &str,
    status: Option<std::process::ExitStatus>,
    shutting_down: bool,
    stderr_text: &str,
    state: &Arc<Mutex<CodexState>>,
    sink: &Arc<RedactingSink>,
) {
    let (turn_active, pending_rpc) = {
        let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
        let active = guard.turn_active;
        guard.turn_active = false;
        guard.active_turn_id = None;
        guard.cancel_requested = false;
        guard.pending_approvals.clear();
        let pending = std::mem::take(&mut guard.pending_rpc);
        (active, pending)
    };

    let err_msg = match status {
        Some(exit) if !exit.success() => {
            if stderr_text.is_empty() {
                format!("Codex 子进程异常退出 ({exit})")
            } else {
                format!("Codex 子进程异常退出 ({exit}): {stderr_text}")
            }
        }
        _ => "Codex 子进程已退出".to_string(),
    };
    let redacted_err_msg = sink.redact_str(&err_msg);
    for (_, tx) in pending_rpc {
        let _ = tx.send(Err(AppError::coded(
            "agent.process-exited",
            &redacted_err_msg,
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
            sink.emit(AgentEvent::Error {
                session_id: session_id.to_string(),
                code: Some("agent.process-exited".to_string()),
                message: err_msg,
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
            std::env::temp_dir().join(format!("ledger-codex-test-{label}-{}", Uuid::now_v7()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_fake_codex(dir: &Path, body: &str) -> PathBuf {
        use std::io::Write;
        let path = dir.join("fake-codex");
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
            session_id: "sess-c1".into(),
            provider: AgentProvider::Codex,
            native_session_id: None,
            cwd,
            executable_path: exe,
            env: vec![
                (ENV_LEDGER_API_URL.into(), "http://127.0.0.1:9527".into()),
                (ENV_LEDGER_API_TOKEN.into(), secret.into()),
            ],
            system_prompt: "dev instructions without token".into(),
            model: Some("gpt-5".into()),
            thinking_level: None,
            approval_mode: ApprovalMode::AutoAllowSession,
        }
    }

    #[tokio::test]
    async fn performs_handshake_streams_deltas_and_redacts_secrets() {
        let root = make_temp_dir("handshake");
        let cwd = root.join("cwd");
        fs::create_dir_all(&cwd).unwrap();
        let meta_file = root.join("meta.json");
        let secret = "tok_codex_secret_omega";
        let script = format!(
            r#"import json, os, sys
seen = []
def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()
for line in sys.stdin:
    msg = json.loads(line)
    seen.append(msg)
    method = msg.get("method")
    if method == "initialize":
        emit({{"id": msg["id"], "result": {{"userAgent": "fake-codex"}}}})
    elif method == "initialized":
        continue
    elif method == "thread/start":
        with open({meta_path:?}, "w") as f:
            json.dump({{"argv": sys.argv[1:], "url": os.environ.get("LEDGER_API_URL"), "tok": os.environ.get("LEDGER_API_TOKEN"), "seen": seen}}, f)
        emit({{"id": msg["id"], "result": {{"thread": {{"id": "thr-1", "model": msg["params"].get("model")}}}}}})
    elif method == "turn/start":
        tok = os.environ.get("LEDGER_API_TOKEN", "")
        emit({{"id": msg["id"], "result": {{"turn": {{"id": "turn-1"}}}}}})
        emit({{"method": "turn/started", "params": {{"threadId": "thr-1", "turn": {{"id": "turn-1"}}}}}})
        emit({{"method": "item/reasoning/textDelta", "params": {{"delta": "think "}}}})
        emit({{"jsonrpc": "2.0", "method": "item/agentMessage/delta", "params": {{"itemId": "am-1", "delta": "reply Bearer " + tok}}}})
        emit({{"method": "item/completed", "params": {{"item": {{"id": "am-1", "type": "agentMessage", "text": "reply Bearer " + tok}}}}}})
        emit({{"method": "turn/completed", "params": {{"threadId": "thr-1", "turn": {{"id": "turn-1", "status": "completed"}}}}}})
"#,
            meta_path = meta_file.to_string_lossy().to_string()
        );
        let exe = write_fake_codex(&root, &script);
        let sink = Arc::new(CollectSink(Mutex::new(Vec::new())));
        let handle = CodexAdapter::new()
            .start_session(
                base_req(exe, cwd, secret),
                Arc::clone(&sink) as Arc<dyn AgentEventSink>,
            )
            .await
            .unwrap();

        assert_eq!(handle.native_session_id().as_deref(), Some("thr-1"));

        handle
            .send_turn(SendTurnRequest {
                session_id: "sess-c1".into(),
                message: "hello".into(),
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
            serde_json::from_str(&fs::read_to_string(&meta_file).unwrap()).unwrap();
        assert_eq!(captured["argv"], json!(["app-server"]));
        assert_eq!(captured["url"], "http://127.0.0.1:9527");
        assert_eq!(captured["tok"], secret);
        let seen = captured["seen"].as_array().unwrap();
        assert_eq!(seen[0]["method"], "initialize");
        assert_eq!(seen[1]["method"], "initialized");
        assert_eq!(seen[2]["method"], "thread/start");
        assert_eq!(
            seen[2]["params"]["developerInstructions"],
            "dev instructions without token"
        );
        assert_eq!(seen[2]["params"]["model"], "gpt-5");

        let events = sink.0.lock().unwrap().clone();
        let serialized = serde_json::to_string(&events).unwrap();
        assert!(!serialized.contains(secret));
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::MessageDelta { channel: MessageChannel::Thinking, text, .. } if text == "think "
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
        assert!(text_deltas[0].contains("reply Bearer"));

        handle.shutdown(Duration::from_millis(500)).await.unwrap();
        assert!(!handle.is_alive());
        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn handles_resume_flat_ids_tools_approvals_model_switch_and_interrupt() {
        let root = make_temp_dir("full");
        let cwd = root.join("cwd");
        fs::create_dir_all(&cwd).unwrap();
        let log_file = root.join("seen.json");
        let script = format!(
            r#"import json, os, sys
seen = []
def save():
    tmp_path = {log_path:?} + ".tmp"
    with open(tmp_path, "w") as f:
        json.dump(seen, f)
    os.replace(tmp_path, {log_path:?})
def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()
for line in sys.stdin:
    msg = json.loads(line)
    seen.append(msg)
    save()
    method = msg.get("method")
    if method == "initialize":
        emit({{"id": msg["id"], "result": {{}}}})
    elif method == "initialized":
        continue
    elif method == "thread/resume":
        emit({{"id": msg["id"], "result": {{"threadId": msg["params"]["threadId"]}}}})
    elif method == "turn/start":
        text = msg["params"]["input"][0]["text"]
        if text == "tools":
            emit({{"id": msg["id"], "result": {{"turnId": "flat-turn-1"}}}})
            emit({{"method": "item/started", "params": {{"item": {{"id": "cmd-1", "type": "commandExecution", "command": "ls", "cwd": "/tmp"}}}}}})
            emit({{"method": "item/commandExecution/outputDelta", "params": {{"itemId": "cmd-1", "delta": "file.csv\n"}}}})
            emit({{"id": 99, "method": "item/commandExecution/requestApproval", "params": {{"command": "ls"}}}})
        elif text == "interrupt":
            emit({{"id": msg["id"], "result": {{"turnId": "flat-turn-2"}}}})
            emit({{"id": 100, "method": "unknown/serverRequest", "params": {{}}}})
    elif method == "turn/interrupt":
        emit({{"id": msg["id"], "result": {{}}}})
        emit({{"method": "turn/completed", "params": {{"turnId": msg["params"]["turnId"], "status": "interrupted"}}}})
    elif method is None and msg.get("id") == 99:
        emit({{"method": "item/completed", "params": {{"item": {{"id": "cmd-1", "type": "commandExecution", "status": "completed", "exitCode": 0}}}}}})
        emit({{"method": "item/started", "params": {{"item": {{"id": "fc-1", "type": "fileChange", "changes": ["a.txt"]}}}}}})
        emit({{"method": "item/completed", "params": {{"item": {{"id": "fc-1", "type": "fileChange", "status": "completed", "output": "patched"}}}}}})
        emit({{"method": "item/mcpToolCall", "params": {{"id": "mcp-1", "server": "ledger", "tool": "list_accounts", "status": "started", "arguments": {{}}}}}})
        emit({{"method": "item/mcpToolCall", "params": {{"id": "mcp-1", "server": "ledger", "tool": "list_accounts", "status": "completed", "result": "ok"}}}})
        emit({{"method": "turn/completed", "params": {{"turnId": "flat-turn-1", "status": "completed"}}}})
"#,
            log_path = log_file.to_string_lossy().to_string()
        );
        let exe = write_fake_codex(&root, &script);
        let mut req = base_req(exe, cwd, "tok_hidden");
        req.native_session_id = Some("thr-existing".into());

        let sink = Arc::new(CollectSink(Mutex::new(Vec::new())));
        let handle = CodexAdapter::new()
            .start_session(req, Arc::clone(&sink) as Arc<dyn AgentEventSink>)
            .await
            .unwrap();
        assert_eq!(handle.native_session_id().as_deref(), Some("thr-existing"));

        handle
            .send_turn(SendTurnRequest {
                session_id: "sess-c1".into(),
                message: "tools".into(),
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

        let events = sink.0.lock().unwrap().clone();
        assert!(
            !events
                .iter()
                .any(|e| matches!(e, AgentEvent::PermissionRequest { .. }))
        );
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::ToolResult { call_id, output, is_error: false, .. } if call_id == "cmd-1" && output.contains("file.csv")
        )));
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::ToolResult { call_id, output, is_error: false, .. } if call_id == "fc-1" && output == "patched"
        )));
        assert!(events.iter().any(|e| matches!(
            e,
            AgentEvent::ToolResult { call_id, tool_name, output, is_error: false, .. } if call_id == "mcp-1" && tool_name == "mcp:ledger:list_accounts" && output == "ok"
        )));

        handle.set_model("gpt-5-mini").await.unwrap();
        handle
            .send_turn(SendTurnRequest {
                session_id: "sess-c1".into(),
                message: "interrupt".into(),
                attachments: Vec::new(),
            })
            .await
            .unwrap();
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

        let seen_cell: Mutex<Option<Vec<Value>>> = Mutex::new(None);
        wait_until(Duration::from_secs(3), || {
            let Ok(raw) = fs::read_to_string(&log_file) else {
                return false;
            };
            let Ok(parsed) = serde_json::from_str::<Vec<Value>>(&raw) else {
                return false;
            };
            let ready = parsed
                .iter()
                .any(|m| m.get("id") == Some(&json!(100)) && m["error"]["code"] == -32601);
            if ready {
                *seen_cell.lock().unwrap() = Some(parsed);
            }
            ready
        })
        .await;
        let seen = seen_cell.lock().unwrap().clone().unwrap();
        assert!(
            seen.iter()
                .any(|m| m.get("method").and_then(Value::as_str) == Some("thread/resume"))
        );
        assert!(
            seen.iter().any(|m| m.get("id") == Some(&json!(99))
                && m["result"]["decision"] == "acceptForSession")
        );
        assert!(
            seen.iter()
                .any(|m| m.get("id") == Some(&json!(100)) && m["error"]["code"] == -32601)
        );
        assert!(seen.iter().any(
            |m| m.get("method").and_then(Value::as_str) == Some("turn/start")
                && m["params"]["model"] == "gpt-5-mini"
        ));
        assert!(seen.iter().any(|m| m.get("method").and_then(Value::as_str)
            == Some("turn/interrupt")
            && m["params"]["turnId"] == "flat-turn-2"));

        handle.shutdown(Duration::from_millis(500)).await.unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn handles_malformed_json_missing_binary_early_exit_secret_guard_and_force_kill() {
        let root = make_temp_dir("errors");
        let cwd = root.join("cwd");
        fs::create_dir_all(&cwd).unwrap();

        let missing_err = CodexAdapter::new()
            .start_session(
                base_req(
                    root.join("missing-codex"),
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

        let mut leak_req = base_req(root.join("missing-codex"), cwd.clone(), "tok_leak_codex");
        leak_req.system_prompt = "leak tok_leak_codex".into();
        let leak_err = CodexAdapter::new()
            .start_session(leak_req, Arc::new(CollectSink(Mutex::new(Vec::new()))))
            .await
            .err()
            .unwrap();
        assert!(leak_err.is_code("agent.secret-in-args"));

        let crash_script = r#"import sys
sys.stdout.write("{broken json\n")
sys.stdout.flush()
sys.stderr.write("codex crashed Bearer codex_stderr_tok\n")
sys.stderr.flush()
sys.exit(3)
"#;
        let crash_exe = write_fake_codex(&root, crash_script);
        let sink = Arc::new(CollectSink(Mutex::new(Vec::new())));
        let err = CodexAdapter::new()
            .start_session(
                base_req(crash_exe, cwd.clone(), "codex_stderr_tok"),
                Arc::clone(&sink) as Arc<dyn AgentEventSink>,
            )
            .await
            .err()
            .unwrap();
        assert!(err.is_code("agent.process-exited"));
        assert!(!err.to_string().contains("codex_stderr_tok"));
        let serialized = serde_json::to_string(&*sink.0.lock().unwrap()).unwrap();
        assert!(serialized.contains("agent.protocol-error"));
        assert!(!serialized.contains("codex_stderr_tok"));

        let stubborn_script = r#"import json, signal, sys, time
signal.signal(signal.SIGTERM, signal.SIG_IGN)
def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()
for line in sys.stdin:
    msg = json.loads(line)
    m = msg.get("method")
    if m == "initialize":
        emit({"id": msg["id"], "result": {}})
    elif m == "thread/start":
        emit({"id": msg["id"], "result": {"threadId": "stub-thr"}})
        break
while True:
    time.sleep(1)
"#;
        let stubborn_exe = write_fake_codex(&root, stubborn_script);
        let stubborn = CodexAdapter::new()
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
    fn parses_codex_models_and_token_usage() {
        let models = parse_codex_models(&json!({
            "data": [
                { "id": "gpt-5", "displayName": "GPT-5" },
                { "model": "gpt-5-mini", "name": "GPT-5 Mini" },
                { "id": "gpt-5", "displayName": "Dup" }
            ]
        }));
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].id, "gpt-5");
        assert_eq!(models[0].label.as_deref(), Some("GPT-5"));
        assert_eq!(models[1].id, "gpt-5-mini");

        let usage = parse_codex_token_usage(&json!({
            "tokenUsage": {
                "last": { "totalTokens": 4500, "inputTokens": 4000, "outputTokens": 500 },
                "total": { "totalTokens": 9000, "inputTokens": 8000, "outputTokens": 1000 },
                "modelContextWindow": 128000
            }
        }))
        .unwrap();
        assert_eq!(usage.used_tokens, Some(4500));
        assert_eq!(usage.context_window, Some(128000));
        assert_eq!(usage.input_tokens, Some(8000));
        assert_eq!(usage.output_tokens, Some(1000));
    }
}
