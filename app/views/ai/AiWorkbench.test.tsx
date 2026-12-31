import { expect, open, test } from "nsh/test";
import { setLocale } from "nsh/i18n";
import { resetOverlays } from "../../overlayRegistry";
import { resetActiveAgentGuard } from "../../state/activeAgentGuard";
import { resetAppStore } from "../../state/appStore";
import { resetBookStore } from "../../state/bookStore";
import { resetDesktopState } from "../../state/desktop";
import { resetEncryptionGateState } from "../../state/encryptionGate";
import { resetFeatureToggles } from "../../state/featureToggles";
import { resetReferenceStore } from "../../state/referenceStore";
import { resetRouter } from "../../state/router";
import { resetShortcutState } from "../../state/shortcuts";
import { resetSidebarOrder } from "../../state/sidebarOrder";
import { resetStorageCache } from "../../state/storage";
import { clearAllToasts } from "../../state/toast";
import type {
  ActiveAgentWork,
  AgentAttachment,
  AgentProvider,
  AgentSessionRecord,
  AgentTranscriptEntry,
  ProviderStatus,
} from "../../types";
import { resetAgentStore } from "./agentStore";
import {
  buildDisplayBlocks,
  buildSessionContextSummary,
  classifyToolCall,
  contextUsagePercent,
  fileUriToLocalPath,
  filterModelOptions,
  filterSessions,
  formatActivitySummary,
  formatCompactTokens,
  formatCostUsd,
  formatDurationMs,
  isNearBottom,
  resolveModelDisplayLabel,
  summarizeToolCall,
  transcriptEntriesToTimeline,
} from "./aiTimeline";
import {
  approvalDecisionToStatus,
  formatAttachmentSize,
  formatRedactedPayload,
  redactString,
  remainingSeconds,
} from "./aiTypes";

function resetAllState() {
  resetOverlays();
  resetStorageCache();
  resetAppStore();
  resetFeatureToggles();
  resetSidebarOrder();
  resetRouter();
  resetReferenceStore();
  resetBookStore();
  resetEncryptionGateState();
  resetShortcutState();
  resetDesktopState();
  resetActiveAgentGuard();
  resetAgentStore();
  clearAllToasts();
  setLocale("zh-Hans");
}

function createEventBusMock() {
  let seq = 0;
  let queued: { seq: number; event: string; payload: unknown }[] = [];

  const emit = (event: string, payload: unknown) => {
    seq += 1;
    queued.push({ seq, event, payload });
  };

  const drain = () => {
    if (queued.length === 0) return [];
    const batch = queued;
    queued = [];
    return batch;
  };

  return {
    emit,
    drain,
    latestEventSeq: () => seq,
  };
}

function createWorkbenchMock(opts?: {
  initialSessions?: AgentSessionRecord[];
  sessionHistories?: Record<string, AgentTranscriptEntry[]>;
  resumeError?: string | null;
  activeWork?: ActiveAgentWork;
  providers?: ProviderStatus[];
}) {
  const bus = createEventBusMock();
  let sessions: AgentSessionRecord[] = [...(opts?.initialSessions ?? [])];
  let overrides: Record<string, string> = {};
  let activeWork: ActiveAgentWork = opts?.activeWork ?? {
    active_sessions: 0,
    pending_approvals: 0,
    has_work: false,
  };
  let nextSessionNum = 1;
  let nextAttachmentNum = 1;
  let activeBookId = "b1";
  const books = [
    { id: "b1", name: "家庭账本", dir: "/tmp/b1" },
    { id: "b2", name: "旅行账本", dir: "/tmp/b2" },
  ];

  const defaultProviders: ProviderStatus[] = opts?.providers ?? [
    {
      provider: "codex",
      availability: "available",
      executable_path: "/usr/local/bin/codex",
      source: "path",
      auth_hint: null,
      version: "0.42.0",
      detail: null,
    },
    {
      provider: "pi",
      availability: "missing",
      executable_path: null,
      source: null,
      auth_hint: null,
      version: null,
      detail: null,
    },
    {
      provider: "claude",
      availability: "not_logged_in",
      executable_path: "/usr/local/bin/claude",
      source: "path",
      auth_hint: null,
      version: "1.2.3",
      detail: null,
    },
    {
      provider: "dsh",
      availability: "available",
      executable_path: "/opt/dsh/bin/dsh",
      source: "custom",
      auth_hint: null,
      version: "2.0.0",
      detail: null,
    },
    {
      provider: "agy",
      availability: "missing",
      executable_path: null,
      source: null,
      auth_hint: null,
      version: null,
      detail: null,
    },
  ];

  const approvalCalls: { approvalId: string; decision: string }[] = [];
  const permissionCalls: { sessionId: string; requestId: string; decision: string }[] = [];
  const sendCalls: { sessionId: string; message: string; attachments: AgentAttachment[] | null }[] =
    [];
  const stageCalls: { sessionId: string; sourcePath: string; copyReadOnly: boolean }[] = [];
  const historyCalls: string[] = [];
  const resumeCalls: string[] = [];
  const deleteCalls: string[] = [];
  const renameCalls: { sessionId: string; title: string }[] = [];
  const stopCalls: string[] = [];
  const overrideCalls: { provider: string; path: string | null }[] = [];
  const switchBookCalls: string[] = [];
  const setApprovalModeCalls: { sessionId: string; mode: string }[] = [];
  const setModelCalls: { sessionId: string; model: string }[] = [];
  const setThinkingCalls: { sessionId: string; level: string | null }[] = [];
  const refreshModelsCalls: string[] = [];
  const setProviderEnabledCalls: { provider: AgentProvider; enabled: boolean }[] = [];
  const providerConfigsState = new Map<
    AgentProvider,
    {
      provider: AgentProvider;
      enabled: boolean;
      executable_override: string | null;
      enabled_models: string[] | null;
      custom_models: string[];
      cached_models: { id: string; label?: string | null }[];
      thinking_options: { id: string; label?: string | null }[];
    }
  >(
    defaultProviders.map((p) => [
      p.provider,
      {
        provider: p.provider,
        enabled: true,
        executable_override: null,
        enabled_models: null,
        custom_models: [],
        cached_models:
          p.provider === "dsh"
            ? [
                { id: "dsh-fast", label: "DSH Fast" },
                { id: "dsh-pro", label: "DSH Pro" },
              ]
            : [],
        thinking_options:
          p.provider === "dsh"
            ? [
                { id: "low", label: "low" },
                { id: "high", label: "high" },
              ]
            : [],
      },
    ]),
  );
  let prepareExitCalls = 0;
  let listAccountsCalls = 0;

  const modules = {
    "nsh/desktop": {
      "FileDialog.openFile": async () => "/tmp/statement.csv",
      "FileDialog.openFolder": async () => null,
      "FileDialog.saveFile": async () => null,
    },
    "ledger-native": {
      "LedgerRuntime.getBootStatus": () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.bootstrap": async () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.restartApp": async () => ({ phase: "ready" }),
      "LedgerRuntime.latestEventSeq": () => bus.latestEventSeq(),
      "LedgerRuntime.waitEvents": () => new Promise(() => {}),
      "LedgerRuntime.appBuildInfo": () => ({
        version: "0.20.0",
        commit: "abc1234",
        events: bus.drain(),
      }),
      "LedgerRuntime.getApiServerStatus": () => ({
        address: "127.0.0.1:9527",
        state: "running",
        locked: false,
      }),
      "LedgerRuntime.logFrontendError": () => {},
      "LedgerRuntime.prepareExit": async () => {
        prepareExitCalls += 1;
      },
      "LedgerRuntime.setAutoUpdateEnabled": () => {},
      "LedgerAgent.probeProviders": async () => defaultProviders,
      "LedgerAgent.getProviderExecutableOverrides": () => ({ ...overrides }),
      "LedgerAgent.getProviderConfigs": () => [...providerConfigsState.values()],
      "LedgerAgent.setProviderEnabled": (provider: AgentProvider, enabled: boolean) => {
        setProviderEnabledCalls.push({ provider, enabled });
        const cur = providerConfigsState.get(provider)!;
        const next = { ...cur, enabled };
        providerConfigsState.set(provider, next);
        return next;
      },
      "LedgerAgent.setProviderEnabledModels": (
        provider: AgentProvider,
        models: string[] | null,
      ) => {
        const cur = providerConfigsState.get(provider)!;
        const next = { ...cur, enabled_models: models };
        providerConfigsState.set(provider, next);
        return next;
      },
      "LedgerAgent.setProviderCustomModels": (provider: AgentProvider, models: string[]) => {
        const cur = providerConfigsState.get(provider)!;
        const nextEnabled =
          cur.enabled_models === null
            ? null
            : Array.from(new Set([...cur.enabled_models, ...models]));
        const next = { ...cur, custom_models: models, enabled_models: nextEnabled };
        providerConfigsState.set(provider, next);
        return next;
      },
      "LedgerAgent.refreshProviderModels": async (provider: AgentProvider) => {
        refreshModelsCalls.push(provider);
        const cur = providerConfigsState.get(provider)!;
        const next = {
          ...cur,
          cached_models: [
            { id: `${provider}-m1`, label: `${provider} Model 1` },
            { id: `${provider}-m2`, label: `${provider} Model 2` },
          ],
        };
        providerConfigsState.set(provider, next);
        return next;
      },
      "LedgerAgent.setThinkingLevel": async (sessionId: string, level: string | null) => {
        setThinkingCalls.push({ sessionId, level });
        sessions = sessions.map((s) => (s.id === sessionId ? { ...s, thinking_level: level } : s));
        return { live_applied: true, session: sessions.find((s) => s.id === sessionId) };
      },
      "LedgerAgent.setProviderExecutableOverride": async (
        provider: AgentProvider,
        path: string | null,
      ) => {
        overrideCalls.push({ provider, path });
        if (path && path.trim().length > 0) {
          overrides[provider] = path.trim();
        } else {
          delete overrides[provider];
        }
        return {
          provider,
          availability: "available",
          executable_path: path && path.trim().length > 0 ? path.trim() : `/usr/bin/${provider}`,
          source: path && path.trim().length > 0 ? "custom" : "path",
          auth_hint: null,
          version: "1.0.0",
          detail: null,
        } satisfies ProviderStatus;
      },
      "LedgerAgent.listSessions": async () => [...sessions],
      "LedgerAgent.createSession": async (
        provider: AgentProvider,
        title: string,
        model: string | null,
        approvalMode: string | null,
        thinkingLevel: string | null = null,
      ) => {
        const rec: AgentSessionRecord = {
          id: `s${nextSessionNum++}`,
          book_fingerprint: "fp-family-1234",
          provider,
          native_session_id: null,
          title,
          model,
          thinking_level: thinkingLevel ?? null,
          approval_mode: approvalMode === "ask" ? "ask" : "auto_allow_session",
          created_at: "2026-12-29T10:00:00Z",
          updated_at: "2026-12-29T10:00:00Z",
        };
        sessions = [rec, ...sessions];
        return rec;
      },
      "LedgerAgent.renameSession": async (sessionId: string, title: string) => {
        renameCalls.push({ sessionId, title });
        sessions = sessions.map((s) => (s.id === sessionId ? { ...s, title } : s));
        return sessions.find((s) => s.id === sessionId);
      },
      "LedgerAgent.deleteSession": async (sessionId: string) => {
        deleteCalls.push(sessionId);
        sessions = sessions.filter((s) => s.id !== sessionId);
        return true;
      },
      "LedgerAgent.getSessionHistory": async (sessionId: string) => {
        historyCalls.push(sessionId);
        const rec = sessions.find((s) => s.id === sessionId);
        return {
          session: rec,
          active: false,
          entries: opts?.sessionHistories?.[sessionId] ?? [],
        };
      },
      "LedgerAgent.resumeSession": async (sessionId: string) => {
        resumeCalls.push(sessionId);
        if (opts?.resumeError) {
          throw new Error(opts.resumeError);
        }
        const rec = sessions.find((s) => s.id === sessionId);
        return { session: rec, active: true };
      },
      "LedgerAgent.sendMessage": async (
        sessionId: string,
        message: string,
        attachments: AgentAttachment[] | null,
      ) => {
        sendCalls.push({ sessionId, message, attachments });
      },
      "LedgerAgent.setModel": async (sessionId: string, model: string) => {
        setModelCalls.push({ sessionId, model });
        sessions = sessions.map((s) => (s.id === sessionId ? { ...s, model } : s));
      },
      "LedgerAgent.setApprovalMode": async (sessionId: string, mode: string) => {
        setApprovalModeCalls.push({ sessionId, mode });
        sessions = sessions.map((s) =>
          s.id === sessionId
            ? {
                ...s,
                approval_mode: mode === "auto_allow_session" ? "auto_allow_session" : "ask",
              }
            : s,
        );
        return sessions.find((s) => s.id === sessionId);
      },
      "LedgerAgent.stopGeneration": async (sessionId: string) => {
        stopCalls.push(sessionId);
      },
      "LedgerAgent.stopSession": async () => {},
      "LedgerAgent.stageAttachment": async (
        sessionId: string,
        sourcePath: string,
        copyReadOnly: boolean,
      ) => {
        stageCalls.push({ sessionId, sourcePath, copyReadOnly });
        const fileName = sourcePath.split("/").pop() ?? sourcePath;
        return {
          id: `att-${nextAttachmentNum++}`,
          file_name: fileName,
          path: `/sandbox/${fileName}`,
          kind: "csv",
          byte_len: 2048,
          read_only_copy: copyReadOnly,
        } satisfies AgentAttachment;
      },
      "LedgerAgent.respondApproval": (approvalId: string, decision: string) => {
        approvalCalls.push({ approvalId, decision });
        return true;
      },
      "LedgerAgent.respondPermission": async (
        sessionId: string,
        requestId: string,
        decision: string,
      ) => {
        permissionCalls.push({ sessionId, requestId, decision });
      },
      "LedgerAgent.hasActiveAgentWork": () => activeWork,
      "LedgerCurrencies.listCurrencies": async () => [
        { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
      ],
      "LedgerAccounts.listAccounts": async () => {
        listAccountsCalls += 1;
        return [];
      },
      "LedgerCategories.listCategories": async () => [],
      "LedgerMerchants.listMerchants": async () => [],
      "LedgerInsurer.listInsurers": async () => [],
      "LedgerSettings.getBaseCurrency": async () => ({ code: "CNY" }),
      "LedgerSettings.getLogLevel": async () => ({ level: "info" }),
      "LedgerBook.listBooks": async () => ({
        books: [...books],
        active_id: activeBookId,
        mutable: true,
        fallback_reason: null,
      }),
      "LedgerBook.switchBook": async (id: string) => {
        switchBookCalls.push(id);
        activeBookId = id;
        return { id };
      },
      "LedgerDashboard.dashboardOverview": async () => ({
        native_currency: "CNY",
        net_worth_cents: 0,
        accounts_balance_cents: 0,
        holdings_market_value_cents: 0,
        physical_assets_value_cents: 0,
      }),
      "LedgerScheduled.setAutoExecutionEnabled": () => {},
    },
  };

  return {
    modules,
    bus,
    approvalCalls,
    permissionCalls,
    sendCalls,
    stageCalls,
    historyCalls,
    resumeCalls,
    deleteCalls,
    renameCalls,
    stopCalls,
    overrideCalls,
    switchBookCalls,
    setApprovalModeCalls,
    setModelCalls,
    setThinkingCalls,
    refreshModelsCalls,
    setProviderEnabledCalls,
    getPrepareExitCalls: () => prepareExitCalls,
    getListAccountsCalls: () => listAccountsCalls,
    setActiveWork: (next: ActiveAgentWork) => {
      activeWork = next;
    },
  };
}

test("aiTypes helpers redact secrets, compute countdown, and format attachment size", () => {
  expect(redactString("Authorization: Bearer abc.def-123")).toBe(
    "Authorization: Bearer [REDACTED]",
  );
  expect(redactString("LEDGER_API_TOKEN=inline_tok_456")).toBe("LEDGER_API_TOKEN=[REDACTED]");
  expect(redactString("ledger_api_token=lower_tok_789")).toBe("ledger_api_token=[REDACTED]");
  expect(redactString('"LEDGER_API_TOKEN": "json_tok_999"')).toBe(
    '"LEDGER_API_TOKEN": "[REDACTED]"',
  );
  expect(redactString("LEDGER_API_TOKEN: colon_tok_111")).toBe("LEDGER_API_TOKEN: [REDACTED]");
  expect(redactString("LEDGER_API_TOKEN=$OTHER")).toBe("LEDGER_API_TOKEN=$OTHER");
  expect(redactString("echo $LEDGER_API_TOKEN")).toBe("echo $LEDGER_API_TOKEN");
  expect(redactString("MY_LEDGER_API_TOKEN=keep_me")).toBe("MY_LEDGER_API_TOKEN=keep_me");
  const redacted = formatRedactedPayload({
    authorization: "Bearer secret",
    session_token: "tok-1",
    amount_cents: 1200,
    nested: { note: "ok" },
  });
  expect(redacted).toContain("[REDACTED]");
  expect(redacted).not.toContain("tok-1");
  expect(redacted).toContain("1200");
  expect(remainingSeconds(1000, 30000, 11500)).toBe(20);
  expect(remainingSeconds(1000, 30000, 40000)).toBe(0);
  expect(approvalDecisionToStatus("allow")).toBe("allowed");
  expect(approvalDecisionToStatus("deny")).toBe("denied");
  expect(approvalDecisionToStatus("allow_all_for_session")).toBe("allow_all");
  expect(formatAttachmentSize(512)).toBe("512 B");
  expect(formatAttachmentSize(2048)).toBe("2.0 KB");
});

test("ai route renders workbench and manages session create, resume, and rail collapse", async () => {
  resetAllState();
  const existing: AgentSessionRecord = {
    id: "s-existing",
    book_fingerprint: "fp-family-1234",
    provider: "codex",
    native_session_id: "native-1",
    title: "既有对账会话",
    model: null,
    approval_mode: "ask",
    created_at: "2026-12-29T09:00:00Z",
    updated_at: "2026-12-29T09:30:00Z",
  };
  const mock = createWorkbenchMock({ initialSessions: [existing] });

  const app = await open("./AiWorkbenchTestApp.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    clock: {},
    modules: mock.modules,
  });

  await app.waitFor("id:ai-workbench-view");
  expect(app.shows("id:ai-external-access-btn")).toBe(false);
  expect(app.shows("id:ai-session-row-s-existing")).toBe(true);

  await app.press("id:ai-session-select-s-existing");
  await app.waitUntil(() => mock.historyCalls.includes("s-existing"));
  expect(mock.resumeCalls).toEqual([]);
  expect(app.shows("id:ai-session-running-s-existing")).toBe(false);

  await app.press("id:ai-new-session-btn");
  await app.waitFor("id:ai-session-row-s1");

  await app.press("id:ai-session-rail-collapse");
  await app.waitUntil(() => !app.shows("id:ai-session-rail"));
  await app.press("id:ai-session-rail-expand");
  await app.waitFor("id:ai-session-rail");
});

test("ai session overflow menu renames and deletes sessions", async () => {
  resetAllState();
  const existing: AgentSessionRecord = {
    id: "s1",
    book_fingerprint: "fp-family-1234",
    provider: "codex",
    native_session_id: null,
    title: "待整理会话",
    model: null,
    approval_mode: "ask",
    created_at: "2026-12-29T09:00:00Z",
    updated_at: "2026-12-29T09:30:00Z",
  };
  const mock = createWorkbenchMock({ initialSessions: [existing] });

  const app = await open("./AiWorkbenchTestApp.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    clock: {},
    modules: mock.modules,
  });

  await app.waitFor("id:ai-session-row-s1");

  await app.press("id:ai-session-menu-s1");
  await app.waitFor("id:ai-session-rename-s1");
  await app.press("id:ai-session-rename-s1");
  await app.waitFor("id:ai-session-rename-modal");
  await app.clear("id:ai-session-rename-input");
  await app.type("id:ai-session-rename-input", "十二月账单导入");
  await app.press("id:ai-session-rename-submit");
  await app.waitUntil(() => !app.shows("id:ai-session-rename-modal"));
  await app.waitFor("text:十二月账单导入");

  await app.press("id:ai-session-menu-s1");
  await app.waitFor("id:ai-session-delete-s1");
  await app.press("id:ai-session-delete-s1");
  await app.waitFor("id:ai-session-delete-modal");
  await app.press("id:ai-session-delete-confirm");
  await app.waitUntil(() => !app.shows("id:ai-session-row-s1"));
  expect(mock.deleteCalls).toContain("s1");
});

test("ai workbench guides new session on tool switch, updates model and thinking level, and removes approval toggle", async () => {
  resetAllState();
  const existing: AgentSessionRecord = {
    id: "s-existing",
    book_fingerprint: "fp-family-1234",
    provider: "codex",
    native_session_id: "native-1",
    title: "既有对账会话",
    model: null,
    approval_mode: "auto_allow_session",
    created_at: "2026-12-29T09:00:00Z",
    updated_at: "2026-12-29T09:30:00Z",
  };
  const mock = createWorkbenchMock({ initialSessions: [existing] });

  const app = await open("./AiWorkbenchTestApp.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    clock: {},
    modules: mock.modules,
  });

  await app.waitFor("id:ai-session-select-s-existing");
  await app.press("id:ai-session-select-s-existing");
  await app.waitUntil(() => mock.historyCalls.includes("s-existing"));
  expect(app.shows("id:ai-approval-mode-toggle")).toBe(false);

  await app.press("id:ai-tool-popover-btn");
  await app.waitFor("id:ai-provider-select-claude");
  expect(app.shows("id:ai-provider-select-pi")).toBe(false);
  expect(app.shows("id:ai-provider-select-agy")).toBe(false);
  await app.press("id:ai-provider-select-claude");
  await app.waitFor("id:ai-provider-switch-guide");
  await app.press("id:ai-provider-switch-cancel");
  await app.waitUntil(() => !app.shows("id:ai-provider-switch-guide"));

  await app.press("id:ai-tool-popover-btn");
  await app.waitFor("id:ai-provider-select-dsh");
  await app.press("id:ai-provider-select-dsh");
  await app.waitFor("id:ai-provider-switch-guide");
  await app.press("id:ai-provider-switch-create");
  await app.waitFor("id:ai-session-row-s1");

  await app.press("id:ai-model-popover-btn");
  await app.waitFor("id:ai-model-option-dsh-pro");
  await app.press("id:ai-model-option-dsh-pro");
  await app.waitUntil(() => mock.setModelCalls.length === 1);
  expect(mock.setModelCalls[0]).toEqual({ sessionId: "s1", model: "dsh-pro" });
  await app.waitFor("text:DSH Pro");

  await app.press("id:ai-thinking-popover-btn");
  await app.waitFor("id:ai-thinking-option-high");
  await app.press("id:ai-thinking-option-high");
  await app.waitUntil(() => mock.setThinkingCalls.length === 1);
  expect(mock.setThinkingCalls[0]).toEqual({ sessionId: "s1", level: "high" });
});

test("ai composer stages attachments via popover, removes chips, sends, and stops", async () => {
  resetAllState();
  const existing: AgentSessionRecord = {
    id: "s-chat",
    book_fingerprint: "fp-family-1234",
    provider: "codex",
    native_session_id: null,
    title: "附件测试会话",
    model: null,
    approval_mode: "ask",
    created_at: "2026-12-29T09:00:00Z",
    updated_at: "2026-12-29T09:30:00Z",
  };
  const mock = createWorkbenchMock({ initialSessions: [existing] });

  const app = await open("./AiWorkbenchTestApp.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    clock: {},
    modules: mock.modules,
  });

  await app.waitFor("id:ai-session-select-s-chat");
  await app.press("id:ai-session-select-s-chat");
  await app.waitUntil(() => mock.historyCalls.includes("s-chat"));

  await app.press("id:ai-attachment-menu-btn");
  await app.waitFor("id:ai-attachment-path-input");
  await app.type("id:ai-attachment-path-input", "/tmp/alipay.csv");
  await app.press("id:ai-attachment-add-btn");
  await app.waitFor("id:ai-attachment-chip-att-1");
  expect(mock.stageCalls[0]).toEqual({
    sessionId: "s-chat",
    sourcePath: "/tmp/alipay.csv",
    copyReadOnly: true,
  });

  await app.press("id:ai-attachment-menu-btn");
  await app.waitFor("id:ai-attachment-pick-btn");
  await app.press("id:ai-attachment-pick-btn");
  await app.waitFor("id:ai-attachment-chip-att-2");
  await app.press("id:ai-attachment-remove-att-2");
  await app.waitUntil(() => !app.shows("id:ai-attachment-chip-att-2"));

  await app.type("id:ai-composer-input", "帮我核对这批账单");
  await app.press("id:ai-send-btn");
  await app.waitUntil(() => mock.sendCalls.length === 1);
  expect(mock.sendCalls[0].message).toBe("帮我核对这批账单");
  expect(mock.sendCalls[0].attachments?.length).toBe(1);
  await app.waitFor("id:ai-turn-working");
  await app.waitFor("id:ai-turn-working-spinner");

  await app.press("id:ai-stop-btn");
  await app.waitUntil(() => mock.stopCalls.includes("s-chat"));
  await app.waitFor("id:ai-turn-footer");
  expect(app.shows("id:ai-turn-working-spinner")).toBe(false);
});

test("ai workbench handles streaming, redacted tool cards, and permission requests", async () => {
  resetAllState();
  const existing: AgentSessionRecord = {
    id: "s-chat",
    book_fingerprint: "fp-family-1234",
    provider: "codex",
    native_session_id: null,
    title: "对话测试会话",
    model: null,
    approval_mode: "ask",
    created_at: "2026-12-29T09:00:00Z",
    updated_at: "2026-12-29T09:30:00Z",
  };
  const mock = createWorkbenchMock({ initialSessions: [existing] });

  const app = await open("./AiWorkbenchTestApp.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    clock: {},
    modules: mock.modules,
  });

  await app.waitFor("id:ai-session-select-s-chat");
  await app.press("id:ai-session-select-s-chat");
  await app.waitUntil(() => mock.historyCalls.includes("s-chat"));

  mock.bus.emit("ledger:agent-event", {
    type: "message_delta",
    session_id: "s-chat",
    text: "先分析表格结构",
    channel: "thinking",
  });
  mock.bus.emit("ledger:agent-event", {
    type: "message_delta",
    session_id: "s-chat",
    text: "已读取 3 条",
    channel: "assistant",
  });
  mock.bus.emit("ledger:agent-event", {
    type: "message_delta",
    session_id: "s-chat",
    text: "交易记录。",
    channel: "assistant",
  });
  mock.bus.emit("ledger:agent-event", {
    type: "tool_call",
    session_id: "s-chat",
    call_id: "call-1",
    tool_name: "import_csv",
    arguments: { authorization: "Bearer super-secret", rows: 3 },
  });
  mock.bus.emit("ledger:agent-event", {
    type: "tool_result",
    session_id: "s-chat",
    call_id: "call-1",
    tool_name: "import_csv",
    output: "ok Bearer another-secret",
    is_error: false,
  });
  mock.bus.emit("ledger:agent-event", {
    type: "permission_request",
    session_id: "s-chat",
    request_id: "perm-1",
    kind: "shell",
    summary: "读取只读副本",
    details: { command: "cat /sandbox/alipay.csv" },
  });

  await app.press("id:test-drain-events");
  await app.waitFor("text:已读取 3 条交易记录。");
  await app.waitFor("id:ai-tool-card-call-1");
  await app.press("id:ai-tool-toggle-call-1");
  await app.waitFor("text:工具结果");
  expect(app.shows("text:super-secret")).toBe(false);
  expect(app.shows("text:another-secret")).toBe(false);

  await app.waitFor("id:permission-request-card-perm-1");
  await app.press("id:permission-allow-once-perm-1");
  await app.waitUntil(() => mock.permissionCalls.length === 1);
  expect(mock.permissionCalls[0]).toEqual({
    sessionId: "s-chat",
    requestId: "perm-1",
    decision: "allow_once",
  });
});

test("write approval cards wire allow, deny, allow_all_for_session, timeout state, and ledger:changed refresh", async () => {
  resetAllState();
  const existing: AgentSessionRecord = {
    id: "s-approve",
    book_fingerprint: "fp-family-1234",
    provider: "codex",
    native_session_id: null,
    title: "审批测试会话",
    model: null,
    approval_mode: "ask",
    created_at: "2026-12-29T09:00:00Z",
    updated_at: "2026-12-29T09:00:00Z",
  };
  const mock = createWorkbenchMock({ initialSessions: [existing] });

  const app = await open("./AiWorkbenchTestApp.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    clock: {},
    modules: mock.modules,
  });

  await app.waitFor("id:ai-session-select-s-approve");
  await app.press("id:ai-session-select-s-approve");
  await app.waitUntil(() => mock.historyCalls.includes("s-approve"));

  mock.bus.emit("ledger:agent-approval-request", {
    approvalId: "ap-1",
    sessionId: "s-approve",
    bookFingerprint: "fp-family-1234",
    method: "POST",
    path: "/api/transactions",
    summary: "新增一笔餐饮支出 ¥35.00",
    keyFields: { amount_cents: 3500, category: "餐饮" },
    timeoutMs: 60_000,
  });
  await app.press("id:test-drain-events");
  await app.waitFor("id:write-approval-card-ap-1");
  await app.waitFor("id:ai-session-pending-s-approve");
  await app.press("id:approval-toggle-fields-ap-1");
  await app.waitFor("id:approval-fields-ap-1");
  await app.press("id:approval-allow-ap-1");
  await app.waitUntil(() => mock.approvalCalls.length === 1);
  expect(mock.approvalCalls[0]).toEqual({ approvalId: "ap-1", decision: "allow" });

  mock.bus.emit("ledger:agent-approval-request", {
    approvalId: "ap-2",
    sessionId: "s-approve",
    bookFingerprint: "fp-family-1234",
    method: "DELETE",
    path: "/api/transactions/t1",
    summary: "删除一笔重复交易",
    keyFields: { id: "t1" },
    timeoutMs: 60_000,
  });
  await app.press("id:test-drain-events");
  await app.waitFor("id:write-approval-card-ap-2");
  await app.press("id:approval-deny-ap-2");
  await app.waitUntil(() => mock.approvalCalls.length === 2);
  expect(mock.approvalCalls[1]).toEqual({ approvalId: "ap-2", decision: "deny" });

  mock.bus.emit("ledger:agent-approval-request", {
    approvalId: "ap-3",
    sessionId: "s-approve",
    bookFingerprint: "fp-family-1234",
    method: "POST",
    path: "/api/transactions/batch",
    summary: "批量导入 10 笔账单",
    keyFields: { count: 10 },
    timeoutMs: 60_000,
  });
  await app.press("id:test-drain-events");
  await app.waitFor("id:write-approval-card-ap-3");
  await app.press("id:approval-allow-all-ap-3");
  await app.waitUntil(() => mock.approvalCalls.length === 3);
  expect(mock.approvalCalls[2]).toEqual({
    approvalId: "ap-3",
    decision: "allow_all_for_session",
  });

  mock.bus.emit("ledger:agent-approval-request", {
    approvalId: "ap-timeout",
    sessionId: "s-approve",
    bookFingerprint: "fp-family-1234",
    method: "POST",
    path: "/api/accounts",
    summary: "超时请求",
    keyFields: {},
    timeoutMs: 0,
  });
  await app.press("id:test-drain-events");
  await app.waitFor("id:approval-timeout-ap-timeout");
  expect(app.shows("id:approval-allow-ap-timeout")).toBe(false);

  const beforeAccountsCalls = mock.getListAccountsCalls();
  mock.bus.emit("ledger:changed", { kinds: ["accounts"] });
  await app.press("id:test-drain-events");
  await app.waitUntil(() => mock.getListAccountsCalls() > beforeAccountsCalls);
});

test("api status modal shows local API status without external access or startup token", async () => {
  resetAllState();
  const mock = createWorkbenchMock();

  const app = await open("./AiWorkbenchTestApp.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    clock: {},
    modules: mock.modules,
  });

  await app.waitFor("id:ai-workbench-view");
  await app.press("id:ai-toolbar-api-status");
  await app.waitFor("id:ai-api-status-modal");
  await app.waitFor("id:api-server-status-card");

  expect(app.shows("id:ai-external-access-btn")).toBe(false);
  expect(app.shows("id:prompt-body")).toBe(false);
  expect(app.shows("id:external-access-toggle")).toBe(false);
  expect(app.texts("id:api-server-address")[0]).toContain("127.0.0.1:9527");
  expect(app.texts().join("\n")).not.toContain("启动期令牌");

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:ai-api-status-modal"));
});

test("settings ai tab manages tool enablement, custom path, refresh models, and allowlist", async () => {
  resetAllState();
  const mock = createWorkbenchMock();

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    clock: {},
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-tab-ai");
  await app.press("id:settings-tab-ai");
  await app.waitFor("id:settings-ai-tab");
  expect(app.texts("id:settings-ai-tab")).not.toContain("AI 工具");
  expect(app.texts("id:settings-ai-tab").join("|")).not.toContain(
    "配置本机 AI 工具接入、启用状态与对话框中展示的模型清单。",
  );
  expect(app.accessibility("id:settings-ai-tool-item-codex")?.role).toBe("tab");
  expect(app.accessibility("id:settings-ai-tool-item-codex")?.selected).toBe(true);

  await app.press("id:settings-ai-tool-item-pi");
  await app.waitFor("id:ai-provider-guide-pi");
  expect(app.accessibility("id:settings-ai-tool-item-pi")?.selected).toBe(true);
  expect(app.accessibility("id:settings-ai-tool-item-codex")?.selected).toBe(false);
  expect(app.enabled("id:settings-ai-enable-pi")).toBe(false);
  expect(app.accessibility("id:settings-ai-enable-pi")?.selected).toBe(false);
  expect(app.texts("id:settings-ai-detail-pi").join("|")).toContain("不可启用");
  expect(app.texts("id:settings-ai-detail-pi").join("|")).not.toContain("未探测到可执行文件");
  expect(app.texts("id:ai-provider-guide-pi").join("|")).toContain("下方");
  expect(app.texts("id:settings-ai-tool-item-pi").join("|")).not.toContain("停用");
  expect(mock.setProviderEnabledCalls).toEqual([]);
  await app.type("id:ai-provider-path-pi", "/opt/custom/pi");
  await app.press("id:ai-provider-save-pi");
  await app.waitUntil(() => mock.overrideCalls.length === 1);
  expect(mock.overrideCalls[0]).toEqual({ provider: "pi", path: "/opt/custom/pi" });

  await app.press("id:settings-ai-tool-item-dsh");
  await app.waitFor("id:settings-ai-model-toggle-dsh-dsh-fast");
  await app.press("id:settings-ai-refresh-models-dsh");
  await app.waitUntil(() => mock.refreshModelsCalls.includes("dsh"));
  await app.waitFor("id:settings-ai-model-toggle-dsh-dsh-m1");

  await app.press("id:settings-ai-model-toggle-dsh-dsh-m2");

  const dshTexts = app.texts("id:settings-ai-model-list-dsh").join("|");
  expect(dshTexts.indexOf("dsh-m1")).toBeLessThan(dshTexts.indexOf("dsh-m2"));

  await app.press("id:settings-ai-enable-dsh");
  await app.waitUntil(() => mock.setProviderEnabledCalls.length === 1);
  expect(mock.setProviderEnabledCalls[0]).toEqual({ provider: "dsh", enabled: false });
  await app.waitUntil(() => app.texts("id:settings-ai-tool-item-dsh").join("|").includes("停用"));

  await app.type("id:settings-ai-model-search-dsh", "dsh-m1");
  await app.waitUntil(() => !app.shows("id:settings-ai-model-toggle-dsh-dsh-m2"));
  await app.press("id:settings-ai-tool-item-codex");
  await app.waitFor("id:settings-ai-model-search-codex");
  await app.press("id:settings-ai-refresh-models-codex");
  await app.waitUntil(() => mock.refreshModelsCalls.includes("codex"));
  await app.waitFor("id:settings-ai-model-toggle-codex-codex-m1");
  await app.waitFor("id:settings-ai-model-toggle-codex-codex-m2");

  await app.press("id:settings-ai-tool-item-dsh");
  await app.waitFor("id:settings-ai-model-toggle-dsh-dsh-m1");
  expect(app.shows("id:settings-ai-model-toggle-dsh-dsh-m2")).toBe(false);
});

test("active agent work prompts on book switch and silently tears down on window close", async () => {
  resetAllState();
  const mock = createWorkbenchMock({
    activeWork: { active_sessions: 1, pending_approvals: 2, has_work: true },
  });

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    clock: {},
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:book-entry");
  await app.waitFor("text:旅行账本");
  await app.press("text:旅行账本");
  await app.waitFor("id:book-switch-confirm");
  await app.press("id:book-switch-confirm");
  await app.waitFor("id:agent-book-switch-modal");
  await app.press("id:agent-book-switch-cancel");
  await app.waitUntil(() => !app.shows("id:agent-book-switch-modal"));
  expect(mock.switchBookCalls).toEqual([]);

  await app.press("id:book-entry");
  await app.waitFor("text:旅行账本");
  await app.press("text:旅行账本");
  await app.waitFor("id:book-switch-confirm");
  await app.press("id:book-switch-confirm");
  await app.waitFor("id:agent-book-switch-modal");
  await app.press("id:agent-book-switch-confirm");
  await app.waitUntil(() => mock.switchBookCalls.length === 1);
  expect(mock.switchBookCalls).toEqual(["b2"]);

  await app.quitRequest();
  expect(app.shows("id:window-close-modal")).toBe(false);
  await app.waitUntil(() => mock.getPrepareExitCalls() === 1);

  await app.quitRequest();
  expect(app.shows("id:window-close-modal")).toBe(false);
  expect(mock.getPrepareExitCalls()).toBe(1);
});

test("aiTimeline helpers group consecutive activities, summarize curl tools, and check scroll proximity", () => {
  expect(classifyToolCall("bash")).toBe("command");
  expect(classifyToolCall("read_file")).toBe("read");
  expect(classifyToolCall("edit_file")).toBe("edit");
  expect(classifyToolCall("grep")).toBe("search");
  expect(classifyToolCall("custom_op")).toBe("other");

  expect(
    summarizeToolCall(
      "bash",
      JSON.stringify({
        command: "curl -s http://127.0.0.1:9527/api/v1/transactions?limit=10",
      }),
    ),
  ).toBe("GET /api/v1/transactions?limit=10");

  expect(
    summarizeToolCall(
      "bash",
      JSON.stringify({
        command: "curl -s -X POST -d '{\"x\":1}' http://127.0.0.1:9527/api/v1/transactions/batch",
      }),
    ),
  ).toBe("POST /api/v1/transactions/batch");

  expect(
    summarizeToolCall(
      "read_file",
      JSON.stringify({ path: "/home/user/data/statements/alipay.csv" }),
    ),
  ).toBe("…/statements/alipay.csv");

  const blocks = buildDisplayBlocks([
    { id: "u1", kind: "user", text: "hi", attachments: [] },
    { id: "t1", kind: "thinking", text: "analyzing", streaming: false },
    {
      id: "c1",
      kind: "tool",
      callId: "k1",
      toolName: "bash",
      argumentsText: '{"command":"curl http://127.0.0.1:9527/api/v1/accounts"}',
      outputText: "ok",
      isError: false,
      finished: true,
    },
    {
      id: "c2",
      kind: "tool",
      callId: "k2",
      toolName: "read_file",
      argumentsText: '{"path":"/tmp/a.csv"}',
      outputText: "err",
      isError: true,
      finished: true,
    },
    { id: "a1", kind: "assistant", text: "done", streaming: false },
    {
      id: "c3",
      kind: "tool",
      callId: "k3",
      toolName: "bash",
      argumentsText: '{"command":"echo ok"}',
      outputText: null,
      isError: false,
      finished: false,
    },
  ]);

  expect(blocks.length).toBe(4);
  expect(blocks[0].kind).toBe("user");
  expect(blocks[1].kind).toBe("activity_group");
  if (blocks[1].kind === "activity_group") {
    expect(blocks[1].singleTool).toBeNull();
    expect(blocks[1].counts.thoughtCount).toBe(1);
    expect(blocks[1].counts.commandCount).toBe(1);
    expect(blocks[1].counts.readCount).toBe(1);
    expect(blocks[1].counts.errorCount).toBe(1);
    const label = formatActivitySummary(blocks[1].counts, (key, params) => {
      if (key === "ai.workbench.groupThought") return "已思考";
      if (key === "ai.workbench.groupCommands") return `运行了 ${params?.count} 个命令`;
      if (key === "ai.workbench.groupReads") return `读取了 ${params?.count} 个文件`;
      if (key === "ai.workbench.groupErrors") return `${params?.count} 项失败`;
      return key;
    });
    expect(label).toBe("已思考 · 运行了 1 个命令 · 读取了 1 个文件 · 1 项失败");
  }
  expect(blocks[2].kind).toBe("assistant");
  expect(blocks[3].kind).toBe("activity_group");
  if (blocks[3].kind === "activity_group") {
    expect(blocks[3].singleTool?.callId).toBe("k3");
    expect(blocks[3].counts.runningCount).toBe(1);
  }

  expect(formatDurationMs(400)).toBe("<1s");
  expect(formatDurationMs(12500)).toBe("12s");
  expect(formatDurationMs(75000)).toBe("1m 15s");
  expect(isNearBottom(0, 400, 600, 80)).toBe(true);
  expect(isNearBottom(940, 1600, 600, 80)).toBe(true);
  expect(isNearBottom(200, 1600, 600, 80)).toBe(false);
  expect(fileUriToLocalPath("file:///tmp/my%20bill.csv")).toBe("/tmp/my bill.csv");

  const filtered = filterSessions(
    [
      {
        id: "1",
        book_fingerprint: "fp",
        provider: "codex",
        native_session_id: null,
        title: "十二月账单",
        model: null,
        approval_mode: "ask",
        created_at: "",
        updated_at: "",
      },
      {
        id: "2",
        book_fingerprint: "fp",
        provider: "claude",
        native_session_id: null,
        title: "预算分析",
        model: null,
        approval_mode: "ask",
        created_at: "",
        updated_at: "",
      },
    ],
    "账单",
  );
  expect(filtered.map((s) => s.id)).toEqual(["1"]);
});

test("ai workbench groups consecutive thinking and tools, renders markdown, and submits on enter", async () => {
  resetAllState();
  const existing: AgentSessionRecord = {
    id: "s-group",
    book_fingerprint: "fp-family-1234",
    provider: "codex",
    native_session_id: null,
    title: "分组测试会话",
    model: null,
    approval_mode: "ask",
    created_at: "2026-12-29T09:00:00Z",
    updated_at: "2026-12-29T09:30:00Z",
  };
  const mock = createWorkbenchMock({ initialSessions: [existing] });

  const app = await open("./AiWorkbenchTestApp.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    clock: {},
    modules: mock.modules,
  });

  await app.waitFor("id:ai-session-select-s-group");
  await app.press("id:ai-session-select-s-group");
  await app.waitUntil(() => mock.historyCalls.includes("s-group"));
  expect(mock.resumeCalls).toEqual([]);

  await app.type("id:ai-composer-input", "查一下最近消费");
  await app.submit("id:ai-composer-input");
  await app.waitUntil(() => mock.resumeCalls.includes("s-group"));
  await app.waitUntil(() => mock.sendCalls.length === 1);
  expect(mock.sendCalls[0].message).toBe("查一下最近消费");

  mock.bus.emit("ledger:agent-event", {
    type: "message_delta",
    session_id: "s-group",
    text: "先查交易接口",
    channel: "thinking",
  });
  mock.bus.emit("ledger:agent-event", {
    type: "tool_call",
    session_id: "s-group",
    call_id: "c-bash",
    tool_name: "bash",
    arguments: { command: "curl http://127.0.0.1:9527/api/v1/transactions" },
  });
  mock.bus.emit("ledger:agent-event", {
    type: "tool_result",
    session_id: "s-group",
    call_id: "c-bash",
    tool_name: "bash",
    output: "[]",
    is_error: false,
  });
  mock.bus.emit("ledger:agent-event", {
    type: "message_delta",
    session_id: "s-group",
    text: "## 汇总\n\n本月暂无消费记录。",
    channel: "assistant",
  });
  mock.bus.emit("ledger:agent-event", {
    type: "done",
    session_id: "s-group",
    reason: "completed",
  });

  await app.press("id:test-drain-events");
  await app.waitFor("text:已思考 · 运行了 1 个命令");
  expect(app.shows("id:ai-tool-card-c-bash")).toBe(false);
  await app.press("text:已思考 · 运行了 1 个命令");
  await app.waitFor("id:ai-tool-card-c-bash");
  await app.waitFor("text:GET /api/v1/transactions");
  await app.waitFor("text:汇总");
  await app.waitFor("text:本月暂无消费记录。");
  await app.waitFor("id:ai-turn-footer");
});

test("ai model dropdown and context usage meter helpers and UI flow", async () => {
  expect(formatCompactTokens(850)).toBe("850");
  expect(formatCompactTokens(12400)).toBe("12.4k");
  expect(formatCompactTokens(200000)).toBe("200k");
  expect(formatCompactTokens(1048576)).toBe("1.05M");
  expect(contextUsagePercent({ used_tokens: 45000, context_window: 200000 })).toBe(23);
  expect(contextUsagePercent({ used_tokens: 250000, context_window: 200000 })).toBe(100);
  expect(contextUsagePercent({ used_tokens: 1000, context_window: null })).toBeNull();
  expect(formatCostUsd(0.0042)).toBe("$0.0042");
  expect(formatCostUsd(1.234)).toBe("$1.23");

  const sampleModels = [
    { id: "anthropic/claude-sonnet-4", label: "Claude Sonnet 4", provider: "anthropic" },
    { id: "openai/gpt-5", label: "GPT-5", provider: "openai" },
    { id: "deepseek/deepseek-chat", label: "DeepSeek V4", provider: "deepseek" },
    { id: "google/gemini-2.5", label: "Gemini 2.5", provider: "google" },
    { id: "xai/grok-4", label: "Grok 4", provider: "xai" },
    { id: "meta/llama-4", label: "Llama 4", provider: "meta" },
  ];
  expect(filterModelOptions(sampleModels, "sonnet").map((m) => m.id)).toEqual([
    "anthropic/claude-sonnet-4",
  ]);
  expect(resolveModelDisplayLabel("openai/gpt-5", sampleModels)).toBe("GPT-5");
  expect(resolveModelDisplayLabel("custom-alias", sampleModels)).toBe("custom-alias");

  resetAllState();
  const existing: AgentSessionRecord = {
    id: "s-meta",
    book_fingerprint: "fp-family-1234",
    provider: "pi",
    native_session_id: "nat-pi-1",
    title: "模型与上下文测试",
    model: "openai/gpt-5",
    approval_mode: "ask",
    created_at: "2026-12-29T09:00:00Z",
    updated_at: "2026-12-29T09:30:00Z",
  };
  const mock = createWorkbenchMock({ initialSessions: [existing] });

  const app = await open("./AiWorkbenchTestApp.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    clock: {},
    modules: mock.modules,
  });

  await app.waitFor("id:ai-session-select-s-meta");
  await app.press("id:ai-session-select-s-meta");
  await app.waitUntil(() => mock.historyCalls.includes("s-meta"));

  expect(app.shows("id:ai-context-meter")).toBe(false);

  mock.bus.emit("ledger:agent-event", {
    type: "session_meta",
    session_id: "s-meta",
    meta: {
      native_session_id: "nat-pi-1",
      model: "openai/gpt-5",
      title: null,
      supports_model_switch: true,
      available_models: sampleModels,
      context_usage: {
        used_tokens: 48000,
        context_window: 200000,
        input_tokens: 42000,
        output_tokens: 6000,
        cost_usd: 0.0842,
      },
    },
  });
  await app.press("id:test-drain-events");

  await app.waitFor("text:GPT-5");
  await app.waitFor("id:ai-context-meter");
  await app.waitFor("text:24%");

  await app.press("id:ai-context-meter");
  await app.waitFor("id:ai-context-details");
  await app.waitFor("text:48k / 200k tokens");
  await app.waitFor("text:$0.08");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:ai-context-details"));

  await app.press("id:ai-model-popover-btn");
  await app.waitFor("id:ai-model-list");
  await app.waitFor("id:ai-model-search-input");
  await app.type("id:ai-model-search-input", "deepseek");
  await app.waitFor("id:ai-model-option-deepseek/deepseek-chat");
  expect(app.shows("id:ai-model-option-openai/gpt-5")).toBe(false);
  await app.press("id:ai-model-option-deepseek/deepseek-chat");
  await app.waitUntil(() => mock.setModelCalls.length === 1);
  expect(mock.setModelCalls[0]).toEqual({
    sessionId: "s-meta",
    model: "deepseek/deepseek-chat",
  });
  await app.waitFor("text:DeepSeek V4");
});

test("transcript helpers convert entries and bound carried-over context summaries", () => {
  const items = transcriptEntriesToTimeline([
    {
      kind: "user",
      id: "u1",
      text: "第一轮提问",
      attachments: [],
      timestamp_ms: 1700000000000,
    },
    { kind: "thinking", id: "t1", text: "内部思考不应进摘要" },
    { kind: "assistant", id: "a1", text: "第一轮回答" },
    {
      kind: "tool",
      id: "tc1",
      call_id: "c1",
      tool_name: "bash",
      arguments_text: "{}",
      output_text: "ok",
      is_error: false,
      finished: true,
    },
    { kind: "notice", id: "n1", reason: "interrupted" },
  ]);
  expect(items.length).toBe(5);
  expect(items[1].kind === "thinking" && items[1].streaming).toBe(false);
  expect(items[4].kind === "notice" && items[4].reason).toBe("interrupted");

  const summary = buildSessionContextSummary(items, { maxTurns: 8, maxBytes: 8 * 1024 });
  expect(summary).toContain("User: 第一轮提问");
  expect(summary).toContain("Assistant: 第一轮回答");
  expect(summary).not.toContain("内部思考不应进摘要");

  const manyItems = Array.from({ length: 24 }, (_, idx) => ({
    id: `m-${idx}`,
    kind: (idx % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
    text: `msg-${idx}-${"账".repeat(400)}`,
    attachments: [],
    streaming: false,
  }));
  const bounded = buildSessionContextSummary(manyItems, { maxTurns: 8, maxBytes: 8 * 1024 });
  expect(bounded).not.toContain("msg-0-");
  expect(bounded).toContain("msg-23-");
  expect(new TextEncoder().encode(bounded).byteLength).toBeLessThanOrEqual(8 * 1024);
});

test("clicking historical session loads stored transcript lazily and handles resume failure with summary fork", async () => {
  resetAllState();
  const storedSession: AgentSessionRecord = {
    id: "s-hist",
    book_fingerprint: "fp-family-1234",
    provider: "codex",
    native_session_id: "nat-old-1",
    title: "旧对账会话",
    model: null,
    approval_mode: "auto_allow_session",
    created_at: "2026-12-28T09:00:00Z",
    updated_at: "2026-12-28T09:30:00Z",
  };
  const legacySession: AgentSessionRecord = {
    id: "s-legacy",
    book_fingerprint: "fp-family-1234",
    provider: "claude",
    native_session_id: "nat-legacy-1",
    title: "上线前老会话",
    model: null,
    approval_mode: "auto_allow_session",
    created_at: "2026-12-20T09:00:00Z",
    updated_at: "2026-12-20T09:30:00Z",
  };
  const mock = createWorkbenchMock({
    initialSessions: [storedSession, legacySession],
    resumeError: "native session expired",
    sessionHistories: {
      "s-hist": [
        {
          kind: "user",
          id: "u-1",
          text: "帮我统计上月餐饮",
          attachments: [],
          timestamp_ms: 1700000000000,
        },
        { kind: "assistant", id: "a-1", text: "上月餐饮共支出 1,280.00 元。" },
        { kind: "notice", id: "n-1", reason: "interrupted" },
      ],
      "s-legacy": [],
    },
  });

  const app = await open("./AiWorkbenchTestApp.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    clock: {},
    modules: mock.modules,
  });

  await app.waitFor("id:ai-session-select-s-legacy");
  await app.press("id:ai-session-select-s-legacy");
  await app.waitFor("id:ai-legacy-history-empty");
  expect(mock.resumeCalls).toEqual([]);

  await app.press("id:ai-session-select-s-hist");
  await app.waitFor("id:ai-msg-user-u-1");
  await app.waitFor("id:ai-msg-assistant-a-1");
  await app.waitFor("text:会话已中断");
  expect(mock.resumeCalls).toEqual([]);

  await app.type("id:ai-composer-input", "继续按周拆解");
  await app.submit("id:ai-composer-input");
  await app.waitFor("id:ai-resume-failure-card");
  await app.waitFor("id:ai-resume-carry-summary-btn");
  await app.waitFor("id:ai-resume-start-fresh-btn");
  expect(mock.sendCalls.length).toBe(0);

  await app.press("id:ai-resume-carry-summary-btn");
  await app.waitFor("id:ai-context-summary-banner");
  expect(app.shows("id:ai-session-row-s-hist")).toBe(true);
});
