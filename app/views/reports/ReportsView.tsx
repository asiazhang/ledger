import { cleanup, effect, Scroll, Text, View } from "nsh";
import { Tab, Tabs } from "nsh/base";
import { LedgerReports } from "../../api";
import { t } from "nsh/i18n";
import { onBookReset, onBookSwitched } from "../../state/bookStore";
import { subscribeLedgerChanged } from "../../state/referenceStore";
import { showShortcutHints } from "../../state/responsive";
import { currentRoute, groupMoreIdOf, navigate, replaceRoute } from "../../state/router";
import { bindViewShortcuts, tabShortcutBindings, tabShortcutHint } from "../../state/shortcuts";
import { AccountFlowPanel } from "./AccountFlowPanel";
import { BalanceSheetTab } from "./BalanceSheetTab";
import { CashFlowSankeyPanel } from "./CashFlowSankeyPanel";
import { CategoryBreakdownPanel } from "./CategoryBreakdownPanel";
import {
  ACCOUNT_FLOW_DRILLDOWN_KINDS,
  CATEGORY_DRILLDOWN_KINDS,
  MERCHANT_DRILLDOWN_KINDS,
  UNCATEGORIZED_ONLY,
  extractYearFromPeriod,
} from "./chartHelpers";
import { FixedVsVariablePanel } from "./FixedVsVariablePanel";
import { MerchantRankingPanel } from "./MerchantRankingPanel";
import { MonthlySummaryPanel } from "./MonthlySummaryPanel";
import { QuickTimeRange } from "./QuickTimeRange";
import { createReportSlot } from "./reportLoader";
import { ReportSlotFrame } from "./ReportSlotFrame";
import {
  MERCHANT_TOP_N_OPTIONS,
  categoryKind,
  drilledRootId,
  merchantTopN,
  monthlyGranularityOverride,
  reportsActiveTab,
  reportsPeriod,
  rhythmTopN,
  rhythmWeekdayMode,
  setCategoryKind,
  setDrilldown,
  setMerchantTopN,
  setMonthlyGranularityOverride,
  setReportsActiveTab,
  setReportsPeriod,
  setRhythmTopN,
  setRhythmWeekdayMode,
  setShowBarEndPercent,
  showBarEndPercent,
  type ReportsTab,
} from "./reportsSession";
import { createReportsMapCache, type CategoryBundle, type MonthlyBundle } from "./reportsSnapshot";
import {
  aggregateMonthlyByYear,
  monthBeforeRange,
  resolveMonthlyGranularity,
  shiftRangeByYears,
} from "./reportTrends";
import { SavingsRatePanel } from "./SavingsRatePanel";
import { SpendingRhythmPanel } from "./SpendingRhythmPanel";
import {
  DATED_TIME_PERIOD_PRESETS,
  periodRange,
  presetRange,
  rangeToPeriod,
  stepPeriod,
} from "./timePeriod";
import type {
  AccountFlowReport,
  CashFlowSankeyReport,
  CategoryShare,
  FixedExpenseSourceRow,
  FixedVsVariableReport,
  MerchantSharesReport,
  MonthlySummary,
  SankeyNode,
  SpendingRhythmReport,
  TopExpenseRow,
} from "../../types";

const REPORT_QUERY_DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const REPORT_TABS: readonly ReportsTab[] = ["overview", "breakdown", "balanceSheet"];

const EMPTY_SANKEY: CashFlowSankeyReport = {
  inflows: [],
  outflows: [],
  pool_total_cents: 0,
  total_income_cents: 0,
  total_expense_cents: 0,
  surplus_cents: 0,
  deficit_cents: 0,
};

const EMPTY_FIXED_VS_VARIABLE: FixedVsVariableReport = {
  months: [],
  fixed_total_cents: 0,
  variable_total_cents: 0,
  total_net_expense_cents: 0,
  sources: [],
};

const EMPTY_MERCHANT: MerchantSharesReport = {
  rows: [],
  total_cents: 0,
};

const EMPTY_ACCOUNT_FLOW: AccountFlowReport = {
  rows: [],
  total_income_cents: 0,
  total_expense_cents: 0,
};

const EMPTY_RHYTHM: SpendingRhythmReport = {
  days_in_period: 1,
  active_month_count: 1,
  total_net_expense_cents: 0,
  daily_avg_cents: 0,
  monthly_avg_cents: 0,
  peak_date: null,
  peak_amount_cents: 0,
  weekday_rows: [],
  top_expenses: [],
};

export function ReportsView(props: { embedded?: boolean } = {}) {
  const initialQuery = currentRoute().query;
  if (initialQuery) {
    const qFrom = initialQuery.from;
    const qTo = initialQuery.to;
    if (
      typeof qFrom === "string" &&
      typeof qTo === "string" &&
      REPORT_QUERY_DATE_PATTERN.test(qFrom) &&
      REPORT_QUERY_DATE_PATTERN.test(qTo) &&
      qFrom <= qTo
    ) {
      setReportsPeriod({ from: qFrom, to: qTo });
    }
    const qTopN = initialQuery.topN;
    if (typeof qTopN === "string") {
      const parsed = Number(qTopN);
      if ((MERCHANT_TOP_N_OPTIONS as readonly number[]).includes(parsed)) {
        setMerchantTopN(parsed);
      }
    }
    const qTab = initialQuery.tab;
    if (qTab === "overview" || qTab === "breakdown" || qTab === "balanceSheet") {
      setReportsActiveTab(qTab);
    }
  }

  const periodKey = () => `${reportsPeriod().from}|${reportsPeriod().to}`;

  const monthlySlot = createReportSlot<MonthlyBundle>(
    { monthlySummary: [], trendDatasets: [] },
    periodKey,
    async () => {
      const period = reportsPeriod();
      const prevMonthPeriod = monthBeforeRange(period);
      const priorYearPeriod = shiftRangeByYears(period, -1);
      const [monthlySummary, prevMonthRows, priorYearRows] = (await Promise.all([
        LedgerReports.monthlySummary(extractYearFromPeriod(period), period.from, period.to),
        LedgerReports.monthlySummary(
          extractYearFromPeriod(prevMonthPeriod),
          prevMonthPeriod.from,
          prevMonthPeriod.to,
        ),
        LedgerReports.monthlySummary(
          extractYearFromPeriod(priorYearPeriod),
          priorYearPeriod.from,
          priorYearPeriod.to,
        ),
      ])) as [MonthlySummary[], MonthlySummary[], MonthlySummary[]];
      return {
        monthlySummary,
        trendDatasets: [
          { rows: monthlySummary, range: period },
          { rows: prevMonthRows, range: prevMonthPeriod },
          { rows: priorYearRows, range: priorYearPeriod },
        ],
      };
    },
    createReportsMapCache((s) => s.monthly),
  );

  const categorySlot = createReportSlot<CategoryBundle>(
    { shares: [], priorShares: [] },
    () => `${periodKey()}|${categoryKind()}`,
    async () => {
      const period = reportsPeriod();
      const priorYearPeriod = shiftRangeByYears(period, -1);
      const kind = categoryKind();
      const [shares, priorShares] = (await Promise.all([
        LedgerReports.categoryShares(
          kind,
          null,
          extractYearFromPeriod(period),
          period.from,
          period.to,
        ),
        LedgerReports.categoryShares(
          kind,
          null,
          extractYearFromPeriod(priorYearPeriod),
          priorYearPeriod.from,
          priorYearPeriod.to,
        ),
      ])) as [CategoryShare[], CategoryShare[]];
      return { shares, priorShares };
    },
    createReportsMapCache((s) => s.category),
  );

  const merchantSlot = createReportSlot<MerchantSharesReport>(
    EMPTY_MERCHANT,
    () => `${periodKey()}|${merchantTopN()}`,
    async () => {
      const period = reportsPeriod();
      return (await LedgerReports.merchantShares(
        extractYearFromPeriod(period),
        period.from,
        period.to,
        merchantTopN(),
      )) as MerchantSharesReport;
    },
    createReportsMapCache((s) => s.merchant),
  );

  const accountFlowSlot = createReportSlot<AccountFlowReport>(
    EMPTY_ACCOUNT_FLOW,
    periodKey,
    async () => {
      const period = reportsPeriod();
      return (await LedgerReports.accountFlowSummary(period.from, period.to)) as AccountFlowReport;
    },
    createReportsMapCache((s) => s.accountFlow),
  );

  const rhythmSlot = createReportSlot<SpendingRhythmReport>(
    EMPTY_RHYTHM,
    () => `${periodKey()}|${rhythmTopN()}`,
    async () => {
      const period = reportsPeriod();
      return (await LedgerReports.spendingRhythm(
        period.from,
        period.to,
        rhythmTopN(),
      )) as SpendingRhythmReport;
    },
    createReportsMapCache((s) => s.rhythm),
  );

  const sankeySlot = createReportSlot<CashFlowSankeyReport>(
    EMPTY_SANKEY,
    periodKey,
    async () => {
      const period = reportsPeriod();
      return (await LedgerReports.cashFlowSankey(period.from, period.to)) as CashFlowSankeyReport;
    },
    createReportsMapCache((s) => s.sankey),
  );

  const fixedVsVariableSlot = createReportSlot<FixedVsVariableReport>(
    EMPTY_FIXED_VS_VARIABLE,
    periodKey,
    async () => {
      const period = reportsPeriod();
      return (await LedgerReports.fixedVsVariable(period.from, period.to)) as FixedVsVariableReport;
    },
    createReportsMapCache((s) => s.fixedVsVariable),
  );

  const allSlots = [
    monthlySlot,
    categorySlot,
    merchantSlot,
    accountFlowSlot,
    rhythmSlot,
    sankeySlot,
    fixedVsVariableSlot,
  ];

  const dispatchActiveTabSlots = (mode: "ensure" | "retry") => {
    const tab = reportsActiveTab();
    const run = (slot: { ensure: () => Promise<void>; retry: () => Promise<void> }) => {
      void (mode === "ensure" ? slot.ensure() : slot.retry());
    };
    if (tab === "overview") {
      run(monthlySlot);
      run(sankeySlot);
      run(fixedVsVariableSlot);
    } else if (tab === "breakdown") {
      run(categorySlot);
      run(merchantSlot);
      run(accountFlowSlot);
      run(rhythmSlot);
    }
  };

  effect(() => {
    const p = reportsPeriod();
    const topN = String(merchantTopN());
    reportsActiveTab();
    categoryKind();
    rhythmTopN();
    queueMicrotask(() => {
      dispatchActiveTabSlots("ensure");
      const route = currentRoute();
      if (route.name === "reports") {
        const q = route.query ?? {};
        if (q.from !== p.from || q.to !== p.to || q.topN !== topN) {
          replaceRoute("reports", { ...q, from: p.from, to: p.to, topN });
        }
      }
    });
  });

  const ledgerSub = subscribeLedgerChanged(
    () => {
      dispatchActiveTabSlots("retry");
    },
    { scopes: ["transactions", "accounts", "categories", "merchants", "currencies", "settings"] },
  );

  const offBookReset = onBookReset(() => {
    for (const slot of allSlots) slot.reset();
  });

  const offBookSwitched = onBookSwitched(() => {
    dispatchActiveTabSlots("retry");
  });

  const setGranularity = (g: "month" | "quarter" | "year") => {
    if (reportsActiveTab() === "balanceSheet") return;
    setReportsPeriod(presetRange(g, new Date()));
  };
  const stepActivePeriod = (dir: -1 | 1) => {
    if (reportsActiveTab() === "balanceSheet") return;
    const p = rangeToPeriod(reportsPeriod().from, reportsPeriod().to);
    if (!p) return;
    setReportsPeriod(periodRange(stepPeriod(p, dir)));
  };
  const tabLevel = props.embedded ? 2 : 1;
  const unbindShortcuts = bindViewShortcuts(
    {
      ...tabShortcutBindings(tabLevel, (index) => {
        const target = REPORT_TABS[index];
        if (target) setReportsActiveTab(target);
      }),
      m: () => setGranularity("month"),
      q: () => setGranularity("quarter"),
      y: () => setGranularity("year"),
      ",": () => stepActivePeriod(-1),
      ".": () => stepActivePeriod(1),
    },
    {
      when: () =>
        props.embedded
          ? groupMoreIdOf(currentRoute().name) !== null
          : currentRoute().name === "reports",
    },
  );

  cleanup(() => {
    ledgerSub.unsubscribe();
    offBookReset();
    offBookSwitched();
    unbindShortcuts();
  });

  const monthly = () => monthlySlot.data().monthlySummary;
  const trendDatasets = () => monthlySlot.data().trendDatasets;

  const effectiveGranularity = () =>
    resolveMonthlyGranularity(monthly().length, monthlyGranularityOverride());

  const displayRows = () =>
    effectiveGranularity() === "year" ? aggregateMonthlyByYear(monthly()) : monthly();

  const goCategoryTransactions = (categoryId: string | null) => {
    const p = reportsPeriod();
    navigate("transactions", {
      category: categoryId ?? UNCATEGORIZED_ONLY,
      dateFrom: p.from,
      dateTo: p.to,
      kinds: CATEGORY_DRILLDOWN_KINDS,
    });
  };

  const goMerchantTransactions = (merchantId: string) => {
    const p = reportsPeriod();
    navigate("transactions", {
      merchant: merchantId,
      dateFrom: p.from,
      dateTo: p.to,
      kinds: MERCHANT_DRILLDOWN_KINDS,
    });
  };

  const goTopExpenseTransactions = (row: TopExpenseRow) => {
    const query: Record<string, string> = {
      dateFrom: row.date,
      dateTo: row.date,
      kinds: CATEGORY_DRILLDOWN_KINDS,
    };
    if (row.category_id) query.category = row.category_id;
    navigate("transactions", query);
  };

  const goAccountFlowTransactions = (accountId: string) => {
    const p = reportsPeriod();
    navigate("transactions", {
      account: accountId,
      dateFrom: p.from,
      dateTo: p.to,
      kinds: ACCOUNT_FLOW_DRILLDOWN_KINDS,
    });
  };

  const goSankeyDrilldown = (node: SankeyNode) => {
    if (node.node_type === "dividend") {
      navigate("investments");
      return;
    }
    const p = reportsPeriod();
    navigate("transactions", {
      category: node.category_id ?? UNCATEGORIZED_ONLY,
      dateFrom: p.from,
      dateTo: p.to,
      kinds: node.side === "inflow" ? "income" : CATEGORY_DRILLDOWN_KINDS,
    });
  };

  const goFixedSourceDrilldown = (row: FixedExpenseSourceRow) => {
    const p = reportsPeriod();
    const query: Record<string, string> = {
      dateFrom: p.from,
      dateTo: p.to,
      kinds: CATEGORY_DRILLDOWN_KINDS,
    };
    if (row.category_id) query.category = row.category_id;
    if (row.merchant_id) query.merchant = row.merchant_id;
    navigate("transactions", query);
  };

  return (
    <View testID="view-reports" class="flex-1 min-h-0 gap-3">
      <If when={reportsActiveTab() !== "balanceSheet"}>
        <QuickTimeRange
          value={() => ({ from: reportsPeriod().from, to: reportsPeriod().to })}
          presets={DATED_TIME_PERIOD_PRESETS}
          showShortcutHints={showShortcutHints()}
          onChange={(range) => {
            if (range.from && range.to) {
              setReportsPeriod({ from: range.from, to: range.to });
            }
          }}
        />
      </If>

      <View
        testID="reports-tabs"
        class="flex-row items-center justify-between gap-2 border-b border-border min-w-0"
      >
        <Scroll horizontal scrollbar={false} class="flex-1 min-w-0">
          <Tabs
            orientation="horizontal"
            accessibilityLabel={t("common.nav.reports")}
            class="flex-row items-center gap-1"
            indicatorClass="bottom-0 h-[2px] rounded-full bg-primary"
          >
            <Each of={REPORT_TABS} key={(tab) => tab}>
              {(tab, idx) => {
                const active = () => reportsActiveTab() === tab();
                const hint = () => tabShortcutHint(tabLevel, idx());
                return (
                  <Tab
                    testID={`reports-tab-${tab()}`}
                    selected={active()}
                    class={`h-9 px-3.5 rounded-t-[6px] shrink-0 flex-row items-center justify-center gap-1.5 ${
                      active() ? "" : "hover:bg-accent/60"
                    }`}
                    onPress={() => {
                      setReportsActiveTab(tab());
                    }}
                  >
                    <View class="flex-row items-baseline gap-1.5">
                      <Text
                        class={`text-[13px] whitespace-nowrap ${
                          active() ? "font-semibold text-primary" : "text-muted-foreground"
                        }`}
                      >
                        {t(`reports.tabs.${tab()}`)}
                      </Text>
                      <If when={showShortcutHints() && hint() !== null}>
                        <Text
                          class={`text-[10px] whitespace-nowrap ${
                            active() ? "text-primary/75" : "text-muted-foreground/70"
                          }`}
                        >
                          {hint()}
                        </Text>
                      </If>
                    </View>
                  </Tab>
                );
              }}
            </Each>
          </Tabs>
        </Scroll>
        <If when={showShortcutHints()}>
          <Text class="text-[11px] text-muted-foreground/70 px-1 whitespace-nowrap shrink-0">
            h / l 切换
          </Text>
        </If>
      </View>

      <Scroll class="flex-1 min-h-0">
        <View class="gap-4 pb-6">
          <If when={reportsActiveTab() === "overview"}>
            <View testID="reports-overview-pane" class="gap-4">
              <ReportSlotFrame
                testID="monthly"
                loading={monthlySlot.loading}
                error={monthlySlot.error}
                onRetry={() => {
                  void monthlySlot.retry();
                }}
              >
                <View class="gap-4">
                  <MonthlySummaryPanel
                    rawRows={monthly}
                    displayRows={displayRows}
                    trendDatasets={trendDatasets}
                    granularity={effectiveGranularity}
                    onGranularityChange={(g) => {
                      setMonthlyGranularityOverride(g);
                    }}
                  />
                  <SavingsRatePanel rows={displayRows} granularity={effectiveGranularity} />
                </View>
              </ReportSlotFrame>

              <ReportSlotFrame
                testID="sankey"
                loading={sankeySlot.loading}
                error={sankeySlot.error}
                onRetry={() => {
                  void sankeySlot.retry();
                }}
              >
                <CashFlowSankeyPanel report={sankeySlot.data} onDrilldown={goSankeyDrilldown} />
              </ReportSlotFrame>

              <ReportSlotFrame
                testID="fixed-vs-variable"
                loading={fixedVsVariableSlot.loading}
                error={fixedVsVariableSlot.error}
                onRetry={() => {
                  void fixedVsVariableSlot.retry();
                }}
              >
                <FixedVsVariablePanel
                  report={fixedVsVariableSlot.data}
                  onDrilldown={goFixedSourceDrilldown}
                />
              </ReportSlotFrame>
            </View>
          </If>

          <If when={reportsActiveTab() === "breakdown"}>
            <View testID="reports-breakdown-pane" class="gap-4">
              <ReportSlotFrame
                testID="category"
                loading={categorySlot.loading}
                error={categorySlot.error}
                onRetry={() => {
                  void categorySlot.retry();
                }}
              >
                <CategoryBreakdownPanel
                  shares={() => categorySlot.data().shares}
                  priorShares={() => categorySlot.data().priorShares}
                  categoryKind={categoryKind}
                  onCategoryKindChange={setCategoryKind}
                  drilledRootId={drilledRootId}
                  onDrillRoot={setDrilldown}
                  onDrillTransactions={goCategoryTransactions}
                  showPercent={showBarEndPercent}
                  onTogglePercent={() => {
                    setShowBarEndPercent(!showBarEndPercent());
                  }}
                />
              </ReportSlotFrame>

              <ReportSlotFrame
                testID="merchant"
                loading={merchantSlot.loading}
                error={merchantSlot.error}
                onRetry={() => {
                  void merchantSlot.retry();
                }}
              >
                <MerchantRankingPanel
                  report={merchantSlot.data}
                  topN={merchantTopN}
                  onTopNChange={setMerchantTopN}
                  onDrilldown={goMerchantTransactions}
                />
              </ReportSlotFrame>

              <ReportSlotFrame
                testID="account-flow"
                loading={accountFlowSlot.loading}
                error={accountFlowSlot.error}
                onRetry={() => {
                  void accountFlowSlot.retry();
                }}
              >
                <AccountFlowPanel
                  report={accountFlowSlot.data}
                  onDrilldown={goAccountFlowTransactions}
                />
              </ReportSlotFrame>

              <ReportSlotFrame
                testID="rhythm"
                loading={rhythmSlot.loading}
                error={rhythmSlot.error}
                onRetry={() => {
                  void rhythmSlot.retry();
                }}
              >
                <SpendingRhythmPanel
                  report={rhythmSlot.data}
                  topN={rhythmTopN}
                  weekdayMode={rhythmWeekdayMode}
                  onTopNChange={setRhythmTopN}
                  onWeekdayModeChange={setRhythmWeekdayMode}
                  onDrilldown={goTopExpenseTransactions}
                />
              </ReportSlotFrame>
            </View>
          </If>

          <If when={reportsActiveTab() === "balanceSheet"}>
            <BalanceSheetTab />
          </If>
        </View>
      </Scroll>
    </View>
  );
}
