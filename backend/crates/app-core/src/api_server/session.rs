use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use sha2::{Digest, Sha256};
use tokio::sync::watch;

use super::auth::{constant_time_digest_matches, generate_api_token};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SessionWriteMode {
    Confirm,
    #[default]
    AllowAll,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionTokenContext {
    pub session_id: String,
    pub book_fingerprint: String,
}

pub(crate) struct VerifiedSession {
    pub ctx: SessionTokenContext,
    pub cancel_rx: watch::Receiver<bool>,
}

#[derive(Clone)]
pub struct ExternalAccessSwitch {
    enabled: Arc<AtomicBool>,
}

impl Default for ExternalAccessSwitch {
    fn default() -> Self {
        Self::new(false)
    }
}

impl ExternalAccessSwitch {
    pub fn new(enabled: bool) -> Self {
        Self {
            enabled: Arc::new(AtomicBool::new(enabled)),
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled.load(Ordering::Acquire)
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::Release);
    }
}

struct SessionEntry {
    session_id: String,
    book_fingerprint: String,
    token_hash: [u8; 32],
    token_len: usize,
    write_mode: SessionWriteMode,
    cancel_tx: watch::Sender<bool>,
}

impl std::fmt::Debug for SessionEntry {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SessionEntry")
            .field("session_id", &self.session_id)
            .field("book_fingerprint", &self.book_fingerprint)
            .field("write_mode", &self.write_mode)
            .finish_non_exhaustive()
    }
}

#[derive(Default)]
struct SessionTokenRegistryInner {
    active_book_fingerprint: Option<String>,
    entries: HashMap<String, SessionEntry>,
}

#[derive(Clone, Default)]
pub struct SessionTokenRegistry {
    inner: Arc<Mutex<SessionTokenRegistryInner>>,
}

impl SessionTokenRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn issue(
        &self,
        session_id: impl Into<String>,
        book_fingerprint: impl Into<String>,
    ) -> String {
        let session_id = session_id.into();
        let book_fingerprint = book_fingerprint.into();
        let token = generate_api_token();
        let digest = Sha256::digest(token.as_bytes());
        let mut token_hash = [0u8; 32];
        token_hash.copy_from_slice(&digest);
        let (cancel_tx, _) = watch::channel(false);
        let entry = SessionEntry {
            session_id: session_id.clone(),
            book_fingerprint,
            token_hash,
            token_len: token.len(),
            write_mode: SessionWriteMode::AllowAll,
            cancel_tx,
        };
        let prev = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.entries.insert(session_id, entry)
        };
        if let Some(old) = prev {
            let _ = old.cancel_tx.send(true);
        }
        token
    }

    pub fn set_active_book_fingerprint(&self, book_fingerprint: Option<String>) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.active_book_fingerprint = book_fingerprint;
    }

    pub fn active_book_fingerprint(&self) -> Option<String> {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.active_book_fingerprint.clone()
    }

    pub fn revoke_session(&self, session_id: &str) -> bool {
        let removed = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.entries.remove(session_id)
        };
        if let Some(entry) = removed {
            let _ = entry.cancel_tx.send(true);
            true
        } else {
            false
        }
    }

    pub fn revoke_other_books(&self, current_book_fingerprint: &str) -> Vec<String> {
        let removed: Vec<SessionEntry> = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let stale_ids: Vec<String> = guard
                .entries
                .iter()
                .filter(|(_, entry)| entry.book_fingerprint != current_book_fingerprint)
                .map(|(id, _)| id.clone())
                .collect();
            stale_ids
                .into_iter()
                .filter_map(|id| guard.entries.remove(&id))
                .collect()
        };
        let mut ids = Vec::with_capacity(removed.len());
        for entry in removed {
            let _ = entry.cancel_tx.send(true);
            ids.push(entry.session_id);
        }
        ids
    }

    pub fn revoke_all(&self) -> Vec<String> {
        let removed: Vec<SessionEntry> = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.entries.drain().map(|(_, entry)| entry).collect()
        };
        let mut ids = Vec::with_capacity(removed.len());
        for entry in removed {
            let _ = entry.cancel_tx.send(true);
            ids.push(entry.session_id);
        }
        ids
    }

    pub fn cancel_pending_for_session(&self, session_id: &str) -> bool {
        let old_tx = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(entry) = guard.entries.get_mut(session_id) else {
                return false;
            };
            let (fresh_tx, _) = watch::channel(false);
            std::mem::replace(&mut entry.cancel_tx, fresh_tx)
        };
        let _ = old_tx.send(true);
        true
    }

    pub fn write_mode(&self, session_id: &str) -> Option<SessionWriteMode> {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.entries.get(session_id).map(|entry| entry.write_mode)
    }

    pub fn set_write_mode(&self, session_id: &str, mode: SessionWriteMode) -> bool {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let Some(entry) = guard.entries.get_mut(session_id) else {
            return false;
        };
        entry.write_mode = mode;
        true
    }

    pub fn is_session_active(&self, session_id: &str) -> bool {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.entries.contains_key(session_id)
    }

    pub fn active_count(&self) -> usize {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.entries.len()
    }

    pub(crate) fn authenticate(&self, provided: &str) -> Option<VerifiedSession> {
        let provided_digest = Sha256::digest(provided.as_bytes());
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let mut matched: Option<VerifiedSession> = None;
        for entry in guard.entries.values() {
            let digest_ok = constant_time_digest_matches(
                provided_digest.as_slice(),
                provided.len(),
                &entry.token_hash,
                entry.token_len,
            );
            let fingerprint_ok = guard
                .active_book_fingerprint
                .as_deref()
                .is_some_and(|active| entry.book_fingerprint == active);
            if digest_ok && fingerprint_ok {
                matched = Some(VerifiedSession {
                    ctx: SessionTokenContext {
                        session_id: entry.session_id.clone(),
                        book_fingerprint: entry.book_fingerprint.clone(),
                    },
                    cancel_rx: entry.cancel_tx.subscribe(),
                });
            }
        }
        matched
    }
}
