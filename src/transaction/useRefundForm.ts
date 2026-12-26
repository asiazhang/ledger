import { computed, ref } from "vue";
import { api } from "@ledger/api";
import { yuanToCents } from "@ledger/money";
import { useLoadable } from "@ledger/loadable";
import { buildRefundInput } from "@/transaction/transaction-input";
import { useEntityCurrency, usePinnedAccountOptions } from "@/composables/useFormShared";
import { useTransactionEntryCore } from "@/transaction/useTransactionEntryBase";
import { t } from "@ledger/i18n";
import type { Transaction } from "@ledger/types";

const REFUND_PAGE_SIZE = 100;

async function fetchRefundsForTarget(targetId: string): Promise<Transaction[]> {
  const collected: Transaction[] = [];
  let page = 1;
  for (;;) {
    const res = await api.listTransactions({
      refund_of_transaction_id: targetId,
      kinds: ["refund"],
      page,
      page_size: REFUND_PAGE_SIZE,
    });
    collected.push(...res.items);
    if (res.items.length === 0 || collected.length >= res.total) break;
    page += 1;
  }
  return collected;
}

export function useRefundForm(options: { onCreated?: () => void; fixedTarget: () => Transaction }) {
  const core = useTransactionEntryCore();
  const {
    reference,
    selectableAccountOptions,
    currencyOptions,
    amountText,
    errors,
    note,
    date,
    submitting,
    markAmountBlurred,
    resetBaseForm,
    runSubmit,
    hydrateFromSource,
  } = core;

  const refundTarget = computed<Transaction>(() => options.fixedTarget());
  const accountId = ref<string | null>(null);
  const accountOptions = usePinnedAccountOptions(accountId, selectableAccountOptions);
  const currencyCode = useEntityCurrency(refundTarget);

  hydrateFromSource(refundTarget.value, { includeDate: false, includeNote: false });
  accountId.value = refundTarget.value.account_id;

  const refunds = ref<Transaction[]>([]);
  const refundsLoader = useLoadable(async () => fetchRefundsForTarget(refundTarget.value.id), {
    silent: true,
  });

  async function loadRefunds(): Promise<void> {
    const items = await refundsLoader.run();
    if (items !== null) {
      refunds.value = items;
    }
  }

  void loadRefunds();

  const alreadyRefundedCents = computed(() =>
    refunds.value
      .filter((tx) => tx.kind === "refund" && tx.refund_of_transaction_id === refundTarget.value.id)
      .reduce((sum, tx) => sum + tx.amount_cents, 0),
  );

  const remainingRefundableCents = computed(() =>
    Math.max(0, refundTarget.value.amount_cents - alreadyRefundedCents.value),
  );

  const refundExceedsRemaining = computed(() => {
    const target = refundTarget.value;
    const amountYuan = errors.fields.amount.value.value;
    if (amountYuan == null) return false;
    const amountCents = yuanToCents(amountYuan, reference.getCurrency(target.currency_code));
    if (amountCents == null) return false;
    return amountCents > target.amount_cents - alreadyRefundedCents.value;
  });

  const hasFieldError = computed(() => errors.hasError.value || refundExceedsRemaining.value);
  const submitBlocked = computed(
    () =>
      hasFieldError.value ||
      submitting.value ||
      refundsLoader.loading.value ||
      refundsLoader.error.value !== null,
  );

  async function submit() {
    if (refundsLoader.loading.value || refundsLoader.error.value !== null) return;
    await runSubmit({
      recordAnother: false,
      zeroAmountWarning: t("transactions.refund.warnNoAmount"),
      hasExtraError: () => refundExceedsRemaining.value,
      persist: async ({ amount }) => {
        const input = buildRefundInput({
          amount,
          currencyCode: currencyCode.value,
          currency: reference.getCurrency(currencyCode.value),
          accountId: refundTarget.value.account_id ?? accountId.value,
          refundOfTransactionId: refundTarget.value.id,
          note: note.value,
          date: date.value,
        });
        await api.createTransaction(input);
      },
      onCreatedSuccess: () => {
        core.message.success(t("transactions.refund.created"));
      },
      onAfterCreateClose: options.onCreated,
      formatError: (_editing, msg) => t("transactions.refund.failed", { msg }),
    });
  }

  function resetForm() {
    resetBaseForm();
    accountId.value = null;
  }

  return {
    amountText,
    markAmountBlurred,
    amountError: errors.fields.amount.error,
    refundExceedsRemaining,
    remainingRefundableCents,
    refundsLoading: refundsLoader.loading,
    refundsError: refundsLoader.error,
    retryLoadRefunds: loadRefunds,
    submitting,
    hasFieldError,
    submitBlocked,
    currencyCode,
    accountId,
    note,
    date,
    accountOptions,
    currencyOptions,
    refundTarget,
    submit,
    resetForm,
  };
}
