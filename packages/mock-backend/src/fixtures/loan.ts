import type { Loan, LoanOccurrence, LoanPrepayment, LoanRateChange } from "@ledger/types";
import { ACC, CAT, T0, dateOf, refRow } from "./shared";

function loanOccRow(
  id: string,
  loanId: string,
  periodNumber: number,
  dueDate: string,
  plannedPrincipalCents: number,
  plannedInterestCents: number,
  status: LoanOccurrence["status"] = "pending",
): LoanOccurrence {
  return {
    id,
    loan_id: loanId,
    period_number: periodNumber,
    due_date: dueDate,
    planned_payment_cents: plannedPrincipalCents + plannedInterestCents,
    planned_principal_cents: plannedPrincipalCents,
    planned_interest_cents: plannedInterestCents,
    actual_payment_cents: status === "paid" ? plannedPrincipalCents + plannedInterestCents : null,
    actual_interest_cents: status === "paid" ? plannedInterestCents : null,
    status,
    payment_tx_id: null,
    interest_tx_id: null,
    idempotency_key: `mock-loan-occ-key-${id}`,
    created_at: T0,
    ...refRow(),
  };
}

export const fixtureLoans: Loan[] = [
  {
    id: "mock-loan-mortgage",
    name: "房贷",
    debt_account_id: ACC.mortgage,
    default_payment_account_id: ACC.bank,
    interest_category_id: CAT.housing,
    repayment_method: "equal_payment",
    initial_principal_cents: 102_000_000,
    annual_rate_bps: 310,
    total_periods: 12,
    repayment_day: 20,
    first_repayment_date: "2027-01-20",
    status: "active",
    created_at: T0,
    ...refRow(),
  },
  {
    id: "mock-loan-paid-off",
    name: "旧车贷",
    debt_account_id: ACC.loanPaidOffDebt,
    default_payment_account_id: ACC.bank,
    interest_category_id: CAT.housing,
    repayment_method: "equal_principal",
    initial_principal_cents: 3_600_000,
    annual_rate_bps: 480,
    total_periods: 3,
    repayment_day: 15,
    first_repayment_date: "2026-10-15",
    status: "paid_off",
    created_at: T0,
    ...refRow(),
  },
];

export const fixtureLoanOccurrences: LoanOccurrence[] = [
  ...Array.from({ length: 12 }, (_, i) =>
    loanOccRow(
      `mock-loan-occ-${i + 1}`,
      "mock-loan-mortgage",
      i + 1,
      dateOf(2027, i + 1, 20),
      8_500_000,
      263_500 - i * 9_000,
    ),
  ),
  ...Array.from({ length: 3 }, (_, i) =>
    loanOccRow(
      `mock-loan-paid-occ-${i + 1}`,
      "mock-loan-paid-off",
      i + 1,
      dateOf(2026, i + 10, 15),
      1_200_000,
      12_000 - i * 3_000,
      "paid",
    ),
  ),
];

export const fixtureLoanRateChanges: LoanRateChange[] = [];

export const fixtureLoanPrepayments: LoanPrepayment[] = [];
