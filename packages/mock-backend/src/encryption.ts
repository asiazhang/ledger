import { registerMockCommand } from "./tauri/core";
import type { EncryptionStatus, RememberPassphraseSupport, UnlockOutcome } from "@ledger/types";
import { str } from "./state";

const PLAINTEXT_UNLOCKED: EncryptionStatus = { locked: false, file_encrypted: false };

function codedError(
  code: string,
  message: string,
): { kind: "Invalid"; code: string; message: string } {
  return { kind: "Invalid", code, message };
}

export function getEncryptionStatus(): EncryptionStatus {
  return { ...PLAINTEXT_UNLOCKED };
}

export function unlockEncryption(args: Record<string, unknown>): UnlockOutcome {
  str(args, "passphrase");
  return { relocated: false };
}

export function enableEncryption(args: Record<string, unknown>): void {
  str(args, "passphrase");
}

export function disableEncryption(args: Record<string, unknown>): void {
  str(args, "passphrase");
}

export function changeEncryptionPassphrase(args: Record<string, unknown>): void {
  str(args, "passphrase");
  str(args, "newPassphrase");
}

export function resetAfterForgottenPassphrase(): string {
  return "/mock/ledger-data/ledger.db.bak";
}

export function resetAfterStartupFailure(): string {
  return "/mock/ledger-data/ledger.db.bak";
}

export function getRememberPassphraseSupport(): RememberPassphraseSupport {
  return { supported: false, mode: "biometry" };
}

export function setRememberPassphrase(args: Record<string, unknown>): void {
  str(args, "passphrase");
  throw codedError("encryption.remember-unsupported", "当前平台不支持本机记住主口令");
}

export function clearRememberPassphrase(): void {}

export function unlockWithRememberedPassphrase(): Promise<UnlockOutcome> {
  return Promise.reject(
    codedError("encryption.remember-no-cache", "本机没有缓存的主口令，请手动输入"),
  );
}

export function registerEncryptionHandlers(): void {
  registerMockCommand("get_encryption_status", () => getEncryptionStatus());
  registerMockCommand("unlock_encryption", (args) => unlockEncryption(args));
  registerMockCommand("enable_encryption", (args) => enableEncryption(args));
  registerMockCommand("disable_encryption", (args) => disableEncryption(args));
  registerMockCommand("change_encryption_passphrase", (args) => changeEncryptionPassphrase(args));
  registerMockCommand("reset_after_forgotten_passphrase", () => resetAfterForgottenPassphrase());
  registerMockCommand("reset_after_startup_failure", () => resetAfterStartupFailure());
  registerMockCommand("get_remember_passphrase_support", () => getRememberPassphraseSupport());
  registerMockCommand("set_remember_passphrase", (args) => setRememberPassphrase(args));
  registerMockCommand("clear_remember_passphrase", () => clearRememberPassphrase());
  registerMockCommand("unlock_with_remembered_passphrase", () => unlockWithRememberedPassphrase());
}
