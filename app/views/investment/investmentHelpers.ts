import { signal } from "nsh";
import { pad2 } from "../../dateUtils";
import { t } from "nsh/i18n";
import { matchLabel } from "../../components/pinyinFilter";
import type { PeriodUnit } from "../../state/coreDomain";
import { loadLocal, saveLocal } from "../../state/storage";
import type {
  Account,
  Holding,
  InstrumentPriceChannel,
  InstrumentSortBy,
  InstrumentType,
  SyncInstrumentInfoResult,
  TransactionKind,
  TrendRange,
} from "../../types";
import { resetInvestmentsCache } from "./investmentSnapshot";

export type InvestmentsTab = "overview" | "pnl" | "holdings" | "ledger";

export type TrendRangePreset = "1m" | "3m" | "1y" | "3y" | "5y" | "all";

export type HoldingsSortColumn =
  | "symbol"
  | "name"
  | "account"
  | "quantity"
  | "cost_basis"
  | "price"
  | "nav_date"
  | "market_value"
  | "unrealized_pnl"
  | "mwr";

export type SortOrder = "ascend" | "descend";

export interface HoldingsSorter {
  columnKey: HoldingsSortColumn;
  order: SortOrder;
}

export interface PortfolioRow {
  holdingId: string;
  accountId: string;
  accountName: string | null;
  instrumentId: string;
  symbol: string | null;
  instrumentName: string | null;
  quantity: number;
  costBasisCents: number;
  costCurrencyCode: string;
  latestPriceCents: number | null;
  latestPriceCurrencyCode: string | null;
  latestNavDate: string | null;
  marketValueCents: number | null;
  unrealizedPnlCents: number | null;
  nativeMarketValueCents: number | null;
  nativeUnrealizedPnlCents: number | null;
  valueCurrencyCode: string;
  priceChannel: InstrumentPriceChannel | null;
  instrumentType: InstrumentType | null;
  priceDate: string | null;
  priceStale: boolean;
}

export interface HoldingsFilteredSummary {
  count: number;
  pricedCount: number;
  missingPriceCount: number;
  missingRateCount: number;
  staleCount: number;
  marketValueNativeCents: number | null;
  unrealizedPnlNativeCents: number | null;
}

export interface TrendChartPoint {
  date: string;
  value: number | null;
}

export const HOLDINGS_PAGE_SIZE = 20;
export const PNL_PAGE_SIZE = 20;
export const LEDGER_DEFAULT_PAGE_SIZE = 100;
export const INVESTED_INSTRUMENT_FETCH_LIMIT = 500;
export const HIDE_UNINVESTED_KEY = "instruments_only_invested";

export const TREND_RANGE_PRESETS: { value: TrendRangePreset; labelKey: string }[] = [
  { value: "1m", labelKey: "investments.trend.range1m" },
  { value: "3m", labelKey: "investments.trend.range3m" },
  { value: "1y", labelKey: "investments.trend.range1y" },
  { value: "3y", labelKey: "investments.trend.range3y" },
  { value: "5y", labelKey: "investments.trend.range5y" },
  { value: "all", labelKey: "investments.trend.rangeAll" },
];

const PRESET_MONTHS: Record<Exclude<TrendRangePreset, "all">, number> = {
  "1m": 1,
  "3m": 3,
  "1y": 12,
  "3y": 36,
  "5y": 60,
};

export const investmentsActiveTab = signal<InvestmentsTab>("overview");
export const trendPreset = signal<TrendRangePreset>("1y");
export const holdingsSearch = signal("");
export const holdingsAccountId = signal<string | null>(null);
export const holdingsSorter = signal<HoldingsSorter | null>(null);
export const holdingsPage = signal(1);
export const holdingsPageSize = signal<number>(HOLDINGS_PAGE_SIZE);
export const pnlYearPage = signal(1);
export const pnlAccountPage = signal(1);
export const ledgerAccountId = signal<string | null>(null);
export const ledgerInstrumentId = signal<string | null>(null);
export const ledgerInstrumentLabel = signal<string | null>(null);
export const ledgerKinds = signal<TransactionKind[]>([]);
export const ledgerFilterUnit = signal<PeriodUnit>("month");
export const ledgerFilterPeriod = signal<string | null>(null);
export const ledgerPage = signal(1);
export const ledgerPageSize = signal(LEDGER_DEFAULT_PAGE_SIZE);
export const instrumentsSearch = signal("");
export const instrumentsMarket = signal("");
export const instrumentsType = signal("");
export const instrumentsPage = signal(1);
export const instrumentsSort = signal<{
  key: InstrumentSortBy;
  direction: "ascending" | "descending";
} | null>({
  key: "symbol",
  direction: "ascending",
});
export const instrumentSyncBusy = signal(false);
export const instrumentSyncProgress = signal<{ done: number; total: number } | null>(null);
export const backfillProgress = signal<{ done: number; total: number } | null>(null);

export function resetInvestmentsSession(): void {
  resetInvestmentsCache();
  investmentsActiveTab.set("overview");
  trendPreset.set("1y");
  holdingsSearch.set("");
  holdingsAccountId.set(null);
  holdingsSorter.set(null);
  holdingsPage.set(1);
  holdingsPageSize.set(HOLDINGS_PAGE_SIZE);
  pnlYearPage.set(1);
  pnlAccountPage.set(1);
  ledgerAccountId.set(null);
  ledgerInstrumentId.set(null);
  ledgerInstrumentLabel.set(null);
  ledgerKinds.set([]);
  ledgerFilterUnit.set("month");
  ledgerFilterPeriod.set(null);
  ledgerPage.set(1);
  ledgerPageSize.set(LEDGER_DEFAULT_PAGE_SIZE);
  instrumentsSearch.set("");
  instrumentsMarket.set("");
  instrumentsType.set("");
  instrumentsPage.set(1);
  instrumentsSort.set({ key: "symbol", direction: "ascending" });
  instrumentSyncBusy.set(false);
  instrumentSyncProgress.set(null);
  backfillProgress.set(null);
}

export function resetLedgerFilters(): void {
  ledgerKinds.set([]);
  ledgerAccountId.set(null);
  ledgerInstrumentId.set(null);
  ledgerInstrumentLabel.set(null);
  ledgerFilterUnit.set("month");
  ledgerFilterPeriod.set(null);
  ledgerPage.set(1);
}

export function drillToInstrumentLedger(
  instrumentId: string,
  accountId: string | null,
  label: string | null,
): void {
  ledgerAccountId.set(accountId);
  ledgerInstrumentId.set(instrumentId);
  ledgerInstrumentLabel.set(label);
  ledgerPage.set(1);
  investmentsActiveTab.set("ledger");
}

export function loadOnlyInvestedPref(): boolean {
  return loadLocal<boolean>(HIDE_UNINVESTED_KEY, false) === true;
}

export function saveOnlyInvestedPref(value: boolean): void {
  saveLocal<boolean>(HIDE_UNINVESTED_KEY, value);
}

export function instrumentDisplayLabel(
  symbol: string | null | undefined,
  name: string | null | undefined,
): string {
  const s = symbol?.trim() ?? "";
  const n = name?.trim() ?? "";
  if (s && n) return `${s} · ${n}`;
  return n || s || "-";
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function toTrendRange(preset: TrendRangePreset, today: Date = new Date()): TrendRange {
  if (preset === "all") return {};
  const months = PRESET_MONTHS[preset];
  const total = today.getFullYear() * 12 + today.getMonth() - months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const day = Math.min(today.getDate(), daysInMonth(year, month));
  return { start_date: `${year}-${pad2(month)}-${pad2(day)}`, end_date: null };
}

function mondayOf(isoDate: string): Date {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(year, month - 1, day, 12);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return date;
}

function isoOf(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function toTrendChartPoints(
  points: { date: string; market_value_cents: number }[],
): TrendChartPoint[] {
  if (points.length === 0) return [];
  const slots: string[] = [];
  const cursor = mondayOf(points[0].date);
  const end = mondayOf(points[points.length - 1].date);
  while (cursor <= end) {
    slots.push(isoOf(cursor));
    cursor.setDate(cursor.getDate() + 7);
  }
  const byWeek = new Map(points.map((p) => [mondayOf(p.date).getTime(), p]));
  return slots.map((slot) => {
    const matched = byWeek.get(mondayOf(slot).getTime());
    return {
      date: matched?.date ?? slot,
      value: matched?.market_value_cents ?? null,
    };
  });
}

export function trendEmptyHint(
  backfill: { state: string; done?: number; total?: number } | null | undefined,
): string {
  const state = backfill?.state;
  if (state === "running") {
    return backfill?.total != null
      ? t("investments.trend.emptyBackfillProgress", {
          done: backfill.done ?? 0,
          total: backfill.total,
        })
      : t("investments.trend.emptyBackfillRunning");
  }
  if (state === "retry_pending") return t("investments.trend.emptyBackfillRetryPending");
  if (state === "no_data") return t("investments.trend.emptyBackfillNoData");
  return t("investments.trend.emptyNoPointsInRange");
}

function nullsLast<T>(a: T | null, b: T | null, cmp: (x: T, y: T) => number): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return cmp(a, b);
}

export function toPortfolioRow(
  h: Holding,
  instrumentMap: Map<
    string,
    {
      symbol: string;
      name: string | null;
      price_channel: InstrumentPriceChannel;
      type: InstrumentType;
      price_date?: string | null;
      price_stale?: boolean;
    }
  >,
  accountMap: Map<string, Pick<Account, "name" | "currency_code">>,
): PortfolioRow {
  const inst = instrumentMap.get(h.instrument_id);
  const acct = accountMap.get(h.account_id);
  return {
    holdingId: h.id,
    accountId: h.account_id,
    accountName: acct?.name ?? null,
    instrumentId: h.instrument_id,
    symbol: inst?.symbol ?? null,
    instrumentName: inst?.name ?? null,
    quantity: h.quantity,
    costBasisCents: h.cost_basis_cents,
    costCurrencyCode: h.cost_currency_code,
    latestPriceCents: h.latest_price_cents,
    latestPriceCurrencyCode: h.latest_price_currency_code,
    latestNavDate: h.latest_nav_date,
    marketValueCents: h.market_value_cents,
    unrealizedPnlCents: h.unrealized_pnl_cents,
    nativeMarketValueCents: h.native_market_value_cents,
    nativeUnrealizedPnlCents: h.native_unrealized_pnl_cents,
    valueCurrencyCode: acct?.currency_code ?? h.cost_currency_code,
    priceChannel: inst?.price_channel ?? null,
    instrumentType: inst?.type ?? null,
    priceDate: inst?.price_date ?? null,
    priceStale: Boolean(inst?.price_stale),
  };
}

export function holdingUnitCostPrice(costBasisCents: number, quantity: number): number | null {
  if (!Number.isFinite(costBasisCents) || !Number.isFinite(quantity) || quantity <= 0) {
    return null;
  }
  return Math.round((costBasisCents / quantity) * 100);
}

export function holdingUnrealizedPnlRate(row: PortfolioRow): number | null {
  if (
    row.unrealizedPnlCents === null ||
    row.costBasisCents <= 0 ||
    row.costCurrencyCode !== row.valueCurrencyCode
  ) {
    return null;
  }
  return row.unrealizedPnlCents / row.costBasisCents;
}

export function summarizeFilteredHoldings(rows: readonly PortfolioRow[]): HoldingsFilteredSummary {
  let pricedCount = 0;
  let missingPriceCount = 0;
  let missingRateCount = 0;
  let staleCount = 0;
  let marketValueSum = 0;
  let pnlSum = 0;
  let pnlCount = 0;
  for (const row of rows) {
    if (row.priceStale) staleCount += 1;
    if (row.marketValueCents === null) {
      missingPriceCount += 1;
    } else if (row.nativeMarketValueCents === null) {
      missingRateCount += 1;
    } else {
      pricedCount += 1;
      marketValueSum += row.nativeMarketValueCents;
    }
    if (row.nativeUnrealizedPnlCents !== null) {
      pnlCount += 1;
      pnlSum += row.nativeUnrealizedPnlCents;
    }
  }
  return {
    count: rows.length,
    pricedCount,
    missingPriceCount,
    missingRateCount,
    staleCount,
    marketValueNativeCents: pricedCount > 0 ? marketValueSum : null,
    unrealizedPnlNativeCents: pnlCount > 0 ? pnlSum : null,
  };
}

export function filterHoldings(
  rows: readonly PortfolioRow[],
  state: { search: string; accountId: string | null },
): PortfolioRow[] {
  let out: PortfolioRow[] = [...rows];
  if (state.accountId !== null) {
    out = out.filter((r) => r.accountId === state.accountId);
  }
  const q = state.search.trim();
  if (q) {
    out = out.filter((r) => matchLabel(q, instrumentDisplayLabel(r.symbol, r.instrumentName)));
  }
  return out;
}

export function sortHoldings(
  rows: readonly PortfolioRow[],
  sorter: HoldingsSorter | null,
  mwrByKey?: ReadonlyMap<string, { rate: number | null }>,
): PortfolioRow[] {
  const sorted = [...rows];
  if (sorter === null) {
    sorted.sort((a, b) => nullsLast(a.symbol, b.symbol, (x, y) => x.localeCompare(y)));
    return sorted;
  }
  const dir = sorter.order === "descend" ? -1 : 1;
  return sorted.sort((a, b) => {
    switch (sorter.columnKey) {
      case "symbol":
        return nullsLast(a.symbol, b.symbol, (x, y) => x.localeCompare(y) * dir);
      case "name":
        return nullsLast(
          a.instrumentName,
          b.instrumentName,
          (x, y) => x.localeCompare(y, "zh-Hans-CN") * dir,
        );
      case "account":
        return nullsLast(
          a.accountName,
          b.accountName,
          (x, y) => x.localeCompare(y, "zh-Hans-CN") * dir,
        );
      case "quantity":
        return nullsLast(a.quantity, b.quantity, (x, y) => (x - y) * dir);
      case "cost_basis":
        return nullsLast(a.costBasisCents, b.costBasisCents, (x, y) => (x - y) * dir);
      case "price":
        return nullsLast(a.latestPriceCents, b.latestPriceCents, (x, y) => (x - y) * dir);
      case "nav_date":
        return nullsLast(a.latestNavDate, b.latestNavDate, (x, y) => x.localeCompare(y) * dir);
      case "market_value":
        return nullsLast(a.marketValueCents, b.marketValueCents, (x, y) => (x - y) * dir);
      case "unrealized_pnl":
        return nullsLast(a.unrealizedPnlCents, b.unrealizedPnlCents, (x, y) => (x - y) * dir);
      case "mwr":
        return nullsLast(
          mwrByKey?.get(`${a.accountId}|${a.instrumentId}`)?.rate ?? null,
          mwrByKey?.get(`${b.accountId}|${b.instrumentId}`)?.rate ?? null,
          (x, y) => (x - y) * dir,
        );
    }
  });
}

export function selectableInvestmentAccounts(all: readonly Account[]): Account[] {
  return all.filter((a) => a.type === "investment" && !a.is_archived && !a.is_deleted);
}

export function parseDecimalText(raw: string, maxDecimals: number): number | null {
  const trimmed = raw.trim().replace(/,/g, "");
  if (!trimmed) return null;
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return null;
  const parts = trimmed.split(".");
  if (parts.length === 2 && parts[1].length > maxDecimals) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function validateFundCode(code: string): boolean {
  return /^\d{6}$/.test(code.trim());
}

export function formatSignedQuantity(
  quantity: number,
  formatter: (value: number) => string,
): string {
  const mag = formatter(Math.abs(quantity));
  if (quantity < 0) return `-${mag}`;
  if (quantity > 0) return `+${mag}`;
  return mag;
}

export function sharePercentClamped(legCents: number, totalCents: number): number {
  if (totalCents <= 0) return 0;
  return Math.min(100, Math.max(0, (legCents / totalCents) * 100));
}

export function updateHistoryBackfillFromPayload(payload: unknown): void {
  if (!payload || typeof payload !== "object") return;
  const p = payload as { done?: unknown; total?: unknown };
  if (
    typeof p.done !== "number" ||
    !Number.isFinite(p.done) ||
    typeof p.total !== "number" ||
    !Number.isFinite(p.total)
  ) {
    return;
  }
  backfillProgress.set(p.done >= p.total ? null : { done: p.done, total: p.total });
}

export function updateInstrumentSyncProgressFromPayload(payload: unknown): void {
  if (!payload || typeof payload !== "object") return;
  const p = payload as { done?: unknown; total?: unknown };
  if (
    typeof p.done !== "number" ||
    !Number.isFinite(p.done) ||
    typeof p.total !== "number" ||
    !Number.isFinite(p.total)
  ) {
    return;
  }
  instrumentSyncProgress.set(p.done >= p.total ? null : { done: p.done, total: p.total });
}

export function formatInstrumentSyncMessage(result: unknown): string {
  const fallback = t("investments.browser.syncInstrumentInfo");
  if (!result || typeof result !== "object") return fallback;
  const report = result as Partial<SyncInstrumentInfoResult>;
  if (typeof report.synced === "number" && typeof report.skipped === "number") {
    if (report.bulk_degraded) {
      return t("investments.browser.syncResultDegraded", {
        synced: report.synced,
        skipped: report.skipped,
        degraded: t("investments.sync.degraded"),
      });
    }
    return t("investments.browser.syncResult", {
      synced: report.synced,
      skipped: report.skipped,
    });
  }
  if (typeof report.message === "string" && report.message.trim() !== "") {
    return report.message.trim();
  }
  return fallback;
}
