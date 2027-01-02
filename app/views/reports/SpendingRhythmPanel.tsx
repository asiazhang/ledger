import { computed, signal, Text, View } from "nsh";
import { Button, type DataTableSort } from "nsh/base";
import { Bar, Grid, Plot, PlotAxis } from "nsh/base/plot";
import { t, type TranslationKey } from "nsh/i18n";
import {
  compareNullableNumber,
  compareNullableText,
  nextTableSort,
  sortRows,
} from "../../components";
import { amountPrivacyEnabled, formatAmount } from "../../money";
import { baseCurrency, currencyByCode } from "../../state/referenceStore";
import { isPhoneTier } from "../../state/responsive";
import { PlotKpiCell, PlotTooltipCard } from "../../components/PlotParts";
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
import { ReportSortHeader } from "./ReportSortHeader";
import { RHYTHM_TOP_N_OPTIONS, type RhythmWeekdayMode } from "./reportsSession";
import type { SpendingRhythmReport, TopExpenseRow } from "../../types";

interface WeekdayPoint {
  weekday: number;
  label: string;
  amount_cents: number;
}

export function SpendingRhythmPanel(props: {
  report: () => SpendingRhythmReport;
  topN: () => number;
  weekdayMode: () => RhythmWeekdayMode;
  onTopNChange: (n: number) => void;
  onWeekdayModeChange: (mode: RhythmWeekdayMode) => void;
  onDrilldown: (row: TopExpenseRow) => void;
}) {
  const hoveredIndex = signal<number | null>(null);
  const tableSort = signal<DataTableSort | null>({ key: "amount", direction: "descending" });
  const handleSort = (key: string, defaultDir: "ascending" | "descending") => {
    tableSort.set(nextTableSort(tableSort(), key, defaultDir));
  };
  const sortedTopExpenses = computed(() =>
    sortRows(props.report().top_expenses, tableSort(), {
      date: (a, b, dir) => compareNullableText(a.date, b.date, dir),
      category: (a, b, dir) => compareNullableText(a.category_name, b.category_name, dir),
      merchant: (a, b, dir) => compareNullableText(a.merchant_name, b.merchant_name, dir),
      amount: (a, b, dir) => compareNullableNumber(a.net_amount_cents, b.net_amount_cents, dir),
    }),
  );
  const currency = () => currencyByCode(baseCurrency());
  const symbol = () => currency()?.symbol ?? "¥";

  const isEmpty = () => {
    const r = props.report();
    return r.total_net_expense_cents === 0 && r.top_expenses.length === 0;
  };

  const weekdayData = (): WeekdayPoint[] =>
    props.report().weekday_rows.map((r) => ({
      weekday: r.weekday,
      label: t(`reports.rhythm.weekdays.${r.weekday}` as TranslationKey),
      amount_cents:
        props.weekdayMode() === "avg"
          ? Math.round(r.amount_cents / Math.max(1, r.day_count))
          : r.amount_cents,
    }));

  const maxWeekday = () => {
    let m = 0;
    for (const d of weekdayData()) {
      if (d.amount_cents > m) m = d.amount_cents;
    }
    return niceAxisMax(m, 1.2);
  };

  const yDomain = (): [number, number] => [0, maxWeekday()];
  const yTicks = () => linearTicks(yDomain(), 4);

  const renderTooltip = () => {
    const idx = hoveredIndex();
    const pt = idx !== null ? weekdayData()[idx] : undefined;
    if (!pt) return null;
    const masked = amountPrivacyEnabled();
    const pal = chartPalette();
    return (
      <PlotTooltipCard
        testID="rhythm-tooltip"
        title={pt.label}
        rows={[
          {
            label:
              props.weekdayMode() === "avg"
                ? t("reports.rhythm.modeAvg")
                : t("reports.rhythm.modeTotal"),
            value: formatChartAmount(pt.amount_cents, masked, symbol()),
            color: pal.expense,
            strong: true,
          },
        ]}
        minWidth={150}
      />
    );
  };

  return (
    <View
      testID="spending-rhythm-card"
      class="rounded-[12px] border border-border bg-card p-4 gap-3"
    >
      <Text class="text-[15px] font-semibold text-card-foreground">
        {t("reports.rhythm.title")}
      </Text>
      <Text class="text-[12px] text-muted-foreground">{t("reports.rhythm.note")}</Text>

      <If
        when={!isEmpty()}
        else={
          <View testID="spending-rhythm-empty" class="py-10 items-center justify-center">
            <Text class="text-[13px] text-muted-foreground">{t("reports.rhythm.empty")}</Text>
          </View>
        }
      >
        <View class="gap-4">
          <View class="flex-row flex-wrap items-start gap-8">
            <PlotKpiCell
              testID="rhythm-daily-avg"
              label={t("reports.rhythm.dailyAvg")}
              value={formatAmount(props.report().daily_avg_cents, currency())}
            />
            <PlotKpiCell
              testID="rhythm-monthly-avg"
              label={t("reports.rhythm.monthlyAvg")}
              value={formatAmount(props.report().monthly_avg_cents, currency())}
            />
            <View class="gap-0.5 min-w-[100px]">
              <Text class="text-[11px] text-muted-foreground">{t("reports.rhythm.peakDay")}</Text>
              <Text
                testID="rhythm-peak-amount"
                class="text-[13px] font-semibold tabular-nums text-foreground"
              >
                {props.report().peak_date
                  ? formatAmount(props.report().peak_amount_cents, currency())
                  : "—"}
              </Text>
              <If when={props.report().peak_date !== null}>
                <Text class="text-[11px] text-muted-foreground tabular-nums">
                  {props.report().peak_date ?? ""}
                </Text>
              </If>
            </View>
          </View>

          <View class="gap-2">
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-[13px] font-semibold text-foreground">
                {t("reports.rhythm.weekdayTitle")}
              </Text>
              <View class="flex-row items-center rounded-[7px] border border-border bg-background p-0.5 gap-0.5">
                <Button
                  testID="rhythm-weekday-total"
                  class={`h-6 px-2.5 rounded-[5px] items-center justify-center ${
                    props.weekdayMode() === "total"
                      ? "bg-primary/15 border border-primary/40"
                      : "hover:bg-accent"
                  }`}
                  onPress={() => {
                    props.onWeekdayModeChange("total");
                  }}
                >
                  <Text
                    class={`text-[11px] ${
                      props.weekdayMode() === "total"
                        ? "text-primary font-semibold"
                        : "text-muted-foreground"
                    }`}
                  >
                    {t("reports.rhythm.modeTotal")}
                  </Text>
                </Button>
                <Button
                  testID="rhythm-weekday-avg"
                  class={`h-6 px-2.5 rounded-[5px] items-center justify-center ${
                    props.weekdayMode() === "avg"
                      ? "bg-primary/15 border border-primary/40"
                      : "hover:bg-accent"
                  }`}
                  onPress={() => {
                    props.onWeekdayModeChange("avg");
                  }}
                >
                  <Text
                    class={`text-[11px] ${
                      props.weekdayMode() === "avg"
                        ? "text-primary font-semibold"
                        : "text-muted-foreground"
                    }`}
                  >
                    {t("reports.rhythm.modeAvg")}
                  </Text>
                </Button>
              </View>
            </View>

            <Plot
              testID="rhythm-weekday-plot"
              data={weekdayData()}
              xScale={{ type: "band", paddingInner: 0.34, paddingOuter: 0.16 }}
              yScale={{ type: "linear", domain: yDomain() }}
              accessibilityLabel={plotA11yLabel(
                t("reports.rhythm.weekdayTitle"),
                weekdayData().length,
              )}
              onHoverChange={(ev) => {
                hoveredIndex.set(ev.index);
              }}
              tooltipContent={renderTooltip()}
              tooltipPlacement="pointer"
              style={
                isPhoneTier()
                  ? { height: 200, marginLeft: 44, marginRight: 8, marginBottom: 24 }
                  : { height: 200, marginLeft: 56, marginRight: 16, marginBottom: 26 }
              }
            >
              <Grid y={yTicks()} style={{ stroke: chartPalette().grid, strokeWidth: 1 }} />
              <Bar
                value="amount_cents"
                cornerRadii={{ topLeft: 4, topRight: 4 }}
                backgroundStyle={softBarFill(chartPalette().expense, "to top")}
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
                format={categoryAxisLabelFormatter(weekdayData(), (d) => d.label)}
                labelStyle={{ paddingTop: 6, fontSize: 11, color: chartPalette().ticks }}
              />
            </Plot>
          </View>

          <View class="gap-2">
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <Text class="text-[13px] font-semibold text-foreground">
                {t("reports.rhythm.topTitle")}
              </Text>
              <View
                testID="rhythm-topn"
                class="flex-row items-center rounded-[7px] border border-border bg-background p-0.5 gap-0.5"
              >
                <Each of={RHYTHM_TOP_N_OPTIONS} key={(n) => String(n)}>
                  {(n) => {
                    const active = () => props.topN() === n();
                    return (
                      <Button
                        testID={`rhythm-topn-${n()}`}
                        class={`h-6 px-2.5 rounded-[5px] items-center justify-center ${
                          active() ? "bg-primary/15 border border-primary/40" : "hover:bg-accent"
                        }`}
                        onPress={() => {
                          props.onTopNChange(n());
                        }}
                      >
                        <Text
                          class={`text-[11px] ${
                            active() ? "text-primary font-semibold" : "text-muted-foreground"
                          }`}
                        >
                          {t("reports.rhythm.topOption", { n: n() })}
                        </Text>
                      </Button>
                    );
                  }}
                </Each>
              </View>
            </View>

            <View testID="top-expense-table" class={isPhoneTier() ? "gap-2" : "gap-1"}>
              <If
                when={isPhoneTier()}
                else={
                  <View class="gap-1">
                    <View
                      testID="top-expense-table-header"
                      class="flex-row items-center px-2 py-1.5 border-b border-border gap-2"
                    >
                      <ReportSortHeader
                        testID="top-expense-sort-date"
                        label={t("reports.rhythm.columns.date")}
                        columnKey="date"
                        sort={tableSort}
                        onSort={handleSort}
                        class="w-[84px] shrink-0"
                      />
                      <ReportSortHeader
                        testID="top-expense-sort-category"
                        label={t("reports.rhythm.columns.category")}
                        columnKey="category"
                        sort={tableSort}
                        onSort={handleSort}
                        defaultDirection="ascending"
                        class="w-[88px] shrink-0"
                      />
                      <ReportSortHeader
                        testID="top-expense-sort-merchant"
                        label={t("reports.rhythm.columns.merchant")}
                        columnKey="merchant"
                        sort={tableSort}
                        onSort={handleSort}
                        defaultDirection="ascending"
                        class="w-[88px] shrink-0"
                      />
                      <Text class="flex-1 min-w-0 text-[11px] font-medium text-muted-foreground truncate">
                        {t("reports.rhythm.columns.note")}
                      </Text>
                      <ReportSortHeader
                        testID="top-expense-sort-amount"
                        label={t("reports.rhythm.columns.amount")}
                        columnKey="amount"
                        sort={tableSort}
                        onSort={handleSort}
                        align="end"
                        class="w-[88px] shrink-0"
                      />
                    </View>
                    <Each of={sortedTopExpenses()} key={(r) => r.transaction_id}>
                      {(row) => (
                        <Button
                          testID={`top-expense-row-${row().transaction_id}`}
                          class="flex-row items-center px-2 py-2 rounded-[8px] hover:bg-accent gap-2"
                          onPress={() => {
                            props.onDrilldown(row());
                          }}
                        >
                          <Text class="w-[84px] shrink-0 text-[12px] text-muted-foreground tabular-nums">
                            {row().date}
                          </Text>
                          <Text class="w-[88px] shrink-0 text-[12px] text-foreground truncate text-left">
                            {row().category_name}
                          </Text>
                          <Text class="w-[88px] shrink-0 text-[12px] text-muted-foreground truncate text-left">
                            {row().merchant_name ?? "—"}
                          </Text>
                          <Text class="flex-1 min-w-0 text-[12px] text-muted-foreground truncate text-left">
                            {row().note ?? "—"}
                          </Text>
                          <Text
                            testID="top-expense-amount"
                            class="w-[88px] shrink-0 text-right text-[12px] font-medium text-foreground tabular-nums"
                          >
                            {formatAmount(row().net_amount_cents, currency())}
                          </Text>
                        </Button>
                      )}
                    </Each>
                  </View>
                }
              >
                <Each of={props.report().top_expenses} key={(r) => r.transaction_id}>
                  {(row) => (
                    <Button
                      testID={`top-expense-row-${row().transaction_id}`}
                      class="w-full flex-col items-stretch gap-1 px-3 py-2.5 rounded-[8px] border border-border/70 bg-background/50 active:bg-accent"
                      onPress={() => {
                        props.onDrilldown(row());
                      }}
                    >
                      <View class="flex-row items-center justify-between gap-2 min-w-0">
                        <Text class="flex-1 min-w-0 text-[13px] font-medium text-foreground truncate text-left">
                          {row().category_name}
                        </Text>
                        <Text
                          testID="top-expense-amount"
                          class="shrink-0 text-[13px] font-semibold text-foreground tabular-nums"
                        >
                          {formatAmount(row().net_amount_cents, currency())}
                        </Text>
                      </View>
                      <View class="flex-row items-center justify-between gap-2 min-w-0">
                        <Text class="flex-1 min-w-0 text-[11px] text-muted-foreground truncate text-left">
                          {[row().merchant_name, row().note].filter(Boolean).join(" · ") || "—"}
                        </Text>
                        <Text class="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                          {row().date}
                        </Text>
                      </View>
                    </Button>
                  )}
                </Each>
              </If>
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}
