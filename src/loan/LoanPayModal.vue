<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { NAlert, NButton, NForm, NFormItem, NInput, NSpace, NText, useMessage } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import { t } from "@ledger/i18n";
import { toastError } from "@ledger/loadable";
import { errorMessage } from "@ledger/utils/errors";
import { centsToYuan, formatAmount, yuanToCents } from "@ledger/money";
import { useLoansStore } from "@/loan/loans";
import type { Currency, LoanOccurrence } from "@ledger/types";

const props = defineProps<{
  show: boolean;
  occurrence: LoanOccurrence | null;
  loanName?: string;
  currency?: Currency;
}>();
const emit = defineEmits<{ "update:show": [value: boolean]; done: [] }>();

const message = useMessage();
const store = useLoansStore();
const paymentYuan = ref("");
const interestYuan = ref("");
const date = ref<string | null>(null);

const modalTitle = computed(() => {
  if (!props.occurrence) return t("loans.pay.title");
  const period = t("loans.pay.periodLabel", { n: props.occurrence.period_number });
  return props.loanName
    ? `${t("loans.pay.title")} · ${props.loanName}（${period}）`
    : `${t("loans.pay.title")} · ${period}`;
});

const principalCents = computed(() => {
  const payment = yuanToCents(paymentYuan.value, props.currency);
  const interest = yuanToCents(interestYuan.value, props.currency);
  if (payment === null || interest === null) return null;
  return payment - interest;
});

watch(
  () => [props.show, props.occurrence] as const,
  () => {
    if (!props.show || !props.occurrence) return;
    paymentYuan.value = String(centsToYuan(props.occurrence.planned_payment_cents, props.currency));
    interestYuan.value = String(
      centsToYuan(props.occurrence.planned_interest_cents, props.currency),
    );
    date.value = props.occurrence.due_date;
  },
  { immediate: true },
);

async function submit(): Promise<void> {
  if (!props.occurrence) return;
  const payment = yuanToCents(paymentYuan.value, props.currency);
  if (payment === null || payment <= 0) {
    message.warning(t("loans.validation.paymentInvalid"));
    return;
  }
  const interest = yuanToCents(interestYuan.value, props.currency);
  if (interest === null || interest < 0) {
    message.warning(t("loans.validation.interestInvalid"));
    return;
  }
  if (interest > payment) {
    message.warning(t("loans.validation.interestExceeds"));
    return;
  }
  try {
    await store.payOccurrence(props.occurrence.id, {
      actual_payment_cents: payment,
      actual_interest_cents: interest,
      date: date.value,
    });
    message.success(t("loans.pay.msgDone"));
    emit("done");
    emit("update:show", false);
  } catch (e) {
    toastError(t("loans.pay.msgFailed", { msg: errorMessage(e) }));
  }
}
</script>

<template>
  <AppModal
    :show="show"
    preset="card"
    :title="modalTitle"
    card-size="md"
    data-testid="loan-pay-modal"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <NForm label-placement="left" :show-feedback="false" size="small">
      <NSpace vertical :size="12">
        <NAlert type="info" :show-icon="false" data-testid="loan-plain-pay">
          {{ t("loans.plainPay") }}
        </NAlert>
        <NSpace v-if="occurrence" :size="12" :wrap="true" data-testid="loan-pay-planned">
          <NText depth="2"> {{ t("loans.pay.dueDateLabel") }}: {{ occurrence.due_date }} </NText>
          <NText depth="2">
            {{ t("loans.pay.plannedPayment") }}:
            {{ formatAmount(occurrence.planned_payment_cents, currency) }}
          </NText>
          <NText depth="2">
            {{ t("loans.pay.plannedInterest") }}:
            {{ formatAmount(occurrence.planned_interest_cents, currency) }}
          </NText>
        </NSpace>
        <NFormItem :label="t('loans.pay.payment')">
          <NInput v-model:value="paymentYuan" style="width: 180px" data-testid="loan-pay-payment" />
        </NFormItem>
        <NFormItem :label="t('loans.pay.interest')">
          <NInput
            v-model:value="interestYuan"
            style="width: 180px"
            data-testid="loan-pay-interest"
          />
        </NFormItem>
        <NFormItem :label="t('loans.pay.date')">
          <AppDatePicker
            v-model:formatted-value="date"
            type="date"
            value-format="yyyy-MM-dd"
            clearable
            style="width: 180px"
            data-testid="loan-pay-date"
          />
        </NFormItem>
        <NText v-if="principalCents !== null" depth="3" data-testid="loan-pay-principal">
          {{ t("loans.pay.principalHint") }}: {{ formatAmount(principalCents, currency) }}
        </NText>
        <NSpace justify="end">
          <NButton @click="emit('update:show', false)">{{ t("loans.actions.cancel") }}</NButton>
          <NButton type="primary" data-testid="loan-pay-submit" @click="submit">
            {{ t("loans.actions.confirm") }}
          </NButton>
        </NSpace>
      </NSpace>
    </NForm>
  </AppModal>
</template>
