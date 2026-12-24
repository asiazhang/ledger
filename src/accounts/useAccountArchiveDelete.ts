import { computed, h, ref, type VNode } from "vue";
import type { DialogReactive, useMessage } from "naive-ui";
import type { useRouter } from "vue-router";
import { api } from "@ledger/api";
import { t } from "@ledger/i18n";
import { useLoadable } from "@ledger/loadable";
import { formatAmount } from "@ledger/money";
import type { AccountBalance, ScheduledTransactionWithExt } from "@ledger/types";
import { errorMessage } from "@ledger/utils/errors";
import type { useAppDialog } from "@/composables/useAppDialog";
import type { useSavingsGoalsStore } from "@/savings-goal/savingsGoals";
import { listUnfinishedPlansUsingAccount } from "@/scheduled/plan-usage";
import type { useReferenceStore } from "@/stores/reference";

const ARCHIVE_DIALOG_LINES_STYLE =
  "display: flex; flex-direction: column; gap: 6px; text-align: start;";

export interface UseAccountArchiveDeleteDeps {
  dialog: ReturnType<typeof useAppDialog>;
  message: ReturnType<typeof useMessage>;
  reference: ReturnType<typeof useReferenceStore>;
  savingsGoalsStore: ReturnType<typeof useSavingsGoalsStore>;
  router: ReturnType<typeof useRouter>;
  refresh: () => Promise<void>;
}

export function useAccountArchiveDelete(deps: UseAccountArchiveDeleteDeps) {
  const { dialog, message, reference, savingsGoalsStore, router, refresh } = deps;

  const preparing = ref(false);

  async function remove(id: string) {
    try {
      await api.deleteAccount(id);
      message.success(t("accounts.message.deleted"));
      await refresh();
    } catch (e) {
      message.error(t("accounts.message.deleteFailed", { message: errorMessage(e) }));
    }
  }

  async function unfinishedPlansFor(
    accountId: string,
  ): Promise<ScheduledTransactionWithExt[] | null> {
    try {
      return listUnfinishedPlansUsingAccount(await api.listScheduledTransactions(), accountId);
    } catch {
      return null;
    }
  }

  function deleteDialogContent(
    row: AccountBalance,
    plans: ScheduledTransactionWithExt[] | null,
    goalName: string | undefined,
  ): string | VNode {
    const lines: string[] = [
      t(
        row.account.is_archived
          ? "accounts.deleteDialog.archivedContent"
          : "accounts.deleteDialog.content",
        { name: row.account.name },
      ),
    ];
    if (row.balance_cents !== 0) {
      lines.push(
        t("accounts.deleteDialog.balanceRisk", {
          amount: formatAmount(row.balance_cents, reference.getCurrency(row.account.currency_code)),
        }),
      );
      if (!row.account.is_archived) lines.push(t("accounts.deleteDialog.archiveGuide"));
    }
    if (plans === null) {
      lines.push(t("accounts.plansLoadFailed"));
    } else if (plans.length > 0) {
      lines.push(t("accounts.deleteDialog.plansRisk", { count: plans.length }));
    }
    if (goalName !== undefined) {
      lines.push(t("accounts.deleteDialog.goalRisk", { name: goalName }));
    }
    if (lines.length === 1) return lines[0];
    return h(
      "div",
      { style: ARCHIVE_DIALOG_LINES_STYLE },
      lines.map((line) => h("div", null, line)),
    );
  }

  async function confirmDelete(row: AccountBalance) {
    if (preparing.value) return;
    preparing.value = true;
    try {
      const plans = await unfinishedPlansFor(row.account.id);
      const goalName = row.account.is_archived
        ? undefined
        : savingsGoalsStore.activeGoalByAccountId.get(row.account.id)?.name;
      dialog.warning({
        title: t("accounts.deleteDialog.title"),
        content: () => deleteDialogContent(row, plans, goalName),
        positiveText: t("accounts.deleteDialog.positive"),
        negativeText: t("accounts.deleteDialog.negative"),
        maskClosable: false,
        onPositiveClick: () => remove(row.account.id),
      });
    } finally {
      preparing.value = false;
    }
  }

  function planDisplayName(plan: ScheduledTransactionWithExt): string {
    if (plan.core.note) return plan.core.note;
    const kindLabel = t(
      plan.core.kind === "subscription"
        ? "dashboard.scheduledReminders.kindSubscription"
        : plan.core.kind === "installment"
          ? "dashboard.scheduledReminders.kindInstallment"
          : "dashboard.scheduledReminders.kindScheduledTransfer",
    );
    const amount = formatAmount(
      plan.core.amount_cents,
      reference.getCurrency(plan.core.currency_code),
    );
    return `${kindLabel} · ${amount}`;
  }

  function archiveDialogContent(
    row: AccountBalance,
    plans: ScheduledTransactionWithExt[] | null,
    goalName: string | undefined,
    onOpenFirstPlan: (() => void) | undefined,
  ): string | VNode {
    const lines: string[] = [t("accounts.archiveDialog.content", { name: row.account.name })];
    if (row.balance_cents !== 0) {
      lines.push(
        t("accounts.archiveDialog.balance", {
          amount: formatAmount(row.balance_cents, reference.getCurrency(row.account.currency_code)),
        }),
      );
    }
    if (plans === null) {
      lines.push(t("accounts.plansLoadFailed"));
    } else if (plans.length > 0) {
      lines.push(t("accounts.archiveDialog.plans", { count: plans.length }));
    }
    if (goalName !== undefined) {
      lines.push(t("accounts.archiveDialog.goalRisk", { name: goalName }));
    }
    const children: VNode[] = lines.map((line) => h("div", null, line));
    if (plans !== null && plans.length > 0) {
      children.push(
        h(
          "div",
          null,
          t("accounts.archiveDialog.plansNames", {
            names: plans.slice(0, 5).map(planDisplayName).join("、"),
          }) +
            (plans.length > 5
              ? ` ${t("accounts.archiveDialog.plansMore", { n: plans.length - 5 })}`
              : ""),
        ),
      );
      if (onOpenFirstPlan) {
        children.push(
          h(
            "div",
            null,
            h(
              "button",
              {
                type: "button",
                class: "underline-link",
                onClick: onOpenFirstPlan,
              },
              t("accounts.archiveDialog.goToPlans"),
            ),
          ),
        );
      }
    }
    if (children.length === 1) return lines[0];
    return h("div", { style: ARCHIVE_DIALOG_LINES_STYLE }, children);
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
    const runnerKey = `${operation}:${accountId}`;
    const runner = runnerFor(runnerKey, async () => {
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
      runners.delete(runnerKey);
    }
  }

  async function archive(row: AccountBalance) {
    await runArchiveChange(row, "archive");
  }

  async function confirmArchive(row: AccountBalance) {
    if (preparing.value) return;
    preparing.value = true;
    try {
      const plans = await unfinishedPlansFor(row.account.id);
      const goalName = row.account.is_archived
        ? undefined
        : savingsGoalsStore.activeGoalByAccountId.get(row.account.id)?.name;
      let instance: DialogReactive | null = null;
      instance = dialog.warning({
        title: t("accounts.archiveDialog.title"),
        content: () =>
          archiveDialogContent(row, plans, goalName, () => {
            const first = plans?.[0];
            if (!first) return;
            const tab =
              first.core.kind === "subscription"
                ? "subscriptions"
                : first.core.kind === "installment"
                  ? "installments"
                  : "transfers";
            void router.push({ name: "scheduled", query: { focus: first.core.id, tab } });
            instance?.destroy();
          }),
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
