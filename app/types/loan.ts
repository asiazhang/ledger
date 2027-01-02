import type { Syncable } from "./common";

export type RepaymentMethod = "equal_payment" | "equal_principal" | "interest_only";

export type LoanStatus = "active" | "paid_off";

export type OccurrenceStatus = "pending" | "paid" | "cancelled";

export type PrepaymentKind = "partial" | "full_settlement";

export type PrepaymentStrategy = "shorten_term" | "reduce_payment";

export type ReconcileLeg = "payment" | "interest" | "fee";

export type ReconcileAnomalyCode =
  | "missing_transfer"
  | "missing_interest"
  | "missing_fee"
  | "amount_drift";

export type RepairDriftMode = "recalc_from_actuals" | "restore_planned";

export interface Loan extends Syncable {
  id: string;
  name: string;
  debt_account_id: string;
  default_payment_account_id: string;
  interest_category_id: string;
  repayment_method: RepaymentMethod;
  initial_principal_cents: number;
  annual_rate_bps: number;
  total_periods: number;
  repayment_day: number;
  first_repayment_date: string;
  status: LoanStatus;
  created_at: string;
}

export interface LoanOccurrence extends Syncable {
  id: string;
  loan_id: string;
  period_number: number;
  due_date: string;
  planned_payment_cents: number;
  planned_principal_cents: number;
  planned_interest_cents: number;
  actual_payment_cents: number | null;
  actual_interest_cents: number | null;
  status: OccurrenceStatus;
  payment_tx_id: string | null;
  interest_tx_id: string | null;
  idempotency_key: string;
  created_at: string;
}

export interface LoanRateChange extends Syncable {
  id: string;
  loan_id: string;
  effective_date: string;
  annual_rate_bps: number;
  note: string | null;
  created_at: string;
}

export interface LoanPrepayment extends Syncable {
  id: string;
  loan_id: string;
  prepayment_date: string;
  kind: PrepaymentKind;
  principal_cents: number;
  accrued_interest_cents: number;
  fee_cents: number;
  strategy: PrepaymentStrategy | null;
  payment_tx_id: string | null;
  interest_tx_id: string | null;
  fee_tx_id: string | null;
  created_at: string;
}

export type DisbursementTarget =
  | { kind: "funding_account"; account_id: string; date: string }
  | { kind: "black_hole"; date: string };

export type CreateLoanMode =
  | { kind: "bind_existing"; debt_account_id: string; remaining_principal_cents: number }
  | {
      kind: "new_debt_mid_stream";
      debt_account_name: string;
      currency_code: string;
      remaining_principal_cents: number;
    }
  | {
      kind: "new_debt_new_loan";
      debt_account_name: string;
      currency_code: string;
      principal_cents: number;
      disbursement: DisbursementTarget;
    };

export interface CreateLoanInput {
  name: string;
  repayment_method: RepaymentMethod;
  annual_rate_bps: number;
  total_periods: number;
  repayment_day: number;
  first_repayment_date: string;
  interest_category_id: string;
  default_payment_account_id: string;
  mode: CreateLoanMode;
}

export interface CreateLoanPreview {
  first_payment_cents: number;
  first_principal_cents: number;
  first_interest_cents: number;
  first_due_date: string;
  total_interest_cents: number;
  total_payment_cents: number;
  periods: number;
}

export interface BalanceDiscrepancy {
  debt_balance_cents: number;
  entered_remaining_principal_cents: number;
  difference_cents: number;
}

export interface CreateLoanResult {
  loan_id: string;
  debt_account_id: string;
  discrepancy: BalanceDiscrepancy | null;
  disbursement_tx_id: string | null;
}

export interface PayOccurrenceInput {
  actual_payment_cents?: number | null;
  actual_interest_cents?: number | null;
  date?: string | null;
}

export interface PayOccurrenceResult {
  occurrence_id: string;
  payment_tx_id: string;
  interest_tx_id: string | null;
  payment_cents: number;
  interest_cents: number;
  principal_cents: number;
}

export interface PrepayInput {
  prepayment_date: string;
  principal_cents: number;
  strategy: PrepaymentStrategy;
  accrued_interest_cents: number;
  fee_cents: number;
  fee_category_id?: string | null;
  payment_account_id?: string | null;
}

export interface PrepaymentPreview {
  new_payment_cents: number | null;
  new_end_date: string | null;
  remaining_periods: number;
  required_periods: number | null;
  shorten_term_valid: boolean;
  total_interest_after_cents: number;
  interest_saved_vs_now_cents: number;
  new_balance_cents: number;
  current_total_interest_cents: number;
}

export interface PrepayResult {
  prepayment_id: string;
  payment_tx_id: string;
  interest_tx_id: string | null;
  fee_tx_id: string | null;
  principal_cents: number;
  accrued_interest_cents: number;
  fee_cents: number;
  new_balance_cents: number;
  new_end_date: string | null;
  remaining_periods: number;
}

export interface EntityReconciliation {
  entity_id: string;
  period_number: number | null;
  anomalies: ReconcileAnomalyCode[];
}

export interface LoanReconciliation {
  loan_id: string;
  anomalous_occurrences: EntityReconciliation[];
  anomalous_prepayments: EntityReconciliation[];
  debt_balance_cents: number;
  pending_principal_cents: number;
  balance_deviation_cents: number;
  balance_deviates: boolean;
}

export interface RepairMissingLegResult {
  occurrence_id: string;
  leg: ReconcileLeg;
  leg_tx_id: string;
  resurrected: boolean;
}

export interface RepairPrepaymentMissingLegResult {
  prepayment_id: string;
  leg: ReconcileLeg;
  leg_tx_id: string;
  resurrected: boolean;
}

export interface RepairDriftResult {
  occurrence_id: string;
  mode: RepairDriftMode;
  payment_tx_id: string | null;
  interest_tx_id: string | null;
}

export interface LoanSummary {
  loan: Loan;
  current_annual_rate_bps: number;
  remaining_principal_cents: number;
  next_due_date: string | null;
  next_planned_payment_cents: number | null;
  paid_principal_cents: number;
  paid_interest_cents: number;
  paid_periods: number;
  pending_periods: number;
  has_anomaly: boolean;
}

export interface LoanDetail {
  loan: Loan;
  current_annual_rate_bps: number;
  occurrences: LoanOccurrence[];
  rate_changes: LoanRateChange[];
  prepayments: LoanPrepayment[];
  reconciliation: LoanReconciliation;
  remaining_principal_cents: number;
}
