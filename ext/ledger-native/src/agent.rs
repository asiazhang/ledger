#[cfg(any(target_os = "android", target_os = "ios"))]
use ledger_app_core::ledger_infra::error::AppError;
#[cfg(any(target_os = "android", target_os = "ios"))]
use ledger_app_core::runtime::AppRuntime;
use nsh_core::JsonValue;
use nsh_core::prelude::*;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod desktop {
    use std::collections::{BTreeMap, HashMap};
    use std::fs::{self, File};
    use std::io::Write;
    use std::path::{Path, PathBuf};
    use std::str::FromStr;
    use std::sync::{Arc, Mutex, OnceLock};
    use std::time::Duration;

    use ledger_app_core::agent::{
        AgentAdapter, AgentAttachment, AgentAvailability, AgentEvent, AgentEventSink, AgentManager,
        AgentModelOption, AgentProvider, AgentSessionRecord, AgentThinkingOption, AgyAdapter,
        ApprovalMode, ClaudeAdapter, CodexAdapter, CreateSessionInput, DshAdapter,
        PermissionDecision, PiAdapter, ProviderStatus, SessionSandbox, SessionStore,
        StartSessionParams, TranscriptEntry, TranscriptNoticeReason, TranscriptRecorder,
        TranscriptStore,
    };
    use ledger_app_core::api_server::{
        API_SERVER_BIND_ADDR, SessionWriteMode, WriteApprovalDecision, WriteApprovalRequest,
    };
    use ledger_app_core::ledger_backup as backup;
    use ledger_app_core::ledger_infra::error::{AppError, Result as AppResult};
    use ledger_app_core::read_entry::read_entry;
    use ledger_app_core::runtime::AppRuntime;
    use serde::{Deserialize, Serialize};

    use crate::support::NativeEventBus;

    const PROVIDER_PREFS_VERSION: u32 = 2;
    const DEFAULT_GRACE_TIMEOUT: Duration = Duration::from_secs(2);

    #[derive(Debug, Clone, Serialize, Deserialize)]
    struct ProviderPrefsFile {
        version: u32,
        #[serde(default)]
        executable_paths: BTreeMap<String, String>,
        #[serde(default)]
        enabled: BTreeMap<String, bool>,
        #[serde(default)]
        enabled_models: BTreeMap<String, Vec<String>>,
        #[serde(default)]
        custom_models: BTreeMap<String, Vec<String>>,
        #[serde(default)]
        cached_models: BTreeMap<String, Vec<AgentModelOption>>,
        #[serde(default)]
        cached_thinking_options: BTreeMap<String, Vec<AgentThinkingOption>>,
    }

    impl Default for ProviderPrefsFile {
        fn default() -> Self {
            Self {
                version: PROVIDER_PREFS_VERSION,
                executable_paths: BTreeMap::new(),
                enabled: BTreeMap::new(),
                enabled_models: BTreeMap::new(),
                custom_models: BTreeMap::new(),
                cached_models: BTreeMap::new(),
                cached_thinking_options: BTreeMap::new(),
            }
        }
    }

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

    fn load_provider_prefs(prefs_path: &Path) -> ProviderPrefsFile {
        let Ok(raw) = fs::read_to_string(prefs_path) else {
            return ProviderPrefsFile::default();
        };
        if raw.trim().is_empty() {
            return ProviderPrefsFile::default();
        }
        let Ok(mut parsed) = serde_json::from_str::<ProviderPrefsFile>(&raw) else {
            tracing::warn!(path = %prefs_path.display(), "AI 工具偏好文件解析失败，按空配置处理");
            return ProviderPrefsFile::default();
        };
        parsed.executable_paths = parsed
            .executable_paths
            .into_iter()
            .filter(|(k, v)| AgentProvider::from_str(k).is_ok() && !v.trim().is_empty())
            .map(|(k, v)| (k, v.trim().to_owned()))
            .collect();
        parsed
            .enabled
            .retain(|k, _| AgentProvider::from_str(k).is_ok());
        parsed
            .enabled_models
            .retain(|k, _| AgentProvider::from_str(k).is_ok());
        parsed
            .custom_models
            .retain(|k, _| AgentProvider::from_str(k).is_ok());
        parsed
            .cached_models
            .retain(|k, _| AgentProvider::from_str(k).is_ok());
        parsed
            .cached_thinking_options
            .retain(|k, _| AgentProvider::from_str(k).is_ok());
        parsed
    }

    fn save_provider_prefs(prefs_path: &Path, prefs: &ProviderPrefsFile) -> AppResult<()> {
        let parent = prefs_path
            .parent()
            .ok_or_else(|| AppError::Io("AI 工具偏好文件路径缺少父目录".to_owned()))?;
        fs::create_dir_all(parent)?;
        let mut payload = prefs.clone();
        payload.version = PROVIDER_PREFS_VERSION;
        let serialized = serde_json::to_vec_pretty(&payload)?;
        let tmp_name = format!(
            ".provider_prefs.{}.{}.tmp",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        );
        let tmp_path = parent.join(tmp_name);
        let mut file = File::create(&tmp_path)?;
        if let Err(err) = file.write_all(&serialized).and_then(|()| file.sync_all()) {
            let _ = fs::remove_file(&tmp_path);
            return Err(err.into());
        }
        drop(file);
        if let Err(err) = fs::rename(&tmp_path, prefs_path) {
            let _ = fs::remove_file(&tmp_path);
            return Err(err.into());
        }
        Ok(())
    }

    fn dedup_strings(items: Vec<String>) -> Vec<String> {
        let mut out = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for item in items {
            let trimmed = item.trim();
            if trimmed.is_empty() {
                continue;
            }
            if seen.insert(trimmed.to_owned()) {
                out.push(trimmed.to_owned());
            }
        }
        out
    }

    struct NativeAgentEventSink {
        bus: Arc<NativeEventBus>,
        store: Arc<SessionStore>,
        transcript_recorder: Arc<TranscriptRecorder>,
        session_books: Arc<Mutex<BTreeMap<String, String>>>,
        session_providers: Arc<Mutex<BTreeMap<String, AgentProvider>>>,
        prefs_path: PathBuf,
        prefs_lock: Arc<Mutex<()>>,
    }

    impl AgentEventSink for NativeAgentEventSink {
        fn emit(&self, event: AgentEvent) {
            if let AgentEvent::SessionMeta { session_id, meta } = &event {
                let book_fp = self
                    .session_books
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .get(session_id)
                    .cloned();
                if let Some(fp) = book_fp {
                    if let Some(native_id) = meta.native_session_id.clone()
                        && let Err(err) =
                            self.store
                                .update_native_session_id(&fp, session_id, Some(native_id))
                    {
                        tracing::warn!(error = %err, session_id = %session_id, "持久化 native_session_id 失败");
                    }
                    if let Some(model) = meta.model.clone()
                        && let Err(err) = self.store.update_model(&fp, session_id, Some(model))
                    {
                        tracing::warn!(error = %err, session_id = %session_id, "持久化会话模型失败");
                    }
                    if let Some(title) = meta
                        .title
                        .as_deref()
                        .map(str::trim)
                        .filter(|t| !t.is_empty())
                        && let Err(err) = self.store.rename(&fp, session_id, title)
                    {
                        tracing::warn!(error = %err, session_id = %session_id, "持久化会话标题失败");
                    }
                }
                if !meta.available_models.is_empty() || !meta.thinking_options.is_empty() {
                    let provider = self
                        .session_providers
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .get(session_id)
                        .copied();
                    if let Some(provider) = provider {
                        let _guard = self.prefs_lock.lock().unwrap_or_else(|e| e.into_inner());
                        let mut prefs = load_provider_prefs(&self.prefs_path);
                        let key = provider.as_str().to_owned();
                        if !meta.available_models.is_empty() {
                            prefs
                                .cached_models
                                .insert(key.clone(), meta.available_models.clone());
                        }
                        if !meta.thinking_options.is_empty() {
                            prefs
                                .cached_thinking_options
                                .insert(key, meta.thinking_options.clone());
                        }
                        if let Err(err) = save_provider_prefs(&self.prefs_path, &prefs) {
                            tracing::warn!(error = %err, provider = %provider, "刷新模型缓存失败");
                        }
                    }
                }
            }
            self.transcript_recorder.record_event(&event);
            self.bus.push_agent_event(&event);
        }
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
        let svc =
            AGENT_SERVICE.get_or_init(|| Arc::new(AgentService::new(rt.default_data_dir(), bus)));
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

    pub fn approval_mode_to_write_mode(mode: ApprovalMode) -> SessionWriteMode {
        match mode {
            ApprovalMode::Ask => SessionWriteMode::Confirm,
            ApprovalMode::AutoAllowSession => SessionWriteMode::AllowAll,
        }
    }

    pub fn parse_provider(raw: &str) -> AppResult<AgentProvider> {
        AgentProvider::from_str(raw.trim())
    }

    pub fn parse_approval_mode(raw: &str) -> AppResult<ApprovalMode> {
        match raw.trim() {
            "ask" => Ok(ApprovalMode::Ask),
            "auto_allow_session" => Ok(ApprovalMode::AutoAllowSession),
            other => Err(AppError::codedp(
                "agent.approval-mode-invalid",
                format!("未知的审批模式: {other}"),
                &[other],
            )),
        }
    }

    pub fn parse_write_approval_decision(raw: &str) -> AppResult<WriteApprovalDecision> {
        match raw.trim() {
            "allow" => Ok(WriteApprovalDecision::Allow),
            "deny" => Ok(WriteApprovalDecision::Deny),
            "allow_all_for_session" => Ok(WriteApprovalDecision::AllowAllForSession),
            other => Err(AppError::codedp(
                "agent.approval-decision-invalid",
                format!("未知的写入审批决定: {other}"),
                &[other],
            )),
        }
    }

    pub fn parse_permission_decision(raw: &str) -> AppResult<PermissionDecision> {
        match raw.trim() {
            "allow_once" => Ok(PermissionDecision::AllowOnce),
            "allow_session" => Ok(PermissionDecision::AllowSession),
            "deny" => Ok(PermissionDecision::Deny),
            other => Err(AppError::codedp(
                "agent.permission-decision-invalid",
                format!("未知的权限决定: {other}"),
                &[other],
            )),
        }
    }
}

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
            let parsed = desktop::parse_provider(&provider).map_err(crate::support::to_js_error)?;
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
            let parsed = desktop::parse_provider(&provider).map_err(crate::support::to_js_error)?;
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
            let parsed = desktop::parse_provider(&provider).map_err(crate::support::to_js_error)?;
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
            let parsed = desktop::parse_provider(&provider).map_err(crate::support::to_js_error)?;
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
            let parsed = desktop::parse_provider(&provider).map_err(crate::support::to_js_error)?;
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
                desktop::parse_provider(&provider).map_err(crate::support::to_js_error)?;
            let parsed_mode = match approval_mode.as_deref() {
                Some(raw) => {
                    desktop::parse_approval_mode(raw).map_err(crate::support::to_js_error)?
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
            let parsed =
                desktop::parse_approval_mode(&mode).map_err(crate::support::to_js_error)?;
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
            let parsed = desktop::parse_write_approval_decision(&decision)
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
            let parsed = desktop::parse_permission_decision(&decision)
                .map_err(crate::support::to_js_error)?;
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
mod tests {
    use super::desktop::{AgentService, parse_write_approval_decision, register_builtin_adapters};
    use crate::support::{AGENT_APPROVAL_REQUEST_EVENT, AGENT_EVENT_NAME, NativeEventBus};
    use axum::body::Body;
    use axum::http::{Method, Request, StatusCode};
    use ledger_app_core::agent::{
        AgentAdapter, AgentAvailability, AgentEvent, AgentEventSink, AgentManager, AgentProvider,
        AgentSessionHandle, ApprovalMode, BoxFuture, DoneReason, ExecutableSource,
        LaunchSessionRequest, MessageChannel, ProviderStatus, SendTurnRequest, SessionMetaEvent,
        SessionSandbox, SessionStore,
    };
    use ledger_app_core::api_server::{WriteApprovalDecision, build_router};
    use ledger_app_core::ledger_infra::error::Result as AppResult;
    use ledger_app_core::runtime::{AppPaths, AppRuntime, BootPhase};
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, SystemTime, UNIX_EPOCH};
    use tower::ServiceExt;

    fn scratch_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "ledger-native-agent-{label}-{}-{nanos}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    struct FakeHandle {
        session_id: String,
        provider: AgentProvider,
        alive: AtomicBool,
        cancelled: AtomicBool,
        shutdown_called: AtomicBool,
        sink: Arc<dyn AgentEventSink>,
        env: Vec<(String, String)>,
        cwd: PathBuf,
    }

    impl AgentSessionHandle for FakeHandle {
        fn session_id(&self) -> &str {
            &self.session_id
        }

        fn provider(&self) -> AgentProvider {
            self.provider
        }

        fn native_session_id(&self) -> Option<String> {
            Some("native-cli-1".to_owned())
        }

        fn send_turn(&self, req: SendTurnRequest) -> BoxFuture<'_, AppResult<()>> {
            let sid = req.session_id;
            Box::pin(async move {
                self.sink.emit(AgentEvent::SessionMeta {
                    session_id: sid.clone(),
                    meta: SessionMetaEvent {
                        native_session_id: Some("native-cli-updated".to_owned()),
                        model: Some("model-v2".to_owned()),
                        title: None,
                        supports_model_switch: Some(true),
                        ..SessionMetaEvent::default()
                    },
                });
                self.sink.emit(AgentEvent::MessageDelta {
                    session_id: sid,
                    text: "reply".to_owned(),
                    channel: MessageChannel::Assistant,
                });
                Ok(())
            })
        }

        fn cancel_turn(&self) -> BoxFuture<'_, AppResult<()>> {
            Box::pin(async move {
                self.cancelled.store(true, Ordering::SeqCst);
                self.sink.emit(AgentEvent::Done {
                    session_id: self.session_id.clone(),
                    reason: DoneReason::Cancelled,
                });
                Ok(())
            })
        }

        fn shutdown(&self, _grace_timeout: Duration) -> BoxFuture<'_, AppResult<()>> {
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
                    version: Some("1.0.0".to_owned()),
                    detail: None,
                }
            })
        }

        fn start_session(
            &self,
            req: LaunchSessionRequest,
            sink: Arc<dyn AgentEventSink>,
        ) -> BoxFuture<'_, AppResult<Arc<dyn AgentSessionHandle>>> {
            Box::pin(async move {
                let handle = Arc::new(FakeHandle {
                    session_id: req.session_id,
                    provider: req.provider,
                    alive: AtomicBool::new(true),
                    cancelled: AtomicBool::new(false),
                    shutdown_called: AtomicBool::new(false),
                    sink,
                    env: req.env,
                    cwd: req.cwd,
                });
                self.handles.lock().unwrap().push(Arc::clone(&handle));
                Ok(handle as Arc<dyn AgentSessionHandle>)
            })
        }
    }

    fn setup_runtime(
        label: &str,
    ) -> (
        PathBuf,
        PathBuf,
        Arc<NativeEventBus>,
        Arc<AppRuntime>,
        Arc<AgentService>,
        Arc<FakeAdapter>,
    ) {
        let root = scratch_dir(label);
        let app_dir = root.join("app");
        let db_dir = root.join("db");
        fs::create_dir_all(&app_dir).unwrap();
        fs::create_dir_all(&db_dir).unwrap();
        let bus = Arc::new(NativeEventBus::new());
        let rt = Arc::new(AppRuntime::new(
            AppPaths {
                default_data_dir: db_dir.clone(),
                log_dir: root.join("logs"),
            },
            "0.1.0",
            bus.clone(),
            bus.clone(),
            bus.clone(),
        ));
        assert_eq!(rt.initialize().unwrap(), BootPhase::Ready);
        let svc = Arc::new(AgentService::with_config(
            &app_dir,
            Arc::clone(&bus),
            "http://127.0.0.1:9527".to_owned(),
            Duration::from_millis(200),
        ));
        svc.wire_write_gate(&rt);
        let adapter = Arc::new(FakeAdapter {
            provider: AgentProvider::Pi,
            executable: root.join("fake-pi"),
            handles: Mutex::new(Vec::new()),
        });
        svc.register_adapter(Arc::clone(&adapter) as Arc<dyn AgentAdapter>);
        (root, db_dir, bus, rt, svc, adapter)
    }

    fn token_from_handle(handle: &FakeHandle) -> String {
        handle
            .env
            .iter()
            .find(|(k, _)| k == "LEDGER_API_TOKEN")
            .map(|(_, v)| v.clone())
            .unwrap()
    }

    #[test]
    fn provider_override_persists_across_service_recreation() {
        let (root, _db_dir, bus, _rt, svc, _adapter) = setup_runtime("prefs");
        let custom_bin = root.join("my-custom-codex");
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let _ = svc
                .set_provider_override(
                    AgentProvider::Codex,
                    Some(custom_bin.to_string_lossy().into_owned()),
                )
                .await
                .unwrap();
        });
        let reloaded = AgentService::with_config(
            &root.join("app"),
            bus,
            "http://127.0.0.1:9527".to_owned(),
            Duration::from_millis(50),
        );
        let overrides = reloaded.get_provider_overrides();
        assert_eq!(
            overrides.get("codex").map(String::as_str),
            Some(custom_bin.to_string_lossy().as_ref())
        );
        rt.block_on(async {
            let _ = reloaded
                .set_provider_override(AgentProvider::Codex, None)
                .await
                .unwrap();
        });
        assert!(reloaded.get_provider_overrides().is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn session_lifecycle_persists_meta_events_and_stages_attachments() {
        let (root, db_dir, bus, app_rt, svc, adapter) = setup_runtime("meta");
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let s1 = svc
                .create_session(
                    "fp-book-1",
                    AgentProvider::Pi,
                    "月度账单".to_owned(),
                    None,
                    None,
                    ApprovalMode::AutoAllowSession,
                )
                .unwrap();
            let _other = svc
                .create_session(
                    "fp-book-2",
                    AgentProvider::Pi,
                    "另一账本".to_owned(),
                    None,
                    None,
                    ApprovalMode::AutoAllowSession,
                )
                .unwrap();
            assert_eq!(svc.list_sessions(Some("fp-book-1")).unwrap().len(), 1);
            assert!(svc.list_sessions(None).unwrap().is_empty());

            let csv_path = root.join("bill.csv");
            fs::write(&csv_path, b"date,amount\n2026-04-01,100\n").unwrap();
            let staged = svc
                .stage_attachment(&db_dir, &s1.id, &csv_path, true)
                .unwrap();
            assert!(staged.read_only_copy);

            let _ = svc
                .resume_session(
                    &app_rt,
                    "fp-book-1",
                    db_dir.clone(),
                    Some("主账本".to_owned()),
                    &s1.id,
                    vec![staged],
                )
                .await
                .unwrap();
            assert!(svc.has_active_work(&app_rt).has_work);
            assert_eq!(svc.has_active_work(&app_rt).active_sessions, 1);

            svc.send_message(&s1.id, "开始导入".to_owned(), Vec::new())
                .await
                .unwrap();

            let stored = svc
                .session_store()
                .get("fp-book-1", &s1.id)
                .unwrap()
                .unwrap();
            assert_eq!(
                stored.native_session_id.as_deref(),
                Some("native-cli-updated")
            );
            assert_eq!(stored.model.as_deref(), Some("model-v2"));

            let batch = bus.wait_events_after(0, 500).await;
            assert!(
                batch
                    .events
                    .iter()
                    .any(|e| e.event == AGENT_EVENT_NAME && e.payload["type"] == "session_meta")
            );
            assert!(
                batch
                    .events
                    .iter()
                    .any(|e| e.event == AGENT_EVENT_NAME && e.payload["type"] == "message_delta")
            );

            assert!(
                svc.delete_session(&app_rt, "fp-book-1", &s1.id)
                    .await
                    .unwrap()
            );
            assert!(svc.list_sessions(Some("fp-book-1")).unwrap().is_empty());
            assert_eq!(svc.list_sessions(Some("fp-book-2")).unwrap().len(), 1);
            assert!(
                adapter.handles.lock().unwrap()[0]
                    .shutdown_called
                    .load(Ordering::SeqCst)
            );
            assert!(!svc.has_active_work(&app_rt).has_work);
        });
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn approval_callback_allow_deny_allow_all_and_stop_generation_work_end_to_end() {
        let (root, db_dir, bus, app_rt, svc, adapter) = setup_runtime("approval");
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let session = svc
                .create_session(
                    "fp-app",
                    AgentProvider::Pi,
                    "审批测试".to_owned(),
                    None,
                    None,
                    ApprovalMode::Ask,
                )
                .unwrap();
            let _ = svc
                .resume_session(&app_rt, "fp-app", db_dir, None, &session.id, Vec::new())
                .await
                .unwrap();
            let token = token_from_handle(&adapter.handles.lock().unwrap()[0]);
            let router = build_router(app_rt.api_state().unwrap());

            let default_write = Request::builder()
                .method(Method::POST)
                .uri("/api/v1/accounts")
                .header("Host", "127.0.0.1:9527")
                .header("Authorization", format!("Bearer {token}"))
                .header("Content-Type", "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "name": "默认放行现金",
                        "type": "cash",
                        "currency_code": "CNY",
                        "initial_balance_cents": 0,
                    })
                    .to_string(),
                ))
                .unwrap();
            let default_resp = router.clone().oneshot(default_write).await.unwrap();
            assert!(default_resp.status().is_success());

            app_rt.session_tokens.set_write_mode(
                &session.id,
                ledger_app_core::api_server::SessionWriteMode::Confirm,
            );

            fn make_write(token: &str, name: &str) -> Request<Body> {
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/v1/accounts")
                    .header("Host", "127.0.0.1:9527")
                    .header("Authorization", format!("Bearer {token}"))
                    .header("Content-Type", "application/json")
                    .body(Body::from(
                        serde_json::json!({
                            "name": name,
                            "type": "cash",
                            "currency_code": "CNY",
                            "initial_balance_cents": 0,
                        })
                        .to_string(),
                    ))
                    .unwrap()
            }

            let cursor = bus.latest_seq();
            let r1 = router.clone();
            let t1 = token.clone();
            let req1 =
                tokio::spawn(async move { r1.oneshot(make_write(&t1, "现金A")).await.unwrap() });
            let ev1 = bus.wait_events_after(cursor, 2_000).await;
            let approval1 = ev1
                .events
                .iter()
                .find(|e| e.event == AGENT_APPROVAL_REQUEST_EVENT)
                .unwrap();
            let id1 = approval1.payload["approvalId"].as_str().unwrap().to_owned();
            assert_eq!(svc.has_active_work(&app_rt).pending_approvals, 1);
            assert!(svc.respond_approval(&app_rt, &id1, WriteApprovalDecision::Allow));
            let resp1 = req1.await.unwrap();
            assert!(resp1.status().is_success());

            let cursor2 = bus.latest_seq();
            let r2 = router.clone();
            let t2 = token.clone();
            let req2 =
                tokio::spawn(async move { r2.oneshot(make_write(&t2, "现金B")).await.unwrap() });
            let ev2 = bus.wait_events_after(cursor2, 2_000).await;
            let id2 = ev2
                .events
                .iter()
                .find(|e| e.event == AGENT_APPROVAL_REQUEST_EVENT)
                .unwrap()
                .payload["approvalId"]
                .as_str()
                .unwrap()
                .to_owned();
            assert!(svc.respond_approval(&app_rt, &id2, WriteApprovalDecision::Deny));
            let resp2 = req2.await.unwrap();
            assert_eq!(resp2.status(), StatusCode::FORBIDDEN);

            let cursor3 = bus.latest_seq();
            let r3 = router.clone();
            let t3 = token.clone();
            let req3 =
                tokio::spawn(async move { r3.oneshot(make_write(&t3, "现金C")).await.unwrap() });
            let ev3 = bus.wait_events_after(cursor3, 2_000).await;
            let id3 = ev3
                .events
                .iter()
                .find(|e| e.event == AGENT_APPROVAL_REQUEST_EVENT)
                .unwrap()
                .payload["approvalId"]
                .as_str()
                .unwrap()
                .to_owned();
            svc.stop_generation(&app_rt, &session.id).await.unwrap();
            let resp3 = req3.await.unwrap();
            assert_eq!(resp3.status(), StatusCode::FORBIDDEN);
            assert!(
                adapter.handles.lock().unwrap()[0]
                    .cancelled
                    .load(Ordering::SeqCst)
            );
            let _ = id3;

            let cursor4 = bus.latest_seq();
            let r4 = router.clone();
            let t4 = token.clone();
            let req4 =
                tokio::spawn(async move { r4.oneshot(make_write(&t4, "现金D")).await.unwrap() });
            let ev4 = bus.wait_events_after(cursor4, 2_000).await;
            let id4 = ev4
                .events
                .iter()
                .find(|e| e.event == AGENT_APPROVAL_REQUEST_EVENT)
                .unwrap()
                .payload["approvalId"]
                .as_str()
                .unwrap()
                .to_owned();
            let allow_all = parse_write_approval_decision("allow_all_for_session").unwrap();
            assert!(svc.respond_approval(&app_rt, &id4, allow_all));
            let resp4 = req4.await.unwrap();
            assert!(resp4.status().is_success());
            assert_eq!(
                svc.session_store()
                    .get("fp-app", &session.id)
                    .unwrap()
                    .unwrap()
                    .approval_mode,
                ApprovalMode::AutoAllowSession
            );

            let resp5 = router.oneshot(make_write(&token, "现金E")).await.unwrap();
            assert!(resp5.status().is_success());
        });
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn teardown_revokes_tokens_denies_pending_approvals_stops_processes_and_keeps_index() {
        let (root, db_dir, bus, app_rt, svc, adapter) = setup_runtime("teardown");
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let session = svc
                .create_session(
                    "fp-lock",
                    AgentProvider::Pi,
                    "待清理会话".to_owned(),
                    None,
                    None,
                    ApprovalMode::Ask,
                )
                .unwrap();
            let _ = svc
                .resume_session(&app_rt, "fp-lock", db_dir, None, &session.id, Vec::new())
                .await
                .unwrap();
            app_rt.session_tokens.set_write_mode(
                &session.id,
                ledger_app_core::api_server::SessionWriteMode::Confirm,
            );
            let token = token_from_handle(&adapter.handles.lock().unwrap()[0]);
            let router = build_router(app_rt.api_state().unwrap());

            let cursor = bus.latest_seq();
            let r_pending = router.clone();
            let t_pending = token.clone();
            let pending_req = tokio::spawn(async move {
                r_pending
                    .oneshot(
                        Request::builder()
                            .method(Method::POST)
                            .uri("/api/v1/accounts")
                            .header("Host", "127.0.0.1:9527")
                            .header("Authorization", format!("Bearer {t_pending}"))
                            .header("Content-Type", "application/json")
                            .body(Body::from(
                                serde_json::json!({
                                    "name": "锁定前写入",
                                    "type": "cash",
                                    "currency_code": "CNY",
                                    "initial_balance_cents": 0,
                                })
                                .to_string(),
                            ))
                            .unwrap(),
                    )
                    .await
                    .unwrap()
            });
            let ev = bus.wait_events_after(cursor, 2_000).await;
            assert!(
                ev.events
                    .iter()
                    .any(|e| e.event == AGENT_APPROVAL_REQUEST_EVENT)
            );

            svc.teardown_agent_sessions(&app_rt).await;

            let denied = pending_req.await.unwrap();
            assert_eq!(denied.status(), StatusCode::FORBIDDEN);
            assert!(
                adapter.handles.lock().unwrap()[0]
                    .shutdown_called
                    .load(Ordering::SeqCst)
            );
            assert!(!svc.has_active_work(&app_rt).has_work);

            let after_revoked = router
                .oneshot(
                    Request::builder()
                        .uri("/api/v1/accounts")
                        .header("Host", "127.0.0.1:9527")
                        .header("Authorization", format!("Bearer {token}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(after_revoked.status(), StatusCode::UNAUTHORIZED);

            let preserved = svc.list_sessions(Some("fp-lock")).unwrap();
            assert_eq!(preserved.len(), 1);
            assert_eq!(preserved[0].id, session.id);
        });
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn single_book_mode_resolves_disjoint_sandbox_for_resume_stage_and_delete() {
        let root = scratch_dir("single-book");
        let data_and_db_dir = root.join("ledger-data");
        fs::create_dir_all(&data_and_db_dir).unwrap();
        let bus = Arc::new(NativeEventBus::new());
        let app_rt = Arc::new(AppRuntime::new(
            AppPaths {
                default_data_dir: data_and_db_dir.clone(),
                log_dir: root.join("logs"),
            },
            "0.1.0",
            bus.clone(),
            bus.clone(),
            bus.clone(),
        ));
        assert_eq!(app_rt.initialize().unwrap(), BootPhase::Ready);
        assert_eq!(app_rt.effective_db_dir(), data_and_db_dir);
        let svc = Arc::new(AgentService::with_config(
            app_rt.default_data_dir(),
            Arc::clone(&bus),
            "http://127.0.0.1:9527".to_owned(),
            Duration::from_millis(200),
        ));
        svc.wire_write_gate(&app_rt);
        let adapter = Arc::new(FakeAdapter {
            provider: AgentProvider::Pi,
            executable: root.join("fake-pi"),
            handles: Mutex::new(Vec::new()),
        });
        svc.register_adapter(Arc::clone(&adapter) as Arc<dyn AgentAdapter>);

        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let session = svc
                .create_session(
                    "fp-single",
                    AgentProvider::Pi,
                    "单账本会话".to_owned(),
                    None,
                    None,
                    ApprovalMode::AutoAllowSession,
                )
                .unwrap();

            let csv_path = root.join("single.csv");
            fs::write(&csv_path, b"date,amount\n2026-04-01,42\n").unwrap();
            let staged = svc
                .stage_attachment(&data_and_db_dir, &session.id, &csv_path, true)
                .unwrap();
            assert!(staged.read_only_copy);
            assert!(staged.path.exists());
            let canonical_db = fs::canonicalize(&data_and_db_dir).unwrap();
            let canonical_staged = fs::canonicalize(&staged.path).unwrap();
            assert!(!canonical_staged.starts_with(&canonical_db));

            let _ = svc
                .resume_session(
                    &app_rt,
                    "fp-single",
                    data_and_db_dir.clone(),
                    Some("默认账本".to_owned()),
                    &session.id,
                    vec![staged.clone()],
                )
                .await
                .unwrap();

            let cwd = adapter.handles.lock().unwrap()[0].cwd.clone();
            assert!(cwd.is_dir());
            let canonical_cwd = fs::canonicalize(&cwd).unwrap();
            assert!(!canonical_cwd.starts_with(&canonical_db));
            assert!(!canonical_db.starts_with(&canonical_cwd));
            assert!(
                app_rt
                    .default_data_dir()
                    .join("agent")
                    .join("sessions.json")
                    .exists()
            );

            assert!(
                svc.delete_session(&app_rt, "fp-single", &session.id)
                    .await
                    .unwrap()
            );
            assert!(!cwd.exists());
            assert!(!staged.path.exists());
        });
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn register_builtin_adapters_registers_all_providers() {
        let root = scratch_dir("builtin-adapters");
        let manager = AgentManager::new(
            Arc::new(SessionStore::new(&root)),
            Arc::new(SessionSandbox::new(&root)),
        );
        register_builtin_adapters(&manager);
        for provider in AgentProvider::ALL {
            let adapter = manager.adapter(provider).unwrap();
            assert_eq!(adapter.provider(), provider);
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn provider_configs_persist_enabled_allowlist_and_custom_models() {
        let (root, _db_dir, bus, _rt, svc, _adapter) = setup_runtime("configs");
        let initial = svc.get_provider_configs();
        assert_eq!(initial.len(), AgentProvider::ALL.len());
        let pi_init = initial
            .iter()
            .find(|c| c.provider == AgentProvider::Pi)
            .unwrap();
        assert!(pi_init.enabled);
        assert!(pi_init.enabled_models.is_none());

        let rt = tokio::runtime::Runtime::new().unwrap();
        let disabled = rt
            .block_on(svc.set_provider_enabled(AgentProvider::Pi, false))
            .unwrap();
        assert!(!disabled.enabled);
        let reenabled = rt
            .block_on(svc.set_provider_enabled(AgentProvider::Pi, true))
            .unwrap();
        assert!(reenabled.enabled);
        let disabled = rt
            .block_on(svc.set_provider_enabled(AgentProvider::Pi, false))
            .unwrap();
        assert!(!disabled.enabled);

        struct MissingAdapter(AgentProvider);

        impl AgentAdapter for MissingAdapter {
            fn provider(&self) -> AgentProvider {
                self.0
            }

            fn probe(&self, _custom_path: Option<&Path>) -> BoxFuture<'_, ProviderStatus> {
                let provider = self.0;
                Box::pin(async move {
                    ProviderStatus {
                        provider,
                        availability: AgentAvailability::Missing,
                        executable_path: None,
                        source: None,
                        auth_hint: None,
                        version: None,
                        detail: None,
                    }
                })
            }

            fn start_session(
                &self,
                _req: LaunchSessionRequest,
                _sink: Arc<dyn AgentEventSink>,
            ) -> BoxFuture<'_, AppResult<Arc<dyn AgentSessionHandle>>> {
                Box::pin(async {
                    Err(ledger_app_core::ledger_infra::error::AppError::coded(
                        "agent.provider-unavailable",
                        "unused",
                    ))
                })
            }
        }

        svc.register_adapter(Arc::new(MissingAdapter(AgentProvider::Codex)));
        let missing_enable = rt.block_on(svc.set_provider_enabled(AgentProvider::Codex, true));
        assert!(
            missing_enable
                .unwrap_err()
                .is_code("agent.provider-unavailable")
        );
        let missing_disable = rt
            .block_on(svc.set_provider_enabled(AgentProvider::Codex, false))
            .unwrap();
        assert!(!missing_disable.enabled);

        let allowlist = svc
            .set_provider_enabled_models(
                AgentProvider::Pi,
                Some(vec!["m1".to_owned(), " m1 ".to_owned(), "m2".to_owned()]),
            )
            .unwrap();
        assert_eq!(
            allowlist.enabled_models,
            Some(vec!["m1".to_owned(), "m2".to_owned()])
        );

        let with_custom = svc
            .set_provider_custom_models(AgentProvider::Pi, vec!["my-custom".to_owned()])
            .unwrap();
        assert_eq!(with_custom.custom_models, vec!["my-custom".to_owned()]);
        assert_eq!(
            with_custom.enabled_models,
            Some(vec![
                "m1".to_owned(),
                "m2".to_owned(),
                "my-custom".to_owned()
            ])
        );

        let reloaded = AgentService::with_config(
            &root.join("app"),
            bus,
            "http://127.0.0.1:9527".to_owned(),
            Duration::from_millis(50),
        );
        let pi_reloaded = reloaded
            .get_provider_configs()
            .into_iter()
            .find(|c| c.provider == AgentProvider::Pi)
            .unwrap();
        assert!(!pi_reloaded.enabled);
        assert_eq!(
            pi_reloaded.enabled_models,
            Some(vec![
                "m1".to_owned(),
                "m2".to_owned(),
                "my-custom".to_owned()
            ])
        );
        assert_eq!(pi_reloaded.custom_models, vec!["my-custom".to_owned()]);

        let reset = reloaded
            .set_provider_enabled_models(AgentProvider::Pi, None)
            .unwrap();
        assert!(reset.enabled_models.is_none());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn session_history_persists_across_service_recreation_and_isolates_by_book() {
        use ledger_app_core::agent::{TranscriptEntry, TranscriptNoticeReason, TranscriptStore};

        let (root, db_dir, bus, app_rt, svc, adapter) = setup_runtime("history-persist");
        let rt = tokio::runtime::Runtime::new().unwrap();
        let (session_id, tok) = rt.block_on(async {
            let s1 = svc
                .create_session(
                    "fp-book-a",
                    AgentProvider::Pi,
                    "历史回放测试".to_owned(),
                    None,
                    None,
                    ApprovalMode::AutoAllowSession,
                )
                .unwrap();
            let _ = svc
                .resume_session(&app_rt, "fp-book-a", db_dir, None, &s1.id, Vec::new())
                .await
                .unwrap();
            let handle = adapter.handles.lock().unwrap()[0].clone();
            let tok = token_from_handle(&handle);
            svc.send_message(&s1.id, format!("查询最近交易 Bearer {tok}"), Vec::new())
                .await
                .unwrap();
            handle.sink.emit(AgentEvent::MessageDelta {
                session_id: s1.id.clone(),
                text: "这是流式回复的前半段".to_owned(),
                channel: ledger_app_core::agent::MessageChannel::Assistant,
            });
            handle.sink.emit(AgentEvent::MessageDelta {
                session_id: s1.id.clone(),
                text: "与后半段".to_owned(),
                channel: ledger_app_core::agent::MessageChannel::Assistant,
            });
            svc.teardown_agent_sessions(&app_rt).await;
            (s1.id, tok)
        });

        let reloaded = AgentService::with_config(
            &root.join("app"),
            bus,
            "http://127.0.0.1:9527".to_owned(),
            Duration::from_millis(50),
        );
        let outcome = reloaded
            .get_session_history("fp-book-a", &session_id)
            .unwrap();
        assert!(!outcome.active);
        assert_eq!(outcome.entries.len(), 3);
        assert!(matches!(
            &outcome.entries[0],
            TranscriptEntry::User { text, .. }
                if text.contains("查询最近交易")
                    && !text.contains(&tok)
                    && text.contains(ledger_app_core::redact::REDACTED)
        ));
        assert!(matches!(
            &outcome.entries[1],
            TranscriptEntry::Assistant { text, .. } if text == "reply这是流式回复的前半段与后半段"
        ));
        assert!(matches!(
            &outcome.entries[2],
            TranscriptEntry::Notice {
                reason: TranscriptNoticeReason::Interrupted,
                ..
            }
        ));

        let cross_book = reloaded.get_session_history("fp-book-b", &session_id);
        assert!(cross_book.unwrap_err().is_code("agent.session-not-found"));

        let transcript_path = TranscriptStore::new(&root.join("app"))
            .transcript_path(&session_id)
            .unwrap();
        assert!(transcript_path.exists());
        assert!(!transcript_path.starts_with(root.join("db")));

        rt.block_on(async {
            assert!(
                reloaded
                    .delete_session(&app_rt, "fp-book-a", &session_id)
                    .await
                    .unwrap()
            );
        });
        assert!(!transcript_path.exists());
        let _ = fs::remove_dir_all(&root);
    }
}
