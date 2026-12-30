use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use ledger_infra::error::{AppError, Result};

use crate::agent::adapter::{AgentAdapter, AgentSessionHandle};
use crate::agent::env::{AgentPromptContext, build_agent_env, build_system_prompt};
use crate::agent::probe::probe_provider;
use crate::agent::sandbox::SessionSandbox;
use crate::agent::session_store::SessionStore;
use crate::agent::types::{
    AgentAttachment, AgentAvailability, AgentEvent, AgentEventSink, AgentProvider,
    AgentThinkingOption, ApprovalMode, LaunchSessionRequest, PermissionDecision,
    ProviderModelCatalog, ProviderStatus, SendTurnRequest,
};

#[derive(Debug, Clone)]
pub struct StartSessionParams {
    pub book_fingerprint: String,
    pub session_id: String,
    pub provider: AgentProvider,
    pub db_dir: PathBuf,
    pub api_url: String,
    pub session_token: String,
    pub book_label: Option<String>,
    pub initial_attachments: Vec<AgentAttachment>,
}

struct RedactingEventSink {
    inner: Arc<dyn AgentEventSink>,
    secrets: Vec<String>,
}

impl AgentEventSink for RedactingEventSink {
    fn emit(&self, event: AgentEvent) {
        let refs: Vec<&str> = self.secrets.iter().map(String::as_str).collect();
        self.inner.emit(event.redacted(&refs));
    }
}

pub struct AgentManager {
    adapters: RwLock<BTreeMap<AgentProvider, Arc<dyn AgentAdapter>>>,
    active_sessions: RwLock<BTreeMap<String, Arc<dyn AgentSessionHandle>>>,
    overrides: RwLock<BTreeMap<AgentProvider, PathBuf>>,
    session_store: Arc<SessionStore>,
    sandbox: Arc<SessionSandbox>,
}

impl AgentManager {
    pub fn new(session_store: Arc<SessionStore>, sandbox: Arc<SessionSandbox>) -> Self {
        Self {
            adapters: RwLock::new(BTreeMap::new()),
            active_sessions: RwLock::new(BTreeMap::new()),
            overrides: RwLock::new(BTreeMap::new()),
            session_store,
            sandbox,
        }
    }

    pub fn register_adapter(&self, adapter: Arc<dyn AgentAdapter>) {
        let mut guard = self.adapters.write().unwrap_or_else(|e| e.into_inner());
        guard.insert(adapter.provider(), adapter);
    }

    pub fn adapter(&self, provider: AgentProvider) -> Result<Arc<dyn AgentAdapter>> {
        let guard = self.adapters.read().unwrap_or_else(|e| e.into_inner());
        guard.get(&provider).cloned().ok_or_else(|| {
            AppError::codedp(
                "agent.adapter-not-registered",
                format!("未注册 Provider 适配器: {provider}"),
                &[provider.as_str()],
            )
        })
    }

    pub fn set_executable_override(&self, provider: AgentProvider, path: Option<PathBuf>) {
        let mut guard = self.overrides.write().unwrap_or_else(|e| e.into_inner());
        match path {
            Some(p) if !p.as_os_str().is_empty() => {
                guard.insert(provider, p);
            }
            _ => {
                guard.remove(&provider);
            }
        }
    }

    pub fn executable_override(&self, provider: AgentProvider) -> Option<PathBuf> {
        let guard = self.overrides.read().unwrap_or_else(|e| e.into_inner());
        guard.get(&provider).cloned()
    }

    pub async fn probe(&self, provider: AgentProvider) -> ProviderStatus {
        let custom = self.executable_override(provider);
        let registered = {
            let guard = self.adapters.read().unwrap_or_else(|e| e.into_inner());
            guard.get(&provider).cloned()
        };
        match registered {
            Some(adapter) => adapter.probe(custom.as_deref()).await,
            None => probe_provider(provider, custom.as_deref()),
        }
    }

    pub async fn probe_all(&self) -> Vec<ProviderStatus> {
        let mut statuses = Vec::with_capacity(AgentProvider::ALL.len());
        for provider in AgentProvider::ALL {
            statuses.push(self.probe(provider).await);
        }
        statuses
    }

    pub fn session_store(&self) -> &SessionStore {
        &self.session_store
    }

    pub fn sandbox(&self) -> &SessionSandbox {
        &self.sandbox
    }

    pub fn active_session_ids(&self) -> Vec<String> {
        let mut guard = self
            .active_sessions
            .write()
            .unwrap_or_else(|e| e.into_inner());
        guard.retain(|_, handle| handle.is_alive());
        guard.keys().cloned().collect()
    }

    pub fn has_active_sessions(&self) -> bool {
        !self.active_session_ids().is_empty()
    }

    pub async fn start_or_resume_session(
        &self,
        params: StartSessionParams,
        sink: Arc<dyn AgentEventSink>,
    ) -> Result<Arc<dyn AgentSessionHandle>> {
        self.start_or_resume_session_with_sandbox(&self.sandbox, params, sink)
            .await
    }

    pub async fn start_or_resume_session_with_sandbox(
        &self,
        sandbox: &SessionSandbox,
        params: StartSessionParams,
        sink: Arc<dyn AgentEventSink>,
    ) -> Result<Arc<dyn AgentSessionHandle>> {
        let record = self.session_store.ensure_provider_match(
            &params.book_fingerprint,
            &params.session_id,
            params.provider,
        )?;
        {
            let mut active = self
                .active_sessions
                .write()
                .unwrap_or_else(|e| e.into_inner());
            if let Some(existing) = active.get(&params.session_id) {
                if existing.is_alive() {
                    return Err(AppError::codedp(
                        "agent.session-already-active",
                        format!("会话已在运行中: {}", params.session_id),
                        &[params.session_id.as_str()],
                    ));
                }
                active.remove(&params.session_id);
            }
        }
        let adapter = self.adapter(record.provider)?;
        let custom = self.executable_override(record.provider);
        let status = adapter.probe(custom.as_deref()).await;
        let executable_path = match status.availability {
            AgentAvailability::Available => status.executable_path.ok_or_else(|| {
                AppError::codedp(
                    "agent.provider-unavailable",
                    format!("Provider 可执行文件路径缺失: {}", record.provider),
                    &[record.provider.as_str()],
                )
            })?,
            AgentAvailability::NotLoggedIn => {
                return Err(AppError::codedp(
                    "agent.provider-not-logged-in",
                    format!("Provider 尚未登录: {}", record.provider),
                    &[record.provider.as_str()],
                ));
            }
            AgentAvailability::Missing => {
                return Err(AppError::codedp(
                    "agent.provider-unavailable",
                    format!("Provider 不可用: {}", record.provider),
                    &[record.provider.as_str()],
                ));
            }
        };
        let prepared = sandbox.prepare_session_dirs(&params.session_id, &params.db_dir)?;
        let env = build_agent_env(&params.api_url, &params.session_token)?;
        let system_prompt = build_system_prompt(&AgentPromptContext {
            attachments: params.initial_attachments,
            book_label: params.book_label,
        });
        let wrapped_sink: Arc<dyn AgentEventSink> = Arc::new(RedactingEventSink {
            inner: sink,
            secrets: vec![params.session_token],
        });
        let launch_req = LaunchSessionRequest {
            session_id: params.session_id.clone(),
            provider: record.provider,
            native_session_id: record.native_session_id,
            cwd: prepared.cwd,
            executable_path,
            env,
            system_prompt,
            model: record.model,
            thinking_level: record.thinking_level,
            approval_mode: ApprovalMode::AutoAllowSession,
        };
        let handle = adapter.start_session(launch_req, wrapped_sink).await?;
        let mut active = self
            .active_sessions
            .write()
            .unwrap_or_else(|e| e.into_inner());
        active.insert(params.session_id, Arc::clone(&handle));
        Ok(handle)
    }

    pub async fn send_turn(
        &self,
        session_id: &str,
        message: String,
        attachments: Vec<AgentAttachment>,
    ) -> Result<()> {
        let handle = self.active_handle(session_id)?;
        handle
            .send_turn(SendTurnRequest {
                session_id: session_id.to_string(),
                message,
                attachments,
            })
            .await
    }

    pub async fn set_model(
        &self,
        book_fingerprint: &str,
        session_id: &str,
        model: String,
    ) -> Result<()> {
        let handle = self.active_handle(session_id)?;
        handle.set_model(&model).await?;
        self.session_store
            .update_model(book_fingerprint, session_id, Some(model))?;
        Ok(())
    }

    pub async fn set_thinking_level(
        &self,
        book_fingerprint: &str,
        session_id: &str,
        thinking_level: Option<String>,
    ) -> Result<bool> {
        let normalized = thinking_level
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        self.session_store.update_thinking_level(
            book_fingerprint,
            session_id,
            normalized.clone(),
        )?;
        let handle = {
            let mut active = self
                .active_sessions
                .write()
                .unwrap_or_else(|e| e.into_inner());
            match active.get(session_id) {
                Some(h) if h.is_alive() => Some(Arc::clone(h)),
                Some(_) => {
                    active.remove(session_id);
                    None
                }
                None => None,
            }
        };
        let Some(handle) = handle else {
            return Ok(false);
        };
        match handle.set_thinking_level(normalized.as_deref()).await {
            Ok(()) => Ok(true),
            Err(err) if err.is_code("agent.thinking-switch-unsupported") => Ok(false),
            Err(err) => Err(err),
        }
    }

    pub fn default_thinking_options(&self, provider: AgentProvider) -> Vec<AgentThinkingOption> {
        let guard = self.adapters.read().unwrap_or_else(|e| e.into_inner());
        guard
            .get(&provider)
            .map(|a| a.default_thinking_options())
            .unwrap_or_default()
    }

    pub async fn probe_models(&self, provider: AgentProvider) -> Result<ProviderModelCatalog> {
        let adapter = self.adapter(provider)?;
        let custom = self.executable_override(provider);
        let status = adapter.probe(custom.as_deref()).await;
        let executable_path = match status.availability {
            AgentAvailability::Available => status.executable_path.ok_or_else(|| {
                AppError::codedp(
                    "agent.provider-unavailable",
                    format!("AI 工具可执行文件路径缺失: {provider}"),
                    &[provider.as_str()],
                )
            })?,
            AgentAvailability::NotLoggedIn => {
                return Err(AppError::codedp(
                    "agent.provider-not-logged-in",
                    format!("AI 工具尚未登录: {provider}"),
                    &[provider.as_str()],
                ));
            }
            AgentAvailability::Missing => {
                return Err(AppError::codedp(
                    "agent.provider-unavailable",
                    format!("AI 工具不可用: {provider}"),
                    &[provider.as_str()],
                ));
            }
        };

        let probe_id = format!("probe-{}", uuid::Uuid::now_v7());
        let probe_dir = std::env::temp_dir().join(format!("ledger-agent-probe-{probe_id}"));
        std::fs::create_dir_all(&probe_dir)?;

        let catalog = Arc::new(std::sync::Mutex::new(ProviderModelCatalog::default()));
        let notify = Arc::new(tokio::sync::Notify::new());

        struct CatalogSink {
            catalog: Arc<std::sync::Mutex<ProviderModelCatalog>>,
            notify: Arc<tokio::sync::Notify>,
        }

        impl AgentEventSink for CatalogSink {
            fn emit(&self, event: AgentEvent) {
                if let AgentEvent::SessionMeta { meta, .. } = event {
                    let mut guard = self.catalog.lock().unwrap_or_else(|e| e.into_inner());
                    if !meta.available_models.is_empty() {
                        guard.models = meta.available_models;
                    }
                    if !meta.thinking_options.is_empty() {
                        guard.thinking_options = meta.thinking_options;
                    }
                    if meta.thinking_level.is_some() {
                        guard.default_thinking_level = meta.thinking_level;
                    }
                    if !guard.models.is_empty() {
                        self.notify.notify_waiters();
                    }
                }
            }
        }

        let sink: Arc<dyn AgentEventSink> = Arc::new(CatalogSink {
            catalog: Arc::clone(&catalog),
            notify: Arc::clone(&notify),
        });
        let req = LaunchSessionRequest {
            session_id: probe_id,
            provider,
            native_session_id: None,
            cwd: probe_dir.clone(),
            executable_path,
            env: Vec::new(),
            system_prompt: String::new(),
            model: None,
            thinking_level: None,
            approval_mode: ApprovalMode::AutoAllowSession,
        };
        let handle = adapter.start_session(req, sink).await;
        match handle {
            Ok(handle) => {
                let already_has_models = !catalog
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .models
                    .is_empty();
                if !already_has_models {
                    let _ = tokio::time::timeout(Duration::from_secs(3), notify.notified()).await;
                }
                let _ = handle.shutdown(Duration::from_millis(500)).await;
            }
            Err(err) => {
                let _ = std::fs::remove_dir_all(&probe_dir);
                return Err(err);
            }
        }
        let _ = std::fs::remove_dir_all(&probe_dir);

        let mut result = catalog.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if result.thinking_options.is_empty() {
            result.thinking_options = adapter.default_thinking_options();
        }
        Ok(result)
    }

    pub async fn respond_permission(
        &self,
        session_id: &str,
        request_id: &str,
        decision: PermissionDecision,
    ) -> Result<()> {
        let handle = self.active_handle(session_id)?;
        handle.respond_permission(request_id, decision).await
    }

    pub async fn cancel_turn(&self, session_id: &str) -> Result<()> {
        let handle = self.active_handle(session_id)?;
        handle.cancel_turn().await
    }

    pub async fn stop_session(&self, session_id: &str, grace_timeout: Duration) -> Result<()> {
        let handle = {
            let mut active = self
                .active_sessions
                .write()
                .unwrap_or_else(|e| e.into_inner());
            active.remove(session_id)
        }
        .ok_or_else(|| session_not_active(session_id))?;
        handle.shutdown(grace_timeout).await
    }

    pub async fn stop_all_sessions(&self, grace_timeout: Duration) -> Vec<(String, AppError)> {
        let drained: Vec<(String, Arc<dyn AgentSessionHandle>)> = {
            let mut active = self
                .active_sessions
                .write()
                .unwrap_or_else(|e| e.into_inner());
            std::mem::take(&mut *active).into_iter().collect()
        };
        let mut tasks = tokio::task::JoinSet::new();
        for (session_id, handle) in drained {
            tasks.spawn(async move {
                let result = handle.shutdown(grace_timeout).await;
                (session_id, result)
            });
        }
        let mut errors = Vec::new();
        while let Some(joined) = tasks.join_next().await {
            match joined {
                Ok((session_id, Err(err))) => errors.push((session_id, err)),
                Ok((_, Ok(()))) => {}
                Err(join_err) => {
                    let msg = join_err.to_string();
                    errors.push((
                        String::new(),
                        AppError::codedp(
                            "agent.shutdown-failed",
                            format!("等待 Agent 会话终止任务失败: {msg}"),
                            &[msg.as_str()],
                        ),
                    ));
                }
            }
        }
        errors
    }

    fn active_handle(&self, session_id: &str) -> Result<Arc<dyn AgentSessionHandle>> {
        let mut active = self
            .active_sessions
            .write()
            .unwrap_or_else(|e| e.into_inner());
        match active.get(session_id) {
            Some(handle) if handle.is_alive() => Ok(Arc::clone(handle)),
            Some(_) => {
                active.remove(session_id);
                Err(session_not_active(session_id))
            }
            None => Err(session_not_active(session_id)),
        }
    }
}

fn session_not_active(session_id: &str) -> AppError {
    AppError::codedp_not_found(
        "agent.session-not-active",
        format!("会话未在运行中: {session_id}"),
        &[session_id],
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::adapter::BoxFuture;
    use crate::agent::env::{ENV_LEDGER_API_TOKEN, ENV_LEDGER_API_URL};
    use crate::agent::session_store::CreateSessionInput;
    use crate::agent::types::{
        AgentAvailability, AgentEvent, ApprovalMode, DoneReason, ExecutableSource,
        LaunchSessionRequest, MessageChannel, SendTurnRequest,
    };
    use crate::redact::REDACTED;
    use std::fs;
    use std::path::Path;
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicBool, Ordering};
    use uuid::Uuid;

    struct FakeHandle {
        session_id: String,
        provider: AgentProvider,
        alive: AtomicBool,
        cancelled: AtomicBool,
        shutdown_called: AtomicBool,
        model: Mutex<Option<String>>,
        turns: Mutex<Vec<String>>,
        sink: Arc<dyn AgentEventSink>,
    }

    impl AgentSessionHandle for FakeHandle {
        fn session_id(&self) -> &str {
            &self.session_id
        }

        fn provider(&self) -> AgentProvider {
            self.provider
        }

        fn native_session_id(&self) -> Option<String> {
            Some("fake-native-1".into())
        }

        fn send_turn(&self, req: SendTurnRequest) -> BoxFuture<'_, Result<()>> {
            let message = req.message;
            let session_id = req.session_id;
            Box::pin(async move {
                self.turns.lock().unwrap().push(message.clone());
                self.sink.emit(AgentEvent::MessageDelta {
                    session_id,
                    text: format!("echo Bearer leaked_from_cli: {message}"),
                    channel: MessageChannel::Assistant,
                });
                Ok(())
            })
        }

        fn set_model(&self, model: &str) -> BoxFuture<'_, Result<()>> {
            let model = model.to_string();
            Box::pin(async move {
                *self.model.lock().unwrap() = Some(model);
                Ok(())
            })
        }

        fn cancel_turn(&self) -> BoxFuture<'_, Result<()>> {
            Box::pin(async move {
                self.cancelled.store(true, Ordering::SeqCst);
                self.sink.emit(AgentEvent::Done {
                    session_id: self.session_id.clone(),
                    reason: DoneReason::Cancelled,
                });
                Ok(())
            })
        }

        fn shutdown(&self, _grace_timeout: Duration) -> BoxFuture<'_, Result<()>> {
            Box::pin(async move {
                self.shutdown_called.store(true, Ordering::SeqCst);
                self.alive.store(false, Ordering::SeqCst);
                Ok(())
            })
        }

        fn is_alive(&self) -> bool {
            self.alive.load(Ordering::SeqCst)
        }
    }

    struct FakeAdapter {
        provider: AgentProvider,
        executable: PathBuf,
        launched: Mutex<Vec<LaunchSessionRequest>>,
        handles: Mutex<Vec<Arc<FakeHandle>>>,
    }

    impl AgentAdapter for FakeAdapter {
        fn provider(&self) -> AgentProvider {
            self.provider
        }

        fn probe(&self, custom_path: Option<&Path>) -> BoxFuture<'_, ProviderStatus> {
            let provider = self.provider;
            let exe = custom_path
                .map(Path::to_path_buf)
                .unwrap_or_else(|| self.executable.clone());
            Box::pin(async move {
                ProviderStatus {
                    provider,
                    availability: AgentAvailability::Available,
                    executable_path: Some(exe),
                    source: Some(ExecutableSource::Custom),
                    auth_hint: None,
                    version: Some("1.0.0".into()),
                    detail: None,
                }
            })
        }

        fn supports_model_switch(&self) -> bool {
            true
        }

        fn start_session(
            &self,
            req: LaunchSessionRequest,
            sink: Arc<dyn AgentEventSink>,
        ) -> BoxFuture<'_, Result<Arc<dyn AgentSessionHandle>>> {
            Box::pin(async move {
                let handle = Arc::new(FakeHandle {
                    session_id: req.session_id.clone(),
                    provider: req.provider,
                    alive: AtomicBool::new(true),
                    cancelled: AtomicBool::new(false),
                    shutdown_called: AtomicBool::new(false),
                    model: Mutex::new(req.model.clone()),
                    turns: Mutex::new(Vec::new()),
                    sink,
                });
                self.launched.lock().unwrap().push(req);
                self.handles.lock().unwrap().push(Arc::clone(&handle));
                Ok(handle as Arc<dyn AgentSessionHandle>)
            })
        }
    }

    struct CollectSink(Mutex<Vec<AgentEvent>>);

    impl AgentEventSink for CollectSink {
        fn emit(&self, event: AgentEvent) {
            self.0.lock().unwrap().push(event);
        }
    }

    fn setup(label: &str) -> (PathBuf, PathBuf, Arc<SessionStore>, Arc<SessionSandbox>) {
        let root =
            std::env::temp_dir().join(format!("ledger-agent-mgr-{label}-{}", Uuid::now_v7()));
        let app_dir = root.join("app-data");
        let db_dir = root.join("book-db");
        fs::create_dir_all(&app_dir).unwrap();
        fs::create_dir_all(&db_dir).unwrap();
        let store = Arc::new(SessionStore::new(&app_dir));
        let sandbox = Arc::new(SessionSandbox::new(&app_dir));
        (root, db_dir, store, sandbox)
    }

    #[tokio::test]
    async fn dispatches_adapter_redacts_events_and_manages_lifecycle() {
        let (root, db_dir, store, sandbox) = setup("lifecycle");
        let manager = AgentManager::new(Arc::clone(&store), Arc::clone(&sandbox));
        let adapter = Arc::new(FakeAdapter {
            provider: AgentProvider::Pi,
            executable: root.join("fake-pi"),
            launched: Mutex::new(Vec::new()),
            handles: Mutex::new(Vec::new()),
        });
        manager.register_adapter(Arc::clone(&adapter) as Arc<dyn AgentAdapter>);

        let record = store
            .create(CreateSessionInput {
                book_fingerprint: "fp-1".into(),
                provider: AgentProvider::Pi,
                title: "测试会话".into(),
                model: Some("default-model".into()),
                thinking_level: None,
                approval_mode: ApprovalMode::AutoAllowSession,
            })
            .unwrap();

        let mismatch_err = manager
            .start_or_resume_session(
                StartSessionParams {
                    book_fingerprint: "fp-1".into(),
                    session_id: record.id.clone(),
                    provider: AgentProvider::Codex,
                    db_dir: db_dir.clone(),
                    api_url: "http://127.0.0.1:9527".into(),
                    session_token: "tok_secret_xyz".into(),
                    book_label: Some("主账本".into()),
                    initial_attachments: Vec::new(),
                },
                Arc::new(CollectSink(Mutex::new(Vec::new()))),
            )
            .await
            .err()
            .unwrap();
        assert!(mismatch_err.is_code("agent.provider-mismatch"));

        let sink = Arc::new(CollectSink(Mutex::new(Vec::new())));
        let _handle = manager
            .start_or_resume_session(
                StartSessionParams {
                    book_fingerprint: "fp-1".into(),
                    session_id: record.id.clone(),
                    provider: AgentProvider::Pi,
                    db_dir: db_dir.clone(),
                    api_url: "http://127.0.0.1:9527".into(),
                    session_token: "tok_secret_xyz".into(),
                    book_label: Some("主账本".into()),
                    initial_attachments: Vec::new(),
                },
                Arc::clone(&sink) as Arc<dyn AgentEventSink>,
            )
            .await
            .unwrap();

        assert!(manager.has_active_sessions());
        assert_eq!(manager.active_session_ids(), vec![record.id.clone()]);

        let launched = adapter.launched.lock().unwrap()[0].clone();
        assert!(launched.cwd.is_dir());
        assert!(!launched.cwd.starts_with(&db_dir));
        assert!(!launched.system_prompt.contains("tok_secret_xyz"));
        assert!(launched.env.contains(&(
            ENV_LEDGER_API_URL.to_string(),
            "http://127.0.0.1:9527".to_string()
        )));
        assert!(launched.env.contains(&(
            ENV_LEDGER_API_TOKEN.to_string(),
            "tok_secret_xyz".to_string()
        )));

        manager
            .send_turn(&record.id, "hello tok_secret_xyz".into(), Vec::new())
            .await
            .unwrap();

        {
            let emitted = sink.0.lock().unwrap();
            let serialized = serde_json::to_string(&*emitted).unwrap();
            assert!(!serialized.contains("tok_secret_xyz"));
            assert!(!serialized.contains("leaked_from_cli"));
            assert!(serialized.contains(REDACTED));
        }

        manager
            .set_model("fp-1", &record.id, "next-model".into())
            .await
            .unwrap();
        assert_eq!(
            store
                .get("fp-1", &record.id)
                .unwrap()
                .unwrap()
                .model
                .as_deref(),
            Some("next-model")
        );

        manager.cancel_turn(&record.id).await.unwrap();
        assert!(
            adapter.handles.lock().unwrap()[0]
                .cancelled
                .load(Ordering::SeqCst)
        );

        let errors = manager.stop_all_sessions(Duration::from_millis(50)).await;
        assert!(errors.is_empty());
        assert!(!manager.has_active_sessions());
        assert!(
            adapter.handles.lock().unwrap()[0]
                .shutdown_called
                .load(Ordering::SeqCst)
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn rejects_sandbox_overlap_and_duplicate_active_session() {
        let (root, _db_dir, _store, _sandbox) = setup("overlap");
        let app_and_db = root.join("same-dir");
        fs::create_dir_all(&app_and_db).unwrap();
        let store = Arc::new(SessionStore::new(&app_and_db));
        let sandbox = Arc::new(SessionSandbox::new(&app_and_db));
        let manager = AgentManager::new(Arc::clone(&store), Arc::clone(&sandbox));
        let adapter = Arc::new(FakeAdapter {
            provider: AgentProvider::Dsh,
            executable: root.join("fake-dsh"),
            launched: Mutex::new(Vec::new()),
            handles: Mutex::new(Vec::new()),
        });
        manager.register_adapter(adapter);

        let record = store
            .create(CreateSessionInput {
                book_fingerprint: "fp-1".into(),
                provider: AgentProvider::Dsh,
                title: "冲突测试".into(),
                model: None,
                thinking_level: None,
                approval_mode: ApprovalMode::AutoAllowSession,
            })
            .unwrap();

        let err = manager
            .start_or_resume_session(
                StartSessionParams {
                    book_fingerprint: "fp-1".into(),
                    session_id: record.id.clone(),
                    provider: AgentProvider::Dsh,
                    db_dir: app_and_db,
                    api_url: "http://127.0.0.1:9527".into(),
                    session_token: "tok".into(),
                    book_label: None,
                    initial_attachments: Vec::new(),
                },
                Arc::new(CollectSink(Mutex::new(Vec::new()))),
            )
            .await
            .err()
            .unwrap();
        assert!(err.is_code("agent.sandbox-violation"));

        let safe_app = root.join("safe-app");
        let safe_db = root.join("safe-db");
        fs::create_dir_all(&safe_app).unwrap();
        fs::create_dir_all(&safe_db).unwrap();
        let safe_store = Arc::new(SessionStore::new(&safe_app));
        let safe_sandbox = Arc::new(SessionSandbox::new(&safe_app));
        let safe_mgr = AgentManager::new(Arc::clone(&safe_store), Arc::clone(&safe_sandbox));
        let custom_bin = root.join("custom-dsh");
        safe_mgr.set_executable_override(AgentProvider::Dsh, Some(custom_bin.clone()));
        let safe_adapter = Arc::new(FakeAdapter {
            provider: AgentProvider::Dsh,
            executable: root.join("default-dsh"),
            launched: Mutex::new(Vec::new()),
            handles: Mutex::new(Vec::new()),
        });
        safe_mgr.register_adapter(Arc::clone(&safe_adapter) as Arc<dyn AgentAdapter>);

        let probed = safe_mgr.probe(AgentProvider::Dsh).await;
        assert_eq!(probed.executable_path, Some(custom_bin));

        let safe_rec = safe_store
            .create(CreateSessionInput {
                book_fingerprint: "fp-1".into(),
                provider: AgentProvider::Dsh,
                title: "重入测试".into(),
                model: None,
                thinking_level: None,
                approval_mode: ApprovalMode::AutoAllowSession,
            })
            .unwrap();
        safe_mgr
            .start_or_resume_session(
                StartSessionParams {
                    book_fingerprint: "fp-1".into(),
                    session_id: safe_rec.id.clone(),
                    provider: AgentProvider::Dsh,
                    db_dir: safe_db.clone(),
                    api_url: "http://127.0.0.1:9527".into(),
                    session_token: "tok".into(),
                    book_label: None,
                    initial_attachments: Vec::new(),
                },
                Arc::new(CollectSink(Mutex::new(Vec::new()))),
            )
            .await
            .unwrap();

        let dup_err = safe_mgr
            .start_or_resume_session(
                StartSessionParams {
                    book_fingerprint: "fp-1".into(),
                    session_id: safe_rec.id.clone(),
                    provider: AgentProvider::Dsh,
                    db_dir: safe_db,
                    api_url: "http://127.0.0.1:9527".into(),
                    session_token: "tok".into(),
                    book_label: None,
                    initial_attachments: Vec::new(),
                },
                Arc::new(CollectSink(Mutex::new(Vec::new()))),
            )
            .await
            .err()
            .unwrap();
        assert!(dup_err.is_code("agent.session-already-active"));

        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn stop_all_sessions_runs_in_parallel() {
        struct BarrierHandle {
            id: String,
            barrier: Arc<tokio::sync::Barrier>,
            alive: AtomicBool,
            shutdown_called: AtomicBool,
        }

        impl AgentSessionHandle for BarrierHandle {
            fn session_id(&self) -> &str {
                &self.id
            }

            fn provider(&self) -> AgentProvider {
                AgentProvider::Dsh
            }

            fn native_session_id(&self) -> Option<String> {
                None
            }

            fn send_turn(&self, _req: SendTurnRequest) -> BoxFuture<'_, Result<()>> {
                Box::pin(async { Ok(()) })
            }

            fn cancel_turn(&self) -> BoxFuture<'_, Result<()>> {
                Box::pin(async { Ok(()) })
            }

            fn shutdown(&self, _grace_timeout: Duration) -> BoxFuture<'_, Result<()>> {
                let barrier = Arc::clone(&self.barrier);
                Box::pin(async move {
                    barrier.wait().await;
                    self.shutdown_called.store(true, Ordering::SeqCst);
                    self.alive.store(false, Ordering::SeqCst);
                    Ok(())
                })
            }

            fn is_alive(&self) -> bool {
                self.alive.load(Ordering::SeqCst)
            }
        }

        let (root, _db_dir, store, sandbox) = setup("parallel-stop");
        let manager = AgentManager::new(store, sandbox);
        let barrier = Arc::new(tokio::sync::Barrier::new(2));
        let h1 = Arc::new(BarrierHandle {
            id: "s1".into(),
            barrier: Arc::clone(&barrier),
            alive: AtomicBool::new(true),
            shutdown_called: AtomicBool::new(false),
        });
        let h2 = Arc::new(BarrierHandle {
            id: "s2".into(),
            barrier,
            alive: AtomicBool::new(true),
            shutdown_called: AtomicBool::new(false),
        });
        {
            let mut active = manager.active_sessions.write().unwrap();
            active.insert("s1".into(), Arc::clone(&h1) as Arc<dyn AgentSessionHandle>);
            active.insert("s2".into(), Arc::clone(&h2) as Arc<dyn AgentSessionHandle>);
        }

        let errors = tokio::time::timeout(
            Duration::from_secs(2),
            manager.stop_all_sessions(Duration::from_millis(200)),
        )
        .await
        .expect("stop_all_sessions must run shutdown handles concurrently");
        assert!(errors.is_empty());
        assert!(h1.shutdown_called.load(Ordering::SeqCst));
        assert!(h2.shutdown_called.load(Ordering::SeqCst));
        assert!(!manager.has_active_sessions());

        let _ = fs::remove_dir_all(&root);
    }
}
