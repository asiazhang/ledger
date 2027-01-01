import { activeBookId, onBookReset } from "../../state/bookStore";
import { onGateLeaveReady } from "../../state/encryptionGate";
import type {
  Instrument,
  InvestmentOverview,
  MoneyWeightedReturnSummary,
  PortfolioValueTrend,
  PriceStaleness,
  RealizedPnlSummary,
} from "../../types";
import type { PortfolioRow } from "./investmentHelpers";

export interface HoldingsSnapshot {
  rows: PortfolioRow[];
  truncated: boolean;
  cumulative: { cents: number; currencyCode: string } | null;
  mwr: MoneyWeightedReturnSummary | null;
}

export interface InvestmentsCache {
  bookId: string | null;
  staleness: PriceStaleness | null;
  overview: InvestmentOverview | null;
  trends: Map<string, PortfolioValueTrend>;
  holdings: HoldingsSnapshot | null;
  pnlByFilter: Map<string, RealizedPnlSummary>;
  pnlMwr: MoneyWeightedReturnSummary | null;
  pnlInstruments: Instrument[] | null;
}

function createEmptyCache(bookId: string | null): InvestmentsCache {
  return {
    bookId,
    staleness: null,
    overview: null,
    trends: new Map(),
    holdings: null,
    pnlByFilter: new Map(),
    pnlMwr: null,
    pnlInstruments: null,
  };
}

let cached: InvestmentsCache | null = null;
let cacheEpoch = 0;

export function currentInvestmentsCacheEpoch(): number {
  return cacheEpoch;
}

export function resetInvestmentsCache(): void {
  cached = null;
  cacheEpoch += 1;
}

onBookReset(resetInvestmentsCache);
onGateLeaveReady(resetInvestmentsCache);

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
