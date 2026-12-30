import { signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Grid, Line, Plot, PlotAxis, PlotLabel } from "nsh/base/plot";
import { t } from "nsh/i18n";
import { amountPrivacyEnabled } from "../../money";
import { baseCurrency, currencyByCode } from "../../state/referenceStore";
import { isPhoneTier } from "../../state/responsive";
import { PlotKpiCell, PlotLegendDot, PlotTooltipCard } from "../../components/PlotParts";
import {
  axisAmountFormatter,
  categoryAxisLabelFormatter,
  chartPalette,
  formatChartAmount,
  linearTicks,
  plotA11yLabel,
} from "../../components/plot";
import { niceSignedLinearRange } from "./chartHelpers";
import { QuickTimeRange } from "./QuickTimeRange";
import { DATED_TIME_PERIOD_PRESETS, type NullableDateRange } from "./timePeriod";
import type { NetWorthTrendReport } from "../../types";

export function NetWorthTrendPanel(props: {
  report: () => NetWorthTrendReport | null;
  period: () => NullableDateRange;
  loading: () => boolean;
  error: () => string | null;
  onRetry: () => void;
  onPeriodChange: (range: NullableDateRange) => void;
}) {
  const hoveredIndex = signal<number | null>(null);
  const points = () => props.report()?.points ?? [];
  const currency = () => currencyByCode(props.report()?.native_currency ?? baseCurrency());
  const symbol = () => currency()?.symbol ?? "¥";

  const yDomain = (): [number, number] => {
    const vals: number[] = [];
    for (const p of points()) {
      vals.push(
        p.net_worth_cents,
        p.accounts_balance_cents,
        p.holdings_market_value_cents,
        p.physical_assets_value_cents,
      );
    }
    return niceSignedLinearRange(vals, 0.14);
  };

  const yTicks = () => linearTicks(yDomain(), 4);

  const anchorPoint = () => {
    const pts = points();
    return pts.find((p) => p.is_current_anchor) ?? null;
  };

  const renderTooltip = () => {
    const idx = hoveredIndex();
    const point = idx !== null ? points()[idx] : undefined;
    if (!point) return null;
    const masked = amountPrivacyEnabled();
    const pal = chartPalette();
    const sym = symbol();
    const title = point.is_current_anchor
      ? `${point.date} (${t("reports.netWorthTrend.currentAnchor")})`
      : point.date;
    const footer =
      point.missing_price_count > 0 || point.missing_fx_count > 0
        ? t("reports.netWorthTrend.missingPointTag", {
            prices: point.missing_price_count,
            fx: point.missing_fx_count,
          })
        : null;
    return (
      <PlotTooltipCard
        testID="net-worth-trend-tooltip"
        title={title}
        rows={[
          {
            label: t("reports.netWorthTrend.netWorth"),
            value: formatChartAmount(point.net_worth_cents, masked, sym),
            color: pal.primary,
            strong: true,
          },
          {
            label: t("reports.netWorthTrend.accounts"),
            value: formatChartAmount(point.accounts_balance_cents, masked, sym),
            color: pal.income,
          },
          {
            label: t("reports.netWorthTrend.holdings"),
            value: formatChartAmount(point.holdings_market_value_cents, masked, sym),
            color: pal.transfer,
          },
          {
            label: t("reports.netWorthTrend.physicalAssets"),
            value: formatChartAmount(point.physical_assets_value_cents, masked, sym),
            color: pal.expense,
          },
        ]}
        footer={footer}
        minWidth={210}
      />
    );
  };

  return (
    <View
      testID="net-worth-trend-card"
      class="rounded-[12px] border border-border bg-card p-4 gap-3"
    >
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="flex-row items-center gap-2">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("reports.netWorthTrend.title")}
          </Text>
          <If when={props.report() !== null}>
            <View
              testID="net-worth-trend-granularity"
              class="px-2 py-0.5 rounded-[5px] bg-muted border border-border/60"
            >
              <Text class="text-[11px] text-muted-foreground">
                {t(`reports.netWorthTrend.granularity.${props.report()?.granularity ?? "month"}`)}
              </Text>
            </View>
          </If>
        </View>
      </View>

      <QuickTimeRange
        value={props.period}
        onChange={props.onPeriodChange}
        presets={DATED_TIME_PERIOD_PRESETS}
        testIDPrefix="net-worth-range"
      />

      <Text class="text-[12px] text-muted-foreground">{t("reports.netWorthTrend.note")}</Text>

      <If when={props.error() !== null}>
        <View
          testID="net-worth-trend-error"
          class="rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 py-2 flex-row items-center justify-between gap-3"
        >
          <Text class="text-[12px] text-destructive flex-1">{props.error() ?? ""}</Text>
          <Button
            testID="net-worth-trend-retry"
            class="h-7 px-2.5 rounded-[6px] border border-border bg-card items-center justify-center hover:bg-accent"
            onPress={() => {
              props.onRetry();
            }}
          >
            <Text class="text-[11px] text-foreground">{t("common.retry")}</Text>
          </Button>
        </View>
      </If>

      <If when={(props.report()?.missing_price_total ?? 0) > 0}>
        <View
          testID="net-worth-trend-missing-price"
          class="rounded-[8px] border border-warning/40 bg-warning/10 px-3 py-2"
        >
          <Text class="text-[12px] text-warning">
            {t("reports.netWorthTrend.missingPriceNotice", {
              count: props.report()?.missing_price_total ?? 0,
            })}
          </Text>
        </View>
      </If>

      <If when={(props.report()?.missing_fx_total ?? 0) > 0}>
        <View
          testID="net-worth-trend-missing-fx"
          class="rounded-[8px] border border-warning/40 bg-warning/10 px-3 py-2"
        >
          <Text class="text-[12px] text-warning">
            {t("reports.netWorthTrend.missingFxNotice", {
              count: props.report()?.missing_fx_total ?? 0,
            })}
          </Text>
        </View>
      </If>

      <If
        when={points().length > 0}
        else={
          <View testID="net-worth-trend-empty" class="py-10 items-center justify-center">
            <Text class="text-[13px] text-muted-foreground">
              {props.loading() ? t("common.globalBusyBar.label") : t("reports.netWorthTrend.empty")}
            </Text>
          </View>
        }
      >
        <View class="gap-3">
          <View class="flex-row flex-wrap items-center justify-between gap-3">
            <If when={anchorPoint() !== null}>
              <View class="flex-row flex-wrap items-center gap-5">
                <PlotKpiCell
                  testID="net-worth-anchor-value"
                  label={`${t("reports.netWorthTrend.netWorth")} (${t("reports.netWorthTrend.currentAnchor")})`}
                  value={formatChartAmount(
                    anchorPoint()?.net_worth_cents ?? 0,
                    amountPrivacyEnabled(),
                    symbol(),
                  )}
                  color={chartPalette().primary}
                />
                <Text
                  testID="net-worth-anchor-date"
                  class="text-[11px] text-muted-foreground tabular-nums"
                >
                  {anchorPoint()?.date ?? ""}
                </Text>
              </View>
            </If>
            <View class="flex-row flex-wrap items-center gap-4">
              <PlotLegendDot
                color={chartPalette().primary}
                label={t("reports.netWorthTrend.netWorth")}
              />
              <PlotLegendDot
                color={chartPalette().income}
                label={t("reports.netWorthTrend.accounts")}
                dashed
              />
              <PlotLegendDot
                color={chartPalette().transfer}
                label={t("reports.netWorthTrend.holdings")}
                dashed
              />
              <PlotLegendDot
                color={chartPalette().expense}
                label={t("reports.netWorthTrend.physicalAssets")}
                dashed
              />
            </View>
          </View>

          <Plot
            testID="net-worth-trend-plot"
            data={points()}
            xScale={{ type: "point" }}
            yScale={{ type: "linear", domain: yDomain() }}
            accessibilityLabel={plotA11yLabel(t("reports.netWorthTrend.title"), points().length)}
            onHoverChange={(ev) => {
              hoveredIndex.set(ev.index);
            }}
            tooltipContent={renderTooltip()}
            tooltipPlacement="pointer"
            style={
              isPhoneTier()
                ? { height: 280, marginLeft: 44, marginRight: 10, marginBottom: 24 }
                : { height: 280, marginLeft: 56, marginRight: 20, marginBottom: 28 }
            }
          >
            <Grid y={yTicks()} style={{ stroke: chartPalette().grid, strokeWidth: 1 }} />
            <If when={anchorPoint() !== null}>
              <Grid
                y={[anchorPoint()?.net_worth_cents ?? 0]}
                style={{ stroke: chartPalette().primary, strokeWidth: 1, strokeDasharray: "3 3" }}
              />
            </If>
            <Line
              y="net_worth_cents"
              dot
              dotClass="w-1.5 h-1.5 rounded-full bg-primary"
              style={{ stroke: chartPalette().primary, strokeWidth: 2.5 }}
            />
            <Line
              y="accounts_balance_cents"
              style={{ stroke: chartPalette().income, strokeWidth: 1.5, strokeDasharray: "4 4" }}
            />
            <Line
              y="holdings_market_value_cents"
              style={{ stroke: chartPalette().transfer, strokeWidth: 1.5, strokeDasharray: "4 4" }}
            />
            <Line
              y="physical_assets_value_cents"
              style={{ stroke: chartPalette().expense, strokeWidth: 1.5, strokeDasharray: "4 4" }}
            />
            <If when={anchorPoint() !== null}>
              {() => {
                const pts = points();
                const anchorIdx = pts.findIndex((p) => p.is_current_anchor);
                const anchor = anchorPoint();
                if (anchorIdx < 0 || !anchor) return null;
                return (
                  <PlotLabel
                    texts={[
                      {
                        text: formatChartAmount(
                          anchor.net_worth_cents,
                          amountPrivacyEnabled(),
                          symbol(),
                        ),
                        x: anchorIdx,
                        y: anchor.net_worth_cents,
                        align: "right",
                        style: {
                          fontSize: 10,
                          color: chartPalette().primary,
                          paddingBottom: 6,
                        },
                      },
                    ]}
                  />
                );
              }}
            </If>
            <PlotAxis
              placement="left"
              tickValues={yTicks()}
              format={axisAmountFormatter(amountPrivacyEnabled())}
              labelStyle={{
                width: isPhoneTier() ? 40 : 52,
                paddingRight: 6,
                textAlign: "right",
                fontSize: 11,
                color: chartPalette().ticks,
              }}
            />
            <PlotAxis
              placement="bottom"
              format={categoryAxisLabelFormatter(points(), (p) => p.date)}
              labelStyle={{ paddingTop: 6, fontSize: 11, color: chartPalette().ticks }}
            />
          </Plot>
        </View>
      </If>
    </View>
  );
}
