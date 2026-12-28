use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

#[cfg(not(any(target_os = "android", target_os = "ios")))]
use ledger_app_core::api_server::ApiServerStatus;
use ledger_app_core::gates::check_command_gate;
use ledger_app_core::ledger_infra::error::{AppError, Result as AppResult};
use ledger_app_core::ledger_infra::events::{EventSink, SignalEmitter};
use ledger_app_core::ledger_infra::signals::WriteOp;
use ledger_app_core::ledger_market_sync::{
    BackfillProgressEmitter, FX_SYNC_PROGRESS, FxProgressEmitter, FxSyncProgress,
    HISTORY_BACKFILL_PROGRESS, INSTRUMENT_SYNC_PROGRESS, ProgressEmitter, SyncProgress,
};
use ledger_app_core::read_entry::{read_entry, read_entry_on_write};
use ledger_app_core::runtime::AppRuntime;
use ledger_app_core::rusqlite::Connection;
use ledger_app_core::write_entry::{Outcome, write_entry};
use nsh_core::JsonValue;
use nsh_core::prelude::JsError;
use serde::Serialize;
use serde::de::DeserializeOwned;
use tokio::sync::Notify;

const EVENT_BUFFER_CAPACITY: usize = 256;

#[derive(Debug, Clone, Serialize)]
pub struct NativeEvent {
    pub seq: u64,
    pub event: &'static str,
    pub payload: JsonValue,
}

#[derive(Debug, Clone, Serialize)]
pub struct EventBatch {
    pub seq: u64,
    pub events: Vec<NativeEvent>,
}

pub struct NativeEventBus {
    next_seq: AtomicU64,
    buffer: Mutex<VecDeque<NativeEvent>>,
    notify: Notify,
}

impl Default for NativeEventBus {
    fn default() -> Self {
        Self::new()
    }
}

impl NativeEventBus {
    pub fn new() -> Self {
        Self {
            next_seq: AtomicU64::new(0),
            buffer: Mutex::new(VecDeque::with_capacity(EVENT_BUFFER_CAPACITY)),
            notify: Notify::new(),
        }
    }

    pub fn push(&self, event: &'static str, payload: JsonValue) -> u64 {
        let seq = self.next_seq.fetch_add(1, Ordering::SeqCst) + 1;
        let mut buf = self.buffer.lock().unwrap_or_else(|e| e.into_inner());
        if buf.len() >= EVENT_BUFFER_CAPACITY {
            buf.pop_front();
        }
        buf.push_back(NativeEvent {
            seq,
            event,
            payload,
        });
        drop(buf);
        self.notify.notify_waiters();
        seq
    }

    pub fn latest_seq(&self) -> u64 {
        self.next_seq.load(Ordering::SeqCst)
    }

    pub fn events_after(&self, after_seq: u64) -> EventBatch {
        let buf = self.buffer.lock().unwrap_or_else(|e| e.into_inner());
        let events: Vec<NativeEvent> = buf.iter().filter(|e| e.seq > after_seq).cloned().collect();
        let seq = buf
            .back()
            .map(|e| e.seq)
            .unwrap_or_else(|| self.latest_seq());
        EventBatch { seq, events }
    }

    pub async fn wait_events_after(&self, after_seq: u64, timeout_ms: u64) -> EventBatch {
        let immediate = self.events_after(after_seq);
        if !immediate.events.is_empty() {
            return immediate;
        }
        let notified = self.notify.notified();
        let recheck = self.events_after(after_seq);
        if !recheck.events.is_empty() {
            return recheck;
        }
        let wait = std::time::Duration::from_millis(timeout_ms.min(60_000));
        let _ = tokio::time::timeout(wait, notified).await;
        self.events_after(after_seq)
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    pub fn push_api_server_status(&self, status: ApiServerStatus) {
        let payload = serde_json::to_value(status).unwrap_or(JsonValue::Null);
        self.push("ledger:api-server-status", payload);
    }
}

impl SignalEmitter for NativeEventBus {
    fn post(&self, event: &'static str) {
        self.push(event, JsonValue::Null);
    }
}

impl EventSink for NativeEventBus {
    fn emit_usize(&self, event: &'static str, value: usize) {
        self.push(event, serde_json::json!(value));
    }
}

impl ProgressEmitter for NativeEventBus {
    fn emit_progress(&self, progress: SyncProgress) {
        let payload = serde_json::to_value(progress).unwrap_or(JsonValue::Null);
        self.push(INSTRUMENT_SYNC_PROGRESS, payload);
    }
}

impl BackfillProgressEmitter for NativeEventBus {
    fn emit_backfill_progress(&self, progress: SyncProgress) {
        let payload = serde_json::to_value(progress).unwrap_or(JsonValue::Null);
        self.push(HISTORY_BACKFILL_PROGRESS, payload);
    }
}

impl FxProgressEmitter for NativeEventBus {
    fn emit_fx_progress(&self, progress: FxSyncProgress) {
        let payload = serde_json::to_value(progress).unwrap_or(JsonValue::Null);
        self.push(FX_SYNC_PROGRESS, payload);
    }
}

static EVENT_BUS: OnceLock<Arc<NativeEventBus>> = OnceLock::new();
static RUNTIME: OnceLock<Arc<AppRuntime>> = OnceLock::new();

pub fn event_bus() -> Arc<NativeEventBus> {
    Arc::clone(EVENT_BUS.get_or_init(|| Arc::new(NativeEventBus::new())))
}

pub fn set_runtime(rt: Arc<AppRuntime>) -> Result<(), AppError> {
    if RUNTIME.get().is_some() {
        return Ok(());
    }
    let _ = RUNTIME.set(rt);
    Ok(())
}

pub fn runtime() -> AppResult<Arc<AppRuntime>> {
    RUNTIME.get().cloned().ok_or_else(|| {
        AppError::coded(
            "runtime.not-initialized",
            "原生后端尚未初始化，请先调用 bootstrap",
        )
    })
}

pub fn try_runtime() -> Option<Arc<AppRuntime>> {
    RUNTIME.get().cloned()
}

pub fn to_js_error(err: AppError) -> JsError {
    let (kind, message, code, params) = err.parts();
    let mut js = JsError::Error(message.to_owned()).with("kind", kind);
    if let Some(code) = code {
        js = js.with_code(code);
    }
    if let Some(params) = params {
        js = js.with("params", serde_json::json!(params));
    }
    js
}

pub fn from_json<T: DeserializeOwned>(value: JsonValue) -> AppResult<T> {
    serde_json::from_value(value).map_err(|e| AppError::Invalid(format!("参数解析失败: {e}")))
}

pub fn from_opt_json<T: DeserializeOwned + Default>(value: Option<JsonValue>) -> AppResult<T> {
    match value {
        None | Some(JsonValue::Null) => Ok(T::default()),
        Some(v) => from_json(v),
    }
}

pub fn to_json<T: Serialize>(value: T) -> AppResult<JsonValue> {
    serde_json::to_value(value).map_err(AppError::from)
}

pub fn check_gate(cmd: &str) -> AppResult<Arc<AppRuntime>> {
    let rt = runtime()?;
    check_command_gate(cmd, &rt.gate, &rt.boot_gate)?;
    Ok(rt)
}

pub fn finish_json<T: Serialize>(res: AppResult<T>) -> Result<JsonValue, JsError> {
    res.and_then(to_json).map_err(to_js_error)
}

pub fn finish_unit(res: AppResult<()>) -> Result<(), JsError> {
    res.map_err(to_js_error)
}

pub fn finish_string(res: AppResult<String>) -> Result<String, JsError> {
    res.map_err(to_js_error)
}

pub async fn gated_read<T, F>(span: &'static str, f: F) -> Result<JsonValue, JsError>
where
    T: Serialize + Send + 'static,
    F: FnOnce(&Connection) -> AppResult<T> + Send + 'static,
{
    let rt = check_gate(span).map_err(to_js_error)?;
    let handle = rt.read_handle().map_err(to_js_error)?;
    finish_json(read_entry(span, handle, f).await)
}

pub async fn gated_read_on_write<T, F>(span: &'static str, f: F) -> Result<JsonValue, JsError>
where
    T: Serialize + Send + 'static,
    F: FnOnce(&Connection) -> AppResult<T> + Send + 'static,
{
    let rt = check_gate(span).map_err(to_js_error)?;
    let handle = rt.write_handle().map_err(to_js_error)?;
    finish_json(read_entry_on_write(span, handle, f).await)
}

pub async fn gated_write<T, F>(span: &'static str, op: WriteOp, f: F) -> Result<JsonValue, JsError>
where
    T: Serialize + Send + 'static,
    F: FnOnce(&Connection) -> AppResult<Outcome<T>> + Send + 'static,
{
    let rt = check_gate(span).map_err(to_js_error)?;
    let handle = rt.write_handle().map_err(to_js_error)?;
    let emitter: Arc<dyn SignalEmitter> = rt.emitter.clone();
    finish_json(write_entry(span, handle, Some(emitter.as_ref()), op, f).await)
}

pub async fn gated_write_unit<F>(span: &'static str, op: WriteOp, f: F) -> Result<(), JsError>
where
    F: FnOnce(&Connection) -> AppResult<Outcome<()>> + Send + 'static,
{
    let rt = check_gate(span).map_err(to_js_error)?;
    let handle = rt.write_handle().map_err(to_js_error)?;
    let emitter: Arc<dyn SignalEmitter> = rt.emitter.clone();
    finish_unit(write_entry(span, handle, Some(emitter.as_ref()), op, f).await)
}

pub async fn gated_write_string<F>(span: &'static str, op: WriteOp, f: F) -> Result<String, JsError>
where
    F: FnOnce(&Connection) -> AppResult<Outcome<String>> + Send + 'static,
{
    let rt = check_gate(span).map_err(to_js_error)?;
    let handle = rt.write_handle().map_err(to_js_error)?;
    let emitter: Arc<dyn SignalEmitter> = rt.emitter.clone();
    finish_string(write_entry(span, handle, Some(emitter.as_ref()), op, f).await)
}
