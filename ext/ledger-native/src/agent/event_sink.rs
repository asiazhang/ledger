use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use ledger_app_core::agent::{
    AgentEvent, AgentEventSink, AgentProvider, SessionStore, TranscriptRecorder,
};

use super::prefs::{load_provider_prefs, save_provider_prefs};
use crate::support::NativeEventBus;

pub(super) struct NativeAgentEventSink {
    pub(super) bus: Arc<NativeEventBus>,
    pub(super) store: Arc<SessionStore>,
    pub(super) transcript_recorder: Arc<TranscriptRecorder>,
    pub(super) session_books: Arc<Mutex<BTreeMap<String, String>>>,
    pub(super) session_providers: Arc<Mutex<BTreeMap<String, AgentProvider>>>,
    pub(super) prefs_path: PathBuf,
    pub(super) prefs_lock: Arc<Mutex<()>>,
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
