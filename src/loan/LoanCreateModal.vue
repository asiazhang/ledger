<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  NAlert,
  NButton,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NSpace,
  NText,
  useMessage,
} from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import InfoTip from "@/components/InfoTip.vue";
import { formFieldHint, formFieldStack, labelWithTip } from "@/loan/loan-guide.css";
import { t } from "@ledger/i18n";
import { toastError } from "@ledger/loadable";
import { errorMessage } from "@ledger/utils/errors";
import { formatAmount, yuanToCents } from "@ledger/money";
import { useAppStore } from "@/stores/app";
import { useReferenceStore } from "@/stores/reference";
import { useLoansStore } from "@/loan/loans";
import { useLoanOptions } from "@/loan/useLoanOptions";
import type {
  CreateLoanInput,
  CreateLoanMode,
  CreateLoanPreview,
  RepaymentMethod,
} from "@ledger/types";

const props = defineProps<{ show: boolean }>();
const emit = defineEmits<{ "update:show": [value: boolean]; created: [loanId: string] }>();

const message = useMessage();
const app = useAppStore();
const reference = useReferenceStore();
const store = useLoansStore();
const {
  currencyOptions,
  fundingAccountOptions,
  debtAccountOptions,
  expenseCategoryOptions,
  accountCurrency,
} = useLoanOptions();

type ModeKind = "bind_existing" | "new_debt_mid_stream" | "new_debt_new_loan";
type DisbursementKind = "funding_account" | "black_hole";

const modeKind = ref<ModeKind>("new_debt_new_loan");
const disbursementKind = ref<DisbursementKind>("funding_account");
const name = ref("");
const method = ref<RepaymentMethod>("equal_payment");
const ratePercent = ref<string>("");
const totalPeriods = ref<number | null>(null);
const repaymentDay = ref<number | null>(null);
const firstRepaymentDate = ref<string | null>(null);
const interestCategoryId = ref<string | null>(null);
const paymentAccountId = ref<string | null>(null);
const debtAccountId = ref<string | null>(null);
const debtAccountName = ref("");
const currencyCode = ref<string>(app.defaultCurrency);
const principalYuan = ref("");
const disbursementAccountId = ref<string | null>(null);
const disbursementDate = ref<string | null>(null);
const preview = ref<CreateLoanPreview | null>(null);
const previewError = ref<string | null>(null);

const methodOptions = computed(() =>
  (["equal_payment", "equal_principal", "interest_only"] as RepaymentMethod[]).map((value) => ({
    label: t(`loans.method.${value}`),
    value,
  })),
);

const modeOptions = computed(() => [
  { label: t("loans.create.modeBind"), value: "bind_existing" },
  { label: t("loans.create.modeMidStream"), value: "new_debt_mid_stream" },
  { label: t("loans.create.modeNewLoan"), value: "new_debt_new_loan" },
]);

const disbursementOptions = computed(() => [
  { label: t("loans.create.disbursementFunding"), value: "funding_account" },
  { label: t("loans.create.disbursementBlackHole"), value: "black_hole" },
]);

const loanCurrency = computed(() => {
  if (modeKind.value === "bind_existing") return accountCurrency(debtAccountId.value);
  return currencyCode.value || null;
});

const selectedCurrency = computed(() =>
  loanCurrency.value ? reference.getCurrency(loanCurrency.value) : undefined,
);

function resetForm(): void {
  modeKind.value = "new_debt_new_loan";
  disbursementKind.value = "funding_account";
  name.value = "";
  method.value = "equal_payment";
  ratePercent.value = "";
  totalPeriods.value = null;
  repaymentDay.value = null;
  firstRepaymentDate.value = null;
  interestCategoryId.value = null;
  paymentAccountId.value = null;
  debtAccountId.value = null;
  debtAccountName.value = "";
  currencyCode.value = app.defaultCurrency;
  principalYuan.value = "";
  disbursementAccountId.value = null;
  disbursementDate.value = null;
  preview.value = null;
  previewError.value = null;
}

watch(
  () => props.show,
  (visible) => {
    if (!visible) return;
    resetForm();
  },
);

function parseRateBps(): number | null {
  const parsed = Number(ratePercent.value);
  if (ratePercent.value.trim() === "" || Number.isNaN(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100);
}

function buildMode(forPreview: boolean): CreateLoanMode | null {
  const principalCents = yuanToCents(principalYuan.value, selectedCurrency.value);
  if (principalCents === null || principalCents <= 0) return null;
  if (modeKind.value === "bind_existing") {
    return {
      kind: "bind_existing",
      debt_account_id: debtAccountId.value ?? "",
      remaining_principal_cents: principalCents,
    };
  }
  if (modeKind.value === "new_debt_mid_stream") {
    return {
      kind: "new_debt_mid_stream",
      debt_account_name: debtAccountName.value.trim() || name.value.trim(),
      currency_code: currencyCode.value,
      remaining_principal_cents: principalCents,
    };
  }
  const date = disbursementDate.value ?? firstRepaymentDate.value ?? "";
  void forPreview;
  return {
    kind: "new_debt_new_loan",
    debt_account_name: debtAccountName.value.trim() || name.value.trim(),
    currency_code: currencyCode.value,
    principal_cents: principalCents,
    disbursement:
      disbursementKind.value === "funding_account"
        ? { kind: "funding_account", account_id: disbursementAccountId.value ?? "", date }
        : { kind: "black_hole", date },
  };
}

function validate(forPreview: boolean): CreateLoanInput | null {
  if (!forPreview && !name.value.trim()) {
    message.warning(t("loans.validation.nameRequired"));
    return null;
  }
  const rateBps = parseRateBps();
  if (rateBps === null) {
    message.warning(t("loans.validation.rateInvalid"));
    return null;
  }
  if (
    totalPeriods.value === null ||
    !Number.isInteger(totalPeriods.value) ||
    totalPeriods.value <= 0
  ) {
    message.warning(t("loans.validation.periodsInvalid"));
    return null;
  }
  if (
    repaymentDay.value === null ||
    !Number.isInteger(repaymentDay.value) ||
    repaymentDay.value < 1 ||
    repaymentDay.value > 31
  ) {
    message.warning(t("loans.validation.repaymentDayInvalid"));
    return null;
  }
  if (!firstRepaymentDate.value) {
    message.warning(t("loans.validation.dateRequired"));
    return null;
  }
  const principalCents = yuanToCents(principalYuan.value, selectedCurrency.value);
  if (principalCents === null || principalCents <= 0) {
    message.warning(t("loans.validation.principalInvalid"));
    return null;
  }
  const mode = buildMode(forPreview);
  if (!mode) {
    message.warning(t("loans.validation.principalInvalid"));
    return null;
  }
  if (!forPreview) {
    if (!paymentAccountId.value || !interestCategoryId.value) {
      message.warning(t("loans.validation.accountsRequired"));
      return null;
    }
    if (modeKind.value === "bind_existing" && !debtAccountId.value) {
      message.warning(t("loans.validation.debtAccountRequired"));
      return null;
    }
    if (
      modeKind.value === "new_debt_new_loan" &&
      disbursementKind.value === "funding_account" &&
      !disbursementAccountId.value
    ) {
      message.warning(t("loans.validation.disbursementAccountRequired"));
      return null;
    }
    if (!disbursementDate.value && modeKind.value === "new_debt_new_loan") {
      message.warning(t("loans.validation.dateRequired"));
      return null;
    }
    const currency = loanCurrency.value;
    const paymentCurrency = accountCurrency(paymentAccountId.value);
    if (currency && paymentCurrency && currency !== paymentCurrency) {
      message.warning(t("loans.validation.currencyMismatch"));
      return null;
    }
  }
  return {
    name: name.value.trim() || t("loans.create.previewFallbackName"),
    repayment_method: method.value,
    annual_rate_bps: rateBps,
    total_periods: totalPeriods.value,
    repayment_day: repaymentDay.value,
    first_repayment_date: firstRepaymentDate.value,
    interest_category_id: interestCategoryId.value ?? "",
    default_payment_account_id: paymentAccountId.value ?? "",
    mode,
  };
}

async function runPreview(): Promise<void> {
  previewError.value = null;
  const input = validate(true);
  if (!input) return;
  try {
    preview.value = await store.previewCreateLoan(input);
  } catch (e) {
    previewError.value = errorMessage(e);
  }
}

async function submit(): Promise<void> {
  const input = validate(false);
  if (!input) return;
  try {
    const result = await store.createLoan(input);
    message.success(t("loans.create.msgCreated"));
    if (result.discrepancy) {
      message.warning(
        `${t("loans.columns.remaining")}: ${formatAmount(-result.discrepancy.debt_balance_cents, selectedCurrency.value)} / ${formatAmount(result.discrepancy.entered_remaining_principal_cents, selectedCurrency.value)}`,
      );
    }
    emit("created", result.loan_id);
    emit("update:show", false);
  } catch (e) {
    toastError(t("loans.create.msgFailed", { msg: errorMessage(e) }));
  }
}

function close() {
  emit("update:show", false);
}
</script>

<template>
  <AppModal
    :show="show"
    preset="card"
    :title="t('loans.create.title')"
    card-size="lg"
    data-testid="loan-create-modal"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <NForm label-placement="left" :show-feedback="false" size="small">
      <NSpace vertical :size="12">
        <NAlert type="info" :show-icon="false" data-testid="loan-plain-create">
          {{ t("loans.plainCreate") }}
        </NAlert>
        <NFormItem :label="t('loans.create.mode')">
          <div :class="formFieldStack">
            <AppSelect
              v-model:value="modeKind"
              :options="modeOptions"
              style="width: 260px"
              data-testid="loan-create-mode"
            />
            <span :class="formFieldHint" data-testid="loan-create-mode-hint">
              {{ t(`loans.hints.mode.${modeKind}`) }}
            </span>
          </div>
        </NFormItem>
        <NFormItem :label="t('loans.create.name')">
          <NInput
            v-model:value="name"
            :placeholder="t('loans.create.name')"
            data-testid="loan-create-name"
          />
        </NFormItem>
        <NFormItem :label="t('loans.create.method')">
          <div :class="formFieldStack">
            <AppSelect
              v-model:value="method"
              :options="methodOptions"
              style="width: 200px"
              data-testid="loan-create-method"
            />
            <span :class="formFieldHint" data-testid="loan-create-method-hint">
              {{ t(`loans.hints.method.${method}`) }}
            </span>
          </div>
        </NFormItem>
        <NFormItem :label="t('loans.create.annualRate')">
          <NInput
            v-model:value="ratePercent"
            placeholder="3.10"
            style="width: 160px"
            data-testid="loan-create-rate"
          />
        </NFormItem>
        <NFormItem :label="t('loans.create.totalPeriods')">
          <NInputNumber
            v-model:value="totalPeriods"
            :min="1"
            style="width: 160px"
            data-testid="loan-create-periods"
          />
        </NFormItem>
        <NFormItem :label="t('loans.create.repaymentDay')">
          <NInputNumber
            v-model:value="repaymentDay"
            :min="1"
            :max="31"
            style="width: 160px"
            data-testid="loan-create-repayment-day"
          />
        </NFormItem>
        <NFormItem :label="t('loans.create.firstRepaymentDate')">
          <AppDatePicker
            v-model:formatted-value="firstRepaymentDate"
            type="date"
            value-format="yyyy-MM-dd"
            clearable
            style="width: 180px"
            data-testid="loan-create-first-date"
          />
        </NFormItem>
        <NFormItem>
          <template #label>
            <span :class="labelWithTip">
              <span>{{ t("loans.create.interestCategory") }}</span>
              <InfoTip :text="t('loans.hints.interestCategory')" />
            </span>
          </template>
          <AppSelect
            v-model:value="interestCategoryId"
            :options="expenseCategoryOptions"
            filterable
            clearable
            style="width: 220px"
            data-testid="loan-create-interest-category"
          />
        </NFormItem>
        <NFormItem>
          <template #label>
            <span :class="labelWithTip">
              <span>{{ t("loans.create.paymentAccount") }}</span>
              <InfoTip :text="t('loans.hints.paymentAccount')" />
            </span>
          </template>
          <AppSelect
            v-model:value="paymentAccountId"
            :options="fundingAccountOptions"
            filterable
            clearable
            style="width: 220px"
            data-testid="loan-create-payment-account"
          />
        </NFormItem>
        <template v-if="modeKind === 'bind_existing'">
          <NFormItem :label="t('loans.create.debtAccount')">
            <AppSelect
              v-model:value="debtAccountId"
              :options="debtAccountOptions"
              filterable
              clearable
              style="width: 220px"
              data-testid="loan-create-debt-account"
            />
          </NFormItem>
          <NFormItem>
            <template #label>
              <span :class="labelWithTip">
                <span>{{ t("loans.create.remainingPrincipal") }}</span>
                <InfoTip :text="t('loans.hints.remainingPrincipal')" />
              </span>
            </template>
            <NInput
              v-model:value="principalYuan"
              style="width: 180px"
              data-testid="loan-create-principal"
            />
          </NFormItem>
        </template>
        <template v-else>
          <NFormItem :label="t('loans.create.debtAccountName')">
            <NInput
              v-model:value="debtAccountName"
              style="width: 220px"
              data-testid="loan-create-debt-name"
            />
          </NFormItem>
          <NFormItem :label="t('loans.create.currency')">
            <AppSelect
              v-model:value="currencyCode"
              :options="currencyOptions"
              style="width: 200px"
              data-testid="loan-create-currency"
            />
          </NFormItem>
          <NFormItem>
            <template #label>
              <span :class="labelWithTip">
                <span>{{
                  modeKind === "new_debt_mid_stream"
                    ? t("loans.create.remainingPrincipal")
                    : t("loans.create.principal")
                }}</span>
                <InfoTip
                  v-if="modeKind === 'new_debt_mid_stream'"
                  :text="t('loans.hints.remainingPrincipal')"
                />
              </span>
            </template>
            <NInput
              v-model:value="principalYuan"
              style="width: 180px"
              data-testid="loan-create-principal"
            />
          </NFormItem>
        </template>
        <template v-if="modeKind === 'new_debt_new_loan'">
          <NFormItem :label="t('loans.create.disbursementKind')">
            <div :class="formFieldStack">
              <AppSelect
                v-model:value="disbursementKind"
                :options="disbursementOptions"
                style="width: 220px"
                data-testid="loan-create-disbursement-kind"
              />
              <span :class="formFieldHint" data-testid="loan-create-disbursement-hint">
                {{ t(`loans.hints.disbursement.${disbursementKind}`) }}
              </span>
            </div>
          </NFormItem>
          <NFormItem
            v-if="disbursementKind === 'funding_account'"
            :label="t('loans.create.disbursementAccount')"
          >
            <AppSelect
              v-model:value="disbursementAccountId"
              :options="fundingAccountOptions"
              filterable
              clearable
              style="width: 220px"
              data-testid="loan-create-disbursement-account"
            />
          </NFormItem>
          <NFormItem :label="t('loans.create.disbursementDate')">
            <AppDatePicker
              v-model:formatted-value="disbursementDate"
              type="date"
              value-format="yyyy-MM-dd"
              clearable
              style="width: 180px"
              data-testid="loan-create-disbursement-date"
            />
          </NFormItem>
        </template>
        <NSpace align="center" :size="12">
          <NButton data-testid="loan-create-preview" @click="runPreview">
            {{ t("loans.create.preview") }}
          </NButton>
          <NText v-if="preview" depth="3" data-testid="loan-create-preview-result">
            {{ t("loans.create.previewFirst") }}
            {{ formatAmount(preview.first_payment_cents, selectedCurrency) }} ({{
              t("loans.create.previewFirstPrincipal")
            }}
            {{ formatAmount(preview.first_principal_cents, selectedCurrency) }} ·
            {{ t("loans.create.previewFirstInterest") }}
            {{ formatAmount(preview.first_interest_cents, selectedCurrency) }} ·
            {{ preview.first_due_date }}) · {{ t("loans.create.previewTotalInterest") }}
            {{ formatAmount(preview.total_interest_cents, selectedCurrency) }} ·
            {{ t("loans.create.previewTotalPayment") }}
            {{ formatAmount(preview.total_payment_cents, selectedCurrency) }}
          </NText>
        </NSpace>
        <NAlert v-if="previewError" type="error" data-testid="loan-create-preview-error">
          {{ previewError }}
        </NAlert>
        <NSpace justify="end">
          <NButton @click="close">{{ t("loans.actions.cancel") }}</NButton>
          <NButton type="primary" data-testid="loan-create-submit" @click="submit">
            {{ t("loans.create.submit") }}
          </NButton>
        </NSpace>
      </NSpace>
    </NForm>
  </AppModal>
</template>
