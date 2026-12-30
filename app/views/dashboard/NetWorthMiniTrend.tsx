import { Text, View } from "nsh";
import { Area, Grid, Line, Plot, PlotAxis } from "nsh/base/plot";
import { t } from "nsh/i18n";
import { AMOUNT_PRIVACY_MASK, amountPrivacyEnabled } from "../../money";
import { isPhoneTier } from "../../state/responsive";
import { isDarkColorScheme } from "../../theme";
import type { NetWorthTrendPoint, NetWorthTrendReport } from "../../types";
import {
  axisAmountFormatter,
  categoryAxisLabelFormatter,
  chartPalette,
  linearTicks,
  plotA11yLabel,
  softAreaFill,
} from "../../components/plot";
import { SlotAlert, SlotSkeleton } from "./DashboardParts";
import { signedLinearDomain } from "./dashboardHelpers";

export function NetWorthMiniTrend(props: {
  report: () => NetWorthTrendReport | null;
  loading: () => boolean;
  error: () => string | null;
  onRetry: () => void;
}) {
  const points = (): NetWorthTrendPoint[] => props.report()?.points ?? [];
  const masked = () => amountPrivacyEnabled();
  const isDark = () => isDarkColorScheme();
  const palette = () => chartPalette(isDark());
  const showMissing = () => {
    const rep = props.report();
    return rep !== null && (rep.missing_price_total > 0 || rep.missing_fx_total > 0);
  };
  const domain = (): [number, number] =>
    signedLinearDomain(
      points().map((p) => p.net_worth_cents),
      0.14,
    );
  const ticks = () => linearTicks(domain(), 4);
  const labelIndexes = (pts: NetWorthTrendPoint[]): number[] => {
    if (pts.length <= 2) return pts.map((_, idx) => idx);
    return [0, pts.length - 1];
  };

  return (
    <View testID="net-worth-trend" class="gap-1 pt-1">
      <If when={props.error() !== null && props.report() === null}>
        <SlotAlert
          message={props.error() ?? ""}
          onRetry={props.onRetry}
          retryTestID="net-worth-trend-retry"
        />
      </If>

      <If when={props.error() === null && props.loading() && props.report() === null}>
        <SlotSkeleton testID="net-worth-trend-skeleton" rows={4} height={120} />
      </If>

      <If when={props.report() !== null && !(props.error() !== null && props.report() === null)}>
        <If
          when={masked()}
          else={
            <If
              when={points().length === 0}
              else={
                <View testID="net-worth-trend-chart" class="w-full min-w-0">
                  <Plot
                    data={points()}
                    interactive={false}
                    xScale={{ type: "point" }}
                    yScale={{ type: "linear", domain: domain() }}
                    accessibilityLabel={plotA11yLabel(
                      t("dashboard.netWorthCard.trendAria", { count: points().length }),
                      points().length,
                    )}
                    style={
                      isPhoneTier()
                        ? { height: 120, marginLeft: 40, marginRight: 10, marginBottom: 20 }
                        : { height: 120, marginLeft: 48, marginRight: 18, marginBottom: 22 }
                    }
                  >
                    <Grid y={ticks()} style={{ stroke: palette().grid, strokeWidth: 1 }} />
                    <Area
                      y1="net_worth_cents"
                      backgroundStyle={softAreaFill(palette().primary, isDark())}
                      hoverDotClass="hidden"
                    />
                    <Line
                      y="net_worth_cents"
                      style={{ stroke: palette().primary, strokeWidth: 2.5 }}
                    />
                    <PlotAxis
                      placement="left"
                      tickValues={ticks()}
                      format={axisAmountFormatter(masked())}
                      labelStyle={{
                        width: isPhoneTier() ? 36 : 44,
                        paddingRight: 6,
                        textAlign: "right",
                        fontSize: 10,
                        color: palette().ticks,
                      }}
                    />
                    <PlotAxis
                      placement="bottom"
                      tickValues={labelIndexes(points())}
                      format={categoryAxisLabelFormatter(points(), (p) => p.date.slice(0, 7))}
                      labelStyle={{
                        paddingTop: 5,
                        fontSize: 10,
                        color: palette().ticks,
                      }}
                    />
                  </Plot>
                </View>
              }
            >
              <Text testID="net-worth-trend-empty" class="text-[12px] text-muted-foreground py-3">
                {t("dashboard.netWorthCard.trendEmpty")}
              </Text>
            </If>
          }
        >
          <View
            testID="net-worth-trend-masked"
            class="rounded-[8px] border border-border/60 bg-secondary/40 items-center justify-center"
            style={{ height: 120 }}
          >
            <Text class="text-[20px] tabular-nums text-muted-foreground tracking-[2px]">
              {AMOUNT_PRIVACY_MASK}
            </Text>
          </View>
        </If>

        <If when={showMissing() && !masked()}>
          <Text testID="net-worth-trend-missing" class="text-[12px] text-muted-foreground">
            {t("dashboard.netWorthCard.trendMissing", {
              prices: props.report()?.missing_price_total ?? 0,
              fx: props.report()?.missing_fx_total ?? 0,
            })}
          </Text>
        </If>
      </If>
    </View>
  );
}
