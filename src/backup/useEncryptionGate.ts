import { ref } from "vue";
import { api } from "@ledger/api";
import { useAppStore } from "@/stores/app";
import type { RememberPassphraseSupport } from "@ledger/types";

const locked = ref<boolean | null>(null);

const bootFailed = ref(false);

const bootErrorCode = ref<string | null>(null);

export const AUTO_UNLOCK_TIMEOUT_MS = 30_000;

export const STARTUP_TIMEOUT_MS = 30_000;

export type AutoUnlockWait =
  | { status: "unlocked"; relocated: boolean }
  | { status: "timeout" }
  | { status: "escaped" };

const autoUnlockEscapeWaiters = new Set<() => void>();

export function escapeAutoUnlockWait(): void {
  autoUnlockEscapeWaiters.forEach((waiter) => waiter());
}

export function markBootFailed(): void {
  bootFailed.value = true;
}

const rememberSupport = ref<RememberPassphraseSupport | null>(null);

export function useEncryptionGate() {
  async function probe(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    try {
      const status = await Promise.race([
        api.getBootStatus(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            timedOut = true;
            reject(new Error("startup-timeout"));
          }, STARTUP_TIMEOUT_MS);
        }),
      ]);
      if (status.phase === "failed") {
        bootFailed.value = true;
        bootErrorCode.value = status.error_code;
      } else {
        bootErrorCode.value = null;
        locked.value = status.phase === "locked";
      }
    } catch (e) {
      if (timedOut) {
        bootFailed.value = true;
        bootErrorCode.value = null;
      } else {
        console.warn("启动状态探测失败，按锁定处理（fail-closed）", e);
        locked.value = true;
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async function unlock(passphrase: string): Promise<boolean> {
    const outcome = await api.unlockEncryption(passphrase);
    locked.value = false;
    return outcome.relocated;
  }

  async function loadRememberSupport(): Promise<void> {
    if (rememberSupport.value) return;
    try {
      rememberSupport.value = await api.getRememberPassphraseSupport();
    } catch (e) {
      console.warn("读取本机记住主口令能力失败，按不支持处理", e);
      rememberSupport.value = { supported: false, mode: "biometry" };
    }
  }

  async function unlockWithRemembered(): Promise<AutoUnlockWait> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expired = false;
    const core = api
      .unlockWithRememberedPassphrase()
      .then(async (outcome): Promise<AutoUnlockWait> => {
        if (expired) {
          const status = await api.getBootStatus();
          if (status.phase !== "ready") {
            return { status: "unlocked", relocated: outcome.relocated };
          }
        }
        locked.value = false;
        return { status: "unlocked", relocated: outcome.relocated };
      });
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

  async function clearRememberCache(): Promise<void> {
    useAppStore().setRememberPassphrase(false);
    try {
      await api.clearRememberPassphrase();
    } catch {}
  }

  async function syncRememberCache(passphrase: string, checked: boolean): Promise<boolean> {
    if (!checked) {
      await clearRememberCache();
      return true;
    }
    const store = useAppStore();
    store.setRememberPassphrase(true);
    try {
      await api.setRememberPassphrase(passphrase);
      return true;
    } catch {
      store.setRememberPassphrase(false);
      return false;
    }
  }

  async function reset(): Promise<string | null> {
    const bakPath = await api.resetAfterForgottenPassphrase();
    locked.value = false;
    return bakPath ?? null;
  }

  async function resetFromFailure(): Promise<string | null> {
    const bakPath = await api.resetAfterStartupFailure();
    bootFailed.value = false;
    bootErrorCode.value = null;
    locked.value = false;
    return bakPath ?? null;
  }

  return {
    locked,
    bootFailed,
    bootErrorCode,
    rememberSupport,
    probe,
    unlock,
    unlockWithRemembered,
    loadRememberSupport,
    syncRememberCache,
    clearRememberCache,
    reset,
    resetFromFailure,
    markBootFailed,
  };
}
