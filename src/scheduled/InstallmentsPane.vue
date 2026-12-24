<script setup lang="ts">
import { computed, h, onMounted, ref } from "vue";
import { t } from "@ledger/i18n";
import {
  NAlert,
  NCard,
  NButton,
  NButtonGroup,
  NDataTable,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NSpace,
  NProgress,
  NText,
  useMessage,
  useThemeVars,
  type DataTableColumns,
} from "naive-ui";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import AppTreeSelect from "@ledger/ui-kit/AppTreeSelect.vue";
import { centsToYuan, formatAmount } from "@ledger/money";
import { installmentSchedule } from "@ledger/utils/installment";
import type { ScheduledTransactionOccurrence } from "@ledger/types";
import { useReferenceStore } from "@/stores/reference";
import { useModalIntent } from "@ledger/modal-intent";
import { useWindowTier } from "@ledger/window-tier";
import { useScheduledPlanForm } from "@/scheduled/useScheduledPlanForm";
import {
  earliestPendingOccurrence,
  scheduledRecurrenceLabel,
  scheduledRecurrenceUnitOptions,
  useScheduledPlanList,
  type ScheduledPlanRow,
} from "@ledger/scheduled-plan-list";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import PlanRowActions from "@/scheduled/PlanRowActions.vue";
import PlanDetailModal from "@/scheduled/PlanDetailModal.vue";
import { MOBILE_CELL_STYLE, MOBILE_SUB_STYLE, mobileSubLine } from "@/components/mobile-cells";
import { usePlanFocusLanding } from "@/scheduled/usePlanFocusLanding";
import { scheduledStatusLabel } from "@ledger/utils/scheduled";
import { sumFixedColumnWidths } from "@ledger/utils/table";
import { SCHEDULED_PANE_CARD_CLASS } from "@/scheduled/scheduled-pane-card.css";
import { H_OVERFLOW_HOST_CLASS } from "@/components/h-scroll-hint.css.ts";
import { useHOverflowFade } from "@/composables/useHOverflowFade";
import { useInputMode } from "@/composables/useInputMode";
import { useAppStore } from "@/stores/app";
import { accentColor } from "@ledger/theme/overrides";
import { renderPlanNoteCell } from "@/scheduled/failedBadge";
import ScheduledStatusTag from "@/scheduled/ScheduledStatusTag.vue";
import {
  isNextOverdue,
  nextChargeText as buildNextChargeText,
  renderNextChargeCell,
  type NextChargeCellOptions,
} from "@/scheduled/nextChargeCell";

const reference = useReferenceStore();
const message = useMessage();
const themeVars = useThemeVars();

const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");
const { setHost: tableFadeTarget, fadeClass: tableFadeClass } = useHOverflowFade();
const inputMode = useInputMode();
const isTouch = computed(() => inputMode.value === "touch");
const appStore = useAppStore();

interface InstallmentExt {
  completedCount: number;
  completedAmountCents: number;
  next: ScheduledTransactionOccurrence | null;
}
type InstallmentRow = ScheduledPlanRow<InstallmentExt>;

const planDetailRef = ref<InstanceType<typeof PlanDetailModal> | null>(null);

const list = useScheduledPlanList<InstallmentExt>({
  kind: "installment",
  expandDetail: (_plan, detail) => ({
    completedCount: detail?.completed_occurrences ?? 0,
    completedAmountCents: detail?.completed_amount_cents ?? 0,
    next: detail ? earliestPendingOccurrence(detail) : null,
  }),
  cancelConfirmText: () => t("scheduled.pane.installmentCancelConfirm"),
  onOpenDetail: (row) => void planDetailRef.value?.open(row.plan.core.id),
  onDuplicate: (row) => openDuplicate(row),
});
const { loading, error: listError, statusFilter, statusFilterOptions, filteredRows } = list;

async function onDetailChanged() {
  await list.load();
}

interface InstallmentCreateIntent {
  type: "create";
  duplicate?: boolean;
}

const {
  intent: createIntent,
  open: openCreateIntent,
  close: closeCreateIntent,
} = useModalIntent<InstallmentCreateIntent>();

const periods = ref<number | null>(null);

const form = useScheduledPlanForm({
  onSubmitted: () => {
    closeCreate();
    void list.load();
  },
});

function resetCreateDraft() {
  form.reset();
  periods.value = null;
}

function openNewCreate() {
  resetCreateDraft();
  openCreateIntent({ type: "create" });
}

function closeCreate() {
  closeCreateIntent();
  resetCreateDraft();
}
const {
  note,
  amountText: totalYuan,
  amountStatus,
  amountCents,
  markAmountBlurred,
  markSaveAttempted,
  resolveAmountInput,
  accountError,
  hasFieldError,
  submitting,
  accountId,
  categoryId,
  merchantRef,
  currencyCode,
  recurrenceType,
  recurrenceInterval,
  recurrenceExample,
  startDate,
  accountOptions,
  currencyOptions,
  categoryTreeOptions,
  merchantOptions,
} = form;

const recurrenceOptions = computed(scheduledRecurrenceUnitOptions);

const schedule = computed(() => {
  const totalCents = amountCents.value;
  if (totalCents === null || periods.value === null || periods.value < 1) return null;
  try {
    return installmentSchedule(totalCents, periods.value);
  } catch {
    return null;
  }
});

const previewText = computed(() => {
  const s = schedule.value;
  if (!s) return t("scheduled.preview.autoHint");
  const currency = reference.getCurrency(currencyCode.value);
  const per = formatAmount(s.perPeriodCents, currency);
  if (s.lastPeriodCents === s.perPeriodCents)
    return t("scheduled.preview.perPeriod", { amount: per });
  return t("scheduled.preview.withLast", {
    per,
    last: formatAmount(s.lastPeriodCents, currency),
  });
});

async function create() {
  if (submitting.value) return;
  resolveAmountInput();
  markSaveAttempted();
  if (hasFieldError.value) return;
  const totalCents = amountCents.value;
  if (totalCents === null || totalCents <= 0) {
    message.warning(t("scheduled.form.totalPositive"));
    return;
  }
  const totalOccurrences = periods.value;
  if (totalOccurrences === null || totalOccurrences < 1) {
    message.warning(t("scheduled.form.periodsMin"));
    return;
  }
  if (totalCents < totalOccurrences) {
    message.warning(t("scheduled.form.totalBelowPeriods"));
    return;
  }
  const s = installmentSchedule(totalCents, totalOccurrences);
  await form.submitCreate({
    kind: "installment",
    amountCents: s.perPeriodCents,
    specific: { total_amount_cents: totalCents, total_occurrences: totalOccurrences },
  });
}

function openDuplicate(row: InstallmentRow) {
  form.prefillFromPlan(row.plan);
  totalYuan.value = String(
    centsToYuan(
      row.plan.total_amount_cents ?? row.plan.core.amount_cents,
      reference.getCurrency(row.plan.core.currency_code),
    ),
  );
  periods.value = row.plan.total_occurrences;
  openCreateIntent({ type: "create", duplicate: true });
}

function statusLabel(status: string): string {
  return scheduledStatusLabel(status);
}

function merchantName(row: InstallmentRow): string {
  const m = row.plan.merchant_id ? reference.merchantMap.get(row.plan.merchant_id) : undefined;
  return m?.name ?? "—";
}

function accountName(row: InstallmentRow): string {
  return reference.accountMap.get(row.plan.core.account_id)?.name ?? row.plan.core.account_id;
}

function progressText(row: InstallmentRow): string {
  const currency = reference.getCurrency(row.plan.core.currency_code);
  return row.detailFailed
    ? t("scheduled.list.loadFailed")
    : t("scheduled.progress.executed", {
        paid: formatAmount(row.ext.completedAmountCents, currency),
        total: formatAmount(row.plan.total_amount_cents ?? 0, currency),
        count: row.ext.completedCount,
        occurrences: row.plan.total_occurrences ?? 0,
      });
}

function progressColor(row: InstallmentRow): string {
  return progressPercentage(row) >= 100
    ? themeVars.value.successColor
    : accentColor(appStore.theme).base;
}

function progressPercentage(row: InstallmentRow): number {
  const total = row.plan.total_occurrences ?? 0;
  if (total <= 0) return 0;
  return Math.min(100, (row.ext.completedCount / total) * 100);
}

function nextInstallmentOptions(row: InstallmentRow): NextChargeCellOptions {
  const currency = reference.getCurrency(row.plan.core.currency_code);
  return {
    testId: `next-installment-${row.plan.core.id}`,
    next: row.ext.next,
    detailFailed: row.detailFailed,
    errorColor: themeVars.value.errorColor,
    formatAmount: (cents) => formatAmount(cents, currency),
  };
}

const columns = computed<DataTableColumns<InstallmentRow>>(() => {
  if (isMobileTier.value) {
    return [
      {
        title: t("scheduled.column.note"),
        key: "note",
        minWidth: 150,
        render: (row) =>
          h("div", { style: MOBILE_CELL_STYLE }, [
            renderPlanNoteCell(
              row.plan.core.note,
              row.plan.core.id,
              row.plan.failed_occurrences,
              true,
            ),
            h(
              "span",
              { style: MOBILE_SUB_STYLE },
              mobileSubLine(
                statusLabel(row.plan.core.status),
                scheduledRecurrenceLabel(
                  row.plan.core.recurrence_type,
                  row.plan.core.recurrence_interval,
                ),
                row.plan.core.start_date,
              ),
            ),
            h(
              "span",
              { style: MOBILE_SUB_STYLE },
              mobileSubLine(
                merchantName(row),
                reference.categoryPath(row.plan.core.category_id),
                accountName(row),
              ),
            ),
          ]),
      },
      {
        title: t("scheduled.column.totalAmount"),
        key: "total",
        minWidth: 120,
        sorter: (a, b) => (a.plan.total_amount_cents ?? 0) - (b.plan.total_amount_cents ?? 0),
        render: (row) =>
          h("div", { style: MOBILE_CELL_STYLE }, [
            h(
              "span",
              { class: "tabular-nums" },
              formatAmount(
                row.plan.total_amount_cents ?? 0,
                reference.getCurrency(row.plan.core.currency_code),
              ),
            ),
            h(
              "div",
              { style: MOBILE_SUB_STYLE, "data-testid": `inst-progress-${row.plan.core.id}` },
              [
                row.detailFailed
                  ? null
                  : h(NProgress, {
                      type: "line",
                      percentage: progressPercentage(row),
                      showIndicator: false,
                    }),
                h("span", progressText(row)),
              ],
            ),
            row.ext.next
              ? h(
                  "span",
                  {
                    style: isNextOverdue(row.ext.next)
                      ? `${MOBILE_SUB_STYLE} color: ${themeVars.value.errorColor}; opacity: 1;`
                      : MOBILE_SUB_STYLE,
                    "data-testid": `next-installment-${row.plan.core.id}`,
                  },
                  buildNextChargeText(nextInstallmentOptions(row)),
                )
              : null,
          ]),
      },
      {
        title: t("scheduled.column.actions"),
        key: "actions",
        width: 64,
        render: (row) =>
          h(PlanRowActions, {
            actions: list.rowActions(row),
            rowId: row.plan.core.id,
            mobile: true,
          }),
      },
    ];
  }
  return [
    {
      title: t("scheduled.column.note"),
      key: "note",
      minWidth: 160,
      render: (row) =>
        renderPlanNoteCell(row.plan.core.note, row.plan.core.id, row.plan.failed_occurrences),
    },
    {
      title: t("scheduled.column.merchant"),
      key: "merchant",
      minWidth: 110,
      render: (row) => merchantName(row),
    },
    {
      title: t("scheduled.column.category"),
      key: "category",
      minWidth: 120,
      render: (row) => reference.categoryPath(row.plan.core.category_id) || "—",
    },
    {
      title: t("scheduled.column.account"),
      key: "account",
      minWidth: 110,
      render: (row) => accountName(row),
    },
    {
      title: t("scheduled.column.totalAmount"),
      key: "total",
      width: 110,
      align: "right",
      sorter: (a, b) => (a.plan.total_amount_cents ?? 0) - (b.plan.total_amount_cents ?? 0),
      render: (row) =>
        h(
          "span",
          { class: "tabular-nums" },
          formatAmount(
            row.plan.total_amount_cents ?? 0,
            reference.getCurrency(row.plan.core.currency_code),
          ),
        ),
    },
    {
      title: t("scheduled.column.progress"),
      key: "progress",
      minWidth: 190,
      render: (row) =>
        h("div", { "data-testid": `inst-progress-${row.plan.core.id}` }, [
          row.detailFailed
            ? null
            : h(NProgress, {
                type: "line",
                percentage: progressPercentage(row),
                color: progressColor(row),
                showIndicator: false,
                style: "max-width: 160px",
              }),
          h("span", progressText(row)),
          row.ext.next
            ? h("div", { style: "font-size: 12px; margin-top: 2px;" }, [
                renderNextChargeCell(nextInstallmentOptions(row)),
              ])
            : null,
        ]),
    },

    {
      title: t("scheduled.column.recurrence"),
      key: "recurrence",
      width: 90,
      render: (row) =>
        scheduledRecurrenceLabel(row.plan.core.recurrence_type, row.plan.core.recurrence_interval),
    },
    {
      title: t("scheduled.column.startDate"),
      key: "start_date",
      width: 100,
      sorter: (a, b) => a.plan.core.start_date.localeCompare(b.plan.core.start_date),
      render: (row) => row.plan.core.start_date,
    },
    {
      title: t("scheduled.column.status"),
      key: "status",
      width: 80,
      render: (row) => h(ScheduledStatusTag, { status: row.plan.core.status }),
    },
    {
      title: t("scheduled.column.actions"),
      key: "actions",
      width: 260,
      fixed: "right",
      render: (row) =>
        h(PlanRowActions, {
          actions: list.rowActions(row),
          rowId: row.plan.core.id,
        }),
    },
  ];
});

const tableScrollX = computed(() => sumFixedColumnWidths(columns.value));

const props = defineProps<{ focusPlanId?: string | null }>();

const emit = defineEmits<{ (e: "focusConsumed"): void }>();

usePlanFocusLanding({
  focusPlanId: () => props.focusPlanId,
  openDetail: (id) => void planDetailRef.value?.open(id),
  onConsumed: () => emit("focusConsumed"),
});

onMounted(() => {
  void list.load();
});
</script>

<template>
  <div class="viewport-table-view viewport-gap-16">
    <NCard
      :title="t('scheduled.pane.installmentList')"
      size="small"
      class="viewport-table-card"
      :class="SCHEDULED_PANE_CARD_CLASS"
    >
      <template #header-extra>
        <NSpace :size="12">
          <NButtonGroup size="small">
            <NButton
              v-for="f in statusFilterOptions"
              :key="f.key"
              :type="statusFilter === f.key ? 'primary' : 'default'"
              :data-testid="`filter-${f.key}`"
              :class="isTouch ? 'touch-hit-area' : undefined"
              @click="list.setStatusFilter(f.key)"
            >
              {{ f.label }}
            </NButton>
          </NButtonGroup>
          <NButton
            type="primary"
            size="small"
            :class="isTouch ? 'touch-hit-area' : undefined"
            data-testid="inst-create-open"
            @click="openNewCreate"
          >
            {{ t("scheduled.pane.createInstallment") }}
          </NButton>
        </NSpace>
      </template>
      <NAlert
        v-if="listError"
        type="warning"
        :bordered="false"
        style="margin-bottom: 12px"
        data-testid="inst-list-error"
      >
        <NSpace align="center" :size="8">
          <span>{{ listError }}</span>
          <NButton
            size="tiny"
            quaternary
            type="warning"
            :class="isTouch ? 'touch-hit-area' : undefined"
            data-testid="inst-list-retry"
            @click="list.load"
          >
            {{ t("common.retry") }}
          </NButton>
        </NSpace>
      </NAlert>
      <NDataTable
        :ref="tableFadeTarget"
        :class="[H_OVERFLOW_HOST_CLASS, tableFadeClass]"
        :columns="columns"
        :data="filteredRows"
        :loading="loading"
        :bordered="false"
        size="small"
        :flex-height="!isMobileTier"
        :row-key="(row: InstallmentRow) => row.plan.core.id"
        :scroll-x="tableScrollX"
      />
    </NCard>

    <!-- 新建分期弹窗：总金额 + 期数实时预览；其余字段与订阅表单同款；
         显示由「意图非空」派生（无独立 show 布尔），关闭统一经工厂清回 null 终态 -->
    <AppModal
      :show="createIntent !== null"
      @update:show="(v: boolean) => (v ? undefined : closeCreate())"
      :title="t('scheduled.pane.createInstallment')"
      preset="card"
      display-directive="if"
      card-size="md"
    >
      <NForm :label-placement="isMobileTier ? 'top' : 'left'" :show-feedback="false" size="small">
        <NSpace vertical :size="12">
          <NFormItem :label="t('scheduled.form.totalAmount')" required>
            <NInput
              v-model:value="totalYuan"
              :status="amountStatus"
              data-testid="inst-total"
              :placeholder="t('scheduled.form.totalAmountPlaceholder')"
              :style="isMobileTier ? { width: '100%' } : { width: '160px' }"
              @blur="markAmountBlurred"
            />
            <AppSelect
              :value="currencyCode"
              :disabled="true"
              :options="currencyOptions"
              :style="isMobileTier ? { width: '100%' } : { width: '130px', marginLeft: '8px' }"
            />
          </NFormItem>
          <NFormItem :label="t('scheduled.form.periods')" required>
            <NInputNumber
              v-model:value="periods"
              data-testid="inst-periods"
              :min="1"
              :precision="0"
              :placeholder="t('scheduled.form.periodsPlaceholder')"
              :style="isMobileTier ? { width: '100%' } : { width: '160px' }"
            />
          </NFormItem>
          <NFormItem :label="t('scheduled.form.perPeriod')">
            <NText depth="3" style="font-size: 12px" data-testid="inst-preview">{{
              previewText
            }}</NText>
          </NFormItem>
          <NFormItem :label="t('scheduled.form.note')">
            <NInput
              v-model:value="note"
              data-testid="inst-note"
              :placeholder="t('scheduled.form.installmentNotePlaceholder')"
              :style="isMobileTier ? { width: '100%' } : { width: '280px' }"
            />
          </NFormItem>
          <span v-if="createIntent?.duplicate" data-testid="inst-duplicate-hint">
            <NText depth="3" style="font-size: 12px">
              {{ t("scheduled.form.duplicateNoteHint") }}
            </NText>
          </span>
          <NFormItem
            :label="t('scheduled.form.account')"
            required
            :validation-status="accountError ? 'error' : undefined"
            :feedback="accountError ? t('scheduled.form.selectAccount') : undefined"
            :show-feedback="accountError"
          >
            <PinyinSelect
              v-model:value="accountId"
              :status="accountError ? 'error' : undefined"
              :options="accountOptions"
              :placeholder="t('scheduled.form.accountPlaceholder')"
              :style="isMobileTier ? { width: '100%' } : { width: '200px' }"
              data-testid="inst-account"
            />
          </NFormItem>
          <NFormItem :label="t('scheduled.form.category')">
            <AppTreeSelect
              v-model:value="categoryId"
              :options="categoryTreeOptions"
              :placeholder="t('scheduled.form.categoryPlaceholder')"
              filterable
              clearable
              :consistent-menu-width="false"
              :style="isMobileTier ? { width: '100%' } : { width: '220px' }"
            />
          </NFormItem>
          <NFormItem :label="t('scheduled.form.merchant')">
            <PinyinSelect
              v-model:value="merchantRef"
              :options="merchantOptions"
              tag
              clearable
              :placeholder="t('scheduled.form.merchantPlaceholder')"
              :style="isMobileTier ? { width: '100%' } : { width: '220px' }"
              data-testid="inst-merchant"
            />
          </NFormItem>
          <NFormItem :label="t('scheduled.form.recurrence')">
            <NSpace :size="8" align="center" :wrap="false">
              <span>{{ t("scheduled.form.every") }}</span>
              <NInputNumber
                v-model:value="recurrenceInterval"
                :min="1"
                :precision="0"
                style="width: 90px"
              />
              <AppSelect
                v-model:value="recurrenceType"
                :options="recurrenceOptions"
                style="width: 100px"
              />
            </NSpace>
          </NFormItem>
          <NText depth="3" style="font-size: 12px" data-testid="inst-recurrence-example">
            {{ recurrenceExample }}
          </NText>
          <NFormItem :label="t('scheduled.form.startDate')">
            <AppDatePicker
              v-model:formatted-value="startDate"
              type="date"
              value-format="yyyy-MM-dd"
              :style="isMobileTier ? { width: '100%' } : { width: '200px' }"
            />
          </NFormItem>
          <NSpace justify="end">
            <NButton data-testid="inst-create-cancel" :disabled="submitting" @click="closeCreate">{{
              t("scheduled.form.cancel")
            }}</NButton>
            <NButton
              type="primary"
              data-testid="inst-create"
              :loading="submitting"
              :disabled="submitting"
              @click="create"
              >{{ t("scheduled.pane.createInstallmentSubmit") }}</NButton
            >
          </NSpace>
        </NSpace>
      </NForm>
    </AppModal>

    <!-- 期次详情弹窗（issue #205）：三页签通用 -->
    <PlanDetailModal ref="planDetailRef" @changed="onDetailChanged" />
  </div>
</template>
