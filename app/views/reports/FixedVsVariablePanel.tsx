import { computed, signal, Text, View } from "nsh";
import { Button, type DataTableSort } from "nsh/base";
import { Bar, Grid, Plot, PlotAxis } from "nsh/base/plot";
import { t } from "nsh/i18n";
import {
  compareNullableNumber,
  compareNullableText,
  nextTableSort,
  sortRows,
} from "../../components";
import { amountPrivacyEnabled, AMOUNT_PRIVACY_MASK, formatAmount } from "../../money";
import { baseCurrency, currencyByCode } from "../../state/referenceStore";
import { isPhoneTier } from "../../state/responsive";
import { PlotKpiCell, PlotLegendDot, PlotTooltipCard } from "../../components/PlotParts";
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
import { ReportSortHeader } from "./ReportSortHeader";
import type { FixedExpenseSourceRow, FixedVsVariableReport } from "../../types";

export function FixedVsVariablePanel(props: {
  report: () => FixedVsVariableReport;
  onDrilldown: (row: FixedExpenseSourceRow) => void;
}) {
  const hoveredIndex = signal<number | null>(null);
  const tableSort = signal<DataTableSort | null>({ key: "net", direction: "descending" });
  const handleSort = (key: string, defaultDir: "ascending" | "descending") => {
    tableSort.set(nextTableSort(tableSort(), key, defaultDir));
  };
  const sortedSources = computed(() =>
    sortRows(props.report().sources, tableSort(), {
      source: (a, b, dir) => compareNullableText(a.source_name, b.source_name, dir),
      category: (a, b, dir) => compareNullableText(a.category_name, b.category_name, dir),
      gross: (a, b, dir) =>
        compareNullableNumber(a.gross_expense_cents, b.gross_expense_cents, dir),
      refund: (a, b, dir) => compareNullableNumber(a.refund_cents, b.refund_cents, dir),
      net: (a, b, dir) => compareNullableNumber(a.net_expense_cents, b.net_expense_cents, dir),
      count: (a, b, dir) => compareNullableNumber(a.transaction_count, b.transaction_count, dir),
    }),
  );
  const currency = () => currencyByCode(baseCurrency());
  const symbol = () => currency()?.symbol ?? "¥";

  const isEmpty = () => {
    const r = props.report();
    return r.months.length === 0 && r.fixed_total_cents === 0 && r.variable_total_cents === 0;
  };

  const fixedRatioText = () => {
    if (amountPrivacyEnabled()) return AMOUNT_PRIVACY_MASK;
    const r = props.report();
    if (r.total_net_expense_cents <= 0) return t("reports.fixedVsVariable.noShare");
    return `${((r.fixed_total_cents / r.total_net_expense_cents) * 100).toFixed(1)}%`;
  };

  const maxTotal = () => {
    let m = 0;
    for (const row of props.report().months) {
      const sum = row.fixed_cents + row.variable_cents;
      if (sum > m) m = sum;
    }
    return niceAxisMax(m, 1.18);
  };

  const yDomain = (): [number, number] => [0, maxTotal()];
  const yTicks = () => linearTicks(yDomain(), 4);

  const sourceBadgeClass = (kind: FixedExpenseSourceRow["source_kind"]) => {
    switch (kind) {
      case "policy":
        return "bg-primary/15 text-primary";
      case "subscription":
        return "bg-success/15 text-success";
      case "installment":
        return "bg-warning/15 text-warning";
    }
  };

  const renderTooltip = () => {
    const idx = hoveredIndex();
    const row = idx !== null ? props.report().months[idx] : undefined;
    if (!row) return null;
    const masked = amountPrivacyEnabled();
    const pal = chartPalette();
    const sym = symbol();
    return (
      <PlotTooltipCard
        testID="fixed-vs-variable-tooltip"
        title={row.month}
        rows={[
          {
            label: t("reports.fixedVsVariable.fixed"),
            value: formatChartAmount(row.fixed_cents, masked, sym),
            color: pal.primary,
          },
          {
            label: t("reports.fixedVsVariable.variable"),
            value: formatChartAmount(row.variable_cents, masked, sym),
            color: pal.expense,
          },
          {
            label: t("reports.fixedVsVariable.total"),
            value: formatChartAmount(row.total_cents, masked, sym),
            strong: true,
          },
        ]}
        minWidth={175}
      />
    );
  };

  return (
    <View
      testID="fixed-vs-variable-card"
      class="rounded-[12px] border border-border bg-card p-4 gap-3"
    >
      <Text class="text-[15px] font-semibold text-card-foreground">
        {t("reports.fixedVsVariable.title")}
      </Text>
      <Text class="text-[12px] text-muted-foreground">{t("reports.fixedVsVariable.note")}</Text>

      <If
        when={!isEmpty()}
        else={
          <View testID="fixed-vs-variable-empty" class="py-10 items-center justify-center">
            <Text class="text-[13px] text-muted-foreground">
              {t("reports.fixedVsVariable.empty")}
            </Text>
          </View>
        }
      >
        <View class="gap-4">
          <View class="flex-row flex-wrap items-center justify-between gap-4">
            <View class="flex-row flex-wrap items-center gap-6">
              <PlotKpiCell
                testID="fixed-total-amount"
                label={t("reports.fixedVsVariable.fixed")}
                value={formatAmount(props.report().fixed_total_cents, currency())}
                color={chartPalette().primary}
              />
              <PlotKpiCell
                testID="variable-total-amount"
                label={t("reports.fixedVsVariable.variable")}
                value={formatAmount(props.report().variable_total_cents, currency())}
                color={chartPalette().expense}
              />
              <PlotKpiCell
                testID="fixed-variable-sum"
                label={t("reports.fixedVsVariable.total")}
                value={formatAmount(props.report().total_net_expense_cents, currency())}
              />
              <PlotKpiCell
                testID="fixed-share-ratio"
                label={t("reports.fixedVsVariable.fixedShare")}
                value={fixedRatioText()}
              />
            </View>
            <View class="flex-row items-center gap-4">
              <PlotLegendDot
                color={chartPalette().primary}
                label={t("reports.fixedVsVariable.fixed")}
              />
              <PlotLegendDot
                color={chartPalette().expense}
                label={t("reports.fixedVsVariable.variable")}
              />
            </View>
          </View>

          <Plot
            testID="fixed-vs-variable-plot"
            data={props.report().months}
            xScale={{ type: "band", paddingInner: 0.3, paddingOuter: 0.16 }}
            yScale={{ type: "linear", domain: yDomain() }}
            accessibilityLabel={plotA11yLabel(
              t("reports.fixedVsVariable.title"),
              props.report().months.length,
            )}
            onHoverChange={(ev) => {
              hoveredIndex.set(ev.index);
            }}
            tooltipContent={renderTooltip()}
            tooltipPlacement="pointer"
            style={
              isPhoneTier()
                ? { height: 220, marginLeft: 44, marginRight: 8, marginBottom: 24 }
                : { height: 220, marginLeft: 56, marginRight: 16, marginBottom: 26 }
            }
          >
            <Grid y={yTicks()} style={{ stroke: chartPalette().grid, strokeWidth: 1 }} />
            <Bar
              value="fixed_cents"
              stack="expense"
              backgroundStyle={softBarFill(chartPalette().primary, "to top")}
            />
            <Bar
              value="variable_cents"
              stack="expense"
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
              format={categoryAxisLabelFormatter(props.report().months, (d) =>
                monthTickLabel(d.month),
              )}
              labelStyle={{ paddingTop: 6, fontSize: 11, color: chartPalette().ticks }}
            />
          </Plot>

          <View class="gap-2">
            <Text class="text-[13px] font-semibold text-foreground">
              {t("reports.fixedVsVariable.sourcesTitle")}
            </Text>
            <If
              when={props.report().sources.length > 0}
              else={
                <View testID="fixed-sources-empty" class="py-6 items-center justify-center">
                  <Text class="text-[12px] text-muted-foreground">
                    {t("reports.fixedVsVariable.sourcesEmpty")}
                  </Text>
                </View>
              }
            >
              <View testID="fixed-sources-table" class={isPhoneTier() ? "gap-2" : "gap-1"}>
                <If
                  when={isPhoneTier()}
                  else={
                    <View class="gap-1">
                      <View
                        testID="fixed-sources-header"
                        class="flex-row items-center px-2 py-1.5 border-b border-border gap-2"
                      >
                        <ReportSortHeader
                          testID="fixed-sources-sort-source"
                          label={t("reports.fixedVsVariable.columns.source")}
                          columnKey="source"
                          sort={tableSort}
                          onSort={handleSort}
                          defaultDirection="ascending"
                          class="flex-1 min-w-0"
                        />
                        <ReportSortHeader
                          testID="fixed-sources-sort-category"
                          label={t("reports.fixedVsVariable.columns.category")}
                          columnKey="category"
                          sort={tableSort}
                          onSort={handleSort}
                          defaultDirection="ascending"
                          class="w-[72px] shrink-0"
                        />
                        <ReportSortHeader
                          testID="fixed-sources-sort-gross"
                          label={t("reports.fixedVsVariable.columns.gross")}
                          columnKey="gross"
                          sort={tableSort}
                          onSort={handleSort}
                          align="end"
                          class="w-[80px] shrink-0"
                        />
                        <ReportSortHeader
                          testID="fixed-sources-sort-refund"
                          label={t("reports.fixedVsVariable.columns.refund")}
                          columnKey="refund"
                          sort={tableSort}
                          onSort={handleSort}
                          align="end"
                          class="w-[76px] shrink-0"
                        />
                        <ReportSortHeader
                          testID="fixed-sources-sort-net"
                          label={t("reports.fixedVsVariable.columns.net")}
                          columnKey="net"
                          sort={tableSort}
                          onSort={handleSort}
                          align="end"
                          class="w-[80px] shrink-0"
                        />
                        <ReportSortHeader
                          testID="fixed-sources-sort-count"
                          label={t("reports.fixedVsVariable.columns.count")}
                          columnKey="count"
                          sort={tableSort}
                          onSort={handleSort}
                          align="end"
                          class="w-[36px] shrink-0"
                        />
                      </View>
                      <Each
                        of={sortedSources()}
                        key={(row) => `${row.source_kind}:${row.source_id}`}
                      >
                        {(row) => (
                          <Button
                            testID={`fixed-source-row-${row().source_id}`}
                            class="flex-row items-center px-2 py-2 rounded-[8px] hover:bg-accent gap-2"
                            onPress={() => {
                              props.onDrilldown(row());
                            }}
                          >
                            <View class="flex-1 flex-row items-center gap-1.5 min-w-0">
                              <View
                                class={`shrink-0 px-1.5 py-0.5 rounded-[4px] ${sourceBadgeClass(row().source_kind)}`}
                              >
                                <Text class="text-[10px] font-medium">
                                  {t(`reports.fixedVsVariable.sourceKinds.${row().source_kind}`)}
                                </Text>
                              </View>
                              <Text
                                testID="fixed-source-name"
                                class="flex-1 min-w-0 text-[13px] text-foreground truncate text-left"
                              >
                                {row().source_name}
                              </Text>
                            </View>
                            <Text class="w-[72px] shrink-0 text-[12px] text-muted-foreground truncate text-left">
                              {row().category_name}
                            </Text>
                            <Text class="w-[80px] shrink-0 text-right text-[12px] text-foreground tabular-nums truncate">
                              {formatAmount(row().gross_expense_cents, currency())}
                            </Text>
                            <Text class="w-[76px] shrink-0 text-right text-[12px] text-muted-foreground tabular-nums truncate">
                              {row().refund_cents > 0
                                ? `-${formatAmount(row().refund_cents, currency())}`
                                : "—"}
                            </Text>
                            <Text
                              testID="fixed-source-net"
                              class="w-[80px] shrink-0 text-right text-[12px] font-medium text-foreground tabular-nums truncate"
                            >
                              {formatAmount(row().net_expense_cents, currency())}
                            </Text>
                            <Text class="w-[36px] shrink-0 text-right text-[12px] text-muted-foreground tabular-nums">
                              {String(row().transaction_count)}
                            </Text>
                          </Button>
                        )}
                      </Each>
                    </View>
                  }
                >
                  <Each
                    of={props.report().sources}
                    key={(row) => `${row.source_kind}:${row.source_id}`}
                  >
                    {(row) => (
                      <Button
                        testID={`fixed-source-row-${row().source_id}`}
                        class="w-full flex-col items-stretch gap-1.5 px-3 py-2.5 rounded-[8px] border border-border/70 bg-background/50 active:bg-accent"
                        onPress={() => {
                          props.onDrilldown(row());
                        }}
                      >
                        <View class="flex-row items-center justify-between gap-2 min-w-0">
                          <View class="flex-1 flex-row items-center gap-1.5 min-w-0">
                            <View
                              class={`shrink-0 px-1.5 py-0.5 rounded-[4px] ${sourceBadgeClass(row().source_kind)}`}
                            >
                              <Text class="text-[10px] font-medium">
                                {t(`reports.fixedVsVariable.sourceKinds.${row().source_kind}`)}
                              </Text>
                            </View>
                            <Text
                              testID="fixed-source-name"
                              class="flex-1 min-w-0 text-[13px] font-medium text-foreground truncate text-left"
                            >
                              {row().source_name}
                            </Text>
                          </View>
                          <Text
                            testID="fixed-source-net"
                            class="shrink-0 text-[13px] font-semibold text-foreground tabular-nums"
                          >
                            {formatAmount(row().net_expense_cents, currency())}
                          </Text>
                        </View>
                        <View class="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-0.5 min-w-0">
                          <Text class="min-w-0 text-[11px] text-muted-foreground truncate text-left">
                            {`${row().category_name} · ${String(row().transaction_count)}`}
                          </Text>
                          <Text class="text-[11px] text-muted-foreground tabular-nums">
                            {row().refund_cents > 0
                              ? `${t("reports.fixedVsVariable.columns.gross")} ${formatAmount(row().gross_expense_cents, currency())} · ${t("reports.fixedVsVariable.columns.refund")} -${formatAmount(row().refund_cents, currency())}`
                              : `${t("reports.fixedVsVariable.columns.gross")} ${formatAmount(row().gross_expense_cents, currency())}`}
                          </Text>
                        </View>
                      </Button>
                    )}
                  </Each>
                </If>
              </View>
            </If>
          </View>
        </View>
      </If>
    </View>
  );
}
