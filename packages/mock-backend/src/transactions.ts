import type {
  CreateTransactionResult,
  OrderAccountContribution,
  Transaction,
  TransactionInput,
  TransactionOrderSummary,
  TransactionSearchResult,
  TransactionSearchSummary,
} from "@ledger/types";
import { insertTransaction } from "./ledger";
import { argsOf, cmpCodepoint, db, emitLedgerChanged, obj, str } from "./state";

const MAX_PAGE_SIZE = 200;

function emptySearchSummary(): TransactionSearchSummary {
  return {
    income_net_cents: 0,
    expense_net_cents: 0,
    transfer_cents: 0,
    buy_cents: 0,
    sell_cents: 0,
  };
}

function accumulateSearchSummary(summary: TransactionSearchSummary, t: Transaction): void {
  const amt = t.amount_native_cents;
  if (t.kind === "income" || t.kind === "dividend") summary.income_net_cents += amt;
  else if (t.kind === "expense") summary.expense_net_cents += amt;
  else if (t.kind === "refund") summary.expense_net_cents -= amt;
  else if (t.kind === "transfer") summary.transfer_cents += amt;
  else if (t.kind === "buy") summary.buy_cents += amt;
  else if (t.kind === "sell") summary.sell_cents += amt;
}

function optStr(args: Record<string, unknown>, key: string): string | null {
  const v = args[key];
  return typeof v === "string" ? v : null;
}

function optNum(args: Record<string, unknown>, key: string): number | null {
  const v = args[key];
  return typeof v === "number" ? v : null;
}

export function searchTransactions(args: Record<string, unknown>): TransactionSearchResult {
  const a = argsOf(args);
  const terms = (typeof a.query === "string" ? a.query : "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((term) => term.toLowerCase());
  const min = optNum(a, "amountMinCents");
  const max = optNum(a, "amountMaxCents");
  const from = optStr(a, "dateFrom");
  const to = optStr(a, "dateTo");
  if (terms.length === 0 && min === null && max === null && from === null && to === null) {
    return { items: [], total: 0, summary: emptySearchSummary() };
  }

  const state = db();
  const accountsById = new Map(state.accounts.map((acc) => [acc.id, acc]));
  const categoriesById = new Map(state.categories.map((cat) => [cat.id, cat]));
  const merchantNames = new Map(state.merchants.map((m) => [m.id, m.name.toLowerCase()]));
  const instrumentsById = new Map(
    state.instruments.map((inst) => [
      inst.id,
      { symbol: inst.symbol.toLowerCase(), name: (inst.name ?? "").toLowerCase() },
    ]),
  );
  const securityByTxnId = new Map(
    state.securityTransactions.map((sec) => [sec.transaction_id, sec]),
  );

  function categoryLabels(id: string | null): string[] {
    if (id === null) return [];
    const cat = categoriesById.get(id);
    if (!cat || cat.is_deleted) return [];
    const labels = [cat.name.toLowerCase()];
    if (cat.parent_id) {
      const parent = categoriesById.get(cat.parent_id);
      if (parent && !parent.is_deleted) labels.push(`${parent.name}/${cat.name}`.toLowerCase());
    }
    return labels;
  }

  function accountMatches(id: string | null, term: string): boolean {
    if (id === null) return false;
    const acc = accountsById.get(id);
    return !!acc && !acc.is_deleted && acc.name.toLowerCase().includes(term);
  }

  const rows = state.transactions
    .filter((t) => {
      if (t.is_deleted) return false;
      if (t.account_id !== null) {
        const acc = accountsById.get(t.account_id);
        if (!acc || acc.is_deleted) return false;
      }
      if (t.category_id !== null && categoriesById.get(t.category_id)?.is_deleted) return false;
      if (min !== null && t.amount_native_cents < min) return false;
      if (max !== null && t.amount_native_cents > max) return false;
      if (from !== null && t.date < from) return false;
      if (to !== null && t.date > to) return false;
      for (const term of terms) {
        const inNote = t.note !== null && t.note.toLowerCase().includes(term);
        const inOrder =
          t.source_order_no !== null && t.source_order_no.toLowerCase().includes(term);
        const inAccount = accountMatches(t.account_id, term);
        const inToAccount = accountMatches(t.to_account_id, term);
        const inMerchant =
          t.merchant_id !== null && (merchantNames.get(t.merchant_id) ?? "").includes(term);
        const inCategory = categoryLabels(t.category_id).some((l) => l.includes(term));
        const inPurchases = t.purchases.some(
          (p) =>
            p.name.toLowerCase().includes(term) ||
            categoryLabels(p.category_id).some((l) => l.includes(term)),
        );
        const sec = securityByTxnId.get(t.id);
        const inInstrument =
          sec !== undefined &&
          [sec.instrument_id, sec.to_instrument_id].some((instId) => {
            if (!instId) return false;
            const inst = instrumentsById.get(instId);
            return (
              !!inst && (inst.symbol.includes(term) || (!!inst.name && inst.name.includes(term)))
            );
          });
        if (
          !inNote &&
          !inOrder &&
          !inAccount &&
          !inToAccount &&
          !inMerchant &&
          !inCategory &&
          !inPurchases &&
          !inInstrument
        ) {
          return false;
        }
      }
      return true;
    })
    .sort(
      (x, y) =>
        cmpCodepoint(y.date, x.date) ||
        cmpCodepoint(y.created_at, x.created_at) ||
        cmpCodepoint(y.id, x.id),
    );

  const summary = emptySearchSummary();
  for (const row of rows) accumulateSearchSummary(summary, row);

  const page = Math.max(1, optNum(a, "page") ?? 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, optNum(a, "pageSize") ?? 20));
  const start = (page - 1) * pageSize;
  return { items: rows.slice(start, start + pageSize), total: rows.length, summary };
}

export function createTransactions(args: Record<string, unknown>): CreateTransactionResult[] {
  const inputs = obj<TransactionInput[]>(args, "inputs");
  if (!Array.isArray(inputs)) throw new Error("替身后端：命令参数 inputs 缺失");
  const results = inputs.map((input) => {
    const id = insertTransaction(input);
    return { success: true, duplicate: false, id, error: null };
  });
  emitLedgerChanged();
  return results;
}

export function getTransactionOrderSummary(args: Record<string, unknown>): TransactionOrderSummary {
  const sourceOrderNo = str(args, "sourceOrderNo");
  const items: Transaction[] = db()
    .transactions.filter((t) => !t.is_deleted && t.source_order_no === sourceOrderNo)
    .sort(
      (x, y) =>
        cmpCodepoint(x.date, y.date) ||
        cmpCodepoint(x.created_at, y.created_at) ||
        cmpCodepoint(x.id, y.id),
    );

  const row_count = items.length;
  const total_amount_cents = items.reduce((sum, t) => sum + t.amount_cents, 0);
  const currency_code =
    row_count === 0 || items.some((t) => t.currency_code !== items[0]?.currency_code)
      ? null
      : (items[0]?.currency_code ?? null);

  const accounts: OrderAccountContribution[] = [];
  for (const t of items) {
    const contributions =
      t.fundings.length > 0
        ? t.fundings.map((f) => ({ account_id: f.account_id, amount_cents: f.amount_cents }))
        : t.account_id !== null
          ? [{ account_id: t.account_id, amount_cents: t.amount_cents }]
          : [];
    for (const c of contributions) {
      const hit = accounts.find((x) => x.account_id === c.account_id);
      if (hit) hit.amount_cents += c.amount_cents;
      else accounts.push({ ...c });
    }
  }

  return {
    source_order_no: sourceOrderNo,
    row_count,
    total_amount_cents,
    currency_code,
    accounts,
    items,
  };
}
