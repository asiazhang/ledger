import { registerMockCommand } from "./tauri/core";
import type {
  Account,
  CreateLoanInput,
  CreateLoanPreview,
  CreateLoanResult,
  Loan,
  LoanDetail,
  LoanOccurrence,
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
  Transaction,
} from "@ledger/types";
import { accountBalanceCents, ensureBlackHoleAccount } from "./ledger";
import {
  DEVICE_ID,
  MOCK_TODAY,
  cmpCodepoint,
  db,
  emitLedgerChanged,
  findActive,
  nextId,
  nowIso,
  obj,
  optObj,
  softDelete,
  str,
  touch,
} from "./state";

function activeLoan(id: string): Loan {
  return findActive(db().loans, id, "贷款");
}

function loanById(id: string): Loan {
  return findActive(db().loans, id, "贷款");
}

function occurrencesOf(loanId: string): LoanOccurrence[] {
  return db()
    .loan_occurrences.filter((o) => o.loan_id === loanId && !o.is_deleted)
    .sort((a, b) => a.period_number - b.period_number);
}

function loanCurrency(loan: Loan): string {
  const account = db().accounts.find((a) => a.id === loan.debt_account_id && !a.is_deleted);
  return account?.currency_code ?? "CNY";
}

export function remainingPrincipalCents(loan: Loan): number {
  const balance = accountBalanceCents(loan.debt_account_id);
  return balance === 0 ? 0 : -balance;
}

function currentAnnualRateBps(loan: Loan): number {
  const events = db()
    .loan_rate_changes.filter((r) => r.loan_id === loan.id && !r.is_deleted)
    .sort(
      (a, b) =>
        cmpCodepoint(b.effective_date, a.effective_date) ||
        cmpCodepoint(b.created_at, a.created_at) ||
        cmpCodepoint(b.id, a.id),
    );
  return events[0]?.annual_rate_bps ?? loan.annual_rate_bps;
}

function summarize(loan: Loan): LoanSummary {
  const rows = occurrencesOf(loan.id);
  const next = rows.find((o) => o.status === "pending");
  let paidPrincipal = 0;
  let paidInterest = 0;
  for (const occ of rows.filter((o) => o.status === "paid")) {
    const interest = occ.actual_interest_cents ?? occ.planned_interest_cents;
    const payment = occ.actual_payment_cents ?? occ.planned_payment_cents;
    paidInterest += interest;
    paidPrincipal += payment - interest;
  }
  for (const pre of db().loan_prepayments.filter((p) => p.loan_id === loan.id && !p.is_deleted)) {
    paidPrincipal += pre.principal_cents;
    paidInterest += pre.accrued_interest_cents;
  }
  const reconciliation = detectReconciliation(loan);
  return {
    loan: { ...loan },
    current_annual_rate_bps: currentAnnualRateBps(loan),
    remaining_principal_cents: remainingPrincipalCents(loan),
    next_due_date: next?.due_date ?? null,
    next_planned_payment_cents: next?.planned_payment_cents ?? null,
    paid_principal_cents: paidPrincipal,
    paid_interest_cents: paidInterest,
    has_anomaly:
      reconciliation.anomalous_occurrences.length > 0 ||
      reconciliation.anomalous_prepayments.length > 0 ||
      reconciliation.balance_deviates,
  };
}

function legTx(txId: string | null): Transaction | undefined {
  if (!txId) return undefined;
  return db().transactions.find((t) => t.id === txId);
}

function legAlive(tx: Transaction | undefined): boolean {
  return !!tx && !tx.is_deleted;
}

function detectReconciliation(loan: Loan): LoanDetail["reconciliation"] {
  const anomalies: LoanDetail["reconciliation"]["anomalous_occurrences"] = [];
  let pendingPrincipal = 0;
  for (const occ of occurrencesOf(loan.id)) {
    if (occ.status === "pending") pendingPrincipal += occ.planned_principal_cents;
    if (occ.status !== "paid") continue;
    const codes: LoanDetail["reconciliation"]["anomalous_occurrences"][number]["anomalies"] = [];
    const expectedPayment = occ.actual_payment_cents ?? occ.planned_payment_cents;
    const paymentTx = legTx(occ.payment_tx_id);
    if (!legAlive(paymentTx)) codes.push("missing_transfer");
    else if (paymentTx!.amount_cents !== expectedPayment) codes.push("amount_drift");
    const expectedInterest = occ.actual_interest_cents ?? occ.planned_interest_cents;
    const interestTx = legTx(occ.interest_tx_id);
    if (!legAlive(interestTx)) {
      if (expectedInterest > 0) codes.push("missing_interest");
    } else if (interestTx!.amount_cents !== expectedInterest) codes.push("amount_drift");
    if (codes.length > 0)
      anomalies.push({ entity_id: occ.id, period_number: occ.period_number, anomalies: codes });
  }
  const anomalousPrepayments: LoanDetail["reconciliation"]["anomalous_prepayments"] = [];
  for (const pre of db().loan_prepayments.filter((p) => p.loan_id === loan.id && !p.is_deleted)) {
    const codes: LoanDetail["reconciliation"]["anomalous_prepayments"][number]["anomalies"] = [];
    const paymentTx = legTx(pre.payment_tx_id);
    if (!legAlive(paymentTx)) codes.push("missing_transfer");
    else if (paymentTx!.amount_cents !== pre.principal_cents + pre.accrued_interest_cents)
      codes.push("amount_drift");
    if (pre.accrued_interest_cents > 0) {
      const interestTx = legTx(pre.interest_tx_id);
      if (!legAlive(interestTx)) codes.push("missing_interest");
      else if (interestTx!.amount_cents !== pre.accrued_interest_cents) codes.push("amount_drift");
    }
    if (pre.fee_cents > 0) {
      const feeTx = legTx(pre.fee_tx_id);
      if (!legAlive(feeTx)) codes.push("missing_fee");
      else if (feeTx!.amount_cents !== pre.fee_cents) codes.push("amount_drift");
    }
    if (codes.length > 0)
      anomalousPrepayments.push({ entity_id: pre.id, period_number: null, anomalies: codes });
  }
  const remaining = remainingPrincipalCents(loan);
  const deviation = remaining - pendingPrincipal;
  return {
    loan_id: loan.id,
    anomalous_occurrences: anomalies,
    anomalous_prepayments: anomalousPrepayments,
    debt_balance_cents: -remaining,
    pending_principal_cents: pendingPrincipal,
    balance_deviation_cents: deviation,
    balance_deviates: deviation !== 0,
  };
}

function buildDetail(loan: Loan): LoanDetail {
  return {
    loan: { ...loan },
    current_annual_rate_bps: currentAnnualRateBps(loan),
    occurrences: occurrencesOf(loan.id).map((o) => ({ ...o })),
    rate_changes: db()
      .loan_rate_changes.filter((r) => r.loan_id === loan.id && !r.is_deleted)
      .map((r) => ({ ...r })),
    prepayments: db()
      .loan_prepayments.filter((p) => p.loan_id === loan.id && !p.is_deleted)
      .map((p) => ({ ...p })),
    reconciliation: detectReconciliation(loan),
    remaining_principal_cents: remainingPrincipalCents(loan),
  };
}

export function listLoans(): LoanSummary[] {
  return db()
    .loans.filter((l) => !l.is_deleted)
    .sort((a, b) => cmpCodepoint(a.created_at, b.created_at) || cmpCodepoint(a.id, b.id))
    .map((loan) => summarize(loan));
}

export function getLoan(args: Record<string, unknown>): LoanDetail {
  return buildDetail(activeLoan(str(args, "id")));
}

function numArg(input: Record<string, unknown>, key: string): number {
  const v = input[key];
  if (typeof v !== "number") throw new Error(`替身后端：命令参数 ${key} 缺失`);
  return v;
}

function optNumArg(input: Record<string, unknown>, key: string, fallback: number): number {
  const v = input[key];
  return typeof v === "number" ? v : fallback;
}

function advanceDueDate(first: string, repaymentDay: number, offset: number): string {
  const [yStr, mStr] = first.split("-");
  const totalMonths = Number(yStr) * 12 + (Number(mStr) - 1) + offset;
  const year = Math.floor(totalMonths / 12);
  const month = (totalMonths % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(repaymentDay, lastDay);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

interface RateSegment {
  effective_from_period: number;
  annual_rate_bps: number;
}

interface PlannedRow {
  period_number: number;
  due_date: string;
  planned_payment_cents: number;
  planned_principal_cents: number;
  planned_interest_cents: number;
}

interface ScheduleSpec {
  method: Loan["repayment_method"];
  start_principal_cents: number;
  start_period_number: number;
  rate_segments: RateSegment[];
  first_repayment_date: string;
  repayment_day: number;
}

const MAX_PERIODS = 12000;

function roundDivHalfUp(num: number, den: number): number {
  return Math.floor((2 * num + den) / (2 * den));
}

function monthlyInterestCents(balance: number, bps: number): number {
  return roundDivHalfUp(balance * bps, 120000);
}

function annuityPaymentCents(balance: number, bps: number, periods: number): number {
  if (bps === 0) return roundDivHalfUp(balance, periods);
  const monthly = bps / 120000;
  const raw = (balance * monthly) / (1 - Math.pow(1 + monthly, -periods));
  return Math.floor(raw + 0.5);
}

function rateAt(segments: RateSegment[], period: number): number {
  let current = 0;
  for (const seg of segments) {
    if (seg.effective_from_period <= period) current = seg.annual_rate_bps;
  }
  return current;
}

function rateChangesAt(segments: RateSegment[], period: number): boolean {
  return segments.some((s) => s.effective_from_period === period);
}

function plannedRow(
  spec: ScheduleSpec,
  offset: number,
  principal: number,
  interest: number,
): PlannedRow {
  return {
    period_number: spec.start_period_number + offset,
    due_date: advanceDueDate(spec.first_repayment_date, spec.repayment_day, offset),
    planned_payment_cents: principal + interest,
    planned_principal_cents: principal,
    planned_interest_cents: interest,
  };
}

function buildForPeriods(spec: ScheduleSpec, periods: number): PlannedRow[] {
  const segments = [...spec.rate_segments].sort(
    (a, b) => a.effective_from_period - b.effective_from_period,
  );
  const basePrincipal = roundDivHalfUp(spec.start_principal_cents, periods);
  let balance = spec.start_principal_cents;
  let currentPayment = 0;
  const rows: PlannedRow[] = [];
  for (let offset = 0; offset < periods; offset++) {
    const periodNumber = spec.start_period_number + offset;
    const bps = rateAt(segments, periodNumber);
    const interest = monthlyInterestCents(balance, bps);
    const isLast = offset === periods - 1;
    let principal: number;
    if (spec.method === "equal_payment") {
      if (offset === 0 || rateChangesAt(segments, periodNumber)) {
        currentPayment = annuityPaymentCents(balance, bps, periods - offset);
      }
      principal = isLast ? balance : Math.max(0, Math.min(balance, currentPayment - interest));
    } else if (spec.method === "equal_principal") {
      principal = isLast ? balance : Math.min(basePrincipal, balance);
    } else {
      principal = isLast ? balance : 0;
    }
    rows.push(plannedRow(spec, offset, principal, interest));
    balance -= principal;
  }
  return rows;
}

function buildForFixedPayment(spec: ScheduleSpec, fixedPayment: number): PlannedRow[] | null {
  const segments = [...spec.rate_segments].sort(
    (a, b) => a.effective_from_period - b.effective_from_period,
  );
  let balance = spec.start_principal_cents;
  const rows: PlannedRow[] = [];
  let offset = 0;
  while (offset < MAX_PERIODS) {
    const periodNumber = spec.start_period_number + offset;
    const bps = rateAt(segments, periodNumber);
    const interest = monthlyInterestCents(balance, bps);
    let principal = fixedPayment - interest;
    if (principal <= 0) {
      rows.push(plannedRow(spec, offset, 0, interest));
      offset += 1;
      continue;
    }
    if (principal >= balance) {
      principal = balance;
      rows.push(plannedRow(spec, offset, principal, interest));
      return rows;
    }
    rows.push(plannedRow(spec, offset, principal, interest));
    balance -= principal;
    offset += 1;
  }
  return null;
}

function rateSegmentsFor(loan: Loan, candidates: LoanOccurrence[]): RateSegment[] {
  const firstPeriod = candidates[0]?.period_number ?? 1;
  const segments: RateSegment[] = [
    { effective_from_period: firstPeriod, annual_rate_bps: loan.annual_rate_bps },
  ];
  const events = db()
    .loan_rate_changes.filter((r) => r.loan_id === loan.id && !r.is_deleted)
    .sort(
      (a, b) =>
        cmpCodepoint(a.effective_date, b.effective_date) ||
        cmpCodepoint(a.created_at, b.created_at) ||
        cmpCodepoint(a.id, b.id),
    );
  for (const event of events) {
    const mapped = candidates.find((o) => o.due_date >= event.effective_date);
    if (mapped) {
      segments.push({
        effective_from_period: mapped.period_number,
        annual_rate_bps: event.annual_rate_bps,
      });
    }
  }
  return segments;
}

function lastPaidPeriod(rows: LoanOccurrence[]): number {
  return rows.filter((o) => o.status === "paid").reduce((m, o) => Math.max(m, o.period_number), 0);
}

function recalcPending(
  loan: Loan,
  targetEndPeriod: number,
  plannedOverride?: PlannedRow[],
): number {
  const rows = occurrencesOf(loan.id);
  const lastPaid = lastPaidPeriod(rows);
  for (const occ of rows) {
    if (
      occ.period_number > targetEndPeriod &&
      occ.period_number > lastPaid &&
      occ.status !== "cancelled"
    ) {
      occ.status = "cancelled";
      touch(occ);
    }
  }
  const candidates = rows.filter(
    (o) => o.period_number > lastPaid && o.period_number <= targetEndPeriod,
  );
  if (candidates.length === 0) return 0;
  const remaining = remainingPrincipalCents(loan);
  if (remaining <= 0) {
    for (const occ of candidates) {
      if (occ.status !== "cancelled") {
        occ.status = "cancelled";
        touch(occ);
      }
    }
    return 0;
  }
  const firstPeriod = candidates[0]!.period_number;
  if (candidates.length !== targetEndPeriod - firstPeriod + 1) {
    throw new Error("替身后端：待重算期次不连续，无法生成还款计划");
  }
  let schedule: PlannedRow[];
  if (plannedOverride) {
    if (plannedOverride.length !== candidates.length) {
      throw new Error("替身后端：预生成计划期数与待重算期数不一致");
    }
    schedule = plannedOverride;
  } else {
    schedule = buildForPeriods(
      {
        method: loan.repayment_method,
        start_principal_cents: remaining,
        start_period_number: firstPeriod,
        rate_segments: rateSegmentsFor(loan, candidates),
        first_repayment_date: candidates[0]!.due_date,
        repayment_day: loan.repayment_day,
      },
      candidates.length,
    );
  }
  for (let i = 0; i < candidates.length; i++) {
    const occ = candidates[i]!;
    const planned = schedule[i]!;
    if (occ.period_number !== planned.period_number) {
      throw new Error("替身后端：计划期号与既有期次不一致");
    }
    occ.status = "pending";
    occ.planned_payment_cents = planned.planned_payment_cents;
    occ.planned_principal_cents = planned.planned_principal_cents;
    occ.planned_interest_cents = planned.planned_interest_cents;
    touch(occ);
  }
  return candidates.length;
}

function recalcToLastPending(loan: Loan): void {
  const pending = occurrencesOf(loan.id).filter((o) => o.status === "pending");
  const target =
    pending.length > 0
      ? pending[pending.length - 1]!.period_number
      : lastPaidPeriod(occurrencesOf(loan.id));
  recalcPending(loan, target);
}

function maybeMarkPaidOff(loan: Loan): void {
  const stillPending = occurrencesOf(loan.id).some((o) => o.status === "pending");
  if (!stillPending && remainingPrincipalCents(loan) === 0 && loan.status === "active") {
    loan.status = "paid_off";
    touch(loan);
  }
}

function makeOccurrencesFromSchedule(loanId: string, schedule: PlannedRow[]): LoanOccurrence[] {
  return schedule.map((row) => ({
    id: nextId("mock-loan-occ"),
    loan_id: loanId,
    period_number: row.period_number,
    due_date: row.due_date,
    planned_payment_cents: row.planned_payment_cents,
    planned_principal_cents: row.planned_principal_cents,
    planned_interest_cents: row.planned_interest_cents,
    actual_payment_cents: null,
    actual_interest_cents: null,
    status: "pending" as const,
    payment_tx_id: null,
    interest_tx_id: null,
    idempotency_key: nextId("mock-loan-occ-key"),
    created_at: nowIso(),
    updated_at: nowIso(),
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
  }));
}

function makeOccurrences(
  loanId: string,
  method: Loan["repayment_method"],
  principalCents: number,
  periods: number,
  firstDate: string,
  repaymentDay: number,
  annualRateBps: number,
): LoanOccurrence[] {
  const schedule = buildForPeriods(
    {
      method,
      start_principal_cents: principalCents,
      start_period_number: 1,
      rate_segments: [{ effective_from_period: 1, annual_rate_bps: annualRateBps }],
      first_repayment_date: firstDate,
      repayment_day: repaymentDay,
    },
    periods,
  );
  return makeOccurrencesFromSchedule(loanId, schedule);
}

function makeDebtAccount(name: string, currency: string, initialBalanceCents: number): Account {
  const row: Account = {
    id: nextId("mock-acc-loan-debt"),
    name,
    type: "debt",
    currency_code: currency,
    initial_balance_cents: initialBalanceCents,
    credit_limit_cents: null,
    statement_day: null,
    due_day: null,
    created_at: nowIso(),
    is_hidden: false,
    is_archived: false,
    updated_at: nowIso(),
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
  };
  db().accounts.push(row);
  return row;
}

function pushTxn(
  partial: Partial<Transaction> & Pick<Transaction, "kind" | "amount_cents" | "account_id">,
): Transaction {
  const txn: Transaction = {
    id: nextId("mock-txn-loan"),
    currency_code: "CNY",
    amount_native_cents: partial.amount_cents,
    fx_rate_used: null,
    fx_rate_source: null,
    to_account_id: null,
    funding_account_id: null,
    category_id: null,
    merchant_id: null,
    policy_id: null,
    loan_id: null,
    source: null,
    convert: null,
    refund_of_transaction_id: null,
    fundings: [],
    purchases: [],
    source_order_no: null,
    note: null,
    date: MOCK_TODAY,
    created_at: nowIso(),
    updated_at: nowIso(),
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
    ...partial,
  };
  db().transactions.push(txn);
  return txn;
}

export function previewCreateLoan(args: Record<string, unknown>): CreateLoanPreview {
  const input = obj<CreateLoanInput>(args, "input") as unknown as Record<string, unknown>;
  const mode = input["mode"] as unknown as Record<string, unknown>;
  const kind = String(mode["kind"] ?? "");
  const principal =
    kind === "new_debt_new_loan"
      ? numArg(mode, "principal_cents")
      : numArg(mode, "remaining_principal_cents");
  const method = (input["repayment_method"] as Loan["repayment_method"]) ?? "equal_payment";
  const rows = makeOccurrences(
    "preview-loan",
    method,
    principal,
    numArg(input, "total_periods"),
    String(input["first_repayment_date"] ?? MOCK_TODAY),
    numArg(input, "repayment_day"),
    numArg(input, "annual_rate_bps"),
  );
  const first = rows[0]!;
  return {
    first_payment_cents: first.planned_payment_cents,
    first_principal_cents: first.planned_principal_cents,
    first_interest_cents: first.planned_interest_cents,
    first_due_date: first.due_date,
    total_interest_cents: rows.reduce((sum, r) => sum + r.planned_interest_cents, 0),
    total_payment_cents: rows.reduce((sum, r) => sum + r.planned_payment_cents, 0),
    periods: rows.length,
  };
}

export function createLoan(args: Record<string, unknown>): CreateLoanResult {
  const input = obj<CreateLoanInput>(args, "input") as unknown as Record<string, unknown>;
  const mode = input["mode"] as unknown as Record<string, unknown>;
  const loanId = nextId("mock-loan");
  let debtAccountId = "";
  let principal = 0;
  let discrepancy: CreateLoanResult["discrepancy"] = null;
  let disbursementTxId: string | null = null;

  const modeKind = String(mode["kind"] ?? "");
  if (modeKind === "bind_existing") {
    debtAccountId = String(mode["debt_account_id"] ?? "");
    principal = numArg(mode, "remaining_principal_cents");
    const balance = accountBalanceCents(debtAccountId);
    discrepancy =
      Math.abs(balance) === principal
        ? null
        : {
            debt_balance_cents: balance,
            entered_remaining_principal_cents: principal,
            difference_cents: principal + balance,
          };
  } else if (modeKind === "new_debt_mid_stream") {
    principal = numArg(mode, "remaining_principal_cents");
    const account = makeDebtAccount(
      String(mode["debt_account_name"] ?? "贷款债务"),
      String(mode["currency_code"] ?? "CNY"),
      -principal,
    );
    debtAccountId = account.id;
  } else if (modeKind === "new_debt_new_loan") {
    principal = numArg(mode, "principal_cents");
    const currency = String(mode["currency_code"] ?? "CNY");
    const account = makeDebtAccount(String(mode["debt_account_name"] ?? "贷款债务"), currency, 0);
    debtAccountId = account.id;
    const disbursement = (mode["disbursement"] ?? {}) as Record<string, unknown>;
    if (String(disbursement["kind"] ?? "") === "funding_account") {
      const tx = pushTxn({
        kind: "transfer",
        amount_cents: principal,
        currency_code: currency,
        account_id: debtAccountId,
        to_account_id: String(disbursement["account_id"] ?? ""),
        loan_id: loanId,
        date: String(disbursement["date"] ?? MOCK_TODAY),
      });
      disbursementTxId = tx.id;
    } else {
      const tx = pushTxn({
        kind: "transfer",
        amount_cents: principal,
        currency_code: currency,
        account_id: debtAccountId,
        to_account_id: ensureBlackHoleAccount(currency),
        loan_id: loanId,
        date: String(disbursement["date"] ?? MOCK_TODAY),
      });
      disbursementTxId = tx.id;
    }
  } else {
    throw new Error(`替身后端：未知建档模式 ${modeKind}`);
  }

  const periods = numArg(input, "total_periods");
  const repaymentDay = numArg(input, "repayment_day");
  const loan: Loan = {
    id: loanId,
    name: String(input["name"] ?? ""),
    debt_account_id: debtAccountId,
    default_payment_account_id: String(input["default_payment_account_id"] ?? ""),
    interest_category_id: String(input["interest_category_id"] ?? ""),
    repayment_method: input["repayment_method"] as Loan["repayment_method"],
    initial_principal_cents: principal,
    annual_rate_bps: numArg(input, "annual_rate_bps"),
    total_periods: periods,
    repayment_day: repaymentDay,
    first_repayment_date: String(input["first_repayment_date"] ?? MOCK_TODAY),
    status: "active",
    created_at: nowIso(),
    updated_at: nowIso(),
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
  };
  db().loans.push(loan);
  db().loan_occurrences.push(
    ...makeOccurrences(
      loanId,
      loan.repayment_method,
      principal,
      periods,
      loan.first_repayment_date,
      repaymentDay,
      loan.annual_rate_bps,
    ),
  );
  emitLedgerChanged();
  return {
    loan_id: loanId,
    debt_account_id: debtAccountId,
    discrepancy,
    disbursement_tx_id: disbursementTxId,
  };
}

export function changeDefaultPaymentAccount(args: Record<string, unknown>): void {
  const loan = activeLoan(str(args, "id"));
  loan.default_payment_account_id = str(args, "accountId");
  touch(loan);
  emitLedgerChanged();
}

export function deleteLoan(args: Record<string, unknown>): void {
  const loan = activeLoan(str(args, "id"));
  for (const occ of occurrencesOf(loan.id)) {
    if (occ.status === "pending") {
      occ.is_deleted = true;
      touch(occ);
    }
  }
  softDelete(db().loans, loan.id, "贷款");
  emitLedgerChanged();
}

function activeOccurrence(id: string): LoanOccurrence {
  return findActive(db().loan_occurrences, id, "贷款期次");
}

function requireActiveLoan(loan: Loan): void {
  if (loan.status !== "active") throw new Error("替身后端：贷款已结清，不可执行该操作");
}

export function payOccurrence(args: Record<string, unknown>): PayOccurrenceResult {
  const occ = activeOccurrence(str(args, "id"));
  const input = optObj<PayOccurrenceInput>(args, "input") ?? {};
  const loan = activeLoan(occ.loan_id);
  requireActiveLoan(loan);
  if (occ.status !== "pending") throw new Error("替身后端：贷款期次不是待还状态");
  const rows = occurrencesOf(loan.id);
  const earliestPending = rows.filter((o) => o.status === "pending")[0];
  if (earliestPending && earliestPending.id !== occ.id) {
    throw new Error(
      `替身后端：贷款期次必须按顺序还款，最早待还期次为 ${earliestPending.period_number}: ${occ.id}`,
    );
  }
  const payment = input.actual_payment_cents ?? occ.planned_payment_cents;
  const interest = input.actual_interest_cents ?? occ.planned_interest_cents;
  const principal = payment - interest;
  if (principal < 0) throw new Error("替身后端：还款金额小于利息");
  const isFinalPending = !rows.some(
    (o) => o.status === "pending" && o.period_number > occ.period_number,
  );
  if (isFinalPending) {
    const remaining = remainingPrincipalCents(loan);
    if (principal !== remaining) {
      throw new Error(
        `替身后端：末期还本（${principal}）与剩余债务（${remaining}）不一致，差额 ${principal - remaining}: ${occ.id}`,
      );
    }
  }
  const date = input.date ?? occ.due_date;
  const currency = loanCurrency(loan);
  const paymentTx = pushTxn({
    kind: "transfer",
    amount_cents: payment,
    currency_code: currency,
    account_id: loan.default_payment_account_id,
    to_account_id: loan.debt_account_id,
    loan_id: loan.id,
    date,
  });
  let interestTxId: string | null = null;
  if (interest > 0) {
    const interestTx = pushTxn({
      kind: "expense",
      amount_cents: interest,
      currency_code: currency,
      account_id: loan.debt_account_id,
      category_id: loan.interest_category_id,
      loan_id: loan.id,
      date,
    });
    interestTxId = interestTx.id;
  }
  occ.status = "paid";
  occ.actual_payment_cents = payment;
  occ.actual_interest_cents = interest;
  occ.payment_tx_id = paymentTx.id;
  occ.interest_tx_id = interestTxId;
  touch(occ);
  recalcToLastPending(loan);
  maybeMarkPaidOff(loan);
  emitLedgerChanged();
  return {
    occurrence_id: occ.id,
    payment_tx_id: paymentTx.id,
    interest_tx_id: interestTxId,
    payment_cents: payment,
    interest_cents: interest,
    principal_cents: principal,
  };
}

function writeCancelPaid(occ: LoanOccurrence, loan: Loan): void {
  for (const txId of [occ.payment_tx_id, occ.interest_tx_id]) {
    const tx = legTx(txId);
    if (tx && !tx.is_deleted) {
      tx.is_deleted = true;
      touch(tx);
    }
  }
  occ.status = "pending";
  occ.actual_payment_cents = null;
  occ.actual_interest_cents = null;
  occ.payment_tx_id = null;
  occ.interest_tx_id = null;
  touch(occ);
  if (loan.status === "paid_off") {
    loan.status = "active";
    touch(loan);
  }
  recalcToLastPending(loan);
}

function ensureNoLaterPaid(loan: Loan, occ: LoanOccurrence): void {
  const later = occurrencesOf(loan.id).find(
    (o) => o.status === "paid" && o.period_number > occ.period_number,
  );
  if (later) {
    throw new Error(
      `替身后端：撤销已还期次必须从最后一期开始，存在更晚的已还期次（${later.period_number}）: ${occ.id}`,
    );
  }
}

export function cancelPaidOccurrence(args: Record<string, unknown>): void {
  const occ = activeOccurrence(str(args, "id"));
  if (occ.status !== "paid") throw new Error("替身后端：贷款期次不是已还状态");
  const loan = loanById(occ.loan_id);
  ensureNoLaterPaid(loan, occ);
  writeCancelPaid(occ, loan);
  emitLedgerChanged();
}

export function revokeResidualLeg(args: Record<string, unknown>): void {
  const occ = activeOccurrence(str(args, "id"));
  if (occ.status !== "paid") throw new Error("替身后端：贷款期次不是已还状态");
  const loan = loanById(occ.loan_id);
  ensureNoLaterPaid(loan, occ);
  writeCancelPaid(occ, loan);
  emitLedgerChanged();
}

export function addRateChange(args: Record<string, unknown>): string {
  const loan = activeLoan(str(args, "id"));
  requireActiveLoan(loan);
  const bps = numArg(args, "annualRateBps");
  if (bps < 0) throw new Error("替身后端：年利率不能为负");
  const row = {
    id: nextId("mock-loan-rate"),
    loan_id: loan.id,
    effective_date: str(args, "effectiveDate"),
    annual_rate_bps: bps,
    note: (args["note"] as string | null) ?? null,
    created_at: nowIso(),
    updated_at: nowIso(),
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
  };
  db().loan_rate_changes.push(row);
  recalcToLastPending(loan);
  emitLedgerChanged();
  return row.id;
}

export function revokeRateChange(args: Record<string, unknown>): void {
  const row = findActive(db().loan_rate_changes, str(args, "id"), "利率变更");
  const loan = loanById(row.loan_id);
  softDelete(db().loan_rate_changes, row.id, "利率变更");
  recalcToLastPending(loan);
  emitLedgerChanged();
}

interface PrepayPlan {
  schedule: PlannedRow[];
  shorten_term_valid: boolean;
  required_periods: number | null;
  new_balance_cents: number;
  remaining_periods_now: number;
  current_total_interest_cents: number;
}

function computePrepayPlan(
  loan: Loan,
  principalCents: number,
  strategy: PrepaymentStrategy,
): PrepayPlan {
  if (principalCents <= 0) throw new Error("替身后端：提前还本金额必须大于 0");
  const remaining = remainingPrincipalCents(loan);
  if (remaining <= 0) throw new Error("替身后端：贷款剩余本金为 0，不可提前还款");
  if (principalCents === remaining) {
    throw new Error(
      `替身后端：提前还本等于全部剩余债务（${remaining}），请改走全部提前结清: ${loan.id}`,
    );
  }
  if (principalCents > remaining) {
    throw new Error(`替身后端：提前还本（${principalCents}）超过剩余债务（${remaining}）`);
  }
  const rows = occurrencesOf(loan.id);
  const lastPaid = lastPaidPeriod(rows);
  const pending = rows.filter((o) => o.period_number > lastPaid && o.status === "pending");
  if (pending.length === 0) throw new Error("替身后端：贷款没有待还期次");
  const firstPending = pending[0]!;
  const lastPendingPeriod = pending[pending.length - 1]!.period_number;
  const remainingPeriodsNow = lastPendingPeriod - firstPending.period_number + 1;
  if (pending.length !== remainingPeriodsNow) {
    throw new Error("替身后端：待还期次不连续，无法试算提前还款");
  }
  const currentInterest = pending.reduce((s, o) => s + o.planned_interest_cents, 0);
  const newBalance = remaining - principalCents;
  const segments = rateSegmentsFor(loan, pending);
  const spec: ScheduleSpec = {
    method: loan.repayment_method,
    start_principal_cents: newBalance,
    start_period_number: firstPending.period_number,
    rate_segments: segments,
    first_repayment_date: firstPending.due_date,
    repayment_day: loan.repayment_day,
  };
  let schedule: PlannedRow[] = [];
  let valid = true;
  let required: number | null = null;
  if (strategy === "reduce_payment") {
    schedule = buildForPeriods(spec, remainingPeriodsNow);
  } else if (loan.repayment_method === "equal_payment") {
    const fixed = firstPending.planned_payment_cents;
    if (fixed <= 0) {
      valid = false;
      required = remainingPeriodsNow;
    } else {
      const built = buildForFixedPayment(spec, fixed);
      if (built === null) {
        valid = false;
        required = Number.MAX_SAFE_INTEGER;
      } else if (built.length >= remainingPeriodsNow) {
        valid = false;
        required = built.length;
      } else {
        schedule = built;
        required = built.length;
      }
    }
  } else if (loan.repayment_method === "equal_principal") {
    const monthlyPrincipal = firstPending.planned_principal_cents;
    if (monthlyPrincipal <= 0) {
      valid = false;
      required = remainingPeriodsNow;
    } else {
      required = Math.ceil(newBalance / monthlyPrincipal);
      if (required >= remainingPeriodsNow) {
        valid = false;
      } else {
        schedule = buildForPeriods(spec, required);
      }
    }
  } else {
    valid = false;
    required = remainingPeriodsNow;
  }
  return {
    schedule,
    shorten_term_valid: valid,
    required_periods: required,
    new_balance_cents: newBalance,
    remaining_periods_now: remainingPeriodsNow,
    current_total_interest_cents: currentInterest,
  };
}

export function previewPrepayment(args: Record<string, unknown>): PrepaymentPreview {
  const loan = activeLoan(str(args, "id"));
  requireActiveLoan(loan);
  const accrued = optNumArg(args, "accruedInterestCents", 0);
  const fee = optNumArg(args, "feeCents", 0);
  if (accrued < 0 || fee < 0) throw new Error("替身后端：应计利息与手续费不能为负");
  const principal = numArg(args, "principalCents");
  const strategy = String(args["strategy"] ?? "shorten_term") as PrepaymentStrategy;
  const plan = computePrepayPlan(loan, principal, strategy);
  if (plan.shorten_term_valid && plan.schedule.length > 0) {
    const totalInterestAfter = plan.schedule.reduce((s, r) => s + r.planned_interest_cents, 0);
    return {
      new_payment_cents: plan.schedule[0]!.planned_payment_cents,
      new_end_date: plan.schedule[plan.schedule.length - 1]!.due_date,
      remaining_periods: plan.schedule.length,
      required_periods: plan.required_periods,
      shorten_term_valid: true,
      total_interest_after_cents: totalInterestAfter,
      interest_saved_vs_now_cents: plan.current_total_interest_cents - totalInterestAfter,
      new_balance_cents: plan.new_balance_cents,
      current_total_interest_cents: plan.current_total_interest_cents,
    };
  }
  return {
    new_payment_cents: null,
    new_end_date: null,
    remaining_periods: plan.remaining_periods_now,
    required_periods: plan.required_periods,
    shorten_term_valid: false,
    total_interest_after_cents: plan.current_total_interest_cents,
    interest_saved_vs_now_cents: 0,
    new_balance_cents: plan.new_balance_cents,
    current_total_interest_cents: plan.current_total_interest_cents,
  };
}

function insertPrepayLegs(
  loan: Loan,
  principal: number,
  accrued: number,
  fee: number,
  feeCategoryId: string | null,
  paymentAccountId: string | null,
  date: string,
): { paymentTxId: string; interestTxId: string | null; feeTxId: string | null } {
  const currency = loanCurrency(loan);
  const paymentAccount = paymentAccountId ?? loan.default_payment_account_id;
  const paymentTx = pushTxn({
    kind: "transfer",
    amount_cents: principal + accrued,
    currency_code: currency,
    account_id: paymentAccount,
    to_account_id: loan.debt_account_id,
    loan_id: loan.id,
    date,
  });
  let interestTxId: string | null = null;
  if (accrued > 0) {
    interestTxId = pushTxn({
      kind: "expense",
      amount_cents: accrued,
      currency_code: currency,
      account_id: loan.debt_account_id,
      category_id: loan.interest_category_id,
      loan_id: loan.id,
      date,
    }).id;
  }
  let feeTxId: string | null = null;
  if (fee > 0) {
    if (!feeCategoryId) throw new Error("替身后端：手续费大于 0 时必须提供费用分类");
    feeTxId = pushTxn({
      kind: "expense",
      amount_cents: fee,
      currency_code: currency,
      account_id: paymentAccount,
      category_id: feeCategoryId,
      loan_id: loan.id,
      date,
    }).id;
  }
  return { paymentTxId: paymentTx.id, interestTxId, feeTxId };
}

export function executePrepayment(args: Record<string, unknown>): PrepayResult {
  const loan = activeLoan(str(args, "id"));
  requireActiveLoan(loan);
  const input = obj<PrepayInput>(args, "input");
  const fields = input as unknown as Record<string, unknown>;
  const principal = numArg(fields, "principal_cents");
  const accrued = numArg(fields, "accrued_interest_cents");
  const fee = numArg(fields, "fee_cents");
  if (accrued < 0 || fee < 0) throw new Error("替身后端：应计利息与手续费不能为负");
  const strategy = input.strategy;
  const plan = computePrepayPlan(loan, principal, strategy);
  if (!plan.shorten_term_valid) {
    const required = plan.required_periods ?? plan.remaining_periods_now;
    throw new Error(
      `替身后端：按原月供需要 ${required} 期，不少于剩余 ${plan.remaining_periods_now} 期，缩短期限无效果，请改选减少月供`,
    );
  }
  const date = String(input.prepayment_date ?? MOCK_TODAY);
  const legs = insertPrepayLegs(
    loan,
    principal,
    accrued,
    fee,
    input.fee_category_id ?? null,
    input.payment_account_id ?? null,
    date,
  );
  const prepaymentId = nextId("mock-loan-prepay");
  db().loan_prepayments.push({
    id: prepaymentId,
    loan_id: loan.id,
    prepayment_date: date,
    kind: "partial",
    principal_cents: principal,
    accrued_interest_cents: accrued,
    fee_cents: fee,
    strategy,
    payment_tx_id: legs.paymentTxId,
    interest_tx_id: legs.interestTxId,
    fee_tx_id: legs.feeTxId,
    created_at: nowIso(),
    updated_at: nowIso(),
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
  });
  const lastPlanned = plan.schedule[plan.schedule.length - 1]!;
  recalcPending(loan, lastPlanned.period_number, plan.schedule);
  emitLedgerChanged();
  return {
    prepayment_id: prepaymentId,
    payment_tx_id: legs.paymentTxId,
    interest_tx_id: legs.interestTxId,
    fee_tx_id: legs.feeTxId,
    principal_cents: principal,
    accrued_interest_cents: accrued,
    fee_cents: fee,
    new_balance_cents: plan.new_balance_cents,
    new_end_date: lastPlanned.due_date,
    remaining_periods: plan.schedule.length,
  };
}

export function revokePrepayment(args: Record<string, unknown>): void {
  const row = findActive(db().loan_prepayments, str(args, "id"), "提前还款");
  const loan = loanById(row.loan_id);
  for (const txId of [row.payment_tx_id, row.interest_tx_id, row.fee_tx_id]) {
    const tx = legTx(txId);
    if (tx && !tx.is_deleted) {
      tx.is_deleted = true;
      touch(tx);
    }
  }
  softDelete(db().loan_prepayments, row.id, "提前还款");
  if (row.kind === "full_settlement" && loan.status === "paid_off") {
    loan.status = "active";
    touch(loan);
  }
  recalcPending(loan, loan.total_periods);
  emitLedgerChanged();
}

export function settleLoan(args: Record<string, unknown>): PrepayResult {
  const loan = activeLoan(str(args, "id"));
  requireActiveLoan(loan);
  const accrued = numArg(args, "accruedInterestCents");
  const fee = numArg(args, "feeCents");
  if (accrued < 0 || fee < 0) throw new Error("替身后端：应计利息与手续费不能为负");
  const principal = remainingPrincipalCents(loan);
  if (principal <= 0) throw new Error("替身后端：贷款剩余债务为 0，无需结清");
  const date = String(args["prepaymentDate"] ?? MOCK_TODAY);
  const legs = insertPrepayLegs(
    loan,
    principal,
    accrued,
    fee,
    (args["feeCategoryId"] as string | null) ?? null,
    (args["paymentAccountId"] as string | null) ?? null,
    date,
  );
  const prepaymentId = nextId("mock-loan-prepay");
  db().loan_prepayments.push({
    id: prepaymentId,
    loan_id: loan.id,
    prepayment_date: date,
    kind: "full_settlement",
    principal_cents: principal,
    accrued_interest_cents: accrued,
    fee_cents: fee,
    strategy: null,
    payment_tx_id: legs.paymentTxId,
    interest_tx_id: legs.interestTxId,
    fee_tx_id: legs.feeTxId,
    created_at: nowIso(),
    updated_at: nowIso(),
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
  });
  for (const occ of occurrencesOf(loan.id)) {
    if (occ.status === "pending") {
      occ.status = "cancelled";
      touch(occ);
    }
  }
  loan.status = "paid_off";
  touch(loan);
  emitLedgerChanged();
  return {
    prepayment_id: prepaymentId,
    payment_tx_id: legs.paymentTxId,
    interest_tx_id: legs.interestTxId,
    fee_tx_id: legs.feeTxId,
    principal_cents: principal,
    accrued_interest_cents: accrued,
    fee_cents: fee,
    new_balance_cents: 0,
    new_end_date: null,
    remaining_periods: 0,
  };
}

export function repairMissingLeg(args: Record<string, unknown>): RepairMissingLegResult {
  const occ = activeOccurrence(str(args, "id"));
  const leg = String(args["leg"] ?? "payment") as ReconcileLeg;
  if (leg === "fee") throw new Error("替身后端：期次不存在违约金腿");
  const loan = loanById(occ.loan_id);
  const existingId = leg === "payment" ? occ.payment_tx_id : occ.interest_tx_id;
  const existing = legTx(existingId);
  if (legAlive(existing)) throw new Error("替身后端：该腿不缺失");
  const amount =
    leg === "payment"
      ? (occ.actual_payment_cents ?? occ.planned_payment_cents)
      : (occ.actual_interest_cents ?? occ.planned_interest_cents);
  const currency = loanCurrency(loan);
  if (existing) {
    existing.is_deleted = false;
    touch(existing);
    emitLedgerChanged();
    return { occurrence_id: occ.id, leg, leg_tx_id: existing.id, resurrected: true };
  }
  let tx: Transaction;
  if (leg === "payment") {
    tx = pushTxn({
      kind: "transfer",
      amount_cents: amount,
      currency_code: currency,
      account_id: loan.default_payment_account_id,
      to_account_id: loan.debt_account_id,
      loan_id: loan.id,
      date: occ.due_date,
    });
    occ.payment_tx_id = tx.id;
  } else {
    tx = pushTxn({
      kind: "expense",
      amount_cents: amount,
      currency_code: currency,
      account_id: loan.debt_account_id,
      category_id: loan.interest_category_id,
      loan_id: loan.id,
      date: occ.due_date,
    });
    occ.interest_tx_id = tx.id;
  }
  touch(occ);
  emitLedgerChanged();
  return { occurrence_id: occ.id, leg, leg_tx_id: tx.id, resurrected: false };
}

export function repairPrepaymentMissingLeg(
  args: Record<string, unknown>,
): RepairPrepaymentMissingLegResult {
  const event = findActive(db().loan_prepayments, str(args, "id"), "提前还款");
  const leg = String(args["leg"] ?? "payment") as ReconcileLeg;
  const loan = loanById(event.loan_id);
  const expected =
    leg === "payment"
      ? event.principal_cents + event.accrued_interest_cents
      : leg === "interest"
        ? event.accrued_interest_cents
        : event.fee_cents;
  if (expected <= 0) throw new Error("替身后端：该腿无应补金额");
  const existingId =
    leg === "payment"
      ? event.payment_tx_id
      : leg === "interest"
        ? event.interest_tx_id
        : event.fee_tx_id;
  const existing = legTx(existingId);
  if (legAlive(existing)) throw new Error("替身后端：该腿不缺失");
  if (existing) {
    existing.is_deleted = false;
    touch(existing);
    touch(event);
    emitLedgerChanged();
    return { prepayment_id: event.id, leg, leg_tx_id: existing.id, resurrected: true };
  }
  const currency = loanCurrency(loan);
  let tx: Transaction;
  if (leg === "payment") {
    tx = pushTxn({
      kind: "transfer",
      amount_cents: expected,
      currency_code: currency,
      account_id: loan.default_payment_account_id,
      to_account_id: loan.debt_account_id,
      loan_id: loan.id,
      date: event.prepayment_date,
    });
    event.payment_tx_id = tx.id;
  } else if (leg === "interest") {
    tx = pushTxn({
      kind: "expense",
      amount_cents: expected,
      currency_code: currency,
      account_id: loan.debt_account_id,
      category_id: loan.interest_category_id,
      loan_id: loan.id,
      date: event.prepayment_date,
    });
    event.interest_tx_id = tx.id;
  } else {
    throw new Error("替身后端：手续费腿缺失且无分类来源");
  }
  touch(event);
  emitLedgerChanged();
  return { prepayment_id: event.id, leg, leg_tx_id: tx.id, resurrected: false };
}

export function repairAmountDrift(args: Record<string, unknown>): RepairDriftResult {
  const occ = activeOccurrence(str(args, "id"));
  const mode = String(args["mode"] ?? "restore_planned") as RepairDriftMode;
  const paymentTx = legTx(occ.payment_tx_id);
  const interestTx = legTx(occ.interest_tx_id);
  if (mode === "restore_planned") {
    if (paymentTx && !paymentTx.is_deleted) paymentTx.amount_cents = occ.planned_payment_cents;
    if (interestTx && !interestTx.is_deleted) interestTx.amount_cents = occ.planned_interest_cents;
  } else {
    if (paymentTx && !paymentTx.is_deleted) occ.actual_payment_cents = paymentTx.amount_cents;
    if (interestTx && !interestTx.is_deleted) occ.actual_interest_cents = interestTx.amount_cents;
  }
  touch(occ);
  emitLedgerChanged();
  return {
    occurrence_id: occ.id,
    mode,
    payment_tx_id: paymentTx && !paymentTx.is_deleted ? paymentTx.id : null,
    interest_tx_id: interestTx && !interestTx.is_deleted ? interestTx.id : null,
  };
}

export function registerLoanHandlers(): void {
  registerMockCommand("list_loans", () => listLoans());
  registerMockCommand("get_loan", (args) => getLoan(args));
  registerMockCommand("preview_prepayment", (args) => previewPrepayment(args));
  registerMockCommand("preview_create_loan", (args) => previewCreateLoan(args));
  registerMockCommand("create_loan", (args) => createLoan(args));
  registerMockCommand("change_default_payment_account", (args) =>
    changeDefaultPaymentAccount(args),
  );
  registerMockCommand("delete_loan", (args) => deleteLoan(args));
  registerMockCommand("pay_occurrence", (args) => payOccurrence(args));
  registerMockCommand("cancel_paid_occurrence", (args) => cancelPaidOccurrence(args));
  registerMockCommand("add_rate_change", (args) => addRateChange(args));
  registerMockCommand("revoke_rate_change", (args) => revokeRateChange(args));
  registerMockCommand("execute_prepayment", (args) => executePrepayment(args));
  registerMockCommand("revoke_prepayment", (args) => revokePrepayment(args));
  registerMockCommand("settle_loan", (args) => settleLoan(args));
  registerMockCommand("repair_missing_leg", (args) => repairMissingLeg(args));
  registerMockCommand("repair_amount_drift", (args) => repairAmountDrift(args));
  registerMockCommand("revoke_residual_leg", (args) => revokeResidualLeg(args));
  registerMockCommand("repair_prepayment_missing_leg", (args) => repairPrepaymentMissingLeg(args));
}
