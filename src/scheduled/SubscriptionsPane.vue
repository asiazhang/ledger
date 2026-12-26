<script setup lang="ts">
import { computed, h, ref } from "vue";
import { t } from "@ledger/i18n";
import {
  NButton,
  NForm,
  NFormItem,
  NInput,
  NSpace,
  NText,
  useThemeVars,
  type DataTableColumns,
} from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppTreeSelect from "@ledger/ui-kit/AppTreeSelect.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import { formatAmount } from "@ledger/money";
import { useReferenceStore } from "@/stores/reference";
import { useWindowTier } from "@ledger/window-tier";
import {
  earliestPendingOccurrence,
  isUnfinishedStatus,
  useScheduledPlanList,
  type ScheduledPlanRowAction,
} from "@ledger/scheduled-plan-list";
import { MOBILE_CELL_STYLE, mobileSubLine } from "@/components/mobile-cells";
import ScheduledPlanPane from "@/scheduled/ScheduledPlanPane.vue";
import ScheduledPlanCreateModal from "@/scheduled/ScheduledPlanCreateModal.vue";
import SubscriptionSpendPanel from "@/scheduled/SubscriptionSpendPanel.vue";
import {
  accountDisplayName,
  merchantDisplayName,
  planAccountColumn,
  planActionsColumn,
  planCategoryColumn,
  planMerchantColumn,
  planMobileActionsColumn,
  planMobileNoteColumn,
  planNextColumn,
  planNoteColumn,
  planRecurrenceColumn,
  planStartDateColumn,
  planStatusColumn,
  renderMobileNextChargeLine,
} from "@/scheduled/planColumns";
import {
  useSubscriptionEditForm,
  type SubscriptionEditExt,
  type SubscriptionEditRow,
} from "@/scheduled/useSubscriptionEditForm";

const props = defineProps<{ focusPlanId?: string | null }>();
const emit = defineEmits<{ (e: "focusConsumed"): void }>();

const reference = useReferenceStore();
const themeVars = useThemeVars();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const paneRef = ref<{ openDetail: (planId: string) => void } | null>(null);
const createModalRef = ref<InstanceType<typeof ScheduledPlanCreateModal> | null>(null);
const spendPanelRef = ref<InstanceType<typeof SubscriptionSpendPanel> | null>(null);

function refreshSpend() {
  void spendPanelRef.value?.reload();
}

const list = useScheduledPlanList<SubscriptionEditExt>({
  kind: "subscription",
  expandDetail: (_plan, detail) => ({
    next: detail ? earliestPendingOccurrence(detail) : null,
  }),
  cancelConfirmText: () => t("scheduled.pane.subscriptionCancelConfirm"),
  onStatusChanged: refreshSpend,
  onOpenDetail: (row) => paneRef.value?.openDetail(row.plan.core.id),
  onDuplicate: (row) => createModalRef.value?.openDuplicate(row.plan),
});
const { loading, error: listError, statusFilter, statusFilterOptions, filteredRows } = list;

const editForm = useSubscriptionEditForm({
  onSaved: async () => {
    await list.load();
    refreshSpend();
  },
});

async function onDataChanged() {
  await list.load();
  refreshSpend();
}

function subscriptionActions(row: SubscriptionEditRow): ScheduledPlanRowAction[] {
  const status = row.plan.core.status;
  const actions: ScheduledPlanRowAction[] = [];
  for (const action of list.rowActions(row)) {
    if (action.key === "detail") {
      actions.push(action, {
        key: "edit",
        label: t("scheduled.action.edit"),
        available: isUnfinishedStatus(status),
        confirm: null,
        run: () => editForm.open(row),
      });
    } else {
      actions.push(action);
    }
  }
  return actions;
}

const columns = computed<DataTableColumns<SubscriptionEditRow>>(() => {
  if (isMobileTier.value) {
    return [
      planMobileNoteColumn<SubscriptionEditExt>((row) =>
        mobileSubLine(
          merchantDisplayName(reference, row.plan.merchant_id),
          reference.categoryPath(row.plan.core.category_id),
          accountDisplayName(reference, row.plan.core.account_id),
        ),
      ),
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
            renderMobileNextChargeLine(row, reference, themeVars.value.errorColor, "next-charge"),
          ]),
      },
      planMobileActionsColumn<SubscriptionEditExt>(subscriptionActions),
    ];
  }
  return [
    planNoteColumn<SubscriptionEditExt>(),
    planMerchantColumn<SubscriptionEditExt>(reference),
    planCategoryColumn<SubscriptionEditExt>(reference),
    planAccountColumn<SubscriptionEditExt>(reference),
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
    planRecurrenceColumn<SubscriptionEditExt>(),
    planStartDateColumn<SubscriptionEditExt>(),
    planStatusColumn<SubscriptionEditExt>(),
    planNextColumn<SubscriptionEditExt>({
      title: t("scheduled.column.nextCharge"),
      reference,
      errorColor: themeVars.value.errorColor,
      testIdPrefix: "next-charge",
    }),
    planActionsColumn<SubscriptionEditExt>(subscriptionActions),
  ];
});
</script>

<template>
  <ScheduledPlanPane
    ref="paneRef"
    :title="t('scheduled.pane.subscriptionList')"
    :create-label="t('scheduled.pane.createSubscription')"
    test-id-prefix="sub"
    layout="flow"
    :loading="loading"
    :error="listError"
    :status-filter="statusFilter"
    :status-filter-options="statusFilterOptions"
    :rows="filteredRows"
    :columns="columns"
    :focus-plan-id="props.focusPlanId"
    @create="createModalRef?.openCreate()"
    @load="list.load()"
    @status-filter-change="list.setStatusFilter"
    @detail-changed="onDataChanged"
    @focus-consumed="emit('focusConsumed')"
  >
    <template #modals>
      <ScheduledPlanCreateModal
        ref="createModalRef"
        kind="subscription"
        :title="t('scheduled.pane.createSubscription')"
        :submit-label="t('scheduled.pane.createSubscriptionSubmit')"
        test-id-prefix="sub"
        :note-placeholder="t('scheduled.form.subscriptionNotePlaceholder')"
        @created="onDataChanged"
      />

      <AppModal
        :show="editForm.intent.value !== null"
        :title="t('scheduled.pane.editSubscription')"
        preset="card"
        display-directive="if"
        card-size="md"
        @update:show="(v: boolean) => (v ? undefined : editForm.close())"
      >
        <NForm
          v-if="editForm.intent.value"
          :key="editForm.seq.value"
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
                v-model:value="editForm.note.value"
                data-testid="sub-edit-note"
                :placeholder="t('scheduled.form.subscriptionNoteEditPlaceholder')"
                :style="isMobileTier ? { width: '100%' } : { width: '280px' }"
              />
            </NFormItem>
            <NFormItem :label="t('scheduled.form.account')">
              <PinyinSelect
                v-model:value="editForm.accountId.value"
                :options="editForm.accountOptions.value"
                :placeholder="t('scheduled.form.accountPlaceholder')"
                :style="isMobileTier ? { width: '100%' } : { width: '200px' }"
              />
            </NFormItem>
            <NFormItem :label="t('scheduled.form.category')">
              <AppTreeSelect
                v-model:value="editForm.categoryId.value"
                :options="editForm.categoryTreeOptions.value"
                :placeholder="t('scheduled.form.categoryPlaceholder')"
                filterable
                clearable
                :consistent-menu-width="false"
                :style="isMobileTier ? { width: '100%' } : { width: '220px' }"
              />
            </NFormItem>
            <NFormItem
              v-if="!editForm.intent.value?.row.plan.policy_id"
              :label="t('scheduled.form.merchant')"
            >
              <PinyinSelect
                v-model:value="editForm.merchantRef.value"
                :options="editForm.merchantOptions.value"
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
                @click="editForm.close()"
              >
                {{ t("scheduled.form.cancel") }}
              </NButton>
              <NButton
                type="primary"
                data-testid="sub-edit-save"
                :loading="editForm.submitting.value"
                :disabled="editForm.submitting.value"
                @click="editForm.save()"
              >
                {{ t("scheduled.form.save") }}
              </NButton>
            </NSpace>
          </NSpace>
        </NForm>
      </AppModal>
    </template>

    <template #below>
      <SubscriptionSpendPanel ref="spendPanelRef" />
    </template>
  </ScheduledPlanPane>
</template>
