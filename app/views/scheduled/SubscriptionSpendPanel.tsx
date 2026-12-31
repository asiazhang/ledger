import { cleanup, signal, Text, View } from "nsh";
import { Button, type DataTableColumn } from "nsh/base";
import { Bar, Grid, Plot, PlotAxis } from "nsh/base/plot";
import { LedgerScheduled } from "../../api";
import {
  PlotKpiCell,
  ScrollableDataTable,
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
import { currencyByCode, onLedgerEvent } from "../../state/referenceStore";
import { isMobileTier, isPhoneTier } from "../../state/responsive";
import { InfoTip } from "../dashboard/DashboardParts";
import type { SubscriptionSpendOverview, SubscriptionSpendRow } from "../../types";
import { isZeroExecutionActive, statusBadgeClass, statusLabel } from "./scheduledHelpers";

interface SpendTableRow {
  plan_id: string;
  label: string;
  status: string;
  this_month: string;
  this_year: string;
}

export function SubscriptionSpendPanel(_props: { refreshTick?: () => number }) {
  const overview = signal<SubscriptionSpendOverview | null>(null);
  const loading = signal(false);
  const loadFailed = signal(false);
  const loadError = signal<string | null>(null);

  const load = async () => {
    loading.set(true);
    loadFailed.set(false);
    loadError.set(null);
    try {
      const res = (await LedgerScheduled.subscriptionSpendOverview()) as SubscriptionSpendOverview;
      overview.set(res);
    } catch (err) {
      loadFailed.set(true);
      loadError.set(reportAppError(err));
    } finally {
      loading.set(false);
    }
  };

  void load();

  const off = onLedgerEvent((ev) => {
    if (ev.event === "ledger:changed" || ev.event === "ledger:scheduled-catch-up") {
      void load();
    }
  });
  cleanup(() => {
    off();
  });

  const currency = () => {
    const code = overview()?.native_currency;
    return code ? currencyByCode(code) : undefined;
  };

  const months = () => overview()?.months ?? [];
  const hasActualSpend = () => months().some((item) => item.native_cents > 0);
  const maxVal = () => {
    let m = 0;
    for (const item of months()) {
      if (item.native_cents > m) m = item.native_cents;
    }
    return niceAxisMax(m, 1.18);
  };
  const yDomain = (): [number, number] => [0, maxVal()];
  const yTicks = () => linearTicks(yDomain(), 4);

  const tableRows = (): SpendTableRow[] => {
    const cur = currency();
    return (overview()?.rows ?? []).map((r: SubscriptionSpendRow) => ({
      plan_id: r.plan_id,
      label: r.note ?? r.merchant_name ?? "—",
      status: statusLabel(r.status),
      this_month: formatAmount(r.this_month_native_cents, cur),
      this_year: formatAmount(r.this_year_native_cents, cur),
    }));
  };

  const columns = (): DataTableColumn[] => [
    { key: "label", title: t("scheduled.column.subscription"), width: 220 },
    {
      key: "status",
      title: t("scheduled.column.status"),
      width: 170,
      renderCell: (cell) => {
        const raw = overview()?.rows[cell.row];
        if (!raw) return <View />;
        const zeroExec = isZeroExecutionActive(raw.status, raw.this_year_native_cents);
        return (
          <View class="flex-1 flex-row items-center gap-1.5">
            <View class={`rounded-[5px] px-1.5 py-0.5 ${statusBadgeClass(raw.status)}`}>
              <Text class="text-[11px]">{statusLabel(raw.status)}</Text>
            </View>
            <If when={zeroExec}>
              <View class="rounded-[5px] bg-muted px-1.5 py-0.5">
                <Text class="text-[11px] text-muted-foreground">
                  {t("scheduled.spend.noExecutionThisYear")}
                </Text>
              </View>
            </If>
          </View>
        );
      },
    },
    { key: "this_month", title: t("scheduled.spend.thisMonth"), width: 120, align: "end" },
    { key: "this_year", title: t("scheduled.spend.thisYear"), width: 120, align: "end" },
  ];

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
            {t("scheduled.spend.title")}
          </Text>
          <If when={isMobileTier()}>
            <InfoTip
              name="spend-projected-tip"
              text={t("scheduled.spend.projectedNote")}
              ariaLabel={t("scheduled.spend.title")}
              testID="spend-projected-info"
            />
          </If>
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
        <View class={isMobileTier() ? "gap-2.5" : "gap-3"}>
          <If
            when={isMobileTier()}
            else={
              <View class="flex-row flex-wrap gap-3">
                <View class="flex-1 min-w-[140px]">
                  <PlotKpiCell
                    testID="spend-this-month"
                    label={t("scheduled.spend.thisMonth")}
                    value={formatAmount(overview()?.this_month_native_cents ?? 0, currency())}
                  />
                </View>
                <View class="flex-1 min-w-[140px]">
                  <PlotKpiCell
                    testID="spend-this-year"
                    label={t("scheduled.spend.thisYear")}
                    value={formatAmount(overview()?.this_year_native_cents ?? 0, currency())}
                  />
                </View>
                <View class="flex-1 min-w-[140px]">
                  <PlotKpiCell
                    testID="spend-projected-month"
                    label={t("scheduled.spend.projectedMonth")}
                    value={formatAmount(overview()?.projected_month_native_cents ?? 0, currency())}
                  />
                </View>
                <View class="flex-1 min-w-[140px]">
                  <PlotKpiCell
                    testID="spend-projected-year"
                    label={t("scheduled.spend.projectedYear")}
                    value={formatAmount(overview()?.projected_year_native_cents ?? 0, currency())}
                  />
                </View>
              </View>
            }
          >
            <View class="gap-2">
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
          </If>

          <If when={!isMobileTier()}>
            <Text testID="spend-projected-note" class="text-[12px] text-muted-foreground">
              {t("scheduled.spend.projectedNote")}
            </Text>
          </If>

          <If when={!isMobileTier() || hasActualSpend()}>
            <View
              testID="spend-chart-summary"
              class="rounded-[8px] border border-border/60 bg-background/40 p-2"
            >
              {() => {
                const list = months();
                if (list.length === 0) {
                  return (
                    <View class="h-[180px] items-center justify-center">
                      <Text class="text-[12px] text-muted-foreground">
                        {t("common.table.empty")}
                      </Text>
                    </View>
                  );
                }
                const palette = chartPalette();
                const xFormat = isPhoneTier()
                  ? (index: number) => {
                      const rounded = Math.round(index);
                      const item = list[rounded];
                      if (!item || rounded % 2 !== 0) return "";
                      return String(Number(item.month.slice(5, 7)));
                    }
                  : categoryAxisLabelFormatter(list, (d) => d.month.slice(2));
                return (
                  <Plot
                    data={list}
                    xScale={{ type: "band", paddingInner: 0.28, paddingOuter: 0.14 }}
                    yScale={{ type: "linear", domain: yDomain() }}
                    accessibilityLabel={plotA11yLabel(t("scheduled.spend.title"), list.length)}
                    style={
                      isPhoneTier()
                        ? { height: 168, marginLeft: 44, marginRight: 8, marginBottom: 22 }
                        : { height: 200, marginLeft: 56, marginRight: 16, marginBottom: 24 }
                    }
                  >
                    <Grid y={yTicks()} style={{ stroke: palette.grid, strokeWidth: 1 }} />
                    <Bar
                      value="native_cents"
                      cornerRadii={{ topLeft: 4, topRight: 4 }}
                      backgroundStyle={softBarFill(palette.transfer, "to top")}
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
                        color: palette.ticks,
                      }}
                    />
                    <PlotAxis
                      placement="bottom"
                      format={xFormat}
                      labelStyle={{ paddingTop: 6, fontSize: 11, color: palette.ticks }}
                    />
                  </Plot>
                );
              }}
            </View>
          </If>

          <If when={!isMobileTier()}>
            <View testID="spend-rows" class="h-[180px]">
              <ScrollableDataTable
                columns={columns()}
                data={tableRows()}
                rowHeight={34}
                headerHeight={30}
                stripe
                class="flex-1 min-h-0 h-full w-full"
                classes={{
                  header: "bg-muted/60 border-b border-border/80",
                  headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                  row: "border-b border-border/40",
                  rowOdd: "bg-muted/25",
                  rowHover: "bg-accent/50",
                  cell: "text-[12px] text-foreground px-2.5",
                }}
                empty={
                  <View class="py-6 items-center justify-center">
                    <Text class="text-[12px] text-muted-foreground">{t("common.table.empty")}</Text>
                  </View>
                }
              />
            </View>
          </If>
        </View>
      </If>

      <If when={loading() && overview() === null}>
        <Text class="text-[12px] text-muted-foreground">{t("common.loading")}</Text>
      </If>
    </View>
  );
}
