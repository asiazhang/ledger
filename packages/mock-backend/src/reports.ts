import { registerMockCommand } from "./tauri/core";
import type {
  AccountFlowReport,
  AccountFlowRow,
  CashFlowSankeyReport,
  Category,
  CategoryShare,
  FixedExpenseSourceKind,
  FixedExpenseSourceRow,
  FixedVsVariableMonth,
  FixedVsVariableReport,
  MerchantSharesReport,
  MonthlySummary,
  ReportDateRange,
  SankeyNode,
  SankeyNodeType,
  SpendingRhythmReport,
  TopExpenseRow,
  Transaction,
  WeekdaySpend,
} from "@ledger/types";
import { argsOf, cmpCodepoint, db, str } from "./state";

function activeTxns(): Transaction[] {
  return db().transactions.filter((t) => !t.is_deleted);
}

function optStr(args: Record<string, unknown>, key: string): string | null {
  const v = args[key];
  return typeof v === "string" ? v : null;
}

function optNum(args: Record<string, unknown>, key: string): number | null {
  const v = args[key];
  return typeof v === "number" ? v : null;
}

function periodPredicate(
  from: string | null,
  to: string | null,
): ((date: string) => boolean) | null {
  if (from === null && to === null) return null;
  return (date: string) => (from === null || date >= from) && (to === null || date <= to);
}

function txnFilter(
  period: ((date: string) => boolean) | null,
  legacyMonth: string | null,
  legacyYear: number | null,
): (t: Transaction) => boolean {
  return (t) => {
    if (period) return period(t.date);
    if (legacyMonth !== null && !t.date.startsWith(legacyMonth)) return false;
    if (legacyYear !== null && !t.date.startsWith(String(legacyYear))) return false;
    return true;
  };
}

function incomeNetCents(t: Transaction): number {
  return t.kind === "income" || t.kind === "dividend" ? t.amount_native_cents : 0;
}

function expenseGrossCents(t: Transaction): number {
  return t.kind === "expense" ? t.amount_native_cents : 0;
}

function refundGrossCents(t: Transaction): number {
  return t.kind === "refund" ? t.amount_native_cents : 0;
}

function expenseNetCents(t: Transaction): number {
  if (t.kind === "expense") return t.amount_native_cents;
  if (t.kind === "refund") return -t.amount_native_cents;
  return 0;
}

export function reportDateRange(): ReportDateRange {
  const dates = activeTxns().map((t) => t.date);
  if (dates.length === 0) return { min_date: null, max_date: null };
  const sorted = [...dates].sort();
  return { min_date: sorted[0] ?? null, max_date: sorted[sorted.length - 1] ?? null };
}

export function monthlySummary(args: Record<string, unknown>): MonthlySummary[] {
  const a = argsOf(args);
  const predicate = txnFilter(
    periodPredicate(optStr(a, "from"), optStr(a, "to")),
    null,
    optNum(a, "year"),
  );
  const byMonth = new Map<string, MonthlySummary>();
  for (const t of activeTxns()) {
    if (!predicate(t)) continue;
    const month = t.date.slice(0, 7);
    const row = byMonth.get(month) ?? { month, income_cents: 0, expense_cents: 0, refund_cents: 0 };
    row.income_cents += incomeNetCents(t);
    row.expense_cents += expenseGrossCents(t);
    row.refund_cents += refundGrossCents(t);
    byMonth.set(month, row);
  }
  return [...byMonth.values()].sort((x, y) => cmpCodepoint(x.month, y.month));
}

export function categoryShares(args: Record<string, unknown>): CategoryShare[] {
  const kind = str(args, "kind");
  const a = argsOf(args);
  const predicate = txnFilter(
    periodPredicate(optStr(a, "from"), optStr(a, "to")),
    optStr(a, "month"),
    optNum(a, "year"),
  );
  const isExpense = kind === "expense";
  const byCategory = new Map<string | null, number>();
  for (const t of activeTxns()) {
    if (!predicate(t)) continue;
    const cents = isExpense ? expenseNetCents(t) : incomeNetCents(t);
    if (cents === 0) continue;
    byCategory.set(t.category_id, (byCategory.get(t.category_id) ?? 0) + cents);
  }
  const categories = db().categories;
  return [...byCategory.entries()]
    .map(([categoryId, amount_cents]) => ({
      category_id: categoryId ?? "",
      category_name: categories.find((c) => c.id === categoryId)?.name ?? "未分类",
      amount_cents,
    }))
    .sort((x, y) => y.amount_cents - x.amount_cents || cmpCodepoint(x.category_id, y.category_id));
}

export function merchantShares(args: Record<string, unknown>): MerchantSharesReport {
  const a = argsOf(args);
  const predicate = txnFilter(
    periodPredicate(optStr(a, "from"), optStr(a, "to")),
    null,
    optNum(a, "year"),
  );
  const byMerchant = new Map<string, { net: number; count: number }>();
  for (const t of activeTxns()) {
    if (t.merchant_id === null || !predicate(t)) continue;
    const cents = expenseNetCents(t);
    if (cents === 0) continue;
    const acc = byMerchant.get(t.merchant_id) ?? { net: 0, count: 0 };
    acc.net += cents;
    acc.count += 1;
    byMerchant.set(t.merchant_id, acc);
  }
  const merchants = db().merchants;
  const rows = [...byMerchant.entries()]
    .map(([merchant_id, { net, count }]) => ({
      merchant_id,
      merchant_name: merchants.find((m) => m.id === merchant_id)?.name ?? "",
      amount_cents: net,
      transaction_count: count,
    }))
    .sort(
      (x, y) =>
        y.amount_cents - x.amount_cents ||
        cmpCodepoint(x.merchant_name, y.merchant_name) ||
        cmpCodepoint(x.merchant_id, y.merchant_id),
    );
  const total_cents = rows.reduce((sum, r) => sum + r.amount_cents, 0);
  const topN = optNum(a, "topN");
  return { rows: topN !== null ? rows.slice(0, Math.max(0, topN)) : rows, total_cents };
}

function parseUtcDayMs(dateStr: string): number {
  const y = Number(dateStr.slice(0, 4));
  const m = Number(dateStr.slice(5, 7));
  const d = Number(dateStr.slice(8, 10));
  return Date.UTC(y, m - 1, d);
}

function isoWeekday(dateMs: number): number {
  const day = new Date(dateMs).getUTCDay();
  return day === 0 ? 7 : day;
}

function inclusiveMonths(from: string, to: string): number {
  const fy = Number(from.slice(0, 4));
  const fm = Number(from.slice(5, 7));
  const ty = Number(to.slice(0, 4));
  const tm = Number(to.slice(5, 7));
  return Math.max(1, (ty - fy) * 12 + (tm - fm) + 1);
}

function allocateByWeight(total: number, weights: number[]): number[] {
  const sum = weights.reduce((acc, w) => acc + w, 0);
  if (sum <= 0 || weights.length === 0) return [];
  const out = weights.map((w) => Math.trunc((total * w) / sum));
  const allocated = out.reduce((acc, v) => acc + v, 0);
  out[0] += total - allocated;
  return out;
}

function resolveAccountAllocations(
  t: Transaction,
  byId: Map<string, Transaction>,
): Array<{ account_id: string; amount_native_cents: number }> {
  if (t.fundings.length > 0) {
    const shares = allocateByWeight(
      t.amount_native_cents,
      t.fundings.map((f) => f.amount_cents),
    );
    return t.fundings.map((f, i) => ({
      account_id: f.account_id,
      amount_native_cents: shares[i] ?? 0,
    }));
  }
  if (t.kind === "refund" && t.account_id === null && t.refund_of_transaction_id !== null) {
    const original = byId.get(t.refund_of_transaction_id);
    if (original && !original.is_deleted && original.fundings.length > 0) {
      const shares = allocateByWeight(
        t.amount_native_cents,
        original.fundings.map((f) => f.amount_cents),
      );
      return original.fundings.map((f, i) => ({
        account_id: f.account_id,
        amount_native_cents: shares[i] ?? 0,
      }));
    }
  }
  if (t.account_id !== null) {
    return [{ account_id: t.account_id, amount_native_cents: t.amount_native_cents }];
  }
  return [];
}

export function spendingRhythm(args: Record<string, unknown>): SpendingRhythmReport {
  const a = argsOf(args);
  const from = str(a, "from");
  const to = str(a, "to");
  const topN = optNum(a, "topN") ?? 10;
  const fromMs = parseUtcDayMs(from);
  const toMs = parseUtcDayMs(to);
  const days_in_period = toMs >= fromMs ? Math.floor((toMs - fromMs) / 86_400_000) + 1 : 1;
  const active_month_count = inclusiveMonths(from, to);

  const weekdayCounts = new Map<number, number>();
  const weekdayAmounts = new Map<number, number>();
  for (let w = 1; w <= 7; w += 1) {
    weekdayCounts.set(w, 0);
    weekdayAmounts.set(w, 0);
  }
  if (toMs >= fromMs) {
    for (let ms = fromMs; ms <= toMs; ms += 86_400_000) {
      const w = isoWeekday(ms);
      weekdayCounts.set(w, (weekdayCounts.get(w) ?? 0) + 1);
    }
  }

  const periodTxns = activeTxns().filter((t) => t.date >= from && t.date <= to);
  const byDay = new Map<string, number>();
  const refundsByExpense = new Map<string, number>();
  let total_net_expense_cents = 0;

  for (const t of periodTxns) {
    const net = expenseNetCents(t);
    if (net !== 0) {
      total_net_expense_cents += net;
      byDay.set(t.date, (byDay.get(t.date) ?? 0) + net);
      const w = isoWeekday(parseUtcDayMs(t.date));
      weekdayAmounts.set(w, (weekdayAmounts.get(w) ?? 0) + net);
    }
    if (t.kind === "refund" && t.refund_of_transaction_id !== null) {
      refundsByExpense.set(
        t.refund_of_transaction_id,
        (refundsByExpense.get(t.refund_of_transaction_id) ?? 0) + t.amount_native_cents,
      );
    }
  }

  let peak_date: string | null = null;
  let peak_amount_cents = 0;
  for (const [date, amount] of [...byDay.entries()].sort((x, y) => cmpCodepoint(x[0], y[0]))) {
    if (amount > peak_amount_cents) {
      peak_amount_cents = amount;
      peak_date = date;
    }
  }

  const categories = db().categories;
  const merchants = db().merchants;
  const topCandidates: TopExpenseRow[] = [];
  for (const t of periodTxns) {
    if (t.kind !== "expense") continue;
    const refund_cents = refundsByExpense.get(t.id) ?? 0;
    const net_amount_cents = t.amount_native_cents - refund_cents;
    if (net_amount_cents <= 0) continue;
    topCandidates.push({
      transaction_id: t.id,
      date: t.date,
      net_amount_cents,
      gross_amount_cents: t.amount_native_cents,
      refund_cents,
      category_id: t.category_id,
      category_name:
        t.category_id !== null
          ? (categories.find((c) => c.id === t.category_id)?.name ?? "未分类")
          : "未分类",
      merchant_id: t.merchant_id,
      merchant_name:
        t.merchant_id !== null
          ? (merchants.find((m) => m.id === t.merchant_id)?.name ?? null)
          : null,
      note: t.note,
    });
  }
  topCandidates.sort(
    (x, y) =>
      y.net_amount_cents - x.net_amount_cents ||
      cmpCodepoint(y.date, x.date) ||
      cmpCodepoint(x.transaction_id, y.transaction_id),
  );

  const weekday_rows: WeekdaySpend[] = [];
  for (let w = 1; w <= 7; w += 1) {
    weekday_rows.push({
      weekday: w,
      amount_cents: weekdayAmounts.get(w) ?? 0,
      day_count: weekdayCounts.get(w) ?? 0,
    });
  }

  return {
    days_in_period,
    active_month_count,
    total_net_expense_cents,
    daily_avg_cents: Math.round(total_net_expense_cents / days_in_period),
    monthly_avg_cents: Math.round(total_net_expense_cents / active_month_count),
    peak_date,
    peak_amount_cents,
    weekday_rows,
    top_expenses: topCandidates.slice(0, Math.max(0, topN)),
  };
}

export function accountFlowSummary(args: Record<string, unknown>): AccountFlowReport {
  const a = argsOf(args);
  const from = str(a, "from");
  const to = str(a, "to");
  const allTxns = db().transactions;
  const byId = new Map<string, Transaction>(allTxns.map((t) => [t.id, t]));
  const accById = new Map(db().accounts.map((acc) => [acc.id, acc]));
  const agg = new Map<string, { income: number; expense: number; count: number }>();

  for (const t of activeTxns()) {
    if (t.date < from || t.date > to) continue;
    if (
      t.kind !== "income" &&
      t.kind !== "dividend" &&
      t.kind !== "expense" &&
      t.kind !== "refund"
    ) {
      continue;
    }
    const allocations = resolveAccountAllocations(t, byId);
    const seen = new Set<string>();
    for (const alloc of allocations) {
      const entry = agg.get(alloc.account_id) ?? { income: 0, expense: 0, count: 0 };
      if (t.kind === "income" || t.kind === "dividend") {
        entry.income += alloc.amount_native_cents;
      } else if (t.kind === "expense") {
        entry.expense += alloc.amount_native_cents;
      } else {
        entry.expense -= alloc.amount_native_cents;
      }
      if (!seen.has(alloc.account_id)) {
        entry.count += 1;
        seen.add(alloc.account_id);
      }
      agg.set(alloc.account_id, entry);
    }
  }

  const rows: AccountFlowRow[] = [...agg.entries()]
    .map(([account_id, v]) => {
      const acc = accById.get(account_id);
      return {
        account_id,
        account_name: acc?.name ?? account_id,
        account_type: acc?.type ?? "other",
        is_archived: acc?.is_archived ?? false,
        income_cents: v.income,
        expense_cents: v.expense,
        transaction_count: v.count,
      };
    })
    .filter((r) => r.income_cents !== 0 || r.expense_cents !== 0 || r.transaction_count > 0)
    .sort(
      (x, y) =>
        y.expense_cents - x.expense_cents ||
        y.income_cents - x.income_cents ||
        cmpCodepoint(x.account_name, y.account_name) ||
        cmpCodepoint(x.account_id, y.account_id),
    );

  return {
    rows,
    total_income_cents: rows.reduce((s, r) => s + r.income_cents, 0),
    total_expense_cents: rows.reduce((s, r) => s + r.expense_cents, 0),
  };
}

const SANKEY_TOP_N = 8;

function resolveRootCategory(
  categoryId: string | null,
  catById: Map<string, Category>,
): Category | null {
  if (categoryId === null) return null;
  let cur = catById.get(categoryId);
  if (!cur) return null;
  const visited = new Set<string>();
  while (cur.parent_id !== null && !visited.has(cur.id)) {
    visited.add(cur.id);
    const parent = catById.get(cur.parent_id);
    if (!parent) break;
    cur = parent;
  }
  return cur;
}

function rollupTopNodes(
  nodes: SankeyNode[],
  side: "inflow" | "outflow",
  topN: number,
): SankeyNode[] {
  const sorted = [...nodes]
    .filter((n) => n.amount_cents > 0)
    .sort((a, b) => b.amount_cents - a.amount_cents || cmpCodepoint(a.id, b.id));
  if (sorted.length <= topN) return sorted;
  const head = sorted.slice(0, topN);
  const tail = sorted.slice(topN);
  head.push({
    id: `${side}-other`,
    side,
    node_type: "other",
    category_id: null,
    label: "其他",
    amount_cents: tail.reduce((s, n) => s + n.amount_cents, 0),
    other_count: tail.length,
  });
  return head;
}

export function cashFlowSankey(args: Record<string, unknown>): CashFlowSankeyReport {
  const a = argsOf(args);
  const from = str(a, "from");
  const to = str(a, "to");
  const catById = new Map(db().categories.map((c) => [c.id, c]));

  const inflowBuckets = new Map<
    string,
    { node_type: SankeyNodeType; category_id: string | null; label: string; amount: number }
  >();
  const outflowBuckets = new Map<
    string,
    { node_type: SankeyNodeType; category_id: string | null; label: string; amount: number }
  >();

  let total_income_cents = 0;
  let total_expense_cents = 0;

  const addBucket = (
    map: Map<
      string,
      { node_type: SankeyNodeType; category_id: string | null; label: string; amount: number }
    >,
    key: string,
    node_type: SankeyNodeType,
    category_id: string | null,
    label: string,
    delta: number,
  ) => {
    const existing = map.get(key) ?? { node_type, category_id, label, amount: 0 };
    existing.amount += delta;
    map.set(key, existing);
  };

  for (const t of activeTxns()) {
    if (t.date < from || t.date > to) continue;
    if (t.kind === "income" || t.kind === "dividend") {
      total_income_cents += t.amount_native_cents;
      if (t.kind === "dividend" && t.category_id === null) {
        addBucket(inflowBuckets, "dividend", "dividend", null, "分红", t.amount_native_cents);
      } else {
        const root = resolveRootCategory(t.category_id, catById);
        if (root) {
          addBucket(
            inflowBuckets,
            `cat:${root.id}`,
            "category",
            root.id,
            root.name,
            t.amount_native_cents,
          );
        } else {
          addBucket(
            inflowBuckets,
            "uncategorized",
            "uncategorized",
            null,
            "未分类",
            t.amount_native_cents,
          );
        }
      }
    } else if (t.kind === "expense" || t.kind === "refund") {
      const delta = t.kind === "expense" ? t.amount_native_cents : -t.amount_native_cents;
      total_expense_cents += delta;
      const root = resolveRootCategory(t.category_id, catById);
      if (root) {
        addBucket(outflowBuckets, `cat:${root.id}`, "category", root.id, root.name, delta);
      } else {
        addBucket(outflowBuckets, "uncategorized", "uncategorized", null, "未分类", delta);
      }
    }
  }

  const rawInflows: SankeyNode[] = [];
  const rawOutflows: SankeyNode[] = [];

  for (const [key, b] of inflowBuckets.entries()) {
    if (b.amount > 0) {
      rawInflows.push({
        id: `in:${key}`,
        side: "inflow",
        node_type: b.node_type,
        category_id: b.category_id,
        label: b.label,
        amount_cents: b.amount,
        other_count: 0,
      });
    } else if (b.amount < 0) {
      rawOutflows.push({
        id: `out:rev:${key}`,
        side: "outflow",
        node_type: b.node_type,
        category_id: b.category_id,
        label: b.label,
        amount_cents: -b.amount,
        other_count: 0,
      });
    }
  }

  for (const [key, b] of outflowBuckets.entries()) {
    if (b.amount > 0) {
      rawOutflows.push({
        id: `out:${key}`,
        side: "outflow",
        node_type: b.node_type,
        category_id: b.category_id,
        label: b.label,
        amount_cents: b.amount,
        other_count: 0,
      });
    } else if (b.amount < 0) {
      rawInflows.push({
        id: `in:refund:${key}`,
        side: "inflow",
        node_type: "net_refund",
        category_id: b.category_id,
        label: b.label,
        amount_cents: -b.amount,
        other_count: 0,
      });
    }
  }

  const inflows = rollupTopNodes(rawInflows, "inflow", SANKEY_TOP_N);
  const outflows = rollupTopNodes(rawOutflows, "outflow", SANKEY_TOP_N);

  const inflowSum = inflows.reduce((s, n) => s + n.amount_cents, 0);
  const outflowSum = outflows.reduce((s, n) => s + n.amount_cents, 0);
  let surplus_cents = 0;
  let deficit_cents = 0;

  if (inflowSum > outflowSum) {
    surplus_cents = inflowSum - outflowSum;
    outflows.push({
      id: "surplus",
      side: "outflow",
      node_type: "surplus",
      category_id: null,
      label: "当期结余",
      amount_cents: surplus_cents,
      other_count: 0,
    });
  } else if (outflowSum > inflowSum) {
    deficit_cents = outflowSum - inflowSum;
    inflows.push({
      id: "deficit",
      side: "inflow",
      node_type: "deficit",
      category_id: null,
      label: "动用结余/赤字",
      amount_cents: deficit_cents,
      other_count: 0,
    });
  }

  return {
    inflows,
    outflows,
    pool_total_cents: Math.max(inflowSum, outflowSum),
    total_income_cents,
    total_expense_cents,
    surplus_cents,
    deficit_cents,
  };
}

interface FixedClassification {
  source_kind: FixedExpenseSourceKind;
  source_id: string;
  source_name: string;
  category_id: string | null;
  merchant_id: string | null;
}

function buildPlanLookup(): Map<
  string,
  { kind: FixedExpenseSourceKind; id: string; name: string; merchant_id: string | null }
> {
  const state = db();
  const planById = new Map(state.scheduledPlans.map((p) => [p.id, p]));
  const subById = new Map(state.subscriptionPlans.map((s) => [s.scheduled_transaction_id, s]));
  const instById = new Map(state.installmentPlans.map((i) => [i.scheduled_transaction_id, i]));
  const merchantById = new Map(state.merchants.map((m) => [m.id, m.name]));
  const byTxnId = new Map<
    string,
    { kind: FixedExpenseSourceKind; id: string; name: string; merchant_id: string | null }
  >();
  for (const occ of state.scheduledOccurrences) {
    if (occ.is_deleted || occ.transaction_id === null) continue;
    const plan = planById.get(occ.scheduled_transaction_id);
    if (!plan) continue;
    if (plan.kind !== "subscription" && plan.kind !== "installment") continue;
    const merchant_id =
      plan.kind === "subscription"
        ? (subById.get(plan.id)?.merchant_id ?? null)
        : (instById.get(plan.id)?.merchant_id ?? null);
    const merchantName = merchant_id !== null ? (merchantById.get(merchant_id) ?? null) : null;
    byTxnId.set(occ.transaction_id, {
      kind: plan.kind,
      id: plan.id,
      name: plan.note && plan.note.length > 0 ? plan.note : (merchantName ?? plan.id),
      merchant_id,
    });
  }
  return byTxnId;
}

function classifyFixedExpense(
  t: Transaction,
  policyNameById: Map<string, string>,
  planByTxnId: Map<
    string,
    { kind: FixedExpenseSourceKind; id: string; name: string; merchant_id: string | null }
  >,
): FixedClassification | null {
  if (t.policy_id !== null && t.policy_id.length > 0) {
    return {
      source_kind: "policy",
      source_id: t.policy_id,
      source_name: policyNameById.get(t.policy_id) ?? t.policy_id,
      category_id: t.category_id,
      merchant_id: t.merchant_id,
    };
  }
  const plan = planByTxnId.get(t.id);
  if (plan) {
    return {
      source_kind: plan.kind,
      source_id: plan.id,
      source_name: plan.name,
      category_id: t.category_id,
      merchant_id: t.merchant_id ?? plan.merchant_id,
    };
  }
  return null;
}

export function fixedVsVariable(args: Record<string, unknown>): FixedVsVariableReport {
  const a = argsOf(args);
  const from = str(a, "from");
  const to = str(a, "to");
  const state = db();
  const txById = new Map(state.transactions.map((t) => [t.id, t]));
  const policyNameById = new Map(state.policies.map((p) => [p.id, p.product_name]));
  const catNameById = new Map(state.categories.map((c) => [c.id, c.name]));
  const merchantNameById = new Map(state.merchants.map((m) => [m.id, m.name]));
  const planByTxnId = buildPlanLookup();

  const monthMap = new Map<string, FixedVsVariableMonth>();
  const sourceMap = new Map<string, FixedExpenseSourceRow>();
  let fixed_total_cents = 0;
  let variable_total_cents = 0;

  const ensureMonth = (month: string): FixedVsVariableMonth => {
    const existing = monthMap.get(month) ?? {
      month,
      fixed_cents: 0,
      variable_cents: 0,
      total_cents: 0,
    };
    monthMap.set(month, existing);
    return existing;
  };

  const applySource = (cls: FixedClassification, isRefund: boolean, amountCents: number) => {
    const key = `${cls.source_kind}:${cls.source_id}`;
    const existing = sourceMap.get(key) ?? {
      source_kind: cls.source_kind,
      source_id: cls.source_id,
      source_name: cls.source_name,
      category_id: cls.category_id,
      category_name:
        cls.category_id !== null ? (catNameById.get(cls.category_id) ?? "未分类") : "未分类",
      merchant_id: cls.merchant_id,
      merchant_name:
        cls.merchant_id !== null ? (merchantNameById.get(cls.merchant_id) ?? null) : null,
      gross_expense_cents: 0,
      refund_cents: 0,
      net_expense_cents: 0,
      transaction_count: 0,
    };
    if (isRefund) {
      existing.refund_cents += amountCents;
      existing.net_expense_cents -= amountCents;
    } else {
      existing.gross_expense_cents += amountCents;
      existing.net_expense_cents += amountCents;
    }
    existing.transaction_count += 1;
    sourceMap.set(key, existing);
  };

  for (const t of activeTxns()) {
    if (t.date < from || t.date > to) continue;
    if (t.kind !== "expense" && t.kind !== "refund") continue;
    const month = ensureMonth(t.date.slice(0, 7));
    if (t.kind === "expense") {
      const cls = classifyFixedExpense(t, policyNameById, planByTxnId);
      if (cls) {
        month.fixed_cents += t.amount_native_cents;
        fixed_total_cents += t.amount_native_cents;
        applySource(cls, false, t.amount_native_cents);
      } else {
        month.variable_cents += t.amount_native_cents;
        variable_total_cents += t.amount_native_cents;
      }
      month.total_cents += t.amount_native_cents;
    } else {
      const orig =
        t.refund_of_transaction_id !== null ? txById.get(t.refund_of_transaction_id) : undefined;
      const cls =
        orig && !orig.is_deleted ? classifyFixedExpense(orig, policyNameById, planByTxnId) : null;
      if (cls) {
        month.fixed_cents -= t.amount_native_cents;
        fixed_total_cents -= t.amount_native_cents;
        applySource(cls, true, t.amount_native_cents);
      } else {
        month.variable_cents -= t.amount_native_cents;
        variable_total_cents -= t.amount_native_cents;
      }
      month.total_cents -= t.amount_native_cents;
    }
  }

  const months = [...monthMap.values()].sort((x, y) => cmpCodepoint(x.month, y.month));
  const sources = [...sourceMap.values()].sort(
    (x, y) =>
      y.net_expense_cents - x.net_expense_cents ||
      cmpCodepoint(x.source_kind, y.source_kind) ||
      cmpCodepoint(x.source_name, y.source_name) ||
      cmpCodepoint(x.source_id, y.source_id),
  );

  return {
    months,
    fixed_total_cents,
    variable_total_cents,
    total_net_expense_cents: fixed_total_cents + variable_total_cents,
    sources,
  };
}

export function registerReportsHandlers(): void {
  registerMockCommand("report_date_range", () => reportDateRange());
  registerMockCommand("monthly_summary", (args) => monthlySummary(args));
  registerMockCommand("category_shares", (args) => categoryShares(args));
  registerMockCommand("merchant_shares", (args) => merchantShares(args));
  registerMockCommand("spending_rhythm", (args) => spendingRhythm(args));
  registerMockCommand("account_flow_summary", (args) => accountFlowSummary(args));
  registerMockCommand("cash_flow_sankey", (args) => cashFlowSankey(args));
  registerMockCommand("fixed_vs_variable", (args) => fixedVsVariable(args));
}
