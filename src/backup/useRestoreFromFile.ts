import { h, ref } from "vue";
import { open } from "@tauri-apps/plugin-dialog";
import { NButton, useMessage } from "naive-ui";
import { api } from "@ledger/api";
import type { BackupMetaSummary } from "@ledger/types";
import { t } from "@ledger/i18n";
import { errorMessage } from "@ledger/utils/errors";
import { restartAppShortly } from "@/backup/restart";
import { useModalIntent } from "@ledger/modal-intent";
import type { RestoreIntent } from "@/backup/useBackup";

export function useRestoreFromFile(options: {
  pickTitleKey: string;
  defaultPath?: () => string | undefined;
  contextPassphrase?: () => string;
}) {
  const message = useMessage();

  const restoreModal = useModalIntent<RestoreIntent>();
  const restoring = ref(false);

  async function pickRestore() {
    const path = await open({
      title: t(options.pickTitleKey),
      directory: false,
      multiple: false,
      defaultPath: options.defaultPath?.(),
      filters: [{ name: t("settings.data.msg.filterName"), extensions: ["zip", "db"] }],
    });
    if (typeof path !== "string" || !path) return;
    let meta: BackupMetaSummary;
    try {
      meta = await api.getBackupMeta(path);
    } catch (e) {
      message.error(t("settings.data.msg.backupMetaFailed", { msg: errorMessage(e) }));
      return;
    }
    let currentEncrypted: boolean;
    try {
      currentEncrypted = (await api.getEncryptionStatus()).file_encrypted;
    } catch (e) {
      message.error(t("settings.data.msg.encryptionStatusFailed", { msg: errorMessage(e) }));
      return;
    }
    const contextPassphrase = options.contextPassphrase?.() ?? "";
    restoreModal.open({
      path,
      backupEncrypted: meta.encrypted,
      currentEncrypted,
      ...(meta.created_at ? { backupCreatedAt: meta.created_at } : {}),
      ...(meta.app_version ? { backupAppVersion: meta.app_version } : {}),
      ...(meta.schema_version != null ? { backupSchemaVersion: meta.schema_version } : {}),
      ...(meta.device_id ? { backupDeviceId: meta.device_id } : {}),
      ...(meta.size_bytes != null ? { backupSizeBytes: meta.size_bytes } : {}),
      ...(meta.expected_schema_version != null
        ? { expectedSchemaVersion: meta.expected_schema_version }
        : {}),
      ...(contextPassphrase.trim() ? { contextPassphrase } : {}),
    });
  }

  async function confirmRestore(passphrase: string) {
    const intent = restoreModal.intent.value;
    if (!intent) return;
    restoring.value = true;
    try {
      const r = await api.restoreBackup(
        intent.path,
        intent.backupEncrypted || passphrase ? passphrase : null,
      );
      restoreModal.close();
      const safetyCopyPath = r.safety_copy_path ?? null;
      if (safetyCopyPath) {
        message.success(
          () =>
            h("span", [
              t("settings.data.msg.restoreOkSafety", {
                version: r.schema_version,
                path: safetyCopyPath,
              }),
              " ",
              h(
                NButton,
                {
                  text: true,
                  type: "primary",
                  onClick: () => {
                    void api.revealInFileManager(safetyCopyPath).catch((e) => {
                      message.error(errorMessage(e));
                    });
                  },
                },
                { default: () => t("settings.data.msg.openSafetyFolder") },
              ),
            ]),
          { duration: 10000 },
        );
        restartAppShortly(10000);
      } else {
        message.success(t("settings.data.msg.restoreOk", { version: r.schema_version }));
        restartAppShortly();
      }
    } finally {
      restoring.value = false;
    }
  }

  return {
    restoring,
    restoreIntent: restoreModal.intent,
    restoreSeq: restoreModal.seq,
    closeRestore: restoreModal.close,
    confirmRestore,
    pickRestore,
  };
}
