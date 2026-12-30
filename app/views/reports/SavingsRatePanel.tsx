import { signal, Text, View } from "nsh";
import { Bar, Grid, Line, Plot, PlotAxis } from "nsh/base/plot";
import { t } from "nsh/i18n";
import { amountPrivacyEnabled, AMOUNT_PRIVACY_MASK, formatAmount } from "../../money";
import { baseCurrency, currencyByCode } from "../../state/referenceStore";
import { isPhoneTier, isTabletPortraitTier } from "../../state/responsive";
import { PlotKpiCell, PlotLegendDot, PlotTooltipCard } from "../../components/PlotParts";
import {
  axisAmountFormatter,
  axisRateFormatter,
  categoryAxisLabelFormatter,
  chartPalette,
  formatChartAmount,
  linearTicks,
  plotA11yLabel,
  softBarFill,
} from "../../components/plot";
import { monthTickLabel, niceRateRange, niceSymmetricRange } from "./chartHelpers";
import { buildSavingsSeries, computeOverallSavings, formatSavingsRate } from "./reportTrends";
import type { MonthlySummary } from "../../types";

export function SavingsRatePanel(props: {
  rows: () => MonthlySummary[];
  granularity: () => "month" | "year";
}) {
  const hoveredIndex = signal<number | null>(null);
  const currency = () => currencyByCode(baseCurrency());
  const symbol = () => currency()?.symbol ?? "¥";

  const series = () => buildSavingsSeries(props.rows());
  const overall = () => computeOverallSavings(props.rows());
  const overallRateText = () =>
    amountPrivacyEnabled()
      ? AMOUNT_PRIVACY_MASK
      : formatSavingsRate(overall().savings_rate_pct, t("reports.savings.noRate"), false);

  const amountDomain = (): [number, number] =>
    niceSymmetricRange(series().map((p) => p.net_surplus_cents));
  const amountTicks = () => linearTicks(amountDomain(), 4);

  const rateDomain = (): [number, number] => niceRateRange(series().map((p) => p.savings_rate_pct));
  const rateTicks = () => linearTicks(rateDomain(), 4);

  const hasNegativeSurplus = () => series().some((p) => p.net_surplus_cents < 0);
  const sideMargin = () => (isPhoneTier() ? 44 : isTabletPortraitTier() ? 50 : 56);
  const marginBottom = () => (isPhoneTier() ? 24 : 26);

  const plotData = () =>
    series().map((p) => ({
      period: p.period,
      net_surplus_cents: p.net_surplus_cents,
      savings_rate_pct: p.savings_rate_pct,
      surplus_sign: p.net_surplus_cents >= 0 ? "pos" : "neg",
    }));

  const renderTooltip = () => {
    const idx = hoveredIndex();
    const point = idx !== null ? series()[idx] : undefined;
    if (!point) return null;
    const masked = amountPrivacyEnabled();
    const pal = chartPalette();
    const sym = symbol();
    const rateText = formatSavingsRate(point.savings_rate_pct, t("reports.savings.noRate"), masked);
    return (
      <PlotTooltipCard
        testID="savings-rate-tooltip"
        title={point.period}
        rows={[
          {
            label: t("reports.savings.netSurplus"),
            value: formatChartAmount(point.net_surplus_cents, masked, sym),
            color: point.net_surplus_cents >= 0 ? pal.income : pal.expense,
            strong: true,
          },
          {
            label: t("reports.savings.savingsRate"),
            value: rateText,
            color: pal.primary,
          },
        ]}
        minWidth={170}
      />
    );
  };

  return (
    <View testID="savings-rate-card" class="rounded-[12px] border border-border bg-card p-4 gap-3">
      <Text class="text-[15px] font-semibold text-card-foreground">
        {t("reports.savings.title")}
      </Text>
      <Text class="text-[12px] text-muted-foreground">{t("reports.savings.note")}</Text>

      <If
        when={series().length > 0}
        else={
          <View testID="savings-rate-empty" class="py-10 items-center justify-center">
            <Text class="text-[13px] text-muted-foreground">{t("reports.savings.empty")}</Text>
          </View>
        }
      >
        <View class="gap-2">
          <View class="flex-row flex-wrap items-center justify-between gap-3">
            <View class="flex-row items-center gap-5">
              <PlotKpiCell
                testID="savings-rate-surplus"
                label={t("reports.savings.netSurplus")}
                value={formatAmount(overall().net_surplus_cents, currency())}
                color={
                  overall().net_surplus_cents >= 0 ? chartPalette().income : chartPalette().expense
                }
              />
              <PlotKpiCell
                testID="savings-rate-overall"
                label={t("reports.savings.savingsRate")}
                value={overallRateText()}
                color={chartPalette().primary}
              />
            </View>
            <View class="flex-row items-center gap-4">
              <PlotLegendDot
                color={chartPalette().income}
                label={t("reports.savings.netSurplus")}
              />
              <PlotLegendDot
                color={chartPalette().primary}
                label={t("reports.savings.savingsRate")}
                dashed
              />
            </View>
          </View>

          <Plot
            testID="savings-rate-plot"
            data={plotData()}
            xScale={{ type: "band", paddingInner: 0.34, paddingOuter: 0.16 }}
            yScale={{ type: "linear", domain: amountDomain() }}
            y2Scale={{ type: "linear", domain: rateDomain() }}
            colorScale={{
              type: "ordinal",
              domain: ["pos", "neg"],
              range: [chartPalette().income, chartPalette().expense],
            }}
            accessibilityLabel={plotA11yLabel(t("reports.savings.title"), series().length)}
            onHoverChange={(ev) => {
              hoveredIndex.set(ev.index);
            }}
            tooltipContent={renderTooltip()}
            tooltipPlacement="pointer"
            style={{
              height: 240,
              marginLeft: sideMargin(),
              marginRight: sideMargin(),
              marginBottom: marginBottom(),
            }}
          >
            <Grid y={amountTicks()} style={{ stroke: chartPalette().grid, strokeWidth: 1 }} />
            <If when={amountDomain()[0] < 0 && amountDomain()[1] > 0}>
              <Grid y={[0]} style={{ stroke: chartPalette().baseline, strokeWidth: 1 }} />
            </If>
            <Bar
              value="net_surplus_cents"
              color={hasNegativeSurplus() ? "surplus_sign" : undefined}
              cornerRadii={{ topLeft: 4, topRight: 4 }}
              backgroundStyle={
                hasNegativeSurplus() ? undefined : softBarFill(chartPalette().income, "to top")
              }
            />
            <Line
              y={(d: { savings_rate_pct: number | null }) => d.savings_rate_pct ?? Number.NaN}
              scale="y2"
              style={{ stroke: chartPalette().primary, strokeWidth: 2 }}
            />
            <PlotAxis
              placement="left"
              tickValues={amountTicks()}
              format={axisAmountFormatter(amountPrivacyEnabled())}
              labelStyle={{
                width: sideMargin() - 4,
                paddingRight: 6,
                textAlign: "right",
                fontSize: 11,
                color: chartPalette().ticks,
              }}
            />
            <PlotAxis
              placement="right"
              scale="y2"
              tickValues={rateTicks()}
              format={axisRateFormatter(amountPrivacyEnabled())}
              labelStyle={{
                width: sideMargin() - 4,
                paddingLeft: 6,
                textAlign: "left",
                fontSize: 11,
                color: chartPalette().primary,
              }}
            />
            <PlotAxis
              placement="bottom"
              format={((g) =>
                categoryAxisLabelFormatter(series(), (d) =>
                  g === "year" ? d.period : monthTickLabel(d.period),
                ))(props.granularity())}
              labelStyle={{ paddingTop: 6, fontSize: 11, color: chartPalette().ticks }}
            />
          </Plot>
        </View>
      </If>
    </View>
  );
}
