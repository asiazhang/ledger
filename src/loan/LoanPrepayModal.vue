<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { NAlert, NButton, NForm, NFormItem, NInput, NSpace, NText, useMessage } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import { t } from "@ledger/i18n";
import { toastError } from "@ledger/loadable";
import { errorMessage } from "@ledger/utils/errors";
import { centsToYuan, formatAmount, yuanToCents } from "@ledger/money";
import { createLatestWins } from "@ledger/latest-wins";
import { useLoansStore } from "@/loan/loans";
import { useLoanOptions } from "@/loan/useLoanOptions";
import { formFieldHint, formFieldStack } from "@/loan/loan-guide.css";
import type { Currency, Loan, PrepaymentPreview, PrepaymentStrategy } from "@ledger/types";

const PREVIEW_DEBOUNCE_MS = 200;

const props = defineProps<{
  show: boolean;
  loan: Loan | null;
  currency?: Currency;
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

let previewTimer: ReturnType<typeof setTimeout> | null = null;
const previewLatest = createLatestWins();

function clearPreviewTimer(): void {
  if (previewTimer !== null) {
    clearTimeout(previewTimer);
    previewTimer = null;
  }
}

onBeforeUnmount(() => {
  clearPreviewTimer();
});

const strategyOptions = computed(() => [
  { label: t("loans.prepay.shortenTerm"), value: "shorten_term" },
  { label: t("loans.prepay.reducePayment"), value: "reduce_payment" },
]);

const feeCents = computed(() => parseNonNegative(feeYuan.value) ?? 0);

const shortenInvalid = computed(
  () => !props.settle && !!preview.value && !preview.value.shorten_term_valid,
);

function resetForm(): void {
  clearPreviewTimer();
  previewLatest.invalidate();
  preview.value = null;
  previewError.value = null;
  date.value = null;
  accruedYuan.value = "0";
  feeYuan.value = "0";
  feeCategoryId.value = null;
  paymentAccountId.value = null;
  strategy.value = "shorten_term";
  principalYuan.value = props.settle
    ? String(centsToYuan(props.remainingPrincipalCents, props.currency))
    : "";
}

watch(
  () => [props.show, props.settle, props.remainingPrincipalCents] as const,
  () => {
    if (!props.show) {
      clearPreviewTimer();
      return;
    }
    resetForm();
  },
  { immediate: true },
);

function parseNonNegative(raw: string): number | null {
  if (raw.trim() === "") return null;
  const cents = yuanToCents(raw, props.currency);
  if (cents === null || cents < 0) return null;
  return cents;
}

async function runPreview(): Promise<void> {
  if (!props.show || !props.loan || props.settle) return;
  previewError.value = null;
  const principal = parseNonNegative(principalYuan.value);
  const accrued = parseNonNegative(accruedYuan.value) ?? 0;
  const fee = parseNonNegative(feeYuan.value) ?? 0;
  if (principal === null || principal <= 0) {
    preview.value = null;
    return;
  }
  const token = previewLatest.begin();
  try {
    const result = await store.previewPrepayment(
      props.loan.id,
      principal,
      strategy.value,
      accrued,
      fee,
    );
    if (token.isStale()) return;
    preview.value = result;
  } catch (e) {
    if (token.isStale()) return;
    preview.value = null;
    previewError.value = errorMessage(e);
  }
}

watch([principalYuan, accruedYuan, feeYuan, strategy], () => {
  clearPreviewTimer();
  if (!props.show || props.settle) return;
  previewTimer = setTimeout(() => {
    void runPreview();
  }, PREVIEW_DEBOUNCE_MS);
});

async function submit(): Promise<void> {
  if (!props.loan || shortenInvalid.value) return;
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
        fee_category_id: fee > 0 ? feeCategoryId.value : null,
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
        <NText depth="3">
          {{ t("loans.prepay.remainingBalanceHint") }}:
          {{ formatAmount(remainingPrincipalCents, currency) }}
        </NText>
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
          <div :class="formFieldStack">
            <AppSelect
              v-model:value="strategy"
              :options="strategyOptions"
              style="width: 200px"
              data-testid="loan-prepay-strategy"
            />
            <span :class="formFieldHint" data-testid="loan-prepay-strategy-hint">
              {{ t(`loans.hints.prepayStrategy.${strategy}`) }}
            </span>
          </div>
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
        <NFormItem v-if="feeCents > 0" :label="t('loans.prepay.feeCategory')">
          <AppSelect
            v-model:value="feeCategoryId"
            :options="expenseCategoryOptions"
            filterable
            clearable
            style="width: 220px"
            data-testid="loan-prepay-fee-category"
          />
        </NFormItem>
        <NFormItem :label="t('loans.prepay.paymentAccount')">
          <AppSelect
            v-model:value="paymentAccountId"
            :options="fundingAccountOptions"
            filterable
            clearable
            style="width: 220px"
            data-testid="loan-prepay-payment-account"
          />
        </NFormItem>
        <NSpace v-if="!settle && preview" vertical :size="4" data-testid="loan-prepay-preview">
          <NText>
            {{ t("loans.prepay.previewNewPayment") }}:
            {{
              preview.new_payment_cents !== null
                ? formatAmount(preview.new_payment_cents, currency)
                : "—"
            }}
          </NText>
          <NText> {{ t("loans.prepay.previewNewEnd") }}: {{ preview.new_end_date ?? "—" }} </NText>
          <NText>
            {{ t("loans.prepay.previewRemainingPeriods") }}:
            {{ t("loans.prepay.previewPeriodsUnit", { n: preview.remaining_periods }) }}
            <template v-if="preview.required_periods !== null">
              ({{ t("loans.prepay.previewRequiredPeriods") }}:
              {{ t("loans.prepay.previewPeriodsUnit", { n: preview.required_periods }) }})
            </template>
          </NText>
          <NText>
            {{ t("loans.prepay.previewSaved") }}:
            {{ formatAmount(preview.interest_saved_vs_now_cents, currency) }}
          </NText>
          <NText>
            {{ t("loans.prepay.previewTotalInterestAfter") }}:
            {{ formatAmount(preview.total_interest_after_cents, currency) }}
          </NText>
          <NText>
            {{ t("loans.prepay.previewCurrentTotalInterest") }}:
            {{ formatAmount(preview.current_total_interest_cents, currency) }}
          </NText>
        </NSpace>
        <NAlert
          v-if="shortenInvalid"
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
          <NButton
            type="primary"
            :disabled="shortenInvalid"
            data-testid="loan-prepay-submit"
            @click="submit"
          >
            {{ t("loans.actions.confirm") }}
          </NButton>
        </NSpace>
      </NSpace>
    </NForm>
  </AppModal>
</template>
