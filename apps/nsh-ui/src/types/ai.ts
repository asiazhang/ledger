export type ApiServerStatus =
  | { address: string; state: "starting"; locked: boolean }
  | { address: string; state: "running"; locked: boolean }
  | { address: string; state: "failed"; reason: string; locked: boolean };

export const API_SERVER_STATUS_EVENT = "ledger:api-server-status";
export const AGENT_EVENT_NAME = "ledger:agent-event";
export const AGENT_APPROVAL_REQUEST_EVENT = "ledger:agent-approval-request";

export type AgentProvider = "codex" | "pi" | "claude" | "dsh" | "agy";
export type ApprovalMode = "ask" | "auto_allow_session";
export type AgentAvailability = "available" | "missing" | "not_logged_in";
export type ExecutableSource = "custom" | "path" | "common_dir";
export type AttachmentKind = "csv" | "excel" | "pdf" | "image" | "other";
export type MessageChannel = "assistant" | "thinking";
export type DoneReason = "completed" | "cancelled" | "failed";
export type WriteApprovalDecision = "allow" | "deny" | "allow_all_for_session";
export type PermissionDecision = "allow_once" | "allow_session" | "deny";

export interface ProviderStatus {
  provider: AgentProvider;
  availability: AgentAvailability;
  executable_path: string | null;
  source: ExecutableSource | null;
  auth_hint: string | null;
  version: string | null;
  detail: string | null;
}

export interface AgentAttachment {
  id: string;
  file_name: string;
  path: string;
  kind: AttachmentKind;
  byte_len: number;
  read_only_copy: boolean;
}

export interface AgentSessionRecord {
  id: string;
  book_fingerprint: string;
  provider: AgentProvider;
  native_session_id: string | null;
  title: string;
  model: string | null;
  thinking_level?: string | null;
  approval_mode: ApprovalMode;
  created_at: string;
  updated_at: string;
}

export interface ResumeSessionOutcome {
  session: AgentSessionRecord;
  active: boolean;
}

export type NoticeReason = "cancelled" | "failed" | "interrupted";
export type TranscriptPermissionStatus = "pending" | "allow_once" | "allow_session" | "deny";

export type AgentTranscriptEntry =
  | {
      kind: "user";
      id: string;
      text: string;
      attachments: AgentAttachment[];
      timestamp_ms?: number | null;
    }
  | {
      kind: "assistant";
      id: string;
      text: string;
    }
  | {
      kind: "thinking";
      id: string;
      text: string;
    }
  | {
      kind: "tool";
      id: string;
      call_id: string;
      tool_name: string;
      arguments_text: string;
      output_text: string | null;
      is_error: boolean;
      finished: boolean;
    }
  | {
      kind: "permission";
      id: string;
      request_id: string;
      permission_kind: string;
      summary: string;
      details_text: string;
      status: TranscriptPermissionStatus;
    }
  | {
      kind: "error";
      id: string;
      code: string | null;
      message: string;
      recoverable: boolean;
    }
  | {
      kind: "notice";
      id: string;
      reason: NoticeReason;
    };

export interface SessionHistoryOutcome {
  session: AgentSessionRecord;
  active: boolean;
  entries: AgentTranscriptEntry[];
}

export interface ActiveAgentWork {
  active_sessions: number;
  pending_approvals: number;
  has_work: boolean;
}

export interface AgentModelOption {
  id: string;
  label?: string | null;
  provider?: string | null;
}

export interface AgentThinkingOption {
  id: string;
  label?: string | null;
}

export interface ProviderConfig {
  provider: AgentProvider;
  enabled: boolean;
  executable_override: string | null;
  enabled_models: string[] | null;
  custom_models: string[];
  cached_models: AgentModelOption[];
  thinking_options: AgentThinkingOption[];
}

export interface SetThinkingLevelOutcome {
  live_applied: boolean;
  session: AgentSessionRecord;
}

export interface AgentContextUsage {
  used_tokens?: number | null;
  context_window?: number | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
  cost_usd?: number | null;
}

export interface SessionMetaEvent {
  native_session_id: string | null;
  model: string | null;
  title: string | null;
  supports_model_switch: boolean | null;
  available_models?: AgentModelOption[];
  thinking_level?: string | null;
  thinking_options?: AgentThinkingOption[];
  context_usage?: AgentContextUsage | null;
}

export type AgentEvent =
  | {
      type: "message_delta";
      session_id: string;
      text: string;
      channel: MessageChannel;
    }
  | {
      type: "tool_call";
      session_id: string;
      call_id: string;
      tool_name: string;
      arguments: unknown;
    }
  | {
      type: "tool_result";
      session_id: string;
      call_id: string;
      tool_name: string;
      output: string;
      is_error: boolean;
    }
  | {
      type: "permission_request";
      session_id: string;
      request_id: string;
      kind: string;
      summary: string;
      details: unknown;
    }
  | {
      type: "session_meta";
      session_id: string;
      meta: SessionMetaEvent;
    }
  | {
      type: "error";
      session_id: string;
      code: string | null;
      message: string;
      recoverable: boolean;
    }
  | {
      type: "done";
      session_id: string;
      reason: DoneReason;
    };

export interface WriteApprovalRequest {
  approvalId: string;
  sessionId: string;
  bookFingerprint: string;
  method: string;
  path: string;
  summary: string;
  keyFields: unknown;
  timeoutMs: number;
}
