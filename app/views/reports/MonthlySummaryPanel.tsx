import { signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Bar, Grid, Plot, PlotAxis } from "nsh/base/plot";
import { t } from "nsh/i18n";
import { amountPrivacyEnabled, formatAmount } from "../../money";
import { baseCurrency, currencyByCode } from "../../state/referenceStore";
import { isPhoneTier } from "../../state/responsive";
import { PlotLegendDot, PlotTooltipCard, type PlotTooltipRow } from "../../components/PlotParts";
import {
  axisAmountFormatter,
  categoryAxisLabelFormatter,
  chartPalette,
  formatChartAmount,
  linearTicks,
  niceAxisMax,
  plotA11yLabel,
  softBarFill,
} from "../../components/plot";
import { monthTickLabel } from "./chartHelpers";
import {
  formatPeriodChange,
  lookupMonthly,
  lookupYear,
  periodChange,
  previousMonthKey,
  previousYearKey,
  sameMonthLastYearKey,
  type MonthlyDataset,
  type MonthlyGranularity,
} from "./reportTrends";
import type { MonthlySummary } from "../../types";

export function MonthlySummaryPanel(props: {
  rawRows: () => MonthlySummary[];
  displayRows: () => MonthlySummary[];
  trendDatasets: () => MonthlyDataset[];
  granularity: () => MonthlyGranularity;
  onGranularityChange: (g: MonthlyGranularity) => void;
}) {
  const hoveredIndex = signal<number | null>(null);
  const currency = () => currencyByCode(baseCurrency());
  const symbol = () => currency()?.symbol ?? "¥";

  const totals = () => {
    let income = 0;
    let expense = 0;
    let refund = 0;
    for (const m of props.rawRows()) {
      income += m.income_cents;
      expense += m.expense_cents;
      refund += m.refund_cents;
    }
    return { income, expense, refund, net: income - expense + refund };
  };

  const maxVal = () => {
    let m = 0;
    for (const r of props.displayRows()) {
      if (r.income_cents > m) m = r.income_cents;
      if (r.expense_cents > m) m = r.expense_cents;
      if (r.refund_cents > m) m = r.refund_cents;
    }
    return niceAxisMax(m, 1.18);
  };

  const yDomain = (): [number, number] => [0, maxVal()];
  const yTicks = () => linearTicks(yDomain(), 4);

  const trendText = (
    current: number,
    baseline: number | null,
    kind: "mom" | "yoy" | "prevYear",
    masked: boolean,
  ): string | null => {
    const change = periodChange(current, baseline);
    if (change === null) return null;
    const formatted = formatPeriodChange(change, masked);
    if (kind === "prevYear") return t("reports.monthly.vsPrevYear", { change: formatted });
    if (kind === "mom") return t("reports.monthly.mom", { change: formatted });
    return t("reports.monthly.yoy", { change: formatted });
  };

  const trendLinesFor = (row: MonthlySummary, masked: boolean): string[] => {
    const datasets = props.trendDatasets();
    if (props.granularity() === "year") {
      const baseline = lookupYear(datasets, previousYearKey(row.month));
      const lines = [
        trendText(row.income_cents, baseline?.income_cents ?? null, "prevYear", masked),
        trendText(row.expense_cents, baseline?.expense_cents ?? null, "prevYear", masked),
      ];
      const labels = [t("reports.monthly.income"), t("reports.monthly.expense")];
      return lines.flatMap((text, i) => (text === null ? [] : [`${labels[i]}: ${text}`]));
    }
    const prevMonth = lookupMonthly(datasets, previousMonthKey(row.month));
    const lastYear = lookupMonthly(datasets, sameMonthLastYearKey(row.month));
    const kinds: ("income" | "expense")[] = ["income", "expense"];
    return kinds.flatMap((kind) => {
      const current = kind === "income" ? row.income_cents : row.expense_cents;
      const parts = [
        trendText(
          current,
          kind === "income"
            ? (prevMonth?.income_cents ?? null)
            : (prevMonth?.expense_cents ?? null),
          "mom",
          masked,
        ),
        trendText(
          current,
          kind === "income" ? (lastYear?.income_cents ?? null) : (lastYear?.expense_cents ?? null),
          "yoy",
          masked,
        ),
      ].filter((part): part is string => part !== null);
      if (parts.length === 0) return [];
      return [`${t(`reports.monthly.${kind}`)}: ${parts.join(" · ")}`];
    });
  };

  const renderTooltip = () => {
    const idx = hoveredIndex();
    const rows = props.displayRows();
    const row = idx !== null ? rows[idx] : undefined;
    if (!row) return null;
    const masked = amountPrivacyEnabled();
    const pal = chartPalette();
    const sym = symbol();
    const net = row.income_cents - row.expense_cents + row.refund_cents;
    const tipRows: PlotTooltipRow[] = [
      {
        label: t("reports.monthly.income"),
        value: formatChartAmount(row.income_cents, masked, sym),
        color: pal.income,
      },
      {
        label: t("reports.monthly.expense"),
        value: formatChartAmount(row.expense_cents, masked, sym),
        color: pal.expense,
      },
      {
        label: t("reports.monthly.refund"),
        value: formatChartAmount(row.refund_cents, masked, sym),
        color: pal.refund,
      },
      {
        label: t("reports.monthly.net", { amount: "" }).replace(/[:：]\s*$/, ""),
        value: formatChartAmount(net, masked, sym),
        strong: true,
      },
    ];
    const trends = trendLinesFor(row, masked);
    return (
      <PlotTooltipCard
        testID="monthly-tooltip"
        title={row.month}
        rows={tipRows}
        footer={trends.length > 0 ? trends.join(" | ") : null}
        minWidth={190}
      />
    );
  };

  return (
    <View testID="monthly-card" class="rounded-[12px] border border-border bg-card p-4 gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <Text class="text-[15px] font-semibold text-card-foreground">
          {t("reports.monthly.title")}
        </Text>
        <View class="flex-row items-center rounded-[7px] border border-border bg-background p-0.5 gap-0.5">
          <Button
            testID="monthly-granularity-month"
            class={`h-6 px-2.5 rounded-[5px] items-center justify-center ${
              props.granularity() === "month"
                ? "bg-primary/15 border border-primary/40"
                : "hover:bg-accent"
            }`}
            onPress={() => {
              props.onGranularityChange("month");
            }}
          >
            <Text
              class={`text-[11px] ${
                props.granularity() === "month"
                  ? "text-primary font-semibold"
                  : "text-muted-foreground"
              }`}
            >
              {t("reports.monthly.granularityMonth")}
            </Text>
          </Button>
          <Button
            testID="monthly-granularity-year"
            class={`h-6 px-2.5 rounded-[5px] items-center justify-center ${
              props.granularity() === "year"
                ? "bg-primary/15 border border-primary/40"
                : "hover:bg-accent"
            }`}
            onPress={() => {
              props.onGranularityChange("year");
            }}
          >
            <Text
              class={`text-[11px] ${
                props.granularity() === "year"
                  ? "text-primary font-semibold"
                  : "text-muted-foreground"
              }`}
            >
              {t("reports.monthly.granularityYear")}
            </Text>
          </Button>
        </View>
      </View>

      <Text class="text-[12px] text-muted-foreground">{t("reports.monthly.note")}</Text>

      <If
        when={props.rawRows().length > 0}
        else={
          <View testID="monthly-empty" class="py-10 items-center justify-center">
            <Text class="text-[13px] text-muted-foreground">{t("reports.monthly.empty")}</Text>
          </View>
        }
      >
        <View class="gap-2">
          <Text testID="reports-monthly-totals" class="text-[12px] text-foreground tabular-nums">
            {t("reports.monthly.totals", {
              income: formatAmount(totals().income, currency()),
              expense: formatAmount(totals().expense, currency()),
              refund: formatAmount(totals().refund, currency()),
              net: formatAmount(totals().net, currency()),
            })}
          </Text>

          <View class="flex-row items-center gap-4">
            <PlotLegendDot color={chartPalette().income} label={t("reports.monthly.income")} />
            <PlotLegendDot color={chartPalette().expense} label={t("reports.monthly.expense")} />
            <PlotLegendDot color={chartPalette().refund} label={t("reports.monthly.refund")} />
          </View>

          <Plot
            testID="monthly-bar-plot"
            data={props.displayRows()}
            xScale={{ type: "band", paddingInner: 0.24, paddingOuter: 0.14 }}
            yScale={{ type: "linear", domain: yDomain() }}
            accessibilityLabel={plotA11yLabel(
              t("reports.monthly.title"),
              props.displayRows().length,
            )}
            onHoverChange={(ev) => {
              hoveredIndex.set(ev.index);
            }}
            tooltipContent={renderTooltip()}
            tooltipPlacement="pointer"
            style={
              isPhoneTier()
                ? { height: 260, marginLeft: 44, marginRight: 8, marginBottom: 24 }
                : { height: 260, marginLeft: 56, marginRight: 16, marginBottom: 26 }
            }
          >
            <Grid y={yTicks()} style={{ stroke: chartPalette().grid, strokeWidth: 1 }} />
            <Bar
              value="income_cents"
              cornerRadii={{ topLeft: 4, topRight: 4 }}
              backgroundStyle={softBarFill(chartPalette().income, "to top")}
            />
            <Bar
              value="expense_cents"
              cornerRadii={{ topLeft: 4, topRight: 4 }}
              backgroundStyle={softBarFill(chartPalette().expense, "to top")}
            />
            <Bar
              value="refund_cents"
              cornerRadii={{ topLeft: 4, topRight: 4 }}
              backgroundStyle={softBarFill(chartPalette().refund, "to top")}
            />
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
              format={((g) =>
                categoryAxisLabelFormatter(props.displayRows(), (d) =>
                  g === "year" ? d.month : monthTickLabel(d.month),
                ))(props.granularity())}
              labelStyle={{ paddingTop: 6, fontSize: 11, color: chartPalette().ticks }}
            />
          </Plot>
        </View>
      </If>
    </View>
  );
}
