import { cleanup, computed, effect, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Area, Grid, Line, Plot, PlotAxis } from "nsh/base/plot";
import { LedgerInvestment } from "../../api";
import { t, type TranslationKey } from "nsh/i18n";
import { AMOUNT_PRIVACY_MASK, amountPrivacyEnabled, formatAmount } from "../../money";
import { isDarkColorScheme } from "../../theme";
import type { PortfolioValueTrend } from "../../types";
import {
  axisAmountFormatter,
  categoryAxisLabelFormatter,
  chartPalette,
  linearTicks,
  plotA11yLabel,
  softAreaFill,
} from "../../components/plot";
import { InfoTip, SlotAlert, SlotSkeleton } from "../dashboard/DashboardParts";
import { signedLinearDomain } from "../dashboard/dashboardHelpers";
import { reportAppError } from "../../state/desktop";
import { currencyByCode, subscribeLedgerChanged } from "../../state/referenceStore";
import { isPhoneTier } from "../../state/responsive";
import {
  TREND_RANGE_PRESETS,
  investmentsActiveTab,
  toTrendChartPoints,
  toTrendRange,
  trendEmptyHint,
  trendPreset,
} from "./investmentHelpers";
import {
  currentInvestmentsCacheEpoch,
  readInvestmentsCache,
  writeInvestmentsCache,
} from "./investmentSnapshot";

export function PortfolioTrendPanel() {
  const initialRange = toTrendRange(trendPreset(), new Date());
  const initialKey = `${trendPreset()}|${initialRange.start_date ?? "all"}`;
  const trendData = signal<PortfolioValueTrend | null>(
    readInvestmentsCache()?.trends.get(initialKey) ?? null,
  );
  const loading = signal(false);
  const error = signal<string | null>(null);
  let mounted = true;
  let lastKey: string | null = null;
  let loadSeq = 0;

  const load = async (force = false) => {
    const preset = trendPreset();
    const range = toTrendRange(preset, new Date());
    const key = `${preset}|${range.start_date ?? "all"}`;
    if (!force && key === lastKey) return;
    lastKey = key;
    const cachedTrend = readInvestmentsCache()?.trends.get(key) ?? null;
    if (cachedTrend !== null) {
      trendData.set(cachedTrend);
    }
    const seq = ++loadSeq;
    const epoch = currentInvestmentsCacheEpoch();
    loading.set(true);
    try {
      const res = (await LedgerInvestment.portfolioValueTrend(range)) as PortfolioValueTrend;
      if (!mounted || seq !== loadSeq) return;
      trendData.set(res);
      error.set(null);
      writeInvestmentsCache(epoch, (cache) => {
        cache.trends.set(key, res);
      });
    } catch (err) {
      if (!mounted || seq !== loadSeq) return;
      lastKey = null;
      error.set(reportAppError(err));
    } finally {
      if (mounted && seq === loadSeq) loading.set(false);
    }
  };

  effect(() => {
    trendPreset();
    queueMicrotask(() => {
      if (mounted) void load();
    });
  });

  const ledgerSub = subscribeLedgerChanged(
    () => {
      void load(true);
    },
    {
      scopes: ["holdings", "instruments", "transactions", "prices", "currencies", "settings"],
      includePricesChanged: true,
      when: () => investmentsActiveTab() === "overview",
    },
  );
  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
  });

  const chartPoints = computed(() => toTrendChartPoints(trendData()?.points ?? []));
  const validValues = computed(() =>
    chartPoints()
      .map((p) => p.value)
      .filter((v): v is number => v !== null),
  );
  const plotData = computed(() =>
    chartPoints().filter((p): p is { date: string; value: number } => p.value !== null),
  );

  const isDark = () => isDarkColorScheme();
  const masked = () => amountPrivacyEnabled();
  const palette = () => chartPalette(isDark());
  const currency = () => currencyByCode(trendData()?.currency_code ?? "");
  const domain = computed<[number, number]>(() => signedLinearDomain(validValues(), 0.14));
  const ticks = computed(() => linearTicks(domain(), 4));

  const labelIndexes = computed(() => {
    const pts = plotData();
    if (pts.length <= 2) return pts.map((_, idx) => idx);
    if (pts.length <= 6) return pts.map((_, idx) => idx);
    const step = Math.max(1, Math.floor((pts.length - 1) / 5));
    const out: number[] = [];
    for (let i = 0; i < pts.length; i += step) out.push(i);
    if (out[out.length - 1] !== pts.length - 1) out.push(pts.length - 1);
    return out;
  });

  const currencyCaption = () => {
    const code = trendData()?.currency_code;
    return code ? t("investments.trend.captionPortfolio", { currency: code }) : "";
  };

  const emptyText = () => trendEmptyHint(trendData()?.backfill ?? null);
  const hasBackfill = () => Boolean(trendData()?.backfill);
  const latestValue = () => {
    const pts = plotData();
    return pts.length > 0 ? pts[pts.length - 1].value : null;
  };

  return (
    <View testID="portfolio-trend-panel" class="gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View testID="trend-range" class="flex-row flex-wrap items-center gap-1">
          <Each of={TREND_RANGE_PRESETS} key={(p) => p.value}>
            {(p) => {
              const preset = p();
              const active = () => trendPreset() === preset.value;
              return (
                <Button
                  testID={`trend-range-${preset.value}`}
                  class={`h-7 px-2.5 rounded-[6px] border items-center justify-center ${
                    active()
                      ? "border-primary bg-primary/12"
                      : "border-border bg-background hover:bg-accent"
                  }`}
                  onPress={() => {
                    trendPreset.set(preset.value);
                  }}
                >
                  <Text
                    class={`text-[12px] ${
                      active() ? "text-primary font-medium" : "text-muted-foreground"
                    }`}
                  >
                    {t(preset.labelKey as TranslationKey)}
                  </Text>
                </Button>
              );
            }}
          </Each>
        </View>

        <If when={latestValue() !== null}>
          <Text
            testID="trend-latest-value"
            class="text-[12px] font-medium tabular-nums text-foreground"
          >
            {formatAmount(latestValue() ?? 0, currency())}
          </Text>
        </If>
      </View>

      <View class="flex-row items-center gap-2">
        <Text class="text-[12px] font-medium text-muted-foreground">
          {t("investments.trend.modePortfolio")}
        </Text>
        <InfoTip
          name="portfolio-trend-concept"
          text={t("investments.concepts.tipTemplate", {
            body: t("investments.concepts.portfolioTrendTip"),
            scope: t("investments.concepts.scopeWholeLedger"),
          })}
          ariaLabel={t("investments.concepts.tipAria", {
            concept: t("investments.trend.modePortfolio"),
          })}
          testID="trend-concept-info"
        />
        <If when={currencyCaption() !== ""}>
          <Text testID="trend-currency" class="text-[12px] text-muted-foreground">
            {currencyCaption()}
          </Text>
        </If>
      </View>

      <If when={error() !== null}>
        <SlotAlert
          testID="trend-error"
          message={error() ?? ""}
          onRetry={() => {
            void load(true);
          }}
          retryTestID="trend-retry"
        />
      </If>

      <If when={loading() && trendData() === null}>
        <SlotSkeleton testID="trend-loading-placeholder" rows={5} height={240} />
      </If>

      <If when={trendData() !== null && error() === null}>
        <If
          when={plotData().length === 0}
          else={
            <If
              when={masked()}
              else={
                <View testID="trend-chart-summary" class="w-full min-w-0">
                  <Plot
                    data={plotData()}
                    interactive={false}
                    xScale={{ type: "point" }}
                    yScale={{ type: "linear", domain: domain() }}
                    accessibilityLabel={plotA11yLabel(
                      t("investments.trend.chartAria", { count: plotData().length }),
                      plotData().length,
                    )}
                    style={
                      isPhoneTier()
                        ? { height: 280, marginLeft: 44, marginRight: 10, marginBottom: 24 }
                        : { height: 280, marginLeft: 56, marginRight: 20, marginBottom: 26 }
                    }
                  >
                    <Grid y={ticks()} style={{ stroke: palette().grid, strokeWidth: 1 }} />
                    <Area
                      y1="value"
                      backgroundStyle={softAreaFill(palette().transfer, isDark())}
                      hoverDotClass="hidden"
                    />
                    <Line y="value" style={{ stroke: palette().transfer, strokeWidth: 2.5 }} />
                    <PlotAxis
                      placement="left"
                      tickValues={ticks()}
                      format={axisAmountFormatter(masked())}
                      labelStyle={{
                        width: isPhoneTier() ? 40 : 52,
                        paddingRight: 6,
                        textAlign: "right",
                        fontSize: 10,
                        color: palette().ticks,
                      }}
                    />
                    <PlotAxis
                      placement="bottom"
                      tickValues={labelIndexes()}
                      format={categoryAxisLabelFormatter(plotData(), (p) => p.date.slice(5))}
                      labelStyle={{
                        paddingTop: 6,
                        fontSize: 10,
                        color: palette().ticks,
                      }}
                    />
                  </Plot>
                </View>
              }
            >
              <View
                testID="trend-chart-masked"
                class="rounded-[8px] border border-border/60 bg-secondary/40 items-center justify-center"
                style={{ height: 240 }}
              >
                <Text class="text-[20px] tabular-nums text-muted-foreground tracking-[2px]">
                  {AMOUNT_PRIVACY_MASK}
                </Text>
              </View>
            </If>
          }
        >
          <View
            testID="trend-empty"
            class="rounded-[8px] border border-dashed border-border bg-secondary/20 px-4 py-10 items-center justify-center gap-1.5"
          >
            <Text class="text-[13px] font-medium text-foreground">
              {t("investments.trend.empty")}
            </Text>
            <Text
              testID={hasBackfill() ? "trend-empty-backfill" : "trend-empty-neutral"}
              class="text-[12px] text-muted-foreground text-center"
            >
              {emptyText()}
            </Text>
          </View>
        </If>
      </If>
    </View>
  );
}
