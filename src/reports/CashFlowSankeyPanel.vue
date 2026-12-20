<script setup lang="ts">
import { computed, ref } from "vue";
import { NCard, NEmpty, NText } from "naive-ui";
import { t } from "@ledger/i18n";
import { useAppStore } from "@/stores/app";
import { useIsPhoneTier } from "@ledger/window-tier";
import { AMOUNT_PRIVACY_MASK, amountPrivacyEnabled, formatAmount } from "@ledger/money";
import { kindSemanticColor } from "@ledger/theme/semantic-colors";
import { accentColor } from "@ledger/theme/overrides";
import { UNCATEGORIZED_COLOR, categoryColor } from "@ledger/utils/category-chart";
import type { CashFlowSankeyReport, SankeyNode } from "@ledger/types";
import { buildSankeyLayout, isSankeyNodeDrillable } from "./sankey-layout";
import {
  sankeyDetailBar,
  sankeyDrillable,
  sankeyLink,
  sankeyMobileColumns,
  sankeyMobileFill,
  sankeyMobileList,
  sankeyMobileRow,
  sankeyMobileRowHead,
  sankeyMobileTrack,
  sankeyNodeGroup,
  sankeyScroll,
  sankeySvg,
} from "./CashFlowSankeyPanel.css";

const props = defineProps<{ report: CashFlowSankeyReport }>();
const emit = defineEmits<{ (e: "drilldown", node: SankeyNode): void }>();

const app = useAppStore();
const isPhoneTier = useIsPhoneTier();
const activeNodeId = ref<string | null>(null);

const layout = computed(() => buildSankeyLayout(props.report));

const isEmpty = computed(
  () =>
    props.report.pool_total_cents <= 0 ||
    (props.report.inflows.length === 0 && props.report.outflows.length === 0),
);

const labelColor = computed(() =>
  app.theme === "dark" ? "rgba(255, 255, 255, 0.85)" : "rgba(0, 0, 0, 0.82)",
);
const subLabelColor = computed(() =>
  app.theme === "dark" ? "rgba(255, 255, 255, 0.55)" : "rgba(0, 0, 0, 0.52)",
);
const trackBg = computed(() =>
  app.theme === "dark" ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.08)",
);
const poolColor = computed(() => accentColor(app.theme).base);

function nodeColor(node: SankeyNode): string {
  switch (node.node_type) {
    case "dividend":
      return kindSemanticColor("dividend", app.theme);
    case "surplus":
      return kindSemanticColor("income", app.theme);
    case "deficit":
      return kindSemanticColor("expense", app.theme);
    case "net_refund":
      return kindSemanticColor("refund", app.theme);
    case "uncategorized":
      return UNCATEGORIZED_COLOR;
    case "other":
      return app.theme === "dark" ? "#8b949e" : "#8c959f";
    case "pool":
      return poolColor.value;
    case "category":
      return node.category_id ? categoryColor(node.category_id) : UNCATEGORIZED_COLOR;
  }
}

function nodeLabel(node: SankeyNode): string {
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

function formatSharePct(pct: number): string {
  if (amountPrivacyEnabled.value) return AMOUNT_PRIVACY_MASK;
  return `${pct.toFixed(1)}%`;
}

function nodeOpacity(nodeId: string): number {
  if (activeNodeId.value === null) return 1;
  return activeNodeId.value === nodeId ? 1 : 0.35;
}

function linkOpacity(nodeId: string): number {
  if (activeNodeId.value === null) return 0.28;
  return activeNodeId.value === nodeId ? 0.62 : 0.08;
}

const activeNode = computed<SankeyNode | null>(() => {
  if (activeNodeId.value === null) return null;
  return (
    props.report.inflows.find((n) => n.id === activeNodeId.value) ??
    props.report.outflows.find((n) => n.id === activeNodeId.value) ??
    null
  );
});

const activeNodeShare = computed(() => {
  const node = activeNode.value;
  if (!node || props.report.pool_total_cents <= 0) return 0;
  return (node.amount_cents / props.report.pool_total_cents) * 100;
});

function handleNodeClick(node: SankeyNode) {
  if (isSankeyNodeDrillable(node)) {
    emit("drilldown", node);
    return;
  }
  activeNodeId.value = activeNodeId.value === node.id ? null : node.id;
}

function handleNodeKeydown(event: KeyboardEvent, node: SankeyNode) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    handleNodeClick(node);
  }
}

const colorById = computed(() => {
  const map = new Map<string, string>();
  for (const n of props.report.inflows) map.set(n.id, nodeColor(n));
  for (const n of props.report.outflows) map.set(n.id, nodeColor(n));
  return map;
});
</script>

<template>
  <NCard size="small" :title="t('reports.sankey.title')" data-testid="cash-flow-sankey-card">
    <NText depth="3" style="font-size: 12px; display: block; margin-bottom: 8px">
      {{ t("reports.sankey.note") }}
    </NText>
    <NText
      v-if="!isEmpty"
      style="font-size: 12px; display: block; margin-bottom: 8px"
      data-testid="sankey-summary"
    >
      {{
        t("reports.sankey.summary", {
          income: formatAmount(report.total_income_cents),
          expense: formatAmount(report.total_expense_cents),
          pool: formatAmount(report.pool_total_cents),
        })
      }}
    </NText>
    <NEmpty
      v-if="isEmpty"
      :description="t('reports.sankey.empty')"
      data-testid="cash-flow-sankey-empty"
    />
    <template v-else>
      <div v-if="isPhoneTier" :class="sankeyMobileColumns" data-testid="sankey-mobile-bars">
        <div>
          <NText strong style="font-size: 12px; display: block; margin-bottom: 6px">
            {{ t("reports.sankey.inflowsTitle") }}
          </NText>
          <div :class="sankeyMobileList">
            <button
              v-for="item in layout.inflows"
              :key="item.node.id"
              type="button"
              :class="[sankeyMobileRow, isSankeyNodeDrillable(item.node) ? sankeyDrillable : '']"
              :data-testid="`sankey-node-${item.node.id}`"
              @click="handleNodeClick(item.node)"
            >
              <div :class="sankeyMobileRowHead">
                <span>{{ nodeLabel(item.node) }}</span>
                <span class="tabular-nums">
                  {{ formatAmount(item.node.amount_cents) }} · {{ formatSharePct(item.sharePct) }}
                </span>
              </div>
              <div :class="sankeyMobileTrack" :style="{ backgroundColor: trackBg }">
                <div
                  :class="sankeyMobileFill"
                  :style="{
                    width: `${Math.max(2, item.sharePct)}%`,
                    backgroundColor: nodeColor(item.node),
                  }"
                />
              </div>
            </button>
          </div>
        </div>
        <div>
          <NText strong style="font-size: 12px; display: block; margin-bottom: 6px">
            {{ t("reports.sankey.outflowsTitle") }}
          </NText>
          <div :class="sankeyMobileList">
            <button
              v-for="item in layout.outflows"
              :key="item.node.id"
              type="button"
              :class="[sankeyMobileRow, isSankeyNodeDrillable(item.node) ? sankeyDrillable : '']"
              :data-testid="`sankey-node-${item.node.id}`"
              @click="handleNodeClick(item.node)"
            >
              <div :class="sankeyMobileRowHead">
                <span>{{ nodeLabel(item.node) }}</span>
                <span class="tabular-nums">
                  {{ formatAmount(item.node.amount_cents) }} · {{ formatSharePct(item.sharePct) }}
                </span>
              </div>
              <div :class="sankeyMobileTrack" :style="{ backgroundColor: trackBg }">
                <div
                  :class="sankeyMobileFill"
                  :style="{
                    width: `${Math.max(2, item.sharePct)}%`,
                    backgroundColor: nodeColor(item.node),
                  }"
                />
              </div>
            </button>
          </div>
        </div>
      </div>
      <div v-else :class="sankeyScroll" @mouseleave="activeNodeId = null">
        <svg
          :class="sankeySvg"
          :viewBox="`0 0 ${layout.width} ${layout.height}`"
          role="img"
          data-testid="cash-flow-sankey-svg"
          :aria-label="
            t('reports.sankey.chartAria', {
              inflows: layout.inflows.length,
              outflows: layout.outflows.length,
            })
          "
        >
          <path
            v-for="link in layout.links"
            :key="link.id"
            :d="link.d"
            :class="sankeyLink"
            :fill="colorById.get(link.nodeId) ?? poolColor"
            :fill-opacity="linkOpacity(link.nodeId)"
            @mouseenter="activeNodeId = link.nodeId"
          />

          <g data-testid="sankey-pool">
            <rect
              :x="layout.pool.x"
              :y="layout.pool.y"
              :width="layout.pool.w"
              :height="layout.pool.h"
              rx="3"
              :fill="poolColor"
            />
            <text
              :x="layout.pool.x + layout.pool.w / 2"
              :y="Math.max(12, layout.pool.y - 8)"
              text-anchor="middle"
              font-size="11"
              font-weight="600"
              :fill="labelColor"
            >
              {{ t("reports.sankey.pool") }}
            </text>
          </g>

          <g
            v-for="item in layout.inflows"
            :key="item.node.id"
            :class="[sankeyNodeGroup, isSankeyNodeDrillable(item.node) ? sankeyDrillable : '']"
            :style="{ opacity: nodeOpacity(item.node.id) }"
            :data-testid="`sankey-node-${item.node.id}`"
            :data-node-type="item.node.node_type"
            :role="isSankeyNodeDrillable(item.node) ? 'button' : undefined"
            :tabindex="isSankeyNodeDrillable(item.node) ? 0 : undefined"
            @mouseenter="activeNodeId = item.node.id"
            @focus="activeNodeId = item.node.id"
            @blur="activeNodeId = null"
            @click="handleNodeClick(item.node)"
            @keydown="handleNodeKeydown($event, item.node)"
          >
            <rect
              :x="0"
              :y="item.hitY"
              :width="item.x + item.w"
              :height="item.hitH"
              fill="transparent"
            />
            <rect
              :x="item.x"
              :y="item.y"
              :width="item.w"
              :height="item.h"
              rx="2"
              :fill="nodeColor(item.node)"
            />
            <text
              :x="item.x - 8"
              :y="item.labelY"
              text-anchor="end"
              dominant-baseline="middle"
              font-size="12"
              :fill="labelColor"
            >
              {{ nodeLabel(item.node) }}
              <tspan dx="6" font-size="11" :fill="subLabelColor">
                {{ formatAmount(item.node.amount_cents) }}
              </tspan>
            </text>
          </g>

          <g
            v-for="item in layout.outflows"
            :key="item.node.id"
            :class="[sankeyNodeGroup, isSankeyNodeDrillable(item.node) ? sankeyDrillable : '']"
            :style="{ opacity: nodeOpacity(item.node.id) }"
            :data-testid="`sankey-node-${item.node.id}`"
            :data-node-type="item.node.node_type"
            :role="isSankeyNodeDrillable(item.node) ? 'button' : undefined"
            :tabindex="isSankeyNodeDrillable(item.node) ? 0 : undefined"
            @mouseenter="activeNodeId = item.node.id"
            @focus="activeNodeId = item.node.id"
            @blur="activeNodeId = null"
            @click="handleNodeClick(item.node)"
            @keydown="handleNodeKeydown($event, item.node)"
          >
            <rect
              :x="item.x"
              :y="item.hitY"
              :width="layout.width - item.x"
              :height="item.hitH"
              fill="transparent"
            />
            <rect
              :x="item.x"
              :y="item.y"
              :width="item.w"
              :height="item.h"
              rx="2"
              :fill="nodeColor(item.node)"
            />
            <text
              :x="item.x + item.w + 8"
              :y="item.labelY"
              text-anchor="start"
              dominant-baseline="middle"
              font-size="12"
              :fill="labelColor"
            >
              {{ nodeLabel(item.node) }}
              <tspan dx="6" font-size="11" :fill="subLabelColor">
                {{ formatAmount(item.node.amount_cents) }}
              </tspan>
            </text>
          </g>
        </svg>
      </div>
      <div :class="sankeyDetailBar" data-testid="sankey-detail">
        <template v-if="activeNode">
          <NText class="tabular-nums">
            {{
              t("reports.sankey.tooltip", {
                label: nodeLabel(activeNode),
                amount: formatAmount(activeNode.amount_cents),
                pct: formatSharePct(activeNodeShare),
              })
            }}
          </NText>
          <NText depth="3">
            {{
              isSankeyNodeDrillable(activeNode)
                ? t("reports.sankey.drillableHint")
                : t("reports.sankey.nonDrillableHint")
            }}
          </NText>
        </template>
      </div>
    </template>
  </NCard>
</template>
