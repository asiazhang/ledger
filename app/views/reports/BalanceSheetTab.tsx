import { cleanup, effect, signal, View } from "nsh";
import { LedgerReports } from "../../api";
import { errorMessage } from "../../errors";
import { subscribeLedgerChanged } from "../../state/referenceStore";
import { BalanceSheetPanel } from "./BalanceSheetPanel";
import { NetWorthTrendPanel } from "./NetWorthTrendPanel";
import { netWorthPeriod, setNetWorthPeriod } from "./reportsSession";
import type { BalanceSheetReport, NetWorthTrendReport } from "../../types";

export function BalanceSheetTab() {
  const sheetReport = signal<BalanceSheetReport | null>(null);
  const sheetLoading = signal(false);
  const sheetError = signal<string | null>(null);

  const trendReport = signal<NetWorthTrendReport | null>(null);
  const trendLoading = signal(false);
  const trendError = signal<string | null>(null);

  let sheetTicket = 0;
  let trendTicket = 0;
  let mounted = true;

  const fetchBalanceSheet = async () => {
    sheetTicket += 1;
    const ticket = sheetTicket;
    sheetLoading.set(true);
    sheetError.set(null);
    try {
      const res = (await LedgerReports.balanceSheet()) as BalanceSheetReport;
      if (!mounted || ticket !== sheetTicket) return;
      sheetReport.set(res);
    } catch (err) {
      if (!mounted || ticket !== sheetTicket) return;
      sheetReport.set(null);
      sheetError.set(errorMessage(err));
    } finally {
      if (mounted && ticket === sheetTicket) {
        sheetLoading.set(false);
      }
    }
  };

  const fetchTrend = async (from: string, to: string) => {
    trendTicket += 1;
    const ticket = trendTicket;
    trendLoading.set(true);
    trendError.set(null);
    try {
      const res = (await LedgerReports.netWorthTrend(from, to)) as NetWorthTrendReport;
      if (!mounted || ticket !== trendTicket) return;
      trendReport.set(res);
    } catch (err) {
      if (!mounted || ticket !== trendTicket) return;
      trendError.set(errorMessage(err));
    } finally {
      if (mounted && ticket === trendTicket) {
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
      void fetchBalanceSheet();
      void fetchTrend(p.from, p.to);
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

  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
  });

  void fetchBalanceSheet();

  return (
    <View testID="balance-sheet-tab" class="gap-4">
      <BalanceSheetPanel
        report={sheetReport}
        loading={sheetLoading}
        error={sheetError}
        onRetry={() => {
          void fetchBalanceSheet();
        }}
      />
      <NetWorthTrendPanel
        report={trendReport}
        period={() => ({ from: netWorthPeriod().from, to: netWorthPeriod().to })}
        loading={trendLoading}
        error={trendError}
        onRetry={() => {
          const p = netWorthPeriod();
          void fetchTrend(p.from, p.to);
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
