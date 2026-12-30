import { signal } from "nsh";
import { LedgerAgent, LedgerRuntime } from "../../api";
import { errorCodeOf, errorMessage } from "../../errors";
import { onLedgerEvent } from "../../state/referenceStore";
import { reportAppError } from "../../state/desktop";
import { loadLocal, saveLocal } from "../../state/storage";
import { toastError, toastSuccess } from "../../state/toast";
import { vt as t } from "../viewText";
import {
  AGENT_APPROVAL_REQUEST_EVENT,
  AGENT_EVENT_NAME,
  API_SERVER_STATUS_EVENT,
  type AgentAttachment,
  type AgentContextUsage,
  type AgentEvent,
  type AgentModelOption,
  type AgentProvider,
  type AgentSessionRecord,
  type AgentThinkingOption,
  type ApiServerStatus,
  type ApprovalMode,
  type PermissionDecision,
  type ProviderConfig,
  type ProviderStatus,
  type ResumeSessionOutcome,
  type SessionHistoryOutcome,
  type SetThinkingLevelOutcome,
  type WriteApprovalDecision,
  type WriteApprovalRequest,
} from "../../types";
import {
  ALL_AGENT_PROVIDERS,
  approvalDecisionToStatus,
  formatRedactedPayload,
  permissionDecisionToStatus,
  providerDisplayName,
  type AiTimelineItem,
  type PendingWriteApproval,
  type ToolItem,
} from "./aiTypes";
import {
  buildSessionContextSummary,
  transcriptEntriesToTimeline,
  type TurnEndedMeta,
} from "./aiTimeline";

let itemSeq = 0;
function nextItemId(prefix: string): string {
  itemSeq += 1;
  return `${prefix}-${itemSeq}`;
}

export const providers = signal<ProviderStatus[]>([]);
export const providerConfigs = signal<ProviderConfig[]>([]);
export const providerOverrides = signal<Record<string, string>>({});
export const probingProviders = signal(false);
export const refreshingModelsByProvider = signal<Record<string, boolean>>({});
export const selectedProvider = signal<AgentProvider>("codex");
export const draftModel = signal<string | null>(null);
export const draftThinkingLevel = signal<string | null>(null);

const COMPOSER_PREFS_KEY = "ai_composer_prefs";

interface ComposerPrefs {
  provider?: AgentProvider;
  model?: string | null;
  thinking_level?: string | null;
}

function loadComposerPrefs(): ComposerPrefs {
  const raw = loadLocal<ComposerPrefs | null>(COMPOSER_PREFS_KEY, null);
  if (!raw || typeof raw !== "object") return {};
  return raw;
}

function persistComposerPrefs(patch: ComposerPrefs): void {
  const prev = loadComposerPrefs();
  saveLocal<ComposerPrefs>(COMPOSER_PREFS_KEY, {
    ...prev,
    ...patch,
  });
}

export const sessions = signal<AgentSessionRecord[]>([]);
export const sessionsLoading = signal(false);
export const activeSessionId = signal<string | null>(null);
export const activeSessionIds = signal<string[]>([]);
export const generatingSessionIds = signal<string[]>([]);
export const supportsModelSwitchBySession = signal<Record<string, boolean>>({});
export const availableModelsBySession = signal<Record<string, AgentModelOption[]>>({});
export const thinkingOptionsBySession = signal<Record<string, AgentThinkingOption[]>>({});
export const contextUsageBySession = signal<Record<string, AgentContextUsage>>({});
export const turnStartedAtBySession = signal<Record<string, number>>({});
export const turnEndedBySession = signal<Record<string, TurnEndedMeta>>({});

export const timelineBySession = signal<Record<string, AiTimelineItem[]>>({});
export const historyLoadingBySession = signal<Record<string, boolean>>({});
export const historyLoadedBySession = signal<Record<string, boolean>>({});
export const resumeFailureBySession = signal<
  Record<string, { code: string | null; message: string }>
>({});
export const pendingContextPrefixBySession = signal<Record<string, string>>({});
export const pendingApprovals = signal<PendingWriteApproval[]>([]);
export const composerAttachments = signal<AgentAttachment[]>([]);

let loadedBookFingerprint: string | null = null;

export const externalAccessEnabled = signal(false);
export const externalAccessLoaded = signal(false);
export const apiStatus = signal<ApiServerStatus | null>(null);
export const providerSwitchPrompt = signal<{
  sessionId: string;
  currentProvider: AgentProvider;
  targetProvider: AgentProvider;
} | null>(null);

let eventUnsubscribe: (() => void) | null = null;
let eventRefCount = 0;
let apiEventReceived = false;

export function currentSession(): AgentSessionRecord | null {
  const id = activeSessionId();
  if (!id) return null;
  return sessions().find((s) => s.id === id) ?? null;
}

export function currentTimeline(): AiTimelineItem[] {
  const id = activeSessionId();
  if (!id) return [];
  return timelineBySession()[id] ?? [];
}

export function approvalsForSession(sessionId: string): PendingWriteApproval[] {
  return pendingApprovals().filter((item) => item.request.sessionId === sessionId);
}

export function pendingApprovalCountForSession(sessionId: string): number {
  return pendingApprovals().filter(
    (item) => item.request.sessionId === sessionId && item.status === "pending",
  ).length;
}

export function isSessionActive(sessionId: string): boolean {
  return activeSessionIds().includes(sessionId);
}

export function isSessionGenerating(sessionId: string): boolean {
  return generatingSessionIds().includes(sessionId);
}

export function providerStatusFor(provider: AgentProvider): ProviderStatus | undefined {
  return providers().find((p) => p.provider === provider);
}

function addToSetSignal(sig: typeof activeSessionIds, sessionId: string): void {
  const cur = sig();
  if (!cur.includes(sessionId)) sig.set([...cur, sessionId]);
}

function removeFromSetSignal(sig: typeof activeSessionIds, sessionId: string): void {
  const cur = sig();
  if (cur.includes(sessionId)) sig.set(cur.filter((id) => id !== sessionId));
}

function updateTimeline(
  sessionId: string,
  updater: (items: AiTimelineItem[]) => AiTimelineItem[],
): void {
  const map = timelineBySession();
  const current = map[sessionId] ?? [];
  timelineBySession.set({
    ...map,
    [sessionId]: updater(current),
  });
}

function finishStreamingItems(items: AiTimelineItem[]): AiTimelineItem[] {
  let changed = false;
  const next = items.map((item) => {
    if ((item.kind === "assistant" || item.kind === "thinking") && item.streaming) {
      changed = true;
      return { ...item, streaming: false };
    }
    return item;
  });
  return changed ? next : items;
}

function markTurnStarted(sessionId: string, nowMs = Date.now()): void {
  const current = turnStartedAtBySession();
  if (current[sessionId] !== undefined) return;
  turnStartedAtBySession.set({ ...current, [sessionId]: nowMs });
  const ended = turnEndedBySession();
  if (ended[sessionId] !== undefined) {
    const nextEnded = { ...ended };
    delete nextEnded[sessionId];
    turnEndedBySession.set(nextEnded);
  }
}

function markTurnEnded(sessionId: string, nowMs = Date.now()): void {
  const startedMap = turnStartedAtBySession();
  const startedAt = startedMap[sessionId];
  if (startedAt !== undefined) {
    const nextStarted = { ...startedMap };
    delete nextStarted[sessionId];
    turnStartedAtBySession.set(nextStarted);
    turnEndedBySession.set({
      ...turnEndedBySession(),
      [sessionId]: {
        durationMs: Math.max(0, nowMs - startedAt),
        endedAtMs: nowMs,
      },
    });
  }
}

export function pendingApprovalsForActiveSession(): PendingWriteApproval[] {
  const id = activeSessionId();
  if (!id) return [];
  return pendingApprovals().filter(
    (item) => item.request.sessionId === id && item.status === "pending",
  );
}

export function handleAgentEvent(event: AgentEvent): void {
  const sessionId = event.session_id;
  if (!sessionId) return;

  if (event.type === "message_delta") {
    markTurnStarted(sessionId);
    addToSetSignal(generatingSessionIds, sessionId);
    updateTimeline(sessionId, (items) => {
      const last = items[items.length - 1];
      if (event.channel === "thinking") {
        if (last && last.kind === "thinking" && last.streaming) {
          return [...items.slice(0, -1), { ...last, text: last.text + event.text }];
        }
        return [
          ...finishStreamingItems(items),
          { id: nextItemId("think"), kind: "thinking", text: event.text, streaming: true },
        ];
      }
      if (last && last.kind === "assistant" && last.streaming) {
        return [...items.slice(0, -1), { ...last, text: last.text + event.text }];
      }
      return [
        ...finishStreamingItems(items),
        { id: nextItemId("asst"), kind: "assistant", text: event.text, streaming: true },
      ];
    });
    return;
  }

  if (event.type === "tool_call") {
    const argsText = formatRedactedPayload(event.arguments);
    updateTimeline(sessionId, (items) => {
      const base = finishStreamingItems(items);
      const existingIdx = base.findIndex(
        (item) => item.kind === "tool" && item.callId === event.call_id,
      );
      if (existingIdx >= 0) {
        const existing = base[existingIdx] as ToolItem;
        const next = [...base];
        next[existingIdx] = { ...existing, toolName: event.tool_name, argumentsText: argsText };
        return next;
      }
      return [
        ...base,
        {
          id: nextItemId("tool"),
          kind: "tool",
          callId: event.call_id,
          toolName: event.tool_name,
          argumentsText: argsText,
          outputText: null,
          isError: false,
          finished: false,
        },
      ];
    });
    return;
  }

  if (event.type === "tool_result") {
    const outText = formatRedactedPayload(event.output);
    updateTimeline(sessionId, (items) => {
      const base = finishStreamingItems(items);
      const existingIdx = base.findIndex(
        (item) => item.kind === "tool" && item.callId === event.call_id,
      );
      if (existingIdx >= 0) {
        const existing = base[existingIdx] as ToolItem;
        const next = [...base];
        next[existingIdx] = {
          ...existing,
          outputText: outText,
          isError: event.is_error,
          finished: true,
        };
        return next;
      }
      return [
        ...base,
        {
          id: nextItemId("tool"),
          kind: "tool",
          callId: event.call_id,
          toolName: event.tool_name,
          argumentsText: "",
          outputText: outText,
          isError: event.is_error,
          finished: true,
        },
      ];
    });
    return;
  }

  if (event.type === "permission_request") {
    updateTimeline(sessionId, (items) => [
      ...finishStreamingItems(items),
      {
        id: nextItemId("perm"),
        kind: "permission",
        requestId: event.request_id,
        permissionKind: event.kind,
        summary: event.summary,
        detailsText: formatRedactedPayload(event.details),
        status: "pending",
      },
    ]);
    return;
  }

  if (event.type === "session_meta") {
    const meta = event.meta;
    if (meta.supports_model_switch !== null && meta.supports_model_switch !== undefined) {
      supportsModelSwitchBySession.set({
        ...supportsModelSwitchBySession(),
        [sessionId]: Boolean(meta.supports_model_switch),
      });
    }
    if (Array.isArray(meta.available_models) && meta.available_models.length > 0) {
      availableModelsBySession.set({
        ...availableModelsBySession(),
        [sessionId]: meta.available_models,
      });
      const rec = sessions().find((s) => s.id === sessionId);
      if (rec) {
        upsertProviderConfigCache(rec.provider, meta.available_models, meta.thinking_options);
      }
    }
    if (Array.isArray(meta.thinking_options) && meta.thinking_options.length > 0) {
      thinkingOptionsBySession.set({
        ...thinkingOptionsBySession(),
        [sessionId]: meta.thinking_options,
      });
    }
    if (meta.context_usage && typeof meta.context_usage === "object") {
      const prev = contextUsageBySession()[sessionId] ?? {};
      const next: AgentContextUsage = {
        used_tokens: meta.context_usage.used_tokens ?? prev.used_tokens ?? null,
        context_window: meta.context_usage.context_window ?? prev.context_window ?? null,
        input_tokens: meta.context_usage.input_tokens ?? prev.input_tokens ?? null,
        output_tokens: meta.context_usage.output_tokens ?? prev.output_tokens ?? null,
        cost_usd: meta.context_usage.cost_usd ?? prev.cost_usd ?? null,
      };
      contextUsageBySession.set({
        ...contextUsageBySession(),
        [sessionId]: next,
      });
    }
    sessions.set(
      sessions().map((rec) => {
        if (rec.id !== sessionId) return rec;
        return {
          ...rec,
          native_session_id: meta.native_session_id ?? rec.native_session_id,
          model: meta.model ?? rec.model,
          thinking_level:
            meta.thinking_level !== undefined ? meta.thinking_level : rec.thinking_level,
          title: meta.title && meta.title.trim().length > 0 ? meta.title : rec.title,
        };
      }),
    );
    return;
  }

  if (event.type === "error") {
    updateTimeline(sessionId, (items) => [
      ...finishStreamingItems(items),
      {
        id: nextItemId("err"),
        kind: "error",
        code: event.code,
        message: event.message,
        recoverable: event.recoverable,
      },
    ]);
    if (!event.recoverable) {
      removeFromSetSignal(generatingSessionIds, sessionId);
      markTurnEnded(sessionId);
    }
    return;
  }

  if (event.type === "done") {
    removeFromSetSignal(generatingSessionIds, sessionId);
    markTurnEnded(sessionId);
    updateTimeline(sessionId, (items) => {
      const finished = finishStreamingItems(items);
      if (event.reason === "cancelled" || event.reason === "failed") {
        return [...finished, { id: nextItemId("notice"), kind: "notice", reason: event.reason }];
      }
      return finished;
    });
  }
}

export function handleApprovalRequestEvent(req: WriteApprovalRequest): void {
  const existing = pendingApprovals().some((item) => item.request.approvalId === req.approvalId);
  if (existing) return;
  pendingApprovals.set([
    ...pendingApprovals(),
    {
      request: req,
      receivedAtMs: Date.now(),
      status: "pending",
    },
  ]);
}

export function markExpiredApprovals(nowMs: number = Date.now()): void {
  let changed = false;
  const next = pendingApprovals().map((item) => {
    if (item.status !== "pending") return item;
    if (nowMs >= item.receivedAtMs + item.request.timeoutMs) {
      changed = true;
      return { ...item, status: "timed_out" as const };
    }
    return item;
  });
  if (changed) pendingApprovals.set(next);
}

function removeKey<T>(map: Record<string, T>, key: string): Record<string, T> {
  if (!(key in map)) return map;
  const next = { ...map };
  delete next[key];
  return next;
}

function pruneMapToIds<T>(map: Record<string, T>, valid: Set<string>): Record<string, T> {
  let changed = false;
  const next: Record<string, T> = {};
  for (const [key, val] of Object.entries(map)) {
    if (valid.has(key)) {
      next[key] = val;
    } else {
      changed = true;
    }
  }
  return changed ? next : map;
}

function clearBookScopedState(): void {
  activeSessionIds.set([]);
  generatingSessionIds.set([]);
  supportsModelSwitchBySession.set({});
  availableModelsBySession.set({});
  thinkingOptionsBySession.set({});
  contextUsageBySession.set({});
  turnStartedAtBySession.set({});
  turnEndedBySession.set({});
  timelineBySession.set({});
  historyLoadingBySession.set({});
  historyLoadedBySession.set({});
  resumeFailureBySession.set({});
  pendingContextPrefixBySession.set({});
  pendingApprovals.set([]);
  composerAttachments.set([]);
}

function clearSessionScopedState(sessionId: string): void {
  removeFromSetSignal(activeSessionIds, sessionId);
  removeFromSetSignal(generatingSessionIds, sessionId);
  supportsModelSwitchBySession.set(removeKey(supportsModelSwitchBySession(), sessionId));
  availableModelsBySession.set(removeKey(availableModelsBySession(), sessionId));
  thinkingOptionsBySession.set(removeKey(thinkingOptionsBySession(), sessionId));
  contextUsageBySession.set(removeKey(contextUsageBySession(), sessionId));
  turnStartedAtBySession.set(removeKey(turnStartedAtBySession(), sessionId));
  turnEndedBySession.set(removeKey(turnEndedBySession(), sessionId));
  timelineBySession.set(removeKey(timelineBySession(), sessionId));
  historyLoadingBySession.set(removeKey(historyLoadingBySession(), sessionId));
  historyLoadedBySession.set(removeKey(historyLoadedBySession(), sessionId));
  resumeFailureBySession.set(removeKey(resumeFailureBySession(), sessionId));
  pendingContextPrefixBySession.set(removeKey(pendingContextPrefixBySession(), sessionId));
  pendingApprovals.set(pendingApprovals().filter((a) => a.request.sessionId !== sessionId));
}

function pruneSessionScopedState(validIds: Set<string>): void {
  activeSessionIds.set(activeSessionIds().filter((id) => validIds.has(id)));
  generatingSessionIds.set(generatingSessionIds().filter((id) => validIds.has(id)));
  supportsModelSwitchBySession.set(pruneMapToIds(supportsModelSwitchBySession(), validIds));
  availableModelsBySession.set(pruneMapToIds(availableModelsBySession(), validIds));
  thinkingOptionsBySession.set(pruneMapToIds(thinkingOptionsBySession(), validIds));
  contextUsageBySession.set(pruneMapToIds(contextUsageBySession(), validIds));
  turnStartedAtBySession.set(pruneMapToIds(turnStartedAtBySession(), validIds));
  turnEndedBySession.set(pruneMapToIds(turnEndedBySession(), validIds));
  timelineBySession.set(pruneMapToIds(timelineBySession(), validIds));
  historyLoadingBySession.set(pruneMapToIds(historyLoadingBySession(), validIds));
  historyLoadedBySession.set(pruneMapToIds(historyLoadedBySession(), validIds));
  resumeFailureBySession.set(pruneMapToIds(resumeFailureBySession(), validIds));
  pendingContextPrefixBySession.set(pruneMapToIds(pendingContextPrefixBySession(), validIds));
  pendingApprovals.set(pendingApprovals().filter((a) => validIds.has(a.request.sessionId)));
}

export function attachAgentEventListener(): () => void {
  eventRefCount += 1;
  if (!eventUnsubscribe) {
    eventUnsubscribe = onLedgerEvent((ev) => {
      if (ev.event === API_SERVER_STATUS_EVENT && ev.payload && typeof ev.payload === "object") {
        apiEventReceived = true;
        const nextStatus = ev.payload as ApiServerStatus;
        const wasLocked = apiStatus()?.locked ?? false;
        apiStatus.set(nextStatus);
        if (nextStatus.locked && !wasLocked) {
          clearBookScopedState();
        }
        return;
      }
      if (ev.event === AGENT_EVENT_NAME && ev.payload && typeof ev.payload === "object") {
        handleAgentEvent(ev.payload as AgentEvent);
        return;
      }
      if (
        ev.event === AGENT_APPROVAL_REQUEST_EVENT &&
        ev.payload &&
        typeof ev.payload === "object"
      ) {
        handleApprovalRequestEvent(ev.payload as WriteApprovalRequest);
      }
    });
  }
  return () => {
    eventRefCount = Math.max(0, eventRefCount - 1);
    if (eventRefCount === 0 && eventUnsubscribe) {
      eventUnsubscribe();
      eventUnsubscribe = null;
    }
  };
}

export async function loadApiStatus(): Promise<void> {
  const before = apiEventReceived;
  try {
    const fn = (LedgerRuntime as { getApiServerStatus?: () => unknown }).getApiServerStatus;
    if (typeof fn !== "function") return;
    const next = (await Promise.resolve(fn())) as ApiServerStatus;
    if (apiEventReceived !== before && next.state === "starting") return;
    apiStatus.set(next);
  } catch {}
}

export async function loadExternalAccessState(): Promise<void> {
  try {
    const fn = (LedgerRuntime as { isExternalAccessEnabled?: () => unknown })
      .isExternalAccessEnabled;
    if (typeof fn !== "function") {
      externalAccessEnabled.set(false);
      externalAccessLoaded.set(true);
      return;
    }
    const enabled = await Promise.resolve(fn());
    externalAccessEnabled.set(Boolean(enabled));
  } catch {
    externalAccessEnabled.set(false);
  } finally {
    externalAccessLoaded.set(true);
  }
}

export async function toggleExternalAccess(enabled: boolean): Promise<boolean> {
  try {
    const fn = (LedgerRuntime as { setExternalAccessEnabled?: (v: boolean) => unknown })
      .setExternalAccessEnabled;
    if (typeof fn !== "function") {
      externalAccessEnabled.set(false);
      return false;
    }
    const next = Boolean(await Promise.resolve(fn(enabled)));
    externalAccessEnabled.set(next);
    return next;
  } catch (err) {
    reportAppError(err);
    return externalAccessEnabled();
  }
}

function upsertProviderConfig(next: ProviderConfig): void {
  const list = providerConfigs();
  const exists = list.some((item) => item.provider === next.provider);
  providerConfigs.set(
    exists ? list.map((item) => (item.provider === next.provider ? next : item)) : [...list, next],
  );
}

function upsertProviderConfigCache(
  provider: AgentProvider,
  models: AgentModelOption[],
  thinkingOptions?: AgentThinkingOption[],
): void {
  const cur = providerConfigs().find((item) => item.provider === provider);
  if (!cur) return;
  upsertProviderConfig({
    ...cur,
    cached_models: models.length > 0 ? models : cur.cached_models,
    thinking_options:
      thinkingOptions && thinkingOptions.length > 0 ? thinkingOptions : cur.thinking_options,
  });
}

export function providerConfigFor(provider: AgentProvider): ProviderConfig | undefined {
  return providerConfigs().find((c) => c.provider === provider);
}

export function isProviderEnabled(provider: AgentProvider): boolean {
  const cfg = providerConfigFor(provider);
  return cfg ? cfg.enabled : true;
}

export function orderedProviderConfigs(): ProviderConfig[] {
  const byId = new Map(providerConfigs().map((c) => [c.provider, c]));
  return ALL_AGENT_PROVIDERS.map(
    (provider) =>
      byId.get(provider) ?? {
        provider,
        enabled: true,
        executable_override: providerOverrides()[provider] ?? null,
        enabled_models: null,
        custom_models: [],
        cached_models: [],
        thinking_options: [],
      },
  );
}

export function enabledProviderStatuses(): ProviderStatus[] {
  return orderedProviderStatuses().filter((st) => isProviderEnabled(st.provider));
}

export function allCandidateModelsForProvider(
  provider: AgentProvider,
  liveModels?: AgentModelOption[],
): AgentModelOption[] {
  const cfg = providerConfigFor(provider);
  const out: AgentModelOption[] = [];
  const seen = new Set<string>();
  const push = (opt: AgentModelOption) => {
    const id = opt.id.trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    out.push({ ...opt, id });
  };
  for (const m of liveModels ?? []) push(m);
  for (const m of cfg?.cached_models ?? []) push(m);
  for (const id of cfg?.custom_models ?? []) push({ id, label: id, provider: "custom" });
  return out;
}

export function visibleModelsForProvider(
  provider: AgentProvider,
  liveModels?: AgentModelOption[],
): AgentModelOption[] {
  const candidates = allCandidateModelsForProvider(provider, liveModels);
  const cfg = providerConfigFor(provider);
  if (!cfg || cfg.enabled_models === null) {
    return candidates;
  }
  const allow = new Set(cfg.enabled_models);
  const out: AgentModelOption[] = [];
  const seen = new Set<string>();
  for (const opt of candidates) {
    if (allow.has(opt.id) && !seen.has(opt.id)) {
      seen.add(opt.id);
      out.push(opt);
    }
  }
  for (const id of cfg.enabled_models) {
    const trimmed = id.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push({ id: trimmed, label: trimmed });
    }
  }
  return out;
}

export function thinkingOptionsForProvider(
  provider: AgentProvider,
  sessionId?: string | null,
): AgentThinkingOption[] {
  if (sessionId) {
    const live = thinkingOptionsBySession()[sessionId];
    if (live && live.length > 0) return live;
  }
  const cfg = providerConfigFor(provider);
  return cfg?.thinking_options ?? [];
}

function reconcileComposerDefaults(): void {
  if (currentSession()) return;
  const saved = loadComposerPrefs();
  const enabled = enabledProviderStatuses();
  if (enabled.length === 0) return;

  let nextProvider = selectedProvider();
  if (saved.provider && enabled.some((p) => p.provider === saved.provider)) {
    nextProvider = saved.provider;
  } else if (!enabled.some((p) => p.provider === nextProvider)) {
    const ready = enabled.find((p) => p.availability === "available") ?? enabled[0];
    nextProvider = ready.provider;
  }
  selectedProvider.set(nextProvider);

  const allowedModels = visibleModelsForProvider(nextProvider);
  const candidateModel = draftModel() ?? saved.model ?? null;
  if (candidateModel) {
    const cfg = providerConfigFor(nextProvider);
    const valid =
      !cfg || cfg.enabled_models === null || allowedModels.some((m) => m.id === candidateModel);
    draftModel.set(valid ? candidateModel : null);
  }

  const thinkingOpts = thinkingOptionsForProvider(nextProvider);
  const candidateThinking = draftThinkingLevel() ?? saved.thinking_level ?? null;
  if (candidateThinking) {
    const valid =
      thinkingOpts.length === 0 || thinkingOpts.some((opt) => opt.id === candidateThinking);
    draftThinkingLevel.set(valid ? candidateThinking : null);
  }
}

export async function loadProviderConfigs(): Promise<void> {
  try {
    const fn = (LedgerAgent as { getProviderConfigs?: () => unknown }).getProviderConfigs;
    if (typeof fn !== "function") return;
    const list = (await Promise.resolve(fn())) as ProviderConfig[];
    if (Array.isArray(list)) {
      providerConfigs.set(list);
      const nextOverrides: Record<string, string> = {};
      for (const cfg of list) {
        if (cfg.executable_override) nextOverrides[cfg.provider] = cfg.executable_override;
      }
      providerOverrides.set(nextOverrides);
      reconcileComposerDefaults();
    }
  } catch (err) {
    reportAppError(err);
  }
}

export async function setProviderEnabled(
  provider: AgentProvider,
  enabled: boolean,
): Promise<boolean> {
  try {
    const fn = (LedgerAgent as { setProviderEnabled?: (p: string, e: boolean) => unknown })
      .setProviderEnabled;
    if (typeof fn !== "function") return false;
    const updated = (await Promise.resolve(fn(provider, enabled))) as ProviderConfig;
    upsertProviderConfig(updated);
    reconcileComposerDefaults();
    return true;
  } catch (err) {
    reportAppError(err);
    return false;
  }
}

export async function setProviderEnabledModels(
  provider: AgentProvider,
  models: string[] | null,
): Promise<boolean> {
  try {
    const fn = (
      LedgerAgent as { setProviderEnabledModels?: (p: string, m: string[] | null) => unknown }
    ).setProviderEnabledModels;
    if (typeof fn !== "function") return false;
    const updated = (await Promise.resolve(fn(provider, models))) as ProviderConfig;
    upsertProviderConfig(updated);
    reconcileComposerDefaults();
    return true;
  } catch (err) {
    reportAppError(err);
    return false;
  }
}

export async function setProviderCustomModels(
  provider: AgentProvider,
  models: string[],
): Promise<boolean> {
  try {
    const fn = (LedgerAgent as { setProviderCustomModels?: (p: string, m: string[]) => unknown })
      .setProviderCustomModels;
    if (typeof fn !== "function") return false;
    const updated = (await Promise.resolve(fn(provider, models))) as ProviderConfig;
    upsertProviderConfig(updated);
    reconcileComposerDefaults();
    return true;
  } catch (err) {
    reportAppError(err);
    return false;
  }
}

export async function refreshProviderModels(provider: AgentProvider): Promise<boolean> {
  refreshingModelsByProvider.set({ ...refreshingModelsByProvider(), [provider]: true });
  try {
    const fn = (LedgerAgent as { refreshProviderModels?: (p: string) => unknown })
      .refreshProviderModels;
    if (typeof fn !== "function") return false;
    const updated = (await Promise.resolve(fn(provider))) as ProviderConfig;
    upsertProviderConfig(updated);
    toastSuccess(t("settings.ai.modelsRefreshed", { provider: providerDisplayName(provider) }));
    return true;
  } catch (err) {
    reportAppError(err);
    return false;
  } finally {
    refreshingModelsByProvider.set({ ...refreshingModelsByProvider(), [provider]: false });
  }
}

export async function probeAllProviders(): Promise<void> {
  probingProviders.set(true);
  try {
    const fn = (LedgerAgent as { probeProviders?: () => unknown }).probeProviders;
    if (typeof fn !== "function") return;
    const list = (await Promise.resolve(fn())) as ProviderStatus[];
    providers.set(Array.isArray(list) ? list : []);
    const overridesFn = (LedgerAgent as { getProviderExecutableOverrides?: () => unknown })
      .getProviderExecutableOverrides;
    if (typeof overridesFn === "function") {
      const overrides = (await Promise.resolve(overridesFn())) as Record<string, string>;
      providerOverrides.set(overrides && typeof overrides === "object" ? overrides : {});
    }
    await loadProviderConfigs();
    reconcileComposerDefaults();
  } catch (err) {
    reportAppError(err);
  } finally {
    probingProviders.set(false);
  }
}

export async function saveProviderOverride(
  provider: AgentProvider,
  path: string | null,
): Promise<boolean> {
  try {
    const status = (await Promise.resolve(
      LedgerAgent.setProviderExecutableOverride(provider, path),
    )) as ProviderStatus;
    const nextProviders = providers().some((p) => p.provider === provider)
      ? providers().map((p) => (p.provider === provider ? status : p))
      : [...providers(), status];
    providers.set(nextProviders);
    const nextOverrides = { ...providerOverrides() };
    const trimmed = path?.trim() ?? "";
    if (trimmed) {
      nextOverrides[provider] = trimmed;
      toastSuccess(t("settings.ai.saved", { provider: providerDisplayName(provider) }));
    } else {
      delete nextOverrides[provider];
      toastSuccess(t("settings.ai.cleared", { provider: providerDisplayName(provider) }));
    }
    providerOverrides.set(nextOverrides);
    const curCfg = providerConfigFor(provider);
    if (curCfg) {
      upsertProviderConfig({
        ...curCfg,
        executable_override: trimmed || null,
      });
    }
    return true;
  } catch (err) {
    reportAppError(err);
    return false;
  }
}

export async function refreshSessions(): Promise<void> {
  sessionsLoading.set(true);
  try {
    const fn = (LedgerAgent as { listSessions?: () => unknown }).listSessions;
    if (typeof fn !== "function") {
      sessions.set([]);
      return;
    }
    const list = (await Promise.resolve(fn())) as AgentSessionRecord[];
    const rows = Array.isArray(list) ? list : [];
    const nextFp = rows[0]?.book_fingerprint ?? null;
    if (loadedBookFingerprint !== null && nextFp !== loadedBookFingerprint) {
      clearBookScopedState();
    } else {
      pruneSessionScopedState(new Set(rows.map((s) => s.id)));
    }
    loadedBookFingerprint = nextFp;
    sessions.set(rows);
    const currentId = activeSessionId();
    if (currentId && !rows.some((s) => s.id === currentId)) {
      activeSessionId.set(null);
    }
  } catch (err) {
    reportAppError(err);
  } finally {
    sessionsLoading.set(false);
  }
}

export async function createAgentSession(
  provider: AgentProvider = selectedProvider(),
  title?: string,
  model?: string | null,
  approvalMode: ApprovalMode = "auto_allow_session",
  thinkingLevel?: string | null,
): Promise<AgentSessionRecord | null> {
  try {
    const resolvedModel = model !== undefined ? model : draftModel();
    const resolvedThinking = thinkingLevel !== undefined ? thinkingLevel : draftThinkingLevel();
    const createFn = LedgerAgent.createSession as (
      provider: string,
      title: string,
      model: string | null,
      approvalMode: string,
      thinkingLevel?: string | null,
    ) => unknown;
    const created = (await Promise.resolve(
      createFn(
        provider,
        title?.trim() || t("ai.workbench.sessionDefaultTitle"),
        resolvedModel ?? null,
        approvalMode,
        resolvedThinking ?? null,
      ),
    )) as AgentSessionRecord;
    sessions.set([created, ...sessions().filter((s) => s.id !== created.id)]);
    activeSessionId.set(created.id);
    selectedProvider.set(created.provider);
    draftModel.set(created.model ?? null);
    draftThinkingLevel.set(created.thinking_level ?? null);
    persistComposerPrefs({
      provider: created.provider,
      model: created.model ?? null,
      thinking_level: created.thinking_level ?? null,
    });
    providerSwitchPrompt.set(null);
    return created;
  } catch (err) {
    reportAppError(err);
    return null;
  }
}

export async function selectOrResumeSession(sessionId: string): Promise<boolean> {
  const target = sessions().find((s) => s.id === sessionId);
  if (!target) return false;
  activeSessionId.set(sessionId);
  selectedProvider.set(target.provider);
  providerSwitchPrompt.set(null);
  if (isSessionActive(sessionId) || isSessionGenerating(sessionId)) return true;

  const getHistoryFn = (LedgerAgent as { getSessionHistory?: (id: string) => unknown })
    .getSessionHistory;
  if (typeof getHistoryFn !== "function") {
    historyLoadedBySession.set({ ...historyLoadedBySession(), [sessionId]: true });
    return true;
  }

  historyLoadingBySession.set({ ...historyLoadingBySession(), [sessionId]: true });
  try {
    const outcome = (await Promise.resolve(getHistoryFn(sessionId))) as SessionHistoryOutcome;
    if (outcome?.session) {
      sessions.set(sessions().map((s) => (s.id === sessionId ? outcome.session : s)));
    }
    if (outcome?.active) {
      addToSetSignal(activeSessionIds, sessionId);
    }
    if (!isSessionActive(sessionId) && !isSessionGenerating(sessionId)) {
      const entries = Array.isArray(outcome?.entries) ? outcome.entries : [];
      timelineBySession.set({
        ...timelineBySession(),
        [sessionId]: transcriptEntriesToTimeline(entries),
      });
    }
    historyLoadedBySession.set({ ...historyLoadedBySession(), [sessionId]: true });
    return true;
  } catch (err) {
    historyLoadedBySession.set({ ...historyLoadedBySession(), [sessionId]: true });
    reportAppError(err);
    return false;
  } finally {
    historyLoadingBySession.set(removeKey(historyLoadingBySession(), sessionId));
  }
}

async function ensureSessionActiveForSend(session: AgentSessionRecord): Promise<boolean> {
  if (isSessionActive(session.id)) {
    resumeFailureBySession.set(removeKey(resumeFailureBySession(), session.id));
    return true;
  }
  const hasLocalHistory = (timelineBySession()[session.id]?.length ?? 0) > 0;
  if (!session.native_session_id && hasLocalHistory) {
    resumeFailureBySession.set({
      ...resumeFailureBySession(),
      [session.id]: {
        code: "agent.native-session-missing",
        message: t("ai.workbench.resumeFailedHint"),
      },
    });
    return false;
  }
  try {
    const outcome = (await Promise.resolve(
      LedgerAgent.resumeSession(session.id, null),
    )) as ResumeSessionOutcome;
    if (outcome?.session) {
      sessions.set(sessions().map((s) => (s.id === session.id ? outcome.session : s)));
    }
    if (outcome?.active) {
      addToSetSignal(activeSessionIds, session.id);
    }
    resumeFailureBySession.set(removeKey(resumeFailureBySession(), session.id));
    return true;
  } catch (err) {
    const message = errorMessage(err);
    const code = errorCodeOf(err);
    resumeFailureBySession.set({
      ...resumeFailureBySession(),
      [session.id]: { code, message },
    });
    return false;
  }
}

export function clearResumeFailure(sessionId: string): void {
  resumeFailureBySession.set(removeKey(resumeFailureBySession(), sessionId));
}

export async function forkSessionWithSummary(
  sourceSessionId: string,
): Promise<AgentSessionRecord | null> {
  const source = sessions().find((s) => s.id === sourceSessionId);
  if (!source) return null;
  const items = timelineBySession()[sourceSessionId] ?? [];
  const summary = buildSessionContextSummary(items, { maxTurns: 8, maxBytes: 8 * 1024 });
  const title = `${source.title} (${t("ai.workbench.continuedSuffix")})`;
  const created = await createAgentSession(
    source.provider,
    title,
    source.model ?? null,
    source.approval_mode,
    source.thinking_level ?? null,
  );
  if (!created) return null;
  if (summary.length > 0) {
    pendingContextPrefixBySession.set({
      ...pendingContextPrefixBySession(),
      [created.id]: summary,
    });
  }
  resumeFailureBySession.set(removeKey(resumeFailureBySession(), sourceSessionId));
  return created;
}

export async function startFreshSessionFrom(
  sourceSessionId: string,
): Promise<AgentSessionRecord | null> {
  const source = sessions().find((s) => s.id === sourceSessionId);
  const created = await createAgentSession(
    source?.provider ?? selectedProvider(),
    undefined,
    source?.model ?? null,
    source?.approval_mode ?? "auto_allow_session",
    source?.thinking_level ?? null,
  );
  if (created) {
    resumeFailureBySession.set(removeKey(resumeFailureBySession(), sourceSessionId));
  }
  return created;
}

export async function renameAgentSession(sessionId: string, title: string): Promise<boolean> {
  const trimmed = title.trim();
  if (!trimmed) return false;
  try {
    const updated = (await Promise.resolve(
      LedgerAgent.renameSession(sessionId, trimmed),
    )) as AgentSessionRecord;
    sessions.set(sessions().map((s) => (s.id === sessionId ? updated : s)));
    return true;
  } catch (err) {
    reportAppError(err);
    return false;
  }
}

export async function deleteAgentSession(sessionId: string): Promise<boolean> {
  try {
    await Promise.resolve(LedgerAgent.deleteSession(sessionId));
    sessions.set(sessions().filter((s) => s.id !== sessionId));
    clearSessionScopedState(sessionId);
    if (activeSessionId() === sessionId) {
      activeSessionId.set(null);
      composerAttachments.set([]);
    }
    return true;
  } catch (err) {
    reportAppError(err);
    return false;
  }
}

export function requestProviderSelect(target: AgentProvider): void {
  const session = currentSession();
  if (!session) {
    selectedProvider.set(target);
    persistComposerPrefs({ provider: target });
    const allowedModels = visibleModelsForProvider(target);
    const curModel = draftModel();
    const cfg = providerConfigFor(target);
    if (
      curModel &&
      cfg &&
      cfg.enabled_models !== null &&
      !allowedModels.some((m) => m.id === curModel)
    ) {
      draftModel.set(null);
      persistComposerPrefs({ model: null });
    }
    const tOpts = thinkingOptionsForProvider(target);
    const curThinking = draftThinkingLevel();
    if (curThinking && tOpts.length > 0 && !tOpts.some((o) => o.id === curThinking)) {
      draftThinkingLevel.set(null);
      persistComposerPrefs({ thinking_level: null });
    }
    providerSwitchPrompt.set(null);
    return;
  }
  if (session.provider === target) {
    providerSwitchPrompt.set(null);
    return;
  }
  providerSwitchPrompt.set({
    sessionId: session.id,
    currentProvider: session.provider,
    targetProvider: target,
  });
}

export async function applySessionModel(model: string): Promise<boolean> {
  const trimmed = model.trim();
  if (!trimmed) return false;
  const session = currentSession();
  if (!session) {
    draftModel.set(trimmed);
    persistComposerPrefs({ provider: selectedProvider(), model: trimmed });
    return true;
  }
  try {
    await Promise.resolve(LedgerAgent.setModel(session.id, trimmed));
    sessions.set(sessions().map((s) => (s.id === session.id ? { ...s, model: trimmed } : s)));
    draftModel.set(trimmed);
    persistComposerPrefs({ provider: session.provider, model: trimmed });
    toastSuccess(t("ai.workbench.modelUpdated"));
    return true;
  } catch (err) {
    reportAppError(err);
    return false;
  }
}

export async function applySessionThinkingLevel(level: string | null): Promise<boolean> {
  const normalized = level?.trim() || null;
  const session = currentSession();
  if (!session) {
    draftThinkingLevel.set(normalized);
    persistComposerPrefs({ provider: selectedProvider(), thinking_level: normalized });
    return true;
  }
  try {
    const fn = (LedgerAgent as { setThinkingLevel?: (id: string, level: string | null) => unknown })
      .setThinkingLevel;
    if (typeof fn !== "function") {
      sessions.set(
        sessions().map((s) => (s.id === session.id ? { ...s, thinking_level: normalized } : s)),
      );
      draftThinkingLevel.set(normalized);
      persistComposerPrefs({ provider: session.provider, thinking_level: normalized });
      return true;
    }
    const outcome = (await Promise.resolve(fn(session.id, normalized))) as SetThinkingLevelOutcome;
    const updated = outcome?.session ?? { ...session, thinking_level: normalized };
    sessions.set(sessions().map((s) => (s.id === session.id ? updated : s)));
    draftThinkingLevel.set(normalized);
    persistComposerPrefs({ provider: session.provider, thinking_level: normalized });
    if (isSessionActive(session.id) && outcome && !outcome.live_applied) {
      toastSuccess(t("ai.workbench.thinkingNextSession"));
    } else {
      toastSuccess(t("ai.workbench.thinkingUpdated"));
    }
    return true;
  } catch (err) {
    reportAppError(err);
    return false;
  }
}

export async function updateSessionApprovalMode(mode: ApprovalMode): Promise<boolean> {
  const session = currentSession();
  if (!session) return false;
  try {
    const updated = (await Promise.resolve(
      LedgerAgent.setApprovalMode(session.id, mode),
    )) as AgentSessionRecord;
    sessions.set(sessions().map((s) => (s.id === session.id ? updated : s)));
    return true;
  } catch (err) {
    reportAppError(err);
    return false;
  }
}

export async function stageComposerAttachment(sourcePath: string): Promise<boolean> {
  const trimmed = sourcePath.trim();
  if (!trimmed) {
    toastError(t("ai.workbench.attachmentNeedPath"));
    return false;
  }
  let sessionId = activeSessionId();
  if (!sessionId) {
    const created = await createAgentSession(selectedProvider());
    if (!created) return false;
    sessionId = created.id;
  }
  try {
    const attachment = (await Promise.resolve(
      LedgerAgent.stageAttachment(sessionId, trimmed, true),
    )) as AgentAttachment;
    composerAttachments.set([
      ...composerAttachments().filter((a) => a.id !== attachment.id),
      attachment,
    ]);
    return true;
  } catch (err) {
    reportAppError(err);
    return false;
  }
}

export function removeComposerAttachment(attachmentId: string): void {
  composerAttachments.set(composerAttachments().filter((a) => a.id !== attachmentId));
}

export async function sendComposerMessage(text: string): Promise<boolean> {
  const trimmed = text.trim();
  const attachments = composerAttachments();
  if (!trimmed && attachments.length === 0) return false;

  let session = currentSession();
  if (!session) {
    const titleSeed = trimmed.slice(0, 24) || t("ai.workbench.sessionDefaultTitle");
    session = await createAgentSession(selectedProvider(), titleSeed);
    if (!session) return false;
  }

  const ready = await ensureSessionActiveForSend(session);
  if (!ready) return false;

  const summaryPrefix = pendingContextPrefixBySession()[session.id];
  const outboundMessage =
    summaryPrefix && summaryPrefix.length > 0
      ? `${t("ai.workbench.contextSummaryPrefixHeader")}\n\n${summaryPrefix}\n\n---\n\n${trimmed}`
      : trimmed;

  const nowMs = Date.now();
  updateTimeline(session.id, (items) => [
    ...finishStreamingItems(items),
    {
      id: nextItemId("user"),
      kind: "user",
      text: trimmed,
      attachments: [...attachments],
      timestampMs: nowMs,
    },
  ]);
  markTurnStarted(session.id, nowMs);
  addToSetSignal(generatingSessionIds, session.id);
  composerAttachments.set([]);

  try {
    await Promise.resolve(
      LedgerAgent.sendMessage(
        session.id,
        outboundMessage,
        attachments.length > 0 ? attachments : null,
      ),
    );
    if (summaryPrefix) {
      pendingContextPrefixBySession.set(removeKey(pendingContextPrefixBySession(), session.id));
    }
    return true;
  } catch (err) {
    removeFromSetSignal(generatingSessionIds, session.id);
    markTurnEnded(session.id);
    reportAppError(err);
    return false;
  }
}

export async function stopActiveGeneration(): Promise<void> {
  const sessionId = activeSessionId();
  if (!sessionId) return;
  try {
    await Promise.resolve(LedgerAgent.stopGeneration(sessionId));
    removeFromSetSignal(generatingSessionIds, sessionId);
    markTurnEnded(sessionId);
  } catch (err) {
    reportAppError(err);
  }
}

export async function respondWriteApproval(
  approvalId: string,
  decision: WriteApprovalDecision,
): Promise<boolean> {
  try {
    const resolved = Boolean(
      await Promise.resolve(LedgerAgent.respondApproval(approvalId, decision)),
    );
    const target = pendingApprovals().find((item) => item.request.approvalId === approvalId);
    const nextStatus = resolved ? approvalDecisionToStatus(decision) : "timed_out";
    pendingApprovals.set(
      pendingApprovals().map((item) =>
        item.request.approvalId === approvalId ? { ...item, status: nextStatus } : item,
      ),
    );
    if (resolved && decision === "allow_all_for_session" && target) {
      const sid = target.request.sessionId;
      sessions.set(
        sessions().map((s) => (s.id === sid ? { ...s, approval_mode: "auto_allow_session" } : s)),
      );
    }
    return resolved;
  } catch (err) {
    reportAppError(err);
    return false;
  }
}

export async function respondCliPermission(
  sessionId: string,
  requestId: string,
  decision: PermissionDecision,
): Promise<boolean> {
  try {
    await Promise.resolve(LedgerAgent.respondPermission(sessionId, requestId, decision));
    updateTimeline(sessionId, (items) =>
      items.map((item) =>
        item.kind === "permission" && item.requestId === requestId
          ? { ...item, status: permissionDecisionToStatus(decision) }
          : item,
      ),
    );
    return true;
  } catch (err) {
    reportAppError(err);
    return false;
  }
}

export function orderedProviderStatuses(): ProviderStatus[] {
  const byId = new Map(providers().map((p) => [p.provider, p]));
  return ALL_AGENT_PROVIDERS.map(
    (provider) =>
      byId.get(provider) ?? {
        provider,
        availability: "missing" as const,
        executable_path: null,
        source: null,
        auth_hint: null,
        version: null,
        detail: null,
      },
  );
}

export function resetAgentStore(): void {
  if (eventUnsubscribe) {
    eventUnsubscribe();
    eventUnsubscribe = null;
  }
  eventRefCount = 0;
  apiEventReceived = false;
  loadedBookFingerprint = null;
  itemSeq = 0;
  providers.set([]);
  providerConfigs.set([]);
  providerOverrides.set({});
  probingProviders.set(false);
  refreshingModelsByProvider.set({});
  selectedProvider.set("codex");
  draftModel.set(null);
  draftThinkingLevel.set(null);
  sessions.set([]);
  sessionsLoading.set(false);
  activeSessionId.set(null);
  clearBookScopedState();
  externalAccessEnabled.set(false);
  externalAccessLoaded.set(false);
  apiStatus.set(null);
  providerSwitchPrompt.set(null);
}
