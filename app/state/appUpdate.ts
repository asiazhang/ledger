import { locale, openUrl, signal } from "nsh";
import { isAvailable as isDesktopAvailable } from "nsh/desktop";
import {
  checkForUpdate,
  downloadUpdate,
  installAndRestart,
  installOnQuit,
  shellInfo,
  type AppUpdate,
  type ShellInfo,
  type UpdateProgress,
} from "nsh/updater";
import { LedgerRuntime } from "../api";
import { errorMessage } from "../errors";
import { hasOpenOverlay } from "../overlayRegistry";
import {
  autoUpdateEnabled,
  markUpdateReminded,
  markUpdateSeen,
  saveUpdatePostInstall,
  updatePostInstall,
  updateRemindedVersion,
  updateSeenVersion,
  type UpdatePostInstallInfo,
} from "./appStore";
import { requestWindowCloseConfirmation } from "./desktop";

export const RELEASE_PAGE_URL = "https://github.com/asiazhang/ledger/releases/latest";
export const STARTUP_UPDATE_CHECK_DELAY_MS = 15_000;
export const PERIODIC_UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1_000;

export type UpdateSurface = "updater" | "release-page";
export type UpdateStage = "idle" | "remind" | "downloading" | "downloaded";

export type ManualCheckState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest" }
  | {
      kind: "available";
      version: string;
      notes: string | null;
      url: string;
      canInstall: boolean;
    }
  | { kind: "error"; message: string };

interface NativeUpdateSurfaceInfo {
  platform?: unknown;
  arch?: unknown;
  appimage?: unknown;
  managedBy?: unknown;
  apkSelfUpdate?: unknown;
}

export const updateSurface = signal<UpdateSurface | null>(null);
export const updateManagedBy = signal<string | null>(null);
export const updateShellInfo = signal<ShellInfo | null>(null);
export const updateStage = signal<UpdateStage>("idle");
export const updateVersion = signal<string | null>(null);
export const updateNotes = signal<string | null>(null);
export const updateUrl = signal<string>(RELEASE_PAGE_URL);
export const updateCanInstall = signal(true);
export const updateReceived = signal(0);
export const updateTotal = signal<number | null>(null);
export const updateDismissed = signal(false);
export const updateDeferred = signal(false);
export const updateSilentMode = signal(false);
export const updateFlowError = signal<string | null>(null);
export const updateInstalling = signal(false);
export const updateInstallOnQuitPending = signal(false);
export const updateManualCheck = signal<ManualCheckState>({ kind: "idle" });
export const updatedInfo = signal<UpdatePostInstallInfo | null>(null);

let postInstallChecked = false;
let startupCheckScheduled = false;

export function isDesktopSilentUpdateSupported(): boolean {
  return updateSurface() === "updater" && updateManagedBy() === "nsh/desktop";
}

export function updateModalOpen(): boolean {
  return !updateSilentMode() && updateStage() !== "idle" && !updateDismissed() && !updateDeferred();
}

export function updateReadyCardOpen(): boolean {
  return (
    isDesktopSilentUpdateSupported() &&
    updateSilentMode() &&
    updateStage() === "downloaded" &&
    updateInstallOnQuitPending() &&
    !updateDismissed()
  );
}

export function updateSidebarBadgeVisible(): boolean {
  return (
    isDesktopSilentUpdateSupported() &&
    updateStage() === "downloaded" &&
    !updateReadyCardOpen() &&
    !updateModalOpen()
  );
}

export function updatedModalOpen(): boolean {
  return updatedInfo() !== null;
}

export function updateDownloadPercent(): number | null {
  const total = updateTotal();
  if (updateStage() !== "downloading" || total === null || total <= 0) return null;
  return Math.min(100, Math.floor((updateReceived() / total) * 100));
}

export function compareAppVersions(a: string, b: string): number {
  const parse = (value: string) => {
    const normalized = value.trim().replace(/^v/i, "");
    const [corePart = "", ...preParts] = normalized.split("-");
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

export function currentAppVersion(): string {
  const fromShell = updateShellInfo()?.version;
  if (typeof fromShell === "string" && fromShell.trim()) return fromShell.trim();
  try {
    const build = LedgerRuntime.appBuildInfo() as { version?: unknown } | null;
    if (build && typeof build.version === "string" && build.version.trim()) {
      return build.version.trim();
    }
  } catch {}
  return "0.12.0";
}

function resolveUpdateSurface(nativeInfo: NativeUpdateSurfaceInfo | null): UpdateSurface {
  const platform = typeof nativeInfo?.platform === "string" ? nativeInfo.platform : "";
  const isAppImage = nativeInfo?.appimage === true;
  const apkSelfUpdate = nativeInfo?.apkSelfUpdate === true;
  if (
    platform === "macos" ||
    platform === "windows" ||
    (platform === "linux" && isAppImage) ||
    (platform === "android" && apkSelfUpdate)
  ) {
    return "updater";
  }
  return "release-page";
}

function logUpdateError(context: string, err: unknown): void {
  try {
    LedgerRuntime.logFrontendError(`${context}: ${errorMessage(err)}`);
  } catch {}
}

function evaluatePostInstall(): void {
  if (postInstallChecked) return;
  postInstallChecked = true;
  const pending = updatePostInstall();
  if (!pending || !pending.version) return;
  const seen = updateSeenVersion();
  if (seen && compareAppVersions(seen, pending.version) >= 0) {
    saveUpdatePostInstall(null);
    return;
  }
  const current = currentAppVersion();
  if (!current || compareAppVersions(pending.version, current) > 0) return;
  updatedInfo.set({ version: pending.version, notes: pending.notes ?? null });
}

export function dismissUpdatedModal(): void {
  const info = updatedInfo();
  if (!info) return;
  updatedInfo.set(null);
  markUpdateSeen(info.version);
}

export function syncAutoUpdateToRuntime(): void {
  try {
    LedgerRuntime.setAutoUpdateEnabled(autoUpdateEnabled());
  } catch {}
}

export async function initAppUpdate(): Promise<UpdateSurface> {
  let info: ShellInfo | null = null;
  try {
    info = await Promise.resolve(shellInfo());
  } catch {
    info = null;
  }
  updateShellInfo.set(info);
  syncAutoUpdateToRuntime();
  if (updateSurface() === null) {
    try {
      const nativeInfo = (await Promise.resolve(
        LedgerRuntime.getUpdateSurface(),
      )) as NativeUpdateSurfaceInfo | null;
      updateManagedBy.set(typeof nativeInfo?.managedBy === "string" ? nativeInfo.managedBy : null);
      updateSurface.set(resolveUpdateSurface(nativeInfo));
    } catch (err) {
      logUpdateError("getUpdateSurface", err);
      updateManagedBy.set(null);
      updateSurface.set("release-page");
    }
  }
  evaluatePostInstall();
  return updateSurface() ?? "release-page";
}

export function syncDeferredOverlayState(): void {
  if (!hasOpenOverlay() && updateDeferred()) {
    updateDeferred.set(false);
  }
}

export function offerUpdate(update: AppUpdate): boolean {
  if (updateSurface() !== "updater") return false;
  if (!update.version) return false;
  if (updateRemindedVersion() === update.version) return false;
  if (updateStage() === "downloading" || updateStage() === "downloaded") return false;
  const current = updateShellInfo()?.version;
  if (current && compareAppVersions(update.version, current) <= 0) return false;
  updateVersion.set(update.version);
  updateNotes.set(typeof update.notes === "string" ? update.notes : null);
  updateUrl.set(update.url || RELEASE_PAGE_URL);
  updateCanInstall.set(update.canInstall !== false);
  updateStage.set("remind");
  updateSilentMode.set(false);
  updateDismissed.set(false);
  updateFlowError.set(null);
  updateInstallOnQuitPending.set(false);
  updateDeferred.set(hasOpenOverlay());
  return true;
}

async function isRuntimeAutoUpdateEnabled(): Promise<boolean> {
  try {
    return Boolean(await Promise.resolve(LedgerRuntime.isAutoUpdateEnabled()));
  } catch {
    return autoUpdateEnabled();
  }
}

async function startSilentUpdateDownload(update: AppUpdate): Promise<boolean> {
  if (!update.version || update.canInstall === false) return false;
  if (updateStage() === "downloading" || updateStage() === "downloaded") return false;
  const current = updateShellInfo()?.version;
  if (current && compareAppVersions(update.version, current) <= 0) return false;

  const targetVersion = update.version;
  const notes = typeof update.notes === "string" ? update.notes : null;
  updateVersion.set(targetVersion);
  updateNotes.set(notes);
  updateUrl.set(update.url || RELEASE_PAGE_URL);
  updateCanInstall.set(true);
  updateStage.set("downloading");
  updateSilentMode.set(true);
  updateReceived.set(0);
  updateTotal.set(null);
  updateFlowError.set(null);
  updateDeferred.set(false);
  updateInstallOnQuitPending.set(false);
  updateDismissed.set(updateRemindedVersion() === targetVersion);

  try {
    await downloadUpdate((progress: UpdateProgress) => {
      updateReceived.set(progress.received);
      updateTotal.set(typeof progress.total === "number" ? progress.total : null);
    });
  } catch (err) {
    logUpdateError("silentDownloadUpdate", err);
    updateStage.set("idle");
    updateVersion.set(null);
    updateNotes.set(null);
    updateUrl.set(RELEASE_PAGE_URL);
    updateSilentMode.set(false);
    updateDismissed.set(false);
    updateFlowError.set(null);
    return false;
  }

  updateStage.set("downloaded");
  if (!autoUpdateEnabled() || !(await isRuntimeAutoUpdateEnabled())) {
    return true;
  }
  const backedUp = await runPreUpdateBackup();
  if (!backedUp) {
    updateInstallOnQuitPending.set(false);
    return false;
  }

  if (!autoUpdateEnabled() || !(await isRuntimeAutoUpdateEnabled())) {
    return true;
  }

  const prevPostInstall = updatePostInstall();
  try {
    await installOnQuit();
    saveUpdatePostInstall({ version: targetVersion, notes });
    updateInstallOnQuitPending.set(true);
    updateDismissed.set(updateRemindedVersion() === targetVersion);
    return true;
  } catch (err) {
    saveUpdatePostInstall(prevPostInstall);
    logUpdateError("silentInstallOnQuit", err);
    updateFlowError.set(errorMessage(err));
    updateInstallOnQuitPending.set(false);
    return false;
  }
}

export async function runSilentUpdateCheck(): Promise<AppUpdate | null> {
  if (updateSurface() === null) {
    await initAppUpdate();
  }
  if (updateSurface() !== "updater") return null;
  if (updateStage() === "downloading" || updateStage() === "downloaded") return null;
  if (!autoUpdateEnabled() || !(await isRuntimeAutoUpdateEnabled())) return null;
  try {
    const update = await checkForUpdate({ locale: locale() });
    if (update && update.version) {
      if (isDesktopSilentUpdateSupported() && update.canInstall !== false) {
        await startSilentUpdateDownload(update);
      } else {
        offerUpdate(update);
      }
    }
    return update;
  } catch (err) {
    logUpdateError("silentCheckForUpdate", err);
    return null;
  }
}

export function scheduleStartupUpdateCheck(
  delayMs = STARTUP_UPDATE_CHECK_DELAY_MS,
  intervalMs = PERIODIC_UPDATE_CHECK_INTERVAL_MS,
): () => void {
  if (startupCheckScheduled) return () => {};
  startupCheckScheduled = true;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const scheduleNext = (waitMs: number) => {
    if (stopped) return;
    timer = setTimeout(() => {
      timer = null;
      void runSilentUpdateCheck().finally(() => {
        if (!stopped) scheduleNext(intervalMs);
      });
    }, waitMs);
  };
  scheduleNext(delayMs);
  return () => {
    stopped = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    startupCheckScheduled = false;
  };
}

export async function checkUpdatesManually(): Promise<void> {
  if (updateSurface() === null) {
    await initAppUpdate();
  }
  if (updateSurface() !== "updater" || updateManualCheck().kind === "checking") return;
  updateManualCheck.set({ kind: "checking" });
  try {
    const update = await checkForUpdate({ locale: locale() });
    if (update && update.version) {
      updateManualCheck.set({
        kind: "available",
        version: update.version,
        notes: typeof update.notes === "string" ? update.notes : null,
        url: update.url || RELEASE_PAGE_URL,
        canInstall: update.canInstall !== false,
      });
    } else {
      updateManualCheck.set({ kind: "latest" });
    }
  } catch (err) {
    updateManualCheck.set({ kind: "error", message: errorMessage(err) });
  }
}

export async function openUpdateReleasePage(targetUrl?: string): Promise<void> {
  const url = targetUrl && targetUrl.trim() ? targetUrl.trim() : RELEASE_PAGE_URL;
  try {
    await openUrl(url);
  } catch (err) {
    logUpdateError("openReleasePage", err);
  }
}

export async function startUpdateDownload(): Promise<void> {
  if (updateStage() === "idle") {
    const manual = updateManualCheck();
    if (manual.kind !== "available") return;
    updateVersion.set(manual.version);
    updateNotes.set(manual.notes);
    updateUrl.set(manual.url || RELEASE_PAGE_URL);
    updateCanInstall.set(manual.canInstall);
    updateStage.set("remind");
  }
  const targetVersion = updateVersion();
  if (updateStage() !== "remind" || !targetVersion) return;
  if (!updateCanInstall()) {
    await openUpdateReleasePage(updateUrl());
    return;
  }
  updateDeferred.set(false);
  updateDismissed.set(false);
  updateSilentMode.set(false);
  updateStage.set("downloading");
  updateReceived.set(0);
  updateTotal.set(null);
  updateFlowError.set(null);
  updateInstallOnQuitPending.set(false);
  try {
    await downloadUpdate((progress: UpdateProgress) => {
      updateReceived.set(progress.received);
      updateTotal.set(typeof progress.total === "number" ? progress.total : null);
    });
    updateStage.set("downloaded");
  } catch (err) {
    updateStage.set("remind");
    updateFlowError.set(errorMessage(err));
  }
}

export function dismissUpdateFlow(): void {
  if (updateStage() === "remind") {
    const targetVersion = updateVersion();
    if (targetVersion) {
      markUpdateReminded(targetVersion);
    }
    updateStage.set("idle");
    updateVersion.set(null);
    updateNotes.set(null);
    updateUrl.set(RELEASE_PAGE_URL);
    updateCanInstall.set(true);
    updateFlowError.set(null);
    updateDeferred.set(false);
    updateSilentMode.set(false);
    updateInstallOnQuitPending.set(false);
    return;
  }
  if (updateSilentMode() && updateStage() === "downloaded") {
    const targetVersion = updateVersion();
    if (targetVersion) {
      markUpdateReminded(targetVersion);
    }
  }
  updateDismissed.set(true);
}

export function reopenUpdateFlow(): void {
  updateSilentMode.set(false);
  updateDismissed.set(false);
}

export async function refreshPreUpdateBackupOnExit(): Promise<void> {
  if (!updateInstallOnQuitPending()) return;
  try {
    await LedgerRuntime.createPreUpdateBackup(currentAppVersion());
  } catch (err) {
    logUpdateError("refreshPreUpdateBackupOnExit", err);
  }
}

async function runPreUpdateBackup(): Promise<boolean> {
  try {
    await LedgerRuntime.createPreUpdateBackup(currentAppVersion());
    return true;
  } catch (err) {
    updateFlowError.set(errorMessage(err));
    logUpdateError("createPreUpdateBackup", err);
    return false;
  }
}

export async function confirmInstallAndRestart(): Promise<void> {
  if (updateStage() !== "downloaded" || updateInstalling()) return;
  updateFlowError.set(null);
  updateInstalling.set(true);
  const prevPostInstall = updatePostInstall();
  try {
    if (isDesktopAvailable) {
      const accepted = await requestWindowCloseConfirmation();
      if (!accepted) return;
    }
    const backedUp = await runPreUpdateBackup();
    if (!backedUp) return;
    const targetVersion = updateVersion();
    if (targetVersion) {
      saveUpdatePostInstall({ version: targetVersion, notes: updateNotes() });
    }
    await installAndRestart();
  } catch (err) {
    saveUpdatePostInstall(prevPostInstall);
    updateFlowError.set(errorMessage(err));
  } finally {
    updateInstalling.set(false);
  }
}

export async function confirmInstallOnQuit(): Promise<void> {
  if (updateStage() !== "downloaded" || updateInstalling()) return;
  updateFlowError.set(null);
  updateInstalling.set(true);
  const prevPostInstall = updatePostInstall();
  try {
    const backedUp = await runPreUpdateBackup();
    if (!backedUp) return;
    await installOnQuit();
    const targetVersion = updateVersion();
    if (targetVersion) {
      saveUpdatePostInstall({ version: targetVersion, notes: updateNotes() });
    }
    updateInstallOnQuitPending.set(true);
  } catch (err) {
    saveUpdatePostInstall(prevPostInstall);
    updateFlowError.set(errorMessage(err));
  } finally {
    updateInstalling.set(false);
  }
}

export function resetAppUpdateState(): void {
  updateSurface.set(null);
  updateManagedBy.set(null);
  updateShellInfo.set(null);
  updateStage.set("idle");
  updateVersion.set(null);
  updateNotes.set(null);
  updateUrl.set(RELEASE_PAGE_URL);
  updateCanInstall.set(true);
  updateReceived.set(0);
  updateTotal.set(null);
  updateDismissed.set(false);
  updateDeferred.set(false);
  updateSilentMode.set(false);
  updateFlowError.set(null);
  updateInstalling.set(false);
  updateInstallOnQuitPending.set(false);
  updateManualCheck.set({ kind: "idle" });
  updatedInfo.set(null);
  postInstallChecked = false;
  startupCheckScheduled = false;
}
