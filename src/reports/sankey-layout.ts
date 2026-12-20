import type { CashFlowSankeyReport, SankeyNode } from "@ledger/types";

export interface PositionedSankeyNode {
  node: SankeyNode;
  x: number;
  y: number;
  h: number;
  w: number;
  labelY: number;
  hitY: number;
  hitH: number;
  sharePct: number;
}

export interface PositionedSankeyLink {
  id: string;
  nodeId: string;
  side: "inflow" | "outflow";
  d: string;
  amount_cents: number;
  sharePct: number;
}

export interface SankeyLayout {
  width: number;
  height: number;
  pool: { x: number; y: number; w: number; h: number };
  inflows: PositionedSankeyNode[];
  outflows: PositionedSankeyNode[];
  links: PositionedSankeyLink[];
}

const SVG_WIDTH = 860;
const NODE_WIDTH = 16;
const LEFT_X = 186;
const POOL_X = (SVG_WIDTH - NODE_WIDTH) / 2;
const RIGHT_X = SVG_WIDTH - LEFT_X - NODE_WIDTH;
const PAD_Y = 24;
const NODE_GAP = 10;
const MIN_NODE_H = 4;
const MIN_HIT_H = 22;
const MIN_LABEL_GAP = 18;
const ROW_MIN_SLOT = 28;

function resolveLabelPositions(rawCenters: number[], minY: number, maxY: number): number[] {
  if (rawCenters.length === 0) return [];
  const ys = [...rawCenters];
  ys[0] = Math.max(minY, ys[0]);
  for (let i = 1; i < ys.length; i += 1) {
    ys[i] = Math.max(ys[i], ys[i - 1] + MIN_LABEL_GAP);
  }
  const last = ys.length - 1;
  if (ys[last] > maxY) {
    ys[last] = maxY;
    for (let i = last - 1; i >= 0; i -= 1) {
      ys[i] = Math.min(ys[i], ys[i + 1] - MIN_LABEL_GAP);
    }
  }
  if (ys[0] < minY) {
    ys[0] = minY;
    for (let i = 1; i < ys.length; i += 1) {
      ys[i] = Math.max(ys[i], ys[i - 1] + MIN_LABEL_GAP);
    }
  }
  return ys;
}

function ribbonPath(
  x0: number,
  y0: number,
  h0: number,
  x1: number,
  y1: number,
  h1: number,
): string {
  const cx = (x0 + x1) / 2;
  return [
    `M ${x0.toFixed(1)},${y0.toFixed(1)}`,
    `C ${cx.toFixed(1)},${y0.toFixed(1)} ${cx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`,
    `L ${x1.toFixed(1)},${(y1 + h1).toFixed(1)}`,
    `C ${cx.toFixed(1)},${(y1 + h1).toFixed(1)} ${cx.toFixed(1)},${(y0 + h0).toFixed(1)} ${x0.toFixed(1)},${(y0 + h0).toFixed(1)}`,
    "Z",
  ].join(" ");
}

function layoutColumn(
  nodes: SankeyNode[],
  x: number,
  scale: number,
  svgHeight: number,
  poolTotal: number,
): PositionedSankeyNode[] {
  if (nodes.length === 0) return [];
  const heights = nodes.map((n) => Math.max(MIN_NODE_H, n.amount_cents * scale));
  const totalH = heights.reduce((s, h) => s + h, 0) + Math.max(0, nodes.length - 1) * NODE_GAP;
  let cursor = (svgHeight - totalH) / 2;
  const rawCenters: number[] = [];
  const items = nodes.map((node, i) => {
    const h = heights[i];
    const y = cursor;
    cursor += h + NODE_GAP;
    rawCenters.push(y + h / 2);
    const hitH = Math.max(h, MIN_HIT_H);
    const hitY = y + h / 2 - hitH / 2;
    return {
      node,
      x,
      y,
      h,
      w: NODE_WIDTH,
      labelY: y + h / 2,
      hitY,
      hitH,
      sharePct: poolTotal > 0 ? (node.amount_cents / poolTotal) * 100 : 0,
    };
  });
  const labelYs = resolveLabelPositions(rawCenters, 14, svgHeight - 14);
  return items.map((item, i) => ({ ...item, labelY: labelYs[i] }));
}

export function buildSankeyLayout(report: CashFlowSankeyReport): SankeyLayout {
  const maxCount = Math.max(report.inflows.length, report.outflows.length, 1);
  const height = Math.max(300, maxCount * ROW_MIN_SLOT + PAD_Y * 2 + 24);
  const maxGap = Math.max(0, maxCount - 1) * NODE_GAP;
  const usableH = Math.max(120, height - PAD_Y * 2 - maxGap);
  const scale = report.pool_total_cents > 0 ? usableH / report.pool_total_cents : 0;
  const poolH = Math.max(MIN_NODE_H, report.pool_total_cents * scale);
  const poolY = (height - poolH) / 2;
  const pool = { x: POOL_X, y: poolY, w: NODE_WIDTH, h: poolH };

  const inflows = layoutColumn(report.inflows, LEFT_X, scale, height, report.pool_total_cents);
  const outflows = layoutColumn(report.outflows, RIGHT_X, scale, height, report.pool_total_cents);
  const links: PositionedSankeyLink[] = [];

  let inPoolCursor = poolY;
  for (const item of inflows) {
    const sliceH = item.node.amount_cents * scale;
    links.push({
      id: `link:${item.node.id}`,
      nodeId: item.node.id,
      side: "inflow",
      d: ribbonPath(item.x + item.w, item.y, item.h, pool.x, inPoolCursor, sliceH),
      amount_cents: item.node.amount_cents,
      sharePct: item.sharePct,
    });
    inPoolCursor += sliceH;
  }

  let outPoolCursor = poolY;
  for (const item of outflows) {
    const sliceH = item.node.amount_cents * scale;
    links.push({
      id: `link:${item.node.id}`,
      nodeId: item.node.id,
      side: "outflow",
      d: ribbonPath(pool.x + pool.w, outPoolCursor, sliceH, item.x, item.y, item.h),
      amount_cents: item.node.amount_cents,
      sharePct: item.sharePct,
    });
    outPoolCursor += sliceH;
  }

  return { width: SVG_WIDTH, height, pool, inflows, outflows, links };
}

export function isSankeyNodeDrillable(node: SankeyNode): boolean {
  return (
    node.node_type === "category" ||
    node.node_type === "uncategorized" ||
    node.node_type === "dividend"
  );
}
