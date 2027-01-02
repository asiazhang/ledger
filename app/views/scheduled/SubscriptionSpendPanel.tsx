import { cleanup, effect, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Bar, Grid, Plot, PlotAxis } from "nsh/base/plot";
import { LedgerScheduled } from "../../api";
import {
  PlotKpiCell,
  axisAmountFormatter,
  categoryAxisLabelFormatter,
  chartPalette,
  linearTicks,
  niceAxisMax,
  plotA11yLabel,
  softBarFill,
} from "../../components";
import { t } from "nsh/i18n";
import { amountPrivacyEnabled, formatAmount } from "../../money";
import { reportAppError } from "../../state/desktop";
import { currencyByCode, subscribeLedgerChanged } from "../../state/referenceStore";
import { isMobileTier, isPhoneTier } from "../../state/responsive";
import { InfoTip } from "../dashboard/DashboardParts";
import type { SubscriptionSpendOverview } from "../../types";

interface LoadedSpendState {
  overview: SubscriptionSpendOverview;
  year: number;
  isPastYear: boolean;
}

export function SubscriptionSpendPanel(props: {
  refreshTick?: () => number;
  year?: () => number;
  isPastYear?: () => boolean;
  onOverview?: (overview: SubscriptionSpendOverview | null) => void;
}) {
  const loaded = signal<LoadedSpendState | null>(null);
  const loading = signal(false);
  const loadFailed = signal(false);
  const loadError = signal<string | null>(null);

  let mounted = true;
  let requestVersion = 0;

  const isPastYear = () => Boolean(props.isPastYear?.());
  const activeYear = () => props.year?.() ?? new Date().getFullYear();
  const overview = () => loaded()?.overview ?? null;
  const loadedYear = () => loaded()?.year ?? activeYear();
  const loadedIsPastYear = () => loaded()?.isPastYear ?? isPastYear();

  const load = async () => {
    requestVersion += 1;
    const ticket = requestVersion;
    const requestedPast = isPastYear();
    const requestedYear = activeYear();
    const yearParam = requestedPast ? requestedYear : null;
    loading.set(true);
    loadFailed.set(false);
    loadError.set(null);
    try {
      const res = (await LedgerScheduled.subscriptionSpendOverview(
        yearParam,
      )) as SubscriptionSpendOverview;
      if (!mounted || ticket !== requestVersion) return;
      loaded.set({
        overview: res,
        year: requestedYear,
        isPastYear: requestedPast,
      });
      props.onOverview?.(res);
    } catch (err) {
      if (!mounted || ticket !== requestVersion) return;
      loadFailed.set(true);
      loadError.set(reportAppError(err));
      props.onOverview?.(null);
    } finally {
      if (mounted && ticket === requestVersion) loading.set(false);
    }
  };

  effect(() => {
    props.year?.();
    props.isPastYear?.();
    queueMicrotask(() => {
      if (mounted) void load();
    });
  });

  const ledgerSub = subscribeLedgerChanged(
    () => {
      void load();
    },
    {
      scopes: ["scheduled", "transactions", "currencies", "settings"],
      includeScheduledCatchUp: true,
    },
  );
  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
  });

  const currency = () => {
    const code = overview()?.native_currency;
    return code ? currencyByCode(code) : undefined;
  };

  const months = () => overview()?.months ?? [];
  const hasActualSpend = () => months().some((item) => item.native_cents > 0);
  const monthlyAvgCents = () => Math.round((overview()?.this_year_native_cents ?? 0) / 12);
  const maxVal = () => {
    let m = 0;
    for (const item of months()) {
      if (item.native_cents > m) m = item.native_cents;
    }
    return niceAxisMax(m, 1.18);
  };
  const yDomain = (): [number, number] => [0, maxVal()];
  const yTicks = () => linearTicks(yDomain(), 3);

  const renderChart = (desktop: boolean) => {
    const showPlot = () => months().length > 0 && (!desktop || hasActualSpend());
    const xFormat = () => {
      const list = months();
      if (isPhoneTier()) {
        return (index: number) => {
          const rounded = Math.round(index);
          const item = list[rounded];
          if (!item || rounded % 2 !== 0) return "";
          return String(Number(item.month.slice(5, 7)));
        };
      }
      return categoryAxisLabelFormatter(list, (d) => d.month.slice(2));
    };
    const chartHeightClass = desktop ? "h-[144px]" : "h-[190px]";
    return (
      <View
        testID="spend-chart-summary"
        class="rounded-[8px] border border-border/60 bg-background/40 p-2"
      >
        <View class={`${chartHeightClass} w-full`}>
          <If
            when={showPlot()}
            else={
              <View class="h-full w-full items-center justify-center">
                <Text class="text-[12px] text-muted-foreground">
                  {months().length === 0
                    ? t("common.table.empty")
                    : loadedIsPastYear()
                      ? t("scheduled.spend.noSpendInYear", { year: String(loadedYear()) })
                      : t("scheduled.spend.noSpendYet")}
                </Text>
              </View>
            }
          >
            <Plot
              data={months()}
              xScale={{ type: "band", paddingInner: 0.28, paddingOuter: 0.14 }}
              yScale={{ type: "linear", domain: yDomain() }}
              accessibilityLabel={plotA11yLabel(t("scheduled.spend.title"), months().length)}
              style={
                desktop
                  ? { height: 124, marginLeft: 48, marginRight: 12, marginBottom: 20 }
                  : { height: 168, marginLeft: 44, marginRight: 8, marginBottom: 22 }
              }
            >
              <Grid y={yTicks()} style={{ stroke: chartPalette().grid, strokeWidth: 1 }} />
              <Bar
                value="native_cents"
                cornerRadii={{ topLeft: 4, topRight: 4 }}
                backgroundStyle={softBarFill(chartPalette().transfer, "to top")}
              />
              <PlotAxis
                placement="left"
                tickValues={yTicks()}
                format={axisAmountFormatter(amountPrivacyEnabled())}
                labelStyle={{
                  width: isPhoneTier() ? 40 : 44,
                  paddingRight: 6,
                  textAlign: "right",
                  fontSize: 10,
                  color: chartPalette().ticks,
                }}
              />
              <PlotAxis
                placement="bottom"
                format={xFormat()}
                labelStyle={{ paddingTop: 4, fontSize: 10, color: chartPalette().ticks }}
              />
            </Plot>
          </If>
        </View>
      </View>
    );
  };

  return (
    <View
      testID="subscription-spend-panel"
      class={`rounded-[12px] border border-border bg-card ${
        isMobileTier() ? "p-3.5 gap-2.5" : "p-4 gap-3"
      }`}
    >
      <View class="flex-row items-center justify-between gap-2">
        <View class="flex-row items-center gap-1 min-w-0">
          <Text class="text-[14px] font-semibold text-foreground">
            {loadedIsPastYear()
              ? t("scheduled.spend.pastTitle", { year: String(loadedYear()) })
              : t("scheduled.spend.title")}
          </Text>
          <InfoTip
            name="spend-projected-tip"
            text={t("scheduled.spend.projectedNote")}
            ariaLabel={t("scheduled.spend.title")}
            testID="spend-projected-info"
          />
        </View>
        <Text class="text-[11px] text-muted-foreground shrink-0">
          {() =>
            overview()
              ? isMobileTier()
                ? (overview()?.native_currency ?? "")
                : t("scheduled.spend.unitCaption", { currency: overview()?.native_currency ?? "" })
              : ""
          }
        </Text>
      </View>

      <If when={loadFailed()}>
        <View
          testID="spend-failed"
          class="rounded-[8px] border border-warning/40 bg-warning/10 p-3 flex-row items-center justify-between gap-2"
        >
          <Text class="text-[12px] text-warning flex-1">
            {loadError() ?? t("scheduled.spend.loadFailed")}
          </Text>
          <Button
            testID="spend-retry"
            class="h-7 px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
            onPress={() => {
              void load();
            }}
          >
            <Text class="text-[12px] text-foreground">{t("common.retry")}</Text>
          </Button>
        </View>
      </If>

      <If when={!loadFailed() && overview() !== null}>
        <If
          when={isMobileTier()}
          else={
            <View class="flex-row items-stretch gap-4 min-w-0">
              <View class="w-[300px] shrink-0 justify-center gap-3 pr-4 border-r border-border/60">
                <View class="gap-1.5">
                  <Text class="text-[10px] font-medium text-muted-foreground">
                    {t("scheduled.spend.actualGroup")}
                  </Text>
                  <If
                    when={loadedIsPastYear()}
                    else={
                      <View class="flex-row gap-4">
                        <View class="flex-1 min-w-0">
                          <PlotKpiCell
                            testID="spend-this-month"
                            label={t("scheduled.spend.thisMonth")}
                            value={formatAmount(
                              overview()?.this_month_native_cents ?? 0,
                              currency(),
                            )}
                          />
                        </View>
                        <View class="flex-1 min-w-0">
                          <PlotKpiCell
                            testID="spend-this-year"
                            label={t("scheduled.spend.thisYear")}
                            value={formatAmount(
                              overview()?.this_year_native_cents ?? 0,
                              currency(),
                            )}
                          />
                        </View>
                      </View>
                    }
                  >
                    <View class="flex-row gap-4">
                      <View class="flex-1 min-w-0">
                        <PlotKpiCell
                          testID="spend-this-year"
                          label={t("scheduled.spend.yearPaidTotal")}
                          value={formatAmount(overview()?.this_year_native_cents ?? 0, currency())}
                        />
                      </View>
                      <View class="flex-1 min-w-0">
                        <PlotKpiCell
                          testID="spend-year-monthly-avg"
                          label={t("scheduled.spend.yearMonthlyAvg")}
                          value={formatAmount(monthlyAvgCents(), currency())}
                        />
                      </View>
                    </View>
                  </If>
                </View>

                <View class="border-t border-border/50 pt-2.5 gap-1.5">
                  <Text class="text-[10px] font-medium text-primary">
                    {t("scheduled.spend.projectedGroup")}
                  </Text>
                  <View class="flex-row gap-4">
                    <View class="flex-1 min-w-0">
                      <PlotKpiCell
                        testID="spend-projected-month"
                        label={t("scheduled.spend.projectedMonth")}
                        value={formatAmount(
                          overview()?.projected_month_native_cents ?? 0,
                          currency(),
                        )}
                      />
                    </View>
                    <View class="flex-1 min-w-0">
                      <PlotKpiCell
                        testID="spend-projected-year"
                        label={t("scheduled.spend.projectedYear")}
                        value={formatAmount(
                          overview()?.projected_year_native_cents ?? 0,
                          currency(),
                        )}
                      />
                    </View>
                  </View>
                </View>
              </View>

              <View class="flex-1 min-w-0 justify-center">{renderChart(true)}</View>
            </View>
          }
        >
          <View class="gap-2.5">
            <View class="gap-2">
              <If
                when={loadedIsPastYear()}
                else={
                  <View class="flex-row gap-3">
                    <View class="flex-1 min-w-0">
                      <PlotKpiCell
                        testID="spend-this-month"
                        label={t("scheduled.spend.thisMonth")}
                        value={formatAmount(overview()?.this_month_native_cents ?? 0, currency())}
                      />
                    </View>
                    <View class="flex-1 min-w-0">
                      <PlotKpiCell
                        testID="spend-this-year"
                        label={t("scheduled.spend.thisYear")}
                        value={formatAmount(overview()?.this_year_native_cents ?? 0, currency())}
                      />
                    </View>
                  </View>
                }
              >
                <View class="flex-row gap-3">
                  <View class="flex-1 min-w-0">
                    <PlotKpiCell
                      testID="spend-this-year"
                      label={t("scheduled.spend.yearPaidTotal")}
                      value={formatAmount(overview()?.this_year_native_cents ?? 0, currency())}
                    />
                  </View>
                  <View class="flex-1 min-w-0">
                    <PlotKpiCell
                      testID="spend-year-monthly-avg"
                      label={t("scheduled.spend.yearMonthlyAvg")}
                      value={formatAmount(monthlyAvgCents(), currency())}
                    />
                  </View>
                </View>
              </If>
              <View class="flex-row gap-3">
                <View class="flex-1 min-w-0">
                  <PlotKpiCell
                    testID="spend-projected-month"
                    label={t("scheduled.spend.projectedMonth")}
                    value={formatAmount(overview()?.projected_month_native_cents ?? 0, currency())}
                  />
                </View>
                <View class="flex-1 min-w-0">
                  <PlotKpiCell
                    testID="spend-projected-year"
                    label={t("scheduled.spend.projectedYear")}
                    value={formatAmount(overview()?.projected_year_native_cents ?? 0, currency())}
                  />
                </View>
              </View>
            </View>

            <If when={hasActualSpend()}>{renderChart(false)}</If>
          </View>
        </If>
      </If>

      <If when={loading() && overview() === null}>
        <Text class="text-[12px] text-muted-foreground">{t("common.loading")}</Text>
      </If>
    </View>
  );
}
