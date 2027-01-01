import { signal } from "nsh";
import { LedgerBackup, LedgerEncryption, LedgerRuntime } from "../api";
import type { BootStatus, RememberPassphraseSupport, UnlockOutcome } from "../types";
import { setRememberPassphrase } from "./appStore";
import { reportAppError } from "./desktop";

export const AUTO_UNLOCK_TIMEOUT_MS = 30_000;
export const STARTUP_TIMEOUT_MS = 30_000;

export type GatePhase = "loading" | "locked" | "failed" | "ready";

export type AutoUnlockWait =
  | { status: "unlocked"; relocated: boolean }
  | { status: "timeout" }
  | { status: "escaped" };

export const gatePhase = signal<GatePhase>("loading");
export const bootErrorCode = signal<string | null>(null);
export const bootErrorDetail = signal<string | null>(null);
export const rememberSupport = signal<RememberPassphraseSupport | null>(null);

const autoUnlockEscapeWaiters = new Set<() => void>();
const gateLeaveReadyListeners = new Set<() => void>();

export function onGateLeaveReady(listener: () => void): () => void {
  gateLeaveReadyListeners.add(listener);
  return () => {
    gateLeaveReadyListeners.delete(listener);
  };
}

export function notifyGateLeaveReady(): void {
  for (const listener of gateLeaveReadyListeners) listener();
}

export function escapeAutoUnlockWait(): void {
  for (const waiter of autoUnlockEscapeWaiters) waiter();
}

function applyBootStatus(status: BootStatus): void {
  if (status.phase === "failed") {
    bootErrorCode.set(status.error_code ?? null);
    bootErrorDetail.set(status.error_detail ?? null);
    gatePhase.set("failed");
    return;
  }
  bootErrorCode.set(null);
  bootErrorDetail.set(null);
  gatePhase.set(status.phase === "locked" ? "locked" : "ready");
}

export async function bootstrapAndProbe(options?: {
  overrideDataDir?: string | null;
  startApiServer?: boolean;
}): Promise<void> {
  let timer: number | undefined;
  let timedOut = false;
  gatePhase.set("loading");
  try {
    try {
      const existing = LedgerRuntime.getBootStatus() as Partial<BootStatus> | null;
      if (
        existing &&
        (existing.phase === "ready" || existing.phase === "locked" || existing.phase === "failed")
      ) {
        applyBootStatus(existing as BootStatus);
        return;
      }
    } catch {}
    const status = await Promise.race([
      LedgerRuntime.bootstrap(
        options?.overrideDataDir ?? null,
        options?.startApiServer ?? true,
      ) as Promise<BootStatus>,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new Error("startup-timeout"));
        }, STARTUP_TIMEOUT_MS);
      }),
    ]);
    applyBootStatus(status);
  } catch (err) {
    if (timedOut) {
      bootErrorCode.set(null);
      bootErrorDetail.set(null);
      gatePhase.set("failed");
    } else {
      reportAppError(err, "bootstrap");
      gatePhase.set("locked");
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function probeBootStatus(): Promise<void> {
  try {
    const status = (await Promise.resolve(LedgerRuntime.getBootStatus())) as BootStatus;
    applyBootStatus(status);
  } catch {
    gatePhase.set("locked");
  }
}

export async function unlockLedger(passphrase: string): Promise<boolean> {
  const outcome = (await LedgerEncryption.unlockEncryption(passphrase)) as UnlockOutcome;
  bootErrorCode.set(null);
  bootErrorDetail.set(null);
  gatePhase.set("ready");
  return Boolean(outcome?.relocated);
}

export async function loadRememberSupport(): Promise<void> {
  if (rememberSupport() !== null) return;
  try {
    const support =
      (await LedgerEncryption.getRememberPassphraseSupport()) as RememberPassphraseSupport;
    rememberSupport.set(support);
  } catch {
    rememberSupport.set({ supported: false, mode: "biometry" });
  }
}

export async function unlockWithRemembered(): Promise<AutoUnlockWait> {
  let timer: number | undefined;
  let expired = false;
  const core = (LedgerEncryption.unlockWithRememberedPassphrase() as Promise<UnlockOutcome>).then(
    async (outcome): Promise<AutoUnlockWait> => {
      if (expired) {
        try {
          const status = LedgerRuntime.getBootStatus() as Partial<BootStatus> | null;
          if (status?.phase !== "ready") {
            return { status: "unlocked", relocated: Boolean(outcome?.relocated) };
          }
        } catch {
          return { status: "unlocked", relocated: Boolean(outcome?.relocated) };
        }
      }
      gatePhase.set("ready");
      return { status: "unlocked", relocated: Boolean(outcome?.relocated) };
    },
  );
  core.catch(() => {});
  let escapeWaiter: (() => void) | undefined;
  try {
    return await Promise.race([
      core,
      new Promise<AutoUnlockWait>((resolve) => {
        timer = setTimeout(() => {
          expired = true;
          resolve({ status: "timeout" });
        }, AUTO_UNLOCK_TIMEOUT_MS);
      }),
      new Promise<AutoUnlockWait>((resolve) => {
        escapeWaiter = () => {
          expired = true;
          resolve({ status: "escaped" });
        };
        autoUnlockEscapeWaiters.add(escapeWaiter);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (escapeWaiter !== undefined) autoUnlockEscapeWaiters.delete(escapeWaiter);
  }
}

export async function clearRememberCache(): Promise<void> {
  setRememberPassphrase(false);
  try {
    await LedgerEncryption.clearRememberPassphrase();
  } catch {}
}

export async function syncRememberCache(passphrase: string, checked: boolean): Promise<boolean> {
  if (!checked) {
    await clearRememberCache();
    return true;
  }
  setRememberPassphrase(true);
  try {
    await LedgerEncryption.setRememberPassphrase(passphrase);
    return true;
  } catch {
    setRememberPassphrase(false);
    return false;
  }
}

export async function resetForgottenPassphrase(): Promise<string | null> {
  const bakPath = await LedgerEncryption.resetAfterForgottenPassphrase();
  bootErrorCode.set(null);
  bootErrorDetail.set(null);
  gatePhase.set("ready");
  return bakPath || null;
}

export async function resetAfterStartupFailure(): Promise<string | null> {
  const bakPath = await LedgerRuntime.resetAfterStartupFailure();
  bootErrorCode.set(null);
  bootErrorDetail.set(null);
  gatePhase.set("ready");
  return bakPath || null;
}

export async function restoreFromBackupFile(
  backupPath: string,
  passphrase?: string | null,
): Promise<void> {
  await LedgerBackup.restoreBackup(backupPath, passphrase ?? null);
}

export async function restartBackendAndProbe(): Promise<void> {
  await LedgerRuntime.restartApp();
  await probeBootStatus();
}

export function resetEncryptionGateState(): void {
  gatePhase.set("loading");
  bootErrorCode.set(null);
  bootErrorDetail.set(null);
  rememberSupport.set(null);
  autoUnlockEscapeWaiters.clear();
}
