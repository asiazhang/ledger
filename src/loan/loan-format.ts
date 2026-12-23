import type { Currency, Loan } from "@ledger/types";
import type { useReferenceStore } from "@/stores/reference";

type ReferenceStore = ReturnType<typeof useReferenceStore>;

export function repaymentProgressPercent(
  initialPrincipalCents: number,
  remainingPrincipalCents: number,
): number {
  if (initialPrincipalCents <= 0) return remainingPrincipalCents <= 0 ? 100 : 0;
  const repaid = initialPrincipalCents - remainingPrincipalCents;
  const raw = (repaid / initialPrincipalCents) * 100;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

export function loanCurrencyCode(
  reference: ReferenceStore,
  loan: Pick<Loan, "debt_account_id"> | null | undefined,
): string | null {
  if (!loan) return null;
  return reference.accountMap.get(loan.debt_account_id)?.currency_code ?? null;
}

export function loanCurrency(
  reference: ReferenceStore,
  loan: Pick<Loan, "debt_account_id"> | null | undefined,
): Currency | undefined {
  const code = loanCurrencyCode(reference, loan);
  return code ? reference.getCurrency(code) : undefined;
}

export function formatRatePercent(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`;
}
