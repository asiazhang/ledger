<script setup lang="ts">
import { computed, h, nextTick, onMounted, ref, watch, type VNodeChild } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  NAlert,
  NButton,
  NCard,
  NDataTable,
  NIcon,
  NProgress,
  NSpace,
  NSpin,
  NTag,
  NText,
  useMessage,
  useThemeVars,
  type DataTableColumns,
  type DropdownOption,
} from "naive-ui";
import AppDropdown from "@ledger/ui-kit/AppDropdown.vue";
import {
  CheckmarkCircleOutline,
  ChevronDown,
  FlagOutline,
  RepeatOutline,
  ShieldCheckmarkOutline,
  SwapHorizontalOutline,
  TimeOutline,
  WalletOutline,
} from "@vicons/ionicons5";
import { amountPrivacyEnabled, formatAmount, formatPercentValue } from "@ledger/money";
import { t } from "@ledger/i18n";
import { useLoadable } from "@ledger/loadable";
import { errorMessage } from "@ledger/utils/errors";
import SavingsGoalFormModal from "@/savings-goal/SavingsGoalFormModal.vue";
import AccountLink from "@/accounts/AccountLink.vue";
import SavingsGoalGuideModal from "@/savings-goal/SavingsGoalGuideModal.vue";
import { H_OVERFLOW_HOST_CLASS } from "@/components/h-scroll-hint.css.ts";
import { MOBILE_CELL_STYLE, MOBILE_SUB_STYLE, mobileSubLine } from "@/components/mobile-cells";
import { useHOverflowFade } from "@/composables/useHOverflowFade";
import { useFocusParam } from "@/composables/useFocusParam";
import InfoTip from "@/components/InfoTip.vue";
import { withInfoTipTitle } from "@/components/info-tip-title";
import { useModalIntent } from "@ledger/modal-intent";
import { useWindowTier } from "@ledger/window-tier";
import { useAppDialog } from "@/composables/useAppDialog";
import { useSavingsGoalsStore } from "@/savings-goal/savingsGoals";
import { useReferenceStore } from "@/stores/reference";
import { useSidebarOrderStore } from "@/stores/sidebar-order";
import { useFeatureToggleStore } from "@/settings/feature-toggles";
import { sumFixedColumnWidths } from "@ledger/utils/table";
import { todayStr } from "@ledger/utils/date";
import type { SavingsGoal, SavingsGoalProgress } from "@ledger/types";
import {
  capabilityTagRow,
  emptyActions,
  emptyCard,
  emptyCardsDesktop,
  emptyCardsMobile,
  emptyCardTitle,
  emptyFooterNote,
  emptyGuideContainer,
  emptyHero,
  emptyItemHint,
  emptyItemList,
  emptyItemRow,
  emptyItemText,
  emptySubtitle,
  emptyTitle,
  noticeText,
  goalRowFocused,
  planHintText,
  projectionText,
  summaryGrid,
  summaryLabel,
  summaryValue,
} from "@/savings-goal/savingsGoal.css";
const savingsGoalsStore = useSavingsGoalsStore();
const reference = useReferenceStore();
const sidebarOrder = useSidebarOrderStore();
const featureToggles = useFeatureToggleStore();
const message = useMessage();
const themeVars = useThemeVars();
const dialog = useAppDialog();
const route = useRoute();
const router = useRouter();

const { setHost: mainTableFadeTarget, fadeClass: mainTableFadeClass } = useHOverflowFade();
const { setHost: archivedTableFadeTarget, fadeClass: archivedTableFadeClass } = useHOverflowFade();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

function currencyOf(row: SavingsGoalProgress) {
  return reference.getCurrency(row.currency_code);
}

function accountName(accountId: string): string {
  return reference.accountMap.get(accountId)?.name ?? accountId;
}

function savedPercent(row: SavingsGoalProgress): number {
  return row.goal.target_amount_cents > 0
    ? Math.round((row.saved_cents / row.goal.target_amount_cents) * 100)
    : 0;
}

function isOverdue(row: SavingsGoalProgress): boolean {
  return !row.achieved && row.goal.deadline !== null && row.goal.deadline < todayStr();
}

function renderSavedCell(row: SavingsGoalProgress) {
  const percent = savedPercent(row);
  return h("div", { style: "display: flex; flex-direction: column; gap: 4px;" }, [
    h("span", formatAmount(row.saved_cents, currencyOf(row))),
    h(NProgress, {
      type: "line",
      percentage: amountPrivacyEnabled.value ? 0 : Math.max(0, Math.min(100, percent)),
      status: row.achieved ? "success" : "default",
      showIndicator: false,
      "data-testid": "savings-goal-saved-progress",
    }),
    h(
      "span",
      { style: "font-size: 12px;", "data-testid": "savings-goal-saved-percent" },
      formatPercentValue(percent),
    ),
  ]);
}

function renderAccountsCell(row: SavingsGoalProgress, archived: boolean) {
  const excluded = new Set(row.excluded_account_ids);
  const visibleIds = archived
    ? row.goal.account_ids
    : row.goal.account_ids.filter((id) => !excluded.has(id));
  const children: VNodeChild[] = [];
  if (visibleIds.length === 0 && (archived || row.goal.account_ids.length === 0)) {
    children.push(h(NText, { depth: 3 }, () => t("savingsGoals.noAccounts")));
  }
  children.push(
    ...visibleIds.map((id) =>
      h(AccountLink, {
        accountId: id,
        name: accountName(id),
        "data-testid": "savings-goal-account-tag",
      }),
    ),
  );
  if (!archived && row.unpriced_holdings_count > 0) {
    children.push(
      h(
        NText,
        {
          depth: 3,
          style: "font-size: 12px;",
          "data-testid": "savings-goal-unpriced-hint",
        },
        () => t("savingsGoals.unpricedHoldings", { n: row.unpriced_holdings_count }),
      ),
    );
  }
  if (!archived && row.excluded_account_ids.length > 0) {
    children.push(
      h(
        NButton,
        {
          size: "tiny",
          quaternary: true,
          type: "warning",
          "data-testid": "savings-goal-excluded-hint",
          onClick: () => openEdit(row.goal),
        },
        () => t("savingsGoals.excludedAccounts"),
      ),
    );
  }
  return h(
    "div",
    {
      style: "display: flex; flex-wrap: wrap; gap: 4px; align-items: center;",
      "data-testid": archived ? "savings-goal-archived-accounts" : "savings-goal-accounts",
    },
    children,
  );
}

function renderStatusCell(row: SavingsGoalProgress, includePlanHint: boolean) {
  const overdue = isOverdue(row);
  const children = [
    h(
      NTag,
      {
        size: "small",
        type: overdue ? "warning" : row.achieved ? "success" : "default",
        bordered: false,
        "data-testid": "savings-goal-status",
      },
      () =>
        overdue
          ? t("savingsGoals.status.overdue")
          : row.achieved
            ? t("savingsGoals.status.achieved")
            : t("savingsGoals.status.inProgress"),
    ),
  ];
  if (includePlanHint && row.achieved && row.pace_source === "plan") {
    children.push(
      h(
        "div",
        { class: planHintText, "data-testid": "savings-goal-plan-hint" },
        showScheduledShortcut.value
          ? [
              h(
                "button",
                {
                  type: "button",
                  class: "underline-link",
                  "data-testid": "savings-goal-plan-hint-link",
                  onClick: () => goToScheduledTransfers(),
                },
                t("savingsGoals.achievedPlanHint"),
              ),
            ]
          : t("savingsGoals.achievedPlanHint"),
      ),
    );
  }
  return h("div", children);
}

interface SavingsGoalFormIntent {
  mode: "create";
  prefill?: { name?: string; targetAmountCents?: number };
}

interface SavingsGoalEditIntent {
  mode: "edit";
  goal: SavingsGoal;
}

const {
  intent: formIntent,
  seq: formSeq,
  open: openFormIntent,
  close: closeForm,
} = useModalIntent<SavingsGoalFormIntent | SavingsGoalEditIntent>();

const editingGoal = computed(() =>
  formIntent.value?.mode === "edit" ? formIntent.value.goal : null,
);

const createPrefill = computed(() =>
  formIntent.value?.mode === "create" ? (formIntent.value.prefill ?? null) : null,
);

function openCreate() {
  openFormIntent({ mode: "create" });
}

function openEdit(goal: SavingsGoal) {
  openFormIntent({ mode: "edit", goal });
}

const busyActionIds = ref<ReadonlySet<string>>(new Set());

function isGoalActionBusy(goalId: string): boolean {
  return busyActionIds.value.has(goalId);
}

async function withGoalBusy(goalId: string, task: () => Promise<boolean>): Promise<boolean> {
  if (busyActionIds.value.has(goalId)) return false;
  busyActionIds.value = new Set(busyActionIds.value).add(goalId);
  try {
    return await task();
  } finally {
    const next = new Set(busyActionIds.value);
    next.delete(goalId);
    busyActionIds.value = next;
  }
}

async function archiveGoal(goal: SavingsGoal) {
  const run = useLoadable(async () => {
    await savingsGoalsStore.archive(goal.id);
  });
  const ok = await withGoalBusy(goal.id, async () => (await run.run()) !== null);
  if (ok) message.success(t("savingsGoals.msg.archived"));
}

async function unarchiveGoal(goal: SavingsGoal) {
  const run = useLoadable(async () => {
    try {
      await savingsGoalsStore.unarchive(goal.id);
    } catch (e) {
      const code = (e as { code?: unknown } | null)?.code;
      if (code === "savings-goal.unarchive-account-conflict") {
        const raw = (e as { params?: unknown }).params;
        const ids = Array.isArray(raw) ? raw.filter((p): p is string => typeof p === "string") : [];
        const names = ids.map((id) => accountName(id));
        throw new Error(
          names.length > 0
            ? t("savingsGoals.unarchiveConflict", { names: names.join("、") })
            : errorMessage(e),
        );
      }
      throw e;
    }
  });
  const ok = await withGoalBusy(goal.id, async () => (await run.run()) !== null);
  if (ok) message.success(t("savingsGoals.msg.unarchived"));
}

function confirmDelete(goal: SavingsGoal) {
  dialog.warning({
    title: t("savingsGoals.msg.deleteConfirmTitle"),
    content: t("savingsGoals.msg.deleteConfirmContent", { name: goal.name }),
    positiveText: t("savingsGoals.actions.delete"),
    negativeText: t("savingsGoals.form.cancel"),
    maskClosable: false,
    onPositiveClick: async () => {
      const run = useLoadable(async () => {
        await savingsGoalsStore.remove(goal.id);
      });
      const ok = await withGoalBusy(goal.id, async () => (await run.run()) !== null);
      if (ok) message.success(t("savingsGoals.msg.deleted"));
    },
  });
}
function renderProjectionLines(
  row: SavingsGoalProgress,
): { text: string; tone?: "success" | "error"; action?: "edit" | "scheduled" }[] {
  const setupAction = showScheduledShortcut.value ? "scheduled" : "edit";
  const lines: { text: string; tone?: "success" | "error"; action?: "edit" | "scheduled" }[] = [];
  if (!row.achieved) {
    if (row.pace_monthly_cents !== null) {
      lines.push({
        text: t(
          row.pace_source === "plan"
            ? "savingsGoals.projection.planPace"
            : "savingsGoals.projection.manualPace",
          { amount: formatAmount(row.pace_monthly_cents, currencyOf(row)) },
        ),
      });
    }
    if (row.goal.deadline === null) {
      if (row.eta_months !== null) {
        lines.push({ text: t("savingsGoals.projection.etaMonths", { n: row.eta_months }) });
        if (row.eta_month !== null) {
          lines.push({ text: t("savingsGoals.projection.etaMonth", { ym: row.eta_month }) });
        }
      } else {
        lines.push({ text: t("savingsGoals.projection.setupGuide"), action: setupAction });
      }
    } else if (row.required_monthly_cents !== null) {
      lines.push({
        text: t("savingsGoals.projection.requiredMonthly", {
          amount: formatAmount(row.required_monthly_cents, currencyOf(row)),
        }),
      });
      if (row.pace_delta_cents !== null) {
        const amount = formatAmount(Math.abs(row.pace_delta_cents), currencyOf(row));
        lines.push(
          row.pace_delta_cents >= 0
            ? { text: t("savingsGoals.projection.ahead", { amount }), tone: "success" as const }
            : { text: t("savingsGoals.projection.behind", { amount }), tone: "error" as const },
        );
      } else {
        lines.push({ text: t("savingsGoals.projection.requiredGuide"), action: setupAction });
      }
    } else {
      lines.push({ text: t("savingsGoals.projection.deadlinePassed") });
    }
  }
  return lines;
}

function mobileActionButton(options: DropdownOption[], onSelect: (key: string | number) => void) {
  return h(
    AppDropdown,
    { trigger: "click", options, onSelect },
    {
      default: () =>
        h(
          NButton,
          {
            size: "small",
            quaternary: true,
            class: "touch-hit-area",
            style: { width: "48px", height: "48px", fontSize: "18px" },
            "aria-label": t("savingsGoals.columns.actions"),
            "data-testid": "savings-goal-row-menu",
          },
          () => "⋯",
        ),
    },
  );
}

function activeMobileMenuOptions(goal: SavingsGoal): DropdownOption[] {
  return [
    {
      key: "edit",
      label: t("savingsGoals.actions.edit"),
      props: { "data-testid": "savings-goal-edit" },
    },
    {
      key: "archive",
      label: t("savingsGoals.actions.archive"),
      disabled: isGoalActionBusy(goal.id),
      props: { "data-testid": "savings-goal-archive" },
    },
    { key: `divider-${goal.id}`, type: "divider" },
    {
      key: "delete",
      label: t("savingsGoals.actions.delete"),
      disabled: isGoalActionBusy(goal.id),
      props: {
        "data-testid": "savings-goal-delete",
        style: `color: ${themeVars.value.errorColor}`,
      },
    },
  ] as DropdownOption[];
}

function archivedMobileMenuOptions(goal: SavingsGoal): DropdownOption[] {
  return [
    {
      key: "unarchive",
      label: t("savingsGoals.actions.unarchive"),
      disabled: isGoalActionBusy(goal.id),
      props: { "data-testid": "savings-goal-unarchive" },
    },
    { key: `divider-${goal.id}`, type: "divider" },
    {
      key: "delete",
      label: t("savingsGoals.actions.delete"),
      disabled: isGoalActionBusy(goal.id),
      props: {
        "data-testid": "savings-goal-delete",
        style: `color: ${themeVars.value.errorColor}`,
      },
    },
  ] as DropdownOption[];
}

function handleActiveMobileAction(key: string | number, goal: SavingsGoal) {
  if (key === "edit") openEdit(goal);
  else if (key === "archive") void archiveGoal(goal);
  else if (key === "delete") confirmDelete(goal);
}

function handleArchivedMobileAction(key: string | number, goal: SavingsGoal) {
  if (key === "unarchive") void unarchiveGoal(goal);
  else if (key === "delete") confirmDelete(goal);
}

const columns = computed<DataTableColumns<SavingsGoalProgress>>(() => {
  if (isMobileTier.value) {
    return [
      {
        title: () => t("savingsGoals.columns.name"),
        key: "goal",
        minWidth: 130,
        render: (row) => {
          const lines = renderProjectionLines(row);
          const sub = mobileSubLine(
            row.goal.deadline,
            lines.length > 0 ? lines.map((l) => l.text).join(" · ") : null,
          );
          return h("div", { style: MOBILE_CELL_STYLE }, [
            h("div", { style: "display: flex; align-items: center; gap: 6px; flex-wrap: wrap;" }, [
              h(NText, { strong: true }, () => row.goal.name),
              renderStatusCell(row, true),
            ]),
            renderAccountsCell(row, false),
            sub
              ? h(
                  "div",
                  {
                    style: MOBILE_SUB_STYLE,
                    class: projectionText,
                    "data-testid": "savings-goal-projection",
                  },
                  sub,
                )
              : h("div", {
                  class: projectionText,
                  "data-testid": "savings-goal-projection",
                }),
          ]);
        },
      },
      {
        title: () => t("savingsGoals.columns.saved"),
        key: "saved_cents",
        width: 112,
        align: "right",
        className: "tabular-nums",
        sorter: (a, b) => a.saved_cents - b.saved_cents,
        render: (row) =>
          h("div", { style: MOBILE_CELL_STYLE }, [
            renderSavedCell(row),
            h(
              "div",
              { style: MOBILE_SUB_STYLE },
              `${t("savingsGoals.columns.target")} ${formatAmount(row.goal.target_amount_cents, currencyOf(row))}`,
            ),
            h(
              "div",
              { style: MOBILE_SUB_STYLE },
              `${t("savingsGoals.columns.remaining")} ${formatAmount(row.remaining_cents, currencyOf(row))}`,
            ),
          ]),
      },
      {
        title: () => t("savingsGoals.columns.actions"),
        key: "actions",
        width: 64,
        render: (row) =>
          mobileActionButton(activeMobileMenuOptions(row.goal), (key) =>
            handleActiveMobileAction(key, row.goal),
          ),
      },
    ];
  }

  return [
    {
      title: () => t("savingsGoals.columns.name"),
      key: "goal",
      width: 170,
      render: (row) => row.goal.name,
    },
    {
      title: () => t("savingsGoals.columns.accounts"),
      key: "accounts",
      width: 200,
      render: (row) => renderAccountsCell(row, false),
    },
    {
      title: () => t("savingsGoals.columns.target"),
      key: "target_amount_cents",
      width: 130,
      align: "right",
      className: "tabular-nums",
      sorter: (a, b) => a.goal.target_amount_cents - b.goal.target_amount_cents,
      render: (row) => formatAmount(row.goal.target_amount_cents, currencyOf(row)),
    },
    {
      title: () => t("savingsGoals.columns.saved"),
      key: "saved_cents",
      width: 130,
      align: "right",
      className: "tabular-nums",
      sorter: (a, b) => a.saved_cents - b.saved_cents,
      render: (row) => renderSavedCell(row),
    },
    {
      title: () => t("savingsGoals.columns.remaining"),
      key: "remaining_cents",
      width: 130,
      align: "right",
      className: "tabular-nums",
      sorter: (a, b) => a.remaining_cents - b.remaining_cents,
      render: (row) => formatAmount(row.remaining_cents, currencyOf(row)),
    },
    {
      title: () =>
        withInfoTipTitle(t("savingsGoals.columns.projection"), {
          text: t("savingsGoals.columns.projectionTip"),
          ariaLabel: t("savingsGoals.columns.projectionTipAria"),
          testId: "savings-projection",
        }),
      key: "projection",
      width: 240,
      render: (row) => {
        const lines = renderProjectionLines(row);
        return h(
          "div",
          { class: projectionText, "data-testid": "savings-goal-projection" },
          lines.map((line) =>
            h(
              "div",
              line.tone
                ? [h(NText, { type: line.tone }, () => line.text)]
                : line.action
                  ? [
                      line.text,
                      " ",
                      h(
                        NButton,
                        {
                          size: "tiny",
                          quaternary: true,
                          type: "primary",
                          "data-testid": "savings-goal-projection-action",
                          onClick: () =>
                            line.action === "scheduled"
                              ? goToScheduledTransfers()
                              : openEdit(row.goal),
                        },
                        () =>
                          t(
                            line.action === "scheduled"
                              ? "savingsGoals.actions.goToScheduledTransfers"
                              : "savingsGoals.actions.edit",
                          ),
                      ),
                    ]
                  : line.text,
            ),
          ),
        );
      },
    },
    {
      title: () => t("savingsGoals.columns.deadline"),
      key: "deadline",
      width: 110,
      sorter: (a, b) =>
        (a.goal.deadline ?? "9999-12-31").localeCompare(b.goal.deadline ?? "9999-12-31"),
      render: (row) => row.goal.deadline ?? "—",
    },
    {
      title: () => t("savingsGoals.columns.status"),
      key: "status",
      width: 150,
      render: (row) => renderStatusCell(row, true),
    },
    {
      title: () => t("savingsGoals.columns.actions"),
      key: "actions",
      width: 170,
      render: (row) =>
        h(NSpace, { size: 2, wrap: false }, () => [
          h(
            NButton,
            {
              size: "tiny",
              quaternary: true,
              type: "primary",
              "data-testid": "savings-goal-edit",
              onClick: () => openEdit(row.goal),
            },
            () => t("savingsGoals.actions.edit"),
          ),
          h(
            NButton,
            {
              size: "tiny",
              quaternary: true,
              type: "default",
              "data-testid": "savings-goal-archive",
              loading: isGoalActionBusy(row.goal.id),
              disabled: isGoalActionBusy(row.goal.id),
              onClick: () => archiveGoal(row.goal),
            },
            () => t("savingsGoals.actions.archive"),
          ),
          h(
            NButton,
            {
              size: "tiny",
              quaternary: true,
              type: "error",
              "data-testid": "savings-goal-delete",
              loading: isGoalActionBusy(row.goal.id),
              disabled: isGoalActionBusy(row.goal.id),
              onClick: () => confirmDelete(row.goal),
            },
            () => t("savingsGoals.actions.delete"),
          ),
        ]),
    },
  ];
});

const archivedColumns = computed<DataTableColumns<SavingsGoalProgress>>(() => {
  if (isMobileTier.value) {
    return [
      {
        title: () => t("savingsGoals.columns.name"),
        key: "goal",
        minWidth: 130,
        render: (row) =>
          h("div", { style: MOBILE_CELL_STYLE }, [
            h("div", { style: "display: flex; align-items: center; gap: 6px; flex-wrap: wrap;" }, [
              h(NText, { strong: true }, () => row.goal.name),
              renderStatusCell(row, false),
            ]),
            renderAccountsCell(row, true),
          ]),
      },
      {
        title: () => t("savingsGoals.columns.saved"),
        key: "saved_cents",
        width: 112,
        align: "right",
        className: "tabular-nums",
        render: (row) =>
          h("div", { style: MOBILE_CELL_STYLE }, [
            renderSavedCell(row),
            h(
              "div",
              { style: MOBILE_SUB_STYLE },
              `${t("savingsGoals.columns.target")} ${formatAmount(row.goal.target_amount_cents, currencyOf(row))}`,
            ),
          ]),
      },
      {
        title: () => t("savingsGoals.columns.actions"),
        key: "archived-actions",
        width: 64,
        render: (row) =>
          mobileActionButton(archivedMobileMenuOptions(row.goal), (key) =>
            handleArchivedMobileAction(key, row.goal),
          ),
      },
    ];
  }

  return [
    {
      title: () => t("savingsGoals.columns.name"),
      key: "goal",
      width: 170,
      render: (row) => row.goal.name,
    },
    {
      title: () => t("savingsGoals.columns.accounts"),
      key: "accounts",
      width: 200,
      render: (row) => renderAccountsCell(row, true),
    },
    {
      title: () => t("savingsGoals.columns.target"),
      key: "target_amount_cents",
      width: 130,
      align: "right",
      className: "tabular-nums",
      render: (row) => formatAmount(row.goal.target_amount_cents, currencyOf(row)),
    },
    {
      title: () => t("savingsGoals.columns.saved"),
      key: "saved_cents",
      width: 130,
      align: "right",
      className: "tabular-nums",
      render: (row) => renderSavedCell(row),
    },
    {
      title: () => t("savingsGoals.columns.deadline"),
      key: "deadline",
      width: 110,
      render: (row) => row.goal.deadline ?? "—",
    },
    {
      title: () => t("savingsGoals.columns.status"),
      key: "status",
      width: 110,
      render: (row) => renderStatusCell(row, false),
    },
    {
      title: () => t("savingsGoals.columns.actions"),
      key: "archived-actions",
      width: 150,
      render: (row) =>
        h(NSpace, { size: 2 }, () => [
          h(
            NButton,
            {
              size: "tiny",
              quaternary: true,
              type: "primary",
              "data-testid": "savings-goal-unarchive",
              loading: isGoalActionBusy(row.goal.id),
              disabled: isGoalActionBusy(row.goal.id),
              onClick: () => unarchiveGoal(row.goal),
            },
            () => t("savingsGoals.actions.unarchive"),
          ),
          h(
            NButton,
            {
              size: "tiny",
              quaternary: true,
              type: "error",
              "data-testid": "savings-goal-delete",
              loading: isGoalActionBusy(row.goal.id),
              disabled: isGoalActionBusy(row.goal.id),
              onClick: () => confirmDelete(row.goal),
            },
            () => t("savingsGoals.actions.delete"),
          ),
        ]),
    },
  ];
});
const archivedTableScrollX = computed(() => sumFixedColumnWidths(archivedColumns.value));

const tableScrollX = computed(() => sumFixedColumnWidths(columns.value));
const archivedExpanded = ref(false);
const archivedChevronStyle = computed(() => ({
  transition: "transform 0.2s",
  transform: archivedExpanded.value ? "rotate(0deg)" : "rotate(-90deg)",
}));
const archivedTitleWithCount = computed(
  () => `${t("savingsGoals.archivedTitle")} (${savingsGoalsStore.archivedGoals.length})`,
);
const guideModalOpen = ref(false);
const lastCreatedGoalName = ref<string | null>(null);
const hasAnyGoal = computed(() => savingsGoalsStore.goals.length > 0);
const showScheduledShortcut = computed(() => !featureToggles.isFeatureClosed("scheduled"));

const activeSummary = computed(() => {
  const rows = savingsGoalsStore.activeGoals;
  if (rows.length === 0) return null;
  const savedCents = rows.reduce((sum, row) => sum + row.saved_cents, 0);
  const targetCents = rows.reduce((sum, row) => sum + row.goal.target_amount_cents, 0);
  const remainingCents = rows.reduce((sum, row) => sum + row.remaining_cents, 0);
  return {
    count: rows.length,
    savedCents,
    targetCents,
    remainingCents,
    percent: targetCents > 0 ? Math.round((savedCents / targetCents) * 100) : 0,
    currency: currencyOf(rows[0]),
  };
});

const capabilityTags = computed(() => [
  t("savingsGoals.empty.capabilities.multiAccount"),
  t("savingsGoals.empty.capabilities.balanceProgress"),
  t("savingsGoals.empty.capabilities.paceProjection"),
]);

const guideSteps = computed(() => {
  const steps = [
    {
      title: t("savingsGoals.empty.steps.create"),
      hint: t("savingsGoals.empty.steps.createHint"),
      badge: t("savingsGoals.empty.stepRequired"),
      badgeType: "info" as const,
      icon: FlagOutline,
    },
    {
      title: t("savingsGoals.empty.steps.deposit"),
      hint: t("savingsGoals.empty.steps.depositHint"),
      badge: t("savingsGoals.empty.stepSecond"),
      badgeType: "default" as const,
      icon: SwapHorizontalOutline,
    },
  ];
  if (showScheduledShortcut.value) {
    steps.push({
      title: t("savingsGoals.empty.steps.pace"),
      hint: t("savingsGoals.empty.steps.paceHint"),
      badge: t("savingsGoals.empty.stepOptional"),
      badgeType: "default" as const,
      icon: RepeatOutline,
    });
  }
  return steps;
});

const guideRules = computed(() => [
  {
    key: "realAccount",
    text: t("savingsGoals.empty.rules.realAccount"),
    icon: WalletOutline,
  },
  {
    key: "budgetIsolation",
    text: t("savingsGoals.empty.rules.budgetIsolation"),
    icon: CheckmarkCircleOutline,
  },
  {
    key: "noAutoPause",
    text: t("savingsGoals.empty.rules.noAutoPause"),
    icon: TimeOutline,
  },
  {
    key: "deleteGuard",
    text: t("savingsGoals.empty.rules.deleteGuard"),
    icon: ShieldCheckmarkOutline,
  },
]);

function onGoalCreated(payload: { id: string; name: string }) {
  lastCreatedGoalName.value = payload.name;
}

function goToTransactions() {
  void router?.push({ name: "transactions" });
}

function goToScheduledTransfers() {
  if (!showScheduledShortcut.value) return;
  if (sidebarOrder.isViewContained("scheduled")) {
    void router?.push({
      name: "bookkeeping-more",
      query: { tab: "scheduled", scheduledTab: "transfers" },
    });
    return;
  }
  void router?.push({ name: "scheduled", query: { tab: "transfers" } });
}

const focusedGoalId = ref<string | null>(null);

const focusParam = useFocusParam({
  query: () => route?.query ?? {},
  onFocus: (entityId) => {
    focusedGoalId.value = entityId;
  },
});

function goalRowProps(row: SavingsGoalProgress) {
  return {
    "data-goal-id": row.goal.id,
    class:
      row.goal.id === focusedGoalId.value
        ? `${goalRowFocused} savings-goal-row-focused`
        : undefined,
  };
}

watch(
  () => route?.query?.focus,
  (value) => {
    if (typeof value === "string" && value !== "") {
      focusedGoalId.value = value;
      void scrollToFocusedGoal();
    }
  },
);

function escapeAttrValue(value: string): string {
  return typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(value) : value;
}

async function scrollToFocusedGoal() {
  const goalId = focusedGoalId.value;
  if (!goalId) return;
  await nextTick();
  const el = document.querySelector(`[data-goal-id="${escapeAttrValue(goalId)}"]`);
  if (el && typeof (el as HTMLElement).scrollIntoView === "function") {
    (el as HTMLElement).scrollIntoView({ block: "center" });
  }
}

function retryLoad() {
  void savingsGoalsStore
    .refresh()
    .catch(() => {})
    .finally(() => void scrollToFocusedGoal());
}

onMounted(() => {
  focusParam.consume();
  if (focusedGoalId.value === null) {
    const legacyGoal = route?.query?.goal;
    if (typeof legacyGoal === "string" && legacyGoal !== "") {
      focusedGoalId.value = legacyGoal;
    }
  }
  retryLoad();
  const q = route?.query;
  if (q?.create === "1") {
    const rawName = typeof q.name === "string" ? q.name : undefined;
    const rawTarget = typeof q.targetCents === "string" ? Number(q.targetCents) : NaN;
    const targetAmountCents =
      Number.isFinite(rawTarget) && rawTarget > 0 ? Math.round(rawTarget) : undefined;
    openFormIntent({
      mode: "create",
      prefill: { name: rawName, targetAmountCents },
    });
    const nextQuery = { ...route.query };
    delete nextQuery.create;
    delete nextQuery.name;
    delete nextQuery.targetCents;
    void router?.replace({ query: nextQuery });
  }
});
</script>

<template>
  <NSpace vertical :size="16">
    <NAlert
      v-if="lastCreatedGoalName !== null"
      type="success"
      closable
      :title="t('savingsGoals.nextSteps.createdTitle', { name: lastCreatedGoalName })"
      data-testid="savings-goal-created-next-steps"
      @close="lastCreatedGoalName = null"
    >
      <NSpace vertical :size="8">
        <span>{{ t("savingsGoals.nextSteps.createdBody") }}</span>
        <NSpace :size="8" :wrap="true">
          <NButton
            size="small"
            type="primary"
            ghost
            data-testid="savings-goal-next-transactions"
            @click="goToTransactions"
          >
            {{ t("savingsGoals.actions.goToTransactions") }}
          </NButton>
          <NButton
            v-if="showScheduledShortcut"
            size="small"
            data-testid="savings-goal-next-scheduled"
            @click="goToScheduledTransfers"
          >
            {{ t("savingsGoals.actions.goToScheduledTransfers") }}
          </NButton>
        </NSpace>
      </NSpace>
    </NAlert>

    <NSpin :show="savingsGoalsStore.status === 'loading' && !hasAnyGoal">
      <div
        v-if="!hasAnyGoal && savingsGoalsStore.status === 'error'"
        data-testid="savings-goal-load-error"
      >
        <NAlert type="warning" :bordered="false">
          <NSpace align="center" :size="8">
            <span>{{ savingsGoalsStore.error }}</span>
            <NButton
              size="tiny"
              quaternary
              type="warning"
              data-testid="savings-goal-retry"
              @click="retryLoad"
            >
              {{ t("common.retry") }}
            </NButton>
          </NSpace>
        </NAlert>
      </div>

      <div
        v-else-if="!hasAnyGoal && savingsGoalsStore.status !== 'loading'"
        :class="emptyGuideContainer"
        data-testid="savings-goal-empty-guide"
      >
        <div :class="emptyHero">
          <div :class="emptyTitle">
            <NIcon :size="24"><FlagOutline /></NIcon>
            <span>{{ t("savingsGoals.empty.title") }}</span>
          </div>
          <div :class="emptySubtitle">{{ t("savingsGoals.empty.subtitle") }}</div>
          <div :class="capabilityTagRow">
            <NTag v-for="tag in capabilityTags" :key="tag" size="small" :bordered="false">
              {{ tag }}
            </NTag>
          </div>
        </div>

        <div :class="isMobileTier ? emptyCardsMobile : emptyCardsDesktop">
          <div :class="emptyCard" data-testid="savings-goal-empty-steps">
            <div :class="emptyCardTitle">{{ t("savingsGoals.empty.stepsTitle") }}</div>
            <ul :class="emptyItemList">
              <li v-for="step in guideSteps" :key="step.title" :class="emptyItemRow">
                <NIcon :size="18"><component :is="step.icon" /></NIcon>
                <div :class="emptyItemText">
                  <NText strong>{{ step.title }}</NText>
                  <span :class="emptyItemHint">{{ step.hint }}</span>
                </div>
                <NTag size="small" :bordered="false" :type="step.badgeType">
                  {{ step.badge }}
                </NTag>
              </li>
            </ul>
            <NText depth="3">{{ t("savingsGoals.empty.whereNote") }}</NText>
            <div :class="noticeText">{{ t("savingsGoals.empty.accountTip") }}</div>
          </div>

          <div :class="emptyCard" data-testid="savings-goal-empty-rules">
            <div :class="emptyCardTitle">{{ t("savingsGoals.empty.rulesTitle") }}</div>
            <ul :class="emptyItemList">
              <li v-for="rule in guideRules" :key="rule.key" :class="emptyItemRow">
                <NIcon :size="18"><component :is="rule.icon" /></NIcon>
                <div :class="emptyItemText">
                  <NText>{{ rule.text }}</NText>
                </div>
              </li>
            </ul>
          </div>
        </div>

        <div :class="emptyActions">
          <NButton
            type="primary"
            :class="isMobileTier ? 'touch-hit-area' : undefined"
            data-testid="savings-goal-new"
            @click="openCreate"
          >
            {{ t("savingsGoals.newButton") }}
          </NButton>
          <NButton
            :class="isMobileTier ? 'touch-hit-area' : undefined"
            data-testid="savings-goal-empty-guide-btn"
            @click="guideModalOpen = true"
          >
            {{ t("savingsGoals.actions.howItWorks") }}
          </NButton>
        </div>

        <div :class="emptyFooterNote" data-testid="savings-goal-empty-footer-note">
          <NText depth="3">{{ t("savingsGoals.empty.footerNote1") }}</NText>
          <NText depth="3">{{ t("savingsGoals.empty.footerNote2") }}</NText>
        </div>
      </div>

      <NSpace v-else vertical :size="16">
        <div v-if="activeSummary" :class="summaryGrid" data-testid="savings-goal-summary">
          <NCard size="small">
            <NText depth="3" :class="summaryLabel">{{
              t("savingsGoals.summary.inProgress")
            }}</NText>
            <div :class="summaryValue" data-testid="savings-goal-summary-count">
              {{ activeSummary.count }}
            </div>
          </NCard>
          <NCard size="small">
            <NText depth="3" :class="summaryLabel">{{
              t("savingsGoals.summary.totalSaved")
            }}</NText>
            <div :class="summaryValue" data-testid="savings-goal-summary-saved">
              {{ formatAmount(activeSummary.savedCents, activeSummary.currency) }}
            </div>
          </NCard>
          <NCard size="small">
            <NText depth="3" :class="summaryLabel">{{
              t("savingsGoals.summary.totalTarget")
            }}</NText>
            <div :class="summaryValue" data-testid="savings-goal-summary-target">
              {{ formatAmount(activeSummary.targetCents, activeSummary.currency) }}
            </div>
          </NCard>
          <NCard size="small">
            <NText depth="3" :class="summaryLabel">{{
              t("savingsGoals.summary.totalRemaining")
            }}</NText>
            <div :class="summaryValue" data-testid="savings-goal-summary-remaining">
              {{ formatAmount(activeSummary.remainingCents, activeSummary.currency) }}
            </div>
          </NCard>
          <NCard size="small">
            <NText depth="3" :class="summaryLabel">{{
              t("savingsGoals.summary.overallProgress")
            }}</NText>
            <div :class="summaryValue" data-testid="savings-goal-summary-percent">
              {{ formatPercentValue(activeSummary.percent) }}
            </div>
          </NCard>
        </div>
        <NSpace :size="8" :wrap="true" data-testid="savings-goal-shortcuts">
          <NButton
            size="small"
            quaternary
            type="primary"
            data-testid="savings-goal-shortcut-transactions"
            @click="goToTransactions"
          >
            {{ t("savingsGoals.actions.goToTransactions") }}
          </NButton>
          <NButton
            v-if="showScheduledShortcut"
            size="small"
            quaternary
            data-testid="savings-goal-shortcut-scheduled"
            @click="goToScheduledTransfers"
          >
            {{ t("savingsGoals.actions.goToScheduledTransfers") }}
          </NButton>
        </NSpace>
        <NCard :title="t('savingsGoals.inProgressTitle')" size="small">
          <template #header-extra>
            <NSpace :size="8">
              <NButton
                :class="isMobileTier ? 'touch-hit-area' : undefined"
                data-testid="savings-goal-guide-btn"
                @click="guideModalOpen = true"
              >
                {{ t("savingsGoals.actions.howItWorks") }}
              </NButton>
              <NButton
                type="primary"
                :class="isMobileTier ? 'touch-hit-area' : undefined"
                data-testid="savings-goal-new"
                @click="openCreate"
              >
                {{ t("savingsGoals.newButton") }}
              </NButton>
            </NSpace>
          </template>
          <NAlert
            v-if="savingsGoalsStore.status === 'error'"
            type="warning"
            :bordered="false"
            style="margin-bottom: 12px"
            data-testid="savings-goal-load-error"
          >
            <NSpace align="center" :size="8">
              <span>{{ savingsGoalsStore.error }}</span>
              <NButton
                size="tiny"
                quaternary
                type="warning"
                data-testid="savings-goal-retry"
                @click="retryLoad"
              >
                {{ t("common.retry") }}
              </NButton>
            </NSpace>
          </NAlert>
          <NDataTable
            :ref="mainTableFadeTarget"
            :class="[H_OVERFLOW_HOST_CLASS, mainTableFadeClass]"
            :columns="columns"
            :data="savingsGoalsStore.activeGoals"
            :bordered="false"
            size="small"
            :scroll-x="tableScrollX"
            :row-props="goalRowProps"
          >
            <template #empty>
              <span data-testid="savings-goal-active-empty">{{
                t("savingsGoals.activeEmpty")
              }}</span>
            </template>
          </NDataTable>
        </NCard>

        <NCard
          v-if="savingsGoalsStore.archivedGoals.length > 0"
          size="small"
          data-testid="savings-goal-archived-card"
        >
          <template #header>
            <NSpace align="center" :size="4" :wrap="false">
              <NButton
                quaternary
                size="small"
                data-testid="savings-goal-archived-toggle"
                :aria-expanded="archivedExpanded"
                :aria-label="
                  archivedExpanded
                    ? t('savingsGoals.archivedCollapse')
                    : t('savingsGoals.archivedExpand')
                "
                :class="isMobileTier ? 'touch-hit-area' : undefined"
                @click="archivedExpanded = !archivedExpanded"
              >
                <NIcon :style="archivedChevronStyle"><ChevronDown /></NIcon>
                <span style="margin-left: 4px">{{ archivedTitleWithCount }}</span>
              </NButton>
              <InfoTip
                :text="t('savingsGoals.archivedTip')"
                :aria-label="t('savingsGoals.archivedTipAria')"
                test-id="savings-goal-archived-tip"
              />
            </NSpace>
          </template>
          <NDataTable
            v-if="archivedExpanded"
            :ref="archivedTableFadeTarget"
            :class="[H_OVERFLOW_HOST_CLASS, archivedTableFadeClass]"
            :columns="archivedColumns"
            :data="savingsGoalsStore.archivedGoals"
            :bordered="false"
            size="small"
            :scroll-x="archivedTableScrollX"
            :row-props="goalRowProps"
          />
        </NCard>
      </NSpace>
    </NSpin>

    <SavingsGoalFormModal
      :key="formSeq"
      :show="formIntent !== null"
      :editing="editingGoal"
      :prefill="createPrefill"
      @created="onGoalCreated"
      @update:show="(v: boolean) => (v ? undefined : closeForm())"
    />

    <SavingsGoalGuideModal
      v-model:show="guideModalOpen"
      :show-scheduled-shortcut="showScheduledShortcut"
      @go-to-transactions="goToTransactions"
      @go-to-scheduled-transfers="goToScheduledTransfers"
    />
  </NSpace>
</template>
