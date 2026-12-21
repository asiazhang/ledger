import { computed, h, ref, type VNode } from "vue";
import type { useMessage } from "naive-ui";
import { api } from "@ledger/api";
import { t } from "@ledger/i18n";
import { useLoadable } from "@ledger/loadable";
import { formatAmount } from "@ledger/money";
import type { AccountBalance } from "@ledger/types";
import { errorMessage } from "@ledger/utils/errors";
import type { useAppDialog } from "@/composables/useAppDialog";
import { countUnfinishedPlansUsingAccount } from "@/scheduled/plan-usage";
import type { useReferenceStore } from "@/stores/reference";

const ARCHIVE_DIALOG_LINES_STYLE =
  "display: flex; flex-direction: column; gap: 6px; text-align: start;";

export interface UseAccountArchiveDeleteDeps {
  dialog: ReturnType<typeof useAppDialog>;
  message: ReturnType<typeof useMessage>;
  reference: ReturnType<typeof useReferenceStore>;
  refresh: () => Promise<void>;
}

export function useAccountArchiveDelete(deps: UseAccountArchiveDeleteDeps) {
  const { dialog, message, reference, refresh } = deps;

  async function remove(id: string) {
    try {
      await api.deleteAccount(id);
      message.success(t("accounts.message.deleted"));
      await refresh();
    } catch (e) {
      message.error(t("accounts.message.deleteFailed", { message: errorMessage(e) }));
    }
  }

  function confirmDelete(row: AccountBalance) {
    dialog.warning({
      title: t("accounts.deleteDialog.title"),
      content: t(
        row.account.is_archived
          ? "accounts.deleteDialog.archivedContent"
          : "accounts.deleteDialog.content",
        { name: row.account.name },
      ),
      positiveText: t("accounts.deleteDialog.positive"),
      negativeText: t("accounts.deleteDialog.negative"),
      maskClosable: false,
      onPositiveClick: () => remove(row.account.id),
    });
  }

  function archiveDialogContent(row: AccountBalance, unfinishedPlanCount: number): string | VNode {
    const lines: string[] = [t("accounts.archiveDialog.content", { name: row.account.name })];
    if (row.balance_cents !== 0) {
      lines.push(
        t("accounts.archiveDialog.balance", {
          amount: formatAmount(row.balance_cents, reference.getCurrency(row.account.currency_code)),
        }),
      );
    }
    if (unfinishedPlanCount > 0) {
      lines.push(t("accounts.archiveDialog.plans", { count: unfinishedPlanCount }));
    }
    if (lines.length === 1) return lines[0];
    return h(
      "div",
      { style: ARCHIVE_DIALOG_LINES_STYLE },
      lines.map((line) => h("div", null, line)),
    );
  }

  async function unfinishedPlanCountFor(accountId: string): Promise<number> {
    try {
      return countUnfinishedPlansUsingAccount(await api.listScheduledTransactions(), accountId);
    } catch {
      return 0;
    }
  }

  const runners = new Map<string, ReturnType<typeof useLoadable<boolean>>>();
  const changingCount = ref(0);
  const changing = computed(() => changingCount.value > 0);

  function runnerFor(key: string, task: () => Promise<boolean>) {
    let runner = runners.get(key);
    if (!runner) {
      runner = useLoadable(task);
      runners.set(key, runner);
    }
    return runner;
  }

  async function runArchiveChange(row: AccountBalance, operation: "archive" | "restore") {
    const accountId = row.account.id;
    const runner = runnerFor(`${operation}:${accountId}`, async () => {
      try {
        if (operation === "archive") await api.archiveAccount(accountId);
        else await api.unarchiveAccount(accountId);
        return true;
      } catch (e) {
        throw new Error(
          t(
            operation === "archive"
              ? "accounts.message.archiveFailed"
              : "accounts.message.restoreFailed",
            { message: errorMessage(e) },
          ),
        );
      }
    });
    if (runner.loading.value) return;
    changingCount.value += 1;
    try {
      if ((await runner.run()) !== true) return;
      message.success(
        t(operation === "archive" ? "accounts.message.archived" : "accounts.message.restored"),
      );
      await refresh();
    } finally {
      changingCount.value -= 1;
    }
  }

  async function archive(row: AccountBalance) {
    await runArchiveChange(row, "archive");
  }

  const preparing = ref(false);

  async function confirmArchive(row: AccountBalance) {
    if (preparing.value) return;
    preparing.value = true;
    try {
      const unfinishedPlanCount = await unfinishedPlanCountFor(row.account.id);
      dialog.warning({
        title: t("accounts.archiveDialog.title"),
        content: () => archiveDialogContent(row, unfinishedPlanCount),
        positiveText: t("accounts.archiveDialog.positive"),
        negativeText: t("accounts.archiveDialog.negative"),
        maskClosable: false,
        onPositiveClick: () => archive(row),
      });
    } finally {
      preparing.value = false;
    }
  }

  async function restore(row: AccountBalance) {
    await runArchiveChange(row, "restore");
  }

  return {
    remove,
    confirmDelete,
    confirmArchive,
    restore,
    changing,
  };
}
