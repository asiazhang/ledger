import { registerMockCommand } from "./tauri/core";
import type {
  BalanceSheetAccountItem,
  BalanceSheetBucket,
  BalanceSheetBucketKey,
  BalanceSheetPhysicalAssetItem,
  BalanceSheetReport,
  BalanceSheetSide,
  NetWorthGranularity,
  NetWorthTrendPoint,
  NetWorthTrendReport,
} from "@ledger/types";
import { dashboardOverview } from "./dashboard";
import { convertLegToNative } from "./investment_aggregates";
import { accountBalanceCents } from "./ledger";
import { MOCK_TODAY, argsOf, cmpCodepoint, db, str } from "./state";
import type { MockAssetValuation } from "./state";

const BUCKET_ORDER: ReadonlyArray<{ key: BalanceSheetBucketKey; side: BalanceSheetSide }> = [
  { key: "cash", side: "asset" },
  { key: "bank", side: "asset" },
  { key: "ewallet", side: "asset" },
  { key: "investment", side: "asset" },
  { key: "receivable", side: "asset" },
  { key: "other", side: "asset" },
  { key: "physical_asset", side: "asset" },
  { key: "credit", side: "liability" },
  { key: "debt", side: "liability" },
];

const ASSET_TYPE_BUCKET: Record<string, BalanceSheetBucketKey> = {
  cash: "cash",
  bank: "bank",
  ewallet: "ewallet",
  investment: "investment",
  receivable: "receivable",
  other: "other",
  credit: "credit",
  debt: "debt",
};

function latestValuationOnOrBefore(assetId: string, asOf: string): MockAssetValuation | null {
  let latest: MockAssetValuation | null = null;
  for (const v of db().physical_asset_valuations) {
    if (v.asset_id !== assetId || v.valuation_date > asOf) continue;
    if (
      latest === null ||
      v.valuation_date > latest.valuation_date ||
      (v.valuation_date === latest.valuation_date && cmpCodepoint(v.id, latest.id) > 0)
    ) {
      latest = v;
    }
  }
  return latest;
}

function tryConvert(cents: number, currency: string, native: string): number | null {
  try {
    return convertLegToNative(cents, currency, native);
  } catch {
    return null;
  }
}

export function balanceSheet(): BalanceSheetReport {
  const native = db().settings.base_currency;
  const overview = dashboardOverview();

  const bucketsByKey = new Map<BalanceSheetBucketKey, BalanceSheetBucket>();
  for (const def of BUCKET_ORDER) {
    bucketsByKey.set(def.key, {
      key: def.key,
      side: def.side,
      total_native_cents: 0,
      accounts: [],
      physical_assets: [],
    });
  }

  const allAccounts = db()
    .accounts.filter((a) => !a.is_deleted)
    .sort((a, b) => cmpCodepoint(a.created_at, b.created_at) || cmpCodepoint(a.id, b.id));
  const accountById = new Map(allAccounts.map((a) => [a.id, a]));

  const holdingAgg = new Map<string, { value: number; unpriced: number }>();
  let unpricedTotal = 0;
  let holdingsTotal = 0;
  for (const h of db().holdings) {
    const entry = holdingAgg.get(h.account_id) ?? { value: 0, unpriced: 0 };
    if (h.native_market_value_cents === null || h.native_unrealized_pnl_cents === null) {
      entry.unpriced += 1;
      unpricedTotal += 1;
    } else {
      entry.value += h.native_market_value_cents;
      holdingsTotal += h.native_market_value_cents;
    }
    holdingAgg.set(h.account_id, entry);
  }

  const visibleIds = new Set<string>();
  let accountsSum = 0;
  for (const acc of allAccounts) {
    if (acc.is_hidden) continue;
    visibleIds.add(acc.id);
    const balance_cents = accountBalanceCents(acc.id);
    const native_balance_cents = convertLegToNative(balance_cents, acc.currency_code, native);
    const agg = holdingAgg.get(acc.id) ?? { value: 0, unpriced: 0 };
    const item: BalanceSheetAccountItem = {
      account_id: acc.id,
      account_name: acc.name,
      account_type: acc.type,
      currency_code: acc.currency_code,
      balance_cents,
      native_balance_cents,
      holdings_native_cents: agg.value,
      total_native_cents: native_balance_cents + agg.value,
      is_archived: acc.is_archived,
      is_hidden: false,
      unpriced_holding_count: agg.unpriced,
    };
    const key = ASSET_TYPE_BUCKET[acc.type] ?? "other";
    const bucket = bucketsByKey.get(key);
    if (bucket) {
      bucket.accounts.push(item);
      bucket.total_native_cents += item.total_native_cents;
    }
    accountsSum += native_balance_cents;
  }

  let hiddenHoldingsNative = 0;
  const investmentBucket = bucketsByKey.get("investment");
  for (const [accountId, agg] of [...holdingAgg.entries()].sort((a, b) =>
    cmpCodepoint(a[0], b[0]),
  )) {
    if (visibleIds.has(accountId)) continue;
    if (agg.value === 0 && agg.unpriced === 0) continue;
    const acc = accountById.get(accountId);
    const item: BalanceSheetAccountItem = {
      account_id: accountId,
      account_name: acc?.name ?? accountId,
      account_type: acc?.type ?? "investment",
      currency_code: acc?.currency_code ?? native,
      balance_cents: 0,
      native_balance_cents: 0,
      holdings_native_cents: agg.value,
      total_native_cents: agg.value,
      is_archived: acc?.is_archived ?? false,
      is_hidden: true,
      unpriced_holding_count: agg.unpriced,
    };
    if (investmentBucket) {
      investmentBucket.accounts.push(item);
      investmentBucket.total_native_cents += item.total_native_cents;
    }
    hiddenHoldingsNative += agg.value;
  }

  const physicalBucket = bucketsByKey.get("physical_asset");
  let physicalSum = 0;
  for (const asset of db()
    .physical_assets.filter((a) => !a.is_deleted && a.status === "holding")
    .sort((a, b) => cmpCodepoint(a.created_at, b.created_at) || cmpCodepoint(a.id, b.id))) {
    const val = latestValuationOnOrBefore(asset.id, "9999-12-31");
    if (!val) continue;
    const nativeVal = convertLegToNative(val.amount_cents, val.currency_code, native);
    const item: BalanceSheetPhysicalAssetItem = {
      asset_id: asset.id,
      name: asset.name,
      currency_code: val.currency_code,
      valuation_cents: val.amount_cents,
      valuation_date: val.valuation_date,
      native_valuation_cents: nativeVal,
    };
    if (physicalBucket) {
      physicalBucket.physical_assets.push(item);
      physicalBucket.total_native_cents += nativeVal;
    }
    physicalSum += nativeVal;
  }

  const buckets = BUCKET_ORDER.map((def) => bucketsByKey.get(def.key)).filter(
    (b): b is BalanceSheetBucket => b !== undefined,
  );
  const total_assets_cents = buckets
    .filter((b) => b.side === "asset")
    .reduce((sum, b) => sum + b.total_native_cents, 0);
  const liabilitySigned = buckets
    .filter((b) => b.side === "liability")
    .reduce((sum, b) => sum + b.total_native_cents, 0);
  const total_liabilities_cents = -liabilitySigned;

  return {
    native_currency: overview.native_currency,
    as_of_date: MOCK_TODAY,
    total_assets_cents,
    total_liabilities_cents,
    net_worth_cents: overview.net_worth_cents,
    accounts_balance_cents: accountsSum,
    holdings_market_value_cents: holdingsTotal,
    physical_assets_value_cents: physicalSum,
    hidden_holdings_native_cents: hiddenHoldingsNative,
    unpriced_holding_count: unpricedTotal,
    buckets,
  };
}

function accountBalanceAsOf(accountId: string, asOf: string): number {
  const account = db().accounts.find((a) => a.id === accountId);
  let sum = account?.initial_balance_cents ?? 0;
  for (const t of db().transactions) {
    if (t.is_deleted || t.date > asOf) continue;
    switch (t.kind) {
      case "expense":
        if (t.account_id === accountId) sum -= t.amount_cents;
        break;
      case "income":
        if (t.account_id === accountId) sum += t.amount_cents;
        break;
      case "transfer":
        if (t.account_id === accountId) sum -= t.amount_cents;
        if (t.to_account_id === accountId) sum += t.amount_cents;
        break;
      case "refund":
        if (t.account_id === accountId) sum += t.amount_cents;
        break;
      case "buy":
        if ((t.funding_account_id ?? t.account_id) === accountId) sum -= t.amount_cents;
        break;
      case "sell":
      case "dividend":
        if ((t.funding_account_id ?? t.account_id) === accountId) sum += t.amount_cents;
        break;
      case "convert":
      case "split":
        break;
    }
  }
  return sum;
}

function inclusiveMonths(from: string, to: string): number {
  const fy = Number(from.slice(0, 4));
  const fm = Number(from.slice(5, 7));
  const ty = Number(to.slice(0, 4));
  const tm = Number(to.slice(5, 7));
  return Math.max(1, (ty - fy) * 12 + (tm - fm) + 1);
}

function lastDayOfMonth(year: number, month1: number): string {
  const day = new Date(Date.UTC(year, month1, 0)).getUTCDate();
  return `${year}-${String(month1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function buildSampleDates(
  from: string,
  to: string,
  today: string,
): { granularity: NetWorthGranularity; dates: string[] } {
  const effectiveTo = to < today ? to : today;
  if (from > effectiveTo) return { granularity: "month", dates: [] };
  const months = inclusiveMonths(from, effectiveTo);
  const granularity: NetWorthGranularity =
    months <= 18 ? "month" : months <= 60 ? "quarter" : "year";

  const startYear = Number(from.slice(0, 4));
  const startMonth = Number(from.slice(5, 7));
  const endYear = Number(effectiveTo.slice(0, 4));
  const endMonth = Number(effectiveTo.slice(5, 7));

  const dates: string[] = [];
  let y = startYear;
  let m = startMonth;
  while (y < endYear || (y === endYear && m <= endMonth)) {
    const include =
      granularity === "month" ||
      (granularity === "quarter" && m % 3 === 0) ||
      (granularity === "year" && m === 12);
    if (include) {
      const endOfMonth = lastDayOfMonth(y, m);
      if (endOfMonth >= from && endOfMonth <= effectiveTo) {
        dates.push(endOfMonth);
      }
    }
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  if (dates.length === 0 || dates[dates.length - 1] !== effectiveTo) {
    dates.push(effectiveTo);
  }
  return { granularity, dates };
}

export function netWorthTrend(args: Record<string, unknown>): NetWorthTrendReport {
  const a = argsOf(args);
  const from = str(a, "from");
  const to = str(a, "to");
  const native = db().settings.base_currency;
  const anchorToToday = to >= MOCK_TODAY;
  const { granularity, dates } = buildSampleDates(from, to, MOCK_TODAY);

  const visibleAccounts = db().accounts.filter((acc) => !acc.is_deleted && !acc.is_hidden);
  const assets = db().physical_assets.filter((asset) => !asset.is_deleted);
  const trendPoints = [...db().portfolioTrendPoints].sort((x, y) => cmpCodepoint(x.date, y.date));

  const points: NetWorthTrendPoint[] = [];
  let missing_price_total = 0;
  let missing_fx_total = 0;

  for (let i = 0; i < dates.length; i += 1) {
    const date = dates[i] ?? MOCK_TODAY;
    const isAnchor = anchorToToday && i === dates.length - 1 && date === MOCK_TODAY;
    if (isAnchor) {
      const overview = dashboardOverview();
      points.push({
        date,
        accounts_balance_cents: overview.accounts_balance_cents,
        holdings_market_value_cents: overview.holdings_market_value_cents,
        physical_assets_value_cents: overview.physical_assets_value_cents,
        net_worth_cents: overview.net_worth_cents,
        missing_price_count: 0,
        missing_fx_count: 0,
        is_current_anchor: true,
      });
      continue;
    }

    let missing_fx_count = 0;
    let missing_price_count = 0;

    let accounts_balance_cents = 0;
    for (const acc of visibleAccounts) {
      const raw = accountBalanceAsOf(acc.id, date);
      const converted = tryConvert(raw, acc.currency_code, native);
      if (converted === null) {
        missing_fx_count += 1;
      } else {
        accounts_balance_cents += converted;
      }
    }

    let holdings_market_value_cents = 0;
    let matchedTrend: number | null = null;
    for (const tp of trendPoints) {
      if (tp.date <= date) matchedTrend = tp.market_value_cents;
      else break;
    }
    if (matchedTrend === null) {
      if (db().holdings.length > 0) missing_price_count += 1;
    } else {
      holdings_market_value_cents = matchedTrend;
    }

    let physical_assets_value_cents = 0;
    for (const asset of assets) {
      if (
        asset.status === "disposed" &&
        asset.disposal_date !== null &&
        asset.disposal_date <= date
      ) {
        continue;
      }
      const val = latestValuationOnOrBefore(asset.id, date);
      if (!val) continue;
      const converted = tryConvert(val.amount_cents, val.currency_code, native);
      if (converted === null) {
        missing_fx_count += 1;
      } else {
        physical_assets_value_cents += converted;
      }
    }

    missing_price_total += missing_price_count;
    missing_fx_total += missing_fx_count;
    points.push({
      date,
      accounts_balance_cents,
      holdings_market_value_cents,
      physical_assets_value_cents,
      net_worth_cents:
        accounts_balance_cents + holdings_market_value_cents + physical_assets_value_cents,
      missing_price_count,
      missing_fx_count,
      is_current_anchor: false,
    });
  }

  return {
    native_currency: native,
    granularity,
    points,
    missing_price_total,
    missing_fx_total,
  };
}

export function registerBalanceSheetHandlers(): void {
  registerMockCommand("balance_sheet", () => balanceSheet());
  registerMockCommand("net_worth_trend", (args) => netWorthTrend(args));
}
