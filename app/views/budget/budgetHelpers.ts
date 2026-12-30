import { pad2 } from "../../dateUtils";
import type { BudgetPeriod, BudgetProgress, Category } from "../../types";

export interface BudgetPeriodRange {
  from: string;
  to: string;
}

export interface BudgetPeriodProgress {
  range: BudgetPeriodRange;
  elapsedDays: number;
  totalDays: number;
}

function parseIsoDayMs(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return Date.UTC(y, mo - 1, d);
}

export function budgetPeriodRange(period: BudgetPeriod, dateStr: string): BudgetPeriodRange | null {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(dateStr);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (period === "yearly") {
    return { from: `${year}-01-01`, to: `${year}-12-31` };
  }
  const lastDay = new Date(year, month, 0).getDate();
  return {
    from: `${year}-${pad2(month)}-01`,
    to: `${year}-${pad2(month)}-${pad2(lastDay)}`,
  };
}

export function budgetPeriodProgress(
  period: BudgetPeriod,
  todayIso: string,
): BudgetPeriodProgress | null {
  const range = budgetPeriodRange(period, todayIso);
  if (!range) return null;
  const fromMs = parseIsoDayMs(range.from);
  const toMs = parseIsoDayMs(range.to);
  const todayMs = parseIsoDayMs(todayIso);
  if (fromMs === null || toMs === null || todayMs === null) return null;
  const dayMs = 86_400_000;
  const totalDays = Math.round((toMs - fromMs) / dayMs) + 1;
  const elapsedDays =
    todayMs < fromMs ? 0 : todayMs > toMs ? totalDays : Math.round((todayMs - fromMs) / dayMs) + 1;
  return { range, elapsedDays, totalDays };
}

export function resolveEarliestBudgetYear(
  minDate: string | null | undefined,
  currentYear: number,
): number {
  if (!minDate || !/^\d{4}/.test(minDate)) return currentYear;
  const parsed = Number(minDate.slice(0, 4));
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= currentYear ? parsed : currentYear;
}

export function budgetProgressPercent(
  row: Pick<BudgetProgress, "spent_cents" | "target_cents">,
): number {
  if (row.target_cents <= 0) return 0;
  return Math.min(100, Math.round((row.spent_cents / row.target_cents) * 100));
}

export function budgetActualPercent(
  row: Pick<BudgetProgress, "spent_cents" | "target_cents">,
): number {
  if (row.target_cents <= 0) return 0;
  return Math.round((row.spent_cents / row.target_cents) * 100);
}

export function buildExpenseCategoryOptions(
  all: readonly Category[],
): { value: string; label: string }[] {
  const active = all.filter((c) => !c.is_deleted && c.kind === "expense");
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
  const out: { value: string; label: string }[] = [];
  for (const root of roots) {
    out.push({ value: root.id, label: root.name });
    const children = (childrenByParent.get(root.id) ?? []).sort(
      (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "zh"),
    );
    for (const child of children) {
      out.push({ value: child.id, label: `${root.name} > ${child.name}` });
    }
  }
  return out;
}
