import type {
  AgentContextUsage,
  AgentModelOption,
  AgentSessionRecord,
  AgentTranscriptEntry,
} from "../../types";
import type {
  AiTimelineItem,
  AssistantMessageItem,
  ErrorItem,
  NoticeItem,
  PermissionItem,
  ThinkingItem,
  ToolItem,
  UserMessageItem,
} from "./aiTypes";

export type ToolCategory = "command" | "read" | "edit" | "search" | "other";

export interface ActivityCounts {
  thoughtCount: number;
  commandCount: number;
  readCount: number;
  editCount: number;
  searchCount: number;
  otherCount: number;
  runningCount: number;
  errorCount: number;
  streamingThinking: boolean;
}

export interface ActivityGroupBlock {
  id: string;
  kind: "activity_group";
  items: (ThinkingItem | ToolItem)[];
  counts: ActivityCounts;
  singleTool: ToolItem | null;
  activeLabel: string | null;
}

export type DisplayTimelineBlock =
  | UserMessageItem
  | AssistantMessageItem
  | PermissionItem
  | ErrorItem
  | NoticeItem
  | ActivityGroupBlock;

export interface TurnEndedMeta {
  durationMs: number;
  endedAtMs: number;
}

const COMMAND_TOOL_RE =
  /(?:^|[_.:-])(bash|sh|zsh|shell|cmd|command|exec|terminal|run_command|execute)(?:$|[_.:-])/i;
const READ_TOOL_RE =
  /(?:^|[_.:-])(read|view|open|cat|get_file|read_file|list_dir|ls|inspect)(?:$|[_.:-])/i;
const EDIT_TOOL_RE =
  /(?:^|[_.:-])(edit|write|patch|replace|create|delete|modify|update|import|insert|write_file|edit_file)(?:$|[_.:-])/i;
const SEARCH_TOOL_RE = /(?:^|[_.:-])(search|grep|find|glob|rg|lookup|query)(?:$|[_.:-])/i;

const HTTP_CURL_URL_RE = /https?:\/\/[^\s'"]+(\/api\/v\d+\/[^\s'"]+)/i;
const CURL_METHOD_RE = /(?:-X|--request)\s+['"]?(GET|POST|PUT|DELETE|PATCH)['"]?/i;

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function truncateText(text: string, maxLen = 72): string {
  const clean = collapseWhitespace(text);
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function tryParseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function pickString(obj: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function summarizeShellCommand(command: string): string {
  const apiMatch = HTTP_CURL_URL_RE.exec(command);
  if (apiMatch) {
    const methodMatch = CURL_METHOD_RE.exec(command);
    let method = methodMatch?.[1]?.toUpperCase() ?? "GET";
    if (!methodMatch && /(?:-d|--data|--data-raw|--data-binary|--json)\b/.test(command)) {
      method = "POST";
    }
    return truncateText(`${method} ${apiMatch[1]}`, 72);
  }
  return truncateText(command, 72);
}

function shortPathLabel(rawPath: string): string {
  const parts = rawPath.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return rawPath;
  return `…/${parts.slice(-2).join("/")}`;
}

export function classifyToolCall(toolName: string): ToolCategory {
  if (COMMAND_TOOL_RE.test(toolName)) return "command";
  if (SEARCH_TOOL_RE.test(toolName)) return "search";
  if (READ_TOOL_RE.test(toolName)) return "read";
  if (EDIT_TOOL_RE.test(toolName)) return "edit";
  return "other";
}

export function summarizeToolCall(toolName: string, argumentsText: string): string {
  const obj = tryParseJsonObject(argumentsText);
  if (obj) {
    const cmd = pickString(obj, ["command", "cmd", "commandLine", "CommandLine", "script"]);
    if (cmd) return summarizeShellCommand(cmd);

    const method = pickString(obj, ["method", "Method"]);
    const urlPath = pickString(obj, ["path", "url", "endpoint"]);
    if (method && urlPath) {
      return truncateText(`${method.toUpperCase()} ${urlPath}`, 72);
    }

    const filePath = pickString(obj, ["file_path", "filePath", "path", "Path", "target", "file"]);
    if (filePath) return truncateText(shortPathLabel(filePath), 72);

    const pattern = pickString(obj, ["pattern", "query", "search", "keyword"]);
    if (pattern) return truncateText(pattern, 72);

    const summary = pickString(obj, ["summary", "description", "toolSummary", "title", "reason"]);
    if (summary) return truncateText(summary, 72);

    const entries = Object.entries(obj);
    if (entries.length > 0) {
      const [firstKey, firstVal] = entries[0];
      if (typeof firstVal === "number" || typeof firstVal === "boolean") {
        return truncateText(`${firstKey}=${String(firstVal)}`, 60);
      }
      if (typeof firstVal === "string" && firstVal.trim().length > 0) {
        return truncateText(`${firstKey}: ${firstVal}`, 60);
      }
    }
    return "";
  }

  const trimmed = argumentsText.trim();
  if (!trimmed) return "";
  if (COMMAND_TOOL_RE.test(toolName)) {
    return summarizeShellCommand(trimmed);
  }
  return truncateText(trimmed, 72);
}

function finalizeActivityGroup(items: (ThinkingItem | ToolItem)[]): ActivityGroupBlock {
  const counts: ActivityCounts = {
    thoughtCount: 0,
    commandCount: 0,
    readCount: 0,
    editCount: 0,
    searchCount: 0,
    otherCount: 0,
    runningCount: 0,
    errorCount: 0,
    streamingThinking: false,
  };

  let activeLabel: string | null = null;
  for (const item of items) {
    if (item.kind === "thinking") {
      counts.thoughtCount += 1;
      if (item.streaming) {
        counts.streamingThinking = true;
      }
      continue;
    }
    const category = classifyToolCall(item.toolName);
    if (category === "command") counts.commandCount += 1;
    else if (category === "read") counts.readCount += 1;
    else if (category === "edit") counts.editCount += 1;
    else if (category === "search") counts.searchCount += 1;
    else counts.otherCount += 1;
    if (!item.finished) {
      counts.runningCount += 1;
      const summary = summarizeToolCall(item.toolName, item.argumentsText);
      activeLabel = summary ? `${item.toolName} · ${summary}` : item.toolName;
    }
    if (item.isError) counts.errorCount += 1;
  }

  const singleTool = items.length === 1 && items[0].kind === "tool" ? items[0] : null;
  return {
    id: `grp-${items[0].id}`,
    kind: "activity_group",
    items,
    counts,
    singleTool,
    activeLabel,
  };
}

export function buildDisplayBlocks(items: readonly AiTimelineItem[]): DisplayTimelineBlock[] {
  const blocks: DisplayTimelineBlock[] = [];
  let pendingActivity: (ThinkingItem | ToolItem)[] = [];

  const flushActivity = () => {
    if (pendingActivity.length === 0) return;
    blocks.push(finalizeActivityGroup(pendingActivity));
    pendingActivity = [];
  };

  for (const item of items) {
    if (item.kind === "thinking" || item.kind === "tool") {
      pendingActivity.push(item);
      continue;
    }
    flushActivity();
    blocks.push(item);
  }
  flushActivity();
  return blocks;
}

export function formatActivitySummary(
  counts: ActivityCounts,
  translate: (key: string, params?: Record<string, string | number>) => string,
): string {
  const parts: string[] = [];
  if (counts.thoughtCount > 0) {
    parts.push(
      counts.streamingThinking
        ? translate("ai.workbench.groupThinkingLive")
        : translate("ai.workbench.groupThought"),
    );
  }
  if (counts.commandCount > 0) {
    parts.push(translate("ai.workbench.groupCommands", { count: counts.commandCount }));
  }
  if (counts.readCount > 0) {
    parts.push(translate("ai.workbench.groupReads", { count: counts.readCount }));
  }
  if (counts.editCount > 0) {
    parts.push(translate("ai.workbench.groupEdits", { count: counts.editCount }));
  }
  if (counts.searchCount > 0) {
    parts.push(translate("ai.workbench.groupSearches", { count: counts.searchCount }));
  }
  if (counts.otherCount > 0) {
    parts.push(translate("ai.workbench.groupOtherTools", { count: counts.otherCount }));
  }
  if (parts.length === 0) {
    return translate("ai.workbench.thinking");
  }
  const summary = parts.join(" · ");
  if (counts.errorCount > 0) {
    return `${summary} · ${translate("ai.workbench.groupErrors", { count: counts.errorCount })}`;
  }
  return summary;
}

export function formatDurationMs(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  if (totalSeconds < 1) return "<1s";
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

export function formatClockTime(timestampMs: number): string {
  const date = new Date(timestampMs);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function isNearBottom(
  offsetY: number,
  contentHeight: number,
  viewportHeight: number,
  threshold = 80,
): boolean {
  if (contentHeight <= viewportHeight + threshold) return true;
  return contentHeight - (offsetY + viewportHeight) <= threshold;
}

export function filterSessions(
  list: readonly AgentSessionRecord[],
  query: string,
): AgentSessionRecord[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [...list];
  return list.filter(
    (s) => s.title.toLowerCase().includes(trimmed) || s.provider.toLowerCase().includes(trimmed),
  );
}

export function fileUriToLocalPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("file://")) return trimmed;
  let path = trimmed.slice("file://".length);
  if (path.startsWith("localhost/")) {
    path = path.slice("localhost".length);
  }
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function formatCompactTokens(tokens: number): string {
  const safe = Math.max(0, Math.round(tokens));
  if (safe < 1000) return `${safe}`;
  if (safe < 1_000_000) {
    const k = safe / 1000;
    return k >= 100 ? `${Math.round(k)}k` : `${k.toFixed(1).replace(/\.0$/, "")}k`;
  }
  const m = safe / 1_000_000;
  return `${m.toFixed(m >= 10 ? 1 : 2).replace(/\.?0+$/, "")}M`;
}

export function contextUsagePercent(usage: AgentContextUsage | null | undefined): number | null {
  if (!usage) return null;
  const used = usage.used_tokens;
  const window = usage.context_window;
  if (
    used === null ||
    used === undefined ||
    window === null ||
    window === undefined ||
    window <= 0
  ) {
    return null;
  }
  return Math.min(100, Math.max(0, Math.round((used / window) * 100)));
}

export function formatCostUsd(cost: number): string {
  if (!Number.isFinite(cost) || cost <= 0) return "$0.00";
  if (cost < 0.01) return `$${cost.toFixed(4)}`;
  return `$${cost.toFixed(2)}`;
}

export function filterModelOptions(
  options: readonly AgentModelOption[],
  query: string,
): AgentModelOption[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [...options];
  return options.filter(
    (opt) =>
      opt.id.toLowerCase().includes(trimmed) ||
      (opt.label?.toLowerCase().includes(trimmed) ?? false) ||
      (opt.provider?.toLowerCase().includes(trimmed) ?? false),
  );
}

export function resolveModelDisplayLabel(
  modelId: string | null | undefined,
  options: readonly AgentModelOption[],
): string | null {
  const trimmed = modelId?.trim();
  if (!trimmed) return null;
  const matched = options.find((opt) => opt.id === trimmed);
  if (matched?.label && matched.label.trim().length > 0) {
    return matched.label.trim();
  }
  return trimmed;
}

export function transcriptEntriesToTimeline(
  entries: readonly AgentTranscriptEntry[],
): AiTimelineItem[] {
  return entries.map((entry): AiTimelineItem => {
    if (entry.kind === "user") {
      return {
        id: entry.id,
        kind: "user",
        text: entry.text,
        attachments: Array.isArray(entry.attachments) ? entry.attachments : [],
        timestampMs:
          entry.timestamp_ms !== null && entry.timestamp_ms !== undefined
            ? entry.timestamp_ms
            : undefined,
      };
    }
    if (entry.kind === "assistant") {
      return {
        id: entry.id,
        kind: "assistant",
        text: entry.text,
        streaming: false,
      };
    }
    if (entry.kind === "thinking") {
      return {
        id: entry.id,
        kind: "thinking",
        text: entry.text,
        streaming: false,
      };
    }
    if (entry.kind === "tool") {
      return {
        id: entry.id,
        kind: "tool",
        callId: entry.call_id,
        toolName: entry.tool_name,
        argumentsText: entry.arguments_text,
        outputText: entry.output_text,
        isError: entry.is_error,
        finished: entry.finished,
      };
    }
    if (entry.kind === "permission") {
      return {
        id: entry.id,
        kind: "permission",
        requestId: entry.request_id,
        permissionKind: entry.permission_kind,
        summary: entry.summary,
        detailsText: entry.details_text,
        status: entry.status,
      };
    }
    if (entry.kind === "error") {
      return {
        id: entry.id,
        kind: "error",
        code: entry.code,
        message: entry.message,
        recoverable: entry.recoverable,
      };
    }
    return {
      id: entry.id,
      kind: "notice",
      reason: entry.reason,
    };
  });
}

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function sliceToUtf8Bytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (utf8ByteLength(text) <= maxBytes) return text;
  let bytes = 0;
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    let charStr = text[i];
    let charBytes = 3;
    if (code < 0x80) {
      charBytes = 1;
    } else if (code < 0x800) {
      charBytes = 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        charStr = text.slice(i, i + 2);
        charBytes = 4;
        i += 1;
      }
    }
    if (bytes + charBytes > maxBytes) break;
    bytes += charBytes;
    out += charStr;
  }
  return out;
}

export function buildSessionContextSummary(
  items: readonly AiTimelineItem[],
  options?: { maxTurns?: number; maxBytes?: number },
): string {
  const maxTurns = options?.maxTurns ?? 8;
  const maxBytes = options?.maxBytes ?? 8 * 1024;
  const dialogueLines: string[] = [];
  for (const item of items) {
    if (item.kind !== "user" && item.kind !== "assistant") continue;
    const text = item.text.trim();
    if (!text) continue;
    const role = item.kind === "user" ? "User" : "Assistant";
    dialogueLines.push(`${role}: ${text}`);
  }
  const maxMessages = maxTurns * 2;
  const recent =
    dialogueLines.length > maxMessages
      ? dialogueLines.slice(dialogueLines.length - maxMessages)
      : dialogueLines;
  if (recent.length === 0) return "";

  const chosen: string[] = [];
  let usedBytes = 0;
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const line = recent[i];
    const sepBytes = chosen.length > 0 ? 2 : 0;
    const lineBytes = utf8ByteLength(line);
    if (usedBytes + sepBytes + lineBytes <= maxBytes) {
      chosen.unshift(line);
      usedBytes += sepBytes + lineBytes;
      continue;
    }
    if (chosen.length === 0) {
      const suffix = "…[truncated]";
      const budget = Math.max(0, maxBytes - utf8ByteLength(suffix));
      chosen.push(`${sliceToUtf8Bytes(line, budget)}${suffix}`);
    }
    break;
  }
  return chosen.join("\n\n");
}
