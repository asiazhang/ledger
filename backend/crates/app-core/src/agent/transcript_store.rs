use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use chrono::Utc;
use ledger_infra::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::agent::sandbox::validate_session_id;
use crate::agent::types::{
    AgentAttachment, AgentEvent, DoneReason, MessageChannel, PermissionDecision,
};
use crate::redact::{redact_json_value, redact_text};

pub const TOOL_PAYLOAD_MAX_BYTES: usize = 64 * 1024;
pub const ITEM_TEXT_MAX_BYTES: usize = 256 * 1024;
pub const TRUNCATED_MARKER: &str = "…[truncated]";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TranscriptNoticeReason {
    Cancelled,
    Failed,
    Interrupted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TranscriptPermissionStatus {
    Pending,
    AllowOnce,
    AllowSession,
    Deny,
}

impl From<PermissionDecision> for TranscriptPermissionStatus {
    fn from(value: PermissionDecision) -> Self {
        match value {
            PermissionDecision::AllowOnce => Self::AllowOnce,
            PermissionDecision::AllowSession => Self::AllowSession,
            PermissionDecision::Deny => Self::Deny,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TranscriptEntry {
    User {
        id: String,
        text: String,
        #[serde(default)]
        attachments: Vec<AgentAttachment>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        timestamp_ms: Option<i64>,
    },
    Assistant {
        id: String,
        text: String,
    },
    Thinking {
        id: String,
        text: String,
    },
    Tool {
        id: String,
        call_id: String,
        tool_name: String,
        arguments_text: String,
        output_text: Option<String>,
        is_error: bool,
        finished: bool,
    },
    Permission {
        id: String,
        request_id: String,
        permission_kind: String,
        summary: String,
        details_text: String,
        status: TranscriptPermissionStatus,
    },
    Error {
        id: String,
        code: Option<String>,
        message: String,
        recoverable: bool,
    },
    Notice {
        id: String,
        reason: TranscriptNoticeReason,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum TranscriptRecord {
    User {
        id: String,
        text: String,
        #[serde(default)]
        attachments: Vec<AgentAttachment>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        timestamp_ms: Option<i64>,
    },
    Assistant {
        id: String,
        text: String,
    },
    Thinking {
        id: String,
        text: String,
    },
    ToolCall {
        id: String,
        call_id: String,
        tool_name: String,
        arguments_text: String,
    },
    ToolResult {
        id: String,
        call_id: String,
        tool_name: String,
        output_text: String,
        is_error: bool,
    },
    PermissionRequest {
        id: String,
        request_id: String,
        permission_kind: String,
        summary: String,
        details_text: String,
    },
    PermissionResolution {
        request_id: String,
        status: TranscriptPermissionStatus,
    },
    Error {
        id: String,
        code: Option<String>,
        message: String,
        recoverable: bool,
    },
    Notice {
        id: String,
        reason: TranscriptNoticeReason,
    },
}

fn json_string_bytes(text: &str) -> usize {
    serde_json::to_string(text)
        .map(|s| s.len())
        .unwrap_or(text.len() + 2)
}

pub fn truncate_utf8_json_bytes(text: &str, max_bytes: usize) -> String {
    if json_string_bytes(text) <= max_bytes {
        return text.to_string();
    }
    let marker_json_bytes = json_string_bytes(TRUNCATED_MARKER);
    if max_bytes <= marker_json_bytes {
        return TRUNCATED_MARKER.to_string();
    }
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut lo = 0usize;
    let mut hi = chars.len();
    let mut best = 0usize;
    while lo <= hi {
        let mid = (lo + hi) / 2;
        let end = if mid == chars.len() {
            text.len()
        } else {
            chars[mid].0
        };
        let candidate = format!("{}{TRUNCATED_MARKER}", &text[..end]);
        if json_string_bytes(&candidate) <= max_bytes {
            best = end;
            lo = mid + 1;
        } else if mid == 0 {
            break;
        } else {
            hi = mid - 1;
        }
    }
    format!("{}{TRUNCATED_MARKER}", &text[..best])
}

fn format_redacted_value(value: &serde_json::Value, secrets: &[&str]) -> String {
    if value.is_null() {
        return String::new();
    }
    if let Some(s) = value.as_str() {
        return redact_text(s, secrets);
    }
    let redacted = redact_json_value(value, secrets);
    serde_json::to_string_pretty(&redacted)
        .unwrap_or_else(|_| redact_text(&redacted.to_string(), secrets))
}

fn ensure_private_dir(path: &Path) -> Result<()> {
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

fn open_append_private(path: &Path) -> Result<File> {
    let mut opts = OpenOptions::new();
    opts.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let file = opts.open(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = file.metadata()?.permissions();
        if perms.mode() & 0o777 != 0o600 {
            perms.set_mode(0o600);
            let _ = file.set_permissions(perms);
        }
    }
    Ok(file)
}

fn next_id(prefix: &str) -> String {
    format!("{prefix}-{}", Uuid::now_v7())
}

pub struct TranscriptStore {
    root_dir: PathBuf,
    lock: Mutex<()>,
}

impl TranscriptStore {
    pub fn new(app_data_dir: &Path) -> Self {
        Self::with_root_dir(app_data_dir.join("agent").join("transcripts"))
    }

    pub fn with_root_dir(root_dir: PathBuf) -> Self {
        Self {
            root_dir,
            lock: Mutex::new(()),
        }
    }

    pub fn root_dir(&self) -> &Path {
        &self.root_dir
    }

    pub fn transcript_path(&self, session_id: &str) -> Result<PathBuf> {
        validate_session_id(session_id)?;
        Ok(self.root_dir.join(format!("{session_id}.jsonl")))
    }

    pub fn load_entries(&self, session_id: &str) -> Result<Vec<TranscriptEntry>> {
        let path = self.transcript_path(session_id)?;
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        if !path.exists() {
            return Ok(Vec::new());
        }
        let file = File::open(&path)?;
        let reader = BufReader::new(file);
        let mut records = Vec::new();
        for (line_no, line_res) in reader.lines().enumerate() {
            let line = match line_res {
                Ok(l) => l,
                Err(err) => {
                    tracing::warn!(
                        session_id = %session_id,
                        line_no = line_no + 1,
                        error = %err,
                        "读取会话转录行失败，已跳过"
                    );
                    continue;
                }
            };
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            match serde_json::from_str::<TranscriptRecord>(trimmed) {
                Ok(rec) => records.push(rec),
                Err(err) => {
                    tracing::warn!(
                        session_id = %session_id,
                        line_no = line_no + 1,
                        error = %err,
                        "解析会话转录行失败，已跳过损坏行"
                    );
                }
            }
        }
        Ok(fold_records(records))
    }

    pub fn delete(&self, session_id: &str) -> Result<bool> {
        let path = self.transcript_path(session_id)?;
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        if !path.exists() {
            return Ok(false);
        }
        fs::remove_file(&path)?;
        Ok(true)
    }

    fn append_records(&self, session_id: &str, records: &[TranscriptRecord]) -> Result<()> {
        if records.is_empty() {
            return Ok(());
        }
        let path = self.transcript_path(session_id)?;
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        ensure_private_dir(&self.root_dir)?;
        let mut file = open_append_private(&path)?;
        for rec in records {
            let mut line = serde_json::to_vec(rec)?;
            line.push(b'\n');
            file.write_all(&line)?;
        }
        file.flush()?;
        Ok(())
    }

    fn validate_file_error_free(&self, session_id: &str) -> Result<()> {
        let _ = self.transcript_path(session_id)?;
        Ok(())
    }
}

fn fold_records(records: Vec<TranscriptRecord>) -> Vec<TranscriptEntry> {
    let mut entries: Vec<TranscriptEntry> = Vec::new();
    let mut tool_index_by_call_id: BTreeMap<String, usize> = BTreeMap::new();
    let mut perm_index_by_request_id: BTreeMap<String, usize> = BTreeMap::new();

    for rec in records {
        match rec {
            TranscriptRecord::User {
                id,
                text,
                attachments,
                timestamp_ms,
            } => entries.push(TranscriptEntry::User {
                id,
                text,
                attachments,
                timestamp_ms,
            }),
            TranscriptRecord::Assistant { id, text } => {
                if let Some(TranscriptEntry::Assistant { text: prev, .. }) = entries.last_mut() {
                    prev.push_str(&text);
                    *prev = truncate_utf8_json_bytes(prev, ITEM_TEXT_MAX_BYTES);
                } else {
                    entries.push(TranscriptEntry::Assistant { id, text });
                }
            }
            TranscriptRecord::Thinking { id, text } => {
                if let Some(TranscriptEntry::Thinking { text: prev, .. }) = entries.last_mut() {
                    prev.push_str(&text);
                    *prev = truncate_utf8_json_bytes(prev, ITEM_TEXT_MAX_BYTES);
                } else {
                    entries.push(TranscriptEntry::Thinking { id, text });
                }
            }
            TranscriptRecord::ToolCall {
                id,
                call_id,
                tool_name,
                arguments_text,
            } => {
                let bounded_args =
                    truncate_utf8_json_bytes(&arguments_text, TOOL_PAYLOAD_MAX_BYTES);
                if let Some(&idx) = tool_index_by_call_id.get(&call_id)
                    && let Some(TranscriptEntry::Tool {
                        tool_name: existing_name,
                        arguments_text: existing_args,
                        ..
                    }) = entries.get_mut(idx)
                {
                    *existing_name = tool_name;
                    *existing_args = bounded_args;
                    continue;
                }
                let idx = entries.len();
                tool_index_by_call_id.insert(call_id.clone(), idx);
                entries.push(TranscriptEntry::Tool {
                    id,
                    call_id,
                    tool_name,
                    arguments_text: bounded_args,
                    output_text: None,
                    is_error: false,
                    finished: false,
                });
            }
            TranscriptRecord::ToolResult {
                id,
                call_id,
                tool_name,
                output_text,
                is_error,
            } => {
                if let Some(&idx) = tool_index_by_call_id.get(&call_id)
                    && let Some(TranscriptEntry::Tool {
                        tool_name: existing_name,
                        arguments_text,
                        output_text: existing_out,
                        is_error: existing_err,
                        finished,
                        ..
                    }) = entries.get_mut(idx)
                {
                    let args_bytes = json_string_bytes(arguments_text);
                    let remaining = TOOL_PAYLOAD_MAX_BYTES.saturating_sub(args_bytes).max(1024);
                    *existing_name = tool_name;
                    *existing_out = Some(truncate_utf8_json_bytes(&output_text, remaining));
                    *existing_err = is_error;
                    *finished = true;
                    continue;
                }
                let idx = entries.len();
                tool_index_by_call_id.insert(call_id.clone(), idx);
                entries.push(TranscriptEntry::Tool {
                    id,
                    call_id,
                    tool_name,
                    arguments_text: String::new(),
                    output_text: Some(truncate_utf8_json_bytes(
                        &output_text,
                        TOOL_PAYLOAD_MAX_BYTES,
                    )),
                    is_error,
                    finished: true,
                });
            }
            TranscriptRecord::PermissionRequest {
                id,
                request_id,
                permission_kind,
                summary,
                details_text,
            } => {
                let idx = entries.len();
                perm_index_by_request_id.insert(request_id.clone(), idx);
                entries.push(TranscriptEntry::Permission {
                    id,
                    request_id,
                    permission_kind,
                    summary,
                    details_text,
                    status: TranscriptPermissionStatus::Pending,
                });
            }
            TranscriptRecord::PermissionResolution { request_id, status } => {
                if let Some(&idx) = perm_index_by_request_id.get(&request_id)
                    && let Some(TranscriptEntry::Permission {
                        status: existing_status,
                        ..
                    }) = entries.get_mut(idx)
                {
                    *existing_status = status;
                }
            }
            TranscriptRecord::Error {
                id,
                code,
                message,
                recoverable,
            } => entries.push(TranscriptEntry::Error {
                id,
                code,
                message,
                recoverable,
            }),
            TranscriptRecord::Notice { id, reason } => {
                entries.push(TranscriptEntry::Notice { id, reason })
            }
        }
    }

    entries
}

#[derive(Default)]
struct SessionStreamBuffer {
    pending_channel: Option<MessageChannel>,
    pending_text: String,
    truncated_in_segment: bool,
    turn_active: bool,
    notice_emitted_for_turn: bool,
}

impl SessionStreamBuffer {
    fn take_pending_record(&mut self) -> Option<TranscriptRecord> {
        let channel = self.pending_channel.take()?;
        let text = std::mem::take(&mut self.pending_text);
        let _was_truncated = self.truncated_in_segment;
        self.truncated_in_segment = false;
        if text.is_empty() {
            return None;
        }
        let bounded = truncate_utf8_json_bytes(&text, ITEM_TEXT_MAX_BYTES);
        Some(match channel {
            MessageChannel::Assistant => TranscriptRecord::Assistant {
                id: next_id("a"),
                text: bounded,
            },
            MessageChannel::Thinking => TranscriptRecord::Thinking {
                id: next_id("t"),
                text: bounded,
            },
        })
    }

    fn push_delta(&mut self, channel: MessageChannel, delta: &str) -> Option<TranscriptRecord> {
        let flushed = if self.pending_channel.is_some() && self.pending_channel != Some(channel) {
            self.take_pending_record()
        } else {
            None
        };
        self.pending_channel = Some(channel);
        if !self.truncated_in_segment {
            if self.pending_text.len() + delta.len() <= ITEM_TEXT_MAX_BYTES * 2 {
                self.pending_text.push_str(delta);
            } else {
                let remaining = (ITEM_TEXT_MAX_BYTES * 2).saturating_sub(self.pending_text.len());
                let mut end = remaining.min(delta.len());
                while end > 0 && !delta.is_char_boundary(end) {
                    end -= 1;
                }
                self.pending_text.push_str(&delta[..end]);
                self.truncated_in_segment = true;
            }
        }
        flushed
    }
}

pub struct TranscriptRecorder {
    store: Arc<TranscriptStore>,
    buffers: Mutex<BTreeMap<String, SessionStreamBuffer>>,
}

impl TranscriptRecorder {
    pub fn new(store: Arc<TranscriptStore>) -> Self {
        Self {
            store,
            buffers: Mutex::new(BTreeMap::new()),
        }
    }

    pub fn store(&self) -> &TranscriptStore {
        &self.store
    }

    pub fn record_user(
        &self,
        session_id: &str,
        text: &str,
        attachments: &[AgentAttachment],
        timestamp_ms: Option<i64>,
    ) {
        if let Err(err) = self.store.validate_file_error_free(session_id) {
            tracing::warn!(session_id = %session_id, error = %err, "跳过无效会话转录写入");
            return;
        }
        let redacted_text = truncate_utf8_json_bytes(&redact_text(text, &[]), ITEM_TEXT_MAX_BYTES);
        let ts = timestamp_ms.or_else(|| Some(Utc::now().timestamp_millis()));
        let mut records = Vec::new();
        {
            let mut buffers = self.buffers.lock().unwrap_or_else(|e| e.into_inner());
            let buf = buffers.entry(session_id.to_owned()).or_default();
            if let Some(prev) = buf.take_pending_record() {
                records.push(prev);
            }
            buf.turn_active = true;
            buf.notice_emitted_for_turn = false;
        }
        records.push(TranscriptRecord::User {
            id: next_id("u"),
            text: redacted_text,
            attachments: attachments.to_vec(),
            timestamp_ms: ts,
        });
        if let Err(err) = self.store.append_records(session_id, &records) {
            tracing::warn!(session_id = %session_id, error = %err, "写入用户消息转录失败");
        }
    }

    pub fn record_event(&self, event: &AgentEvent) {
        let session_id = event.session_id();
        if self.store.validate_file_error_free(session_id).is_err() {
            return;
        }
        let mut records = Vec::new();
        match event {
            AgentEvent::MessageDelta { text, channel, .. } => {
                let redacted = redact_text(text, &[]);
                let mut buffers = self.buffers.lock().unwrap_or_else(|e| e.into_inner());
                let buf = buffers.entry(session_id.to_owned()).or_default();
                buf.turn_active = true;
                buf.notice_emitted_for_turn = false;
                if let Some(flushed) = buf.push_delta(*channel, &redacted) {
                    records.push(flushed);
                }
            }
            AgentEvent::ToolCall {
                call_id,
                tool_name,
                arguments,
                ..
            } => {
                let args_text = truncate_utf8_json_bytes(
                    &format_redacted_value(arguments, &[]),
                    TOOL_PAYLOAD_MAX_BYTES,
                );
                {
                    let mut buffers = self.buffers.lock().unwrap_or_else(|e| e.into_inner());
                    let buf = buffers.entry(session_id.to_owned()).or_default();
                    buf.turn_active = true;
                    buf.notice_emitted_for_turn = false;
                    if let Some(flushed) = buf.take_pending_record() {
                        records.push(flushed);
                    }
                }
                records.push(TranscriptRecord::ToolCall {
                    id: next_id("tc"),
                    call_id: call_id.clone(),
                    tool_name: tool_name.clone(),
                    arguments_text: args_text,
                });
            }
            AgentEvent::ToolResult {
                call_id,
                tool_name,
                output,
                is_error,
                ..
            } => {
                let out_text =
                    truncate_utf8_json_bytes(&redact_text(output, &[]), TOOL_PAYLOAD_MAX_BYTES);
                {
                    let mut buffers = self.buffers.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(buf) = buffers.get_mut(session_id)
                        && let Some(flushed) = buf.take_pending_record()
                    {
                        records.push(flushed);
                    }
                }
                records.push(TranscriptRecord::ToolResult {
                    id: next_id("tr"),
                    call_id: call_id.clone(),
                    tool_name: tool_name.clone(),
                    output_text: out_text,
                    is_error: *is_error,
                });
            }
            AgentEvent::PermissionRequest {
                request_id,
                kind,
                summary,
                details,
                ..
            } => {
                let redacted_summary =
                    truncate_utf8_json_bytes(&redact_text(summary, &[]), ITEM_TEXT_MAX_BYTES);
                let redacted_details = truncate_utf8_json_bytes(
                    &format_redacted_value(details, &[]),
                    TOOL_PAYLOAD_MAX_BYTES,
                );
                {
                    let mut buffers = self.buffers.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(buf) = buffers.get_mut(session_id)
                        && let Some(flushed) = buf.take_pending_record()
                    {
                        records.push(flushed);
                    }
                }
                records.push(TranscriptRecord::PermissionRequest {
                    id: next_id("p"),
                    request_id: request_id.clone(),
                    permission_kind: kind.clone(),
                    summary: redacted_summary,
                    details_text: redacted_details,
                });
            }
            AgentEvent::Error {
                code,
                message,
                recoverable,
                ..
            } => {
                let redacted_msg =
                    truncate_utf8_json_bytes(&redact_text(message, &[]), ITEM_TEXT_MAX_BYTES);
                {
                    let mut buffers = self.buffers.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(buf) = buffers.get_mut(session_id) {
                        if let Some(flushed) = buf.take_pending_record() {
                            records.push(flushed);
                        }
                        if !recoverable {
                            buf.turn_active = false;
                        }
                    }
                }
                records.push(TranscriptRecord::Error {
                    id: next_id("e"),
                    code: code.clone(),
                    message: redacted_msg,
                    recoverable: *recoverable,
                });
            }
            AgentEvent::Done { reason, .. } => {
                let mut buffers = self.buffers.lock().unwrap_or_else(|e| e.into_inner());
                let buf = buffers.entry(session_id.to_owned()).or_default();
                if let Some(flushed) = buf.take_pending_record() {
                    records.push(flushed);
                }
                let notice = match reason {
                    DoneReason::Completed => None,
                    DoneReason::Cancelled => Some(TranscriptNoticeReason::Cancelled),
                    DoneReason::Failed => Some(TranscriptNoticeReason::Failed),
                };
                if let Some(notice_reason) = notice
                    && !buf.notice_emitted_for_turn
                {
                    records.push(TranscriptRecord::Notice {
                        id: next_id("n"),
                        reason: notice_reason,
                    });
                    buf.notice_emitted_for_turn = true;
                }
                buf.turn_active = false;
            }
            AgentEvent::SessionMeta { .. } => return,
        }

        if let Err(err) = self.store.append_records(session_id, &records) {
            tracing::warn!(session_id = %session_id, error = %err, "写入 Agent 事件转录失败");
        }
    }

    pub fn record_permission_decision(
        &self,
        session_id: &str,
        request_id: &str,
        decision: PermissionDecision,
    ) {
        if self.store.validate_file_error_free(session_id).is_err() {
            return;
        }
        let rec = TranscriptRecord::PermissionResolution {
            request_id: request_id.to_owned(),
            status: decision.into(),
        };
        if let Err(err) = self.store.append_records(session_id, &[rec]) {
            tracing::warn!(session_id = %session_id, error = %err, "写入权限决策转录失败");
        }
    }

    pub fn flush_session(
        &self,
        session_id: &str,
        reason_if_active: Option<TranscriptNoticeReason>,
    ) {
        let mut records = Vec::new();
        {
            let mut buffers = self.buffers.lock().unwrap_or_else(|e| e.into_inner());
            let Some(buf) = buffers.get_mut(session_id) else {
                return;
            };
            if let Some(flushed) = buf.take_pending_record() {
                records.push(flushed);
            }
            if buf.turn_active
                && let Some(reason) = reason_if_active
                && !buf.notice_emitted_for_turn
            {
                records.push(TranscriptRecord::Notice {
                    id: next_id("n"),
                    reason,
                });
                buf.notice_emitted_for_turn = true;
            }
            buf.turn_active = false;
        }
        if let Err(err) = self.store.append_records(session_id, &records) {
            tracing::warn!(session_id = %session_id, error = %err, "刷新会话转录失败");
        }
    }

    pub fn flush_all(&self, reason_if_active: Option<TranscriptNoticeReason>) {
        let ids: Vec<String> = self
            .buffers
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .keys()
            .cloned()
            .collect();
        for id in ids {
            self.flush_session(&id, reason_if_active);
        }
    }

    pub fn forget_session(&self, session_id: &str) {
        self.buffers
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(session_id);
    }

    pub fn load_entries_flushed(&self, session_id: &str) -> Result<Vec<TranscriptEntry>> {
        let _ = self.store.transcript_path(session_id)?;
        let pending_snapshot = {
            let buffers = self.buffers.lock().unwrap_or_else(|e| e.into_inner());
            buffers.get(session_id).and_then(|buf| {
                let channel = buf.pending_channel?;
                if buf.pending_text.is_empty() {
                    return None;
                }
                let text = truncate_utf8_json_bytes(&buf.pending_text, ITEM_TEXT_MAX_BYTES);
                Some(match channel {
                    MessageChannel::Assistant => TranscriptEntry::Assistant {
                        id: "pending-assistant".to_string(),
                        text,
                    },
                    MessageChannel::Thinking => TranscriptEntry::Thinking {
                        id: "pending-thinking".to_string(),
                        text,
                    },
                })
            })
        };
        let mut entries = self.store.load_entries(session_id)?;
        if let Some(pending) = pending_snapshot {
            match (entries.last_mut(), pending) {
                (
                    Some(TranscriptEntry::Assistant { text: prev, .. }),
                    TranscriptEntry::Assistant { text, .. },
                ) => {
                    prev.push_str(&text);
                    *prev = truncate_utf8_json_bytes(prev, ITEM_TEXT_MAX_BYTES);
                }
                (
                    Some(TranscriptEntry::Thinking { text: prev, .. }),
                    TranscriptEntry::Thinking { text, .. },
                ) => {
                    prev.push_str(&text);
                    *prev = truncate_utf8_json_bytes(prev, ITEM_TEXT_MAX_BYTES);
                }
                (_, item) => entries.push(item),
            }
        }
        Ok(entries)
    }
}

#[allow(dead_code)]
fn _assert_error_type(_e: AppError) {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::redact::REDACTED;

    fn temp_data_dir(label: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("ledger-transcript-{label}-{}", Uuid::now_v7()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn persists_redacted_timeline_folds_tools_permissions_and_streaming() {
        let data_dir = temp_data_dir("roundtrip");
        let store = Arc::new(TranscriptStore::new(&data_dir));
        let recorder = TranscriptRecorder::new(Arc::clone(&store));

        recorder.record_user(
            "sess-1",
            "帮我查一下 Bearer secret_user_tok",
            &[],
            Some(1_700_000_000_000),
        );
        recorder.record_event(&AgentEvent::MessageDelta {
            session_id: "sess-1".into(),
            text: "先思考".into(),
            channel: MessageChannel::Thinking,
        });
        recorder.record_event(&AgentEvent::MessageDelta {
            session_id: "sess-1".into(),
            text: "一下".into(),
            channel: MessageChannel::Thinking,
        });
        recorder.record_event(&AgentEvent::ToolCall {
            session_id: "sess-1".into(),
            call_id: "c1".into(),
            tool_name: "bash".into(),
            arguments: serde_json::json!({
                "cmd": "curl -H 'Authorization: Bearer leaked_tok'",
                "token": "raw_tok",
            }),
        });
        recorder.record_event(&AgentEvent::ToolResult {
            session_id: "sess-1".into(),
            call_id: "c1".into(),
            tool_name: "bash".into(),
            output: "LEDGER_API_TOKEN=env_leak ok".into(),
            is_error: false,
        });
        recorder.record_event(&AgentEvent::PermissionRequest {
            session_id: "sess-1".into(),
            request_id: "p1".into(),
            kind: "shell".into(),
            summary: "Run Bearer perm_leak".into(),
            details: serde_json::json!({ "authorization": "Bearer hdr_leak" }),
        });
        recorder.record_permission_decision("sess-1", "p1", PermissionDecision::AllowOnce);
        recorder.record_event(&AgentEvent::MessageDelta {
            session_id: "sess-1".into(),
            text: "已查到 ".into(),
            channel: MessageChannel::Assistant,
        });
        recorder.record_event(&AgentEvent::MessageDelta {
            session_id: "sess-1".into(),
            text: "3 笔交易".into(),
            channel: MessageChannel::Assistant,
        });
        recorder.record_event(&AgentEvent::Done {
            session_id: "sess-1".into(),
            reason: DoneReason::Completed,
        });

        let raw = fs::read_to_string(store.transcript_path("sess-1").unwrap()).unwrap();
        for forbidden in [
            "secret_user_tok",
            "leaked_tok",
            "raw_tok",
            "env_leak",
            "perm_leak",
            "hdr_leak",
        ] {
            assert!(!raw.contains(forbidden), "leaked {forbidden} in {raw}");
        }
        assert!(raw.contains(REDACTED));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(store.transcript_path("sess-1").unwrap())
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }

        let entries = store.load_entries("sess-1").unwrap();
        assert_eq!(entries.len(), 5);
        assert!(matches!(&entries[0], TranscriptEntry::User { .. }));
        assert!(matches!(
            &entries[1],
            TranscriptEntry::Thinking { text, .. } if text == "先思考一下"
        ));
        assert!(matches!(
            &entries[2],
            TranscriptEntry::Tool {
                call_id,
                output_text: Some(out),
                finished: true,
                is_error: false,
                ..
            } if call_id == "c1" && out.contains("ok")
        ));
        assert!(matches!(
            &entries[3],
            TranscriptEntry::Permission {
                request_id,
                status: TranscriptPermissionStatus::AllowOnce,
                ..
            } if request_id == "p1"
        ));
        assert!(matches!(
            &entries[4],
            TranscriptEntry::Assistant { text, .. } if text == "已查到 3 笔交易"
        ));

        assert!(store.delete("sess-1").unwrap());
        assert!(!store.delete("sess-1").unwrap());
        assert!(store.load_entries("sess-1").unwrap().is_empty());

        let _ = fs::remove_dir_all(&data_dir);
    }

    #[test]
    fn flushes_active_stream_with_interrupted_notice_and_skips_corrupt_tail() {
        let data_dir = temp_data_dir("interrupt");
        let store = Arc::new(TranscriptStore::new(&data_dir));
        let recorder = TranscriptRecorder::new(Arc::clone(&store));

        recorder.record_user("sess-2", "hello", &[], None);
        recorder.record_event(&AgentEvent::MessageDelta {
            session_id: "sess-2".into(),
            text: "partial reply".into(),
            channel: MessageChannel::Assistant,
        });
        recorder.flush_all(Some(TranscriptNoticeReason::Interrupted));
        recorder.flush_all(Some(TranscriptNoticeReason::Interrupted));

        let path = store.transcript_path("sess-2").unwrap();
        let mut f = OpenOptions::new().append(true).open(&path).unwrap();
        f.write_all(b"{\"type\":\"assistant\",\"id\":\"broken")
            .unwrap();

        let entries = store.load_entries("sess-2").unwrap();
        assert_eq!(entries.len(), 3);
        assert!(matches!(
            &entries[1],
            TranscriptEntry::Assistant { text, .. } if text == "partial reply"
        ));
        assert!(matches!(
            &entries[2],
            TranscriptEntry::Notice {
                reason: TranscriptNoticeReason::Interrupted,
                ..
            }
        ));

        let _ = fs::remove_dir_all(&data_dir);
    }

    #[test]
    fn truncates_oversized_entries_deterministically_on_utf8_json_boundaries() {
        let big_cjk = "账".repeat(120_000);
        let bounded = truncate_utf8_json_bytes(&big_cjk, ITEM_TEXT_MAX_BYTES);
        assert!(bounded.ends_with(TRUNCATED_MARKER));
        assert!(json_string_bytes(&bounded) <= ITEM_TEXT_MAX_BYTES);
        assert_eq!(
            truncate_utf8_json_bytes(&bounded, ITEM_TEXT_MAX_BYTES),
            bounded
        );

        let data_dir = temp_data_dir("bounds");
        let store = Arc::new(TranscriptStore::new(&data_dir));
        let recorder = TranscriptRecorder::new(Arc::clone(&store));
        let big_output = "x".repeat(200_000);
        recorder.record_event(&AgentEvent::ToolCall {
            session_id: "sess-3".into(),
            call_id: "c-big".into(),
            tool_name: "bash".into(),
            arguments: serde_json::json!({ "cmd": "a".repeat(80_000) }),
        });
        recorder.record_event(&AgentEvent::ToolResult {
            session_id: "sess-3".into(),
            call_id: "c-big".into(),
            tool_name: "bash".into(),
            output: big_output,
            is_error: false,
        });
        let entries = store.load_entries("sess-3").unwrap();
        match &entries[0] {
            TranscriptEntry::Tool {
                arguments_text,
                output_text: Some(output_text),
                ..
            } => {
                assert!(arguments_text.ends_with(TRUNCATED_MARKER));
                assert!(output_text.ends_with(TRUNCATED_MARKER));
                assert!(json_string_bytes(arguments_text) <= TOOL_PAYLOAD_MAX_BYTES);
                assert!(json_string_bytes(output_text) <= TOOL_PAYLOAD_MAX_BYTES);
            }
            other => panic!("unexpected entry: {other:?}"),
        }
        let _ = fs::remove_dir_all(&data_dir);
    }

    #[test]
    fn rejects_path_traversal_session_ids() {
        let data_dir = temp_data_dir("traversal");
        let store = TranscriptStore::new(&data_dir);
        assert!(store.load_entries("../escape").is_err());
        assert!(store.delete("a/b").is_err());
        let _ = fs::remove_dir_all(&data_dir);
    }
}
