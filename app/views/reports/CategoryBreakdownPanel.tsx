import { computed, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Bar, Grid, Plot, PlotAxis } from "nsh/base/plot";
import { t } from "nsh/i18n";
import { amountPrivacyEnabled } from "../../money";
import { baseCurrency, categories, currencyByCode } from "../../state/referenceStore";
import { isPhoneTier, isTabletPortraitTier } from "../../state/responsive";
import { PlotLegendDot, PlotTooltipCard } from "../../components/PlotParts";
import {
  axisAmountFormatter,
  barEndLabelFormatter,
  categoryAxisLabelFormatter,
  chartPalette,
  formatBarEndLabel,
  formatChartAmount,
  linearTicks,
  niceAxisMax,
  plotA11yLabel,
  plotA11yValue,
  softBarFill,
} from "../../components/plot";
import {
  categoryBarTotal,
  categoryBars,
  categoryDrilldownBars,
  categoryRoot,
  mergeCategoryBarsWithPrior,
  type CategoryBar,
} from "./chartHelpers";
import type { CategoryKind } from "./reportsSession";
import type { CategoryShare } from "../../types";

export function CategoryBreakdownPanel(props: {
  shares: () => CategoryShare[];
  priorShares: () => CategoryShare[];
  categoryKind: () => CategoryKind;
  onCategoryKindChange: (kind: CategoryKind) => void;
  drilledRootId: () => string | null;
  onDrillRoot: (rootId: string | null) => void;
  onDrillTransactions: (categoryId: string | null) => void;
  showPercent: () => boolean;
  onTogglePercent: () => void;
}) {
  const hoveredIndex = signal<number | null>(null);
  const currency = () => currencyByCode(baseCurrency());
  const symbol = () => currency()?.symbol ?? "¥";

  const drilledRoot = computed(() => {
    const id = props.drilledRootId();
    if (!id) return null;
    return categories().find((c) => c.id === id) ?? null;
  });

  const bars = computed<CategoryBar[]>(() => {
    const cats = categories();
    const root = drilledRoot();
    const current = root
      ? categoryDrilldownBars(
          props.shares(),
          cats,
          root.id,
          t("reports.category.direct", { name: root.name }),
        )
      : categoryBars(props.shares(), cats);
    const prior = root
      ? categoryDrilldownBars(
          props.priorShares(),
          cats,
          root.id,
          t("reports.category.direct", { name: root.name }),
        )
      : categoryBars(props.priorShares(), cats);
    return mergeCategoryBarsWithPrior(current, prior);
  });

  const total = computed(() => categoryBarTotal(bars()));

  const xMax = computed(() => {
    let m = 0;
    for (const b of bars()) {
      if (b.value > m) m = b.value;
      if (b.priorValue > m) m = b.priorValue;
    }
    return niceAxisMax(m, 1.38);
  });

  const xDomain = computed<[number, number]>(() => [0, xMax()]);
  const xTicks = computed(() => linearTicks(xDomain(), 4));
  const chartHeight = () => Math.max(200, Math.max(6, bars().length) * 34);
  const marginLeft = () => (isPhoneTier() ? 64 : isTabletPortraitTier() ? 80 : 96);
  const marginRight = () => (isPhoneTier() ? 12 : isTabletPortraitTier() ? 20 : 28);
  const marginBottom = () => (isPhoneTier() ? 24 : 26);

  const handleBarSelect = (bar: CategoryBar | undefined) => {
    if (!bar) return;
    if (!drilledRoot()) {
      if (!bar.id) {
        props.onDrillTransactions(null);
        return;
      }
      if (!categoryRoot(categories(), bar.id)) return;
      props.onDrillRoot(bar.id);
      return;
    }
    if (!bar.id) return;
    props.onDrillTransactions(bar.id);
  };

  const barColor = () =>
    props.categoryKind() === "income" ? chartPalette().income : chartPalette().expense;

  const renderTooltip = () => {
    const idx = hoveredIndex();
    const list = bars();
    const bar = idx !== null ? list[idx] : undefined;
    if (!bar) return null;
    const masked = amountPrivacyEnabled();
    const pal = chartPalette();
    const sym = symbol();
    const curLabel =
      props.categoryKind() === "income"
        ? t("reports.monthly.income")
        : t("reports.monthly.expense");
    return (
      <PlotTooltipCard
        testID="category-tooltip"
        title={bar.name}
        rows={[
          {
            label: curLabel,
            value: formatBarEndLabel(bar.value, total(), masked, sym),
            color: barColor(),
            strong: true,
          },
          {
            label: t("reports.category.priorYear"),
            value: formatChartAmount(bar.priorValue, masked, sym),
            color: pal.muted,
          },
        ]}
        minWidth={195}
      />
    );
  };

  return (
    <View testID="category-card" class="rounded-[12px] border border-border bg-card p-4 gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="flex-row flex-wrap items-center gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {props.categoryKind() === "income"
              ? t("reports.category.titleIncome")
              : t("reports.category.title")}
          </Text>
          <If when={drilledRoot() !== null}>
            <View testID="category-breadcrumb" class="flex-row items-center gap-1.5">
              <Button
                testID="breadcrumb-root"
                class="px-1.5 py-0.5 rounded-[4px] hover:bg-accent"
                onPress={() => {
                  props.onDrillRoot(null);
                }}
              >
                <Text class="text-[12px] text-primary font-medium">
                  {t("reports.category.all")}
                </Text>
              </Button>
              <Text class="text-[12px] text-muted-foreground">›</Text>
              <Text testID="breadcrumb-current" class="text-[12px] font-semibold text-foreground">
                {drilledRoot()?.name ?? ""}
              </Text>
            </View>
          </If>
        </View>

        <View class="flex-row items-center gap-2">
          <View class="flex-row items-center rounded-[7px] border border-border bg-background p-0.5 gap-0.5">
            <Button
              testID="category-kind-expense"
              class={`h-6 px-2.5 rounded-[5px] items-center justify-center ${
                props.categoryKind() === "expense"
                  ? "bg-primary/15 border border-primary/40"
                  : "hover:bg-accent"
              }`}
              onPress={() => {
                props.onCategoryKindChange("expense");
              }}
            >
              <Text
                class={`text-[11px] ${
                  props.categoryKind() === "expense"
                    ? "text-primary font-semibold"
                    : "text-muted-foreground"
                }`}
              >
                {t("reports.monthly.expense")}
              </Text>
            </Button>
            <Button
              testID="category-kind-income"
              class={`h-6 px-2.5 rounded-[5px] items-center justify-center ${
                props.categoryKind() === "income"
                  ? "bg-primary/15 border border-primary/40"
                  : "hover:bg-accent"
              }`}
              onPress={() => {
                props.onCategoryKindChange("income");
              }}
            >
              <Text
                class={`text-[11px] ${
                  props.categoryKind() === "income"
                    ? "text-primary font-semibold"
                    : "text-muted-foreground"
                }`}
              >
                {t("reports.monthly.income")}
              </Text>
            </Button>
          </View>

          <Button
            testID="category-percent-toggle"
            class={`h-7 px-2.5 rounded-[6px] border items-center justify-center ${
              props.showPercent()
                ? "border-primary/40 bg-primary/15"
                : "border-border bg-background hover:bg-accent"
            }`}
            onPress={() => {
              props.onTogglePercent();
            }}
          >
            <Text
              class={`text-[11px] ${
                props.showPercent() ? "text-primary font-semibold" : "text-muted-foreground"
              }`}
            >
              {t("reports.category.showPercent")}
            </Text>
          </Button>
        </View>
      </View>

      <View class="gap-0.5">
        <Text class="text-[12px] text-muted-foreground">
          {props.categoryKind() === "income"
            ? t("reports.category.noteIncome")
            : t("reports.category.note")}
        </Text>
        <Text class="text-[12px] text-muted-foreground">{t("reports.category.drillHint")}</Text>
      </View>

      <If
        when={bars().length > 0}
        else={
          <View testID="category-empty" class="py-10 items-center justify-center">
            <Text class="text-[13px] text-muted-foreground">
              {props.categoryKind() === "income"
                ? t("reports.category.emptyIncome")
                : t("reports.category.empty")}
            </Text>
          </View>
        }
      >
        <View class="gap-3">
          <View class="flex-row items-center gap-4">
            <PlotLegendDot
              color={barColor()}
              label={
                props.categoryKind() === "income"
                  ? t("reports.monthly.income")
                  : t("reports.monthly.expense")
              }
            />
            <PlotLegendDot
              color={chartPalette().priorBar}
              label={t("reports.category.priorYear")}
            />
          </View>

          <View
            testID="category-plot-press-wrap"
            role="button"
            onPress={() => {
              const idx = hoveredIndex();
              if (idx !== null) {
                handleBarSelect(bars()[idx]);
              }
            }}
          >
            <Plot
              testID="category-bar-plot"
              data={bars()}
              xScale={{ type: "linear", domain: xDomain() }}
              yScale={{ type: "band", paddingInner: 0.28, paddingOuter: 0.14 }}
              accessibilityLabel={plotA11yLabel(
                props.categoryKind() === "income"
                  ? t("reports.category.titleIncome")
                  : t("reports.category.title"),
                bars().length,
              )}
              accessibilityValue={(() => {
                const first = bars()[0];
                if (!first) return undefined;
                return plotA11yValue(
                  first.name,
                  formatBarEndLabel(first.value, total(), amountPrivacyEnabled(), symbol()),
                );
              })()}
              onHoverChange={(ev) => {
                hoveredIndex.set(ev.index);
              }}
              tooltipContent={renderTooltip()}
              tooltipPlacement="pointer"
              style={{
                height: chartHeight(),
                marginLeft: marginLeft(),
                marginRight: marginRight(),
                marginBottom: marginBottom(),
              }}
            >
              <Grid x={xTicks()} style={{ stroke: chartPalette().grid, strokeWidth: 1 }} />
              <Bar
                value="value"
                cornerRadii={{ topRight: 4, bottomRight: 4 }}
                backgroundStyle={softBarFill(barColor(), "to right")}
                label={
                  props.showPercent()
                    ? barEndLabelFormatter<CategoryBar>(
                        (d) => d.value,
                        total(),
                        amountPrivacyEnabled(),
                        symbol(),
                      )
                    : undefined
                }
                labelStyle={{ paddingLeft: 6, fontSize: 11, color: chartPalette().text }}
              />
              <Bar
                value="priorValue"
                cornerRadii={{ topRight: 3, bottomRight: 3 }}
                backgroundStyle={{ backgroundColor: chartPalette().priorBar }}
              />
              <PlotAxis
                placement="left"
                format={categoryAxisLabelFormatter(bars(), (d) => d.name)}
                labelStyle={{
                  width: marginLeft() - 4,
                  paddingRight: 8,
                  textAlign: "right",
                  fontSize: 11,
                  color: chartPalette().text,
                }}
              />
              <PlotAxis
                placement="bottom"
                tickValues={xTicks()}
                format={axisAmountFormatter(amountPrivacyEnabled())}
                labelStyle={{ paddingTop: 6, fontSize: 11, color: chartPalette().ticks }}
              />
            </Plot>
          </View>

          <View class="flex-row flex-wrap gap-1.5" testID="category-drill-chips">
            <Each of={bars()} key={(b) => b.id ?? "__uncategorized__"}>
              {(bar) => (
                <Button
                  testID={`category-chip-${bar().id ?? "none"}`}
                  class="h-7 px-2.5 rounded-full border border-border bg-background hover:bg-accent flex-row items-center gap-1.5 justify-center"
                  onPress={() => {
                    handleBarSelect(bar());
                  }}
                >
                  <View
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: bar().color,
                    }}
                  />
                  <Text class="text-[11px] text-foreground">{bar().name}</Text>
                  <Text class="text-[11px] text-muted-foreground tabular-nums">
                    {formatBarEndLabel(bar().value, total(), amountPrivacyEnabled(), symbol())}
                  </Text>
                </Button>
              )}
            </Each>
          </View>
        </View>
      </If>
    </View>
  );
}
