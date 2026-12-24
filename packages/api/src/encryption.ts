import type { EncryptionStatus, RememberPassphraseSupport, UnlockOutcome } from "@ledger/types";
import { invoke } from "./invoke";

export const encryptionApi = {
  getEncryptionStatus: () => invoke<EncryptionStatus>("get_encryption_status"),
  unlockEncryption: (passphrase: string) =>
    invoke<UnlockOutcome>("unlock_encryption", { passphrase }),
  enableEncryption: (passphrase: string) => invoke<void>("enable_encryption", { passphrase }),
  disableEncryption: (passphrase: string) => invoke<void>("disable_encryption", { passphrase }),
  changeEncryptionPassphrase: (passphrase: string, newPassphrase: string) =>
    invoke<void>("change_encryption_passphrase", { passphrase, newPassphrase }),
  resetAfterForgottenPassphrase: () => invoke<string | null>("reset_after_forgotten_passphrase"),

  getRememberPassphraseSupport: () =>
    invoke<RememberPassphraseSupport>("get_remember_passphrase_support"),
  setRememberPassphrase: (passphrase: string) =>
    invoke<void>("set_remember_passphrase", { passphrase }),
  clearRememberPassphrase: () => invoke<void>("clear_remember_passphrase"),
  unlockWithRememberedPassphrase: () => invoke<UnlockOutcome>("unlock_with_remembered_passphrase"),
};
