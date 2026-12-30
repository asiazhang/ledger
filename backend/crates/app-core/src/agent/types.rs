use std::fmt;
use std::path::PathBuf;
use std::str::FromStr;

use ledger_infra::error::AppError;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentProvider {
    Codex,
    Pi,
    Claude,
    Dsh,
    Agy,
}

impl AgentProvider {
    pub const ALL: [AgentProvider; 5] = [
        AgentProvider::Codex,
        AgentProvider::Pi,
        AgentProvider::Claude,
        AgentProvider::Dsh,
        AgentProvider::Agy,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            AgentProvider::Codex => "codex",
            AgentProvider::Pi => "pi",
            AgentProvider::Claude => "claude",
            AgentProvider::Dsh => "dsh",
            AgentProvider::Agy => "agy",
        }
    }

    pub fn binary_name(self) -> &'static str {
        self.as_str()
    }
}

impl fmt::Display for AgentProvider {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for AgentProvider {
    type Err = AppError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "codex" => Ok(AgentProvider::Codex),
            "pi" => Ok(AgentProvider::Pi),
            "claude" => Ok(AgentProvider::Claude),
            "dsh" => Ok(AgentProvider::Dsh),
            "agy" => Ok(AgentProvider::Agy),
            other => Err(AppError::codedp(
                "agent.provider-unknown",
                format!("未知的 Agent Provider: {other}"),
                &[other],
            )),
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalMode {
    Ask,
    #[default]
    AutoAllowSession,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExecutableSource {
    Custom,
    Path,
    CommonDir,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentAvailability {
    Available,
    Missing,
    NotLoggedIn,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderStatus {
    pub provider: AgentProvider,
    pub availability: AgentAvailability,
    pub executable_path: Option<PathBuf>,
    pub source: Option<ExecutableSource>,
    pub auth_hint: Option<String>,
    pub version: Option<String>,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AttachmentKind {
    Csv,
    Excel,
    Pdf,
    Image,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentAttachment {
    pub id: String,
    pub file_name: String,
    pub path: PathBuf,
    pub kind: AttachmentKind,
    pub byte_len: u64,
    pub read_only_copy: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MessageChannel {
    #[default]
    Assistant,
    Thinking,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DoneReason {
    Completed,
    Cancelled,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentModelOption {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentThinkingOption {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderModelCatalog {
    #[serde(default)]
    pub models: Vec<AgentModelOption>,
    #[serde(default)]
    pub thinking_options: Vec<AgentThinkingOption>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_thinking_level: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct AgentContextUsage {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub used_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cost_usd: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct SessionMetaEvent {
    pub native_session_id: Option<String>,
    pub model: Option<String>,
    pub title: Option<String>,
    pub supports_model_switch: Option<bool>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub available_models: Vec<AgentModelOption>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thinking_level: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub thinking_options: Vec<AgentThinkingOption>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_usage: Option<AgentContextUsage>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AgentEvent {
    MessageDelta {
        session_id: String,
        text: String,
        channel: MessageChannel,
    },
    ToolCall {
        session_id: String,
        call_id: String,
        tool_name: String,
        arguments: serde_json::Value,
    },
    ToolResult {
        session_id: String,
        call_id: String,
        tool_name: String,
        output: String,
        is_error: bool,
    },
    PermissionRequest {
        session_id: String,
        request_id: String,
        kind: String,
        summary: String,
        details: serde_json::Value,
    },
    SessionMeta {
        session_id: String,
        meta: SessionMetaEvent,
    },
    Error {
        session_id: String,
        code: Option<String>,
        message: String,
        recoverable: bool,
    },
    Done {
        session_id: String,
        reason: DoneReason,
    },
}

impl AgentEvent {
    pub fn session_id(&self) -> &str {
        match self {
            AgentEvent::MessageDelta { session_id, .. }
            | AgentEvent::ToolCall { session_id, .. }
            | AgentEvent::ToolResult { session_id, .. }
            | AgentEvent::PermissionRequest { session_id, .. }
            | AgentEvent::SessionMeta { session_id, .. }
            | AgentEvent::Error { session_id, .. }
            | AgentEvent::Done { session_id, .. } => session_id,
        }
    }

    pub fn redacted(&self, secrets: &[&str]) -> Self {
        use crate::redact::{redact_json_value, redact_text};
        match self {
            AgentEvent::MessageDelta {
                session_id,
                text,
                channel,
            } => AgentEvent::MessageDelta {
                session_id: session_id.clone(),
                text: redact_text(text, secrets),
                channel: *channel,
            },
            AgentEvent::ToolCall {
                session_id,
                call_id,
                tool_name,
                arguments,
            } => AgentEvent::ToolCall {
                session_id: session_id.clone(),
                call_id: call_id.clone(),
                tool_name: tool_name.clone(),
                arguments: redact_json_value(arguments, secrets),
            },
            AgentEvent::ToolResult {
                session_id,
                call_id,
                tool_name,
                output,
                is_error,
            } => AgentEvent::ToolResult {
                session_id: session_id.clone(),
                call_id: call_id.clone(),
                tool_name: tool_name.clone(),
                output: redact_text(output, secrets),
                is_error: *is_error,
            },
            AgentEvent::PermissionRequest {
                session_id,
                request_id,
                kind,
                summary,
                details,
            } => AgentEvent::PermissionRequest {
                session_id: session_id.clone(),
                request_id: request_id.clone(),
                kind: kind.clone(),
                summary: redact_text(summary, secrets),
                details: redact_json_value(details, secrets),
            },
            AgentEvent::SessionMeta { session_id, meta } => AgentEvent::SessionMeta {
                session_id: session_id.clone(),
                meta: SessionMetaEvent {
                    native_session_id: meta.native_session_id.clone(),
                    model: meta.model.clone(),
                    title: meta.title.as_deref().map(|t| redact_text(t, secrets)),
                    supports_model_switch: meta.supports_model_switch,
                    available_models: meta.available_models.clone(),
                    thinking_level: meta.thinking_level.clone(),
                    thinking_options: meta.thinking_options.clone(),
                    context_usage: meta.context_usage.clone(),
                },
            },
            AgentEvent::Error {
                session_id,
                code,
                message,
                recoverable,
            } => AgentEvent::Error {
                session_id: session_id.clone(),
                code: code.clone(),
                message: redact_text(message, secrets),
                recoverable: *recoverable,
            },
            AgentEvent::Done { session_id, reason } => AgentEvent::Done {
                session_id: session_id.clone(),
                reason: *reason,
            },
        }
    }
}

pub trait AgentEventSink: Send + Sync {
    fn emit(&self, event: AgentEvent);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PermissionDecision {
    AllowOnce,
    AllowSession,
    Deny,
}

#[derive(Debug, Clone)]
pub struct LaunchSessionRequest {
    pub session_id: String,
    pub provider: AgentProvider,
    pub native_session_id: Option<String>,
    pub cwd: PathBuf,
    pub executable_path: PathBuf,
    pub env: Vec<(String, String)>,
    pub system_prompt: String,
    pub model: Option<String>,
    pub thinking_level: Option<String>,
    pub approval_mode: ApprovalMode,
}

#[derive(Debug, Clone)]
pub struct SendTurnRequest {
    pub session_id: String,
    pub message: String,
    pub attachments: Vec<AgentAttachment>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::redact::REDACTED;

    #[test]
    fn provider_closed_set_roundtrips_and_rejects_unknown() {
        for (provider, expected) in [
            (AgentProvider::Codex, "codex"),
            (AgentProvider::Pi, "pi"),
            (AgentProvider::Claude, "claude"),
            (AgentProvider::Dsh, "dsh"),
            (AgentProvider::Agy, "agy"),
        ] {
            assert_eq!(provider.as_str(), expected);
            assert_eq!(provider.binary_name(), expected);
            assert_eq!(expected.parse::<AgentProvider>().unwrap(), provider);
            assert_eq!(
                serde_json::to_string(&provider).unwrap(),
                format!("\"{expected}\"")
            );
        }
        let err = "openai".parse::<AgentProvider>().unwrap_err();
        assert!(err.is_code("agent.provider-unknown"));
    }

    #[test]
    fn agent_event_redacted_masks_secrets_and_bearer_across_variants() {
        let secret = "sess_secret_9876";
        let events = vec![
            AgentEvent::MessageDelta {
                session_id: "s1".into(),
                text: format!("Using Bearer {secret}"),
                channel: MessageChannel::Assistant,
            },
            AgentEvent::ToolCall {
                session_id: "s1".into(),
                call_id: "c1".into(),
                tool_name: "bash".into(),
                arguments: serde_json::json!({
                    "cmd": "curl -H 'Authorization: Bearer leaked_hdr' http://127.0.0.1:9527",
                    "token": secret,
                }),
            },
            AgentEvent::ToolResult {
                session_id: "s1".into(),
                call_id: "c1".into(),
                tool_name: "bash".into(),
                output: format!("LEDGER_API_TOKEN={secret}"),
                is_error: false,
            },
            AgentEvent::PermissionRequest {
                session_id: "s1".into(),
                request_id: "r1".into(),
                kind: "write".into(),
                summary: format!("Bearer {secret}"),
                details: serde_json::json!({ "authorization": "Bearer perm_leak" }),
            },
            AgentEvent::SessionMeta {
                session_id: "s1".into(),
                meta: SessionMetaEvent {
                    native_session_id: Some("nat-1".into()),
                    model: Some("m1".into()),
                    title: Some(format!("title {secret}")),
                    supports_model_switch: Some(true),
                    available_models: vec![AgentModelOption {
                        id: "m1".into(),
                        label: Some("Model One".into()),
                        provider: Some("test".into()),
                    }],
                    thinking_level: None,
                    thinking_options: Vec::new(),
                    context_usage: Some(AgentContextUsage {
                        used_tokens: Some(1200),
                        context_window: Some(100_000),
                        input_tokens: Some(1000),
                        output_tokens: Some(200),
                        cost_usd: Some(0.01),
                    }),
                },
            },
            AgentEvent::Error {
                session_id: "s1".into(),
                code: Some("e1".into()),
                message: format!("failed with Bearer err_leak and {secret}"),
                recoverable: true,
            },
        ];
        for event in events {
            let masked = event.redacted(&[secret]);
            let serialized = serde_json::to_string(&masked).unwrap();
            assert!(
                !serialized.contains(secret),
                "leaked secret in {serialized}"
            );
            assert!(
                !serialized.contains("leaked_hdr"),
                "leaked bearer in {serialized}"
            );
            assert!(
                !serialized.contains("perm_leak"),
                "leaked perm bearer in {serialized}"
            );
            assert!(
                !serialized.contains("err_leak"),
                "leaked err bearer in {serialized}"
            );
            assert!(
                serialized.contains(REDACTED),
                "missing mask in {serialized}"
            );
        }
    }
}
