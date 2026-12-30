import { themeToken } from "../../theme";
import type {
  Category,
  CategoryShare,
  MerchantShare,
  SankeyNode,
  TransactionKind,
} from "../../types";

export const UNCATEGORIZED_ONLY = "none";

export const CATEGORY_DRILLDOWN_KINDS = ["expense", "refund"]
  .map((k) => k as TransactionKind)
  .join(",");

export const MERCHANT_DRILLDOWN_KINDS = ["expense", "refund"]
  .map((k) => k as TransactionKind)
  .join(",");

export const ACCOUNT_FLOW_DRILLDOWN_KINDS = ["income", "expense", "refund"]
  .map((k) => k as TransactionKind)
  .join(",");

const PALETTE = [
  "#5470c6",
  "#91cc75",
  "#fac858",
  "#ee6666",
  "#73c0de",
  "#3ba272",
  "#fc8452",
  "#9a60b4",
  "#ea7ccc",
  "#18a058",
  "#d03050",
  "#2080f0",
];

function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function categoryColor(id: string): string {
  return PALETTE[hashId(id) % PALETTE.length];
}

export function paletteColor(index: number): string {
  return PALETTE[index % PALETTE.length];
}

export function categoryRoot(categories: Category[], categoryId: string): Category | undefined {
  const map = new Map<string, Category>();
  for (const c of categories) map.set(c.id, c);
  let cat = map.get(categoryId);
  if (!cat) return undefined;
  while (cat.parent_id != null) {
    const parent = map.get(cat.parent_id);
    if (!parent) break;
    cat = parent;
  }
  return cat;
}

export interface CategoryBar {
  id: string | null;
  name: string;
  value: number;
  priorValue: number;
  color: string;
}

export function categoryBars(shares: CategoryShare[], categories: Category[]): CategoryBar[] {
  const merged = new Map<string | null, { id: string | null; name: string; value: number }>();
  for (const s of shares) {
    if (s.amount_cents === 0) continue;
    const root = s.category_id ? categoryRoot(categories, s.category_id) : undefined;
    const id = root ? root.id : s.category_id || null;
    const name = root ? root.name : s.category_name;
    const exist = merged.get(id);
    if (exist) exist.value += s.amount_cents;
    else merged.set(id, { id, name, value: s.amount_cents });
  }
  return Array.from(merged.values())
    .sort((a, b) => b.value - a.value)
    .map((e) => ({
      ...e,
      priorValue: 0,
      color: e.id === null ? themeToken("muted-foreground") : categoryColor(e.id),
    }));
}

export function categoryDrilldownBars(
  shares: CategoryShare[],
  categories: Category[],
  rootId: string,
  directName: string,
): CategoryBar[] {
  const merged = new Map<string, { id: string; name: string; value: number }>();
  for (const s of shares) {
    if (s.amount_cents === 0) continue;
    const root = s.category_id ? categoryRoot(categories, s.category_id) : undefined;
    if (root?.id !== rootId) continue;
    const direct = s.category_id === rootId;
    const id = direct ? rootId : (s.category_id as string);
    const name = direct
      ? directName
      : (categories.find((c) => c.id === id)?.name ?? s.category_name);
    const exist = merged.get(id);
    if (exist) exist.value += s.amount_cents;
    else merged.set(id, { id, name, value: s.amount_cents });
  }
  return Array.from(merged.values())
    .sort((a, b) => b.value - a.value)
    .map((e) => ({
      ...e,
      priorValue: 0,
      color: categoryColor(e.id),
    }));
}

export function mergeCategoryBarsWithPrior(
  current: CategoryBar[],
  prior: CategoryBar[],
): CategoryBar[] {
  const priorMap = new Map<string | null, number>();
  for (const bar of prior) priorMap.set(bar.id, bar.value);
  return current.map((bar) => ({
    ...bar,
    priorValue: priorMap.get(bar.id) ?? 0,
  }));
}

export function categoryBarTotal(bars: readonly { value: number }[]): number {
  return bars.reduce((sum, b) => sum + b.value, 0);
}

export function monthTickLabel(value: unknown): string {
  const match = /(\d{4})-(\d{1,2})/.exec(String(value));
  return match ? String(Number(match[2])) : String(value);
}

export interface MerchantTableRow {
  merchant_id: string;
  name: string;
  amount_cents: number;
  barPct: number;
  sharePct: number;
  transactionCount: number;
  color: string;
}

function sharePctOf(amountCents: number, totalCents: number): number {
  if (totalCents === 0) return 0;
  const raw = (amountCents / totalCents) * 100;
  return Math.abs(raw) < 10 ? Math.round(raw * 10) / 10 : Math.round(raw);
}

export function formatMerchantShare(sharePct: number): string {
  return Math.abs(sharePct) < 10 ? `${sharePct.toFixed(1)}%` : `${Math.round(sharePct)}%`;
}

export function merchantTableRows(rows: MerchantShare[], totalCents: number): MerchantTableRow[] {
  const maxPositive = rows.reduce((m, r) => Math.max(m, r.amount_cents), 0);
  return rows.map((r, i) => ({
    merchant_id: r.merchant_id,
    name: r.merchant_name,
    amount_cents: r.amount_cents,
    barPct:
      maxPositive > 0 ? Math.round((Math.max(r.amount_cents, 0) / maxPositive) * 10000) / 100 : 0,
    sharePct: sharePctOf(r.amount_cents, totalCents),
    transactionCount: r.transaction_count,
    color: paletteColor(i),
  }));
}

export function isSankeyNodeDrillable(node: SankeyNode): boolean {
  return (
    node.node_type === "category" ||
    node.node_type === "uncategorized" ||
    node.node_type === "dividend"
  );
}

export function extractYearFromPeriod(range: { from: string; to: string }): number {
  const parsed = Number(range.from.slice(0, 4));
  return Number.isFinite(parsed) && parsed >= 1900 ? parsed : new Date().getFullYear();
}

export function niceSignedLinearRange(values: number[], padRatio = 0.14): [number, number] {
  if (values.length === 0) return [0, 100];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const pad = span * padRatio;
  const loRaw = min >= 0 ? Math.max(0, min - pad) : min - pad;
  const hiRaw = max <= 0 ? Math.min(0, max + pad) : max + pad;
  const roughStep = Math.max(100, (hiRaw - loRaw) / 4);
  const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / mag;
  const niceStep =
    (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 3 ? 3 : norm <= 5 ? 5 : 10) * mag;
  const lo = Math.floor(loRaw / niceStep) * niceStep;
  const hi = Math.ceil(hiRaw / niceStep) * niceStep;
  return lo === hi ? [lo, lo + niceStep] : [lo, hi];
}

export function niceSymmetricRange(values: number[]): [number, number] {
  if (values.length === 0) return [0, 10000];
  let min = 0;
  let max = 0;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const absMax = Math.max(Math.abs(min), Math.abs(max), 10000);
  const mag = Math.pow(10, Math.floor(Math.log10(absMax * 1.2)));
  const norm = (absMax * 1.2) / mag;
  const step =
    norm <= 1.2 ? 1.2 : norm <= 2 ? 2 : norm <= 3 ? 3 : norm <= 5 ? 5 : norm <= 8 ? 8 : 10;
  const bound = Math.ceil((step * mag) / 100) * 100;
  if (min < 0 && max > 0) return [-bound, bound];
  if (min < 0) return [-bound, 0];
  return [0, bound];
}

export function niceRateRange(rates: (number | null)[]): [number, number] {
  const valid = rates.filter((r): r is number => r !== null && Number.isFinite(r));
  if (valid.length === 0) return [0, 100];
  const min = Math.min(0, ...valid);
  const max = Math.max(100, ...valid);
  const lo = Math.floor(min / 20) * 20;
  const hi = Math.ceil(max / 20) * 20;
  return [lo, Math.max(lo + 20, hi)];
}
