use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use ledger_app_core::agent::{
    AgentAdapter, AgentAttachment, AgentAvailability, AgentEventSink, AgentManager,
    AgentModelOption, AgentProvider, AgentSessionRecord, AgentThinkingOption, AgyAdapter,
    ApprovalMode, ClaudeAdapter, CodexAdapter, CreateSessionInput, DshAdapter, PermissionDecision,
    PiAdapter, ProviderStatus, SessionSandbox, SessionStore, StartSessionParams, TranscriptEntry,
    TranscriptNoticeReason, TranscriptRecorder, TranscriptStore,
};
use ledger_app_core::api_server::{
    API_SERVER_BIND_ADDR, SessionWriteMode, WriteApprovalDecision, WriteApprovalRequest,
};
use ledger_app_core::ledger_backup as backup;
use ledger_app_core::ledger_infra::error::{AppError, Result as AppResult};
use ledger_app_core::read_entry::read_entry;
use ledger_app_core::runtime::AppRuntime;
use serde::Serialize;

use super::event_sink::NativeAgentEventSink;
use super::parse::approval_mode_to_write_mode;
use super::prefs::{ProviderPrefsFile, dedup_strings, load_provider_prefs, save_provider_prefs};
use crate::support::NativeEventBus;

const DEFAULT_GRACE_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, Serialize)]
pub struct ProviderConfig {
    pub provider: AgentProvider,
    pub enabled: bool,
    pub executable_override: Option<String>,
    pub enabled_models: Option<Vec<String>>,
    pub custom_models: Vec<String>,
    pub cached_models: Vec<AgentModelOption>,
    pub thinking_options: Vec<AgentThinkingOption>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SetThinkingLevelOutcome {
    pub live_applied: bool,
    pub session: AgentSessionRecord,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ActiveAgentWork {
    pub active_sessions: usize,
    pub pending_approvals: usize,
    pub has_work: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ResumeSessionOutcome {
    pub session: AgentSessionRecord,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct SessionHistoryOutcome {
    pub session: AgentSessionRecord,
    pub active: bool,
    pub entries: Vec<TranscriptEntry>,
}

pub fn register_builtin_adapters(manager: &AgentManager) {
    manager.register_adapter(Arc::new(CodexAdapter::new()));
    manager.register_adapter(Arc::new(PiAdapter::new()));
    manager.register_adapter(Arc::new(ClaudeAdapter::new()));
    manager.register_adapter(Arc::new(DshAdapter::new()));
    manager.register_adapter(Arc::new(AgyAdapter::new()));
}

fn ensure_private_dir(path: &Path) -> AppResult<()> {
    fs::create_dir_all(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = fs::metadata(path)?.permissions();
        perms.set_mode(0o700);
        fs::set_permissions(path, perms)?;
    }
    Ok(())
}

pub struct AgentService {
    app_data_dir: PathBuf,
    prefs_path: PathBuf,
    prefs_lock: Arc<Mutex<()>>,
    session_store: Arc<SessionStore>,
    transcript_recorder: Arc<TranscriptRecorder>,
    manager: Arc<AgentManager>,
    bus: Arc<NativeEventBus>,
    session_books: Arc<Mutex<BTreeMap<String, String>>>,
    session_providers: Arc<Mutex<BTreeMap<String, AgentProvider>>>,
    pending_approvals: Arc<Mutex<HashMap<String, (String, String)>>>,
    grace_timeout: Duration,
    api_url: String,
}

impl AgentService {
    pub fn new(app_data_dir: &Path, bus: Arc<NativeEventBus>) -> Self {
        Self::with_config(
            app_data_dir,
            bus,
            format!("http://{API_SERVER_BIND_ADDR}"),
            DEFAULT_GRACE_TIMEOUT,
        )
    }

    pub fn with_config(
        app_data_dir: &Path,
        bus: Arc<NativeEventBus>,
        api_url: String,
        grace_timeout: Duration,
    ) -> Self {
        let prefs_path = app_data_dir.join("agent").join("provider_prefs.json");
        let session_store = Arc::new(SessionStore::new(app_data_dir));
        let transcript_store = Arc::new(TranscriptStore::new(app_data_dir));
        let transcript_recorder = Arc::new(TranscriptRecorder::new(transcript_store));
        let sandbox = Arc::new(SessionSandbox::new(app_data_dir));
        let manager = Arc::new(AgentManager::new(Arc::clone(&session_store), sandbox));
        let loaded = load_provider_prefs(&prefs_path);
        for (provider_key, path) in loaded.executable_paths {
            if let Ok(provider) = AgentProvider::from_str(&provider_key) {
                manager.set_executable_override(provider, Some(PathBuf::from(path)));
            }
        }
        register_builtin_adapters(&manager);
        Self {
            app_data_dir: app_data_dir.to_path_buf(),
            prefs_path,
            prefs_lock: Arc::new(Mutex::new(())),
            session_store,
            transcript_recorder,
            manager,
            bus,
            session_books: Arc::new(Mutex::new(BTreeMap::new())),
            session_providers: Arc::new(Mutex::new(BTreeMap::new())),
            pending_approvals: Arc::new(Mutex::new(HashMap::new())),
            grace_timeout,
            api_url,
        }
    }

    fn resolve_sandbox(&self, db_dir: &Path) -> SessionSandbox {
        let base_dir = SessionSandbox::resolve_isolated_base_dir(&self.app_data_dir, db_dir);
        SessionSandbox::new(&base_dir)
    }

    fn resolve_prepared_sandbox(&self, db_dir: &Path) -> AppResult<SessionSandbox> {
        let sandbox = self.resolve_sandbox(db_dir);
        if sandbox.app_data_dir() != self.app_data_dir {
            ensure_private_dir(sandbox.app_data_dir())?;
        }
        Ok(sandbox)
    }

    pub fn wire_write_gate(&self, rt: &AppRuntime) {
        let bus = Arc::clone(&self.bus);
        let pending = Arc::clone(&self.pending_approvals);
        rt.write_gate
            .set_callback(Some(Arc::new(move |req: WriteApprovalRequest| {
                pending.lock().unwrap_or_else(|e| e.into_inner()).insert(
                    req.approval_id.clone(),
                    (req.session_id.clone(), req.book_fingerprint.clone()),
                );
                bus.push_approval_request(&req);
            })));
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn register_adapter(&self, adapter: Arc<dyn AgentAdapter>) {
        self.manager.register_adapter(adapter);
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn session_store(&self) -> &SessionStore {
        &self.session_store
    }

    pub async fn probe_providers(&self) -> Vec<ProviderStatus> {
        self.manager.probe_all().await
    }

    pub fn get_provider_overrides(&self) -> BTreeMap<String, String> {
        let mut out = BTreeMap::new();
        for provider in AgentProvider::ALL {
            if let Some(path) = self.manager.executable_override(provider) {
                out.insert(
                    provider.as_str().to_owned(),
                    path.to_string_lossy().into_owned(),
                );
            }
        }
        out
    }

    pub async fn set_provider_override(
        &self,
        provider: AgentProvider,
        path: Option<String>,
    ) -> AppResult<ProviderStatus> {
        let normalized = path.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty());
        {
            let _guard = self.prefs_lock.lock().unwrap_or_else(|e| e.into_inner());
            let mut current = load_provider_prefs(&self.prefs_path);
            match &normalized {
                Some(p) => {
                    current
                        .executable_paths
                        .insert(provider.as_str().to_owned(), p.clone());
                }
                None => {
                    current.executable_paths.remove(provider.as_str());
                }
            }
            save_provider_prefs(&self.prefs_path, &current)?;
        }
        self.manager
            .set_executable_override(provider, normalized.map(PathBuf::from));
        Ok(self.manager.probe(provider).await)
    }

    fn build_provider_config(
        &self,
        prefs: &ProviderPrefsFile,
        provider: AgentProvider,
    ) -> ProviderConfig {
        let key = provider.as_str();
        let cached_thinking = prefs
            .cached_thinking_options
            .get(key)
            .cloned()
            .unwrap_or_default();
        let thinking_options = if cached_thinking.is_empty() {
            self.manager.default_thinking_options(provider)
        } else {
            cached_thinking
        };
        ProviderConfig {
            provider,
            enabled: prefs.enabled.get(key).copied().unwrap_or(true),
            executable_override: prefs.executable_paths.get(key).cloned(),
            enabled_models: prefs.enabled_models.get(key).cloned(),
            custom_models: prefs.custom_models.get(key).cloned().unwrap_or_default(),
            cached_models: prefs.cached_models.get(key).cloned().unwrap_or_default(),
            thinking_options,
        }
    }

    pub fn get_provider_configs(&self) -> Vec<ProviderConfig> {
        let _guard = self.prefs_lock.lock().unwrap_or_else(|e| e.into_inner());
        let prefs = load_provider_prefs(&self.prefs_path);
        AgentProvider::ALL
            .into_iter()
            .map(|p| self.build_provider_config(&prefs, p))
            .collect()
    }

    pub async fn set_provider_enabled(
        &self,
        provider: AgentProvider,
        enabled: bool,
    ) -> AppResult<ProviderConfig> {
        if enabled {
            let status = self.manager.probe(provider).await;
            if status.availability == AgentAvailability::Missing {
                return Err(AppError::codedp(
                    "agent.provider-unavailable",
                    format!("Provider 不可用: {provider}"),
                    &[provider.as_str()],
                ));
            }
        }
        let _guard = self.prefs_lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut prefs = load_provider_prefs(&self.prefs_path);
        prefs.enabled.insert(provider.as_str().to_owned(), enabled);
        save_provider_prefs(&self.prefs_path, &prefs)?;
        Ok(self.build_provider_config(&prefs, provider))
    }

    pub fn set_provider_enabled_models(
        &self,
        provider: AgentProvider,
        models: Option<Vec<String>>,
    ) -> AppResult<ProviderConfig> {
        let _guard = self.prefs_lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut prefs = load_provider_prefs(&self.prefs_path);
        let key = provider.as_str().to_owned();
        match models {
            Some(list) => {
                prefs.enabled_models.insert(key, dedup_strings(list));
            }
            None => {
                prefs.enabled_models.remove(&key);
            }
        }
        save_provider_prefs(&self.prefs_path, &prefs)?;
        Ok(self.build_provider_config(&prefs, provider))
    }

    pub fn set_provider_custom_models(
        &self,
        provider: AgentProvider,
        models: Vec<String>,
    ) -> AppResult<ProviderConfig> {
        let _guard = self.prefs_lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut prefs = load_provider_prefs(&self.prefs_path);
        let key = provider.as_str().to_owned();
        let next_custom = dedup_strings(models);
        if let Some(enabled) = prefs.enabled_models.get_mut(&key) {
            for id in &next_custom {
                if !enabled.contains(id) {
                    enabled.push(id.clone());
                }
            }
        }
        prefs.custom_models.insert(key, next_custom);
        save_provider_prefs(&self.prefs_path, &prefs)?;
        Ok(self.build_provider_config(&prefs, provider))
    }

    pub async fn refresh_provider_models(
        &self,
        provider: AgentProvider,
    ) -> AppResult<ProviderConfig> {
        let catalog = self.manager.probe_models(provider).await?;
        let _guard = self.prefs_lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut prefs = load_provider_prefs(&self.prefs_path);
        let key = provider.as_str().to_owned();
        if !catalog.models.is_empty() {
            prefs.cached_models.insert(key.clone(), catalog.models);
        }
        if !catalog.thinking_options.is_empty() {
            prefs
                .cached_thinking_options
                .insert(key, catalog.thinking_options);
        }
        save_provider_prefs(&self.prefs_path, &prefs)?;
        Ok(self.build_provider_config(&prefs, provider))
    }

    pub fn list_sessions(
        &self,
        book_fingerprint: Option<&str>,
    ) -> AppResult<Vec<AgentSessionRecord>> {
        let Some(fp) = book_fingerprint else {
            return Ok(Vec::new());
        };
        self.session_store.list(fp)
    }

    pub fn create_session(
        &self,
        book_fingerprint: &str,
        provider: AgentProvider,
        title: String,
        model: Option<String>,
        thinking_level: Option<String>,
        approval_mode: ApprovalMode,
    ) -> AppResult<AgentSessionRecord> {
        self.session_store.create(CreateSessionInput {
            book_fingerprint: book_fingerprint.to_owned(),
            provider,
            title,
            model,
            thinking_level,
            approval_mode,
        })
    }

    pub fn rename_session(
        &self,
        book_fingerprint: &str,
        session_id: &str,
        title: &str,
    ) -> AppResult<AgentSessionRecord> {
        self.session_store
            .rename(book_fingerprint, session_id, title)
    }

    pub fn get_session_history(
        &self,
        book_fingerprint: &str,
        session_id: &str,
    ) -> AppResult<SessionHistoryOutcome> {
        let session = self
            .session_store
            .get(book_fingerprint, session_id)?
            .ok_or_else(|| {
                AppError::codedp_not_found(
                    "agent.session-not-found",
                    format!("会话不存在: {session_id}"),
                    &[session_id],
                )
            })?;
        let active = self
            .manager
            .active_session_ids()
            .iter()
            .any(|id| id == session_id);
        let entries = self.transcript_recorder.load_entries_flushed(session_id)?;
        Ok(SessionHistoryOutcome {
            session,
            active,
            entries,
        })
    }

    pub async fn delete_session(
        &self,
        rt: &AppRuntime,
        book_fingerprint: &str,
        session_id: &str,
    ) -> AppResult<bool> {
        self.cleanup_session_runtime(rt, session_id).await;
        self.transcript_recorder.forget_session(session_id);
        if let Err(err) = self.transcript_recorder.store().delete(session_id) {
            tracing::warn!(error = %err, session_id = %session_id, "删除会话转录文件失败");
        }
        let sandbox = self.resolve_sandbox(&rt.effective_db_dir());
        sandbox.cleanup_session_dirs(session_id)?;
        self.session_store.delete(book_fingerprint, session_id)
    }

    pub async fn resume_session(
        &self,
        rt: &AppRuntime,
        book_fingerprint: &str,
        db_dir: PathBuf,
        book_label: Option<String>,
        session_id: &str,
        initial_attachments: Vec<AgentAttachment>,
    ) -> AppResult<AgentSessionRecord> {
        let record = self
            .session_store
            .get(book_fingerprint, session_id)?
            .ok_or_else(|| {
                AppError::codedp_not_found(
                    "agent.session-not-found",
                    format!("会话不存在: {session_id}"),
                    &[session_id],
                )
            })?;
        rt.session_tokens
            .set_active_book_fingerprint(Some(book_fingerprint.to_owned()));
        let session_token = rt
            .session_tokens
            .issue(session_id.to_owned(), book_fingerprint.to_owned());
        rt.session_tokens
            .set_write_mode(session_id, SessionWriteMode::AllowAll);
        self.session_books
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(session_id.to_owned(), book_fingerprint.to_owned());
        self.session_providers
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(session_id.to_owned(), record.provider);
        let sink: Arc<dyn AgentEventSink> = Arc::new(NativeAgentEventSink {
            bus: Arc::clone(&self.bus),
            store: Arc::clone(&self.session_store),
            transcript_recorder: Arc::clone(&self.transcript_recorder),
            session_books: Arc::clone(&self.session_books),
            session_providers: Arc::clone(&self.session_providers),
            prefs_path: self.prefs_path.clone(),
            prefs_lock: Arc::clone(&self.prefs_lock),
        });
        let sandbox = self.resolve_prepared_sandbox(&db_dir)?;
        let start_res = self
            .manager
            .start_or_resume_session_with_sandbox(
                &sandbox,
                StartSessionParams {
                    book_fingerprint: book_fingerprint.to_owned(),
                    session_id: session_id.to_owned(),
                    provider: record.provider,
                    db_dir,
                    api_url: self.api_url.clone(),
                    session_token,
                    book_label,
                    initial_attachments,
                },
                sink,
            )
            .await;
        if let Err(err) = start_res {
            rt.session_tokens.revoke_session(session_id);
            self.session_books
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .remove(session_id);
            self.session_providers
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .remove(session_id);
            return Err(err);
        }
        Ok(record)
    }

    pub async fn send_message(
        &self,
        session_id: &str,
        message: String,
        attachments: Vec<AgentAttachment>,
    ) -> AppResult<()> {
        let is_active = self
            .manager
            .active_session_ids()
            .iter()
            .any(|id| id == session_id);
        if is_active {
            self.transcript_recorder
                .record_user(session_id, &message, &attachments, None);
        }
        self.manager
            .send_turn(session_id, message, attachments)
            .await
    }

    pub async fn set_model(
        &self,
        book_fingerprint: &str,
        session_id: &str,
        model: String,
    ) -> AppResult<()> {
        self.manager
            .set_model(book_fingerprint, session_id, model)
            .await
    }

    pub async fn set_thinking_level(
        &self,
        book_fingerprint: &str,
        session_id: &str,
        thinking_level: Option<String>,
    ) -> AppResult<SetThinkingLevelOutcome> {
        let live_applied = self
            .manager
            .set_thinking_level(book_fingerprint, session_id, thinking_level)
            .await?;
        let session = self
            .session_store
            .get(book_fingerprint, session_id)?
            .ok_or_else(|| {
                AppError::codedp_not_found(
                    "agent.session-not-found",
                    format!("会话不存在: {session_id}"),
                    &[session_id],
                )
            })?;
        Ok(SetThinkingLevelOutcome {
            live_applied,
            session,
        })
    }

    pub fn set_approval_mode(
        &self,
        rt: &AppRuntime,
        book_fingerprint: &str,
        session_id: &str,
        mode: ApprovalMode,
    ) -> AppResult<AgentSessionRecord> {
        let updated =
            self.session_store
                .update_approval_mode(book_fingerprint, session_id, mode)?;
        rt.session_tokens
            .set_write_mode(session_id, approval_mode_to_write_mode(mode));
        Ok(updated)
    }

    pub async fn stop_generation(&self, rt: &AppRuntime, session_id: &str) -> AppResult<()> {
        self.clear_pending_approvals_for_session(session_id);
        rt.session_tokens.cancel_pending_for_session(session_id);
        rt.write_gate.deny_all_for_session(session_id);
        let res = match self.manager.cancel_turn(session_id).await {
            Ok(()) => Ok(()),
            Err(err) if err.is_code("agent.session-not-active") => Ok(()),
            Err(err) => Err(err),
        };
        self.transcript_recorder
            .flush_session(session_id, Some(TranscriptNoticeReason::Cancelled));
        res
    }

    pub async fn stop_session(&self, rt: &AppRuntime, session_id: &str) -> AppResult<()> {
        self.cleanup_session_runtime(rt, session_id).await;
        Ok(())
    }

    pub fn stage_attachment(
        &self,
        db_dir: &Path,
        session_id: &str,
        source_path: &Path,
        copy_read_only: bool,
    ) -> AppResult<AgentAttachment> {
        if copy_read_only {
            let sandbox = self.resolve_prepared_sandbox(db_dir)?;
            sandbox.stage_attachment_copy(session_id, db_dir, source_path)
        } else {
            let sandbox = self.resolve_sandbox(db_dir);
            sandbox.reference_attachment(db_dir, source_path)
        }
    }

    pub fn respond_approval(
        &self,
        rt: &AppRuntime,
        approval_id: &str,
        decision: WriteApprovalDecision,
    ) -> bool {
        let meta = self
            .pending_approvals
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(approval_id);
        let resolved = rt.write_gate.resolve(approval_id, decision);
        if resolved
            && decision == WriteApprovalDecision::AllowAllForSession
            && let Some((session_id, book_fp)) = meta
        {
            rt.session_tokens
                .set_write_mode(&session_id, SessionWriteMode::AllowAll);
            if let Err(err) = self.session_store.update_approval_mode(
                &book_fp,
                &session_id,
                ApprovalMode::AutoAllowSession,
            ) {
                tracing::warn!(error = %err, session_id = %session_id, "同步会话审批模式失败");
            }
        }
        resolved
    }

    pub async fn respond_permission(
        &self,
        session_id: &str,
        request_id: &str,
        decision: PermissionDecision,
    ) -> AppResult<()> {
        self.manager
            .respond_permission(session_id, request_id, decision)
            .await?;
        self.transcript_recorder
            .record_permission_decision(session_id, request_id, decision);
        Ok(())
    }

    pub fn has_active_work(&self, rt: &AppRuntime) -> ActiveAgentWork {
        let active_sessions = self.manager.active_session_ids().len();
        let pending_approvals = rt.write_gate.pending_count();
        ActiveAgentWork {
            active_sessions,
            pending_approvals,
            has_work: active_sessions > 0 || pending_approvals > 0,
        }
    }

    pub async fn teardown_agent_sessions(&self, rt: &AppRuntime) {
        rt.session_tokens.revoke_all();
        rt.session_tokens.set_active_book_fingerprint(None);
        rt.write_gate.deny_all();
        self.pending_approvals
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        self.session_books
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        self.session_providers
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        let errors = self.manager.stop_all_sessions(self.grace_timeout).await;
        for (session_id, err) in errors {
            tracing::warn!(session_id = %session_id, error = %err, "终止 Agent 会话子进程失败");
        }
        self.transcript_recorder
            .flush_all(Some(TranscriptNoticeReason::Interrupted));
    }

    async fn cleanup_session_runtime(&self, rt: &AppRuntime, session_id: &str) {
        self.clear_pending_approvals_for_session(session_id);
        rt.session_tokens.revoke_session(session_id);
        rt.write_gate.deny_all_for_session(session_id);
        self.session_books
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(session_id);
        self.session_providers
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(session_id);
        if let Err(err) = self
            .manager
            .stop_session(session_id, self.grace_timeout)
            .await
            && !err.is_code("agent.session-not-active")
        {
            tracing::warn!(session_id = %session_id, error = %err, "停止 Agent 会话失败");
        }
        self.transcript_recorder
            .flush_session(session_id, Some(TranscriptNoticeReason::Interrupted));
    }

    fn clear_pending_approvals_for_session(&self, session_id: &str) {
        self.pending_approvals
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|_, (sid, _)| sid != session_id);
    }
}

static AGENT_SERVICE: OnceLock<Arc<AgentService>> = OnceLock::new();

pub fn initialize_agent_service(rt: &AppRuntime, bus: Arc<NativeEventBus>) {
    let svc = AGENT_SERVICE.get_or_init(|| Arc::new(AgentService::new(rt.default_data_dir(), bus)));
    svc.wire_write_gate(rt);
}

pub fn agent_service() -> AppResult<Arc<AgentService>> {
    AGENT_SERVICE.get().cloned().ok_or_else(|| {
        AppError::coded(
            "agent.not-initialized",
            "内置 Agent 服务尚未初始化，请先完成应用引导",
        )
    })
}

pub async fn teardown_current_agent_sessions(rt: &AppRuntime) {
    if let Some(svc) = AGENT_SERVICE.get() {
        svc.teardown_agent_sessions(rt).await;
    } else {
        rt.session_tokens.revoke_all();
        rt.session_tokens.set_active_book_fingerprint(None);
        rt.write_gate.deny_all();
    }
}

pub async fn resolve_book_fingerprint_readonly(rt: &AppRuntime) -> AppResult<Option<String>> {
    let handle = rt.read_handle()?;
    read_entry(
        "agent.book_fingerprint_readonly",
        handle,
        backup::book_fingerprint_readonly,
    )
    .await
}

pub async fn resolve_book_fingerprint_persistent(rt: &AppRuntime) -> AppResult<String> {
    let db = rt.write_handle()?;
    db.run_raw("agent.book_fingerprint", |conn| {
        if let Some(fp) = backup::book_fingerprint_readonly(conn)? {
            return Ok(fp);
        }
        let fp = ledger_app_core::ledger_infra::db::new_uuid();
        ledger_app_core::ledger_infra::settings::set(
            conn,
            ledger_app_core::ledger_infra::settings::SettingKey::BookFingerprint,
            &fp,
        )?;
        Ok(fp)
    })
    .await
}

pub async fn sync_active_book_fingerprint(rt: &AppRuntime) {
    match resolve_book_fingerprint_readonly(rt).await {
        Ok(fp) => rt.session_tokens.set_active_book_fingerprint(fp),
        Err(err) => tracing::warn!(error = %err, "同步当前账本指纹至会话令牌注册表失败"),
    }
}

pub fn active_book_label(rt: &AppRuntime) -> Option<String> {
    rt.current_boot()
        .and_then(|boot| boot.registry)
        .and_then(|registry| registry.active().map(|book| book.name.clone()))
}
