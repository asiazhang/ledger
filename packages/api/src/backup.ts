import type {
  AutoBackupState,
  BackupFileInfo,
  BackupMetaSummary,
  BackupResult,
  PruneResult,
  RestoreResult,
} from "@ledger/types";
import { invoke } from "./invoke";

export const backupApi = {
  createBackup: (targetPath: string) => invoke<BackupResult>("create_backup", { targetPath }),
  restoreBackup: (backupPath: string, passphrase?: string | null) =>
    invoke<RestoreResult>("restore_backup", { backupPath, passphrase: passphrase ?? null }),
  getBackupMeta: (path: string) => invoke<BackupMetaSummary>("get_backup_meta", { path }),
  listBackups: (dir: string) => invoke<BackupFileInfo[]>("list_backups", { dir }),
  getBookFingerprint: () => invoke<string | null>("get_book_fingerprint"),
  getDeviceId: () => invoke<string | null>("get_device_id"),
  pruneBackups: (dir: string, keep: number) => invoke<PruneResult>("prune_backups", { dir, keep }),
  setAutoBackupDir: (dir: string) => invoke<void>("set_auto_backup_dir", { dir }),
  getAutoBackupState: () => invoke<AutoBackupState>("get_auto_backup_state"),
  setAutoBackupEnabled: (enabled: boolean) => invoke<void>("set_auto_backup_enabled", { enabled }),
};
