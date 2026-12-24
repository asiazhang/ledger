import { computed, ref } from "vue";
import { useMessage } from "naive-ui";
import { api } from "@ledger/api";
import { centsToYuan, formatAmount, yuanToCents } from "@ledger/money";
import { buildRefundInput } from "@/transaction/transaction-input";
import { amountExpressionBackfill, judgeAmountText } from "@ledger/utils/field-error";
import { useFieldErrors } from "@ledger/field-errors";
import {
  useEntityCurrency,
  useFormShared,
  usePinnedAccountOptions,
} from "@/composables/useFormShared";
import { t } from "@ledger/i18n";
import type { Transaction } from "@ledger/types";
import { errorMessage } from "@ledger/utils/errors";

export function useRefundForm(options?: {
  onCreated?: () => void;
  fixedTarget?: () => Transaction | null;
}) {
  const { reference, accountOptions: selectableAccountOptions, currencyOptions } = useFormShared();
  const message = useMessage();

  const amountText = ref("");
  const errors = useFieldErrors({
    amount: { text: amountText, judge: judgeAmountText },
  });

  const accountId = ref<string | null>(null);
  const accountOptions = usePinnedAccountOptions(accountId, selectableAccountOptions);
  const refundTargetId = ref<string | null>(null);
  const note = ref("");
  const date = ref(Date.now());

  const fixedTarget = options?.fixedTarget;
  const fixedTx = fixedTarget?.() ?? null;
  if (fixedTx) {
    amountText.value = String(
      centsToYuan(fixedTx.amount_cents, reference.getCurrency(fixedTx.currency_code)),
    );
    accountId.value = fixedTx.account_id;
  }

  const transactions = ref<Transaction[]>([]);

  const expenseTransactions = computed(() =>
    transactions.value.filter((t) => t.kind === "expense"),
  );

  const refundTargetOptions = computed(() =>
    expenseTransactions.value.map((t) => {
      const cat = reference.categoryPath(t.category_id) || "-";
      const cur = reference.getCurrency(t.currency_code);
      const amt = formatAmount(t.amount_native_cents, cur);
      const noteStr = t.note ? ` · ${t.note}` : "";
      return {
        label: `${t.date}  ${amt}  ${cat}${noteStr}`,
        value: t.id,
      };
    }),
  );

  const refundTarget = computed<Transaction | null>(() => {
    const fixed = fixedTarget?.();
    if (fixed) return fixed;
    return refundTargetId.value == null
      ? null
      : (expenseTransactions.value.find((t) => t.id === refundTargetId.value) ?? null);
  });

  const currencyCode = useEntityCurrency(refundTarget);

  const alreadyRefundedCents = computed(() => {
    const target = refundTarget.value;
    if (!target) return 0;
    return transactions.value
      .filter((tx) => tx.kind === "refund" && tx.refund_of_transaction_id === target.id)
      .reduce((sum, tx) => sum + tx.amount_cents, 0);
  });

  const remainingRefundableCents = computed(() => {
    const target = refundTarget.value;
    if (!target) return null;
    return Math.max(0, target.amount_cents - alreadyRefundedCents.value);
  });

  const refundExceedsRemaining = computed(() => {
    const target = refundTarget.value;
    const amountYuan = errors.fields.amount.value.value;
    if (!target || amountYuan == null) return false;
    const amountCents = yuanToCents(amountYuan, reference.getCurrency(target.currency_code));
    if (amountCents == null) return false;
    return amountCents > target.amount_cents - alreadyRefundedCents.value;
  });

  const submitting = ref(false);
  const saveAttempted = ref(false);
  const targetError = computed(
    () => saveAttempted.value && !(fixedTarget?.() ?? refundTargetId.value),
  );
  const hasFieldError = computed(
    () => errors.hasError.value || targetError.value || refundExceedsRemaining.value,
  );

  async function loadTransactions() {
    try {
      transactions.value = (await api.listTransactions()).items;
    } catch {}
  }

  void loadTransactions();

  function resolveAmountInput(): void {
    const backfilled = amountExpressionBackfill(amountText.value);
    if (backfilled !== null) amountText.value = backfilled;
  }

  async function submit() {
    if (submitting.value) return;
    resolveAmountInput();
    saveAttempted.value = true;
    errors.markSaveAttempted();
    if (errors.hasError.value) return;
    const targetId = fixedTarget?.()?.id ?? refundTargetId.value;
    if (!targetId || refundExceedsRemaining.value) return;
    const amount = errors.fields.amount.value.value;
    if (amount == null) return;
    if (amount <= 0) {
      message.warning(t("transactions.refund.warnNoAmount"));
      return;
    }
    submitting.value = true;
    try {
      const input = buildRefundInput({
        amount,
        currencyCode: currencyCode.value,
        currency: reference.getCurrency(currencyCode.value),
        accountId: refundTarget.value?.account_id ?? accountId.value,
        refundOfTransactionId: targetId,
        note: note.value,
        date: date.value,
      });
      await api.createTransaction(input);
      message.success(t("transactions.refund.created"));
      if (!fixedTarget) await loadTransactions();
      amountText.value = "";
      errors.reset();
      saveAttempted.value = false;
      note.value = "";
      refundTargetId.value = null;
      options?.onCreated?.();
    } catch (e) {
      message.error(t("transactions.refund.failed", { msg: errorMessage(e) }));
    } finally {
      submitting.value = false;
    }
  }

  function resetForm() {
    amountText.value = "";
    errors.reset();
    saveAttempted.value = false;
    accountId.value = null;
    refundTargetId.value = null;
    note.value = "";
    date.value = Date.now();
  }

  function markAmountBlurred(): void {
    resolveAmountInput();
    errors.fields.amount.markBlurred();
  }

  return {
    amountText,
    markAmountBlurred,
    amountError: errors.fields.amount.error,
    targetError,
    refundExceedsRemaining,
    remainingRefundableCents,
    submitting,
    hasFieldError,
    currencyCode,
    accountId,
    refundTargetId,
    note,
    date,
    accountOptions,
    currencyOptions,
    expenseTransactions,
    refundTargetOptions,
    refundTarget,
    submit,
    resetForm,
  };
}
