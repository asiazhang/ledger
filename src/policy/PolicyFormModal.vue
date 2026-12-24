<script setup lang="ts">
import { computed, ref, watch, nextTick } from "vue";
import { NButton, NForm, NFormItem, NInput, NSpace, NSwitch, NText, useMessage } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import PolicyAgreementFields from "@/policy/PolicyAgreementFields.vue";
import PolicyAgreementSection from "@/policy/PolicyAgreementSection.vue";
import { t } from "@ledger/i18n";
import { toastError } from "@ledger/loadable";
import { errorMessage } from "@ledger/utils/errors";
import { todayStr } from "@ledger/utils/date";
import { policyStatAmountText } from "@/policy/policy-stats";
import { centsToYuan, yuanToCents } from "@ledger/money";
import { useWindowTier } from "@ledger/window-tier";
import { useFieldErrors } from "@ledger/field-errors";
import { amountExpressionBackfill, judgeAmountText } from "@ledger/utils/field-error";
import { useAppDialog } from "@/composables/useAppDialog";
import { useFormShared } from "@/composables/useFormShared";
import { resolveInsurerRef } from "@/policy/resolve-insurer";
import { useAppStore } from "@/stores/app";
import { useReferenceStore } from "@/stores/reference";
import { usePoliciesStore } from "@/policy/policies";
import { api } from "@ledger/api";
import type { Policy, PolicyInput } from "@ledger/types";

const props = defineProps<{
  show: boolean;
  editing: Policy | null;
}>();
const emit = defineEmits<{ "update:show": [value: boolean] }>();

const message = useMessage();
const reference = useReferenceStore();
const app = useAppStore();
const policiesStore = usePoliciesStore();
const { currencyOptions } = useFormShared();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");
const dialog = useAppDialog();

const insurerRef = ref<string | null>(null);
const policyNumber = ref("");
const productName = ref("");
const startDate = ref<string | null>(null);
const endDate = ref<string | null>(null);
const coverageYuan = ref("");
const coverageCurrency = ref<string | null>(null);
const note = ref("");

const saving = ref(false);
const withAgreement = ref(false);
const agreementFields = ref<InstanceType<typeof PolicyAgreementFields> | null>(null);

const insurerOptions = computed(() => {
  const options = reference.insurers.map((i) => ({ label: i.name, value: i.id }));
  const currentId = props.editing?.insurer_id;
  if (currentId && !options.some((o) => o.value === currentId)) {
    const insurer = reference.insurerMap.get(currentId);
    if (insurer) {
      options.unshift({
        label: `${insurer.name}（${t("policies.insurers.deletedTag")}）`,
        value: insurer.id,
      });
    }
  }
  return options;
});

const coverageFilled = computed(() => coverageYuan.value.trim() !== "");

const coverageErrors = useFieldErrors({
  coverage: {
    text: coverageYuan,
    judge: (text) => (text.trim() === "" ? { kind: "ok", yuan: 0 } : judgeAmountText(text)),
  },
});

function markCoverageBlurred() {
  const backfilled = amountExpressionBackfill(coverageYuan.value);
  if (backfilled !== null) coverageYuan.value = backfilled;
  coverageErrors.fields.coverage.markBlurred();
}

const formSnapshot = ref("");

function mainSnapshot(): string {
  return JSON.stringify([
    insurerRef.value,
    policyNumber.value,
    productName.value,
    startDate.value,
    endDate.value,
    coverageYuan.value,
    coverageCurrency.value,
    note.value,
  ]);
}

const isDirty = computed(
  () =>
    props.show &&
    Boolean(formSnapshot.value) &&
    (mainSnapshot() !== formSnapshot.value || agreementFields.value?.isDirty() === true),
);

function confirmDiscard(): Promise<boolean> {
  return new Promise((resolve) => {
    dialog.warning({
      title: t("common.systemBack.dirtyTitle"),
      content: t("common.systemBack.dirtyContent"),
      positiveText: t("common.systemBack.dirtyConfirm"),
      negativeText: t("common.systemBack.dirtyCancel"),
      maskClosable: false,
      onPositiveClick: () => resolve(true),
      onNegativeClick: () => resolve(false),
      onClose: () => resolve(false),
    });
  });
}

async function cancel() {
  if (isDirty.value && !(await confirmDiscard())) return;
  close();
}

const statsSummary = computed(() => {
  if (!props.editing) return null;
  return policiesStore.statsById.get(props.editing.id) ?? null;
});

const paidText = computed(() =>
  policyStatAmountText(statsSummary.value, (s) => s.total_paid_native_cents),
);

const inflowText = computed(() =>
  policyStatAmountText(statsSummary.value, (s) => s.total_inflow_native_cents),
);

const expiryText = computed(() => {
  const p = props.editing;
  if (!p) return "—";
  if (p.end_date === null) return t("policies.expiry.lifetime");
  const expired = statsSummary.value?.is_expired ?? p.end_date < todayStr();
  return expired ? t("policies.expiry.expired") : t("policies.expiry.active");
});

watch(coverageFilled, (filled) => {
  if (!filled) {
    coverageCurrency.value = null;
  } else if (!coverageCurrency.value) {
    coverageCurrency.value = app.defaultCurrency;
  }
});

watch(
  () => [props.show, props.editing] as const,
  () => {
    if (!props.show) return;
    const p = props.editing;
    insurerRef.value = p?.insurer_id ?? null;
    policyNumber.value = p?.policy_number ?? "";
    productName.value = p?.product_name ?? "";
    startDate.value = p?.start_date ?? todayStr();
    endDate.value = p?.end_date ?? null;
    coverageYuan.value =
      p?.coverage_amount_cents != null
        ? String(
            centsToYuan(
              p.coverage_amount_cents,
              reference.getCurrency(p.coverage_currency_code ?? app.defaultCurrency),
            ),
          )
        : "";
    coverageCurrency.value = p?.coverage_currency_code ?? app.defaultCurrency;
    note.value = p?.note ?? "";
    withAgreement.value = false;
    coverageErrors.reset();
    formSnapshot.value = mainSnapshot();
    void nextTick(() => agreementFields.value?.reset({ startDate: startDate.value }));
  },
  { immediate: true },
);

function close() {
  emit("update:show", false);
}

async function resolveInsurer(): Promise<string> {
  return (await resolveInsurerRef(insurerRef.value)) ?? "";
}

async function save() {
  if (saving.value) return;
  if (!insurerRef.value?.trim()) {
    message.warning(t("policies.form.msg.insurerRequired"));
    return;
  }
  if (!policyNumber.value.trim()) {
    message.warning(t("policies.form.msg.numberRequired"));
    return;
  }
  if (!productName.value.trim()) {
    message.warning(t("policies.form.msg.productRequired"));
    return;
  }
  if (!startDate.value) {
    message.warning(t("policies.form.msg.startRequired"));
    return;
  }
  if (endDate.value && endDate.value < startDate.value) {
    message.warning(t("policies.form.msg.endBeforeStart"));
    return;
  }
  let coverageCents: number | null = null;
  if (coverageFilled.value) {
    markCoverageBlurred();
    coverageErrors.markSaveAttempted();
    const amount = coverageErrors.fields.coverage.value.value;
    if (coverageErrors.fields.coverage.error.value || amount === null || amount <= 0) {
      message.warning(t("policies.form.msg.amountInvalid"));
      return;
    }
    if (!coverageCurrency.value) {
      message.warning(t("policies.form.msg.currencyRequired"));
      return;
    }
    const cents = yuanToCents(amount, reference.getCurrency(coverageCurrency.value));
    if (cents === null || cents <= 0) {
      message.warning(t("policies.form.msg.amountInvalid"));
      return;
    }
    coverageCents = cents;
  }

  saving.value = true;
  let insurerId: string;
  try {
    insurerId = await resolveInsurer();
  } catch (e) {
    saving.value = false;
    message.error(t("policies.form.msg.insurerFailed", { msg: errorMessage(e) }));
    return;
  }
  if (!insurerId) {
    saving.value = false;
    message.warning(t("policies.form.msg.insurerRequired"));
    return;
  }

  if (withAgreement.value) {
    const agreementErr = agreementFields.value?.validate();
    if (agreementErr) {
      saving.value = false;
      message.warning(agreementErr);
      return;
    }
  }

  const input: PolicyInput = {
    insurer_id: insurerId,
    policy_number: policyNumber.value.trim(),
    product_name: productName.value.trim(),
    start_date: startDate.value,
    end_date: endDate.value || null,
    coverage_amount_cents: coverageCents,
    coverage_currency_code: coverageCents !== null ? coverageCurrency.value : null,
    note: note.value.trim() || null,
  };
  try {
    if (props.editing) {
      await policiesStore.update(props.editing.id, input);
      message.success(t("policies.msg.saved"));
    } else {
      const policyId = await policiesStore.create(input);
      if (withAgreement.value && agreementFields.value) {
        try {
          await api.createScheduledTransaction(
            agreementFields.value.build(policyId, input.product_name),
          );
          await policiesStore.refresh().catch(() => {});
        } catch (e) {
          toastError(t("policies.msg.createdAgreementFailed", { msg: errorMessage(e) }));
          close();
          return;
        }
      }
      message.success(t("policies.msg.created"));
    }
    close();
  } catch (e) {
    message.error(t("policies.msg.saveFailed", { msg: errorMessage(e) }));
  } finally {
    saving.value = false;
  }
}

defineExpose({ save });
</script>

<template>
  <AppModal
    :show="show"
    preset="card"
    :card-size="editing ? 'lg' : 'md'"
    :title="editing ? t('policies.form.titleEdit') : t('policies.form.titleCreate')"
    data-testid="policy-form-modal"
    :is-dirty="isDirty"
    :on-confirm-discard="confirmDiscard"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <NForm
      label-placement="left"
      :label-width="isMobileTier ? undefined : 'auto'"
      :show-feedback="false"
      size="small"
    >
      <!-- 行距由 NSpace 12 统一提供（对话框排版规范，issue #699）：NFormItem 默认零行距 -->
      <NSpace vertical :size="12">
        <NFormItem :label="t('policies.form.label.insurer')">
          <PinyinSelect
            v-model:value="insurerRef"
            :options="insurerOptions"
            tag
            :placeholder="t('policies.form.placeholder.insurer')"
            style="width: 280px"
            data-testid="policy-insurer"
          />
        </NFormItem>
        <NText depth="3">{{ t("policies.form.insurerHint") }}</NText>
        <NFormItem :label="t('policies.form.label.policyNumber')">
          <NInput
            v-model:value="policyNumber"
            :placeholder="t('policies.form.placeholder.policyNumber')"
            data-testid="policy-number"
          />
        </NFormItem>
        <NFormItem :label="t('policies.form.label.productName')">
          <NInput
            v-model:value="productName"
            :placeholder="t('policies.form.placeholder.productName')"
            data-testid="policy-product"
          />
        </NFormItem>
        <NFormItem :label="t('policies.form.label.period')">
          <div style="display: flex; gap: 8px; width: 100%; align-items: center">
            <AppDatePicker
              v-model:formatted-value="startDate"
              type="date"
              value-format="yyyy-MM-dd"
              :placeholder="t('policies.form.placeholder.startDate')"
              style="flex: 1; min-width: 0"
              data-testid="policy-start-date"
              clearable
            />
            <span style="opacity: 0.6">~</span>
            <AppDatePicker
              v-model:formatted-value="endDate"
              type="date"
              value-format="yyyy-MM-dd"
              clearable
              :placeholder="t('policies.form.placeholder.endDate')"
              style="flex: 1; min-width: 0"
              data-testid="policy-end-date"
            />
          </div>
        </NFormItem>
        <NFormItem :label="t('policies.form.label.coverage')">
          <NInput
            v-model:value="coverageYuan"
            :status="coverageErrors.fields.coverage.error.value ? 'error' : undefined"
            :input-props="{ inputmode: 'decimal' }"
            :placeholder="t('policies.form.placeholder.coverage')"
            style="width: 160px"
            data-testid="policy-coverage"
            @blur="markCoverageBlurred"
          />
          <AppSelect
            v-model:value="coverageCurrency"
            :options="currencyOptions"
            :disabled="!coverageFilled"
            :placeholder="t('policies.form.placeholder.coverageCurrency')"
            style="width: 120px; margin-left: 8px"
            data-testid="policy-coverage-currency"
          />
        </NFormItem>
        <NFormItem :label="t('policies.form.label.note')">
          <NInput
            v-model:value="note"
            :placeholder="t('policies.form.placeholder.note')"
            data-testid="policy-note"
          />
        </NFormItem>

        <!-- 新建模式：缴费协议折叠开关（默认关 = 趸交/缴清纯档案）+ 字段组 -->
        <NFormItem v-if="!editing" :label="t('policies.agreement.sectionTitle')">
          <NSwitch v-model:value="withAgreement" data-testid="policy-agreement-toggle" />
        </NFormItem>
        <!-- 辅助说明统一段落式（spec #630 / #636）：不再内联 opacity 挤在开关旁 -->
        <NText v-if="!editing" depth="3" class="form-hint">
          {{ t("policies.agreement.toggleHint") }}
        </NText>
        <div v-if="!editing" v-show="withAgreement" data-testid="policy-agreement-fields">
          <PolicyAgreementFields ref="agreementFields" />
        </div>

        <!-- 编辑模式：保单视角统计（实时推导，issue #363）+ 协议历史与添加/改价 -->
        <div
          v-if="editing"
          data-testid="policy-stats-summary"
          style="
            display: flex;
            flex-wrap: wrap;
            gap: 8px 16px;
            font-size: 13px;
            font-variant-numeric: tabular-nums;
          "
        >
          <span>{{ t("policies.stats.paid") }}：<strong>{{ paidText }}</strong></span>
          <span>{{ t("policies.stats.inflow") }}：<strong>{{ inflowText }}</strong></span>
          <span>
            {{ t("policies.stats.nextCharge") }}：<strong>{{
              statsSummary?.next_charge_date ?? "—"
            }}</strong>
          </span>
          <span>{{ t("policies.stats.expiry") }}：<strong>{{ expiryText }}</strong></span>
        </div>
        <div v-if="editing">
          <div style="font-weight: 500; margin-bottom: 8px">
            {{ t("policies.agreement.sectionTitle") }}
          </div>
          <PolicyAgreementSection
            :policy="editing"
            style="width: 100%"
            data-testid="policy-agreement-section"
          />
        </div>

        <NSpace justify="end">
          <NButton :disabled="saving" @click="cancel">{{ t("policies.form.cancel") }}</NButton>
          <NButton
            type="primary"
            :loading="saving"
            :disabled="saving"
            data-testid="policy-save"
            @click="save"
          >
            {{ t("policies.form.save") }}
          </NButton>
        </NSpace>
      </NSpace>
    </NForm>
  </AppModal>
</template>

<style scoped>
.form-hint {
  display: block;
}
</style>
