import { signal } from "nsh";
import { Application, FileDialog, Window, isAvailable } from "nsh/desktop";
import { LedgerRuntime } from "../api";
import { errorMessage } from "../errors";
import { t } from "nsh/i18n";
import type { ActiveAgentWork } from "../types";
import { EMPTY_AGENT_WORK, checkActiveAgentWorkRaw } from "./activeAgentGuard";
import { toastError } from "./toast";

export type WindowCloseConfirmReason = "unsaved" | "agent" | "both";

export const windowCloseConfirmOpen = signal(false);
export const windowCloseConfirmReason = signal<WindowCloseConfirmReason>("unsaved");
export const windowCloseAgentWork = signal<ActiveAgentWork>(EMPTY_AGENT_WORK);

let closeConfirmResolver: ((accepted: boolean) => void) | null = null;
const dirtyCheckers = new Set<() => boolean>();

export function registerDirtyChecker(check: () => boolean): () => void {
  dirtyCheckers.add(check);
  return () => {
    dirtyCheckers.delete(check);
  };
}

export function hasUnsavedChanges(): boolean {
  for (const check of dirtyCheckers) {
    if (check()) return true;
  }
  return false;
}

export function settleWindowCloseConfirm(accepted: boolean): void {
  windowCloseConfirmOpen.set(false);
  const resolver = closeConfirmResolver;
  closeConfirmResolver = null;
  resolver?.(accepted);
}

export function requestWindowCloseConfirmation(): Promise<boolean> {
  const unsaved = hasUnsavedChanges();
  const workRaw = checkActiveAgentWorkRaw();

  const openWith = (work: ActiveAgentWork): Promise<boolean> => {
    const hasAgent = work.has_work;
    if (!unsaved && !hasAgent) return Promise.resolve(true);
    if (closeConfirmResolver) return Promise.resolve(false);
    windowCloseAgentWork.set(work);
    windowCloseConfirmReason.set(unsaved && hasAgent ? "both" : hasAgent ? "agent" : "unsaved");
    windowCloseConfirmOpen.set(true);
    return new Promise<boolean>((resolve) => {
      closeConfirmResolver = resolve;
    });
  };

  if (workRaw instanceof Promise) {
    if (unsaved) {
      if (closeConfirmResolver) return Promise.resolve(false);
      windowCloseAgentWork.set(EMPTY_AGENT_WORK);
      windowCloseConfirmReason.set("unsaved");
      windowCloseConfirmOpen.set(true);
      void workRaw.then((work) => {
        if (work.has_work && windowCloseConfirmOpen()) {
          windowCloseAgentWork.set(work);
          windowCloseConfirmReason.set("both");
        }
      });
      return new Promise<boolean>((resolve) => {
        closeConfirmResolver = resolve;
      });
    }
    return workRaw.then(openWith);
  }

  return openWith(workRaw);
}

export async function handleMainWindowClose(): Promise<void> {
  const accepted = await requestWindowCloseConfirmation();
  if (!accepted) return;
  await prepareExitSafe();
  Application.quit();
}

export async function prepareExitSafe(): Promise<void> {
  try {
    await LedgerRuntime.prepareExit();
  } catch {}
}

export function reportAppError(err: unknown, context?: string): string {
  const message = errorMessage(err);
  const detail = context ? `${context}: ${message}` : message;
  try {
    LedgerRuntime.logFrontendError(detail);
  } catch {}
  toastError(detail);
  return detail;
}

export function showMainWindow(): void {
  const win = Window.get("main");
  if (!win) return;
  win.show();
  win.focus();
}

export function setupDesktopLifecycle(): () => void {
  if (!isAvailable) return () => {};
  try {
    Application.setQuitMode("lastWindowClosed");
  } catch {}

  const offQuitRequest = Application.on("quitRequest", () => {
    void (async () => {
      const ok = await requestWindowCloseConfirmation();
      if (!ok) {
        Application.cancelQuitRequest();
        return;
      }
      await prepareExitSafe();
      Application.quit();
    })();
  });

  const offQuit = Application.on("quit", () => {
    return prepareExitSafe();
  });

  const offReopen = Application.on("reopen", () => {
    showMainWindow();
  });

  return () => {
    offQuitRequest();
    offQuit();
    offReopen();
  };
}

export async function pickBackupFile(title?: string, directory?: string): Promise<string | null> {
  return FileDialog.openFile({
    title: title ?? t("unlock.restorePickTitle"),
    directory: directory || null,
    filters: [{ name: "Ledger Backup", extensions: ["db", "bak", "ledger", "zip"] }],
  });
}

export async function pickFolder(title?: string, directory?: string): Promise<string | null> {
  return FileDialog.openFolder({
    title: title ?? t("books.register.pickTitle"),
    directory: directory || null,
  });
}

export async function pickSaveBackupFile(
  fileName: string,
  title?: string,
  directory?: string,
): Promise<string | null> {
  return FileDialog.saveFile({
    fileName,
    title: title ?? null,
    directory: directory || null,
  });
}

export function resetDesktopState(): void {
  windowCloseConfirmOpen.set(false);
  windowCloseConfirmReason.set("unsaved");
  windowCloseAgentWork.set(EMPTY_AGENT_WORK);
  closeConfirmResolver = null;
  dirtyCheckers.clear();
}
