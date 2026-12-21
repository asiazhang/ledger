import { watch } from "vue";
import { useAppStore } from "@/stores/app";
import { api } from "@ledger/api";
import { toastError } from "@ledger/loadable";
import { t } from "@ledger/i18n";
import { errorMessage } from "@ledger/utils/errors";

export function useDevicePreferenceSync() {
  const store = useAppStore();

  watch(
    () => store.backupDir,
    (dir) => {
      void api.setAutoBackupDir(dir);
    },
    { immediate: true },
  );

  let replayed = false;
  let rollbackPending = false;
  watch(
    () => store.autoExecutionEnabled,
    (enabled) => {
      const isReplay = !replayed;
      replayed = true;
      const isRollback = rollbackPending;
      rollbackPending = false;
      void api.setAutoExecutionEnabled(enabled).catch((e: unknown) => {
        if (isReplay || isRollback) return;
        rollbackPending = true;
        store.setAutoExecutionEnabled(!enabled);
        toastError(t("settings.scheduled.switchSaveFailed", { message: errorMessage(e) }));
      });
    },
    { immediate: true },
  );
  watch(
    () => store.autoUpdateEnabled,
    (enabled) => {
      void api.setAutoUpdateEnabled(enabled);
    },
    { immediate: true },
  );
}
