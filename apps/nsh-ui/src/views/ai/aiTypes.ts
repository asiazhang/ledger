import type {
  AgentAttachment,
  AgentProvider,
  PermissionDecision,
  WriteApprovalDecision,
  WriteApprovalRequest,
} from "../../types";

export const ALL_AGENT_PROVIDERS: readonly AgentProvider[] = [
  "codex",
  "pi",
  "claude",
  "dsh",
  "agy",
];

export type WriteApprovalCardStatus = "pending" | "allowed" | "denied" | "allow_all" | "timed_out";

export interface PendingWriteApproval {
  request: WriteApprovalRequest;
  receivedAtMs: number;
  status: WriteApprovalCardStatus;
}

export type PermissionCardStatus = "pending" | "allow_once" | "allow_session" | "deny";

export interface UserMessageItem {
  id: string;
  kind: "user";
  text: string;
  attachments: AgentAttachment[];
  timestampMs?: number;
}

export interface AssistantMessageItem {
  id: string;
  kind: "assistant";
  text: string;
  streaming: boolean;
}

export interface ThinkingItem {
  id: string;
  kind: "thinking";
  text: string;
  streaming: boolean;
}

export interface ToolItem {
  id: string;
  kind: "tool";
  callId: string;
  toolName: string;
  argumentsText: string;
  outputText: string | null;
  isError: boolean;
  finished: boolean;
}

export interface PermissionItem {
  id: string;
  kind: "permission";
  requestId: string;
  permissionKind: string;
  summary: string;
  detailsText: string;
  status: PermissionCardStatus;
}

export interface ErrorItem {
  id: string;
  kind: "error";
  code: string | null;
  message: string;
  recoverable: boolean;
}

export interface NoticeItem {
  id: string;
  kind: "notice";
  reason: "cancelled" | "failed" | "interrupted";
}

export type AiTimelineItem =
  | UserMessageItem
  | AssistantMessageItem
  | ThinkingItem
  | ToolItem
  | PermissionItem
  | ErrorItem
  | NoticeItem;

const REDACTED_KEYS = new Set([
  "authorization",
  "token",
  "access_token",
  "session_token",
  "api_key",
  "apikey",
  "password",
  "passphrase",
  "secret",
  "cookie",
  "x-ledger-session",
]);

const BEARER_PATTERN = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;
const ENV_TOKEN_PATTERN =
  /\b(LEDGER_API_TOKEN["'\s]*[=:]["'\s]*)(?![$%]|\[REDACTED\])([^\s'",;)\]}\\"]+)/gi;

export function redactString(input: string): string {
  return input.replace(BEARER_PATTERN, "$1[REDACTED]").replace(ENV_TOKEN_PATTERN, "$1[REDACTED]");
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[TRUNCATED]";
  if (typeof value === "string") return redactString(value);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function formatRedactedPayload(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return redactString(value);
  try {
    return JSON.stringify(redactValue(value), null, 2);
  } catch {
    return redactString(String(value));
  }
}

export function remainingSeconds(receivedAtMs: number, timeoutMs: number, nowMs: number): number {
  const remaining = Math.ceil((receivedAtMs + timeoutMs - nowMs) / 1000);
  return Math.max(0, remaining);
}

export function approvalDecisionToStatus(decision: WriteApprovalDecision): WriteApprovalCardStatus {
  if (decision === "allow") return "allowed";
  if (decision === "allow_all_for_session") return "allow_all";
  return "denied";
}

export function permissionDecisionToStatus(decision: PermissionDecision): PermissionCardStatus {
  return decision;
}

export function formatAttachmentSize(byteLen: number): string {
  if (byteLen < 1024) return `${byteLen} B`;
  if (byteLen < 1024 * 1024) return `${(byteLen / 1024).toFixed(1)} KB`;
  return `${(byteLen / (1024 * 1024)).toFixed(1)} MB`;
}

export function providerDisplayName(provider: AgentProvider): string {
  if (provider === "codex") return "Codex";
  if (provider === "pi") return "Pi";
  if (provider === "claude") return "Claude";
  if (provider === "agy") return "Antigravity";
  return "DSH";
}
