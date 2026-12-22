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
  Transaction,
} from "@ledger/types";
import { accountBalanceCents } from "./ledger";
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
  softDelete,
  str,
  touch,
} from "./state";

function activeLoan(id: string): Loan {
  return findActive(db().loans, id, "贷款");
}

function occurrencesOf(loanId: string): LoanOccurrence[] {
  return db()
    .loan_occurrences.filter((o) => o.loan_id === loanId && !o.is_deleted)
    .sort((a, b) => a.period_number - b.period_number);
}

export function remainingPrincipalCents(loan: Loan): number {
  if (loan.status === "paid_off") return 0;
  return Math.max(0, -accountBalanceCents(loan.debt_account_id));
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
  const reconciliation = detectReconciliation(loan);
  return {
    loan: { ...loan },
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

function detectReconciliation(loan: Loan): LoanDetail["reconciliation"] {
  const anomalies: LoanDetail["reconciliation"]["anomalous_occurrences"] = [];
  for (const occ of occurrencesOf(loan.id)) {
    if (occ.status !== "paid") continue;
    const codes: LoanDetail["reconciliation"]["anomalous_occurrences"][number]["anomalies"] = [];
    const paymentTx = occ.payment_tx_id
      ? db().transactions.find((t) => t.id === occ.payment_tx_id)
      : undefined;
    if (!paymentTx || paymentTx.is_deleted) codes.push("missing_transfer");
    else if (
      occ.actual_payment_cents !== null &&
      paymentTx.amount_cents !== occ.actual_payment_cents
    )
      codes.push("amount_drift");
    if (codes.length > 0)
      anomalies.push({ entity_id: occ.id, period_number: occ.period_number, anomalies: codes });
  }
  const pendingPrincipal = occurrencesOf(loan.id)
    .filter((o) => o.status === "pending")
    .reduce((sum, o) => sum + o.planned_principal_cents, 0);
  const debtBalance = accountBalanceCents(loan.debt_account_id);
  const deviation = loan.status === "paid_off" ? 0 : pendingPrincipal + debtBalance;
  return {
    loan_id: loan.id,
    anomalous_occurrences: anomalies,
    anomalous_prepayments: [],
    debt_balance_cents: debtBalance,
    pending_principal_cents: pendingPrincipal,
    balance_deviation_cents: deviation,
    balance_deviates: deviation !== 0,
  };
}

function buildDetail(loan: Loan): LoanDetail {
  return {
    loan: { ...loan },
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

function advanceDueDate(first: string, repaymentDay: number, offset: number): string {
  const [yStr, mStr] = first.split("-");
  const totalMonths = Number(yStr) * 12 + (Number(mStr) - 1) + offset;
  const year = Math.floor(totalMonths / 12);
  const month = (totalMonths % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(repaymentDay, lastDay);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function makeOccurrences(
  loanId: string,
  principalCents: number,
  periods: number,
  firstDate: string,
  repaymentDay: number,
  annualRateBps: number,
): LoanOccurrence[] {
  const rows: LoanOccurrence[] = [];
  const basePrincipal = periods > 0 ? Math.floor(principalCents / periods) : 0;
  let allocated = 0;
  for (let i = 0; i < periods; i++) {
    const principal = i === periods - 1 ? principalCents - allocated : basePrincipal;
    allocated += principal;
    const interest = Math.round(
      ((principalCents - allocated + principal) * annualRateBps) / 120000,
    );
    rows.push({
      id: nextId("mock-loan-occ"),
      loan_id: loanId,
      period_number: i + 1,
      due_date: advanceDueDate(firstDate, repaymentDay, i),
      planned_payment_cents: principal + interest,
      planned_principal_cents: principal,
      planned_interest_cents: interest,
      actual_payment_cents: null,
      actual_interest_cents: null,
      status: "pending",
      payment_tx_id: null,
      interest_tx_id: null,
      idempotency_key: nextId("mock-loan-occ-key"),
      created_at: nowIso(),
      updated_at: nowIso(),
      version: 1,
      device_id: DEVICE_ID,
      is_deleted: false,
    });
  }
  return rows;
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
  const loanId = "preview-loan";
  const rows = makeOccurrences(
    loanId,
    principal,
    numArg(input, "total_periods"),
    String(input["first_repayment_date"] ?? MOCK_TODAY),
    numArg(input, "repayment_day"),
    numArg(input, "annual_rate_bps"),
  );
  const first = rows[0];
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
        to_account_id: null,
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
      principal,
      periods,
      loan.first_repayment_date,
      repaymentDay,
      loan.annual_rate_bps,
    ),
  );
  if (modeKind === "new_debt_new_loan" && disbursementTxId === null) {
    disbursementTxId = null;
  }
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

export function payOccurrence(args: Record<string, unknown>): PayOccurrenceResult {
  const occ = activeOccurrence(str(args, "id"));
  const input = obj<PayOccurrenceInput>(args, "input") ?? {};
  const loan = activeLoan(occ.loan_id);
  if (occ.status !== "pending") throw new Error("替身后端：贷款期次不是待还状态");
  const payment = input.actual_payment_cents ?? occ.planned_payment_cents;
  const interest = input.actual_interest_cents ?? occ.planned_interest_cents;
  const principal = payment - interest;
  if (principal < 0) throw new Error("替身后端：还款金额小于利息");
  const date = input.date ?? occ.due_date;
  const paymentTx = pushTxn({
    kind: "transfer",
    amount_cents: payment,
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
  if (occurrencesOf(loan.id).every((o) => o.status !== "pending")) {
    loan.status = "paid_off";
    touch(loan);
  }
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

export function cancelPaidOccurrence(args: Record<string, unknown>): void {
  const occ = activeOccurrence(str(args, "id"));
  if (occ.status !== "paid") throw new Error("替身后端：贷款期次不是已还状态");
  const loan = activeLoan(occ.loan_id);
  for (const txId of [occ.payment_tx_id, occ.interest_tx_id]) {
    const tx = txId ? db().transactions.find((t) => t.id === txId) : undefined;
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
  loan.status = "active";
  touch(loan);
  emitLedgerChanged();
}

export function addRateChange(args: Record<string, unknown>): string {
  const loan = activeLoan(str(args, "id"));
  const row = {
    id: nextId("mock-loan-rate"),
    loan_id: loan.id,
    effective_date: str(args, "effectiveDate"),
    annual_rate_bps: numArg(args, "annualRateBps"),
    note: null,
    created_at: nowIso(),
    updated_at: nowIso(),
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
  };
  db().loan_rate_changes.push(row);
  loan.annual_rate_bps = row.annual_rate_bps;
  touch(loan);
  emitLedgerChanged();
  return row.id;
}

export function revokeRateChange(args: Record<string, unknown>): void {
  softDelete(db().loan_rate_changes, str(args, "id"), "利率变更");
  emitLedgerChanged();
}

function pendingOccurrences(loanId: string): LoanOccurrence[] {
  return occurrencesOf(loanId).filter((o) => o.status === "pending");
}

export function previewPrepayment(args: Record<string, unknown>): PrepaymentPreview {
  const loan = activeLoan(str(args, "id"));
  const principal = numArg(args, "principalCents");
  const strategy = String(args["strategy"] ?? "shorten_term") as PrepaymentStrategy;
  const remaining = remainingPrincipalCents(loan);
  const pending = pendingOccurrences(loan.id);
  const newBalance = remaining - principal;
  const currentInterest = pending.reduce((s, o) => s + o.planned_interest_cents, 0);
  const avgPrincipal = pending.length > 0 ? remaining / pending.length : 0;
  const required = avgPrincipal > 0 ? Math.ceil(newBalance / avgPrincipal) : 0;
  const valid = newBalance >= 0 && required <= pending.length;
  const interestAfter =
    pending.length > 0
      ? Math.round((currentInterest * Math.max(newBalance, 0)) / Math.max(remaining, 1))
      : 0;
  return {
    new_payment_cents:
      strategy === "reduce_payment" && pending.length > 0
        ? Math.round(newBalance / pending.length) + (pending[0]?.planned_interest_cents ?? 0)
        : null,
    new_end_date:
      strategy === "shorten_term" && valid && required > 0
        ? (pending[required - 1]?.due_date ?? null)
        : strategy === "shorten_term" && newBalance <= 0
          ? null
          : (pending[pending.length - 1]?.due_date ?? null),
    remaining_periods: pending.length,
    required_periods: strategy === "shorten_term" ? required : null,
    shorten_term_valid: valid,
    total_interest_after_cents: interestAfter,
    interest_saved_vs_now_cents: currentInterest - interestAfter,
    new_balance_cents: newBalance,
    current_total_interest_cents: currentInterest,
  };
}

function executePrepayInternal(
  loan: Loan,
  principal: number,
  accrued: number,
  fee: number,
  feeCategoryId: string | null,
  paymentAccountId: string | null,
  date: string,
  kind: "partial" | "full_settlement",
  strategy: PrepaymentStrategy | null,
): PrepayResult {
  const paymentAccount = paymentAccountId ?? loan.default_payment_account_id;
  const paymentTx = pushTxn({
    kind: "transfer",
    amount_cents: principal,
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
      account_id: loan.debt_account_id,
      category_id: loan.interest_category_id,
      loan_id: loan.id,
      date,
    }).id;
  }
  let feeTxId: string | null = null;
  if (fee > 0) {
    feeTxId = pushTxn({
      kind: "expense",
      amount_cents: fee,
      account_id: loan.debt_account_id,
      category_id: feeCategoryId ?? loan.interest_category_id,
      loan_id: loan.id,
      date,
    }).id;
  }
  const prepaymentId = nextId("mock-loan-prepay");
  db().loan_prepayments.push({
    id: prepaymentId,
    loan_id: loan.id,
    prepayment_date: date,
    kind,
    principal_cents: principal,
    accrued_interest_cents: accrued,
    fee_cents: fee,
    strategy,
    payment_tx_id: paymentTx.id,
    interest_tx_id: interestTxId,
    fee_tx_id: feeTxId,
    created_at: nowIso(),
    updated_at: nowIso(),
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
  });
  const newBalance = Math.max(0, remainingPrincipalCents(loan));
  const pending = pendingOccurrences(loan.id);
  if (kind === "full_settlement" || newBalance === 0) {
    for (const occ of pending) {
      occ.status = "cancelled";
      touch(occ);
    }
    loan.status = "paid_off";
  } else {
    const base = Math.floor(newBalance / pending.length);
    let allocated = 0;
    pending.forEach((occ, i) => {
      const p = i === pending.length - 1 ? newBalance - allocated : base;
      allocated += p;
      occ.planned_principal_cents = p;
      occ.planned_payment_cents = p + occ.planned_interest_cents;
      touch(occ);
    });
  }
  touch(loan);
  emitLedgerChanged();
  return {
    prepayment_id: prepaymentId,
    payment_tx_id: paymentTx.id,
    interest_tx_id: interestTxId,
    fee_tx_id: feeTxId,
    principal_cents: principal,
    accrued_interest_cents: accrued,
    fee_cents: fee,
    new_balance_cents: kind === "full_settlement" ? 0 : newBalance,
    new_end_date: pendingOccurrences(loan.id).at(-1)?.due_date ?? null,
    remaining_periods: pendingOccurrences(loan.id).length,
  };
}

export function executePrepayment(args: Record<string, unknown>): PrepayResult {
  const loan = activeLoan(str(args, "id"));
  const input = obj<PrepayInput>(args, "input");
  const fields = input as unknown as Record<string, unknown>;
  return executePrepayInternal(
    loan,
    numArg(fields, "principal_cents"),
    numArg(fields, "accrued_interest_cents"),
    numArg(fields, "fee_cents"),
    (input.fee_category_id ?? null) as string | null,
    input.payment_account_id ?? null,
    String(input.prepayment_date ?? MOCK_TODAY),
    "partial",
    input.strategy,
  );
}

export function revokePrepayment(args: Record<string, unknown>): void {
  const row = findActive(db().loan_prepayments, str(args, "id"), "提前还款");
  const loan = activeLoan(row.loan_id);
  for (const txId of [row.payment_tx_id, row.interest_tx_id, row.fee_tx_id]) {
    const tx = txId ? db().transactions.find((t) => t.id === txId) : undefined;
    if (tx && !tx.is_deleted) {
      tx.is_deleted = true;
      touch(tx);
    }
  }
  softDelete(db().loan_prepayments, row.id, "提前还款");
  loan.status = "active";
  touch(loan);
  emitLedgerChanged();
}

export function settleLoan(args: Record<string, unknown>): PrepayResult {
  const loan = activeLoan(str(args, "id"));
  const principal = remainingPrincipalCents(loan);
  return executePrepayInternal(
    loan,
    principal,
    numArg(args, "accruedInterestCents"),
    numArg(args, "feeCents"),
    (args["feeCategoryId"] as string | null) ?? null,
    (args["paymentAccountId"] as string | null) ?? null,
    String(args["prepaymentDate"] ?? MOCK_TODAY),
    "full_settlement",
    null,
  );
}

export function repairMissingLeg(args: Record<string, unknown>): RepairMissingLegResult {
  const occ = activeOccurrence(str(args, "id"));
  const leg = String(args["leg"] ?? "payment") as ReconcileLeg;
  const loan = activeLoan(occ.loan_id);
  const existingId = leg === "payment" ? occ.payment_tx_id : occ.interest_tx_id;
  const existing = existingId ? db().transactions.find((t) => t.id === existingId) : undefined;
  if (existing && !existing.is_deleted) throw new Error("替身后端：该腿不缺失");
  const resurrected = !!existing;
  const amount =
    leg === "payment"
      ? (occ.actual_payment_cents ?? occ.planned_payment_cents)
      : (occ.actual_interest_cents ?? occ.planned_interest_cents);
  let tx: Transaction;
  if (leg === "payment") {
    tx = pushTxn({
      kind: "transfer",
      amount_cents: amount,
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
      account_id: loan.debt_account_id,
      category_id: loan.interest_category_id,
      loan_id: loan.id,
      date: occ.due_date,
    });
    occ.interest_tx_id = tx.id;
  }
  touch(occ);
  emitLedgerChanged();
  return { occurrence_id: occ.id, leg, leg_tx_id: tx.id, resurrected };
}

export function repairAmountDrift(args: Record<string, unknown>): RepairDriftResult {
  const occ = activeOccurrence(str(args, "id"));
  const mode = String(args["mode"] ?? "restore_planned") as RepairDriftMode;
  const paymentTx = occ.payment_tx_id
    ? db().transactions.find((t) => t.id === occ.payment_tx_id)
    : undefined;
  const interestTx = occ.interest_tx_id
    ? db().transactions.find((t) => t.id === occ.interest_tx_id)
    : undefined;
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
