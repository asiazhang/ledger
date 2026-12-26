import { computed, ref } from "vue";
import type { TreeSelectOption } from "naive-ui";
import { useMessage } from "naive-ui";
import { useReferenceStore } from "@/stores/reference";
import {
  useAccountCurrency,
  useFormShared,
  usePinnedAccountOptions,
} from "@/composables/useFormShared";
import { resolveMerchantRef } from "@/merchants/resolve-merchant";
import { api } from "@ledger/api";
import { errorMessage } from "@ledger/utils/errors";
import { t } from "@ledger/i18n";
import { scheduledRecurrenceLabel } from "@ledger/scheduled-plan-list";
import { useFieldErrors } from "@ledger/field-errors";
import { amountExpressionBackfill, judgeAmountText } from "@ledger/utils/field-error";
import { centsToYuan, yuanToCents } from "@ledger/money";
import { todayStr } from "@ledger/utils/date";
import type {
  CreateScheduledInput,
  RecurrenceType,
  ScheduledKind,
  ScheduledTransactionWithExt,
} from "@ledger/types";

interface ScheduledPlanSpecificFields {
  total_amount_cents?: number | null;
  total_occurrences?: number | null;
  to_account_id?: string | null;
}

export interface ScheduledPlanCreateSpec {
  kind: ScheduledKind;
  amountCents: number;
  merchantId: string | null;
  specific?: ScheduledPlanSpecificFields;
}

export interface ScheduledPlanSubmitSpec {
  kind: ScheduledKind;
  amountCents: number;
  specific?: ScheduledPlanSpecificFields;
}

type SubmitSuccessCallback = () => void | Promise<void>;

export interface UseScheduledPlanFormOptions {
  onSubmitted?: SubmitSuccessCallback;
}

const CREATE_SUCCESS_KEY: Record<ScheduledKind, string> = {
  subscription: "scheduled.toast.subscriptionCreated",
  installment: "scheduled.toast.installmentCreated",
  scheduled_transfer: "scheduled.toast.transferCreated",
};

export function useScheduledPlanForm(options: UseScheduledPlanFormOptions = {}) {
  const { onSubmitted } = options;
  const reference = useReferenceStore();
  const { accountOptions: selectableAccountOptions, currencyOptions } = useFormShared();
  const message = useMessage();

  const note = ref("");
  const amountText = ref("");
  const fieldErrors = useFieldErrors({
    amount: { text: amountText, judge: judgeAmountText },
  });
  const submitting = ref(false);
  const saveAttempted = ref(false);

  const accountId = ref<string | null>(null);
  const accountOptions = usePinnedAccountOptions(accountId, selectableAccountOptions);
  const categoryId = ref<string | null>(null);
  const merchantRef = ref<string | null>(null);
  const currencyCode = useAccountCurrency(accountId);
  const recurrenceType = ref<RecurrenceType>("monthly");
  const recurrenceInterval = ref(1);
  const recurrenceDay = ref<number | null>(null);
  const startDate = ref(todayStr());

  const amountError = fieldErrors.fields.amount.error;
  const amountStatus = computed(() => (amountError.value ? "error" : undefined));
  const amountCents = computed(() => {
    const yuan = fieldErrors.fields.amount.value.value;
    return yuan === null ? null : yuanToCents(yuan, reference.getCurrency(currencyCode.value));
  });

  function resolveAmountInput() {
    const backfilled = amountExpressionBackfill(amountText.value);
    if (backfilled !== null) amountText.value = backfilled;
  }

  function markAmountBlurred() {
    resolveAmountInput();
    fieldErrors.fields.amount.markBlurred();
  }

  function markSaveAttempted() {
    saveAttempted.value = true;
    fieldErrors.markSaveAttempted();
  }

  const accountError = computed(() => saveAttempted.value && !accountId.value);
  const hasFieldError = computed(() => fieldErrors.hasError.value || accountError.value);

  const recurrenceExample = computed(() => {
    const label = scheduledRecurrenceLabel(recurrenceType.value, recurrenceInterval.value);
    if (recurrenceType.value === "monthly" && recurrenceDay.value != null) {
      return t("scheduled.form.recurrenceExampleMonthlyDay", {
        day: recurrenceDay.value,
        interval: recurrenceInterval.value,
        label,
      });
    }
    return t("scheduled.form.recurrenceExample", { label, date: startDate.value });
  });

  const categoryTreeOptions = computed(
    () => reference.treeCategoryOptions("expense") as unknown as TreeSelectOption[],
  );

  const merchantOptions = computed<{ label: string; value: string }[]>(() =>
    reference.merchants.map((m) => ({ label: m.name, value: m.id })),
  );

  function reset() {
    note.value = "";
    amountText.value = "";
    fieldErrors.reset();
    saveAttempted.value = false;
    accountId.value = null;
    categoryId.value = null;
    merchantRef.value = null;
    recurrenceType.value = "monthly";
    recurrenceInterval.value = 1;
    recurrenceDay.value = null;
    startDate.value = todayStr();
  }

  function prefillFromPlan(plan: ScheduledTransactionWithExt) {
    reset();
    const core = plan.core;
    amountText.value = String(
      centsToYuan(core.amount_cents, reference.getCurrency(core.currency_code)),
    );
    note.value = core.note ?? "";
    accountId.value = core.account_id;
    categoryId.value = core.category_id;
    merchantRef.value = plan.merchant_id;
    recurrenceType.value = core.recurrence_type;
    recurrenceInterval.value = core.recurrence_interval;
    recurrenceDay.value = null;
    startDate.value = todayStr();
  }

  async function resolveMerchant(editingMerchantId: string | null = null): Promise<string | null> {
    return resolveMerchantRef(merchantRef.value, editingMerchantId);
  }

  function buildCreateInput(spec: ScheduledPlanCreateSpec): CreateScheduledInput {
    return {
      kind: spec.kind,
      account_id: accountId.value!,
      category_id: categoryId.value,
      merchant_id: spec.merchantId,
      amount_cents: spec.amountCents,
      currency_code: currencyCode.value,
      recurrence_type: recurrenceType.value,
      recurrence_interval: recurrenceInterval.value,
      recurrence_day: recurrenceDay.value,
      start_date: startDate.value,
      note: note.value.trim() || null,
      ...spec.specific,
    };
  }

  async function submitCreate(spec: ScheduledPlanSubmitSpec): Promise<void> {
    if (submitting.value) return;
    submitting.value = true;
    try {
      const merchantId = spec.kind === "scheduled_transfer" ? null : await resolveMerchant();
      await api.createScheduledTransaction(
        buildCreateInput({
          kind: spec.kind,
          amountCents: spec.amountCents,
          merchantId,
          specific: spec.specific,
        }),
      );
      message.success(t(CREATE_SUCCESS_KEY[spec.kind]));
      reset();
      await onSubmitted?.();
    } catch (e) {
      message.error(t("scheduled.toast.createFailed", { message: errorMessage(e) }));
    } finally {
      submitting.value = false;
    }
  }

  return {
    draft: {
      note,
      accountId,
      categoryId,
      merchantRef,
      currencyCode,
      recurrenceType,
      recurrenceInterval,
      recurrenceDay,
      startDate,
      recurrenceExample,
    },
    amount: {
      text: amountText,
      cents: amountCents,
      error: amountError,
      status: amountStatus,
      resolveInput: resolveAmountInput,
      markBlurred: markAmountBlurred,
    },
    validation: {
      accountError,
      hasFieldError,
      markSaveAttempted,
    },
    options: {
      accountOptions,
      currencyOptions,
      categoryTreeOptions,
      merchantOptions,
    },
    submitting,
    reset,
    prefillFromPlan,
    resolveMerchant,
    buildCreateInput,
    submitCreate,
  };
}

export type ScheduledPlanForm = ReturnType<typeof useScheduledPlanForm>;
