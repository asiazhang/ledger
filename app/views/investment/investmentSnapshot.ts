import { activeBookId, onBookReset } from "../../state/bookStore";
import { onGateLeaveReady } from "../../state/encryptionGate";
import { subscribeLedgerChanged } from "../../state/referenceStore";
import type {
  InvestmentOverview,
  InvestmentTransactionListResult,
  MoneyWeightedReturnSummary,
  PortfolioValueTrend,
  PriceStaleness,
  RealizedPnlSummary,
} from "../../types";
import type { PortfolioRow } from "./investmentHelpers";

export interface HoldingsSnapshot {
  rows: PortfolioRow[];
  truncated: boolean;
  mwr: MoneyWeightedReturnSummary | null;
}

export interface InvestmentsCache {
  bookId: string | null;
  staleness: PriceStaleness | null;
  overview: InvestmentOverview | null;
  trends: Map<string, PortfolioValueTrend>;
  holdings: HoldingsSnapshot | null;
  ledgerByFilter: Map<string, InvestmentTransactionListResult>;
  pnlByFilter: Map<string, RealizedPnlSummary>;
  pnlMwr: MoneyWeightedReturnSummary | null;
}

function createEmptyCache(bookId: string | null): InvestmentsCache {
  return {
    bookId,
    staleness: null,
    overview: null,
    trends: new Map(),
    holdings: null,
    ledgerByFilter: new Map(),
    pnlByFilter: new Map(),
    pnlMwr: null,
  };
}

let cached: InvestmentsCache | null = null;
let cacheEpoch = 0;
let ledgerCacheVersion = 0;

export const LEDGER_SNAPSHOT_SCOPES = [
  "transactions",
  "instruments",
  "accounts",
  "holdings",
  "currencies",
] as const;

export function currentInvestmentsCacheEpoch(): number {
  return cacheEpoch;
}

export function currentLedgerCacheVersion(): number {
  return ledgerCacheVersion;
}

export function clearLedgerSnapshots(): void {
  ledgerCacheVersion += 1;
  cached?.ledgerByFilter.clear();
}

export function resetInvestmentsCache(): void {
  cached = null;
  cacheEpoch += 1;
  ledgerCacheVersion += 1;
}

onBookReset(resetInvestmentsCache);
onGateLeaveReady(resetInvestmentsCache);
subscribeLedgerChanged(clearLedgerSnapshots, {
  scopes: LEDGER_SNAPSHOT_SCOPES,
  debounceMs: 0,
});

function ensureCache(createIfMissing: boolean): InvestmentsCache | null {
  const currentBookId = activeBookId();
  if (
    cached !== null &&
    cached.bookId !== null &&
    currentBookId !== null &&
    cached.bookId !== currentBookId
  ) {
    resetInvestmentsCache();
  }
  if (cached === null) {
    if (!createIfMissing) return null;
    cached = createEmptyCache(currentBookId);
    return cached;
  }
  if (cached.bookId === null && currentBookId !== null) {
    cached.bookId = currentBookId;
  }
  return cached;
}

export function readInvestmentsCache(): InvestmentsCache | null {
  return ensureCache(false);
}

export function writeInvestmentsCache(
  epoch: number,
  mutate: (cache: InvestmentsCache) => void,
): void {
  if (epoch !== cacheEpoch) return;
  const target = ensureCache(true);
  if (target === null) return;
  mutate(target);
}
