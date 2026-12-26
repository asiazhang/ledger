import { computed, ref } from "vue";
import { api } from "@ledger/api";
import { buildTransferInput } from "@/transaction/transaction-input";
import { usePinnedAccountOptions } from "@/composables/useFormShared";
import { useTransactionEntryBase } from "@/transaction/useTransactionEntryBase";
import { t } from "@ledger/i18n";
import type { TransactionModalRow } from "@ledger/types";
import type { CreateFormDraft, CreatePreset } from "@/transaction/createFormDraft";

export function useTransferForm(options?: {
  onCreated?: () => void;
  onUpdated?: () => void;
  editing?: () => TransactionModalRow | null;
  prefill?: () => TransactionModalRow | null;
  draft?: () => CreateFormDraft | null;
  restoreDraft?: () => boolean;
  preset?: () => CreatePreset | null;
  createdMessage?: () => string;
}) {
  const base = useTransactionEntryBase({
    editing: options?.editing,
    prefill: options?.prefill,
    draft: options?.draft,
    restoreDraft: options?.restoreDraft,
    preset: options?.preset,
  });

  const {
    reference,
    selectableAccountOptions,
    currencyOptions,
    message,
    amountText,
    errors,
    note,
    date,
    submitting,
    saveAttempted,
    editingTx,
    prefillTx,
    accountId,
    accountOptions,
    currencyCode,
    merchantRef,
    merchantOptions,
    pendingNewMerchantName,
    resolveMerchantId,
    markAmountBlurred,
    resetBaseForm,
    runSubmit,
    hydrateAmountNoteDate,
  } = base;

  const toAccountId = ref<string | null>(null);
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

  if (editingTx) {
    hydrateAmountNoteDate(editingTx, true);
    accountId.value = editingTx.account_id;
    toAccountId.value = editingTx.to_account_id;
    merchantRef.value = editingTx.merchant_id;
  } else if (prefillTx) {
    hydrateAmountNoteDate(prefillTx, false);
    accountId.value = prefillTx.account_id;
    toAccountId.value = prefillTx.to_account_id;
    merchantRef.value = prefillTx.merchant_id;
  } else {
    const preset = options?.preset?.() ?? null;
    if (preset?.accountId != null) accountId.value = preset.accountId;
    if (preset?.toAccountId != null) toAccountId.value = preset.toAccountId;
  }

  async function submitInternal(recordAnother: boolean) {
    await runSubmit({
      recordAnother,
      zeroAmountWarning: t("transactions.form.warnAmount"),
      hasExtraError: () =>
        !accountId.value ||
        !toAccountId.value ||
        accountId.value === toAccountId.value ||
        toEndCurrencyError.value,
      persist: async ({ amount, editing }) => {
        const merchantId = await resolveMerchantId();
        const input = buildTransferInput({
          amount,
          currencyCode: currencyCode.value,
          currency: reference.getCurrency(currencyCode.value),
          accountId: accountId.value!,
          toAccountId: toAccountId.value!,
          merchantId,
          loanId: editing?.loan_id ?? null,
          note: note.value,
          sourceOrderNo: editing?.source_order_no ?? null,
          date: date.value,
        });
        if (editing) {
          await api.updateTransaction(editing.id, input);
        } else {
          await api.createTransaction(input);
        }
      },
      onUpdatedSuccess: () => {
        message.success(t("transactions.form.changesSaved"));
        options?.onUpdated?.();
      },
      onCreatedSuccess: () => {
        message.success(options?.createdMessage?.() ?? t("transactions.form.transferCreated"));
      },
      onAfterCreateClose: options?.onCreated,
      formatError: (editing, msg) =>
        editing
          ? t("transactions.form.saveFailed", { msg })
          : t("transactions.form.createFailed", { msg }),
    });
  }

  function resetForm() {
    resetBaseForm();
    accountId.value = null;
    toAccountId.value = null;
    merchantRef.value = null;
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
