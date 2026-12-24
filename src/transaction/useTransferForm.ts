import { computed, ref } from "vue";
import { useMessage } from "naive-ui";
import { api } from "@ledger/api";
import { centsToYuan } from "@ledger/money";
import { buildTransferInput } from "@/transaction/transaction-input";
import { amountExpressionBackfill, judgeAmountText } from "@ledger/utils/field-error";
import { useFieldErrors } from "@ledger/field-errors";
import {
  useAccountCurrency,
  useFormShared,
  usePinnedAccountOptions,
  utcMidnightTimestamp,
} from "@/composables/useFormShared";
import { useMerchantField } from "@/merchants/useMerchantField";
import { t } from "@ledger/i18n";
import type { TransactionModalRow } from "@ledger/types";
import type { CreateFormDraft, CreatePreset } from "@/transaction/createFormDraft";
import { errorMessage } from "@ledger/utils/errors";

export function useTransferForm(options?: {
  onCreated?: () => void;
  onUpdated?: () => void;
  editing?: () => TransactionModalRow | null;
  prefill?: () => TransactionModalRow | null;
  draft?: () => CreateFormDraft | null;
  preset?: () => CreatePreset | null;
  createdMessage?: () => string;
}) {
  const { reference, accountOptions: selectableAccountOptions, currencyOptions } = useFormShared();
  const message = useMessage();

  const amountText = ref("");
  const errors = useFieldErrors({
    amount: { text: amountText, judge: judgeAmountText },
  });

  const accountId = ref<string | null>(null);
  const toAccountId = ref<string | null>(null);
  const accountOptions = usePinnedAccountOptions(accountId, selectableAccountOptions);
  const currencyCode = useAccountCurrency(accountId);
  const toAccountOptions = usePinnedAccountOptions(
    toAccountId,
    computed(() => {
      const anchorId = accountId.value ?? toAccountId.value;
      if (anchorId == null) return selectableAccountOptions.value;
      const anchor = reference.accountMap.get(anchorId);
      if (!anchor) return selectableAccountOptions.value;
      return selectableAccountOptions.value.filter((o) => {
        const acc = reference.accountMap.get(o.value);
        return acc && acc.currency_code === anchor.currency_code;
      });
    }),
  );
  const toEndCurrencyError = computed(() => {
    const from = accountId.value == null ? undefined : reference.accountMap.get(accountId.value);
    const to = toAccountId.value == null ? undefined : reference.accountMap.get(toAccountId.value);
    return from != null && to != null && from.currency_code !== to.currency_code;
  });
  const note = ref("");
  const date = ref(Date.now());
  const submitting = ref(false);
  const saveAttempted = ref(false);
  const fromAccountError = computed(() => saveAttempted.value && !accountId.value);
  const sameAccountError = computed(
    () =>
      saveAttempted.value &&
      accountId.value != null &&
      toAccountId.value != null &&
      accountId.value === toAccountId.value,
  );
  const toAccountError = computed(
    () => saveAttempted.value && (!toAccountId.value || sameAccountError.value),
  );
  const hasFieldError = computed(
    () => errors.hasError.value || fromAccountError.value || toAccountError.value,
  );

  const editingTx = options?.editing?.() ?? null;
  const draftTx = editingTx ? null : (options?.draft?.() ?? null);
  const prefillTx = editingTx || draftTx ? null : (options?.prefill?.() ?? null);
  const { merchantRef, merchantOptions, pendingNewMerchantName, resolveMerchantId } =
    useMerchantField(editingTx?.merchant_id ?? null);
  if (editingTx) {
    amountText.value = String(
      centsToYuan(editingTx.amount_cents, reference.getCurrency(editingTx.currency_code)),
    );
    accountId.value = editingTx.account_id;
    toAccountId.value = editingTx.to_account_id;
    merchantRef.value = editingTx.merchant_id;
    note.value = editingTx.note ?? "";
    date.value = utcMidnightTimestamp(editingTx.date);
  } else if (prefillTx) {
    amountText.value = String(
      centsToYuan(prefillTx.amount_cents, reference.getCurrency(prefillTx.currency_code)),
    );
    accountId.value = prefillTx.account_id;
    toAccountId.value = prefillTx.to_account_id;
    merchantRef.value = prefillTx.merchant_id;
    note.value = prefillTx.note ?? "";
  } else {
    const preset = options?.preset?.() ?? null;
    if (preset?.accountId != null) accountId.value = preset.accountId;
    if (preset?.toAccountId != null) toAccountId.value = preset.toAccountId;
    if (draftTx) {
      amountText.value = draftTx.amountText;
      date.value = draftTx.date;
      note.value = draftTx.note;
      if (draftTx.accountId !== undefined) accountId.value = draftTx.accountId;
    }
  }

  function resolveAmountInput(): void {
    const backfilled = amountExpressionBackfill(amountText.value);
    if (backfilled !== null) amountText.value = backfilled;
  }

  async function submitInternal(recordAnother: boolean) {
    if (submitting.value) return;
    resolveAmountInput();
    saveAttempted.value = true;
    errors.markSaveAttempted();
    if (errors.hasError.value) return;
    if (!accountId.value || !toAccountId.value || accountId.value === toAccountId.value) return;
    if (toEndCurrencyError.value) return;
    const amount = errors.fields.amount.value.value;
    if (amount == null) return;
    if (amount <= 0) {
      message.warning(t("transactions.form.warnAmount"));
      return;
    }
    submitting.value = true;
    const editing = options?.editing?.() ?? null;
    try {
      const merchantId = await resolveMerchantId();
      const input = buildTransferInput({
        amount,
        currencyCode: currencyCode.value,
        currency: reference.getCurrency(currencyCode.value),
        accountId: accountId.value,
        toAccountId: toAccountId.value,
        merchantId,
        loanId: editing?.loan_id ?? null,
        note: note.value,
        sourceOrderNo: editing?.source_order_no ?? null,
        date: date.value,
      });
      if (editing) {
        await api.updateTransaction(editing.id, input);
        message.success(t("transactions.form.changesSaved"));
        options?.onUpdated?.();
      } else {
        await api.createTransaction(input);
        message.success(options?.createdMessage?.() ?? t("transactions.form.transferCreated"));
        amountText.value = "";
        errors.reset();
        saveAttempted.value = false;
        note.value = "";
        if (!recordAnother) {
          options?.onCreated?.();
        }
      }
    } catch (e) {
      message.error(
        editing
          ? t("transactions.form.saveFailed", { msg: errorMessage(e) })
          : t("transactions.form.createFailed", { msg: errorMessage(e) }),
      );
    } finally {
      submitting.value = false;
    }
  }

  function resetForm() {
    amountText.value = "";
    errors.reset();
    saveAttempted.value = false;
    accountId.value = null;
    toAccountId.value = null;
    merchantRef.value = null;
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
    fromAccountError,
    toAccountError,
    sameAccountError,
    submitting,
    hasFieldError,
    currencyCode,
    accountId,
    toAccountId,
    toAccountOptions,
    toEndCurrencyError,
    merchantRef,
    merchantOptions,
    pendingNewMerchantName,
    note,
    date,
    accountOptions,
    currencyOptions,
    submit: () => submitInternal(false),
    submitAndRecordAnother: () => submitInternal(true),
    resetForm,
  };
}
