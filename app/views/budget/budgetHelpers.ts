import { pad2 } from "../../dateUtils";
import type { PinyinOption } from "../../components/pinyinFilter";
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

export type BudgetDisplayRow =
  | {
      kind: "budget";
      id: string;
      row: BudgetProgress;
      parentId: string | null;
      isChild: boolean;
      hasChildren: boolean;
      isTreeParent: boolean;
      displayName: string;
      period: BudgetPeriod;
      targetCents: number;
      spentCents: number;
      overBudget: boolean;
      overAllocatedCents: number;
    }
  | {
      kind: "parent_summary";
      id: string;
      parentId: string;
      displayName: string;
      period: BudgetPeriod;
      targetCents: number;
      spentCents: number;
      overBudget: boolean;
      childCount: number;
    }
  | {
      kind: "unallocated_pool";
      id: string;
      parentId: string;
      parentBudgetId: string;
      period: BudgetPeriod;
      targetCents: number;
      spentCents: number;
      overBudget: boolean;
    };

export interface BranchPeriodConstraint {
  period: BudgetPeriod;
  reason: "parent" | "child" | "sibling";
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

export function resolveBudgetDisplayName(
  row: BudgetProgress,
  resolveCategoryName?: (categoryId: string) => string | undefined,
): string {
  return resolveCategoryName?.(row.budget.category_id) ?? row.category_name;
}

export function resolveBudgetPathName(
  row: BudgetProgress,
  resolveCategoryName?: (categoryId: string) => string | undefined,
): string {
  const selfName = resolveBudgetDisplayName(row, resolveCategoryName);
  if (!row.parent_id) return selfName;
  const parentName = resolveCategoryName?.(row.parent_id) ?? row.parent_name;
  return parentName ? `${parentName} > ${selfName}` : selfName;
}

export function buildBudgetTreeRows(
  rows: readonly BudgetProgress[],
  options: {
    collapsedIds?: ReadonlySet<string>;
    sortDir?: 1 | -1;
    resolveCategoryName?: (categoryId: string) => string | undefined;
  } = {},
): BudgetDisplayRow[] {
  const collapsedIds = options.collapsedIds ?? new Set<string>();
  const sortDir = options.sortDir ?? 1;
  const resolveName = (categoryId: string) => options.resolveCategoryName?.(categoryId);
  const childrenByParent = new Map<string, BudgetProgress[]>();
  const topRows: BudgetProgress[] = [];

  for (const row of rows) {
    if (row.parent_id !== null) {
      const group = childrenByParent.get(row.parent_id) ?? [];
      group.push(row);
      childrenByParent.set(row.parent_id, group);
    } else {
      topRows.push(row);
    }
  }

  const budgetedTopIds = new Set(topRows.map((r) => r.budget.category_id));
  interface Branch {
    sortKey: string;
    emit: () => BudgetDisplayRow[];
  }
  const branches: Branch[] = [];

  for (const parent of topRows) {
    const parentId = parent.budget.category_id;
    const parentName = resolveBudgetDisplayName(parent, resolveName);
    const children = (childrenByParent.get(parentId) ?? []).slice().sort((a, b) => {
      const cmp = resolveBudgetDisplayName(a, resolveName).localeCompare(
        resolveBudgetDisplayName(b, resolveName),
        "zh",
      );
      return cmp * sortDir;
    });
    const hasChildren = children.length > 0;
    branches.push({
      sortKey: parentName,
      emit: () => {
        const out: BudgetDisplayRow[] = [
          {
            kind: "budget",
            id: parent.budget.id,
            row: parent,
            parentId: hasChildren ? parentId : null,
            isChild: false,
            hasChildren,
            isTreeParent: hasChildren,
            displayName: parentName,
            period: parent.budget.period,
            targetCents: parent.target_cents,
            spentCents: parent.spent_cents,
            overBudget: parent.over_budget,
            overAllocatedCents: parent.over_allocated_cents,
          },
        ];
        if (hasChildren && !collapsedIds.has(parentId)) {
          for (const child of children) {
            out.push({
              kind: "budget",
              id: child.budget.id,
              row: child,
              parentId,
              isChild: true,
              hasChildren: false,
              isTreeParent: false,
              displayName: resolveBudgetDisplayName(child, resolveName),
              period: child.budget.period,
              targetCents: child.target_cents,
              spentCents: child.spent_cents,
              overBudget: child.over_budget,
              overAllocatedCents: child.over_allocated_cents,
            });
          }
          if (parent.unallocated_pool !== null) {
            out.push({
              kind: "unallocated_pool",
              id: `pool:${parentId}`,
              parentId,
              parentBudgetId: parent.budget.id,
              period: parent.budget.period,
              targetCents: parent.unallocated_pool.target_cents,
              spentCents: parent.unallocated_pool.spent_cents,
              overBudget: parent.unallocated_pool.over_budget,
            });
          }
        }
        return out;
      },
    });
  }

  for (const [parentId, children] of childrenByParent) {
    if (budgetedTopIds.has(parentId)) continue;
    const sortedChildren = children.slice().sort((a, b) => {
      const cmp = resolveBudgetDisplayName(a, resolveName).localeCompare(
        resolveBudgetDisplayName(b, resolveName),
        "zh",
      );
      return cmp * sortDir;
    });
    const parentName = resolveName(parentId) ?? sortedChildren[0]?.parent_name ?? "";
    const targetCents = sortedChildren.reduce((sum, c) => sum + c.target_cents, 0);
    const spentCents = sortedChildren.reduce((sum, c) => sum + c.spent_cents, 0);
    const period = sortedChildren[0]!.budget.period;
    branches.push({
      sortKey: parentName,
      emit: () => {
        const out: BudgetDisplayRow[] = [
          {
            kind: "parent_summary",
            id: `summary:${parentId}`,
            parentId,
            displayName: parentName,
            period,
            targetCents,
            spentCents,
            overBudget: spentCents > targetCents,
            childCount: sortedChildren.length,
          },
        ];
        if (!collapsedIds.has(parentId)) {
          for (const child of sortedChildren) {
            out.push({
              kind: "budget",
              id: child.budget.id,
              row: child,
              parentId,
              isChild: true,
              hasChildren: false,
              isTreeParent: false,
              displayName: resolveBudgetDisplayName(child, resolveName),
              period: child.budget.period,
              targetCents: child.target_cents,
              spentCents: child.spent_cents,
              overBudget: child.over_budget,
              overAllocatedCents: child.over_allocated_cents,
            });
          }
        }
        return out;
      },
    });
  }

  branches.sort((a, b) => a.sortKey.localeCompare(b.sortKey, "zh") * sortDir);
  return branches.flatMap((b) => b.emit());
}

export function resolveBranchPeriodConstraint(
  categoryId: string,
  allCategories: readonly Category[],
  activeBudgets: readonly BudgetProgress[],
  excludeBudgetId?: string,
): BranchPeriodConstraint | null {
  const activeCatMap = new Map(allCategories.filter((c) => !c.is_deleted).map((c) => [c.id, c]));
  const targetCat = activeCatMap.get(categoryId);
  if (!targetCat) return null;

  const budgetByCat = new Map<string, BudgetProgress>();
  for (const b of activeBudgets) {
    if (b.budget.is_deleted || b.budget.id === excludeBudgetId) continue;
    budgetByCat.set(b.budget.category_id, b);
  }

  if (targetCat.parent_id && targetCat.parent_id !== targetCat.id) {
    const parentCat = activeCatMap.get(targetCat.parent_id);
    if (!parentCat) return null;
    const parentBudget = budgetByCat.get(parentCat.id);
    if (parentBudget) {
      return { period: parentBudget.budget.period, reason: "parent" };
    }
    for (const [cid, b] of budgetByCat) {
      if (cid === categoryId) continue;
      const cat = activeCatMap.get(cid);
      if (cat && cat.parent_id === parentCat.id) {
        return { period: b.budget.period, reason: "sibling" };
      }
    }
    return null;
  }

  for (const [cid, b] of budgetByCat) {
    if (cid === categoryId) continue;
    const cat = activeCatMap.get(cid);
    if (cat && cat.parent_id === targetCat.id) {
      return { period: b.budget.period, reason: "child" };
    }
  }
  return null;
}

export function buildExpenseCategoryOptions(
  all: readonly Category[],
  budgetedCategoryIds?: ReadonlySet<string>,
  alreadyBudgetedLabel?: string,
): PinyinOption[] {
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
  const buildOpt = (id: string, title: string): PinyinOption => {
    const disabled = budgetedCategoryIds?.has(id) === true;
    if (disabled) {
      return {
        value: id,
        title: alreadyBudgetedLabel ? `${title} · ${alreadyBudgetedLabel}` : title,
        disabled: true,
      };
    }
    return { value: id, title };
  };
  const out: PinyinOption[] = [];
  for (const root of roots) {
    out.push(buildOpt(root.id, root.name));
    const children = (childrenByParent.get(root.id) ?? []).sort(
      (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "zh"),
    );
    for (const child of children) {
      out.push(buildOpt(child.id, `${root.name} > ${child.name}`));
    }
  }
  return out;
}
