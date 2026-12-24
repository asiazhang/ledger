<script setup lang="ts">
import { computed, ref } from "vue";
import { NFormItem, NInput, NInputNumber, NSpace, NText } from "naive-ui";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import { t } from "@ledger/i18n";
import { todayStr } from "@ledger/utils/date";
import { yuanToCents } from "@ledger/money";
import {
  useAccountCurrency,
  useFormShared,
  usePinnedAccountOptions,
} from "@/composables/useFormShared";
import { scheduledRecurrenceLabel, scheduledRecurrenceOptions } from "@ledger/scheduled-plan-list";
import { useFieldErrors } from "@ledger/field-errors";
import { amountExpressionBackfill, judgeAmountText } from "@ledger/utils/field-error";
import type { CreateScheduledInput, RecurrenceType } from "@ledger/types";

const { reference, accountOptions: selectableAccountOptions, currencyOptions } = useFormShared();

const amountYuan = ref("");
const recurrenceType = ref<RecurrenceType>("yearly");
const recurrenceInterval = ref(1);
const accountId = ref<string | null>(null);
const currencyCode = useAccountCurrency(accountId);
const accountOptions = usePinnedAccountOptions(accountId, selectableAccountOptions);
const startDate = ref<string | null>(todayStr());

const recurrenceOptions = scheduledRecurrenceOptions();

const recurrenceExample = computed(() => {
  const label = scheduledRecurrenceLabel(recurrenceType.value, recurrenceInterval.value);
  return t("scheduled.form.recurrenceExample", {
    label,
    date: startDate.value ?? todayStr(),
  });
});

interface AgreementPrefill {
  currencyCode?: string | null;
  recurrenceType?: RecurrenceType;
  recurrenceInterval?: number;
  accountId?: string | null;
  startDate?: string | null;
  keepAmount?: boolean;
}

const errors = useFieldErrors({
  amount: { text: amountYuan, judge: judgeAmountText },
});

function reset(prefill: AgreementPrefill = {}) {
  if (!prefill.keepAmount) amountYuan.value = "";
  errors.reset();
  recurrenceType.value = prefill.recurrenceType ?? "yearly";
  recurrenceInterval.value = prefill.recurrenceInterval ?? 1;
  accountId.value = prefill.accountId ?? null;
  startDate.value = prefill.startDate ?? todayStr();
}

function markAmountBlurred() {
  const backfilled = amountExpressionBackfill(amountYuan.value);
  if (backfilled !== null) amountYuan.value = backfilled;
  errors.fields.amount.markBlurred();
}

function isDirty() {
  return amountYuan.value.trim() !== "" || accountId.value !== null;
}

function validate(): string | null {
  markAmountBlurred();
  errors.markSaveAttempted();
  if (!accountId.value) return t("policies.agreement.msg.accountRequired");
  const amount = errors.fields.amount.value.value;
  if (errors.fields.amount.error.value || amount === null || amount <= 0)
    return t("policies.agreement.msg.amountInvalid");
  if (!startDate.value) return t("policies.agreement.msg.startRequired");
  return null;
}

function build(policyId: string, productName: string): CreateScheduledInput {
  return {
    kind: "subscription",
    account_id: accountId.value!,
    category_id: null,
    amount_cents: yuanToCents(amountYuan.value, reference.getCurrency(currencyCode.value))!,
    currency_code: currencyCode.value,
    recurrence_type: recurrenceType.value,
    recurrence_interval: recurrenceInterval.value,
    recurrence_day: null,
    start_date: startDate.value!,
    note: productName || null,
    merchant_id: null,
    policy_id: policyId,
  };
}

defineExpose({ reset, validate, build, isDirty });
</script>

<template>
  <!-- 布局对齐保单静态区：NSpace 提供行距 -->
  <NSpace vertical :size="12">
    <NText depth="3">{{ t("policies.agreement.groupHint") }}</NText>
    <NFormItem :label="t('policies.agreement.amount')">
      <NInput
        v-model:value="amountYuan"
        :status="errors.fields.amount.error.value ? 'error' : undefined"
        :input-props="{ inputmode: 'decimal' }"
        :placeholder="t('policies.agreement.amountPlaceholder')"
        style="width: 160px"
        data-testid="policy-agreement-amount"
        @blur="markAmountBlurred"
      />
      <AppSelect
        :value="currencyCode"
        :options="currencyOptions"
        disabled
        style="width: 130px; margin-left: 8px"
        data-testid="policy-agreement-currency"
      />
    </NFormItem>
    <NFormItem :label="t('policies.agreement.recurrence')">
      <NSpace :size="8" align="center" :wrap="false">
        <span>{{ t("scheduled.form.every") }}</span>
        <NInputNumber
          v-model:value="recurrenceInterval"
          :min="1"
          :precision="0"
          style="width: 90px"
          data-testid="policy-agreement-interval"
        />
        <AppSelect
          v-model:value="recurrenceType"
          :options="recurrenceOptions"
          style="width: 100px"
          data-testid="policy-agreement-recurrence"
        />
      </NSpace>
    </NFormItem>
    <NText depth="3" style="font-size: 12px" data-testid="policy-agreement-recurrence-example">
      {{ recurrenceExample }}
    </NText>
    <NFormItem :label="t('policies.agreement.account')">
      <PinyinSelect
        v-model:value="accountId"
        :options="accountOptions"
        :placeholder="t('policies.agreement.accountPlaceholder')"
        style="width: 200px"
        data-testid="policy-agreement-account"
      />
    </NFormItem>
    <NFormItem :label="t('policies.agreement.startDate')">
      <AppDatePicker
        v-model:formatted-value="startDate"
        type="date"
        value-format="yyyy-MM-dd"
        style="width: 200px"
        data-testid="policy-agreement-start"
        clearable
      />
    </NFormItem>
  </NSpace>
</template>
