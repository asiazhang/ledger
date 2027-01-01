import { cleanup, effect, signal, View } from "nsh";
import { LedgerReports } from "../../api";
import { errorMessage } from "../../errors";
import { onBookReset, onBookSwitched } from "../../state/bookStore";
import { subscribeLedgerChanged } from "../../state/referenceStore";
import { BalanceSheetPanel } from "./BalanceSheetPanel";
import { NetWorthTrendPanel } from "./NetWorthTrendPanel";
import { netWorthPeriod, setNetWorthPeriod } from "./reportsSession";
import {
  currentReportsSnapshotEpoch,
  readReportsSnapshot,
  writeReportsSnapshot,
} from "./reportsSnapshot";
import type { BalanceSheetReport, NetWorthTrendReport } from "../../types";

function trendKey(from: string, to: string): string {
  return `${from}|${to}`;
}

export function BalanceSheetTab() {
  const initialPeriod = netWorthPeriod();
  const initialSnapshot = readReportsSnapshot();
  const sheetReport = signal<BalanceSheetReport | null>(initialSnapshot?.balanceSheet ?? null);
  const sheetLoading = signal(false);
  const sheetError = signal<string | null>(null);

  const trendReport = signal<NetWorthTrendReport | null>(
    initialSnapshot?.netWorthTrend.get(trendKey(initialPeriod.from, initialPeriod.to)) ?? null,
  );
  const trendLoading = signal(false);
  const trendError = signal<string | null>(null);

  let sheetTicket = 0;
  let trendTicket = 0;
  let mounted = true;

  const fetchBalanceSheet = async (options?: { silent?: boolean }) => {
    sheetTicket += 1;
    const ticket = sheetTicket;
    const epoch = currentReportsSnapshotEpoch();
    const cached = readReportsSnapshot()?.balanceSheet ?? null;
    const hasCached = cached !== null;
    if (hasCached && sheetReport() === null) {
      sheetReport.set(cached);
    }
    const silent = options?.silent ?? hasCached;
    if (!silent) sheetLoading.set(true);
    sheetError.set(null);
    try {
      const res = (await LedgerReports.balanceSheet()) as BalanceSheetReport;
      if (!mounted || ticket !== sheetTicket || epoch !== currentReportsSnapshotEpoch()) return;
      sheetReport.set(res);
      writeReportsSnapshot(epoch, (snapshot) => {
        snapshot.balanceSheet = res;
      });
    } catch (err) {
      if (!mounted || ticket !== sheetTicket || epoch !== currentReportsSnapshotEpoch()) return;
      if (!hasCached) sheetReport.set(null);
      sheetError.set(errorMessage(err));
    } finally {
      if (mounted && ticket === sheetTicket && epoch === currentReportsSnapshotEpoch()) {
        sheetLoading.set(false);
      }
    }
  };

  const fetchTrend = async (from: string, to: string, options?: { silent?: boolean }) => {
    trendTicket += 1;
    const ticket = trendTicket;
    const epoch = currentReportsSnapshotEpoch();
    const key = trendKey(from, to);
    const cached = readReportsSnapshot()?.netWorthTrend.get(key) ?? null;
    const hasCached = cached !== null;
    if (hasCached) {
      trendReport.set(cached);
    }
    const silent = options?.silent ?? hasCached;
    if (!silent) trendLoading.set(true);
    trendError.set(null);
    try {
      const res = (await LedgerReports.netWorthTrend(from, to)) as NetWorthTrendReport;
      if (!mounted || ticket !== trendTicket || epoch !== currentReportsSnapshotEpoch()) return;
      trendReport.set(res);
      writeReportsSnapshot(epoch, (snapshot) => {
        snapshot.netWorthTrend.set(key, res);
      });
    } catch (err) {
      if (!mounted || ticket !== trendTicket || epoch !== currentReportsSnapshotEpoch()) return;
      trendError.set(errorMessage(err));
    } finally {
      if (mounted && ticket === trendTicket && epoch === currentReportsSnapshotEpoch()) {
        trendLoading.set(false);
      }
    }
  };

  effect(() => {
    const p = netWorthPeriod();
    queueMicrotask(() => {
      if (mounted) void fetchTrend(p.from, p.to);
    });
  });

  const ledgerSub = subscribeLedgerChanged(
    () => {
      const p = netWorthPeriod();
      void fetchBalanceSheet({ silent: false });
      void fetchTrend(p.from, p.to, { silent: false });
    },
    {
      scopes: [
        "accounts",
        "transactions",
        "holdings",
        "instruments",
        "physical_assets",
        "loans",
        "prices",
        "currencies",
        "settings",
      ],
    },
  );

  const offBookReset = onBookReset(() => {
    sheetTicket += 1;
    trendTicket += 1;
    sheetReport.set(null);
    sheetError.set(null);
    sheetLoading.set(false);
    trendReport.set(null);
    trendError.set(null);
    trendLoading.set(false);
  });

  const offBookSwitched = onBookSwitched(() => {
    if (!mounted) return;
    const p = netWorthPeriod();
    void fetchBalanceSheet({ silent: false });
    void fetchTrend(p.from, p.to, { silent: false });
  });

  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
    offBookReset();
    offBookSwitched();
  });

  void fetchBalanceSheet();

  return (
    <View testID="balance-sheet-tab" class="gap-4">
      <BalanceSheetPanel
        report={sheetReport}
        loading={sheetLoading}
        error={sheetError}
        onRetry={() => {
          void fetchBalanceSheet({ silent: false });
        }}
      />
      <NetWorthTrendPanel
        report={trendReport}
        period={() => ({ from: netWorthPeriod().from, to: netWorthPeriod().to })}
        loading={trendLoading}
        error={trendError}
        onRetry={() => {
          const p = netWorthPeriod();
          void fetchTrend(p.from, p.to, { silent: false });
        }}
        onPeriodChange={(range) => {
          if (range.from && range.to) {
            setNetWorthPeriod({ from: range.from, to: range.to });
          }
        }}
      />
    </View>
  );
}
