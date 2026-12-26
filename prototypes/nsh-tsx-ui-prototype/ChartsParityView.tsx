import { cleanup, colorScheme, keymap, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import {
  Area,
  Bar,
  Grid,
  Line,
  Plot,
  PlotAxis,
  PlotLabel,
  Rule,
  type Curve,
  type TooltipPlacement,
} from "nsh/base/plot";
import {
  AMOUNT_PRIVACY_MASK,
  chartPalette,
  EXPENSE_CATEGORIES,
  formatAxisAmount,
  formatBarEndLabel,
  formatChartAmount,
  formatRateTick,
  formatYoyChange,
  INCOME_CATEGORIES,
  linearRange,
  MONTHLY_SUMMARY_ROWS,
  NET_WORTH_POINTS_1Y,
  niceAxisMax,
  sharePercent,
  TREND_RANGE_OPTIONS,
  withAlpha,
  type CategoryKind,
  type CategoryNode,
  type MonthlyRow,
  type NetWorthPoint,
  type TrendRangeId,
} from "./chartsData";
import { hasOpenOverlay } from "./overlayRegistry";

function SegButton(props: {
  testID?: string;
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Button
      testID={props.testID}
      class={`h-7 rounded-[5px] px-2.5 items-center justify-center ${
        props.active ? "bg-primary" : "hover:bg-accent"
      }`}
      onPress={props.onPress}
    >
      <Text
        class={`text-[11px] ${
          props.active ? "text-primary-foreground font-medium" : "text-foreground"
        }`}
      >
        {props.label}
      </Text>
    </Button>
  );
}

function LegendDot(props: { color: string; label: string; dashed?: boolean }) {
  return (
    <View class="flex-row items-center gap-1.5">
      <View
        style={{
          width: props.dashed ? 12 : 8,
          height: props.dashed ? 2 : 8,
          borderRadius: props.dashed ? 1 : 4,
          backgroundColor: props.color,
        }}
      />
      <Text class="text-[11px] text-muted-foreground">{props.label}</Text>
    </View>
  );
}

function KpiCell(props: { label: string; value: string; color?: string; testID?: string }) {
  return (
    <View class="gap-0.5 min-w-[78px]">
      <Text class="text-[11px] text-muted-foreground">{props.label}</Text>
      <Text
        testID={props.testID}
        class="text-[13px] font-semibold tabular-nums text-foreground"
        style={props.color ? { color: props.color } : undefined}
      >
        {props.value}
      </Text>
    </View>
  );
}

export function ChartsParityView() {
  const isDark = () => colorScheme() === "dark";
  const palette = () => chartPalette(isDark());

  const privacyMasked = signal(false);
  const tooltipMode = signal<TooltipPlacement>("pointer");

  const trendRange = signal<TrendRangeId>("1y");
  const curveMode = signal<Curve>("natural");
  const showDualAxis = signal(false);
  const lineHovered = signal<number | null>(null);
  const lineTipIndex = signal(NET_WORTH_POINTS_1Y.length - 1);

  const categoryKind = signal<CategoryKind>("expense");
  const drilledRootId = signal<string | null>(null);
  const barFillMode = signal<"category" | "gradient">("category");
  const catHovered = signal<number | null>(null);
  const catTipIndex = signal(0);

  const monthHovered = signal<number | null>(null);
  const monthTipIndex = signal(MONTHLY_SUMMARY_ROWS.length - 1);

  const activePoints = (): NetWorthPoint[] => {
    const opt = TREND_RANGE_OPTIONS.find((o) => o.id === trendRange());
    const count = opt ? opt.sliceCount : 12;
    return NET_WORTH_POINTS_1Y.slice(-count);
  };

  const shownPoint = (): NetWorthPoint => {
    const pts = activePoints();
    const idx = lineHovered();
    if (idx !== null && idx >= 0 && idx < pts.length) return pts[idx];
    return pts[pts.length - 1];
  };

  const tipPoint = (): NetWorthPoint => {
    const pts = activePoints();
    const idx = Math.min(Math.max(0, lineTipIndex()), pts.length - 1);
    return pts[idx];
  };

  const amountDomain = (): [number, number] => {
    const values: number[] = [];
    for (const p of activePoints()) {
      values.push(
        p.net_worth_cents,
        p.accounts_balance_cents,
        p.holdings_market_value_cents,
        p.physical_assets_value_cents,
      );
    }
    return linearRange(values, 0.14);
  };

  const rateDomain = (): [number, number] => {
    const vals = activePoints().map((p) => p.return_pct);
    const min = Math.floor(Math.min(0, ...vals) - 2);
    const max = Math.ceil(Math.max(5, ...vals) + 4);
    return [min, max];
  };

  const anchorPointIndex = (): number => {
    const pts = activePoints();
    const idx = pts.findIndex((p) => p.is_current_anchor);
    return idx >= 0 ? idx : pts.length - 1;
  };

  const rootCategories = (): CategoryNode[] =>
    categoryKind() === "expense" ? EXPENSE_CATEGORIES : INCOME_CATEGORIES;

  const drilledRoot = (): CategoryNode | null => {
    const id = drilledRootId();
    if (!id) return null;
    return rootCategories().find((c) => c.id === id) ?? null;
  };

  const activeBars = (): CategoryNode[] => {
    const root = drilledRoot();
    if (root && root.children && root.children.length > 0) return root.children;
    return rootCategories();
  };

  const catTotal = (): number => activeBars().reduce((sum, b) => sum + b.current_cents, 0);

  const catPriorTotal = (): number => activeBars().reduce((sum, b) => sum + b.prior_cents, 0);

  const catAxisMax = (): number => {
    let maxVal = 0;
    for (const b of activeBars()) {
      maxVal = Math.max(maxVal, b.current_cents, b.prior_cents);
    }
    return niceAxisMax(maxVal, 1.36);
  };

  const shownBar = (): CategoryNode => {
    const bars = activeBars();
    const idx = catHovered();
    if (idx !== null && idx >= 0 && idx < bars.length) return bars[idx];
    return bars[0];
  };

  const tipBar = (): CategoryNode => {
    const bars = activeBars();
    const idx = Math.min(Math.max(0, catTipIndex()), bars.length - 1);
    return bars[idx];
  };

  const drillInto = (node: CategoryNode | undefined) => {
    if (!node) return;
    if (drilledRoot()) return;
    if (node.children && node.children.length > 0) {
      drilledRootId.set(node.id);
      catHovered.set(null);
      catTipIndex.set(0);
    }
  };

  const handleCategoryPlotPress = () => {
    const idx = catHovered();
    if (idx === null) return;
    drillInto(activeBars()[idx]);
  };

  const monthAxisMax = (): number => {
    let maxVal = 0;
    for (const r of MONTHLY_SUMMARY_ROWS) {
      maxVal = Math.max(maxVal, r.income_cents, r.expense_cents, r.refund_cents);
    }
    return niceAxisMax(maxVal, 1.15);
  };

  const shownMonth = (): MonthlyRow => {
    const idx = monthHovered();
    if (idx !== null && idx >= 0 && idx < MONTHLY_SUMMARY_ROWS.length) {
      return MONTHLY_SUMMARY_ROWS[idx];
    }
    return MONTHLY_SUMMARY_ROWS[MONTHLY_SUMMARY_ROWS.length - 1];
  };

  const tipMonth = (): MonthlyRow => {
    const idx = Math.min(Math.max(0, monthTipIndex()), MONTHLY_SUMMARY_ROWS.length - 1);
    return MONTHLY_SUMMARY_ROWS[idx];
  };

  const unbindMask = keymap.bind(
    "p",
    () => {
      if (hasOpenOverlay()) return;
      privacyMasked.set(!privacyMasked());
    },
    { when: "notEditing" },
  );
  cleanup(() => unbindMask());

  const lineTickLabels = (): number[] => {
    const pts = activePoints();
    if (pts.length <= 6) return pts.map((_, i) => i);
    const out: number[] = [];
    for (let i = 0; i < pts.length; i += 2) out.push(i);
    if (out[out.length - 1] !== pts.length - 1) out.push(pts.length - 1);
    return out;
  };

  const amountTicks = (): number[] => {
    const [lo, hi] = amountDomain();
    const step = (hi - lo) / 4;
    return [lo, lo + step, lo + step * 2, lo + step * 3, hi];
  };

  const barHeight = (): number => Math.max(228, activeBars().length * 42 + 24);

  const lineSeriesGradient = () =>
    `linear-gradient(to bottom, ${withAlpha(palette().primary, isDark() ? 0.24 : 0.18)}, ${withAlpha(palette().primary, 0)})`;

  const barGradientFor = (hex: string, dir: "to right" | "to top") =>
    `linear-gradient(${dir}, ${withAlpha(hex, 0.38)}, ${hex})`;

  const lineMissingTag = (p: NetWorthPoint): string | null => {
    if (p.missing_price_count === 0 && p.missing_fx_count === 0) return null;
    return `缺 ${p.missing_price_count} 价 · ${p.missing_fx_count} 汇`;
  };

  return (
    <View class="gap-4 pb-8" testID="charts-parity-view">
      <View class="flex-row flex-wrap items-center justify-between gap-2 rounded-[12px] border border-border/80 bg-card px-4 py-2.5">
        <View class="flex-row items-center gap-2">
          <Text class="text-[13px] font-semibold text-foreground">
            图表平价验证 · nsh/base Plot
          </Text>
          <View class="rounded-[5px] bg-secondary px-2 py-0.5">
            <Text class="text-[11px] text-secondary-foreground">#2641</Text>
          </View>
        </View>

        <View class="flex-row flex-wrap items-center gap-2">
          <Button
            testID="chart-privacy-toggle"
            class={`h-8 rounded-[6px] border px-3 items-center justify-center ${
              privacyMasked()
                ? "border-primary/70 bg-primary/15"
                : "border-border/80 bg-secondary hover:bg-accent"
            }`}
            onPress={() => privacyMasked.set(!privacyMasked())}
          >
            <Text class="text-[12px] text-foreground">
              {privacyMasked() ? `隐私掩码：开 (${AMOUNT_PRIVACY_MASK})` : "隐私掩码：关"}
            </Text>
          </Button>

          <Button
            testID="chart-tooltip-mode"
            class="h-8 rounded-[6px] border border-border/80 bg-secondary px-3 items-center justify-center hover:bg-accent"
            onPress={() => tooltipMode.set(tooltipMode() === "pointer" ? "top" : "pointer")}
          >
            <Text class="text-[12px] text-foreground">
              {tooltipMode() === "pointer" ? "提示框：跟随指针" : "提示框：顶部对齐"}
            </Text>
          </Button>
        </View>
      </View>

      <View
        class="gap-3 rounded-[12px] border border-border/80 bg-card p-4"
        testID="net-worth-chart-card"
      >
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row items-center gap-2">
            <Text class="text-[14px] font-semibold text-foreground">
              净资产趋势（多系列折线 · 对标 NetWorthTrend / PortfolioTrend）
            </Text>
            <View class="rounded-[5px] bg-secondary px-1.5 py-0.5">
              <Text class="text-[10px] text-muted-foreground">按月</Text>
            </View>
          </View>

          <View class="flex-row flex-wrap items-center gap-2">
            <View class="flex-row rounded-[6px] border border-border/70 bg-background p-0.5">
              {TREND_RANGE_OPTIONS.map((opt) => (
                <SegButton
                  testID={`trend-range-${opt.id}`}
                  label={opt.label}
                  active={trendRange() === opt.id}
                  onPress={() => {
                    trendRange.set(opt.id);
                    lineHovered.set(null);
                  }}
                />
              ))}
            </View>

            <View class="flex-row rounded-[6px] border border-border/70 bg-background p-0.5">
              {(
                [
                  { id: "natural", label: "平滑" },
                  { id: "linear", label: "折线" },
                  { id: "stepAfter", label: "阶梯" },
                ] as { id: Curve; label: string }[]
              ).map((c) => (
                <SegButton
                  testID={`trend-curve-${c.id}`}
                  label={c.label}
                  active={curveMode() === c.id}
                  onPress={() => curveMode.set(c.id)}
                />
              ))}
            </View>

            <Button
              testID="chart-y2-toggle"
              class={`h-7 rounded-[6px] border px-2.5 items-center justify-center ${
                showDualAxis()
                  ? "border-primary/70 bg-primary/15"
                  : "border-border/70 bg-background hover:bg-accent"
              }`}
              onPress={() => showDualAxis.set(!showDualAxis())}
            >
              <Text class="text-[11px] text-foreground">
                {showDualAxis() ? "双轴收益率：开" : "双轴收益率：关"}
              </Text>
            </Button>
          </View>
        </View>

        <View class="flex-row flex-wrap items-center justify-between gap-2 rounded-[8px] bg-background/70 px-3 py-2">
          <View class="flex-row flex-wrap items-center gap-3.5">
            <KpiCell
              testID="line-readout-date"
              label={shownPoint().is_current_anchor ? "日期（当前锚点）" : "日期"}
              value={shownPoint().date}
            />
            <KpiCell
              testID="line-readout-net-worth"
              label="净资产"
              value={formatChartAmount(shownPoint().net_worth_cents, privacyMasked())}
              color={palette().primary}
            />
            <KpiCell
              testID="line-readout-accounts"
              label="账户余额"
              value={formatChartAmount(shownPoint().accounts_balance_cents, privacyMasked())}
              color={palette().income}
            />
            <KpiCell
              testID="line-readout-holdings"
              label="投资市值"
              value={formatChartAmount(shownPoint().holdings_market_value_cents, privacyMasked())}
              color={palette().transfer}
            />
            <KpiCell
              testID="line-readout-physical"
              label="实物资产"
              value={formatChartAmount(shownPoint().physical_assets_value_cents, privacyMasked())}
              color={palette().expense}
            />
            {() =>
              showDualAxis() ? (
                <KpiCell
                  testID="line-readout-rate"
                  label="累计收益率 (y2)"
                  value={formatRateTick(shownPoint().return_pct, privacyMasked())}
                  color={palette().refund}
                />
              ) : null
            }
          </View>
          {() => {
            const tag = lineMissingTag(shownPoint());
            return tag ? (
              <View
                class="rounded-[5px] px-2 py-0.5"
                style={{ backgroundColor: withAlpha(palette().warning, 0.16) }}
              >
                <Text class="text-[11px]" style={{ color: palette().warning }}>
                  {tag}
                </Text>
              </View>
            ) : null;
          }}
        </View>

        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row flex-wrap items-center gap-4">
            <LegendDot color={palette().primary} label="净资产（实线）" />
            <LegendDot color={palette().income} label="账户余额" dashed />
            <LegendDot color={palette().transfer} label="投资市值" dashed />
            <LegendDot color={palette().expense} label="实物资产" dashed />
            {() =>
              showDualAxis() ? (
                <LegendDot color={palette().refund} label="累计收益率 %（右轴 y2）" />
              ) : null
            }
          </View>
          <Text class="text-[11px] text-muted-foreground">
            Tab 聚焦后可用 ←/→/Home/End/Esc 浏览 · P 切换掩码
          </Text>
        </View>

        <Plot
          testID="net-worth-plot"
          data={activePoints()}
          xScale={{ type: "point" }}
          yScale={{ type: "linear", domain: amountDomain() }}
          y2Scale={showDualAxis() ? { type: "linear", domain: rateDomain() } : undefined}
          alignTicks={false}
          appearGeneration={`${trendRange()}-${curveMode()}-${showDualAxis()}`}
          motion={{
            appear: { duration: 480, easing: "easeOut" },
            update: { duration: 360, easing: "easeInOut" },
            enter: { duration: 120 },
            exit: { duration: 160 },
            pointer: { stiffness: 320, damping: 32 },
          }}
          accessibilityLabel={`净资产多系列趋势图，共 ${activePoints().length} 个数据点`}
          accessibilityValue={{
            text: `${shownPoint().date}，净资产 ${formatChartAmount(shownPoint().net_worth_cents, privacyMasked())}`,
          }}
          crossLineClass="w-px h-full"
          crossLineStyle={{ backgroundColor: palette().crossLine }}
          dotClass="size-2.5 rounded-full border-2"
          tooltipPlacement={tooltipMode()}
          tooltipOffset={10}
          tooltipContent={
            <View
              testID="line-tooltip"
              style={{
                backgroundColor: palette().popover,
                borderColor: palette().border,
                borderWidth: 1,
                borderRadius: 8,
                paddingHorizontal: 10,
                paddingVertical: 8,
                gap: 4,
                minWidth: 168,
              }}
            >
              <Text class="text-[11px] font-semibold text-foreground">
                {tipPoint().is_current_anchor ? `${tipPoint().date}（当前锚点）` : tipPoint().date}
              </Text>
              <View class="flex-row items-center justify-between gap-4">
                <Text class="text-[11px] text-muted-foreground">净资产</Text>
                <Text
                  class="text-[11px] font-semibold tabular-nums"
                  style={{ color: palette().primary }}
                >
                  {formatChartAmount(tipPoint().net_worth_cents, privacyMasked())}
                </Text>
              </View>
              <View class="flex-row items-center justify-between gap-4">
                <Text class="text-[11px] text-muted-foreground">账户余额</Text>
                <Text class="text-[11px] tabular-nums" style={{ color: palette().income }}>
                  {formatChartAmount(tipPoint().accounts_balance_cents, privacyMasked())}
                </Text>
              </View>
              <View class="flex-row items-center justify-between gap-4">
                <Text class="text-[11px] text-muted-foreground">投资市值</Text>
                <Text class="text-[11px] tabular-nums" style={{ color: palette().transfer }}>
                  {formatChartAmount(tipPoint().holdings_market_value_cents, privacyMasked())}
                </Text>
              </View>
              <View class="flex-row items-center justify-between gap-4">
                <Text class="text-[11px] text-muted-foreground">实物资产</Text>
                <Text class="text-[11px] tabular-nums" style={{ color: palette().expense }}>
                  {formatChartAmount(tipPoint().physical_assets_value_cents, privacyMasked())}
                </Text>
              </View>
              {() =>
                showDualAxis() ? (
                  <View class="flex-row items-center justify-between gap-4">
                    <Text class="text-[11px] text-muted-foreground">收益率</Text>
                    <Text class="text-[11px] tabular-nums" style={{ color: palette().refund }}>
                      {formatRateTick(tipPoint().return_pct, privacyMasked())}
                    </Text>
                  </View>
                ) : null
              }
              {() => {
                const tag = lineMissingTag(tipPoint());
                return tag ? (
                  <Text class="text-[10px]" style={{ color: palette().warning }}>
                    {tag}
                  </Text>
                ) : null;
              }}
            </View>
          }
          onHoverChange={({ index }) => {
            lineHovered.set(index);
            if (index !== null) lineTipIndex.set(index);
          }}
          style={{
            height: 260,
            marginLeft: 56,
            marginRight: showDualAxis() ? 58 : 20,
            marginBottom: 28,
            marginTop: 12,
          }}
        >
          <Grid y={amountTicks()} style={{ stroke: palette().grid, strokeWidth: 1 }} />
          <Area
            y1="net_worth_cents"
            curve={curveMode()}
            backgroundStyle={{ backgroundImage: lineSeriesGradient() }}
            hoverDotClass="hidden"
          />
          <Rule
            value={(d: NetWorthPoint) => (d.is_current_anchor ? d.net_worth_cents : Number.NaN)}
            base={amountDomain()[0]}
            style={{
              stroke: withAlpha(palette().primary, 0.35),
              strokeDasharray: "3 3",
              strokeWidth: 1,
            }}
          />
          <Line
            y="net_worth_cents"
            curve={curveMode()}
            style={{ stroke: palette().primary, strokeWidth: 2.5 }}
            hoverDotStyle={{
              backgroundColor: palette().primary,
              borderColor: palette().card,
            }}
          />
          <Line
            y="accounts_balance_cents"
            curve={curveMode()}
            style={{ stroke: palette().income, strokeWidth: 1.5, strokeDasharray: "4 4" }}
            hoverDotStyle={{
              backgroundColor: palette().income,
              borderColor: palette().card,
            }}
          />
          <Line
            y="holdings_market_value_cents"
            curve={curveMode()}
            style={{ stroke: palette().transfer, strokeWidth: 1.5, strokeDasharray: "4 4" }}
            hoverDotStyle={{
              backgroundColor: palette().transfer,
              borderColor: palette().card,
            }}
          />
          <Line
            y="physical_assets_value_cents"
            curve={curveMode()}
            style={{ stroke: palette().expense, strokeWidth: 1.5, strokeDasharray: "4 4" }}
            hoverDotStyle={{
              backgroundColor: palette().expense,
              borderColor: palette().card,
            }}
          />
          {() =>
            showDualAxis() ? (
              <Line
                y="return_pct"
                scale="y2"
                curve={curveMode()}
                style={{ stroke: palette().refund, strokeWidth: 2 }}
                hoverDotStyle={{
                  backgroundColor: palette().refund,
                  borderColor: palette().card,
                }}
              />
            ) : null
          }
          <PlotAxis
            placement="left"
            tickValues={amountTicks()}
            format={(
              (masked: boolean) => (v: number) =>
                formatAxisAmount(v, masked)
            )(privacyMasked())}
            labelStyle={{
              width: 52,
              paddingRight: 8,
              textAlign: "right",
              fontSize: 11,
              color: palette().ticks,
              fontVariant: ["tabular-nums"],
            }}
          />
          {() =>
            showDualAxis() ? (
              <PlotAxis
                placement="right"
                scale="y2"
                ticks={5}
                format={(
                  (masked: boolean) => (v: number) =>
                    formatRateTick(v, masked)
                )(privacyMasked())}
                labelStyle={{
                  width: 54,
                  paddingLeft: 8,
                  textAlign: "left",
                  fontSize: 11,
                  color: palette().refund,
                  fontVariant: ["tabular-nums"],
                }}
              />
            ) : null
          }
          <PlotAxis
            placement="bottom"
            tickValues={lineTickLabels()}
            format={(i) => activePoints()[Math.round(i)]?.label ?? ""}
            labelStyle={{
              paddingTop: 8,
              fontSize: 11,
              color: palette().ticks,
              fontVariant: ["tabular-nums"],
            }}
            lineStyle={{ height: 1, backgroundColor: palette().baseline }}
          />
          <PlotLabel
            texts={[
              {
                text: privacyMasked()
                  ? "锚点"
                  : `锚点 ${formatAxisAmount(activePoints()[anchorPointIndex()].net_worth_cents, false)}`,
                x: anchorPointIndex(),
                y: activePoints()[anchorPointIndex()].net_worth_cents,
                align: "right",
                style: {
                  fontSize: 10,
                  fontWeight: "600",
                  color: palette().primary,
                  backgroundColor: palette().popover,
                  borderColor: withAlpha(palette().primary, 0.45),
                  borderWidth: 1,
                  paddingHorizontal: 5,
                  paddingVertical: 2,
                  borderRadius: 4,
                  transform: [{ translateY: -26 }],
                },
              },
            ]}
          />
        </Plot>
      </View>

      <View
        class="gap-3 rounded-[12px] border border-border/80 bg-card p-4"
        testID="category-chart-card"
      >
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="text-[14px] font-semibold text-foreground">
              {categoryKind() === "expense"
                ? "支出分类构成（对比 + 柱尾标签 + 下钻 · 对标 ReportsView）"
                : "收入分类构成（对比 + 柱尾标签 + 下钻 · 对标 ReportsView）"}
            </Text>
            {() => {
              const root = drilledRoot();
              if (!root) return null;
              return (
                <View
                  class="flex-row items-center gap-1.5 rounded-[6px] bg-secondary px-2 py-0.5"
                  testID="category-breadcrumb"
                >
                  <Button
                    testID="chart-breadcrumb-root"
                    class="px-1 py-0.5 rounded-[4px] hover:bg-accent"
                    onPress={() => {
                      drilledRootId.set(null);
                      catHovered.set(null);
                      catTipIndex.set(0);
                    }}
                  >
                    <Text class="text-[12px] text-primary font-medium">全部</Text>
                  </Button>
                  <Text class="text-[12px] text-muted-foreground">›</Text>
                  <Text
                    testID="chart-breadcrumb-current"
                    class="text-[12px] text-foreground font-medium"
                  >
                    {root.name}
                  </Text>
                </View>
              );
            }}
          </View>

          <View class="flex-row flex-wrap items-center gap-2">
            <View class="flex-row rounded-[6px] border border-border/70 bg-background p-0.5">
              <SegButton
                testID="chart-kind-expense"
                label="支出"
                active={categoryKind() === "expense"}
                onPress={() => {
                  categoryKind.set("expense");
                  drilledRootId.set(null);
                  catHovered.set(null);
                }}
              />
              <SegButton
                testID="chart-kind-income"
                label="收入"
                active={categoryKind() === "income"}
                onPress={() => {
                  categoryKind.set("income");
                  drilledRootId.set(null);
                  catHovered.set(null);
                }}
              />
            </View>

            <View class="flex-row rounded-[6px] border border-border/70 bg-background p-0.5">
              <SegButton
                testID="chart-fill-category"
                label="分类配色"
                active={barFillMode() === "category"}
                onPress={() => barFillMode.set("category")}
              />
              <SegButton
                testID="chart-fill-gradient"
                label="柔光渐变"
                active={barFillMode() === "gradient"}
                onPress={() => barFillMode.set("gradient")}
              />
            </View>
          </View>
        </View>

        <View class="flex-row flex-wrap items-baseline justify-between gap-2 rounded-[8px] bg-background/70 px-3 py-2">
          <View class="flex-row flex-wrap items-center gap-4">
            <KpiCell
              testID="bar-readout-total"
              label={drilledRoot() ? `${drilledRoot()!.name}合计` : "本期合计"}
              value={formatChartAmount(catTotal(), privacyMasked())}
            />
            <KpiCell
              testID="bar-readout-prior-total"
              label="上期同期合计"
              value={formatChartAmount(catPriorTotal(), privacyMasked())}
              color={palette().muted}
            />
            <KpiCell
              testID="bar-readout-active"
              label={`当前焦点 · ${shownBar().name}`}
              value={formatBarEndLabel(shownBar().current_cents, catTotal(), privacyMasked())}
            />
          </View>
          <Text class="text-[11px] text-muted-foreground">
            {drilledRoot()
              ? "已下钻到子分类，点击「全部」返回"
              : "悬停柱子后点击图表或点下方分类芯片下钻"}
          </Text>
        </View>

        <View class="flex-row items-center gap-4">
          <LegendDot
            color={categoryKind() === "expense" ? palette().expense : palette().income}
            label={barFillMode() === "gradient" ? "本期（softBarFill 渐变）" : "本期"}
          />
          <LegendDot color={palette().priorBar} label="上期同期（淡色对照）" />
        </View>

        <View testID="category-plot-wrap" role="button" onPress={handleCategoryPlotPress}>
          <Plot
            testID="category-bar-plot"
            data={activeBars()}
            xScale={{ type: "linear", domain: [0, catAxisMax()] }}
            yScale={{ type: "band", paddingInner: 0.28, paddingOuter: 0.14, groupPadding: 0.16 }}
            colorScale={{
              type: "ordinal",
              domain: activeBars().map((b) => b.id),
              range: activeBars().map((b) => b.color),
            }}
            appearGeneration={`${categoryKind()}-${drilledRootId() ?? "root"}-${barFillMode()}`}
            motion={{
              appear: { duration: 420, easing: "easeOut" },
              update: { duration: 320, easing: "easeInOut" },
              enter: { duration: 120 },
              exit: { duration: 150 },
              pointer: { stiffness: 320, damping: 32 },
            }}
            accessibilityLabel={`${categoryKind() === "expense" ? "支出" : "收入"}分类对比柱状图`}
            accessibilityValue={{
              text: `${shownBar().name}，${formatBarEndLabel(shownBar().current_cents, catTotal(), privacyMasked())}`,
            }}
            crossLineClass="w-full h-full"
            crossLineStyle={{ backgroundColor: palette().crossBand }}
            tooltipPlacement={tooltipMode()}
            tooltipOffset={10}
            tooltipContent={
              <View
                testID="bar-tooltip"
                style={{
                  backgroundColor: palette().popover,
                  borderColor: palette().border,
                  borderWidth: 1,
                  borderRadius: 8,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  gap: 3,
                  minWidth: 168,
                }}
              >
                <Text class="text-[11px] font-semibold text-foreground">{tipBar().name}</Text>
                <Text class="text-[11px] tabular-nums text-foreground">
                  {`本期：${formatChartAmount(tipBar().current_cents, privacyMasked())} · ${sharePercent(tipBar().current_cents, catTotal())}%`}
                </Text>
                <Text class="text-[11px] tabular-nums text-muted-foreground">
                  {`上期：${formatChartAmount(tipBar().prior_cents, privacyMasked())}`}
                </Text>
                <Text class="text-[10px] text-muted-foreground">
                  {formatYoyChange(tipBar().current_cents, tipBar().prior_cents, privacyMasked())}
                </Text>
              </View>
            }
            onHoverChange={({ index }) => {
              catHovered.set(index);
              if (index !== null) catTipIndex.set(index);
            }}
            style={{
              height: barHeight(),
              marginLeft: 76,
              marginRight: 20,
              marginBottom: 28,
            }}
          >
            <Grid style={{ stroke: palette().grid, strokeWidth: 1 }} />
            <Bar
              value="current_cents"
              color={barFillMode() === "category" ? "id" : undefined}
              cornerRadii={{ topRight: 4, bottomRight: 4 }}
              stagger={0.35}
              inactiveOpacity={0.42}
              backgroundStyle={
                barFillMode() === "gradient"
                  ? {
                      backgroundImage: barGradientFor(
                        categoryKind() === "expense" ? palette().expense : palette().income,
                        "to right",
                      ),
                    }
                  : undefined
              }
              label={(
                (total: number, masked: boolean) => (d: CategoryNode) =>
                  formatBarEndLabel(d.current_cents, total, masked)
              )(catTotal(), privacyMasked())}
              labelStyle={{
                paddingLeft: 8,
                fontSize: 11,
                color: palette().text,
                fontVariant: ["tabular-nums"],
              }}
            />
            <Bar
              value="prior_cents"
              cornerRadii={{ topRight: 4, bottomRight: 4 }}
              stagger={0.35}
              inactiveOpacity={0.35}
              style={{ fill: palette().priorBar }}
            />
            <PlotAxis
              placement="left"
              format={(i) => activeBars()[Math.round(i)]?.name ?? ""}
              labelStyle={{
                width: 72,
                paddingRight: 8,
                textAlign: "right",
                fontSize: 12,
                color: palette().text,
              }}
            />
            <PlotAxis
              placement="bottom"
              ticks={5}
              format={(
                (masked: boolean) => (v: number) =>
                  formatAxisAmount(v, masked)
              )(privacyMasked())}
              labelStyle={{
                paddingTop: 8,
                fontSize: 11,
                color: palette().ticks,
                fontVariant: ["tabular-nums"],
              }}
              lineStyle={{ height: 1, backgroundColor: palette().baseline }}
            />
          </Plot>
        </View>

        <View class="flex-row flex-wrap items-center gap-2">
          {activeBars().map((node) => {
            const hasChildren =
              !drilledRoot() && Boolean(node.children && node.children.length > 0);
            return (
              <Button
                testID={`category-drill-chip-${node.id}`}
                disabled={!hasChildren}
                class={`h-7 flex-row items-center gap-1.5 rounded-[6px] border px-2.5 ${
                  hasChildren
                    ? "border-border/80 bg-background hover:bg-accent"
                    : "border-border/50 bg-background/50"
                }`}
                onPress={() => drillInto(node)}
              >
                <View class="w-2 h-2 rounded-full" style={{ backgroundColor: node.color }} />
                <Text class="text-[11px] text-foreground">{node.name}</Text>
                <Text class="text-[11px] tabular-nums text-muted-foreground">
                  {`${sharePercent(node.current_cents, catTotal())}%`}
                </Text>
                {hasChildren ? <Text class="text-[11px] text-muted-foreground">›</Text> : null}
              </Button>
            );
          })}
        </View>
      </View>

      <View
        class="gap-3 rounded-[12px] border border-border/80 bg-card p-4"
        testID="monthly-chart-card"
      >
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <Text class="text-[14px] font-semibold text-foreground">
            月度收支概览（竖柱柔光渐变 · 对标 ReportsView 月度图 &amp; softBarFillPlugin）
          </Text>
          <View class="flex-row items-center gap-3">
            <LegendDot color={palette().income} label="收入" />
            <LegendDot color={palette().expense} label="支出" />
            <LegendDot color={palette().refund} label="退款" />
          </View>
        </View>

        <Text class="text-[12px] tabular-nums text-muted-foreground" testID="monthly-readout">
          {`${shownMonth().month} · 收入 ${formatChartAmount(shownMonth().income_cents, privacyMasked())} · 支出 ${formatChartAmount(shownMonth().expense_cents, privacyMasked())} · 退款 ${formatChartAmount(shownMonth().refund_cents, privacyMasked())} · 净额 ${formatChartAmount(shownMonth().income_cents - shownMonth().expense_cents + shownMonth().refund_cents, privacyMasked())}`}
        </Text>

        <Plot
          testID="monthly-bar-plot"
          data={MONTHLY_SUMMARY_ROWS}
          xScale={{ type: "band", paddingInner: 0.28, paddingOuter: 0.14, groupPadding: 0.12 }}
          yScale={{ type: "linear", domain: [0, monthAxisMax()] }}
          appearGeneration={`monthly-${isDark()}`}
          motion={{
            appear: { duration: 420, easing: "easeOut" },
            enter: { duration: 120 },
            exit: { duration: 150 },
          }}
          accessibilityLabel="月度收支三系列对比柱状图"
          crossLineClass="w-full h-full"
          crossLineStyle={{ backgroundColor: palette().crossBand }}
          tooltipPlacement={tooltipMode()}
          tooltipOffset={8}
          tooltipContent={
            <View
              testID="monthly-tooltip"
              style={{
                backgroundColor: palette().popover,
                borderColor: palette().border,
                borderWidth: 1,
                borderRadius: 8,
                paddingHorizontal: 10,
                paddingVertical: 8,
                gap: 3,
                minWidth: 152,
              }}
            >
              <Text class="text-[11px] font-semibold text-foreground">{tipMonth().month}</Text>
              <Text class="text-[11px] tabular-nums" style={{ color: palette().income }}>
                {`收入：${formatChartAmount(tipMonth().income_cents, privacyMasked())}`}
              </Text>
              <Text class="text-[11px] tabular-nums" style={{ color: palette().expense }}>
                {`支出：${formatChartAmount(tipMonth().expense_cents, privacyMasked())}`}
              </Text>
              <Text class="text-[11px] tabular-nums" style={{ color: palette().refund }}>
                {`退款：${formatChartAmount(tipMonth().refund_cents, privacyMasked())}`}
              </Text>
              <Text class="text-[11px] font-semibold tabular-nums text-foreground">
                {`净额：${formatChartAmount(tipMonth().income_cents - tipMonth().expense_cents + tipMonth().refund_cents, privacyMasked())}`}
              </Text>
            </View>
          }
          onHoverChange={({ index }) => {
            monthHovered.set(index);
            if (index !== null) monthTipIndex.set(index);
          }}
          style={{
            height: 196,
            marginLeft: 52,
            marginRight: 16,
            marginBottom: 26,
          }}
        >
          <Grid
            y={[0, 1_000_000, 2_000_000, 3_000_000]}
            style={{ stroke: palette().grid, strokeWidth: 1 }}
          />
          <Bar
            value="income_cents"
            cornerRadii={{ topLeft: 4, topRight: 4 }}
            stagger={0.3}
            inactiveOpacity={0.45}
            backgroundStyle={{ backgroundImage: barGradientFor(palette().income, "to top") }}
          />
          <Bar
            value="expense_cents"
            cornerRadii={{ topLeft: 4, topRight: 4 }}
            stagger={0.3}
            inactiveOpacity={0.45}
            backgroundStyle={{ backgroundImage: barGradientFor(palette().expense, "to top") }}
          />
          <Bar
            value="refund_cents"
            cornerRadii={{ topLeft: 4, topRight: 4 }}
            stagger={0.3}
            inactiveOpacity={0.45}
            backgroundStyle={{ backgroundImage: barGradientFor(palette().refund, "to top") }}
          />
          <PlotAxis
            placement="left"
            ticks={4}
            format={(
              (masked: boolean) => (v: number) =>
                formatAxisAmount(v, masked)
            )(privacyMasked())}
            labelStyle={{
              width: 48,
              paddingRight: 8,
              textAlign: "right",
              fontSize: 11,
              color: palette().ticks,
              fontVariant: ["tabular-nums"],
            }}
          />
          <PlotAxis
            placement="bottom"
            format={(i) => MONTHLY_SUMMARY_ROWS[Math.round(i)]?.label ?? ""}
            labelStyle={{
              paddingTop: 8,
              fontSize: 11,
              color: palette().ticks,
            }}
            lineStyle={{ height: 1, backgroundColor: palette().baseline }}
          />
        </Plot>
      </View>
    </View>
  );
}
