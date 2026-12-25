import { useAppDialog } from "@/composables/useAppDialog";
import { t } from "@ledger/i18n";

export function useConfirmDiscard(): () => Promise<boolean> {
  const dialog = useAppDialog();
  return () =>
    new Promise((resolve) => {
      let settled = false;
      const done = (value: boolean) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      dialog.warning({
        title: t("common.windowClose.title"),
        content: t("common.windowClose.content"),
        positiveText: t("common.windowClose.confirm"),
        negativeText: t("common.windowClose.cancel"),
        maskClosable: false,
        onPositiveClick: () => done(true),
        onNegativeClick: () => done(false),
        onClose: () => done(false),
        onAfterLeave: () => done(false),
      });
    });
}
