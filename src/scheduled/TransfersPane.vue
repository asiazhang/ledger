<script setup lang="ts">
import { computed, h, onMounted, ref, watch } from "vue";
import { t } from "@ledger/i18n";
import {
  NCard,
  NButton,
  NButtonGroup,
  NDataTable,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NSpace,
  NText,
  useMessage,
  useThemeVars,
  type DataTableColumns,
} from "naive-ui";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import PlanRowActions from "@/scheduled/PlanRowActions.vue";
import { centsToYuan, formatAmount, yuanToCents } from "@ledger/money";
import type { ScheduledTransactionOccurrence } from "@ledger/types";
import { useReferenceStore } from "@/stores/reference";
import { useWindowTier } from "@ledger/window-tier";
import {
  earliestPendingOccurrence,
  scheduledRecurrenceLabel,
  scheduledRecurrenceOptions,
  useScheduledPlanList,
  type ScheduledPlanRow,
} from "@ledger/scheduled-plan-list";
import { useModalIntent } from "@ledger/modal-intent";
import { useScheduledPlanForm } from "@/scheduled/useScheduledPlanForm";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import PlanDetailModal from "@/scheduled/PlanDetailModal.vue";
import { MOBILE_CELL_STYLE, MOBILE_SUB_STYLE, mobileSubLine } from "@/components/mobile-cells";
import { usePlanFocusLanding } from "@/scheduled/usePlanFocusLanding";
import { scheduledStatusLabel } from "@ledger/utils/scheduled";
import { sumFixedColumnWidths } from "@ledger/utils/table";
import { SCHEDULED_PANE_CARD_CLASS } from "@/scheduled/scheduled-pane-card.css";
import { H_OVERFLOW_HOST_CLASS } from "@/components/h-scroll-hint.css.ts";
import { useHOverflowFade } from "@/composables/useHOverflowFade";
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

interface TransferExt {
  next: ScheduledTransactionOccurrence | null;
}
type TransferRow = ScheduledPlanRow<TransferExt>;

const planDetailRef = ref<InstanceType<typeof PlanDetailModal> | null>(null);

const list = useScheduledPlanList<TransferExt>({
  kind: "scheduled_transfer",
  expandDetail: (_plan, detail) => ({
    next: detail ? earliestPendingOccurrence(detail) : null,
  }),
  cancelConfirmText: () => t("scheduled.pane.transferCancelConfirm"),
  onOpenDetail: (row) => void planDetailRef.value?.open(row.plan.core.id),
  onDuplicate: (row) => openDuplicate(row),
});
const { loading, statusFilter, statusFilterOptions, filteredRows } = list;

async function onDetailChanged() {
  await list.load();
}

interface TransferCreateIntent {
  type: "create";
  duplicate?: boolean;
}

const {
  intent: createIntent,
  open: openCreateIntent,
  close: closeCreateIntent,
} = useModalIntent<TransferCreateIntent>();

const toAccountId = ref<string | null>(null);
const amountYuan = ref("");
const totalOccurrences = ref<number | null>(null);

const form = useScheduledPlanForm({
  onSubmitted: () => {
    closeCreate();
    void list.load();
  },
});

function resetCreateDraft() {
  form.reset();
  toAccountId.value = null;
  amountYuan.value = "";
  totalOccurrences.value = null;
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
  accountId: fromAccountId,
  currencyCode,
  recurrenceType,
  recurrenceInterval,
  recurrenceExample,
  startDate,
  accountOptions,
  currencyOptions,
} = form;

const toAccountOptions = computed(() => {
  const from = fromAccountId.value ? reference.accountMap.get(fromAccountId.value) : undefined;
  if (!from) return accountOptions.value;
  return accountOptions.value.filter((o) => {
    const acc = reference.accountMap.get(o.value);
    return acc && o.value !== from.id && acc.currency_code === from.currency_code;
  });
});

watch(fromAccountId, (id) => {
  const from = id ? reference.accountMap.get(id) : undefined;
  if (
    from &&
    toAccountId.value &&
    reference.accountMap.get(toAccountId.value)?.currency_code !== from.currency_code
  ) {
    toAccountId.value = null;
  }
});

async function create() {
  if (!fromAccountId.value) {
    message.warning(t("scheduled.form.selectFromAccount"));
    return;
  }
  if (!toAccountId.value) {
    message.warning(t("scheduled.form.selectToAccount"));
    return;
  }
  const amountCents = yuanToCents(amountYuan.value);
  if (amountCents === null || amountCents <= 0) {
    message.warning(t("scheduled.form.amountPositive"));
    return;
  }
  await form.submitCreate({
    kind: "scheduled_transfer",
    amountCents,
    specific: { to_account_id: toAccountId.value, total_occurrences: totalOccurrences.value },
  });
}

function openDuplicate(row: TransferRow) {
  form.prefillFromPlan(row.plan);
  toAccountId.value = row.plan.to_account_id;
  amountYuan.value = String(centsToYuan(row.plan.core.amount_cents));
  totalOccurrences.value = row.plan.total_occurrences;
  openCreateIntent({ type: "create", duplicate: true });
}

function statusLabel(status: string): string {
  return scheduledStatusLabel(status);
}

function fromAccountName(row: TransferRow): string {
  return reference.accountMap.get(row.plan.core.account_id)?.name ?? row.plan.core.account_id;
}

function toAccountName(row: TransferRow): string {
  const id = row.plan.to_account_id;
  return id ? (reference.accountMap.get(id)?.name ?? id) : "—";
}

function amountText(row: TransferRow): string {
  return `${formatAmount(row.plan.core.amount_cents, reference.getCurrency(row.plan.core.currency_code))}${row.plan.total_occurrences != null ? ` ${t("scheduled.column.occurrencesSuffix", { n: row.plan.total_occurrences })}` : ""}`;
}

function nextChargeOptions(row: TransferRow): NextChargeCellOptions {
  const currency = reference.getCurrency(row.plan.core.currency_code);
  return {
    testId: `next-transfer-${row.plan.core.id}`,
    next: row.ext.next,
    detailFailed: row.detailFailed,
    errorColor: themeVars.value.errorColor,
    formatAmount: (cents) => formatAmount(cents, currency),
  };
}

function nextTransferText(row: TransferRow): string {
  return buildNextChargeText(nextChargeOptions(row));
}

function renderNextTransfer(row: TransferRow) {
  return renderNextChargeCell(nextChargeOptions(row));
}

const recurrenceOptions = computed(scheduledRecurrenceOptions);

const columns = computed<DataTableColumns<TransferRow>>(() => {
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
              mobileSubLine(fromAccountName(row), "→", toAccountName(row)),
            ),
          ]),
      },
      {
        title: t("scheduled.column.amount"),
        key: "amount",
        minWidth: 120,
        sorter: (a, b) => a.plan.core.amount_cents - b.plan.core.amount_cents,
        render: (row) =>
          h("div", { style: MOBILE_CELL_STYLE }, [
            h("span", null, amountText(row)),
            h(
              "span",
              {
                style: isNextOverdue(row.ext.next)
                  ? `${MOBILE_SUB_STYLE} color: ${themeVars.value.errorColor}; opacity: 1;`
                  : MOBILE_SUB_STYLE,
                "data-testid": `next-transfer-${row.plan.core.id}`,
              },
              nextTransferText(row),
            ),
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
      title: t("scheduled.column.fromAccount"),
      key: "from",
      minWidth: 110,
      render: (row) => fromAccountName(row),
    },
    {
      title: t("scheduled.column.toAccount"),
      key: "to",
      minWidth: 110,
      render: (row) => toAccountName(row),
    },
    {
      title: t("scheduled.column.amount"),
      key: "amount",
      width: 130,
      sorter: (a, b) => a.plan.core.amount_cents - b.plan.core.amount_cents,
      render: (row) => amountText(row),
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
      title: t("scheduled.column.nextTransfer"),
      key: "next",
      minWidth: 170,
      sorter: (a, b) =>
        (a.ext.next?.scheduled_date ?? "0000-01-01").localeCompare(
          b.ext.next?.scheduled_date ?? "0000-01-01",
        ),
      render: renderNextTransfer,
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
      :title="t('scheduled.pane.transferList')"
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
              @click="list.setStatusFilter(f.key)"
            >
              {{ f.label }}
            </NButton>
          </NButtonGroup>
          <NButton
            type="primary"
            size="small"
            data-testid="transfer-create-open"
            @click="openNewCreate"
          >
            {{ t("scheduled.pane.createTransfer") }}
          </NButton>
        </NSpace>
      </template>
      <NDataTable
        :ref="tableFadeTarget"
        :class="[H_OVERFLOW_HOST_CLASS, tableFadeClass]"
        :columns="columns"
        :data="filteredRows"
        :loading="loading"
        :bordered="false"
        size="small"
        :flex-height="!isMobileTier"
        :row-key="(row: TransferRow) => row.plan.core.id"
        :scroll-x="tableScrollX"
      />
    </NCard>

    <!-- 新建定时转账弹窗：转入候选按转出账户币种过滤，无商户字段（issue #203）；
         显示由「意图非空」派生（无独立 show 布尔），关闭统一经工厂清回 null 终态 -->
    <AppModal
      :show="createIntent !== null"
      @update:show="(v: boolean) => (v ? undefined : closeCreate())"
      :title="t('scheduled.pane.createTransferModal')"
      preset="card"
      display-directive="if"
      card-size="md"
    >
      <NForm :label-placement="isMobileTier ? 'top' : 'left'" :show-feedback="false" size="small">
        <NSpace vertical :size="12">
          <NFormItem :label="t('scheduled.form.note')">
            <NInput
              v-model:value="note"
              data-testid="transfer-note"
              :placeholder="t('scheduled.form.transferNotePlaceholder')"
              :style="isMobileTier ? { width: '100%' } : { width: '280px' }"
            />
          </NFormItem>
          <span v-if="createIntent?.duplicate" data-testid="transfer-duplicate-hint">
            <NText depth="3" style="font-size: 12px">
              {{ t("scheduled.form.duplicateNoteHint") }}
            </NText>
          </span>
          <NFormItem :label="t('scheduled.form.fromAccount')">
            <PinyinSelect
              v-model:value="fromAccountId"
              :options="accountOptions"
              :placeholder="t('scheduled.form.fromAccountPlaceholder')"
              :style="isMobileTier ? { width: '100%' } : { width: '200px' }"
              data-testid="transfer-from-account"
            />
          </NFormItem>
          <NFormItem :label="t('scheduled.form.toAccount')">
            <PinyinSelect
              v-model:value="toAccountId"
              :options="toAccountOptions"
              :placeholder="t('scheduled.form.toAccountPlaceholder')"
              :style="isMobileTier ? { width: '100%' } : { width: '200px' }"
              data-testid="transfer-to-account"
            />
          </NFormItem>
          <NFormItem :label="t('scheduled.form.amount')">
            <NInput
              v-model:value="amountYuan"
              data-testid="transfer-amount"
              :placeholder="t('scheduled.form.amountPerPeriodPlaceholder')"
              :style="isMobileTier ? { width: '100%' } : { width: '160px' }"
            />
            <!-- 币种随转出账户推导并锁定（issue #1770 / ADR-0134 决策 5） -->
            <AppSelect
              :value="currencyCode"
              :options="currencyOptions"
              :disabled="true"
              data-testid="transfer-currency"
              :style="
                isMobileTier
                  ? { width: '100%', marginTop: '8px' }
                  : { width: '130px', marginLeft: '8px' }
              "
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
                data-testid="transfer-recurrence"
                style="width: 90px"
              />
            </NSpace>
          </NFormItem>
          <NText depth="3" style="font-size: 12px" data-testid="transfer-recurrence-example">
            {{ recurrenceExample }}
          </NText>
          <NFormItem :label="t('scheduled.form.totalOccurrences')">
            <NInputNumber
              v-model:value="totalOccurrences"
              :min="1"
              :precision="0"
              :placeholder="t('scheduled.form.totalOccurrencesPlaceholder')"
              data-testid="transfer-total-occurrences"
              :style="isMobileTier ? { width: '100%' } : { width: '200px' }"
            />
          </NFormItem>
          <NFormItem :label="t('scheduled.form.startDate')">
            <AppDatePicker
              v-model:formatted-value="startDate"
              type="date"
              value-format="yyyy-MM-dd"
              :style="isMobileTier ? { width: '100%' } : { width: '200px' }"
            />
          </NFormItem>
          <NSpace justify="end">
            <NButton data-testid="transfer-create-cancel" @click="closeCreate">
              {{ t("scheduled.form.cancel") }}
            </NButton>
            <NButton type="primary" data-testid="transfer-create" @click="create">
              {{ t("scheduled.pane.createTransferSubmit") }}
            </NButton>
          </NSpace>
        </NSpace>
      </NForm>
    </AppModal>

    <!-- 期次详情弹窗（issue #205）：三页签通用 -->
    <PlanDetailModal ref="planDetailRef" @changed="onDetailChanged" />
  </div>
</template>
