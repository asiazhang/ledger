import { activeBookId, onBookReset } from "../../state/bookStore";
import { onGateLeaveReady } from "../../state/encryptionGate";
import type {
  AccountFlowReport,
  BalanceSheetReport,
  CashFlowSankeyReport,
  CategoryShare,
  FixedVsVariableReport,
  MerchantSharesReport,
  MonthlySummary,
  NetWorthTrendReport,
  SpendingRhythmReport,
} from "../../types";
import type { MonthlyDataset } from "./reportTrends";

export interface MonthlyBundle {
  monthlySummary: MonthlySummary[];
  trendDatasets: MonthlyDataset[];
}

export interface CategoryBundle {
  shares: CategoryShare[];
  priorShares: CategoryShare[];
}

export interface ReportsSnapshot {
  bookId: string | null;
  monthly: Map<string, MonthlyBundle>;
  category: Map<string, CategoryBundle>;
  merchant: Map<string, MerchantSharesReport>;
  accountFlow: Map<string, AccountFlowReport>;
  rhythm: Map<string, SpendingRhythmReport>;
  sankey: Map<string, CashFlowSankeyReport>;
  fixedVsVariable: Map<string, FixedVsVariableReport>;
  balanceSheet: BalanceSheetReport | null;
  netWorthTrend: Map<string, NetWorthTrendReport>;
}

function createEmptySnapshot(bookId: string | null): ReportsSnapshot {
  return {
    bookId,
    monthly: new Map(),
    category: new Map(),
    merchant: new Map(),
    accountFlow: new Map(),
    rhythm: new Map(),
    sankey: new Map(),
    fixedVsVariable: new Map(),
    balanceSheet: null,
    netWorthTrend: new Map(),
  };
}

let cached: ReportsSnapshot | null = null;
let snapshotEpoch = 0;

export function currentReportsSnapshotEpoch(): number {
  return snapshotEpoch;
}

export function resetReportsSnapshot(): void {
  cached = null;
  snapshotEpoch += 1;
}

onBookReset(resetReportsSnapshot);
onGateLeaveReady(resetReportsSnapshot);

function ensureSnapshot(createIfMissing: boolean): ReportsSnapshot | null {
  const currentBookId = activeBookId();
  if (
    cached !== null &&
    cached.bookId !== null &&
    currentBookId !== null &&
    cached.bookId !== currentBookId
  ) {
    resetReportsSnapshot();
  }
  if (cached === null) {
    if (!createIfMissing) return null;
    cached = createEmptySnapshot(currentBookId);
    return cached;
  }
  if (cached.bookId === null && currentBookId !== null) {
    cached.bookId = currentBookId;
  }
  return cached;
}

export function readReportsSnapshot(): ReportsSnapshot | null {
  return ensureSnapshot(false);
}

export function writeReportsSnapshot(
  epoch: number,
  mutate: (snapshot: ReportsSnapshot) => void,
): void {
  if (epoch !== snapshotEpoch) return;
  const target = ensureSnapshot(true);
  if (target === null) return;
  mutate(target);
}

export function createReportsMapCache<T>(pick: (snapshot: ReportsSnapshot) => Map<string, T>) {
  return {
    read: (key: string): T | undefined => {
      const snap = readReportsSnapshot();
      return snap ? pick(snap).get(key) : undefined;
    },
    write: (key: string, value: T, epoch: number): void => {
      writeReportsSnapshot(epoch, (snapshot) => {
        pick(snapshot).set(key, value);
      });
    },
    epoch: currentReportsSnapshotEpoch,
  };
}
