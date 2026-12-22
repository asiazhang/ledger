import { computed } from "vue";
import { useReferenceStore } from "@/stores/reference";
import { useFormShared } from "@/composables/useFormShared";

export function useLoanOptions() {
  const reference = useReferenceStore();
  const { currencyOptions } = useFormShared();

  const fundingAccountOptions = computed(() =>
    reference.fundingCandidateAccounts.map((a) => ({ label: a.name, value: a.id })),
  );
  const debtAccountOptions = computed(() =>
    reference.accounts
      .filter((a) => a.type === "debt" && !a.is_deleted && !a.is_hidden)
      .map((a) => ({ label: a.name, value: a.id })),
  );
  const expenseCategoryOptions = computed(() =>
    reference.expenseCategories.map((c) => ({
      label: reference.categoryDisplayName(c.id, c.name),
      value: c.id,
    })),
  );

  function accountCurrency(accountId: string | null | undefined): string | null {
    if (!accountId) return null;
    return reference.accountMap.get(accountId)?.currency_code ?? null;
  }

  return {
    reference,
    currencyOptions,
    fundingAccountOptions,
    debtAccountOptions,
    expenseCategoryOptions,
    accountCurrency,
  };
}
