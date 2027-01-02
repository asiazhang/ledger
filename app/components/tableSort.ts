import type { DataTableSort } from "nsh/base";

export type SortDirection = "ascending" | "descending";

export function compareNullable<T>(
  a: T | null | undefined,
  b: T | null | undefined,
  cmp: (x: T, y: T) => number,
): number {
  const aMissing = a === null || a === undefined;
  const bMissing = b === null || b === undefined;
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;
  return cmp(a, b);
}

export function compareText(a: string, b: string): number {
  return a.localeCompare(b, "zh-Hans-CN");
}

export function compareNullableText(
  a: string | null | undefined,
  b: string | null | undefined,
  dir: number,
): number {
  return compareNullable(a, b, (x, y) => compareText(x, y) * dir);
}

export function compareNullableNumber(
  a: number | null | undefined,
  b: number | null | undefined,
  dir: number,
): number {
  return compareNullable(a, b, (x, y) => (x - y) * dir);
}

export function sortDirectionSign(sort: DataTableSort): number {
  return sort.direction === "ascending" ? 1 : -1;
}

export function sortRows<T>(
  rows: readonly T[],
  sort: DataTableSort | null,
  comparators: Readonly<Record<string, (a: T, b: T, dir: number) => number>>,
): T[] {
  const copy = [...rows];
  if (!sort) return copy;
  const cmp = comparators[sort.key];
  if (!cmp) return copy;
  const dir = sortDirectionSign(sort);
  copy.sort((a, b) => cmp(a, b, dir));
  return copy;
}

export function nextTableSort(
  current: DataTableSort | null,
  key: string,
  defaultDirection: SortDirection = "descending",
): DataTableSort | null {
  if (!current || current.key !== key) {
    return { key, direction: defaultDirection };
  }
  if (current.direction === defaultDirection) {
    return { key, direction: defaultDirection === "descending" ? "ascending" : "descending" };
  }
  return null;
}
