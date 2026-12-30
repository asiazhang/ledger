use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::Utc;
use ledger_infra::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::agent::types::{AgentProvider, ApprovalMode};

const INDEX_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentSessionRecord {
    pub id: String,
    pub book_fingerprint: String,
    pub provider: AgentProvider,
    pub native_session_id: Option<String>,
    pub title: String,
    pub model: Option<String>,
    #[serde(default)]
    pub thinking_level: Option<String>,
    pub approval_mode: ApprovalMode,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone)]
pub struct CreateSessionInput {
    pub book_fingerprint: String,
    pub provider: AgentProvider,
    pub title: String,
    pub model: Option<String>,
    pub thinking_level: Option<String>,
    pub approval_mode: ApprovalMode,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SessionIndexFile {
    version: u32,
    buckets: BTreeMap<String, Vec<AgentSessionRecord>>,
}

impl Default for SessionIndexFile {
    fn default() -> Self {
        Self {
            version: INDEX_VERSION,
            buckets: BTreeMap::new(),
        }
    }
}

pub struct SessionStore {
    index_path: PathBuf,
    lock: Mutex<()>,
}

impl SessionStore {
    pub fn new(app_data_dir: &Path) -> Self {
        Self::with_index_path(app_data_dir.join("agent").join("sessions.json"))
    }

    pub fn with_index_path(index_path: PathBuf) -> Self {
        Self {
            index_path,
            lock: Mutex::new(()),
        }
    }

    pub fn index_path(&self) -> &Path {
        &self.index_path
    }

    pub fn list(&self, book_fingerprint: &str) -> Result<Vec<AgentSessionRecord>> {
        let key = validate_book_fingerprint(book_fingerprint)?;
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let index = self.load_unlocked()?;
        let mut records = index.buckets.get(&key).cloned().unwrap_or_default();
        records.sort_by(|a, b| {
            b.updated_at
                .cmp(&a.updated_at)
                .then_with(|| b.id.cmp(&a.id))
        });
        Ok(records)
    }

    pub fn get(
        &self,
        book_fingerprint: &str,
        session_id: &str,
    ) -> Result<Option<AgentSessionRecord>> {
        let key = validate_book_fingerprint(book_fingerprint)?;
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let index = self.load_unlocked()?;
        Ok(index
            .buckets
            .get(&key)
            .and_then(|items| items.iter().find(|r| r.id == session_id).cloned()))
    }

    pub fn create(&self, input: CreateSessionInput) -> Result<AgentSessionRecord> {
        let key = validate_book_fingerprint(&input.book_fingerprint)?;
        let title = validate_title(&input.title)?;
        let now = Utc::now().to_rfc3339();
        let record = AgentSessionRecord {
            id: Uuid::now_v7().to_string(),
            book_fingerprint: key.clone(),
            provider: input.provider,
            native_session_id: None,
            title,
            model: normalize_optional(input.model),
            thinking_level: normalize_optional(input.thinking_level),
            approval_mode: input.approval_mode,
            created_at: now.clone(),
            updated_at: now,
        };
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut index = self.load_unlocked()?;
        index.buckets.entry(key).or_default().push(record.clone());
        self.save_unlocked(&index)?;
        Ok(record)
    }

    pub fn rename(
        &self,
        book_fingerprint: &str,
        session_id: &str,
        title: &str,
    ) -> Result<AgentSessionRecord> {
        let trimmed = validate_title(title)?;
        self.mutate_session(book_fingerprint, session_id, |record| {
            record.title = trimmed;
        })
    }

    pub fn update_native_session_id(
        &self,
        book_fingerprint: &str,
        session_id: &str,
        native_session_id: Option<String>,
    ) -> Result<AgentSessionRecord> {
        let normalized = normalize_optional(native_session_id);
        self.mutate_session(book_fingerprint, session_id, |record| {
            record.native_session_id = normalized;
        })
    }

    pub fn update_model(
        &self,
        book_fingerprint: &str,
        session_id: &str,
        model: Option<String>,
    ) -> Result<AgentSessionRecord> {
        let normalized = normalize_optional(model);
        self.mutate_session(book_fingerprint, session_id, |record| {
            record.model = normalized;
        })
    }

    pub fn update_thinking_level(
        &self,
        book_fingerprint: &str,
        session_id: &str,
        thinking_level: Option<String>,
    ) -> Result<AgentSessionRecord> {
        let normalized = normalize_optional(thinking_level);
        self.mutate_session(book_fingerprint, session_id, |record| {
            record.thinking_level = normalized;
        })
    }

    pub fn update_approval_mode(
        &self,
        book_fingerprint: &str,
        session_id: &str,
        approval_mode: ApprovalMode,
    ) -> Result<AgentSessionRecord> {
        self.mutate_session(book_fingerprint, session_id, |record| {
            record.approval_mode = approval_mode;
        })
    }

    pub fn delete(&self, book_fingerprint: &str, session_id: &str) -> Result<bool> {
        let key = validate_book_fingerprint(book_fingerprint)?;
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut index = self.load_unlocked()?;
        let Some(items) = index.buckets.get_mut(&key) else {
            return Ok(false);
        };
        let before = items.len();
        items.retain(|r| r.id != session_id);
        let removed = items.len() != before;
        if removed {
            if items.is_empty() {
                index.buckets.remove(&key);
            }
            self.save_unlocked(&index)?;
        }
        Ok(removed)
    }

    pub fn ensure_provider_match(
        &self,
        book_fingerprint: &str,
        session_id: &str,
        requested: AgentProvider,
    ) -> Result<AgentSessionRecord> {
        let record = self
            .get(book_fingerprint, session_id)?
            .ok_or_else(|| session_not_found(session_id))?;
        if record.provider != requested {
            return Err(AppError::codedp(
                "agent.provider-mismatch",
                format!(
                    "会话绑定 Provider 为 {}，不允许切换为 {}",
                    record.provider, requested
                ),
                &[record.provider.as_str(), requested.as_str()],
            ));
        }
        Ok(record)
    }

    fn mutate_session<F>(
        &self,
        book_fingerprint: &str,
        session_id: &str,
        apply: F,
    ) -> Result<AgentSessionRecord>
    where
        F: FnOnce(&mut AgentSessionRecord),
    {
        let key = validate_book_fingerprint(book_fingerprint)?;
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut index = self.load_unlocked()?;
        let record = index
            .buckets
            .get_mut(&key)
            .and_then(|items| items.iter_mut().find(|r| r.id == session_id))
            .ok_or_else(|| session_not_found(session_id))?;
        apply(record);
        record.updated_at = Utc::now().to_rfc3339();
        let updated = record.clone();
        self.save_unlocked(&index)?;
        Ok(updated)
    }

    fn load_unlocked(&self) -> Result<SessionIndexFile> {
        if !self.index_path.exists() {
            return Ok(SessionIndexFile::default());
        }
        let raw = fs::read_to_string(&self.index_path)?;
        if raw.trim().is_empty() {
            return Ok(SessionIndexFile::default());
        }
        let parsed: SessionIndexFile = serde_json::from_str(&raw)?;
        Ok(parsed)
    }

    fn save_unlocked(&self, index: &SessionIndexFile) -> Result<()> {
        let parent = self
            .index_path
            .parent()
            .ok_or_else(|| AppError::Io("会话索引文件路径缺少父目录".to_string()))?;
        fs::create_dir_all(parent)?;
        let serialized = serde_json::to_vec_pretty(index)?;
        let tmp_name = format!(".sessions.{}.tmp", Uuid::now_v7());
        let tmp_path = parent.join(tmp_name);
        let mut file = File::create(&tmp_path)?;
        if let Err(err) = file.write_all(&serialized).and_then(|()| file.sync_all()) {
            let _ = fs::remove_file(&tmp_path);
            return Err(err.into());
        }
        drop(file);
        if let Err(err) = fs::rename(&tmp_path, &self.index_path) {
            let _ = fs::remove_file(&tmp_path);
            return Err(err.into());
        }
        Ok(())
    }
}

fn validate_book_fingerprint(book_fingerprint: &str) -> Result<String> {
    let trimmed = book_fingerprint.trim();
    if trimmed.is_empty() {
        return Err(AppError::coded(
            "agent.book-fingerprint-empty",
            "账本指纹不能为空",
        ));
    }
    Ok(trimmed.to_string())
}

fn validate_title(title: &str) -> Result<String> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return Err(AppError::coded(
            "agent.session-title-empty",
            "会话标题不能为空",
        ));
    }
    Ok(trimmed.to_string())
}

fn normalize_optional(value: Option<String>) -> Option<String> {
    value.and_then(|v| {
        let trimmed = v.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    })
}

fn session_not_found(session_id: &str) -> AppError {
    AppError::codedp_not_found(
        "agent.session-not-found",
        format!("会话不存在: {session_id}"),
        &[session_id],
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use uuid::Uuid;

    fn temp_data_dir(label: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("ledger-agent-store-{label}-{}", Uuid::now_v7()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn isolates_sessions_by_book_fingerprint_and_supports_crud() {
        let data_dir = temp_data_dir("crud");
        let store = SessionStore::new(&data_dir);
        assert!(store.index_path().starts_with(&data_dir));
        assert!(!store.index_path().ends_with("ledger.db"));
        assert!(!store.index_path().ends_with("sync.db"));

        let s1 = store
            .create(CreateSessionInput {
                book_fingerprint: "fp-book-a".into(),
                provider: AgentProvider::Pi,
                title: "账单导入".into(),
                model: Some("claude-sonnet".into()),
                thinking_level: Some("high".into()),
                approval_mode: ApprovalMode::AutoAllowSession,
            })
            .unwrap();
        let s2 = store
            .create(CreateSessionInput {
                book_fingerprint: "fp-book-b".into(),
                provider: AgentProvider::Codex,
                title: "另一本账本".into(),
                model: None,
                thinking_level: None,
                approval_mode: ApprovalMode::AutoAllowSession,
            })
            .unwrap();

        let book_a = store.list("fp-book-a").unwrap();
        assert_eq!(book_a.len(), 1);
        assert_eq!(book_a[0].id, s1.id);
        assert_eq!(store.list("fp-book-b").unwrap()[0].id, s2.id);
        assert!(store.get("fp-book-b", &s1.id).unwrap().is_none());

        let renamed = store.rename("fp-book-a", &s1.id, "四月对账").unwrap();
        assert_eq!(renamed.title, "四月对账");

        let with_native = store
            .update_native_session_id("fp-book-a", &s1.id, Some("native-pi-123".into()))
            .unwrap();
        assert_eq!(
            with_native.native_session_id.as_deref(),
            Some("native-pi-123")
        );

        let with_model = store
            .update_model("fp-book-a", &s1.id, Some("gpt-5".into()))
            .unwrap();
        assert_eq!(with_model.model.as_deref(), Some("gpt-5"));

        let with_mode = store
            .update_approval_mode("fp-book-a", &s1.id, ApprovalMode::AutoAllowSession)
            .unwrap();
        assert_eq!(with_mode.approval_mode, ApprovalMode::AutoAllowSession);

        let with_thinking = store
            .update_thinking_level("fp-book-a", &s1.id, Some("xhigh".into()))
            .unwrap();
        assert_eq!(with_thinking.thinking_level.as_deref(), Some("xhigh"));

        assert!(store.delete("fp-book-a", &s1.id).unwrap());
        assert!(!store.delete("fp-book-a", &s1.id).unwrap());
        assert!(store.list("fp-book-a").unwrap().is_empty());
        assert_eq!(store.list("fp-book-b").unwrap().len(), 1);

        let _ = fs::remove_dir_all(&data_dir);
    }

    #[test]
    fn persists_only_lightweight_metadata_without_message_bodies() {
        let data_dir = temp_data_dir("metadata");
        let store = SessionStore::new(&data_dir);
        let _ = store
            .create(CreateSessionInput {
                book_fingerprint: "fp-1".into(),
                provider: AgentProvider::Claude,
                title: "轻元数据测试".into(),
                model: Some("opus".into()),
                thinking_level: None,
                approval_mode: ApprovalMode::AutoAllowSession,
            })
            .unwrap();

        let raw = fs::read_to_string(store.index_path()).unwrap();
        let json: serde_json::Value = serde_json::from_str(&raw).unwrap();
        let entry = &json["buckets"]["fp-1"][0];
        let obj = entry.as_object().unwrap();
        for forbidden in ["messages", "history", "context", "transcript", "token"] {
            assert!(
                !obj.contains_key(forbidden),
                "unexpected field {forbidden} in {raw}"
            );
        }

        let _ = fs::remove_dir_all(&data_dir);
    }

    #[test]
    fn rejects_cross_provider_resume_and_empty_fingerprint() {
        let data_dir = temp_data_dir("mismatch");
        let store = SessionStore::new(&data_dir);
        let err = store
            .create(CreateSessionInput {
                book_fingerprint: "   ".into(),
                provider: AgentProvider::Dsh,
                title: "空指纹".into(),
                model: None,
                thinking_level: None,
                approval_mode: ApprovalMode::AutoAllowSession,
            })
            .unwrap_err();
        assert!(err.is_code("agent.book-fingerprint-empty"));

        let created = store
            .create(CreateSessionInput {
                book_fingerprint: "fp-a".into(),
                provider: AgentProvider::Dsh,
                title: "绑定 DSH".into(),
                model: None,
                thinking_level: None,
                approval_mode: ApprovalMode::AutoAllowSession,
            })
            .unwrap();
        assert!(
            store
                .ensure_provider_match("fp-a", &created.id, AgentProvider::Dsh)
                .is_ok()
        );
        let mismatch = store
            .ensure_provider_match("fp-a", &created.id, AgentProvider::Pi)
            .unwrap_err();
        assert!(mismatch.is_code("agent.provider-mismatch"));

        let _ = fs::remove_dir_all(&data_dir);
    }
}
