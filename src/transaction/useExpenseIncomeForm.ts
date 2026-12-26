import { computed, ref, watch } from "vue";
import type { Ref } from "vue";
import type { TreeSelectOption } from "naive-ui";
import { api } from "@ledger/api";
import { yuanToCents } from "@ledger/money";
import { toLocalDateISO } from "@ledger/utils/date";
import { buildExpenseIncomeInput } from "@/transaction/transaction-input";
import {
  getSavedLastCategoryFormSelection,
  loadTxEntryMemoryCategory,
  loadTxEntryMemoryMerchant,
  saveLastCategoryFormSelection,
  saveTxEntryMemoryCategory,
  saveTxEntryMemoryMerchant,
} from "@ledger/utils/view-state";
import { createLatestWins } from "@ledger/latest-wins";
import { usePoliciesStore } from "@/policy/policies";
import { useTransactionEntryBase } from "@/transaction/useTransactionEntryBase";
import { t } from "@ledger/i18n";
import type { Transaction, TransactionKind, TransactionModalRow } from "@ledger/types";
import type { CreateFormDraft, CreatePreset } from "@/transaction/createFormDraft";

export interface DuplicateFactCandidate {
  date: string;
  kind: TransactionKind;
  amountCents: number;
  currencyCode: string;
  accountId: string;
}

export function countSameDaySameAmountAccountMatches(
  items: Transaction[],
  candidate: DuplicateFactCandidate,
): number {
  return items.filter(
    (item) =>
      !item.is_deleted &&
      item.date === candidate.date &&
      item.kind === candidate.kind &&
      item.amount_cents === candidate.amountCents &&
      item.currency_code === candidate.currencyCode &&
      item.account_id === candidate.accountId,
  ).length;
}

type ExpenseIncomeFormKind = "expense" | "income";

interface LastCategoryFormSelection {
  accountId: string | null;
  categoryId: string | null;
}

function parseLastCategoryFormSelections(
  raw: unknown,
): Partial<Record<ExpenseIncomeFormKind, LastCategoryFormSelection>> {
  if (raw === null || typeof raw !== "object") return {};
  const result: Partial<Record<ExpenseIncomeFormKind, LastCategoryFormSelection>> = {};
  for (const kind of ["expense", "income"] as const) {
    const entry = (raw as Record<string, unknown>)[kind];
    if (entry === null || typeof entry !== "object") continue;
    const { accountId, categoryId } = entry as Record<string, unknown>;
    result[kind] = {
      accountId: typeof accountId === "string" ? accountId : null,
      categoryId: typeof categoryId === "string" ? categoryId : null,
    };
  }
  return result;
}

export function useExpenseIncomeForm(
  kind: "expense" | "income",
  options?: {
    onCreated?: () => void;
    onUpdated?: () => void;
    editing?: () => TransactionModalRow | null;
    prefill?: () => TransactionModalRow | null;
    draft?: () => CreateFormDraft | null;
    restoreDraft?: () => boolean;
    preset?: () => CreatePreset | null;
  },
) {
  const base = useTransactionEntryBase({
    editing: options?.editing,
    prefill: options?.prefill,
    draft: options?.draft,
    restoreDraft: options?.restoreDraft,
    preset: options?.preset,
    shareAccountDraft: true,
    shareMerchantDraft: true,
  });

  const {
    reference,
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
    shouldRestoreDraft,
    rawSharedDraft,
    accountId,
    accountOptions,
    currencyCode,
    merchantRef,
    merchantOptions,
    pendingNewMerchantName,
    resolveMerchantId,
    hasDraftAccount,
    hasDraftMerchant,
    markAmountBlurred,
    resetBaseForm,
    runSubmit,
    hydrateAmountNoteDate,
  } = base;

  const categoryId = ref<string | null>(null);
  const policiesStore = usePoliciesStore();
  const policyId: Ref<string | null> = rawSharedDraft
    ? computed({
        get: () => rawSharedDraft.policyId ?? null,
        set: (value) => {
          rawSharedDraft.policyId = value;
        },
      })
    : ref<string | null>(null);
  const loanId = ref<string | null>(null);
  const accountError = computed(() => saveAttempted.value && !accountId.value);
  const hasFieldError = computed(() => errors.hasError.value || accountError.value);

  const treeOptions = computed<TreeSelectOption[]>(
    () => reference.treeCategoryOptions(kind) as unknown as TreeSelectOption[],
  );

  const memoryCategoryId = editingTx || prefillTx ? null : loadTxEntryMemoryCategory(kind);
  const memoryMerchantId = editingTx || prefillTx ? null : loadTxEntryMemoryMerchant(kind);

  const editingPolicyId = editingTx?.policy_id ?? null;
  const prefillPolicyId = prefillTx?.policy_id ?? null;
  const policyOptions = computed<{ label: string; value: string }[]>(() => {
    const baseOptions = policiesStore.policies.map((p) => {
      const insurerName = reference.insurerMap.get(p.insurer_id)?.name ?? "—";
      const expired =
        policiesStore.statsById.get(p.id)?.is_expired ??
        (p.end_date !== null && p.end_date < toLocalDateISO(Date.now()));
      return {
        label: `${p.product_name} · ${insurerName}（${p.policy_number}）${expired ? ` · ${t("policies.expiry.expired")}` : ""}`,
        value: p.id,
      };
    });
    for (const orphanId of [editingPolicyId, prefillPolicyId]) {
      if (
        orphanId &&
        !baseOptions.some((o) => o.value === orphanId) &&
        !policiesStore.policies.some((p) => p.id === orphanId)
      ) {
        baseOptions.unshift({
          label: t("transactions.form.policyDeleted"),
          value: orphanId,
        });
      }
    }
    return baseOptions;
  });

  const hasDraftPolicy = Boolean(shouldRestoreDraft && rawSharedDraft?.policyId !== undefined);

  if (editingTx) {
    hydrateAmountNoteDate(editingTx, true);
    accountId.value = editingTx.account_id;
    categoryId.value = editingTx.category_id;
    merchantRef.value = editingTx.merchant_id;
    policyId.value = editingTx.policy_id;
    loanId.value = editingTx.loan_id;
  } else if (prefillTx) {
    hydrateAmountNoteDate(prefillTx, false);
    accountId.value = prefillTx.account_id;
    categoryId.value = prefillTx.category_id;
    merchantRef.value = prefillTx.merchant_id;
    policyId.value = prefillTx.policy_id;
  } else {
    const saved = parseLastCategoryFormSelections(getSavedLastCategoryFormSelection())[kind];
    if (!hasDraftAccount) {
      let nextAccountId: string | null = null;
      if (saved?.accountId) {
        const accountsLoaded = reference.accounts.length > 0;
        if (!accountsLoaded || reference.selectableAccounts.some((a) => a.id === saved.accountId)) {
          nextAccountId = saved.accountId;
        }
      }
      const preset = options?.preset?.() ?? null;
      if (preset?.accountId != null) {
        nextAccountId = preset.accountId;
      }
      accountId.value = nextAccountId;
    }
    if (saved?.categoryId) {
      const categoriesLoaded = reference.categories.length > 0;
      if (
        !categoriesLoaded ||
        reference.categories.some((c) => c.id === saved.categoryId && c.kind === kind)
      ) {
        categoryId.value = saved.categoryId;
      }
    }
    if (memoryCategoryId && reference.categoryMap.has(memoryCategoryId)) {
      categoryId.value = memoryCategoryId;
    }
    if (!hasDraftMerchant) {
      merchantRef.value =
        memoryMerchantId && reference.merchants.some((m) => m.id === memoryMerchantId)
          ? memoryMerchantId
          : null;
    }
    if (!hasDraftPolicy) {
      policyId.value = null;
    }
  }

  if (!editingTx && !prefillTx) {
    watch(merchantRef, async (merchantId) => {
      if (!merchantId || !reference.merchants.some((m) => m.id === merchantId)) return;
      if (categoryId.value !== null && categoryId.value !== memoryCategoryId) return;
      try {
        const res = await api.listTransactions({
          merchant_id: merchantId,
          kinds: [kind],
          page_size: 1,
        });
        const recentCategoryId = res.items[0]?.category_id ?? null;
        if (
          recentCategoryId &&
          merchantRef.value === merchantId &&
          (categoryId.value === null || categoryId.value === memoryCategoryId)
        ) {
          categoryId.value = recentCategoryId;
        }
      } catch {}
    });
  }

  const duplicateCount = ref(0);
  const duplicateWins = createLatestWins();

  async function refreshDuplicateFact(): Promise<void> {
    const token = duplicateWins.begin();
    const amountYuan = errors.fields.amount.value.value;
    const amountCents =
      amountYuan == null
        ? null
        : yuanToCents(amountYuan, reference.getCurrency(currencyCode.value));
    if (editingTx || !accountId.value || amountCents == null || amountCents <= 0) {
      duplicateCount.value = 0;
      return;
    }
    const candidate: DuplicateFactCandidate = {
      date: toLocalDateISO(date.value),
      kind,
      amountCents,
      currencyCode: currencyCode.value,
      accountId: accountId.value,
    };
    try {
      let total = 0;
      let page = 1;
      for (;;) {
        const res = await api.listTransactions({
          from: candidate.date,
          to: candidate.date,
          account_id: candidate.accountId,
          kinds: [candidate.kind],
          page,
          page_size: 100,
        });
        if (token.isStale()) return;
        total += countSameDaySameAmountAccountMatches(res.items, candidate);
        if (res.items.length === 0 || page * 100 >= res.total) break;
        page += 1;
      }
      if (!token.isStale()) duplicateCount.value = total;
    } catch {
      if (!token.isStale()) duplicateCount.value = 0;
    }
  }

  watch([amountText, accountId, date, currencyCode], () => {
    void refreshDuplicateFact();
  });

  async function submitInternal(recordAnother: boolean) {
    let createdMerchantId: string | null = null;
    await runSubmit({
      recordAnother,
      zeroAmountWarning: t("settings.categories.msg.amountRequired"),
      hasExtraError: () => !accountId.value,
      persist: async ({ amount, editing }) => {
        const merchantId = await resolveMerchantId();
        createdMerchantId = merchantId;
        const input = buildExpenseIncomeInput({
          kind,
          amount,
          currencyCode: currencyCode.value,
          currency: reference.getCurrency(currencyCode.value),
          accountId: accountId.value!,
          categoryId: categoryId.value,
          merchantId,
          policyId: policyId.value,
          loanId: loanId.value,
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
        message.success(t("settings.categories.msg.saved"));
        options?.onUpdated?.();
      },
      onCreatedSuccess: () => {
        message.success(
          kind === "expense"
            ? t("settings.categories.msg.expenseRecorded")
            : t("settings.categories.msg.incomeRecorded"),
        );
        saveTxEntryMemoryCategory(kind, categoryId.value);
        saveTxEntryMemoryMerchant(kind, createdMerchantId);
        saveLastCategoryFormSelection({
          ...parseLastCategoryFormSelections(getSavedLastCategoryFormSelection()),
          [kind]: { accountId: accountId.value, categoryId: categoryId.value },
        });
        policyId.value = null;
      },
      onAfterCreateClose: options?.onCreated,
      formatError: (editing, msg) =>
        editing
          ? t("settings.categories.msg.saveFailed", { msg })
          : t("settings.categories.msg.recordFailed", { msg }),
    });
  }

  function resetForm() {
    resetBaseForm();
    accountId.value = null;
    categoryId.value = null;
    merchantRef.value = null;
    policyId.value = null;
    loanId.value = null;
  }

  const policyMerchantConflict = computed(
    () =>
      policyId.value !== null &&
      typeof merchantRef.value === "string" &&
      merchantRef.value.trim() !== "",
  );

  function clearMerchant() {
    merchantRef.value = null;
  }

  return {
    amountText,
    markAmountBlurred,
    amountError: errors.fields.amount.error,
    accountError,
    submitting,
    hasFieldError,
    currencyCode,
    accountId,
    categoryId,
    merchantRef,
    pendingNewMerchantName,
    policyMerchantConflict,
    clearMerchant,
    policiesLoading: computed(() => policiesStore.status === "loading"),
    policyId,
    note,
    date,
    duplicateCount,
    accountOptions,
    currencyOptions,
    treeOptions,
    merchantOptions,
    policyOptions,
    submit: () => submitInternal(false),
    submitAndRecordAnother: () => submitInternal(true),
    resetForm,
  };
}
