<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { NAlert, NButton, NForm, NFormItem, NInput, NSpace, NText, useMessage } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import { t } from "@ledger/i18n";
import { toastError } from "@ledger/loadable";
import { errorMessage } from "@ledger/utils/errors";
import { formatAmount, yuanToCents } from "@ledger/money";
import { useLoansStore } from "@/loan/loans";
import { useLoanOptions } from "@/loan/useLoanOptions";
import type { Loan, PrepaymentPreview, PrepaymentStrategy } from "@ledger/types";

const props = defineProps<{
  show: boolean;
  loan: Loan | null;
  remainingPrincipalCents: number;
  settle: boolean;
}>();
const emit = defineEmits<{ "update:show": [value: boolean]; done: [] }>();

const message = useMessage();
const store = useLoansStore();
const { fundingAccountOptions, expenseCategoryOptions } = useLoanOptions();

const date = ref<string | null>(null);
const principalYuan = ref("");
const accruedYuan = ref("0");
const feeYuan = ref("0");
const feeCategoryId = ref<string | null>(null);
const paymentAccountId = ref<string | null>(null);
const strategy = ref<PrepaymentStrategy>("shorten_term");
const preview = ref<PrepaymentPreview | null>(null);
const previewError = ref<string | null>(null);

const strategyOptions = computed(() => [
  { label: t("loans.prepay.shortenTerm"), value: "shorten_term" },
  { label: t("loans.prepay.reducePayment"), value: "reduce_payment" },
]);

watch(
  () => [props.show, props.settle, props.remainingPrincipalCents] as const,
  () => {
    if (!props.show) return;
    preview.value = null;
    previewError.value = null;
    if (props.settle) principalYuan.value = String(props.remainingPrincipalCents / 100);
    date.value = date.value ?? null;
  },
  { immediate: true },
);

function parseNonNegative(raw: string): number | null {
  if (raw.trim() === "") return null;
  const cents = yuanToCents(raw);
  if (cents === null || cents < 0) return null;
  return cents;
}

async function runPreview(): Promise<void> {
  if (!props.loan || props.settle) return;
  previewError.value = null;
  const principal = parseNonNegative(principalYuan.value);
  const accrued = parseNonNegative(accruedYuan.value) ?? 0;
  const fee = parseNonNegative(feeYuan.value) ?? 0;
  if (principal === null || principal <= 0) {
    preview.value = null;
    return;
  }
  try {
    preview.value = await store.previewPrepayment(
      props.loan.id,
      principal,
      strategy.value,
      accrued,
      fee,
    );
  } catch (e) {
    preview.value = null;
    previewError.value = errorMessage(e);
  }
}

watch([principalYuan, accruedYuan, feeYuan, strategy], () => {
  void runPreview();
});

async function submit(): Promise<void> {
  if (!props.loan) return;
  if (!date.value) {
    message.warning(t("loans.validation.dateRequired"));
    return;
  }
  const accrued = parseNonNegative(accruedYuan.value);
  const fee = parseNonNegative(feeYuan.value);
  if (accrued === null || fee === null) {
    message.warning(t("loans.validation.amountInvalid"));
    return;
  }
  if (fee > 0 && !feeCategoryId.value) {
    message.warning(t("loans.validation.feeCategoryRequired"));
    return;
  }
  try {
    if (props.settle) {
      await store.settleLoan(
        props.loan.id,
        date.value,
        accrued,
        fee,
        feeCategoryId.value,
        paymentAccountId.value,
      );
      message.success(t("loans.prepay.msgSettleDone"));
    } else {
      const principal = parseNonNegative(principalYuan.value);
      if (principal === null || principal <= 0) {
        message.warning(t("loans.validation.principalInvalid"));
        return;
      }
      await store.executePrepayment(props.loan.id, {
        prepayment_date: date.value,
        principal_cents: principal,
        strategy: strategy.value,
        accrued_interest_cents: accrued,
        fee_cents: fee,
        fee_category_id: feeCategoryId.value,
        payment_account_id: paymentAccountId.value,
      });
      message.success(t("loans.prepay.msgDone"));
    }
    emit("done");
    emit("update:show", false);
  } catch (e) {
    toastError(t("loans.prepay.msgFailed", { msg: errorMessage(e) }));
  }
}
</script>

<template>
  <AppModal
    :show="show"
    preset="card"
    :title="settle ? t('loans.prepay.settleTitle') : t('loans.prepay.title')"
    card-size="md"
    data-testid="loan-prepay-modal"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <NForm label-placement="left" :show-feedback="false" size="small">
      <NSpace vertical :size="12">
        <NFormItem :label="t('loans.prepay.date')">
          <AppDatePicker
            v-model:formatted-value="date"
            type="date"
            value-format="yyyy-MM-dd"
            clearable
            style="width: 180px"
            data-testid="loan-prepay-date"
          />
        </NFormItem>
        <NFormItem v-if="!settle" :label="t('loans.prepay.principal')">
          <NInput
            v-model:value="principalYuan"
            style="width: 180px"
            data-testid="loan-prepay-principal"
          />
        </NFormItem>
        <NFormItem v-if="!settle" :label="t('loans.prepay.strategy')">
          <AppSelect
            v-model:value="strategy"
            :options="strategyOptions"
            style="width: 200px"
            data-testid="loan-prepay-strategy"
          />
        </NFormItem>
        <NFormItem :label="t('loans.prepay.accruedInterest')">
          <NInput
            v-model:value="accruedYuan"
            style="width: 180px"
            data-testid="loan-prepay-accrued"
          />
        </NFormItem>
        <NFormItem :label="t('loans.prepay.fee')">
          <NInput v-model:value="feeYuan" style="width: 180px" data-testid="loan-prepay-fee" />
        </NFormItem>
        <NFormItem :label="t('loans.prepay.feeCategory')">
          <AppSelect
            v-model:value="feeCategoryId"
            :options="expenseCategoryOptions"
            clearable
            style="width: 220px"
            data-testid="loan-prepay-fee-category"
          />
        </NFormItem>
        <NFormItem :label="t('loans.prepay.paymentAccount')">
          <AppSelect
            v-model:value="paymentAccountId"
            :options="fundingAccountOptions"
            clearable
            style="width: 220px"
            data-testid="loan-prepay-payment-account"
          />
        </NFormItem>
        <NSpace v-if="!settle && preview" vertical :size="4" data-testid="loan-prepay-preview">
          <NText>
            {{ t("loans.prepay.previewNewPayment") }}:
            {{ preview.new_payment_cents !== null ? formatAmount(preview.new_payment_cents) : "—" }}
          </NText>
          <NText> {{ t("loans.prepay.previewNewEnd") }}: {{ preview.new_end_date ?? "—" }} </NText>
          <NText>
            {{ t("loans.prepay.previewSaved") }}:
            {{ formatAmount(preview.interest_saved_vs_now_cents) }}
          </NText>
          <NText>
            {{ t("loans.prepay.previewTotalInterestAfter") }}:
            {{ formatAmount(preview.total_interest_after_cents) }}
          </NText>
          <NText>
            {{ t("loans.prepay.previewCurrentTotalInterest") }}:
            {{ formatAmount(preview.current_total_interest_cents) }}
          </NText>
        </NSpace>
        <NAlert
          v-if="!settle && preview && !preview.shorten_term_valid"
          type="warning"
          :show-icon="false"
          data-testid="loan-prepay-shorten-invalid"
        >
          {{ t("loans.prepay.previewShortenInvalid") }}
        </NAlert>
        <NAlert v-if="!settle && previewError" type="error" data-testid="loan-prepay-preview-error">
          {{ previewError }}
        </NAlert>
        <NSpace justify="end">
          <NButton @click="emit('update:show', false)">{{ t("loans.actions.cancel") }}</NButton>
          <NButton type="primary" data-testid="loan-prepay-submit" @click="submit">
            {{ t("loans.actions.confirm") }}
          </NButton>
        </NSpace>
      </NSpace>
    </NForm>
  </AppModal>
</template>
