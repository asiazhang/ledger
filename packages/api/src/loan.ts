import type {
  CreateLoanInput,
  CreateLoanPreview,
  CreateLoanResult,
  LoanDetail,
  LoanSummary,
  PayOccurrenceInput,
  PayOccurrenceResult,
  PrepayInput,
  PrepaymentPreview,
  PrepaymentStrategy,
  PrepayResult,
  ReconcileLeg,
  RepairDriftMode,
  RepairDriftResult,
  RepairMissingLegResult,
  RepairPrepaymentMissingLegResult,
} from "@ledger/types";
import { invoke } from "./invoke";

export const loanApi = {
  listLoans: () => invoke<LoanSummary[]>("list_loans"),
  getLoan: (id: string) => invoke<LoanDetail>("get_loan", { id }),
  previewPrepayment: (
    id: string,
    principal_cents: number,
    strategy: PrepaymentStrategy,
    accrued_interest_cents: number,
    fee_cents: number,
  ) =>
    invoke<PrepaymentPreview>("preview_prepayment", {
      id,
      principalCents: principal_cents,
      strategy,
      accruedInterestCents: accrued_interest_cents,
      feeCents: fee_cents,
    }),
  previewCreateLoan: (input: CreateLoanInput) =>
    invoke<CreateLoanPreview>("preview_create_loan", { input }),
  createLoan: (input: CreateLoanInput) => invoke<CreateLoanResult>("create_loan", { input }),
  changeDefaultPaymentAccount: (id: string, account_id: string) =>
    invoke<void>("change_default_payment_account", { id, accountId: account_id }),
  deleteLoan: (id: string) => invoke<void>("delete_loan", { id }),
  payOccurrence: (id: string, input: PayOccurrenceInput) =>
    invoke<PayOccurrenceResult>("pay_occurrence", { id, input }),
  cancelPaidOccurrence: (id: string) => invoke<void>("cancel_paid_occurrence", { id }),
  addRateChange: (id: string, effective_date: string, annual_rate_bps: number) =>
    invoke<string>("add_rate_change", {
      id,
      effectiveDate: effective_date,
      annualRateBps: annual_rate_bps,
    }),
  revokeRateChange: (id: string) => invoke<void>("revoke_rate_change", { id }),
  executePrepayment: (id: string, input: PrepayInput) =>
    invoke<PrepayResult>("execute_prepayment", { id, input }),
  revokePrepayment: (id: string) => invoke<void>("revoke_prepayment", { id }),
  settleLoan: (
    id: string,
    prepayment_date: string,
    accrued_interest_cents: number,
    fee_cents: number,
    fee_category_id?: string | null,
    payment_account_id?: string | null,
  ) =>
    invoke<PrepayResult>("settle_loan", {
      id,
      prepaymentDate: prepayment_date,
      accruedInterestCents: accrued_interest_cents,
      feeCents: fee_cents,
      feeCategoryId: fee_category_id ?? null,
      paymentAccountId: payment_account_id ?? null,
    }),
  repairMissingLeg: (id: string, leg: ReconcileLeg) =>
    invoke<RepairMissingLegResult>("repair_missing_leg", { id, leg }),
  repairAmountDrift: (id: string, mode: RepairDriftMode) =>
    invoke<RepairDriftResult>("repair_amount_drift", { id, mode }),
  revokeResidualLeg: (id: string) => invoke<void>("revoke_residual_leg", { id }),
  repairPrepaymentMissingLeg: (id: string, leg: ReconcileLeg) =>
    invoke<RepairPrepaymentMissingLegResult>("repair_prepayment_missing_leg", { id, leg }),
};
