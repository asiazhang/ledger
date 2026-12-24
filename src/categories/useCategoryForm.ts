import { computed, ref, watch } from "vue";
import { useMessage } from "naive-ui";
import type { TreeSelectOption } from "naive-ui";
import { api } from "@ledger/api";
import { centsToYuan, yuanToCents } from "@ledger/money";
import { toLocalDateISO } from "@ledger/utils/date";
import { buildExpenseIncomeInput } from "@/transaction/transaction-input";
import { amountExpressionBackfill, judgeAmountText } from "@ledger/utils/field-error";
import {
  loadTxEntryMemoryCategory,
  loadTxEntryMemoryMerchant,
  saveTxEntryMemoryCategory,
  saveTxEntryMemoryMerchant,
} from "@ledger/utils/view-state";
import { useFieldErrors } from "@ledger/field-errors";
import { createLatestWins } from "@ledger/latest-wins";
import { useReferenceStore } from "@/stores/reference";
import { usePoliciesStore } from "@/policy/policies";
import {
  useAccountCurrency,
  useFormShared,
  usePinnedAccountOptions,
  utcMidnightTimestamp,
} from "@/composables/useFormShared";
import { useMerchantField } from "@/merchants/useMerchantField";
import {
  getSavedLastCategoryFormSelection,
  saveLastCategoryFormSelection,
} from "@ledger/utils/view-state";
import { t } from "@ledger/i18n";
import { errorMessage } from "@ledger/utils/errors";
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

type CategoryFormKind = "expense" | "income";

interface LastCategoryFormSelection {
  accountId: string | null;
  categoryId: string | null;
}

function parseLastCategoryFormSelections(
  raw: unknown,
): Partial<Record<CategoryFormKind, LastCategoryFormSelection>> {
  if (raw === null || typeof raw !== "object") return {};
  const result: Partial<Record<CategoryFormKind, LastCategoryFormSelection>> = {};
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

export function useCategoryForm(
  kind: "expense" | "income",
  options?: {
    onCreated?: () => void;
    onUpdated?: () => void;
    editing?: () => TransactionModalRow | null;
    prefill?: () => TransactionModalRow | null;
    draft?: () => CreateFormDraft | null;
    preset?: () => CreatePreset | null;
  },
) {
  const { accountOptions: selectableAccountOptions, currencyOptions } = useFormShared();
  const reference = useReferenceStore();
  const message = useMessage();

  const amountText = ref("");
  const errors = useFieldErrors({
    amount: { text: amountText, judge: judgeAmountText },
  });

  const accountId = ref<string | null>(null);
  const accountOptions = usePinnedAccountOptions(accountId, selectableAccountOptions);
  const currencyCode = useAccountCurrency(accountId);
  const categoryId = ref<string | null>(null);
  const policiesStore = usePoliciesStore();
  const policyId = ref<string | null>(null);
  const loanId = ref<string | null>(null);
  const note = ref("");
  const date = ref(Date.now());
  const submitting = ref(false);
  const saveAttempted = ref(false);
  const accountError = computed(() => saveAttempted.value && !accountId.value);
  const hasFieldError = computed(() => errors.hasError.value || accountError.value);

  const editingTx = options?.editing?.() ?? null;
  const draftTx = editingTx ? null : (options?.draft?.() ?? null);
  const prefillTx = editingTx || draftTx ? null : (options?.prefill?.() ?? null);

  const treeOptions = computed<TreeSelectOption[]>(
    () => reference.treeCategoryOptions(kind) as unknown as TreeSelectOption[],
  );

  const { merchantRef, merchantOptions, pendingNewMerchantName, resolveMerchantId } =
    useMerchantField(editingTx?.merchant_id ?? null);

  const memoryCategoryId = editingTx || prefillTx ? null : loadTxEntryMemoryCategory(kind);
  const memoryMerchantId = editingTx || prefillTx ? null : loadTxEntryMemoryMerchant(kind);

  const editingPolicyId = editingTx?.policy_id ?? null;
  const prefillPolicyId = prefillTx?.policy_id ?? null;
  const policyOptions = computed<{ label: string; value: string }[]>(() => {
    const base = policiesStore.policies.map((p) => {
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
        !base.some((o) => o.value === orphanId) &&
        !policiesStore.policies.some((p) => p.id === orphanId)
      ) {
        base.unshift({
          label: t("transactions.form.policyDeleted"),
          value: orphanId,
        });
      }
    }
    return base;
  });

  if (editingTx) {
    amountText.value = String(
      centsToYuan(editingTx.amount_cents, reference.getCurrency(editingTx.currency_code)),
    );
    accountId.value = editingTx.account_id;
    categoryId.value = editingTx.category_id;
    merchantRef.value = editingTx.merchant_id;
    policyId.value = editingTx.policy_id;
    loanId.value = editingTx.loan_id;
    note.value = editingTx.note ?? "";
    date.value = utcMidnightTimestamp(editingTx.date);
  } else if (prefillTx) {
    amountText.value = String(
      centsToYuan(prefillTx.amount_cents, reference.getCurrency(prefillTx.currency_code)),
    );
    accountId.value = prefillTx.account_id;
    categoryId.value = prefillTx.category_id;
    merchantRef.value = prefillTx.merchant_id;
    policyId.value = prefillTx.policy_id;
    note.value = prefillTx.note ?? "";
  } else {
    const saved = parseLastCategoryFormSelections(getSavedLastCategoryFormSelection())[kind];
    if (saved?.accountId) {
      const accountsLoaded = reference.accounts.length > 0;
      if (!accountsLoaded || reference.selectableAccounts.some((a) => a.id === saved.accountId)) {
        accountId.value = saved.accountId;
      }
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
    if (memoryMerchantId && reference.merchants.some((m) => m.id === memoryMerchantId)) {
      merchantRef.value = memoryMerchantId;
    }
    const preset = options?.preset?.() ?? null;
    if (preset?.accountId != null) {
      accountId.value = preset.accountId;
    }
    if (draftTx) {
      amountText.value = draftTx.amountText;
      date.value = draftTx.date;
      note.value = draftTx.note;
      if (draftTx.accountId !== undefined) accountId.value = draftTx.accountId;
      if (draftTx.merchantRef !== undefined) merchantRef.value = draftTx.merchantRef;
      if (draftTx.policyId !== undefined) policyId.value = draftTx.policyId;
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

  function resolveAmountInput(): void {
    const backfilled = amountExpressionBackfill(amountText.value);
    if (backfilled !== null) amountText.value = backfilled;
  }

  async function submitInternal(recordAnother: boolean) {
    if (submitting.value) return;
    resolveAmountInput();
    saveAttempted.value = true;
    errors.markSaveAttempted();
    if (errors.hasError.value || !accountId.value) return;
    const amount = errors.fields.amount.value.value;
    if (amount == null) return;
    if (amount <= 0) {
      message.warning(t("settings.categories.msg.amountRequired"));
      return;
    }
    submitting.value = true;
    const editing = options?.editing?.() ?? null;
    try {
      const merchantId = await resolveMerchantId();
      const input = buildExpenseIncomeInput({
        kind,
        amount,
        currencyCode: currencyCode.value,
        currency: reference.getCurrency(currencyCode.value),
        accountId: accountId.value,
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
        message.success(t("settings.categories.msg.saved"));
        options?.onUpdated?.();
      } else {
        await api.createTransaction(input);
        message.success(
          kind === "expense"
            ? t("settings.categories.msg.expenseRecorded")
            : t("settings.categories.msg.incomeRecorded"),
        );
        saveTxEntryMemoryCategory(kind, categoryId.value);
        saveTxEntryMemoryMerchant(kind, merchantId);
        saveLastCategoryFormSelection({
          ...parseLastCategoryFormSelections(getSavedLastCategoryFormSelection()),
          [kind]: { accountId: accountId.value, categoryId: categoryId.value },
        });
        amountText.value = "";
        errors.reset();
        saveAttempted.value = false;
        note.value = "";
        policyId.value = null;
        if (!recordAnother) {
          options?.onCreated?.();
        }
      }
    } catch (e) {
      message.error(
        editing
          ? t("settings.categories.msg.saveFailed", { msg: errorMessage(e) })
          : t("settings.categories.msg.recordFailed", { msg: errorMessage(e) }),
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
    categoryId.value = null;
    merchantRef.value = null;
    policyId.value = null;
    loanId.value = null;
    note.value = "";
    date.value = Date.now();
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

  function markAmountBlurred(): void {
    resolveAmountInput();
    errors.fields.amount.markBlurred();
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
