import { computed, ref, watch } from "vue";
import { hasOpenOverlay } from "@ledger/ui-kit/overlayRegistry";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api } from "@ledger/api";
import { errorMessage } from "@ledger/utils/errors";
import type { UpdatePostInstallInfo, UpdateSurface } from "@ledger/types";
import { useAppStore } from "@/stores/app";

export const UPDATE_AVAILABLE_EVENT = "ledger:update-available";

export const UPDATE_DOWNLOAD_PROGRESS_EVENT = "ledger:update-download-progress";

export const RELEASE_PAGE_URL = "https://github.com/asiazhang/ledger/releases/latest";

type UpdateStage = "idle" | "remind" | "downloading" | "downloaded";

type ManualCheckState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest" }
  | { kind: "available"; version: string; notes: string | null }
  | { kind: "error"; message: string };

const surface = ref<UpdateSurface | null>(null);

const stage = ref<UpdateStage>("idle");
const version = ref<string | null>(null);
const notes = ref<string | null>(null);
const received = ref(0);
const total = ref<number | null>(null);

const dismissed = ref(false);
const deferred = ref(false);

watch(
  () => hasOpenOverlay(),
  (open) => {
    if (!open && deferred.value) deferred.value = false;
  },
);

const flowError = ref<string | null>(null);
const installing = ref(false);

const manualCheck = ref<ManualCheckState>({ kind: "idle" });

const updatedInfo = ref<UpdatePostInstallInfo | null>(null);

const updatedOpen = computed(() => updatedInfo.value !== null);

const modalOpen = computed(() => stage.value !== "idle" && !dismissed.value && !deferred.value);

const downloadPercent = computed<number | null>(() => {
  if (stage.value !== "downloading" || total.value === null || total.value <= 0) return null;
  return Math.min(100, Math.floor((received.value / total.value) * 100));
});

let subscribed = false;
let postInstallChecked = false;

export function compareAppVersions(a: string, b: string): number {
  const parse = (value: string) => {
    const normalized = value.trim().replace(/^v/i, "");
    const [corePart, ...preParts] = normalized.split("-");
    const core = corePart.split(".").map((segment) => {
      const parsed = Number.parseInt(segment, 10);
      return Number.isFinite(parsed) ? parsed : 0;
    });
    const pre = preParts.length === 0 ? [] : preParts.join("-").split(".");
    return { core, pre };
  };
  const left = parse(a);
  const right = parse(b);
  const coreLength = Math.max(left.core.length, right.core.length);
  for (let index = 0; index < coreLength; index += 1) {
    const diff = (left.core[index] ?? 0) - (right.core[index] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  if (left.pre.length === 0 && right.pre.length === 0) return 0;
  if (left.pre.length === 0) return 1;
  if (right.pre.length === 0) return -1;
  const preLength = Math.max(left.pre.length, right.pre.length);
  for (let index = 0; index < preLength; index += 1) {
    const leftSegment = left.pre[index];
    const rightSegment = right.pre[index];
    if (leftSegment === undefined) return -1;
    if (rightSegment === undefined) return 1;
    if (leftSegment === rightSegment) continue;
    const leftNumber = Number.parseInt(leftSegment, 10);
    const rightNumber = Number.parseInt(rightSegment, 10);
    const leftNumeric = /^\d+$/.test(leftSegment);
    const rightNumeric = /^\d+$/.test(rightSegment);
    if (leftNumeric && rightNumeric) return leftNumber > rightNumber ? 1 : -1;
    if (leftNumeric) return -1;
    if (rightNumeric) return 1;
    return leftSegment > rightSegment ? 1 : -1;
  }
  return 0;
}

function persistPostInstall(targetVersion: string | null, targetNotes: string | null): void {
  if (targetVersion === null || targetVersion === "") return;
  try {
    useAppStore().saveUpdatePostInstall({ version: targetVersion, notes: targetNotes });
  } catch (e) {
    console.warn("持久化装后版本说明失败", e);
  }
}

async function evaluatePostInstall(): Promise<void> {
  if (postInstallChecked) return;
  postInstallChecked = true;
  let store: ReturnType<typeof useAppStore>;
  try {
    store = useAppStore();
  } catch {
    return;
  }
  const pending = store.updatePostInstall;
  if (pending === null || typeof pending.version !== "string" || pending.version === "") return;
  const pendingNotes = typeof pending.notes === "string" ? pending.notes : null;
  if (
    store.updateSeenVersion !== null &&
    compareAppVersions(store.updateSeenVersion, pending.version) >= 0
  ) {
    store.saveUpdatePostInstall(null);
    return;
  }
  let currentVersion = "";
  try {
    currentVersion = (await api.getAppBuildInfo()).version;
  } catch (e) {
    console.warn("读取当前构建版本失败", e);
    return;
  }
  if (currentVersion === "" || compareAppVersions(pending.version, currentVersion) > 0) return;
  updatedInfo.value = { version: pending.version, notes: pendingNotes };
}

function dismissUpdated(): void {
  if (updatedInfo.value === null) return;
  const seenVersion = updatedInfo.value.version;
  updatedInfo.value = null;
  try {
    useAppStore().markUpdateSeen(seenVersion);
  } catch (e) {
    console.warn("标记已更新版本已见失败", e);
  }
}

function ensureEventSubscription(): void {
  if (subscribed) return;
  subscribed = true;
  void listen<{ version?: unknown; notes?: unknown }>(UPDATE_AVAILABLE_EVENT, (event) => {
    const payload = event.payload;
    if (typeof payload?.version !== "string" || payload.version === "") return;
    offerUpdate(payload.version, typeof payload.notes === "string" ? payload.notes : null);
  }).catch((e) => {
    console.warn(`订阅 ${UPDATE_AVAILABLE_EVENT} 失败`, e);
    subscribed = false;
  });
  void listen<{ received?: unknown; total?: unknown }>(UPDATE_DOWNLOAD_PROGRESS_EVENT, (event) => {
    const payload = event.payload;
    if (stage.value !== "downloading") return;
    if (typeof payload?.received !== "number" || !Number.isFinite(payload.received)) return;
    received.value = payload.received;
    total.value =
      typeof payload.total === "number" && Number.isFinite(payload.total) ? payload.total : null;
  }).catch((e) => {
    console.warn(`订阅 ${UPDATE_DOWNLOAD_PROGRESS_EVENT} 失败`, e);
  });
}

function offerUpdate(newVersion: string, newNotes: string | null): void {
  if (surface.value !== "updater") return;
  const store = useAppStore();
  if (store.updateRemindedVersion === newVersion) return;
  if (stage.value === "downloading" || stage.value === "downloaded") return;
  version.value = newVersion;
  notes.value = newNotes;
  stage.value = "remind";
  dismissed.value = false;
  flowError.value = null;
  deferred.value = hasOpenOverlay();
}

async function init(): Promise<void> {
  if (surface.value === null) {
    try {
      surface.value = await api.getUpdateSurface();
    } catch (e) {
      console.warn("查询更新入口形态失败", e);
      surface.value = "release-page";
    }
  }
  ensureEventSubscription();
  await evaluatePostInstall();
}

async function checkManually(): Promise<void> {
  if (surface.value !== "updater" || manualCheck.value.kind === "checking") return;
  manualCheck.value = { kind: "checking" };
  try {
    const outcome = await api.checkForUpdates();
    if (outcome.status === "update" && outcome.version !== null) {
      manualCheck.value = {
        kind: "available",
        version: outcome.version,
        notes: outcome.notes,
      };
    } else {
      manualCheck.value = { kind: "latest" };
    }
  } catch (e) {
    manualCheck.value = { kind: "error", message: errorMessage(e) };
  }
}

async function startDownload(): Promise<void> {
  if (stage.value === "idle") {
    if (manualCheck.value.kind !== "available") return;
    version.value = manualCheck.value.version;
    notes.value = manualCheck.value.notes;
    stage.value = "remind";
  }
  if (stage.value !== "remind" || version.value === null) return;
  deferred.value = false;
  stage.value = "downloading";
  persistPostInstall(version.value, notes.value);
  received.value = 0;
  total.value = null;
  flowError.value = null;
  try {
    const outcome = await api.downloadUpdate();
    stage.value = "downloaded";
    version.value = outcome.version;
    persistPostInstall(outcome.version, notes.value);
  } catch (e) {
    stage.value = "remind";
    flowError.value = errorMessage(e);
  }
}

function dismissFlow(): void {
  if (stage.value === "remind") {
    if (version.value !== null) {
      try {
        useAppStore().markUpdateReminded(version.value);
      } catch (e) {
        console.warn("标记已提醒版本失败", e);
      }
    }
    stage.value = "idle";
    version.value = null;
    notes.value = null;
    flowError.value = null;
    deferred.value = false;
    return;
  }
  dismissed.value = true;
}

function reopenFlow(): void {
  dismissed.value = false;
}

async function confirmInstall(): Promise<void> {
  if (stage.value !== "downloaded" || installing.value) return;
  flowError.value = null;
  installing.value = true;
  persistPostInstall(version.value, notes.value);
  try {
    await api.installUpdate();
  } catch (e) {
    flowError.value = errorMessage(e);
  } finally {
    installing.value = false;
  }
}

async function openReleasePage(): Promise<void> {
  try {
    await openUrl(RELEASE_PAGE_URL);
  } catch (e) {
    console.warn("打开发布页失败", e);
  }
}

export function resetAppUpdateForTest(): void {
  surface.value = null;
  stage.value = "idle";
  version.value = null;
  notes.value = null;
  received.value = 0;
  total.value = null;
  dismissed.value = false;
  deferred.value = false;
  flowError.value = null;
  installing.value = false;
  manualCheck.value = { kind: "idle" };
  updatedInfo.value = null;
  subscribed = false;
  postInstallChecked = false;
}

export function useAppUpdate() {
  return {
    surface,
    stage,
    version,
    notes,
    downloadPercent,
    modalOpen,
    flowError,
    installing,
    manualCheck,
    updatedInfo,
    updatedOpen,
    dismissUpdated,
    init,
    checkManually,
    startDownload,
    dismissFlow,
    reopenFlow,
    confirmInstall,
    openReleasePage,
  };
}
