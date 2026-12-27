import { signal } from "nsh";
import { pad2, type PeriodMode } from "../../dateUtils";
import { t } from "../../i18n";
import { formatAmount } from "../../money";
import {
  transactionKindActivation,
  type Account,
  type AccountBalance,
  type AccountType,
  type Category,
  type CategoryKind,
  type Currency,
  type Transaction,
  type TransactionKind,
} from "../../types";
import { loadLocal, saveLocal } from "./storage";

export const DEFAULT_TX_PAGE_SIZE = 100;
export const TX_PAGE_SIZE_OPTIONS = [20, 50, 100] as const;
export const UNCATEGORIZED_ONLY = "none";
export const MAIN_LIST_KINDS: readonly TransactionKind[] = [
  "income",
  "expense",
  "transfer",
  "refund",
];

export type PeriodUnit = Exclude<PeriodMode, "date">;

export interface KindMeta {
  labelKey: string;
  textClass: string;
  badgeClass: string;
  sign: "+" | "-" | "";
}

export const KIND_META: Record<TransactionKind, KindMeta> = {
  expense: {
    labelKey: "transactions.kind.expense",
    textClass: "text-destructive",
    badgeClass: "bg-destructive/12 border-destructive/30",
    sign: "-",
  },
  income: {
    labelKey: "transactions.kind.income",
    textClass: "text-success",
    badgeClass: "bg-success/12 border-success/30",
    sign: "+",
  },
  transfer: {
    labelKey: "transactions.kind.transfer",
    textClass: "text-info",
    badgeClass: "bg-info/12 border-info/30",
    sign: "",
  },
  refund: {
    labelKey: "transactions.kind.refund",
    textClass: "text-success",
    badgeClass: "bg-success/12 border-success/30",
    sign: "+",
  },
  buy: {
    labelKey: "transactions.kind.buy",
    textClass: "text-warning",
    badgeClass: "bg-warning/12 border-warning/30",
    sign: "-",
  },
  sell: {
    labelKey: "transactions.kind.sell",
    textClass: "text-info",
    badgeClass: "bg-info/12 border-info/30",
    sign: "+",
  },
  convert: {
    labelKey: "transactions.kind.convert",
    textClass: "text-muted-foreground",
    badgeClass: "bg-muted border-border",
    sign: "",
  },
  split: {
    labelKey: "transactions.kind.split",
    textClass: "text-muted-foreground",
    badgeClass: "bg-muted border-border",
    sign: "",
  },
  dividend: {
    labelKey: "transactions.kind.dividend",
    textClass: "text-success",
    badgeClass: "bg-success/12 border-success/30",
    sign: "+",
  },
};

export function todayIsoDate(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function currentPeriodValue(unit: PeriodUnit, refDate = todayIsoDate()): string {
  const year = refDate.slice(0, 4);
  if (unit === "year") return year;
  const month = Number(refDate.slice(5, 7));
  if (unit === "quarter") {
    const q = Math.floor((Math.max(1, month) - 1) / 3) + 1;
    return `${year}-Q${q}`;
  }
  return `${year}-${pad2(Math.max(1, month))}`;
}

export function periodToDateRange(
  unit: PeriodUnit,
  value: string | null,
): { from: string | null; to: string | null } {
  if (!value) return { from: null, to: null };
  if (unit === "month") {
    const m = /^(\d{4})-(\d{2})$/.exec(value);
    if (!m) return { from: null, to: null };
    const year = Number(m[1]);
    const month = Number(m[2]);
    const lastDay = new Date(year, month, 0).getDate();
    return {
      from: `${year}-${pad2(month)}-01`,
      to: `${year}-${pad2(month)}-${pad2(lastDay)}`,
    };
  }
  if (unit === "quarter") {
    const m = /^(\d{4})-Q([1-4])$/.exec(value);
    if (!m) return { from: null, to: null };
    const year = Number(m[1]);
    const q = Number(m[2]);
    const startMonth = (q - 1) * 3 + 1;
    const endMonth = startMonth + 2;
    const lastDay = new Date(year, endMonth, 0).getDate();
    return {
      from: `${year}-${pad2(startMonth)}-01`,
      to: `${year}-${pad2(endMonth)}-${pad2(lastDay)}`,
    };
  }
  const m = /^(\d{4})$/.exec(value);
  if (!m) return { from: null, to: null };
  return {
    from: `${m[1]}-01-01`,
    to: `${m[1]}-12-31`,
  };
}

export function resolveRequestKinds(
  kinds: readonly TransactionKind[] | null | undefined,
): TransactionKind[] {
  return kinds && kinds.length > 0 ? [...kinds] : [...MAIN_LIST_KINDS];
}

export function toggleKindInSelection(
  current: readonly TransactionKind[] | null,
  kind: TransactionKind,
): TransactionKind[] | null {
  const next = new Set<TransactionKind>(current ?? []);
  if (next.has(kind)) next.delete(kind);
  else next.add(kind);
  if (next.size === 0) return null;
  if (MAIN_LIST_KINDS.every((k) => next.has(k))) return null;
  return MAIN_LIST_KINDS.filter((k) => next.has(k));
}

export type TransactionMenuRow = Pick<
  Transaction,
  "kind" | "fundings" | "purchases" | "source_order_no"
>;

export function supportsRowEdit(row: TransactionMenuRow): boolean {
  return (
    row.purchases.length === 0 &&
    transactionKindActivation(row.kind) === "edit" &&
    (row.kind === "expense" || row.fundings.length === 0)
  );
}

export function supportsRowDuplicate(row: TransactionMenuRow): boolean {
  return (
    row.fundings.length === 0 &&
    row.purchases.length === 0 &&
    (row.kind === "expense" || row.kind === "income" || row.kind === "transfer")
  );
}

export function supportsRowDetail(row: TransactionMenuRow): boolean {
  return (
    row.fundings.length > 0 ||
    row.purchases.length > 0 ||
    row.source_order_no != null ||
    transactionKindActivation(row.kind) === "detail"
  );
}

export interface TransactionViewPreferences {
  hideInvestmentRelated: boolean;
  hiddenColumns: string[];
  pageSize: number;
}

const TX_PREFS_KEY = "tx_view_prefs";

const DEFAULT_TX_PREFS: TransactionViewPreferences = {
  hideInvestmentRelated: false,
  hiddenColumns: [],
  pageSize: DEFAULT_TX_PAGE_SIZE,
};

export const txHideInvestmentRelated = signal(false);
export const txHiddenColumns = signal<string[]>([]);
export const txPageSize = signal(DEFAULT_TX_PAGE_SIZE);

export function hydrateTransactionPrefs(): void {
  const saved = loadLocal<Partial<TransactionViewPreferences> | null>(TX_PREFS_KEY, null);
  if (!saved || typeof saved !== "object") return;
  txHideInvestmentRelated.set(Boolean(saved.hideInvestmentRelated));
  txHiddenColumns.set(
    Array.isArray(saved.hiddenColumns)
      ? saved.hiddenColumns.filter((k): k is string => typeof k === "string")
      : [],
  );
  if (typeof saved.pageSize === "number" && saved.pageSize > 0 && saved.pageSize <= 100) {
    txPageSize.set(saved.pageSize);
  }
}

function persistTxPrefs(): void {
  saveLocal<TransactionViewPreferences>(TX_PREFS_KEY, {
    hideInvestmentRelated: txHideInvestmentRelated(),
    hiddenColumns: txHiddenColumns(),
    pageSize: txPageSize(),
  });
}

export function setTxHideInvestmentRelated(value: boolean): void {
  txHideInvestmentRelated.set(value);
  persistTxPrefs();
}

export function setTxColumnVisible(key: string, visible: boolean): void {
  const cur = new Set(txHiddenColumns());
  if (visible) cur.delete(key);
  else cur.add(key);
  txHiddenColumns.set([...cur]);
  persistTxPrefs();
}

export function setTxPageSize(size: number): void {
  const clamped = Math.max(10, Math.min(100, Math.trunc(size)));
  txPageSize.set(clamped);
  persistTxPrefs();
}

export const txFilterUnit = signal<PeriodUnit>("month");
export const txFilterPeriod = signal<string | null>(currentPeriodValue("month"));
export const txFilterAccountId = signal<string | null>(null);
export const txFilterMerchantId = signal<string | null>(null);
export const txFilterCategoryId = signal<string | null>(null);
export const txFilterKinds = signal<TransactionKind[] | null>(null);
export const txPage = signal(1);
export const txRefreshTick = signal(0);

export function bumpTxRefresh(): void {
  txRefreshTick.set(txRefreshTick() + 1);
}

export function resetTxFilters(): void {
  txFilterUnit.set("month");
  txFilterPeriod.set(null);
  txFilterAccountId.set(null);
  txFilterMerchantId.set(null);
  txFilterCategoryId.set(null);
  txFilterKinds.set(null);
  txPage.set(1);
}

export const searchKeyword = signal("");
export const searchAmountMinYuan = signal("");
export const searchAmountMaxYuan = signal("");
export const searchDateFrom = signal<string | null>(null);
export const searchDateTo = signal<string | null>(null);
export const searchPage = signal(1);
export const searchPageSize = signal(DEFAULT_TX_PAGE_SIZE);

export function resetSearchSession(): void {
  searchKeyword.set("");
  searchAmountMinYuan.set("");
  searchAmountMaxYuan.set("");
  searchDateFrom.set(null);
  searchDateTo.set(null);
  searchPage.set(1);
  searchPageSize.set(DEFAULT_TX_PAGE_SIZE);
}

export const categoryManagerOpen = signal(false);

export function resetCoreDomainState(): void {
  txHideInvestmentRelated.set(DEFAULT_TX_PREFS.hideInvestmentRelated);
  txHiddenColumns.set([]);
  txPageSize.set(DEFAULT_TX_PAGE_SIZE);
  txFilterUnit.set("month");
  txFilterPeriod.set(currentPeriodValue("month"));
  txFilterAccountId.set(null);
  txFilterMerchantId.set(null);
  txFilterCategoryId.set(null);
  txFilterKinds.set(null);
  txPage.set(1);
  txRefreshTick.set(0);
  resetSearchSession();
  categoryManagerOpen.set(false);
}

export const CREDIT_UTILIZATION_WARNING_PERCENT = 90;

export interface CreditProfile {
  limitCents: number | null;
  usedCents: number;
  availableCents: number | null;
  utilizationPercent: number | null;
  nextStatementDate: string | null;
  nextDueDate: string | null;
}

function isValidDay(day: number | null | undefined): day is number {
  return day != null && Number.isInteger(day) && day >= 1 && day <= 31;
}

function daysInMonth(year: number, month0: number): number {
  return new Date(year, month0 + 1, 0).getDate();
}

export function nextOccurrenceOfDay(
  day: number | null | undefined,
  today = new Date(),
): string | null {
  if (!isValidDay(day)) return null;
  const year = today.getFullYear();
  const month0 = today.getMonth();
  const clamped = Math.min(day, daysInMonth(year, month0));
  if (today.getDate() <= clamped) {
    return `${year}-${pad2(month0 + 1)}-${pad2(clamped)}`;
  }
  const nextYear = month0 === 11 ? year + 1 : year;
  const nextMonth0 = (month0 + 1) % 12;
  const nextDay = Math.min(day, daysInMonth(nextYear, nextMonth0));
  return `${nextYear}-${pad2(nextMonth0 + 1)}-${pad2(nextDay)}`;
}

export function creditProfile(
  account: Pick<Account, "type" | "credit_limit_cents" | "statement_day" | "due_day">,
  balanceCents: number,
  today = new Date(),
): CreditProfile | null {
  if (account.type !== "credit") return null;
  const limitCents = account.credit_limit_cents ?? null;
  const usedCents = Math.max(0, -balanceCents);
  const availableCents = limitCents != null && limitCents > 0 ? limitCents + balanceCents : null;
  const utilizationPercent =
    limitCents != null && limitCents > 0 ? Math.round((usedCents / limitCents) * 100) : null;
  return {
    limitCents,
    usedCents,
    availableCents,
    utilizationPercent,
    nextStatementDate: nextOccurrenceOfDay(account.statement_day ?? null, today),
    nextDueDate: nextOccurrenceOfDay(account.due_day ?? null, today),
  };
}

export interface AccountListFilter {
  search: string;
  type: AccountType | null;
  currencyCode: string | null;
}

export function filterAccountBalances(
  rows: readonly AccountBalance[],
  filter: AccountListFilter,
): AccountBalance[] {
  const keyword = filter.search.trim().toLowerCase();
  return rows.filter((row) => {
    if (keyword && !row.account.name.toLowerCase().includes(keyword)) return false;
    if (filter.type !== null && row.account.type !== filter.type) return false;
    if (filter.currencyCode !== null && row.account.currency_code !== filter.currencyCode) {
      return false;
    }
    return true;
  });
}

export interface CurrencySummary {
  code: string;
  count: number;
  totalCents: number;
}

export function summarizeByCurrency(rows: readonly AccountBalance[]): CurrencySummary[] {
  const groups = new Map<string, CurrencySummary>();
  for (const row of rows) {
    const group = groups.get(row.account.currency_code) ?? {
      code: row.account.currency_code,
      count: 0,
      totalCents: 0,
    };
    group.count += 1;
    group.totalCents += row.balance_cents;
    groups.set(row.account.currency_code, group);
  }
  return [...groups.values()];
}

export function formatPerCurrencySummary(
  rows: readonly AccountBalance[],
  getCurrency: (code: string) => Currency | undefined,
): string {
  return summarizeByCurrency(rows)
    .map(({ code, count, totalCents }) =>
      t("accounts.archived.summary", {
        count,
        total: formatAmount(totalCents, getCurrency(code)),
      }),
    )
    .join(t("accounts.archived.summarySeparator"));
}

export interface CategoryTreeNode {
  category: Category;
  children: Category[];
}

export function buildCategoryTreeNodes(
  all: readonly Category[],
  kind: CategoryKind,
): CategoryTreeNode[] {
  const active = all.filter((c) => !c.is_deleted && c.kind === kind);
  const roots = active
    .filter((c) => c.parent_id === null)
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "zh"));
  const childrenByParent = new Map<string, Category[]>();
  for (const cat of active) {
    if (cat.parent_id === null) continue;
    const list = childrenByParent.get(cat.parent_id) ?? [];
    list.push(cat);
    childrenByParent.set(cat.parent_id, list);
  }
  return roots.map((root) => ({
    category: root,
    children: (childrenByParent.get(root.id) ?? []).sort(
      (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "zh"),
    ),
  }));
}

export function findDuplicateSiblingCategory(
  all: readonly Category[],
  kind: CategoryKind,
  parentId: string | null,
  name: string,
  excludeId?: string,
): Category | undefined {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return undefined;
  return all.find(
    (c) =>
      !c.is_deleted &&
      c.kind === kind &&
      c.parent_id === parentId &&
      c.id !== excludeId &&
      c.name.trim().toLowerCase() === normalized,
  );
}
