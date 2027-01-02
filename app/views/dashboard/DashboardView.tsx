import { cleanup, locale, Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { t, type TranslationKey } from "nsh/i18n";
import { amountPrivacyEnabled, formatAmount, formatPercentValue } from "../../money";
import { chartPalette } from "../../components/plot";
import { defaultCurrency } from "../../state/appStore";
import { isFeatureClosed } from "../../state/featureToggles";
import { currencyByCode } from "../../state/referenceStore";
import { isMobileTier } from "../../state/responsive";
import { navigate } from "../../state/router";
import {
  DashboardCard,
  DrillLink,
  InfoTip,
  ProgressBar,
  SlotAlert,
  SlotSkeleton,
  StageBadge,
} from "./DashboardParts";
import { NetWorthMiniTrend } from "./NetWorthMiniTrend";
import { PortfolioStatsCards } from "./PortfolioStatsCards";
import {
  computeBudgetMetrics,
  computeFreedomBreakdown,
  computeFreedomNextMilestone,
  computeFreedomProgress,
  computeFreedomStage,
  computeMonthlyMetrics,
  computeNetWorthTrendDelta,
  computeYearTimeProgress,
  scheduledKindLabelKey,
  scheduledTabByKind,
  shortMonthDay,
} from "./dashboardHelpers";
import { createDashboardController } from "./useDashboardData";

export function DashboardView() {
  const controller = createDashboardController();
  const dispose = controller.start();
  cleanup(dispose);

  const masked = () => amountPrivacyEnabled();
  const range = () => controller.currentMonthRange();
  const overviewData = () => controller.overview.data();
  const sheetData = () => controller.sheet.data();
  const budgetData = () => controller.budget.data();
  const budgetItemsData = () => controller.budgetItems.data();
  const freedomData = () => controller.freedom.data();
  const scheduledData = () => controller.scheduled.data();
  const savingsData = () => controller.savings.data();

  const amountCurrency = () =>
    currencyByCode(
      overviewData()?.native_currency ?? freedomData()?.native_currency ?? defaultCurrency(),
    );
  const freedomCurrency = () =>
    freedomData() ? currencyByCode(freedomData()!.native_currency) : undefined;
  const scheduledCurrency = () =>
    scheduledData() ? currencyByCode(scheduledData()!.nativeCurrency) : undefined;
  const savingsCurrency = () =>
    savingsData()?.nativeCurrency
      ? currencyByCode(savingsData()!.nativeCurrency)
      : amountCurrency();

  const overviewCurrency = () =>
    overviewData() ? currencyByCode(overviewData()!.native_currency) : amountCurrency();
  const sheetCurrency = () =>
    sheetData() ? currencyByCode(sheetData()!.native_currency) : overviewCurrency();
  const trendDelta = () => computeNetWorthTrendDelta(controller.trend.data()?.points ?? []);
  const yearElapsedPercent = () => computeYearTimeProgress();
  const signedDeltaText = (cents: number, currency = amountCurrency()) => {
    const formatted = formatAmount(cents, currency);
    if (masked() || cents <= 0) return formatted;
    return `+${formatted}`;
  };
  const deltaTextClass = (cents: number, invert = false) => {
    if (masked() || cents === 0) return "text-muted-foreground";
    const positive = cents > 0;
    const good = invert ? !positive : positive;
    return good ? "text-success" : "text-destructive";
  };

  const monthlyLoaded = () => controller.monthly.data() !== null;
  const monthlyMetrics = () =>
    computeMonthlyMetrics(
      controller.monthly.data()?.month ?? null,
      controller.prevMonth.data()?.month ?? null,
    );
  const showMonthlyPrev = () => monthlyLoaded() && monthlyMetrics().hasPrevData && !masked();
  const monthlySavingsRate = () => {
    const m = monthlyMetrics();
    if (!monthlyLoaded() || m.incomeCents <= 0) return null;
    return Math.round((m.balanceCents / m.incomeCents) * 100);
  };

  const budgetMetrics = () => computeBudgetMetrics(budgetData(), masked());
  const freedomStage = () => computeFreedomStage(freedomData());
  const freedomProgress = () => computeFreedomProgress(freedomData(), masked());
  const freedomMilestone = () => computeFreedomNextMilestone(freedomData());
  const freedomBreakdown = () => computeFreedomBreakdown(freedomData());
  const freedomInfoLines = () => [
    t("dashboard.freedom.formula"),
    t("dashboard.freedom.numeratorBreakdown"),
    t("dashboard.freedom.denominatorBreakdown"),
    t("dashboard.freedom.extractionRate"),
  ];

  const monthlyTitle = () => {
    const parts = range().monthKey.split("-");
    const monthNum = Number(parts[1] ?? "1");
    const month = locale().startsWith("zh")
      ? `${monthNum}月`
      : new Intl.DateTimeFormat("en", { month: "short" }).format(
          new Date(range().year, monthNum - 1, 1),
        );
    return t("dashboard.titles.monthlyWithMonth", { month });
  };
  const budgetTitle = () => t("dashboard.titles.budgetWithYear", { year: range().year });

  const showDashboardContent = () =>
    controller.emptyLedgerResolved() && !controller.emptyLedgerIsEmpty();
  const savingsCardVisible = () => !isFeatureClosed("savingsGoals");

  return (
    <Scroll class="flex-1 min-h-0">
      <View
        testID="dashboard-view"
        class={isMobileTier() ? "w-full gap-4 pb-6" : "w-full gap-4 pb-6 pr-2"}
      >
        <If when={!controller.emptyLedgerResolved()}>
          <SlotSkeleton testID="dashboard-empty-ledger-skeleton" rows={3} />
        </If>

        <If when={controller.emptyLedgerResolved() && controller.emptyLedgerIsEmpty()}>
          <View
            testID="empty-ledger-guide"
            class="rounded-[12px] border border-border bg-card p-5 gap-3"
          >
            <Text class="text-[16px] font-semibold text-card-foreground">
              {t("dashboard.emptyGuide.title")}
            </Text>
            <Text class="text-[12px] text-muted-foreground">{t("dashboard.emptyGuide.hint")}</Text>
            <View class="flex-row flex-wrap items-center gap-3">
              <Button
                testID="empty-guide-create-account"
                class="h-9 px-4 rounded-[8px] bg-primary items-center justify-center hover:opacity-90"
                onPress={() => {
                  navigate("accounts");
                }}
              >
                <Text class="text-[13px] font-medium text-primary-foreground">
                  {t("dashboard.emptyGuide.createAccount")}
                </Text>
              </Button>
              <Button
                testID="empty-guide-create-transaction"
                class="h-9 px-4 rounded-[8px] border border-border bg-secondary items-center justify-center hover:bg-accent"
                onPress={() => {
                  navigate("transactions");
                }}
              >
                <Text class="text-[13px] font-medium text-secondary-foreground">
                  {t("dashboard.emptyGuide.createTransaction")}
                </Text>
              </Button>
            </View>
          </View>
        </If>

        <If when={showDashboardContent()}>
          <View class={isMobileTier() ? "gap-4" : "gap-3"}>
            <View class={`flex-row flex-wrap items-stretch ${isMobileTier() ? "gap-4" : "gap-3"}`}>
              <View class="flex-1 min-w-[260px]">
                <DashboardCard
                  testID="net-worth-card"
                  class="flex-1"
                  title={
                    <View class="flex-row flex-wrap items-center gap-1.5 min-w-0">
                      <Text class="text-[14px] font-semibold text-card-foreground">
                        {t("dashboard.netWorth.label")}
                      </Text>
                      <InfoTip
                        name="net-worth"
                        text={t("dashboard.netWorth.tooltip")}
                        ariaLabel={t("dashboard.netWorth.tooltipAria")}
                        testID="net-worth-info"
                      />
                      <If when={!masked() && trendDelta() !== null}>
                        <StageBadge
                          testID="net-worth-trend-delta"
                          tone={
                            trendDelta()!.deltaCents > 0
                              ? "success"
                              : trendDelta()!.deltaCents < 0
                                ? "error"
                                : "neutral"
                          }
                          label={t("dashboard.netWorthCard.trendDelta", {
                            delta:
                              trendDelta()!.percent !== null
                                ? `${trendDelta()!.percent! > 0 ? "+" : ""}${trendDelta()!.percent}%`
                                : signedDeltaText(trendDelta()!.deltaCents, overviewCurrency()),
                          })}
                        />
                      </If>
                    </View>
                  }
                  extra={
                    <DrillLink
                      testID="net-worth-view-accounts"
                      label={t("dashboard.drill.viewAccounts")}
                      onPress={() => {
                        navigate("accounts");
                      }}
                    />
                  }
                >
                  <If when={controller.overview.error() !== null}>
                    <SlotAlert
                      message={controller.overview.error() ?? ""}
                      onRetry={() => {
                        void controller.overview.refresh();
                      }}
                      retryTestID="net-worth-overview-retry"
                    />
                  </If>

                  <If when={controller.overview.loading() && overviewData() === null}>
                    <SlotSkeleton testID="net-worth-skeleton" rows={2} />
                  </If>

                  <If when={overviewData() !== null}>
                    <View class="gap-1.5">
                      <Text
                        testID="net-worth-value"
                        class={`text-[28px] font-bold tabular-nums ${
                          !masked() && overviewData()!.net_worth_cents < 0
                            ? "text-destructive"
                            : "text-card-foreground"
                        }`}
                      >
                        {formatAmount(overviewData()!.net_worth_cents, overviewCurrency())}
                      </Text>
                      <View
                        testID="net-worth-legs"
                        class="flex-row flex-wrap items-center gap-x-4 gap-y-1"
                      >
                        <View class="flex-row items-center gap-1.5">
                          <View
                            class={`w-1.5 h-1.5 rounded-full ${masked() ? "bg-muted-foreground/40" : ""}`}
                            style={
                              masked() ? undefined : { backgroundColor: chartPalette().income }
                            }
                          />
                          <Text class="text-[12px] text-muted-foreground">
                            {t("reports.netWorthTrend.accounts")}
                          </Text>
                          <Text
                            class={`text-[12px] font-medium tabular-nums ${
                              masked() ? "text-muted-foreground" : "text-card-foreground"
                            }`}
                          >
                            {formatAmount(
                              overviewData()!.accounts_balance_cents,
                              overviewCurrency(),
                            )}
                          </Text>
                        </View>
                        <View class="flex-row items-center gap-1.5">
                          <View
                            class={`w-1.5 h-1.5 rounded-full ${masked() ? "bg-muted-foreground/40" : ""}`}
                            style={
                              masked() ? undefined : { backgroundColor: chartPalette().transfer }
                            }
                          />
                          <Text class="text-[12px] text-muted-foreground">
                            {t("reports.netWorthTrend.holdings")}
                          </Text>
                          <Text
                            class={`text-[12px] font-medium tabular-nums ${
                              masked() ? "text-muted-foreground" : "text-card-foreground"
                            }`}
                          >
                            {formatAmount(
                              overviewData()!.holdings_market_value_cents,
                              overviewCurrency(),
                            )}
                          </Text>
                        </View>
                        <View class="flex-row items-center gap-1.5">
                          <View
                            class={`w-1.5 h-1.5 rounded-full ${masked() ? "bg-muted-foreground/40" : ""}`}
                            style={
                              masked() ? undefined : { backgroundColor: chartPalette().expense }
                            }
                          />
                          <Text class="text-[12px] text-muted-foreground">
                            {t("reports.netWorthTrend.physicalAssets")}
                          </Text>
                          <Text
                            class={`text-[12px] font-medium tabular-nums ${
                              masked() ? "text-muted-foreground" : "text-card-foreground"
                            }`}
                          >
                            {formatAmount(
                              overviewData()!.physical_assets_value_cents,
                              overviewCurrency(),
                            )}
                          </Text>
                        </View>
                      </View>
                    </View>
                  </If>

                  <If when={sheetData() !== null}>
                    <View
                      testID="net-worth-composition"
                      class="flex-row flex-wrap gap-8 border-t border-border/60 pt-2"
                    >
                      <View class="gap-0.5">
                        <Text class="text-[12px] text-muted-foreground">
                          {t("dashboard.netWorthCard.totalAssets")}
                        </Text>
                        <Text
                          testID="net-worth-total-assets"
                          class="text-[20px] font-semibold tabular-nums text-card-foreground"
                        >
                          {formatAmount(sheetData()!.total_assets_cents, sheetCurrency())}
                        </Text>
                      </View>
                      <View class="gap-0.5">
                        <Text class="text-[12px] text-muted-foreground">
                          {t("dashboard.netWorthCard.totalLiabilities")}
                        </Text>
                        <Text
                          testID="net-worth-total-liabilities"
                          class={`text-[20px] font-semibold tabular-nums ${
                            !masked() && sheetData()!.total_liabilities_cents > 0
                              ? "text-destructive"
                              : "text-card-foreground"
                          }`}
                        >
                          {formatAmount(sheetData()!.total_liabilities_cents, sheetCurrency())}
                        </Text>
                      </View>
                    </View>
                  </If>

                  <If when={controller.overview.error() === null}>
                    <NetWorthMiniTrend
                      report={controller.trend.data}
                      loading={controller.trend.loading}
                      error={controller.trend.error}
                      onRetry={() => {
                        void controller.trend.refresh();
                      }}
                    />
                  </If>
                </DashboardCard>
              </View>

              <View class={`flex-1 min-w-[260px] ${isMobileTier() ? "gap-4" : "gap-3"}`}>
                <DashboardCard
                  testID="monthly-card"
                  class="flex-1"
                  bodyClass="flex-1 justify-center"
                  title={
                    <View class="flex-row flex-wrap items-center gap-1.5 min-w-0">
                      <Text
                        testID="monthly-card-title"
                        class="text-[14px] font-semibold text-card-foreground"
                      >
                        {monthlyTitle()}
                      </Text>
                      <InfoTip
                        name="monthly"
                        text={t("dashboard.monthly.noteTip")}
                        ariaLabel={t("dashboard.monthly.noteTipAria")}
                        testID="monthly-info"
                      />
                      <If when={!masked() && monthlySavingsRate() !== null}>
                        <StageBadge
                          testID="monthly-savings-rate-badge"
                          tone={
                            monthlySavingsRate()! > 0
                              ? "success"
                              : monthlySavingsRate()! < 0
                                ? "error"
                                : "neutral"
                          }
                          label={t("dashboard.monthly.savingsRate", {
                            rate: formatPercentValue(monthlySavingsRate()!),
                          })}
                        />
                      </If>
                    </View>
                  }
                  extra={
                    <DrillLink
                      testID="monthly-view-transactions"
                      label={t("dashboard.drill.viewTransactions")}
                      onPress={() => {
                        const current = range();
                        navigate("transactions", {
                          dateFrom: current.dateFrom,
                          dateTo: current.dateTo,
                        });
                      }}
                    />
                  }
                >
                  <If when={controller.monthly.loading() && !monthlyLoaded()}>
                    <SlotSkeleton testID="monthly-skeleton" rows={3} />
                  </If>

                  <If when={controller.monthly.error() !== null}>
                    <SlotAlert
                      message={controller.monthly.error() ?? ""}
                      onRetry={() => {
                        void controller.monthly.refresh();
                      }}
                      retryTestID="monthly-retry"
                    />
                  </If>

                  <View class="flex-row flex-wrap gap-4">
                    <View class="flex-1 min-w-[112px] gap-1">
                      <View class="min-h-[20px] flex-row items-center gap-1">
                        <Text class="text-[12px] text-muted-foreground">
                          {t("dashboard.monthly.income")}
                        </Text>
                      </View>
                      <Text
                        testID="monthly-income-value"
                        class={`text-[20px] font-semibold tabular-nums ${
                          !masked() && monthlyLoaded() && monthlyMetrics().incomeCents > 0
                            ? "text-success"
                            : "text-card-foreground"
                        }`}
                      >
                        {monthlyLoaded()
                          ? formatAmount(monthlyMetrics().incomeCents, amountCurrency())
                          : "—"}
                      </Text>
                      <If when={showMonthlyPrev()}>
                        <Text
                          testID="monthly-income-vs-prev"
                          class={`text-[12px] tabular-nums ${deltaTextClass(monthlyMetrics().incomeDeltaCents)}`}
                        >
                          {t("dashboard.monthlyPrev.vsPrevMonth", {
                            amount: signedDeltaText(
                              monthlyMetrics().incomeDeltaCents,
                              amountCurrency(),
                            ),
                          })}
                        </Text>
                      </If>
                    </View>

                    <View class="flex-1 min-w-[112px] gap-1">
                      <View class="min-h-[20px] flex-row items-center gap-1">
                        <Text class="text-[12px] text-muted-foreground">
                          {t("dashboard.monthly.netExpense")}
                        </Text>
                      </View>
                      <Text
                        testID="monthly-net-expense-value"
                        class={`text-[20px] font-semibold tabular-nums ${
                          !masked() && monthlyLoaded() && monthlyMetrics().netExpenseCents > 0
                            ? "text-destructive"
                            : "text-card-foreground"
                        }`}
                      >
                        {monthlyLoaded()
                          ? formatAmount(monthlyMetrics().netExpenseCents, amountCurrency())
                          : "—"}
                      </Text>
                      <If when={showMonthlyPrev()}>
                        <Text
                          testID="monthly-net-expense-vs-prev"
                          class={`text-[12px] tabular-nums ${deltaTextClass(monthlyMetrics().netExpenseDeltaCents, true)}`}
                        >
                          {t("dashboard.monthlyPrev.vsPrevMonth", {
                            amount: signedDeltaText(
                              monthlyMetrics().netExpenseDeltaCents,
                              amountCurrency(),
                            ),
                          })}
                        </Text>
                      </If>
                    </View>

                    <View class="flex-1 min-w-[112px] gap-1">
                      <View class="min-h-[20px] flex-row items-center gap-1">
                        <Text class="text-[12px] text-muted-foreground">
                          {t("dashboard.monthly.net")}
                        </Text>
                      </View>
                      <Text
                        testID="monthly-net-value"
                        class={`text-[20px] font-bold tabular-nums ${
                          !masked() && monthlyLoaded()
                            ? monthlyMetrics().balanceCents > 0
                              ? "text-success"
                              : monthlyMetrics().balanceCents < 0
                                ? "text-destructive"
                                : "text-card-foreground"
                            : "text-card-foreground"
                        }`}
                      >
                        {monthlyLoaded()
                          ? formatAmount(monthlyMetrics().balanceCents, amountCurrency())
                          : "—"}
                      </Text>
                      <If when={showMonthlyPrev()}>
                        <Text
                          testID="monthly-net-vs-prev"
                          class={`text-[12px] tabular-nums ${deltaTextClass(monthlyMetrics().balanceDeltaCents)}`}
                        >
                          {t("dashboard.monthlyPrev.vsPrevMonth", {
                            amount: signedDeltaText(
                              monthlyMetrics().balanceDeltaCents,
                              amountCurrency(),
                            ),
                          })}
                        </Text>
                      </If>
                    </View>
                  </View>
                </DashboardCard>

                <DashboardCard
                  testID="investment-overview-card"
                  class="flex-1"
                  bodyClass="flex-1 justify-center"
                  title={
                    <View class="flex-row flex-wrap items-center gap-1.5 min-w-0">
                      <Text class="text-[14px] font-semibold text-card-foreground">
                        {t("dashboard.investment.title")}
                      </Text>
                      <If when={controller.portfolio.rows().length > 0}>
                        <StageBadge
                          testID="investment-count-badge"
                          tone="neutral"
                          label={t("dashboard.investment.holdingCount", {
                            count: controller.portfolio.rows().length,
                          })}
                        />
                      </If>
                    </View>
                  }
                  extra={
                    <DrillLink
                      testID="investment-view-investments"
                      label={t("dashboard.drill.viewInvestments")}
                      onPress={() => {
                        navigate("investments");
                      }}
                    />
                  }
                >
                  <If
                    when={
                      controller.portfolio.loading() && controller.portfolio.rows().length === 0
                    }
                  >
                    <SlotSkeleton testID="investment-skeleton" rows={2} />
                  </If>

                  <If when={controller.portfolio.error() !== null}>
                    <SlotAlert
                      message={controller.portfolio.error() ?? ""}
                      onRetry={() => {
                        void controller.portfolio.refresh();
                      }}
                      retryTestID="investment-retry"
                    />
                  </If>

                  <If
                    when={controller.portfolio.rows().length > 0}
                    else={
                      <If
                        when={
                          !controller.portfolio.loading() && controller.portfolio.error() === null
                        }
                      >
                        <Text
                          testID="investment-empty"
                          class="text-[12px] text-muted-foreground py-2"
                        >
                          {t("dashboard.investment.empty")}
                        </Text>
                      </If>
                    }
                  >
                    <PortfolioStatsCards
                      testIdPrefix="dashboard-total-"
                      marketValue={controller.portfolio.marketValue}
                      unrealizedPnl={controller.portfolio.unrealizedPnl}
                      cumulativePnl={controller.portfolio.cumulativePnl}
                      nativeCurrency={controller.portfolio.nativeCurrency}
                      fallbackCurrency={() => overviewData()?.native_currency ?? defaultCurrency()}
                      onRetry={() => {
                        void controller.portfolio.refresh();
                      }}
                    />
                  </If>
                </DashboardCard>
              </View>
            </View>

            <View class={`flex-row flex-wrap items-stretch ${isMobileTier() ? "gap-4" : "gap-3"}`}>
              <DashboardCard
                testID="dashboard-budget-card"
                class="flex-1 min-w-[260px]"
                title={
                  <View class="flex-row flex-wrap items-center gap-1.5 min-w-0">
                    <Text class="text-[14px] font-semibold text-card-foreground">
                      {budgetTitle()}
                    </Text>
                    <InfoTip
                      name="dashboard-budget"
                      text={t("budget.summary.note")}
                      ariaLabel={t("dashboard.budgetGuide.noteTipAria")}
                      testID="dashboard-budget-info"
                    />
                    <If
                      when={
                        !masked() && budgetItemsData() !== null && budgetItemsData()!.overCount > 0
                      }
                    >
                      <StageBadge
                        testID="dashboard-budget-over-badge"
                        tone="error"
                        label={t("dashboard.budgetGuide.overBadge", {
                          count: budgetItemsData()!.overCount,
                        })}
                      />
                    </If>
                    <If
                      when={
                        !masked() &&
                        budgetItemsData() !== null &&
                        budgetItemsData()!.warningCount > 0
                      }
                    >
                      <StageBadge
                        testID="dashboard-budget-warning-badge"
                        tone="warning"
                        label={t("dashboard.budgetGuide.warningBadge", {
                          count: budgetItemsData()!.warningCount,
                        })}
                      />
                    </If>
                  </View>
                }
                extra={
                  <>
                    <If
                      when={
                        budgetData() !== null &&
                        budgetData()!.annual_budget_total_cents > 0 &&
                        !masked()
                      }
                    >
                      <StageBadge
                        testID="dashboard-budget-stage"
                        tone={budgetData()!.over_budget ? "error" : "success"}
                        label={
                          budgetData()!.over_budget
                            ? t("budget.summary.over")
                            : t("budget.summary.normal")
                        }
                      />
                    </If>
                    <DrillLink
                      testID="dashboard-budget-link"
                      label={t("dashboard.drill.viewBudget")}
                      onPress={() => {
                        navigate("budget");
                      }}
                    />
                  </>
                }
              >
                <If when={controller.budget.loading() && budgetData() === null}>
                  <SlotSkeleton testID="dashboard-budget-skeleton" rows={3} />
                </If>

                <If when={controller.budget.error() !== null}>
                  <SlotAlert
                    message={controller.budget.error() ?? ""}
                    onRetry={() => {
                      void controller.budget.refresh();
                    }}
                    retryTestID="dashboard-budget-retry"
                  />
                </If>

                <If when={budgetMetrics().isZero && !controller.budget.loading()}>
                  <View testID="dashboard-budget-empty" class="gap-2.5 py-1 items-start">
                    <Text class="text-[12px] text-muted-foreground">
                      {t("dashboard.budgetGuide.hint")}
                    </Text>
                    <Button
                      testID="dashboard-budget-empty-setup"
                      class="h-8 px-3 rounded-[6px] bg-primary items-center justify-center hover:opacity-90"
                      onPress={() => {
                        navigate("budget");
                      }}
                    >
                      <Text class="text-[12px] font-medium text-primary-foreground">
                        {t("dashboard.freedom.goSetupBudget")}
                      </Text>
                    </Button>
                  </View>
                </If>

                <If when={budgetData() !== null && !budgetMetrics().isZero}>
                  <View class="gap-2">
                    <View
                      testID="dashboard-budget-numbers"
                      class="flex-row flex-wrap items-end gap-x-6 gap-y-2"
                    >
                      <View class="flex-row items-end gap-6 shrink-0">
                        <View class="gap-0.5">
                          <Text class="text-[12px] text-muted-foreground">
                            {t("budget.summary.spent")}
                          </Text>
                          <Text
                            testID="dashboard-budget-spent"
                            class={`text-[20px] font-semibold tabular-nums ${
                              !masked() && budgetData()!.over_budget
                                ? "text-destructive"
                                : "text-card-foreground"
                            }`}
                          >
                            {formatAmount(budgetData()!.spent_cents, amountCurrency())}
                          </Text>
                        </View>
                        <View class="gap-0.5">
                          <Text class="text-[12px] text-muted-foreground">
                            {t("budget.summary.annualTotal")}
                          </Text>
                          <Text
                            testID="dashboard-budget-total"
                            class="text-[20px] font-semibold tabular-nums text-card-foreground"
                          >
                            {formatAmount(
                              budgetData()!.annual_budget_total_cents,
                              amountCurrency(),
                            )}
                          </Text>
                        </View>
                      </View>

                      <View class="flex-1 min-w-[160px] gap-1.5 pb-1">
                        <View class="flex-row items-center justify-between gap-2 min-w-0">
                          <If when={!masked()} else={<View class="flex-1" />}>
                            <View class="flex-row items-center gap-1 min-w-0 flex-1">
                              <Text
                                testID="dashboard-budget-remaining"
                                class={`text-[11px] tabular-nums shrink-0 ${
                                  budgetData()!.over_budget
                                    ? "text-destructive"
                                    : "text-muted-foreground"
                                }`}
                              >
                                {budgetData()!.over_budget
                                  ? t("budget.summary.overBy", {
                                      amount: formatAmount(
                                        budgetMetrics().overByCents,
                                        amountCurrency(),
                                      ),
                                    })
                                  : t("budget.summary.remaining", {
                                      amount: formatAmount(
                                        budgetMetrics().remainingCents,
                                        amountCurrency(),
                                      ),
                                    })}
                              </Text>
                              <Text
                                testID="dashboard-budget-year-elapsed"
                                class="text-[11px] tabular-nums text-muted-foreground truncate"
                              >
                                {`· ${t("dashboard.budgetGuide.yearElapsed", {
                                  percent: formatPercentValue(yearElapsedPercent()),
                                })}`}
                              </Text>
                            </View>
                          </If>
                          <Text
                            testID="dashboard-budget-percentage"
                            class={`text-[12px] font-medium tabular-nums shrink-0 ${
                              masked()
                                ? "text-muted-foreground"
                                : budgetData()!.over_budget
                                  ? "text-destructive"
                                  : "text-primary"
                            }`}
                          >
                            {formatPercentValue(budgetMetrics().rawPercentage)}
                          </Text>
                        </View>
                        <View class="flex-row items-center">
                          <ProgressBar
                            testID="dashboard-budget-progress"
                            percentage={budgetMetrics().barPercentage}
                            danger={budgetData()!.over_budget}
                          />
                        </View>
                      </View>
                    </View>

                    <If when={budgetItemsData() !== null && budgetItemsData()!.items.length > 0}>
                      <View
                        testID="dashboard-budget-highlights"
                        class="border-t border-border/60 pt-2 gap-1.5"
                      >
                        <Text class="text-[12px] font-medium text-muted-foreground">
                          {t("dashboard.budgetGuide.highlightTitle")}
                        </Text>
                        <View class="gap-1">
                          <Each of={budgetItemsData()!.items.slice(0, 2)} key={(item) => item.id}>
                            {(row) => {
                              const item = row();
                              const clamped = masked()
                                ? 0
                                : Math.max(0, Math.min(100, item.percent));
                              const barClass = masked()
                                ? "bg-border"
                                : item.tone === "over"
                                  ? "bg-destructive"
                                  : item.tone === "warning"
                                    ? "bg-warning"
                                    : "bg-primary";
                              const statusClass = masked()
                                ? "text-muted-foreground"
                                : item.tone === "over"
                                  ? "text-destructive font-medium"
                                  : item.tone === "warning"
                                    ? "text-warning font-medium"
                                    : "text-muted-foreground";
                              const statusLabel =
                                item.tone === "over"
                                  ? t("dashboard.budgetGuide.statusOver")
                                  : item.tone === "warning"
                                    ? t("dashboard.budgetGuide.statusWarning")
                                    : t("dashboard.budgetGuide.statusNormal");
                              const periodLabel =
                                item.period === "yearly"
                                  ? t("dashboard.budgetGuide.periodYearly")
                                  : t("dashboard.budgetGuide.periodMonthly");
                              const deltaLabel = item.overBudget
                                ? t("budget.summary.overBy", {
                                    amount: formatAmount(item.overByCents, amountCurrency()),
                                  })
                                : t("budget.summary.remaining", {
                                    amount: formatAmount(item.remainingCents, amountCurrency()),
                                  });
                              return (
                                <Button
                                  testID={`dashboard-budget-item-${item.id}`}
                                  class={`w-full flex-row items-center gap-2.5 px-2.5 rounded-[8px] border border-transparent hover:bg-accent ${
                                    isMobileTier() ? "min-h-[48px] py-2" : "py-1.5"
                                  } ${
                                    !masked() && item.tone === "over"
                                      ? "bg-destructive/5"
                                      : !masked() && item.tone === "warning"
                                        ? "bg-warning/5"
                                        : "bg-secondary/35"
                                  }`}
                                  onPress={() => {
                                    navigate("budget");
                                  }}
                                >
                                  <View class={`w-[3px] self-stretch rounded-full ${barClass}`} />
                                  <View class="flex-1 min-w-0 gap-1">
                                    <View class="flex-row items-center gap-2 min-w-0">
                                      <Text class="flex-1 min-w-0 text-left text-[13px] font-medium text-card-foreground truncate">
                                        {item.categoryName}
                                      </Text>
                                      <If when={!masked()}>
                                        <Text
                                          class={`text-[11px] tabular-nums shrink-0 ${statusClass}`}
                                        >
                                          {statusLabel}
                                        </Text>
                                      </If>
                                      <Text
                                        class={`text-[13px] font-semibold tabular-nums shrink-0 ${
                                          !masked() && item.tone === "over"
                                            ? "text-destructive"
                                            : "text-card-foreground"
                                        }`}
                                      >
                                        {formatPercentValue(item.percent)}
                                      </Text>
                                    </View>
                                    <View class="flex-row items-center gap-2 min-w-0">
                                      <View class="flex-1 min-w-[48px] h-1.5 rounded-full bg-secondary overflow-hidden">
                                        <View
                                          class={`h-full rounded-full ${barClass}`}
                                          style={{ width: `${clamped}%` }}
                                        />
                                      </View>
                                      <Text
                                        class={`text-[11px] tabular-nums shrink-0 ${
                                          !masked() && item.overBudget
                                            ? "text-destructive"
                                            : "text-muted-foreground"
                                        }`}
                                      >
                                        {`${periodLabel} · ${deltaLabel}`}
                                      </Text>
                                    </View>
                                  </View>
                                  <Text class="shrink-0 text-[14px] text-muted-foreground pb-[1px]">
                                    ›
                                  </Text>
                                </Button>
                              );
                            }}
                          </Each>
                        </View>
                        <If when={budgetItemsData()!.items.length > 2}>
                          <Button
                            testID="dashboard-budget-more"
                            class="self-start px-2 py-0.5 rounded-[6px] hover:bg-accent"
                            onPress={() => {
                              navigate("budget");
                            }}
                          >
                            <Text class="text-[12px] font-medium text-primary">
                              {t("dashboard.budgetGuide.moreBudgets", {
                                count: budgetItemsData()!.items.length - 2,
                              })}
                            </Text>
                          </Button>
                        </If>
                      </View>
                    </If>
                  </View>
                </If>
              </DashboardCard>

              <DashboardCard
                testID="financial-freedom-card"
                class="flex-1 min-w-[260px]"
                title={
                  <>
                    <Text class="text-[14px] font-semibold text-card-foreground">
                      {t("dashboard.freedom.title")}
                    </Text>
                    <InfoTip
                      name="financial-freedom"
                      lines={freedomInfoLines()}
                      ariaLabel={t("dashboard.freedom.tooltipAria")}
                      testID="financial-freedom-info"
                    />
                  </>
                }
                extra={
                  <If
                    when={
                      freedomData() !== null &&
                      freedomData()!.denominator_cents !== 0 &&
                      freedomStage() !== null &&
                      !masked()
                    }
                  >
                    <StageBadge
                      testID="financial-freedom-stage"
                      tone={freedomStage()!.tone}
                      label={t(freedomStage()!.labelKey as TranslationKey)}
                    />
                  </If>
                }
              >
                <If when={controller.freedom.loading() && freedomData() === null}>
                  <SlotSkeleton testID="financial-freedom-skeleton" rows={3} />
                </If>

                <If when={controller.freedom.error() !== null}>
                  <SlotAlert
                    message={controller.freedom.error() ?? ""}
                    onRetry={() => {
                      void controller.freedom.refresh();
                    }}
                    retryTestID="financial-freedom-retry"
                  />
                </If>

                <If when={freedomData() !== null && freedomData()!.denominator_cents === 0}>
                  <Text
                    testID="financial-freedom-zero-hint"
                    class="text-[12px] text-muted-foreground py-1"
                  >
                    {t("dashboard.freedom.zeroDenominator")}
                  </Text>
                </If>

                <If
                  when={
                    freedomData() !== null &&
                    freedomData()!.denominator_cents !== 0 &&
                    freedomStage() !== null
                  }
                >
                  <View class="gap-2">
                    <View class="gap-1.5">
                      <View class="flex-row flex-wrap items-baseline justify-between gap-2">
                        <Text
                          testID="financial-freedom-ratio"
                          class={`text-[28px] font-bold tabular-nums ${
                            !masked() ? "text-primary" : "text-card-foreground"
                          }`}
                        >
                          {formatPercentValue(freedomData()!.ratio)}
                        </Text>
                        <If when={!masked()}>
                          <View class="flex-row flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            <Text
                              testID="financial-freedom-coverage"
                              class="text-[12px] tabular-nums text-muted-foreground"
                            >
                              {t("dashboard.freedom.coverageYears", {
                                years: freedomData()!.coverage_years,
                              })}
                            </Text>
                            <If when={freedomBreakdown() !== null}>
                              <Text
                                testID="financial-freedom-target-assets"
                                class="text-[12px] tabular-nums text-muted-foreground"
                              >
                                {`· ${t("dashboard.freedom.targetAssetsLabel", {
                                  amount: formatAmount(
                                    freedomBreakdown()!.targetAssetsCents,
                                    freedomCurrency(),
                                  ),
                                })}`}
                              </Text>
                            </If>
                          </View>
                        </If>
                      </View>

                      <View class="gap-1">
                        <View class="relative justify-center">
                          <ProgressBar
                            testID="financial-freedom-progress"
                            percentage={freedomProgress()}
                          />
                          <If when={!masked()}>
                            <View class="absolute left-0 right-0 flex-row items-center pointer-events-none">
                              <View class="flex-[3]" />
                              <View class="w-[1.5px] h-3 rounded-full bg-card-foreground/60" />
                              <View class="flex-[7]" />
                            </View>
                          </If>
                        </View>
                        <View class="flex-row items-center">
                          <View class="flex-[3]">
                            <Text class="text-[10px] tabular-nums text-muted-foreground">0%</Text>
                          </View>
                          <View class="flex-[7] flex-row items-center justify-between gap-2">
                            <Text class="text-[10px] tabular-nums text-muted-foreground">
                              {t("dashboard.freedom.markerApproaching")}
                            </Text>
                            <Text class="text-[10px] tabular-nums text-muted-foreground">
                              {t("dashboard.freedom.markerFree")}
                            </Text>
                          </View>
                        </View>
                      </View>
                    </View>

                    <If when={freedomBreakdown() !== null}>
                      <View class="border-t border-border/60 pt-2 gap-1.5">
                        <View class="w-full flex-row items-center gap-2.5 px-2.5 py-1.5 rounded-[8px] bg-secondary/35">
                          <View
                            class={`w-[3px] self-stretch rounded-full ${
                              masked()
                                ? "bg-border"
                                : freedomData()!.ratio >= 100
                                  ? "bg-success"
                                  : "bg-primary"
                            }`}
                          />
                          <View class="flex-1 min-w-0 gap-0.5">
                            <View class="flex-row items-center justify-between gap-2 min-w-0">
                              <Text class="text-[12px] text-muted-foreground">
                                {t("dashboard.freedom.numeratorShort")}
                              </Text>
                              <If when={!masked()}>
                                <If when={freedomMilestone() !== null}>
                                  <Text
                                    testID="financial-freedom-gap"
                                    class="text-[11px] tabular-nums text-muted-foreground truncate"
                                  >
                                    {t("dashboard.freedom.nextMilestoneGap", {
                                      stage: t(freedomMilestone()!.labelKey as TranslationKey),
                                      ratio: freedomMilestone()!.targetRatio,
                                      amount: formatAmount(
                                        freedomMilestone()!.gapAssetsCents,
                                        freedomCurrency(),
                                      ),
                                    })}
                                  </Text>
                                </If>
                                <If
                                  when={freedomMilestone() === null && freedomData()!.ratio >= 100}
                                >
                                  <Text
                                    testID="financial-freedom-achieved-note"
                                    class="text-[11px] font-medium tabular-nums text-success truncate"
                                  >
                                    {t("dashboard.freedom.surplusAssets", {
                                      amount: formatAmount(
                                        freedomBreakdown()!.surplusAssetsCents,
                                        freedomCurrency(),
                                      ),
                                    })}
                                  </Text>
                                </If>
                              </If>
                            </View>
                            <View class="flex-row items-baseline gap-1.5 min-w-0">
                              <Text
                                testID="financial-freedom-numerator"
                                class="text-[15px] font-semibold tabular-nums text-card-foreground"
                              >
                                {formatAmount(freedomData()!.numerator_cents, freedomCurrency())}
                              </Text>
                              <If when={!masked()}>
                                <Text class="text-[12px] tabular-nums text-muted-foreground truncate">
                                  {`/ ${formatAmount(
                                    freedomBreakdown()!.targetAssetsCents,
                                    freedomCurrency(),
                                  )}`}
                                </Text>
                              </If>
                            </View>
                          </View>
                        </View>

                        <View class="w-full flex-row items-center gap-2.5 px-2.5 py-1.5 rounded-[8px] bg-secondary/35">
                          <View
                            class={`w-[3px] self-stretch rounded-full ${
                              masked()
                                ? "bg-border"
                                : freedomData()!.ratio >= 100
                                  ? "bg-success"
                                  : "bg-primary"
                            }`}
                          />
                          <View class="flex-1 min-w-0 gap-0.5">
                            <View class="flex-row items-center justify-between gap-2 min-w-0">
                              <Text class="text-[12px] text-muted-foreground">
                                {t("dashboard.freedom.passiveMonthlyTitle")}
                              </Text>
                              <If when={!masked()}>
                                <Text
                                  testID="financial-freedom-denominator"
                                  class="text-[11px] tabular-nums text-muted-foreground truncate"
                                >
                                  {t("dashboard.freedom.monthlyBudgetLabel", {
                                    amount: formatAmount(
                                      freedomBreakdown()!.budgetMonthlyCents,
                                      freedomCurrency(),
                                    ),
                                  })}
                                </Text>
                              </If>
                            </View>
                            <View class="flex-row items-baseline gap-1.5 min-w-0">
                              <Text
                                testID="financial-freedom-passive-monthly"
                                class={`text-[15px] font-semibold tabular-nums ${
                                  !masked() && freedomData()!.ratio >= 100
                                    ? "text-success"
                                    : "text-card-foreground"
                                }`}
                              >
                                {formatAmount(
                                  freedomBreakdown()!.passiveMonthlyCents,
                                  freedomCurrency(),
                                )}
                              </Text>
                              <If when={!masked()}>
                                <Text class="text-[11px] text-muted-foreground">
                                  {t("dashboard.freedom.perMonthSuffix")}
                                </Text>
                                <If when={freedomBreakdown()!.monthlyGapCents > 0}>
                                  <Text class="text-[11px] tabular-nums text-muted-foreground truncate">
                                    {`· ${t("dashboard.freedom.monthlyGap", {
                                      amount: formatAmount(
                                        freedomBreakdown()!.monthlyGapCents,
                                        freedomCurrency(),
                                      ),
                                    })}`}
                                  </Text>
                                </If>
                              </If>
                            </View>
                          </View>
                        </View>
                      </View>
                    </If>
                  </View>
                </If>
              </DashboardCard>
            </View>

            <View class={`flex-row flex-wrap items-stretch ${isMobileTier() ? "gap-4" : "gap-3"}`}>
              <DashboardCard
                testID="dashboard-scheduled-card"
                class="flex-1 min-w-[260px]"
                title={
                  <View class="flex-row flex-wrap items-center gap-1.5 min-w-0">
                    <Text class="text-[14px] font-semibold text-card-foreground">
                      {t("dashboard.scheduledReminders.title")}
                    </Text>
                    <If
                      when={
                        controller.scheduled.error() === null &&
                        scheduledData() !== null &&
                        scheduledData()!.activeCount > 0
                      }
                    >
                      <StageBadge
                        testID="dashboard-scheduled-active-badge"
                        tone="neutral"
                        label={t("dashboard.scheduledReminders.activeBadge", {
                          count: scheduledData()!.activeCount,
                        })}
                      />
                    </If>
                    <If
                      when={
                        controller.scheduled.error() === null &&
                        scheduledData() !== null &&
                        scheduledData()!.failedCount > 0
                      }
                    >
                      <StageBadge
                        testID="dashboard-scheduled-failed-badge"
                        tone="error"
                        label={t("dashboard.scheduledReminders.failedCount", {
                          count: scheduledData()!.failedCount,
                        })}
                      />
                    </If>
                  </View>
                }
                extra={
                  <DrillLink
                    testID="dashboard-scheduled-link"
                    label={t("dashboard.scheduledReminders.viewPlans")}
                    onPress={() => {
                      navigate(scheduledData()?.defaultTab ?? "subscriptions");
                    }}
                  />
                }
              >
                <If when={controller.scheduled.loading() && scheduledData() === null}>
                  <SlotSkeleton testID="dashboard-scheduled-skeleton" rows={3} />
                </If>

                <If when={controller.scheduled.error() !== null}>
                  <SlotAlert
                    message={controller.scheduled.error() ?? ""}
                    onRetry={() => {
                      void controller.scheduled.refresh();
                    }}
                    retryTestID="dashboard-scheduled-retry"
                  />
                </If>

                <If
                  when={
                    controller.scheduled.error() === null &&
                    scheduledData() !== null &&
                    scheduledData()!.activeCount > 0
                  }
                  else={
                    <If
                      when={
                        !controller.scheduled.loading() && controller.scheduled.error() === null
                      }
                    >
                      <Text
                        testID="dashboard-scheduled-empty"
                        class="text-[12px] text-muted-foreground py-2"
                      >
                        {t("dashboard.scheduledReminders.empty")}
                      </Text>
                    </If>
                  }
                >
                  <View class="gap-3">
                    <View class="gap-2">
                      <If when={scheduledData()!.hasActiveSubscriptions}>
                        <View class="flex-row flex-wrap gap-x-8 gap-y-2">
                          <View class="gap-0.5">
                            <Text class="text-[12px] text-muted-foreground">
                              {t("dashboard.scheduledReminders.projectedMonth")}
                            </Text>
                            <Text
                              testID="dashboard-scheduled-projected"
                              class="text-[20px] font-semibold tabular-nums text-card-foreground"
                            >
                              {formatAmount(
                                scheduledData()!.projectedMonthCents,
                                scheduledCurrency(),
                              )}
                            </Text>
                          </View>
                          <View class="gap-0.5">
                            <Text class="text-[12px] text-muted-foreground">
                              {t("dashboard.scheduledReminders.thisMonthPaid")}
                            </Text>
                            <Text
                              testID="dashboard-scheduled-this-month"
                              class="text-[20px] font-semibold tabular-nums text-card-foreground"
                            >
                              {formatAmount(scheduledData()!.thisMonthCents, scheduledCurrency())}
                            </Text>
                          </View>
                        </View>
                      </If>

                      <If when={scheduledData()!.breakdown.length > 0}>
                        <Text
                          testID="dashboard-scheduled-breakdown"
                          class="text-[12px] tabular-nums text-muted-foreground"
                        >
                          {scheduledData()!
                            .breakdown.map(
                              (entry) =>
                                `${t(scheduledKindLabelKey(entry.kind) as TranslationKey)} ${entry.count}`,
                            )
                            .join(" · ")}
                        </Text>
                      </If>
                    </View>

                    <If
                      when={
                        scheduledData()!.failedCount > 0 &&
                        scheduledData()!.firstFailedPlan !== null
                      }
                    >
                      <Button
                        testID="dashboard-scheduled-failed-alert"
                        class="w-full rounded-[8px] border border-destructive/30 bg-destructive/10 px-2.5 py-2 flex-row items-center justify-between gap-2 hover:bg-destructive/15"
                        onPress={() => {
                          const target = scheduledData()!.firstFailedPlan!;
                          navigate(scheduledTabByKind(target.kind), {
                            focus: target.planId,
                          });
                        }}
                      >
                        <Text class="text-[12px] font-medium text-destructive truncate flex-1 text-left">
                          {t("dashboard.scheduledReminders.failedAlert", {
                            name:
                              scheduledData()!.firstFailedPlan!.note ??
                              t(
                                scheduledKindLabelKey(
                                  scheduledData()!.firstFailedPlan!.kind,
                                ) as TranslationKey,
                              ),
                            count: scheduledData()!.failedCount,
                          })}
                        </Text>
                      </Button>
                    </If>

                    <View class="border-t border-border/60 pt-2 gap-1.5">
                      <Text class="text-[12px] font-medium text-muted-foreground">
                        {t("dashboard.scheduledReminders.upcomingTitle")}
                      </Text>

                      <If
                        when={scheduledData()!.upcoming.length > 0}
                        else={
                          <Text
                            testID="dashboard-scheduled-upcoming-empty"
                            class="text-[12px] text-muted-foreground py-1"
                          >
                            {t("dashboard.scheduledReminders.upcomingEmpty")}
                          </Text>
                        }
                      >
                        <View class="gap-1">
                          <Each
                            of={scheduledData()!.upcoming.slice(0, 3)}
                            key={(occ) => `${occ.planId}-${occ.date}`}
                          >
                            {(occ) => {
                              const item = occ();
                              const overdue = item.overdueDays > 0;
                              const soon = !overdue && item.daysUntil <= 3;
                              const relativeLabel = overdue
                                ? t("scheduled.list.overdueDays", { n: item.overdueDays })
                                : item.daysUntil === 0
                                  ? t("scheduled.list.dueToday")
                                  : item.daysUntil === 1
                                    ? t("dashboard.scheduledReminders.dueTomorrow")
                                    : t("scheduled.list.dueInDays", { n: item.daysUntil });
                              const barClass = masked()
                                ? "bg-border"
                                : overdue
                                  ? "bg-destructive"
                                  : soon
                                    ? "bg-primary"
                                    : "bg-border";
                              const relativeTextClass = masked()
                                ? "text-muted-foreground"
                                : overdue
                                  ? "text-destructive font-medium"
                                  : soon
                                    ? "text-primary font-medium"
                                    : "text-muted-foreground";
                              return (
                                <Button
                                  testID={`dashboard-scheduled-upcoming-${item.planId}`}
                                  class={`w-full flex-row items-center gap-2.5 px-2.5 rounded-[8px] border border-transparent hover:bg-accent ${
                                    isMobileTier() ? "min-h-[48px] py-2" : "py-1.5"
                                  } ${
                                    !masked() && overdue ? "bg-destructive/5" : "bg-secondary/35"
                                  }`}
                                  onPress={() => {
                                    navigate(scheduledTabByKind(item.kind), {
                                      focus: item.planId,
                                    });
                                  }}
                                >
                                  <View class={`w-[3px] self-stretch rounded-full ${barClass}`} />
                                  <View class="flex-1 min-w-0 gap-0.5">
                                    <Text class="w-full text-left text-[13px] font-medium text-card-foreground truncate">
                                      {item.note ??
                                        t(scheduledKindLabelKey(item.kind) as TranslationKey)}
                                    </Text>
                                    <View class="flex-row items-center gap-1 min-w-0">
                                      <Text class={`text-[11px] tabular-nums ${relativeTextClass}`}>
                                        {relativeLabel}
                                      </Text>
                                      <Text class="flex-1 min-w-0 text-left text-[11px] tabular-nums text-muted-foreground truncate">
                                        {`(${shortMonthDay(item.date)}) · ${t(
                                          scheduledKindLabelKey(item.kind) as TranslationKey,
                                        )}`}
                                      </Text>
                                      <If when={!masked() && item.failedCount > 0}>
                                        <Text class="text-[11px] font-medium text-destructive shrink-0">
                                          {`· ${t("dashboard.scheduledReminders.failedCount", {
                                            count: item.failedCount,
                                          })}`}
                                        </Text>
                                      </If>
                                    </View>
                                  </View>
                                  <View class="shrink-0 flex-row items-center gap-1.5">
                                    <Text
                                      class={`text-[14px] font-semibold tabular-nums text-right ${
                                        !masked() && overdue
                                          ? "text-destructive"
                                          : "text-card-foreground"
                                      }`}
                                    >
                                      {formatAmount(
                                        item.amountCents,
                                        currencyByCode(item.currencyCode),
                                      )}
                                    </Text>
                                    <Text class="text-[14px] text-muted-foreground pb-[1px]">
                                      ›
                                    </Text>
                                  </View>
                                </Button>
                              );
                            }}
                          </Each>
                        </View>
                      </If>

                      <If when={scheduledData()!.upcoming.length > 3}>
                        <Button
                          testID="dashboard-scheduled-upcoming-more"
                          class="self-start px-2 py-1 rounded-[6px] hover:bg-accent"
                          onPress={() => {
                            const nextItem = scheduledData()!.upcoming[3];
                            navigate(
                              nextItem ? scheduledTabByKind(nextItem.kind) : "subscriptions",
                            );
                          }}
                        >
                          <Text class="text-[12px] font-medium text-primary">
                            {t("dashboard.scheduledReminders.moreUpcoming", {
                              count: scheduledData()!.upcoming.length - 3,
                            })}
                          </Text>
                        </Button>
                      </If>
                    </View>
                  </View>
                </If>
              </DashboardCard>

              <If when={savingsCardVisible()}>
                <DashboardCard
                  testID="dashboard-savings-goals-card"
                  class="flex-1 min-w-[260px]"
                  title={
                    <View class="flex-row flex-wrap items-center gap-1.5 min-w-0">
                      <Text class="text-[14px] font-semibold text-card-foreground">
                        {t("dashboard.savingsSummary.title")}
                      </Text>
                      <If
                        when={
                          controller.savings.error() === null &&
                          savingsData() !== null &&
                          savingsData()!.activeCount > 0
                        }
                      >
                        <StageBadge
                          testID="dashboard-savings-active-badge"
                          tone="neutral"
                          label={t("dashboard.savingsSummary.activeBadge", {
                            count: savingsData()!.activeCount,
                          })}
                        />
                      </If>
                      <If
                        when={
                          !masked() &&
                          controller.savings.error() === null &&
                          savingsData() !== null &&
                          savingsData()!.achievedCount > 0
                        }
                      >
                        <StageBadge
                          testID="dashboard-savings-achieved-badge"
                          tone="success"
                          label={t("dashboard.savingsSummary.achievedBadge", {
                            count: savingsData()!.achievedCount,
                          })}
                        />
                      </If>
                      <If
                        when={
                          !masked() &&
                          controller.savings.error() === null &&
                          savingsData() !== null &&
                          savingsData()!.attentionCount > 0
                        }
                      >
                        <StageBadge
                          testID="dashboard-savings-attention-badge"
                          tone="warning"
                          label={t("dashboard.savingsSummary.attentionBadge", {
                            count: savingsData()!.attentionCount,
                          })}
                        />
                      </If>
                    </View>
                  }
                  extra={
                    <DrillLink
                      testID="dashboard-savings-goals-link"
                      label={t("dashboard.savingsSummary.viewGoals")}
                      onPress={() => {
                        navigate("savingsGoals");
                      }}
                    />
                  }
                >
                  <If when={controller.savings.loading() && savingsData() === null}>
                    <SlotSkeleton testID="dashboard-savings-goals-skeleton" rows={3} />
                  </If>

                  <If when={controller.savings.error() !== null}>
                    <SlotAlert
                      message={controller.savings.error() ?? ""}
                      onRetry={() => {
                        void controller.savings.refresh();
                      }}
                      retryTestID="dashboard-savings-goals-retry"
                    />
                  </If>

                  <If
                    when={
                      controller.savings.error() === null &&
                      savingsData() !== null &&
                      savingsData()!.activeCount > 0
                    }
                    else={
                      <If
                        when={!controller.savings.loading() && controller.savings.error() === null}
                      >
                        <Text
                          testID="dashboard-savings-goals-empty"
                          class="text-[12px] text-muted-foreground py-2"
                        >
                          {t("dashboard.savingsSummary.empty")}
                        </Text>
                      </If>
                    }
                  >
                    <View class="gap-3">
                      <View class="gap-2">
                        <View class="flex-row flex-wrap gap-x-8 gap-y-2">
                          <View class="gap-0.5">
                            <Text class="text-[12px] text-muted-foreground">
                              {t("dashboard.savingsSummary.saved")}
                            </Text>
                            <Text
                              testID="dashboard-savings-saved"
                              class="text-[20px] font-semibold tabular-nums text-card-foreground"
                            >
                              {formatAmount(savingsData()!.savedCents, savingsCurrency())}
                            </Text>
                          </View>
                          <View class="gap-0.5">
                            <Text class="text-[12px] text-muted-foreground">
                              {t("dashboard.savingsSummary.overallProgress")}
                            </Text>
                            <Text
                              testID="dashboard-savings-percent"
                              class={`text-[20px] font-semibold tabular-nums ${
                                !masked() ? "text-primary" : "text-card-foreground"
                              }`}
                            >
                              {formatPercentValue(savingsData()!.percent)}
                            </Text>
                          </View>
                        </View>
                        <View class="flex-row items-center">
                          <ProgressBar
                            testID="dashboard-savings-progress"
                            percentage={savingsData()!.percent}
                          />
                        </View>
                        <Text class="text-[12px] tabular-nums text-muted-foreground">
                          {savingsData()!.remainingCents > 0
                            ? `${t("dashboard.savingsSummary.target")} ${formatAmount(
                                savingsData()!.targetCents,
                                savingsCurrency(),
                              )} · ${t("dashboard.savingsSummary.remaining", {
                                amount: formatAmount(
                                  savingsData()!.remainingCents,
                                  savingsCurrency(),
                                ),
                              })}`
                            : `${t("dashboard.savingsSummary.target")} ${formatAmount(
                                savingsData()!.targetCents,
                                savingsCurrency(),
                              )}`}
                        </Text>
                      </View>

                      <View class="border-t border-border/60 pt-2 gap-1.5">
                        <Text class="text-[12px] font-medium text-muted-foreground">
                          {t("dashboard.savingsSummary.listTitle")}
                        </Text>
                        <View class="gap-1">
                          <Each of={savingsData()!.goals.slice(0, 3)} key={(goal) => goal.id}>
                            {(goal) => {
                              const item = goal();
                              const itemCurrency = () => currencyByCode(item.currencyCode);
                              const clamped = masked()
                                ? 0
                                : Math.max(0, Math.min(100, item.percent));
                              const barClass = masked()
                                ? "bg-border"
                                : item.tone === "achieved"
                                  ? "bg-success"
                                  : item.tone === "overdue" || item.tone === "behind"
                                    ? "bg-warning"
                                    : "bg-primary";
                              const statusTextClass = masked()
                                ? "text-muted-foreground"
                                : item.tone === "achieved"
                                  ? "text-success font-medium"
                                  : item.tone === "overdue" || item.tone === "behind"
                                    ? "text-warning font-medium"
                                    : "text-muted-foreground";
                              const statusLabel =
                                item.tone === "achieved"
                                  ? t("dashboard.savingsSummary.statusAchieved")
                                  : item.tone === "overdue"
                                    ? t("dashboard.savingsSummary.statusOverdue")
                                    : item.tone === "behind"
                                      ? t("dashboard.savingsSummary.statusBehind")
                                      : t("dashboard.savingsSummary.statusOnTrack");
                              const metaText = () => {
                                const parts: string[] = [];
                                if (
                                  !masked() &&
                                  item.tone === "behind" &&
                                  item.paceDeltaCents !== null
                                ) {
                                  parts.push(
                                    t("dashboard.savingsSummary.shortPerMonth", {
                                      amount: formatAmount(
                                        Math.abs(item.paceDeltaCents),
                                        itemCurrency(),
                                      ),
                                    }),
                                  );
                                }
                                if (item.deadline) {
                                  parts.push(
                                    t("dashboard.savingsSummary.deadline", {
                                      date: item.deadline,
                                    }),
                                  );
                                } else if (!masked() && !item.achieved && item.etaMonth) {
                                  parts.push(
                                    t("dashboard.savingsSummary.etaMonth", {
                                      month: item.etaMonth,
                                    }),
                                  );
                                }
                                if (!masked() && item.unpricedHoldingsCount > 0) {
                                  parts.push(
                                    t("dashboard.savingsSummary.unpricedHoldings", {
                                      count: item.unpricedHoldingsCount,
                                    }),
                                  );
                                }
                                return parts.join(" · ");
                              };

                              return (
                                <Button
                                  testID={`dashboard-savings-goal-${item.id}`}
                                  class={`w-full flex-row items-center gap-2.5 px-2.5 rounded-[8px] border border-transparent hover:bg-accent ${
                                    isMobileTier() ? "min-h-[48px] py-2" : "py-1.5"
                                  } ${
                                    !masked() && item.tone === "achieved"
                                      ? "bg-success/5"
                                      : !masked() &&
                                          (item.tone === "overdue" || item.tone === "behind")
                                        ? "bg-warning/5"
                                        : "bg-secondary/35"
                                  }`}
                                  onPress={() => {
                                    navigate("savingsGoals");
                                  }}
                                >
                                  <View class={`w-[3px] self-stretch rounded-full ${barClass}`} />
                                  <View class="flex-1 min-w-0 gap-1">
                                    <View class="flex-row items-center gap-2 min-w-0">
                                      <Text class="flex-1 min-w-0 text-left text-[13px] font-medium text-card-foreground truncate">
                                        {item.name}
                                      </Text>
                                      <If when={!masked()}>
                                        <Text
                                          class={`text-[11px] tabular-nums shrink-0 ${statusTextClass}`}
                                        >
                                          {statusLabel}
                                        </Text>
                                      </If>
                                      <Text
                                        class={`text-[13px] font-semibold tabular-nums shrink-0 ${
                                          !masked() && item.tone === "achieved"
                                            ? "text-success"
                                            : "text-card-foreground"
                                        }`}
                                      >
                                        {formatPercentValue(item.percent)}
                                      </Text>
                                    </View>
                                    <View class="flex-row items-center gap-2 min-w-0">
                                      <View class="flex-1 min-w-[48px] h-1.5 rounded-full bg-secondary overflow-hidden">
                                        <View
                                          class={`h-full rounded-full ${barClass}`}
                                          style={{ width: `${clamped}%` }}
                                        />
                                      </View>
                                      <Text class="text-[11px] tabular-nums text-muted-foreground shrink-0 truncate max-w-[65%]">
                                        {(() => {
                                          const tail = item.achieved
                                            ? formatAmount(item.savedCents, itemCurrency())
                                            : t("dashboard.savingsSummary.remaining", {
                                                amount: formatAmount(
                                                  item.remainingCents,
                                                  itemCurrency(),
                                                ),
                                              });
                                          const meta = metaText();
                                          return meta.length > 0 ? `${meta} · ${tail}` : tail;
                                        })()}
                                      </Text>
                                    </View>
                                  </View>
                                  <Text class="shrink-0 text-[14px] text-muted-foreground pb-[1px]">
                                    ›
                                  </Text>
                                </Button>
                              );
                            }}
                          </Each>
                        </View>

                        <If when={savingsData()!.goals.length > 3}>
                          <Button
                            testID="dashboard-savings-goals-more"
                            class="self-start px-2 py-1 rounded-[6px] hover:bg-accent"
                            onPress={() => {
                              navigate("savingsGoals");
                            }}
                          >
                            <Text class="text-[12px] font-medium text-primary">
                              {t("dashboard.savingsSummary.moreGoals", {
                                count: savingsData()!.goals.length - 3,
                              })}
                            </Text>
                          </Button>
                        </If>
                      </View>
                    </View>
                  </If>
                </DashboardCard>
              </If>
            </View>
          </View>
        </If>
      </View>
    </Scroll>
  );
}
