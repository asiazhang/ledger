import { registerMockCommand } from "./tauri/core";
import type {
  AutoBackupState,
  BackupFileInfo,
  BackupMetaSummary,
  BackupResult,
  PruneResult,
  RestoreResult,
} from "@ledger/types";
import { nowIso, reqBool, str } from "./state";

const MOCK_SCHEMA_VERSION = 36;

export function createBackup(args: Record<string, unknown>): BackupResult {
  return {
    path: str(args, "targetPath"),
    size_bytes: 0,
    schema_version: MOCK_SCHEMA_VERSION,
    created_at: nowIso(),
  };
}

export function restoreBackup(args: Record<string, unknown>): RestoreResult {
  str(args, "backupPath");
  return {
    schema_version: MOCK_SCHEMA_VERSION,
    restored_at: nowIso(),
    safety_copy_path: null,
  };
}

export function getBackupMeta(args: Record<string, unknown>): BackupMetaSummary {
  str(args, "path");
  return {
    kind: "manual",
    encrypted: false,
    created_at: nowIso(),
    app_version: "0.0.0-mock",
    schema_version: MOCK_SCHEMA_VERSION,
    device_id: "mock-device",
    size_bytes: 0,
    expected_schema_version: MOCK_SCHEMA_VERSION,
  };
}

export function listBackups(args: Record<string, unknown>): BackupFileInfo[] {
  str(args, "dir");
  return [];
}

export function getBookFingerprint(): string | null {
  return null;
}

export function getDeviceId(): string | null {
  return null;
}

export function pruneBackups(args: Record<string, unknown>): PruneResult {
  str(args, "dir");
  return { kept: 0, deleted: [], failed: [] };
}

export function setAutoBackupDir(args: Record<string, unknown>): void {
  str(args, "dir");
}

export function getAutoBackupState(): AutoBackupState {
  return { enabled: true, last_backup_at: null, consecutive_failures: 0, failure_alerting: false };
}

export function setAutoBackupEnabled(args: Record<string, unknown>): void {
  reqBool(args, "enabled");
}

export function registerBackupHandlers(): void {
  registerMockCommand("create_backup", (args) => createBackup(args));
  registerMockCommand("restore_backup", (args) => restoreBackup(args));
  registerMockCommand("get_backup_meta", (args) => getBackupMeta(args));
  registerMockCommand("list_backups", (args) => listBackups(args));
  registerMockCommand("get_book_fingerprint", () => getBookFingerprint());
  registerMockCommand("get_device_id", () => getDeviceId());
  registerMockCommand("prune_backups", (args) => pruneBackups(args));
  registerMockCommand("set_auto_backup_dir", (args) => setAutoBackupDir(args));
  registerMockCommand("get_auto_backup_state", () => getAutoBackupState());
  registerMockCommand("set_auto_backup_enabled", (args) => setAutoBackupEnabled(args));
}
