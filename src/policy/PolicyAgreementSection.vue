<script setup lang="ts">
import { computed, h, ref, nextTick, watch } from "vue";
import { t } from "@ledger/i18n";
import { useRouter } from "vue-router";
import {
  NAlert,
  NButton,
  NDataTable,
  NSpace,
  NTag,
  NText,
  useMessage,
  type DataTableColumns,
} from "naive-ui";
import { formatAmount } from "@ledger/money";
import { errorMessage } from "@ledger/utils/errors";
import { scheduledStatusLabel } from "@ledger/utils/scheduled";
import { scheduledRecurrenceLabel } from "@ledger/scheduled-plan-list";
import { api } from "@ledger/api";
import { useReferenceStore } from "@/stores/reference";
import { usePoliciesStore } from "@/policy/policies";
import type { Policy, ScheduledTransactionWithExt } from "@ledger/types";
import PolicyAgreementFields from "@/policy/PolicyAgreementFields.vue";
import AppPopconfirm from "@ledger/ui-kit/AppPopconfirm.vue";
import { useHOverflowFade } from "@/composables/useHOverflowFade";
import { H_OVERFLOW_HOST_CLASS } from "@/components/h-scroll-hint.css.ts";

const { setHost: tableFadeTarget, fadeClass: tableFadeClass } = useHOverflowFade();

const props = defineProps<{ policy: Policy }>();

const message = useMessage();
const router = useRouter();

function goPlan(planId: string) {
  void router.push({ name: "scheduled", query: { focus: planId } });
}

async function cancelActivePlan() {
  const plan = activeSegment.value;
  if (!plan || submitting.value) return;
  submitting.value = true;
  try {
    await api.updateScheduledTransactionStatus({ id: plan.core.id, new_status: "cancelled" });
    message.success(t("policies.agreement.msg.cancelled"));
    await load();
    await policiesStore.refresh().catch(() => {});
  } catch (e) {
    message.error(t("policies.agreement.msg.failed", { msg: errorMessage(e) }));
  } finally {
    submitting.value = false;
  }
}
const reference = useReferenceStore();
const policiesStore = usePoliciesStore();
const fieldsRef = ref<InstanceType<typeof PolicyAgreementFields> | null>(null);

const segments = ref<ScheduledTransactionWithExt[]>([]);
const loadError = ref<string | null>(null);
const loading = ref(false);
const submitting = ref(false);

const activeSegment = computed(
  () => segments.value.find((s) => s.core.status === "active") ?? null,
);

async function load() {
  loading.value = true;
  try {
    const plans = await api.listScheduledTransactions();
    segments.value = plans
      .filter((p) => p.policy_id === props.policy.id)
      .sort(
        (a, b) =>
          a.core.created_at.localeCompare(b.core.created_at) || a.core.id.localeCompare(b.core.id),
      );
    loadError.value = null;
  } catch (e) {
    loadError.value = t("policies.agreement.msg.loadFailed", { msg: errorMessage(e) });
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.policy,
  () => void load(),
  { immediate: true },
);

type FormMode = "add" | "rebuild";
const mode = ref<FormMode | null>(null);
const rebuildFrom = ref<ScheduledTransactionWithExt | null>(null);

async function openAdd() {
  mode.value = "add";
  rebuildFrom.value = null;
  await nextTick();
  fieldsRef.value?.reset({ startDate: props.policy.start_date });
}

async function nextChargeDate(planId: string, fallback: string): Promise<string> {
  try {
    const detail = await api.getScheduledTransactionDetail(planId);
    const pending = detail.occurrences
      .filter((o) => o.status === "pending")
      .map((o) => o.scheduled_date)
      .sort();
    return pending[0] ?? fallback;
  } catch {
    return fallback;
  }
}

const rebuildLoading = ref(false);

async function openRebuild() {
  if (rebuildLoading.value) return;
  const old = activeSegment.value;
  if (!old) return;
  rebuildLoading.value = true;
  let startDate: string;
  try {
    startDate = await nextChargeDate(old.core.id, old.core.start_date);
  } finally {
    rebuildLoading.value = false;
  }
  mode.value = "rebuild";
  rebuildFrom.value = old;
  await nextTick();
  fieldsRef.value?.reset({
    currencyCode: old.core.currency_code,
    recurrenceType: old.core.recurrence_type,
    recurrenceInterval: old.core.recurrence_interval,
    accountId: old.core.account_id,
    startDate,
    keepAmount: true,
  });
}

function closeForm() {
  mode.value = null;
  rebuildFrom.value = null;
}

async function submit() {
  if (submitting.value) return;
  const fields = fieldsRef.value;
  if (!fields) return;
  const err = fields.validate();
  if (err) {
    message.warning(err);
    return;
  }
  const input = fields.build(props.policy.id, props.policy.product_name);
  submitting.value = true;
  try {
    if (mode.value === "rebuild" && rebuildFrom.value) {
      const oldId = rebuildFrom.value.core.id;
      await api.updateScheduledTransactionStatus({ id: oldId, new_status: "cancelled" });
      try {
        await api.createScheduledTransaction(input);
      } catch (e) {
        message.error(t("policies.agreement.msg.rebuildCreateFailed", { msg: errorMessage(e) }));
        mode.value = "add";
        rebuildFrom.value = null;
        await load();
        await policiesStore.refresh().catch(() => {});
        return;
      }
      message.success(t("policies.agreement.msg.rebuilt"));
    } else {
      await api.createScheduledTransaction(input);
      message.success(t("policies.agreement.msg.created"));
    }
    closeForm();
    await load();
    await policiesStore.refresh().catch(() => {});
  } catch (e) {
    message.error(t("policies.agreement.msg.failed", { msg: errorMessage(e) }));
  } finally {
    submitting.value = false;
  }
}

const segmentColumns = computed<DataTableColumns<ScheduledTransactionWithExt>>(() => [
  {
    title: t("policies.agreement.column.amount"),
    key: "amount",
    align: "right",
    className: "tabular-nums",
    render: (s) => formatAmount(s.core.amount_cents, reference.getCurrency(s.core.currency_code)),
  },
  {
    title: t("policies.agreement.column.recurrence"),
    key: "recurrence",
    render: (s) => scheduledRecurrenceLabel(s.core.recurrence_type, s.core.recurrence_interval),
  },
  {
    title: t("policies.agreement.column.startDate"),
    key: "start_date",
    render: (s) => s.core.start_date,
  },
  {
    title: t("policies.agreement.column.status"),
    key: "status",
    render: (s) =>
      s.core.status === "active"
        ? h(NTag, { size: "small", bordered: false, type: "success" }, () =>
            scheduledStatusLabel(s.core.status),
          )
        : h(
            NTag,
            {
              size: "small",
              bordered: false,
              type: s.core.status === "cancelled" ? "default" : "warning",
            },
            () => scheduledStatusLabel(s.core.status),
          ),
  },
]);
</script>

<template>
  <NSpace vertical :size="12">
    <NAlert
      v-if="loadError"
      type="warning"
      :bordered="false"
      data-testid="policy-agreement-load-error"
    >
      <NSpace align="center" :size="8">
        <span>{{ loadError }}</span>
        <NButton
          size="tiny"
          quaternary
          type="warning"
          data-testid="policy-agreement-retry"
          @click="load"
        >
          {{ t("common.retry") }}
        </NButton>
      </NSpace>
    </NAlert>
    <NDataTable
      v-if="!loadError"
      :ref="tableFadeTarget"
      :class="[H_OVERFLOW_HOST_CLASS, tableFadeClass]"
      :columns="segmentColumns"
      :data="segments"
      :loading="loading"
      :bordered="false"
      size="small"
      :row-key="(s: ScheduledTransactionWithExt) => s.core.id"
      data-testid="policy-agreement-segments"
    />

    <!-- 操作行：无活跃段 → 添加；有活跃段 → 改价（沿用订阅价变语义） -->
    <NSpace v-if="mode === null && !loadError" :size="8">
      <NButton
        v-if="!activeSegment"
        size="small"
        data-testid="policy-agreement-add"
        @click="openAdd"
      >
        {{ t("policies.agreement.add") }}
      </NButton>
      <NButton
        v-else
        size="small"
        :loading="rebuildLoading"
        :disabled="rebuildLoading"
        data-testid="policy-agreement-rebuild-open"
        @click="openRebuild"
      >
        {{ t("policies.agreement.rebuild") }}
      </NButton>
      <NButton
        v-if="activeSegment"
        size="small"
        quaternary
        type="primary"
        class="underline-link"
        data-testid="policy-agreement-plan-link"
        @click="goPlan(activeSegment.core.id)"
      >
        {{ t("policies.agreement.viewPlan") }}
      </NButton>
      <AppPopconfirm
        v-if="activeSegment"
        :on-positive-click="cancelActivePlan"
        :positive-button-props="{ loading: submitting, disabled: submitting }"
      >
        <template #default>{{ t("policies.agreement.cancelPlanConfirm") }}</template>
        <template #trigger>
          <NButton
            size="small"
            quaternary
            type="error"
            data-testid="policy-agreement-cancel-plan"
            :disabled="submitting"
          >
            {{ t("policies.agreement.cancelPlan") }}
          </NButton>
        </template>
      </AppPopconfirm>
    </NSpace>

    <!-- 添加/改价表单（同一字段组实例，reset 预填切换） -->
    <NSpace v-else vertical :size="12" data-testid="policy-agreement-form">
      <NText v-if="mode === 'rebuild'" depth="3" style="font-size: 12px">
        {{ t("policies.agreement.rebuildHint") }}
      </NText>
      <PolicyAgreementFields ref="fieldsRef" />
      <NSpace justify="end">
        <NButton
          size="small"
          :disabled="submitting"
          data-testid="policy-agreement-form-cancel"
          @click="closeForm"
        >
          {{ t("policies.agreement.cancel") }}
        </NButton>
        <NButton
          type="primary"
          size="small"
          :loading="submitting"
          :disabled="submitting"
          data-testid="policy-agreement-submit"
          @click="submit"
        >
          {{
            mode === "rebuild"
              ? t("policies.agreement.rebuildConfirm")
              : t("policies.agreement.create")
          }}
        </NButton>
      </NSpace>
    </NSpace>
  </NSpace>
</template>
