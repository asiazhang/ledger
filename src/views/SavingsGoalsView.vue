<script setup lang="ts">
import { computed, h, onMounted, ref } from "vue";
import { useRoute } from "vue-router";
import {
  NButton,
  NCard,
  NDataTable,
  NProgress,
  NSpace,
  NTag,
  NText,
  useMessage,
  type DataTableColumns,
} from "naive-ui";
import { formatAmount } from "@ledger/money";
import { t } from "@ledger/i18n";
import { useLoadable } from "@ledger/loadable";
import SavingsGoalFormModal from "@/savings-goal/SavingsGoalFormModal.vue";
import { H_OVERFLOW_HOST_CLASS } from "@/components/h-scroll-hint.css.ts";
import { useHOverflowFade } from "@/composables/useHOverflowFade";
import { withInfoTipTitle } from "@/components/info-tip-title";
import { useModalIntent } from "@ledger/modal-intent";
import { useWindowTier } from "@ledger/window-tier";
import { useAppDialog } from "@/composables/useAppDialog";
import { useSavingsGoalsStore } from "@/savings-goal/savingsGoals";
import { useReferenceStore } from "@/stores/reference";
import { sumFixedColumnWidths } from "@ledger/utils/table";
import { todayStr } from "@ledger/utils/date";
import type { SavingsGoal, SavingsGoalProgress } from "@ledger/types";
const savingsGoalsStore = useSavingsGoalsStore();
const reference = useReferenceStore();
const message = useMessage();
const dialog = useAppDialog();
const route = useRoute();

const { setHost: mainTableFadeTarget, fadeClass: mainTableFadeClass } = useHOverflowFade();
const { setHost: archivedTableFadeTarget, fadeClass: archivedTableFadeClass } = useHOverflowFade();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

function currencyOf(row: SavingsGoalProgress) {
  return reference.getCurrency(row.currency_code);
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
      percentage: Math.max(0, Math.min(100, percent)),
      status: row.achieved ? "success" : "default",
      showIndicator: false,
      "data-testid": "savings-goal-saved-progress",
    }),
    h(
      "span",
      { style: "font-size: 12px;", "data-testid": "savings-goal-saved-percent" },
      `${percent}%`,
    ),
  ]);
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
        {
          class: "savings-goal-plan-hint",
          "data-testid": "savings-goal-plan-hint",
        },
        t("savingsGoals.achievedPlanHint"),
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

const actionTarget = ref<SavingsGoal | null>(null);

const archiveRun = useLoadable(async () => {
  const goal = actionTarget.value;
  if (goal) await savingsGoalsStore.archive(goal.id);
});

const unarchiveRun = useLoadable(async () => {
  const goal = actionTarget.value;
  if (goal) await savingsGoalsStore.unarchive(goal.id);
});

const deleteRun = useLoadable(async () => {
  const goal = actionTarget.value;
  if (goal) await savingsGoalsStore.remove(goal.id);
});

async function archiveGoal(goal: SavingsGoal) {
  actionTarget.value = goal;
  if ((await archiveRun.run()) !== null) message.success(t("savingsGoals.msg.archived"));
}

async function unarchiveGoal(goal: SavingsGoal) {
  actionTarget.value = goal;
  if ((await unarchiveRun.run()) !== null) message.success(t("savingsGoals.msg.unarchived"));
}

function confirmDelete(goal: SavingsGoal) {
  dialog.warning({
    title: t("savingsGoals.msg.deleteConfirmTitle"),
    content: t("savingsGoals.msg.deleteConfirmContent", { name: goal.name }),
    positiveText: t("savingsGoals.actions.delete"),
    negativeText: t("savingsGoals.form.cancel"),
    maskClosable: false,
    onPositiveClick: async () => {
      actionTarget.value = goal;
      if ((await deleteRun.run()) !== null) message.success(t("savingsGoals.msg.deleted"));
    },
  });
}
const columns: DataTableColumns<SavingsGoalProgress> = [
  {
    title: () => t("savingsGoals.columns.name"),
    key: "goal",
    width: 170,
    render: (row) => row.goal.name,
  },
  {
    title: () => t("savingsGoals.columns.target"),
    key: "target_amount_cents",
    width: 130,
    render: (row) => formatAmount(row.goal.target_amount_cents, currencyOf(row)),
  },
  {
    title: () => t("savingsGoals.columns.saved"),
    key: "saved_cents",
    width: 130,
    render: (row) => renderSavedCell(row),
  },
  {
    title: () => t("savingsGoals.columns.remaining"),
    key: "remaining_cents",
    width: 130,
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
      const lines: { text: string; tone?: "success" | "error" }[] = [];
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
            lines.push({ text: t("savingsGoals.projection.setupGuide") });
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
            lines.push({ text: t("savingsGoals.projection.requiredGuide") });
          }
        } else {
          lines.push({ text: t("savingsGoals.projection.deadlinePassed") });
        }
      }
      return h(
        "div",
        { class: "savings-goal-projection", "data-testid": "savings-goal-projection" },
        lines.map((line) =>
          h("div", line.tone ? [h(NText, { type: line.tone }, () => line.text)] : line.text),
        ),
      );
    },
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
    width: 150,
    render: (row) => renderStatusCell(row, true),
  },
  {
    title: () => t("savingsGoals.columns.actions"),
    key: "actions",
    width: 130,
    render: (row) =>
      h(NSpace, { size: 2 }, () => [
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
            onClick: () => confirmDelete(row.goal),
          },
          () => t("savingsGoals.actions.delete"),
        ),
      ]),
  },
];

const archivedColumns: DataTableColumns<SavingsGoalProgress> = [
  {
    title: () => t("savingsGoals.columns.name"),
    key: "goal",
    width: 170,
    render: (row) => row.goal.name,
  },
  {
    title: () => t("savingsGoals.columns.target"),
    key: "target_amount_cents",
    width: 130,
    render: (row) => formatAmount(row.goal.target_amount_cents, currencyOf(row)),
  },
  {
    title: () => t("savingsGoals.columns.saved"),
    key: "saved_cents",
    width: 130,
    render: (row) => renderSavedCell(row),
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
            onClick: () => confirmDelete(row.goal),
          },
          () => t("savingsGoals.actions.delete"),
        ),
      ]),
  },
];
const archivedTableScrollX = sumFixedColumnWidths(archivedColumns);

const tableScrollX = sumFixedColumnWidths(columns);
const listTitle = computed(() => t("savingsGoals.listTitle"));

onMounted(() => {
  void savingsGoalsStore.refresh().catch(() => {});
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
  }
});
</script>

<template>
  <NSpace vertical :size="16">
    <NCard :title="listTitle" size="small">
      <template #header-extra>
        <NButton type="primary" data-testid="savings-goal-new" @click="openCreate">
          {{ t("savingsGoals.newButton") }}
        </NButton>
      </template>
      <NDataTable
        :ref="mainTableFadeTarget"
        :class="[H_OVERFLOW_HOST_CLASS, mainTableFadeClass]"
        :columns="columns"
        :data="savingsGoalsStore.activeGoals"
        :bordered="false"
        size="small"
        :scroll-x="isMobileTier ? tableScrollX : undefined"
      >
        <template #empty>
          <span data-testid="savings-goal-empty-guide">{{ t("savingsGoals.emptyGuide") }}</span>
        </template>
      </NDataTable>
    </NCard>

    <!-- 归档列表（issue #1754）：归档可查——历史与流水保留；取消归档恢复，
         删除受余额守卫（非零拒绝引导先转出，为零级联软删专属账户）。 -->
    <NCard
      v-if="savingsGoalsStore.archivedGoals.length > 0"
      :title="t('savingsGoals.archivedTitle')"
      size="small"
    >
      <NDataTable
        :ref="archivedTableFadeTarget"
        :class="[H_OVERFLOW_HOST_CLASS, archivedTableFadeClass]"
        :columns="archivedColumns"
        :data="savingsGoalsStore.archivedGoals"
        :bordered="false"
        size="small"
        :scroll-x="isMobileTier ? archivedTableScrollX : undefined"
      >
        <template #empty>
          <span data-testid="savings-goal-archived-empty">{{
            t("savingsGoals.archivedEmpty")
          }}</span>
        </template>
      </NDataTable>
    </NCard>

    <!-- 新建弹窗：显示由「意图非空」派生（无独立 show 布尔），关闭（✕ / ESC /
         取消 / 保存成功）统一经工厂清回 null 终态；序号作 key 强制重建（ADR-0072）。 -->
    <SavingsGoalFormModal
      :key="formSeq"
      :show="formIntent !== null"
      :editing="editingGoal"
      :prefill="createPrefill"
      @update:show="(v: boolean) => (v ? undefined : closeForm())"
    />
  </NSpace>
</template>
