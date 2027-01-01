import { computed, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Plot, Sankey, type SankeyLink } from "nsh/base/plot";
import { t } from "nsh/i18n";
import { amountPrivacyEnabled, AMOUNT_PRIVACY_MASK, formatAmount } from "../../money";
import { baseCurrency, currencyByCode } from "../../state/referenceStore";
import { PlotTooltipCard } from "../../components/PlotParts";
import { chartPalette, formatChartAmount, plotA11yLabel, withAlpha } from "../../components/plot";
import { isPhoneTier, isTabletPortraitTier } from "../../state/responsive";
import { isSankeyNodeDrillable } from "./chartHelpers";
import type { CashFlowSankeyReport, SankeyNode } from "../../types";

interface SankeyDatum {
  id: string;
  label: string;
  nodeType: SankeyNode["node_type"];
  side: SankeyNode["side"];
  amountCents: number;
  drillable: boolean;
  sourceNode: SankeyNode | null;
}

function nodeLabelText(node: SankeyNode): string {
  switch (node.node_type) {
    case "dividend":
      return t("reports.sankey.dividend");
    case "uncategorized":
      return t("reports.sankey.uncategorized");
    case "other":
      return t("reports.sankey.other", { count: node.other_count });
    case "surplus":
      return t("reports.sankey.surplus");
    case "deficit":
      return t("reports.sankey.deficit");
    case "net_refund":
      return t("reports.sankey.netRefund", { name: node.label });
    case "pool":
      return t("reports.sankey.pool");
    case "category":
      return node.label;
  }
}

interface SankeyNodeVisual {
  fillClass: string;
  barColor: (pal: ReturnType<typeof chartPalette>) => string;
}

function nodeVisual(nodeType: SankeyNode["node_type"], side: SankeyNode["side"]): SankeyNodeVisual {
  switch (nodeType) {
    case "dividend":
    case "surplus":
      return { fillClass: "fill-emerald-500", barColor: (pal) => pal.income };
    case "deficit":
      return { fillClass: "fill-rose-500", barColor: (pal) => pal.expense };
    case "net_refund":
      return { fillClass: "fill-sky-500", barColor: (pal) => pal.refund };
    case "uncategorized":
      return { fillClass: "fill-zinc-400", barColor: (pal) => pal.muted };
    case "other":
      return { fillClass: "fill-slate-400", barColor: (pal) => pal.muted };
    case "pool":
      return { fillClass: "fill-amber-500", barColor: (pal) => pal.warning };
    case "category":
      return side === "inflow"
        ? { fillClass: "fill-emerald-600", barColor: (pal) => pal.income }
        : { fillClass: "fill-rose-400", barColor: (pal) => pal.expense };
  }
}

interface SankeyGraph {
  key: string;
  nodes: SankeyDatum[];
  links: SankeyLink[];
}

function buildSankeyGraph(report: CashFlowSankeyReport): SankeyGraph {
  const nodes: SankeyDatum[] = [];
  const links: SankeyLink[] = [];

  const inflowNodes = report.inflows.filter((n) => n.amount_cents > 0);
  const outflowNodes = report.outflows.filter((n) => n.amount_cents > 0);

  if (inflowNodes.length === 0 && outflowNodes.length === 0) {
    return { key: "0:", nodes, links };
  }

  for (const n of inflowNodes) {
    nodes.push({
      id: n.id,
      label: nodeLabelText(n),
      nodeType: n.node_type,
      side: n.side,
      amountCents: n.amount_cents,
      drillable: isSankeyNodeDrillable(n),
      sourceNode: n,
    });
  }

  const poolIndex = nodes.length;
  nodes.push({
    id: "__pool__",
    label: t("reports.sankey.pool"),
    nodeType: "pool",
    side: "pool",
    amountCents: report.pool_total_cents,
    drillable: false,
    sourceNode: null,
  });

  for (let i = 0; i < inflowNodes.length; i += 1) {
    links.push({ source: i, target: poolIndex, value: inflowNodes[i].amount_cents });
  }

  for (const n of outflowNodes) {
    const targetIndex = nodes.length;
    nodes.push({
      id: n.id,
      label: nodeLabelText(n),
      nodeType: n.node_type,
      side: n.side,
      amountCents: n.amount_cents,
      drillable: isSankeyNodeDrillable(n),
      sourceNode: n,
    });
    links.push({ source: poolIndex, target: targetIndex, value: n.amount_cents });
  }

  const key = `${nodes.length}:${links.map((l) => `${l.source}>${l.target}`).join(",")}`;
  return { key, nodes, links };
}

export function CashFlowSankeyPanel(props: {
  report: () => CashFlowSankeyReport;
  onDrilldown: (node: SankeyNode) => void;
}) {
  const hoveredIndex = signal<number | null>(null);
  const currency = () => currencyByCode(baseCurrency());
  const symbol = () => currency()?.symbol ?? "¥";

  const isEmpty = () => {
    const r = props.report();
    return r.pool_total_cents <= 0 || (r.inflows.length === 0 && r.outflows.length === 0);
  };

  const graph = computed(() => buildSankeyGraph(props.report()));

  const formatSharePct = (amount: number, masked: boolean) => {
    if (masked) return AMOUNT_PRIVACY_MASK;
    const pool = props.report().pool_total_cents;
    if (pool <= 0) return "0.0%";
    return `${((amount / pool) * 100).toFixed(1)}%`;
  };

  const NODE_PADDING = 14;
  const SANKEY_TOP_MARGIN = 28;
  const MIN_LABEL_SLOT_PX = 16;

  const chartHeight = () => {
    const r = props.report();
    const maxRows = Math.max(r.inflows.length, r.outflows.length, 4);
    return Math.max(300, maxRows * 48 + 40);
  };

  const sankeyHorizontalMargin = () => (isTabletPortraitTier() ? 76 : 168);

  const shareBarWidthPct = (amount: number) => {
    const pool = props.report().pool_total_cents;
    if (pool <= 0) return 0;
    return Math.max(0, Math.min(100, (amount / pool) * 100));
  };

  const handleNodePress = (datum: SankeyDatum | undefined) => {
    if (!datum || !datum.sourceNode || !datum.drillable) return;
    props.onDrilldown(datum.sourceNode);
  };

  const renderTooltip = () => {
    const idx = hoveredIndex();
    const datum = idx !== null ? graph().nodes[idx] : undefined;
    if (!datum) return null;
    const masked = amountPrivacyEnabled();
    const sym = symbol();
    return (
      <PlotTooltipCard
        testID="sankey-tooltip"
        title={datum.label}
        rows={[
          {
            label: formatSharePct(datum.amountCents, masked),
            value: formatChartAmount(datum.amountCents, masked, sym),
            strong: true,
          },
        ]}
        footer={
          datum.drillable ? t("reports.sankey.drillableHint") : t("reports.sankey.nonDrillableHint")
        }
        minWidth={185}
      />
    );
  };

  const activeNode = () => {
    const idx = hoveredIndex();
    return idx !== null ? (graph().nodes[idx] ?? null) : null;
  };

  const visibleInflows = () => props.report().inflows.filter((n) => n.amount_cents > 0);
  const visibleOutflows = () => props.report().outflows.filter((n) => n.amount_cents > 0);

  const shouldShowInlineLabel = (datum: SankeyDatum): boolean => {
    if (datum.nodeType === "pool") return true;
    const pool = props.report().pool_total_cents;
    if (pool <= 0) return false;
    const sideNodes = datum.side === "inflow" ? visibleInflows() : visibleOutflows();
    const innerH = chartHeight() - SANKEY_TOP_MARGIN;
    const totalPad = Math.max(0, sideNodes.length - 1) * NODE_PADDING;
    const usableH = Math.max(0, innerH - totalPad);
    const nodeH = (datum.amountCents / pool) * usableH;
    return nodeH + NODE_PADDING >= MIN_LABEL_SLOT_PX;
  };

  const formatNodeInlineLabel = (datum: SankeyDatum, masked: boolean, sym: string): string => {
    if (!shouldShowInlineLabel(datum)) return "";
    if (isTabletPortraitTier()) return datum.label;
    return `${datum.label}  ${formatChartAmount(datum.amountCents, masked, sym)}`;
  };

  const renderMobileSection = (title: string, nodes: () => SankeyNode[]) => (
    <View class="w-full gap-1.5">
      <Text class="text-[11px] font-semibold text-muted-foreground">{title}</Text>
      <View class="w-full gap-1.5">
        <Each of={nodes()} key={(n) => n.id}>
          {(node) => {
            const drillable = () => isSankeyNodeDrillable(node());
            const color = () => nodeVisual(node().node_type, node().side).barColor(chartPalette());
            return (
              <Button
                testID={`sankey-node-${node().id}`}
                disabled={!drillable()}
                class={`w-full min-h-[48px] px-2.5 py-2 rounded-[8px] border flex-col items-stretch justify-center gap-1.5 ${
                  drillable()
                    ? "border-border bg-background hover:bg-accent"
                    : "border-border/50 bg-background/50 opacity-80"
                }`}
                onPress={() => {
                  if (drillable()) props.onDrilldown(node());
                }}
              >
                <View class="w-full flex-row items-center justify-between gap-2">
                  <Text class="text-[12px] font-medium text-foreground truncate flex-1 text-left">
                    {nodeLabelText(node())}
                  </Text>
                  <Text class="text-[12px] text-foreground tabular-nums shrink-0">
                    {formatAmount(node().amount_cents, currency())}
                  </Text>
                  <Text class="text-[11px] text-muted-foreground tabular-nums shrink-0">
                    {formatSharePct(node().amount_cents, amountPrivacyEnabled())}
                  </Text>
                </View>
                <View class="w-full h-2 rounded-full bg-muted overflow-hidden">
                  <View
                    testID={`sankey-bar-${node().id}`}
                    style={{
                      width: `${shareBarWidthPct(node().amount_cents)}%`,
                      height: 8,
                      borderRadius: 4,
                      backgroundImage: `linear-gradient(to right, ${withAlpha(color(), 0.45)}, ${color()})`,
                    }}
                  />
                </View>
              </Button>
            );
          }}
        </Each>
      </View>
    </View>
  );

  return (
    <View
      testID="cash-flow-sankey-card"
      class="rounded-[12px] border border-border bg-card p-4 gap-3"
    >
      <Text class="text-[15px] font-semibold text-card-foreground">
        {t("reports.sankey.title")}
      </Text>
      <Text class="text-[12px] text-muted-foreground">{t("reports.sankey.note")}</Text>

      <If
        when={!isEmpty()}
        else={
          <View testID="cash-flow-sankey-empty" class="py-10 items-center justify-center">
            <Text class="text-[13px] text-muted-foreground">{t("reports.sankey.empty")}</Text>
          </View>
        }
      >
        <View class="gap-3">
          <Text testID="sankey-summary" class="text-[12px] text-foreground tabular-nums">
            {t("reports.sankey.summary", {
              income: formatAmount(props.report().total_income_cents, currency()),
              expense: formatAmount(props.report().total_expense_cents, currency()),
              pool: formatAmount(props.report().pool_total_cents, currency()),
            })}
          </Text>

          <If
            when={!isPhoneTier()}
            else={
              <View testID="sankey-mobile-bars" class="w-full gap-3">
                {renderMobileSection(t("reports.sankey.inflowsTitle"), visibleInflows)}
                {renderMobileSection(t("reports.sankey.outflowsTitle"), visibleOutflows)}
              </View>
            }
          >
            <View class="gap-3">
              <View
                testID="sankey-plot-press-wrap"
                role="button"
                onPress={() => {
                  const idx = hoveredIndex();
                  if (idx !== null) {
                    handleNodePress(graph().nodes[idx]);
                  }
                }}
              >
                <Each of={graph().nodes.length > 0 ? [graph()] : []} key={(g) => g.key}>
                  {(g) => (
                    <Plot
                      testID="cash-flow-sankey-plot"
                      data={g().nodes}
                      accessibilityLabel={plotA11yLabel(
                        t("reports.sankey.title"),
                        g().nodes.length,
                      )}
                      onHoverChange={(ev) => {
                        hoveredIndex.set(ev.index);
                      }}
                      tooltipContent={renderTooltip()}
                      tooltipPlacement="pointer"
                      style={{
                        height: chartHeight(),
                        marginTop: SANKEY_TOP_MARGIN,
                        marginLeft: sankeyHorizontalMargin(),
                        marginRight: sankeyHorizontalMargin(),
                      }}
                    >
                      <Sankey
                        links={g().links}
                        nodeWidth={16}
                        nodePadding={NODE_PADDING}
                        nodeAlign="justify"
                        nodeCornerRadius={3}
                        minLinkWidth={2}
                        hoverDim={0.72}
                        nodeClass={(d: SankeyDatum) => nodeVisual(d.nodeType, d.side).fillClass}
                        linkClass="fill-foreground/15"
                        nodeLabel={(d: SankeyDatum) =>
                          formatNodeInlineLabel(d, amountPrivacyEnabled(), symbol())
                        }
                        nodeLabelStyle={{
                          fontSize: 11,
                          color: chartPalette().text,
                          paddingHorizontal: 6,
                        }}
                      />
                    </Plot>
                  )}
                </Each>
              </View>

              <View
                testID="sankey-detail"
                class="min-h-[24px] flex-row flex-wrap items-center justify-between gap-2 rounded-[8px] bg-background/60 px-3 py-1.5 border border-border/60"
              >
                <If
                  when={activeNode() !== null}
                  else={
                    <Text class="text-[11px] text-muted-foreground">
                      {t("reports.sankey.drillableHint")}
                    </Text>
                  }
                >
                  {() => {
                    const n = activeNode() as SankeyDatum;
                    const masked = amountPrivacyEnabled();
                    return (
                      <View class="flex-1 flex-row flex-wrap items-center justify-between gap-2">
                        <Text class="text-[12px] text-foreground tabular-nums">
                          {t("reports.sankey.tooltip", {
                            label: n.label,
                            amount: formatChartAmount(n.amountCents, masked, symbol()),
                            pct: formatSharePct(n.amountCents, masked),
                          })}
                        </Text>
                        <Text class="text-[11px] text-muted-foreground">
                          {n.drillable
                            ? t("reports.sankey.drillableHint")
                            : t("reports.sankey.nonDrillableHint")}
                        </Text>
                      </View>
                    );
                  }}
                </If>
              </View>

              <View class="flex-row flex-wrap gap-4" testID="sankey-node-chips">
                <View class="flex-1 min-w-[220px] gap-1.5">
                  <Text class="text-[11px] font-semibold text-muted-foreground">
                    {t("reports.sankey.inflowsTitle")}
                  </Text>
                  <View class="flex-row flex-wrap gap-1.5">
                    <Each of={visibleInflows()} key={(n) => n.id}>
                      {(node) => {
                        const drillable = () => isSankeyNodeDrillable(node());
                        return (
                          <Button
                            testID={`sankey-node-${node().id}`}
                            disabled={!drillable()}
                            class={`h-7 px-2.5 rounded-full border flex-row items-center gap-1.5 justify-center ${
                              drillable()
                                ? "border-border bg-background hover:bg-accent"
                                : "border-border/50 bg-background/50 opacity-70"
                            }`}
                            onPress={() => {
                              if (drillable()) props.onDrilldown(node());
                            }}
                          >
                            <Text class="text-[11px] text-foreground">{nodeLabelText(node())}</Text>
                            <Text class="text-[11px] text-muted-foreground tabular-nums">
                              {formatAmount(node().amount_cents, currency())}
                            </Text>
                          </Button>
                        );
                      }}
                    </Each>
                  </View>
                </View>

                <View class="flex-1 min-w-[220px] gap-1.5">
                  <Text class="text-[11px] font-semibold text-muted-foreground">
                    {t("reports.sankey.outflowsTitle")}
                  </Text>
                  <View class="flex-row flex-wrap gap-1.5">
                    <Each of={visibleOutflows()} key={(n) => n.id}>
                      {(node) => {
                        const drillable = () => isSankeyNodeDrillable(node());
                        return (
                          <Button
                            testID={`sankey-node-${node().id}`}
                            disabled={!drillable()}
                            class={`h-7 px-2.5 rounded-full border flex-row items-center gap-1.5 justify-center ${
                              drillable()
                                ? "border-border bg-background hover:bg-accent"
                                : "border-border/50 bg-background/50 opacity-70"
                            }`}
                            onPress={() => {
                              if (drillable()) props.onDrilldown(node());
                            }}
                          >
                            <Text class="text-[11px] text-foreground">{nodeLabelText(node())}</Text>
                            <Text class="text-[11px] text-muted-foreground tabular-nums">
                              {formatAmount(node().amount_cents, currency())}
                            </Text>
                          </Button>
                        );
                      }}
                    </Each>
                  </View>
                </View>
              </View>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
