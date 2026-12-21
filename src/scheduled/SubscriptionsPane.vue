<script setup lang="ts">
import { errorMessage } from "@ledger/utils/errors";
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
  NText,
  useMessage,
  useThemeVars,
  type DataTableColumns,
} from "naive-ui";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import AppTreeSelect from "@ledger/ui-kit/AppTreeSelect.vue";
import { formatAmount } from "@ledger/money";
import type { ScheduledTransactionOccurrence } from "@ledger/types";
import { api } from "@ledger/api";
import { useReferenceStore } from "@/stores/reference";
import { useModalIntent } from "@ledger/modal-intent";
import { useWindowTier } from "@ledger/window-tier";
import { useScheduledPlanForm } from "@/scheduled/useScheduledPlanForm";
import {
  earliestPendingOccurrence,
  isUnfinishedStatus,
  scheduledRecurrenceLabel,
  scheduledRecurrenceUnitOptions,
  useScheduledPlanList,
  type ScheduledPlanRow,
  type ScheduledPlanRowAction,
} from "@ledger/scheduled-plan-list";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import PlanRowActions from "@/scheduled/PlanRowActions.vue";
import SubscriptionSpendPanel from "@/scheduled/SubscriptionSpendPanel.vue";
import PlanDetailModal from "@/scheduled/PlanDetailModal.vue";
import { MOBILE_CELL_STYLE, MOBILE_SUB_STYLE, mobileSubLine } from "@/components/mobile-cells";
import { usePlanFocusLanding } from "@/scheduled/usePlanFocusLanding";
import { scheduledStatusLabel } from "@ledger/utils/scheduled";
import { sumFixedColumnWidths } from "@ledger/utils/table";
import { SCHEDULED_PANE_CARD_CLASS } from "@/scheduled/scheduled-pane-card.css";
import { H_OVERFLOW_HOST_CLASS } from "@/components/h-scroll-hint.css.ts";
import { useHOverflowFade } from "@/composables/useHOverflowFade";
import { useInputMode } from "@/composables/useInputMode";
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

const editForm = useScheduledPlanForm();
const {
  note: editNote,
  accountId: editAccountId,
  categoryId: editCategoryId,
  merchantRef: editMerchantRef,
  accountOptions: editAccountOptions,
} = editForm;

const spendPanelRef = ref<InstanceType<typeof SubscriptionSpendPanel> | null>(null);
function refreshSpend() {
  void spendPanelRef.value?.reload();
}

interface SubscriptionExt {
  next: ScheduledTransactionOccurrence | null;
}
type SubscriptionRow = ScheduledPlanRow<SubscriptionExt>;

const planDetailRef = ref<InstanceType<typeof PlanDetailModal> | null>(null);

const list = useScheduledPlanList<SubscriptionExt>({
  kind: "subscription",
  expandDetail: (_plan, detail) => ({
    next: detail ? earliestPendingOccurrence(detail) : null,
  }),
  cancelConfirmText: () => t("scheduled.pane.subscriptionCancelConfirm"),
  onStatusChanged: refreshSpend,
  onOpenDetail: (row) => void planDetailRef.value?.open(row.plan.core.id),
  onDuplicate: (row) => openDuplicate(row),
});
const { loading, error: listError, statusFilter, statusFilterOptions, filteredRows } = list;

interface SubscriptionCreateIntent {
  type: "create";
  duplicate?: boolean;
}

const {
  intent: createIntent,
  open: openCreateIntent,
  close: closeCreateIntent,
} = useModalIntent<SubscriptionCreateIntent>();

const createForm = useScheduledPlanForm({
  onSubmitted: async () => {
    closeCreate();
    await list.load();
    refreshSpend();
  },
});

function resetCreateDraft() {
  createForm.reset();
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
  amountText: amountYuan,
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
} = createForm;

async function create() {
  if (submitting.value) return;
  resolveAmountInput();
  markSaveAttempted();
  if (hasFieldError.value) return;
  const cents = amountCents.value;
  if (cents === null || cents <= 0) {
    message.warning(t("scheduled.form.amountPositive"));
    return;
  }
  await createForm.submitCreate({ kind: "subscription", amountCents: cents });
}

function openDuplicate(row: SubscriptionRow) {
  createForm.prefillFromPlan(row.plan);
  openCreateIntent({ type: "create", duplicate: true });
}

interface SubscriptionEditIntent {
  row: SubscriptionRow;
}

const {
  intent: editIntent,
  seq: editSeq,
  open: openEditIntent,
  close: closeEdit,
} = useModalIntent<SubscriptionEditIntent>();

const editCurrentMerchantId = ref<string | null>(null);

const editMerchantOptions = computed<{ label: string; value: string }[]>(() => {
  const base = reference.merchants.map((m) => ({ label: m.name, value: m.id }));
  const current = editCurrentMerchantId.value;
  if (current && !reference.merchants.some((m) => m.id === current)) {
    const deleted = reference.deletedMerchants.get(current);
    base.unshift({
      label: deleted
        ? `${deleted.name}${t("scheduled.form.deletedMerchant")}`
        : t("scheduled.form.deletedMerchant"),
      value: current,
    });
  }
  return base;
});

function openEdit(row: SubscriptionRow) {
  editNote.value = row.plan.core.note ?? "";
  editAccountId.value = row.plan.core.account_id;
  editCategoryId.value = row.plan.core.category_id;
  editCurrentMerchantId.value = row.plan.merchant_id;
  editMerchantRef.value = row.plan.merchant_id;
  openEditIntent({ row });
}

async function saveEdit() {
  const target = editIntent.value;
  if (!target) return;
  if (editForm.submitting.value) return;
  editForm.markSaveAttempted();
  if (!editAccountId.value) {
    message.warning(t("scheduled.form.selectAccount"));
    return;
  }
  editForm.submitting.value = true;
  try {
    await api.updateScheduledSubscription({
      id: target.row.plan.core.id,
      account_id: editAccountId.value,
      category_id: editCategoryId.value,
      merchant_id: await editForm.resolveMerchant(editCurrentMerchantId.value),
      note: editNote.value.trim() || null,
    });
    message.success(t("scheduled.toast.saved"));
    closeEdit();
    await list.load();
    refreshSpend();
  } catch (e) {
    message.error(t("scheduled.toast.saveFailed", { message: errorMessage(e) }));
  } finally {
    editForm.submitting.value = false;
  }
}

async function onDetailChanged() {
  await list.load();
  refreshSpend();
}

function statusLabel(status: string): string {
  return scheduledStatusLabel(status);
}

function merchantName(row: SubscriptionRow): string {
  const m = row.plan.merchant_id ? reference.merchantMap.get(row.plan.merchant_id) : undefined;
  return m?.name ?? "—";
}

function accountName(row: SubscriptionRow): string {
  return reference.accountMap.get(row.plan.core.account_id)?.name ?? row.plan.core.account_id;
}

function subscriptionActions(row: SubscriptionRow): ScheduledPlanRowAction[] {
  const status = row.plan.core.status;
  const actions: ScheduledPlanRowAction[] = [];
  for (const action of list.rowActions(row)) {
    if (action.key === "detail") {
      actions.push(action, {
        key: "edit",
        label: t("scheduled.action.edit"),
        available: isUnfinishedStatus(status),
        confirm: null,
        run: () => openEdit(row),
      });
    } else {
      actions.push(action);
    }
  }
  return actions;
}

const editAccountOptionsFiltered = computed(() => {
  const target = editIntent.value?.row;
  if (!target) return editAccountOptions.value;
  const currency = target.plan.core.currency_code;
  const originalId = target.plan.core.account_id;
  return editAccountOptions.value.filter((o) => {
    if (o.value === originalId) return true;
    const acc = reference.accountMap.get(o.value);
    return !acc || acc.currency_code === currency;
  });
});

function nextChargeOptions(row: SubscriptionRow): NextChargeCellOptions {
  const currency = reference.getCurrency(row.plan.core.currency_code);
  return {
    testId: `next-charge-${row.plan.core.id}`,
    next: row.ext.next,
    detailFailed: row.detailFailed,
    errorColor: themeVars.value.errorColor,
    formatAmount: (cents) => formatAmount(cents, currency),
  };
}

function nextChargeText(row: SubscriptionRow): string {
  return buildNextChargeText(nextChargeOptions(row));
}

function renderNextCharge(row: SubscriptionRow) {
  return renderNextChargeCell(nextChargeOptions(row));
}

const recurrenceOptions = computed(scheduledRecurrenceUnitOptions);

const columns = computed<DataTableColumns<SubscriptionRow>>(() => {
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
        title: t("scheduled.column.amount"),
        key: "amount",
        minWidth: 110,
        sorter: (a, b) => a.plan.core.amount_cents - b.plan.core.amount_cents,
        render: (row) =>
          h("div", { style: MOBILE_CELL_STYLE }, [
            h(
              "span",
              { class: "tabular-nums" },
              formatAmount(
                row.plan.core.amount_cents,
                reference.getCurrency(row.plan.core.currency_code),
              ),
            ),
            h(
              "span",
              {
                style: isNextOverdue(row.ext.next)
                  ? `${MOBILE_SUB_STYLE} color: ${themeVars.value.errorColor}; opacity: 1;`
                  : MOBILE_SUB_STYLE,
                "data-testid": `next-charge-${row.plan.core.id}`,
              },
              nextChargeText(row),
            ),
          ]),
      },
      {
        title: t("scheduled.column.actions"),
        key: "actions",
        width: 64,
        render: (row) =>
          h(PlanRowActions, {
            actions: subscriptionActions(row),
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
      title: t("scheduled.column.amount"),
      key: "amount",
      width: 110,
      align: "right",
      sorter: (a, b) => a.plan.core.amount_cents - b.plan.core.amount_cents,
      render: (row) =>
        h(
          "span",
          { class: "tabular-nums" },
          formatAmount(
            row.plan.core.amount_cents,
            reference.getCurrency(row.plan.core.currency_code),
          ),
        ),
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
      title: t("scheduled.column.nextCharge"),
      key: "next",
      minWidth: 170,
      sorter: (a, b) =>
        (a.ext.next?.scheduled_date ?? "0000-01-01").localeCompare(
          b.ext.next?.scheduled_date ?? "0000-01-01",
        ),
      render: renderNextCharge,
    },
    {
      title: t("scheduled.column.actions"),
      key: "actions",
      width: 260,
      fixed: "right",
      render: (row) =>
        h(PlanRowActions, { actions: subscriptionActions(row), rowId: row.plan.core.id }),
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
  <NSpace vertical :size="16">
    <NCard
      :title="t('scheduled.pane.subscriptionList')"
      size="small"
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
            data-testid="sub-create-open"
            @click="openNewCreate"
          >
            {{ t("scheduled.pane.createSubscription") }}
          </NButton>
        </NSpace>
      </template>
      <NAlert
        v-if="listError"
        type="warning"
        :bordered="false"
        style="margin-bottom: 12px"
        data-testid="sub-list-error"
      >
        <NSpace align="center" :size="8">
          <span>{{ listError }}</span>
          <NButton
            size="tiny"
            quaternary
            type="warning"
            :class="isTouch ? 'touch-hit-area' : undefined"
            data-testid="sub-list-retry"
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
        :row-key="(row: SubscriptionRow) => row.plan.core.id"
        :scroll-x="tableScrollX"
      />
    </NCard>

    <!-- 新建订阅弹窗：提交成功关闭并刷新列表（与记一笔弹窗同模式）；
         显示由「意图非空」派生（无独立 show 布尔），关闭统一经工厂清回 null 终态 -->
    <AppModal
      :show="createIntent !== null"
      @update:show="(v: boolean) => (v ? undefined : closeCreate())"
      :title="t('scheduled.pane.createSubscription')"
      preset="card"
      display-directive="if"
      card-size="md"
    >
      <!-- 布局对齐记一笔表单（CategoryForm）：NSpace 提供行距，宽度取 160-280 档；
           金额+币种、周期+间隔 各并一行减少行数 -->
      <NForm :label-placement="isMobileTier ? 'top' : 'left'" :show-feedback="false" size="small">
        <NSpace vertical :size="12">
          <NFormItem :label="t('scheduled.form.note')">
            <NInput
              v-model:value="note"
              data-testid="sub-note"
              :placeholder="t('scheduled.form.subscriptionNotePlaceholder')"
              :style="isMobileTier ? { width: '100%' } : { width: '280px' }"
            />
          </NFormItem>
          <span v-if="createIntent?.duplicate" data-testid="sub-duplicate-hint">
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
              :options="accountOptions"
              :status="accountError ? 'error' : undefined"
              :placeholder="t('scheduled.form.accountPlaceholder')"
              :style="isMobileTier ? { width: '100%' } : { width: '200px' }"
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
              data-testid="sub-merchant"
            />
          </NFormItem>
          <NFormItem :label="t('scheduled.form.amount')" required>
            <NInput
              v-model:value="amountYuan"
              :status="amountStatus"
              data-testid="sub-amount"
              :placeholder="t('scheduled.form.amountPerPeriodPlaceholder')"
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
          <NText depth="3" style="font-size: 12px" data-testid="sub-recurrence-example">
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
            <NButton data-testid="sub-create-cancel" :disabled="submitting" @click="closeCreate">{{
              t("scheduled.form.cancel")
            }}</NButton>
            <NButton
              type="primary"
              data-testid="sub-create"
              :loading="submitting"
              :disabled="submitting"
              @click="create"
              >{{ t("scheduled.pane.createSubscriptionSubmit") }}</NButton
            >
          </NSpace>
        </NSpace>
      </NForm>
    </AppModal>

    <!-- 编辑订阅弹窗（issue #162）：仅非金额字段（备注/账户/分类），无金额输入。
         显示由「意图非空」派生（无独立 show 布尔），关闭统一经工厂清回 null 终态；
         序号作 key 强制重建（ADR-0072）。 -->
    <AppModal
      :show="editIntent !== null"
      :title="t('scheduled.pane.editSubscription')"
      preset="card"
      display-directive="if"
      card-size="md"
      @update:show="(v: boolean) => (v ? undefined : closeEdit())"
    >
      <NForm
        v-if="editIntent"
        :key="editSeq"
        :label-placement="isMobileTier ? 'top' : 'left'"
        :show-feedback="false"
        size="small"
      >
        <NSpace vertical :size="12">
          <NText depth="3" style="font-size: 12px" data-testid="sub-edit-immutable-hint">
            {{ t("scheduled.form.editImmutableHint") }}
          </NText>
          <NFormItem :label="t('scheduled.form.note')">
            <NInput
              v-model:value="editNote"
              data-testid="sub-edit-note"
              :placeholder="t('scheduled.form.subscriptionNoteEditPlaceholder')"
              :style="isMobileTier ? { width: '100%' } : { width: '280px' }"
            />
          </NFormItem>
          <NFormItem :label="t('scheduled.form.account')">
            <PinyinSelect
              v-model:value="editAccountId"
              :options="editAccountOptionsFiltered"
              :placeholder="t('scheduled.form.accountPlaceholder')"
              :style="isMobileTier ? { width: '100%' } : { width: '200px' }"
            />
          </NFormItem>
          <NFormItem :label="t('scheduled.form.category')">
            <AppTreeSelect
              v-model:value="editCategoryId"
              :options="categoryTreeOptions"
              :placeholder="t('scheduled.form.categoryPlaceholder')"
              filterable
              clearable
              :consistent-menu-width="false"
              :style="isMobileTier ? { width: '100%' } : { width: '220px' }"
            />
          </NFormItem>
          <!-- 挂保单的缴费协议不显示商户（issue #713 / ADR-0082 决策 2）：付款对象
               语义由保单的保司承担，计划行不挂商户（后端对非空提交显式拒绝） -->
          <NFormItem v-if="!editIntent?.row.plan.policy_id" :label="t('scheduled.form.merchant')">
            <PinyinSelect
              v-model:value="editMerchantRef"
              :options="editMerchantOptions"
              tag
              clearable
              :placeholder="t('scheduled.form.merchantPlaceholder')"
              :style="isMobileTier ? { width: '100%' } : { width: '220px' }"
              data-testid="sub-edit-merchant"
            />
          </NFormItem>
          <NSpace justify="end">
            <NButton
              data-testid="sub-edit-cancel"
              :disabled="editForm.submitting.value"
              @click="closeEdit"
              >{{ t("scheduled.form.cancel") }}</NButton
            >
            <NButton
              type="primary"
              data-testid="sub-edit-save"
              :loading="editForm.submitting.value"
              :disabled="editForm.submitting.value"
              @click="saveEdit"
              >{{ t("scheduled.form.save") }}</NButton
            >
          </NSpace>
        </NSpace>
      </NForm>
    </AppModal>

    <SubscriptionSpendPanel ref="spendPanelRef" />

    <!-- 期次详情弹窗（issue #205）：三页签通用，订阅页签同享 -->
    <PlanDetailModal ref="planDetailRef" @changed="onDetailChanged" />
  </NSpace>
</template>
