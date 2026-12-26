export const AMOUNT_PRIVACY_MASK = "••••";

export type TrendRangeId = "3m" | "6m" | "ytd" | "1y";

export interface NetWorthPoint {
  date: string;
  label: string;
  net_worth_cents: number;
  accounts_balance_cents: number;
  holdings_market_value_cents: number;
  physical_assets_value_cents: number;
  return_pct: number;
  is_current_anchor: boolean;
  missing_price_count: number;
  missing_fx_count: number;
}

export type CategoryKind = "expense" | "income";

export interface CategoryNode {
  id: string;
  name: string;
  color: string;
  current_cents: number;
  prior_cents: number;
  children?: CategoryNode[];
}

export interface MonthlyRow {
  month: string;
  label: string;
  income_cents: number;
  expense_cents: number;
  refund_cents: number;
}

export interface ChartPalette {
  primary: string;
  income: string;
  expense: string;
  refund: string;
  transfer: string;
  warning: string;
  grid: string;
  baseline: string;
  ticks: string;
  text: string;
  muted: string;
  card: string;
  popover: string;
  border: string;
  crossLine: string;
  crossBand: string;
  priorBar: string;
}

export function chartPalette(dark: boolean): ChartPalette {
  if (dark) {
    return {
      primary: "#f59e0b",
      income: "#63e2b7",
      expense: "#e88080",
      refund: "#63a8f2",
      transfer: "#b37feb",
      warning: "#f0c060",
      grid: "rgba(255, 255, 255, 0.10)",
      baseline: "rgba(255, 255, 255, 0.24)",
      ticks: "rgba(255, 255, 255, 0.60)",
      text: "#ececec",
      muted: "#a0a0a0",
      card: "#161618",
      popover: "#1c1c1e",
      border: "#2a2a2e",
      crossLine: "rgba(236, 236, 236, 0.28)",
      crossBand: "rgba(236, 236, 236, 0.06)",
      priorBar: "rgba(160, 160, 160, 0.34)",
    };
  }
  return {
    primary: "#b45309",
    income: "#18a058",
    expense: "#d03050",
    refund: "#2080f0",
    transfer: "#722ed1",
    warning: "#d48806",
    grid: "rgba(0, 0, 0, 0.08)",
    baseline: "rgba(0, 0, 0, 0.20)",
    ticks: "rgba(0, 0, 0, 0.58)",
    text: "#1f2225",
    muted: "#767c82",
    card: "#ffffff",
    popover: "#ffffff",
    border: "#e0e0e6",
    crossLine: "rgba(31, 34, 37, 0.26)",
    crossBand: "rgba(31, 34, 37, 0.05)",
    priorBar: "rgba(118, 124, 130, 0.30)",
  };
}

export function withAlpha(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function formatChartAmount(cents: number, masked: boolean, symbol = "¥"): string {
  if (masked) return AMOUNT_PRIVACY_MASK;
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const yuan = Math.floor(abs / 100);
  const fen = abs % 100;
  const yuanStr = yuan.toLocaleString("zh-CN");
  const fenStr = fen === 0 ? "" : `.${String(fen).padStart(2, "0").replace(/0+$/, "")}`;
  return `${neg ? "-" : ""}${symbol}${yuanStr}${fenStr}`;
}

export function formatAxisAmount(cents: number, masked: boolean): string {
  if (masked) return AMOUNT_PRIVACY_MASK;
  if (Math.abs(cents) < 1_000_000) return formatChartAmount(cents, false, "");
  const wan = Math.round((cents / 1_000_000) * 10) / 10;
  return `${Number.isInteger(wan) ? wan : wan.toFixed(1)}万`;
}

export function formatRateTick(pct: number, masked: boolean): string {
  if (masked) return AMOUNT_PRIVACY_MASK;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(1)}%`;
}

export function sharePercent(value: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((value / total) * 100);
}

export function formatBarEndLabel(value: number, total: number, masked: boolean): string {
  const amt = formatChartAmount(value, masked);
  if (total <= 0) return amt;
  return `${amt} · ${sharePercent(value, total)}%`;
}

export function formatYoyChange(current: number, prior: number, masked: boolean): string {
  if (prior <= 0) return "上期无记录";
  const pct = ((current - prior) / prior) * 100;
  if (masked) return `同比 ${pct >= 0 ? "上升" : "下降"}`;
  const sign = pct > 0 ? "+" : "";
  return `同比 ${sign}${pct.toFixed(1)}%`;
}

export function niceAxisMax(maxValue: number, headroom = 1.32): number {
  if (maxValue <= 0) return 10000;
  const target = maxValue * headroom;
  const mag = Math.pow(10, Math.floor(Math.log10(target)));
  const norm = target / mag;
  const step =
    norm <= 1.2
      ? 1.2
      : norm <= 1.5
        ? 1.5
        : norm <= 2
          ? 2
          : norm <= 2.5
            ? 2.5
            : norm <= 3
              ? 3
              : norm <= 4
                ? 4
                : norm <= 5
                  ? 5
                  : norm <= 6
                    ? 6
                    : norm <= 8
                      ? 8
                      : 10;
  return Math.ceil((step * mag) / 100) * 100;
}

export function linearRange(values: number[], padRatio = 0.12): [number, number] {
  if (values.length === 0) return [0, 100];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const pad = span * padRatio;
  const loRaw = Math.max(0, min - pad);
  const hiRaw = max + pad;
  const roughStep = Math.max(100, (hiRaw - loRaw) / 4);
  const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / mag;
  const niceStep =
    (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 3 ? 3 : norm <= 5 ? 5 : 10) * mag;
  const lo = Math.floor(loRaw / niceStep) * niceStep;
  const hi = Math.ceil(hiRaw / niceStep) * niceStep;
  return [lo, hi];
}

export const NET_WORTH_POINTS_1Y: NetWorthPoint[] = [
  {
    date: "2026-01-31",
    label: "1月",
    net_worth_cents: 82_400_000,
    accounts_balance_cents: 26_800_000,
    holdings_market_value_cents: 39_600_000,
    physical_assets_value_cents: 16_000_000,
    return_pct: 0.0,
    is_current_anchor: false,
    missing_price_count: 0,
    missing_fx_count: 0,
  },
  {
    date: "2026-02-28",
    label: "2月",
    net_worth_cents: 83_950_000,
    accounts_balance_cents: 27_450_000,
    holdings_market_value_cents: 40_500_000,
    physical_assets_value_cents: 16_000_000,
    return_pct: 2.3,
    is_current_anchor: false,
    missing_price_count: 0,
    missing_fx_count: 0,
  },
  {
    date: "2026-03-31",
    label: "3月",
    net_worth_cents: 83_120_000,
    accounts_balance_cents: 27_900_000,
    holdings_market_value_cents: 39_420_000,
    physical_assets_value_cents: 15_800_000,
    return_pct: -0.5,
    is_current_anchor: false,
    missing_price_count: 1,
    missing_fx_count: 0,
  },
  {
    date: "2026-04-30",
    label: "4月",
    net_worth_cents: 86_200_000,
    accounts_balance_cents: 28_600_000,
    holdings_market_value_cents: 41_800_000,
    physical_assets_value_cents: 15_800_000,
    return_pct: 5.6,
    is_current_anchor: false,
    missing_price_count: 0,
    missing_fx_count: 0,
  },
  {
    date: "2026-05-31",
    label: "5月",
    net_worth_cents: 88_450_000,
    accounts_balance_cents: 29_250_000,
    holdings_market_value_cents: 43_400_000,
    physical_assets_value_cents: 15_800_000,
    return_pct: 9.6,
    is_current_anchor: false,
    missing_price_count: 0,
    missing_fx_count: 0,
  },
  {
    date: "2026-06-30",
    label: "6月",
    net_worth_cents: 87_600_000,
    accounts_balance_cents: 29_800_000,
    holdings_market_value_cents: 42_200_000,
    physical_assets_value_cents: 15_600_000,
    return_pct: 6.6,
    is_current_anchor: false,
    missing_price_count: 0,
    missing_fx_count: 1,
  },
  {
    date: "2026-07-31",
    label: "7月",
    net_worth_cents: 90_800_000,
    accounts_balance_cents: 30_400_000,
    holdings_market_value_cents: 44_800_000,
    physical_assets_value_cents: 15_600_000,
    return_pct: 13.1,
    is_current_anchor: false,
    missing_price_count: 0,
    missing_fx_count: 0,
  },
  {
    date: "2026-08-31",
    label: "8月",
    net_worth_cents: 92_150_000,
    accounts_balance_cents: 31_050_000,
    holdings_market_value_cents: 45_500_000,
    physical_assets_value_cents: 15_600_000,
    return_pct: 14.9,
    is_current_anchor: false,
    missing_price_count: 0,
    missing_fx_count: 0,
  },
  {
    date: "2026-09-30",
    label: "9月",
    net_worth_cents: 91_420_000,
    accounts_balance_cents: 31_520_000,
    holdings_market_value_cents: 44_500_000,
    physical_assets_value_cents: 15_400_000,
    return_pct: 12.4,
    is_current_anchor: false,
    missing_price_count: 1,
    missing_fx_count: 1,
  },
  {
    date: "2026-10-31",
    label: "10月",
    net_worth_cents: 94_680_000,
    accounts_balance_cents: 32_180_000,
    holdings_market_value_cents: 47_100_000,
    physical_assets_value_cents: 15_400_000,
    return_pct: 18.9,
    is_current_anchor: false,
    missing_price_count: 0,
    missing_fx_count: 0,
  },
  {
    date: "2026-11-30",
    label: "11月",
    net_worth_cents: 96_900_000,
    accounts_balance_cents: 32_900_000,
    holdings_market_value_cents: 48_600_000,
    physical_assets_value_cents: 15_400_000,
    return_pct: 22.7,
    is_current_anchor: false,
    missing_price_count: 0,
    missing_fx_count: 0,
  },
  {
    date: "2026-12-26",
    label: "12/26",
    net_worth_cents: 98_540_000,
    accounts_balance_cents: 33_540_000,
    holdings_market_value_cents: 49_800_000,
    physical_assets_value_cents: 15_200_000,
    return_pct: 25.8,
    is_current_anchor: true,
    missing_price_count: 0,
    missing_fx_count: 0,
  },
];

export const TREND_RANGE_OPTIONS: { id: TrendRangeId; label: string; sliceCount: number }[] = [
  { id: "3m", label: "近 3 月", sliceCount: 3 },
  { id: "6m", label: "近 6 月", sliceCount: 6 },
  { id: "ytd", label: "今年", sliceCount: 12 },
  { id: "1y", label: "近 1 年", sliceCount: 12 },
];

export const EXPENSE_CATEGORIES: CategoryNode[] = [
  {
    id: "food",
    name: "餐饮美食",
    color: "#ee6666",
    current_cents: 385_000,
    prior_cents: 342_000,
    children: [
      {
        id: "food-takeout",
        name: "外卖订餐",
        color: "#ee6666",
        current_cents: 152_000,
        prior_cents: 138_000,
      },
      {
        id: "food-dinein",
        name: "堂食聚餐",
        color: "#fc8452",
        current_cents: 118_000,
        prior_cents: 105_000,
      },
      {
        id: "food-grocery",
        name: "买菜生鲜",
        color: "#3ba272",
        current_cents: 76_000,
        prior_cents: 68_000,
      },
      {
        id: "food-coffee",
        name: "咖啡饮品",
        color: "#fac858",
        current_cents: 39_000,
        prior_cents: 31_000,
      },
    ],
  },
  {
    id: "housing",
    name: "居住物业",
    color: "#5470c6",
    current_cents: 320_000,
    prior_cents: 320_000,
    children: [
      {
        id: "housing-rent",
        name: "房租房贷",
        color: "#5470c6",
        current_cents: 280_000,
        prior_cents: 280_000,
      },
      {
        id: "housing-util",
        name: "水电燃气",
        color: "#73c0de",
        current_cents: 40_000,
        prior_cents: 40_000,
      },
    ],
  },
  {
    id: "transport",
    name: "交通出行",
    color: "#3ba272",
    current_cents: 148_000,
    prior_cents: 162_000,
    children: [
      {
        id: "transport-metro",
        name: "地铁公交",
        color: "#3ba272",
        current_cents: 64_000,
        prior_cents: 68_000,
      },
      {
        id: "transport-taxi",
        name: "网约打车",
        color: "#91cc75",
        current_cents: 52_000,
        prior_cents: 61_000,
      },
      {
        id: "transport-rail",
        name: "高铁差旅",
        color: "#2080f0",
        current_cents: 32_000,
        prior_cents: 33_000,
      },
    ],
  },
  {
    id: "shopping",
    name: "数码日用",
    color: "#9a60b4",
    current_cents: 112_000,
    prior_cents: 84_000,
    children: [
      {
        id: "shopping-digital",
        name: "数码配件",
        color: "#9a60b4",
        current_cents: 74_000,
        prior_cents: 48_000,
      },
      {
        id: "shopping-daily",
        name: "家居日用",
        color: "#ea7ccc",
        current_cents: 38_000,
        prior_cents: 36_000,
      },
    ],
  },
  {
    id: "leisure",
    name: "文娱订阅",
    color: "#2080f0",
    current_cents: 68_000,
    prior_cents: 59_000,
    children: [
      {
        id: "leisure-sub",
        name: "软件会员",
        color: "#2080f0",
        current_cents: 42_000,
        prior_cents: 35_000,
      },
      {
        id: "leisure-fun",
        name: "电影演出",
        color: "#73c0de",
        current_cents: 26_000,
        prior_cents: 24_000,
      },
    ],
  },
  {
    id: "uncategorized",
    name: "未分类",
    color: "#909399",
    current_cents: 28_000,
    prior_cents: 19_000,
  },
];

export const INCOME_CATEGORIES: CategoryNode[] = [
  {
    id: "salary",
    name: "工资薪酬",
    color: "#18a058",
    current_cents: 1_850_000,
    prior_cents: 1_780_000,
    children: [
      {
        id: "salary-base",
        name: "基本工资",
        color: "#18a058",
        current_cents: 1_550_000,
        prior_cents: 1_500_000,
      },
      {
        id: "salary-bonus",
        name: "绩效奖金",
        color: "#3ba272",
        current_cents: 300_000,
        prior_cents: 280_000,
      },
    ],
  },
  {
    id: "dividend",
    name: "投资分红",
    color: "#0d9488",
    current_cents: 246_000,
    prior_cents: 195_000,
    children: [
      {
        id: "dividend-etf",
        name: "基金派息",
        color: "#0d9488",
        current_cents: 162_000,
        prior_cents: 128_000,
      },
      {
        id: "dividend-stock",
        name: "股票分红",
        color: "#5cdbd3",
        current_cents: 84_000,
        prior_cents: 67_000,
      },
    ],
  },
  {
    id: "side",
    name: "副业兼职",
    color: "#2080f0",
    current_cents: 120_000,
    prior_cents: 85_000,
  },
];

export const MONTHLY_SUMMARY_ROWS: MonthlyRow[] = [
  {
    month: "2026-07",
    label: "7月",
    income_cents: 2_120_000,
    expense_cents: 980_000,
    refund_cents: 42_000,
  },
  {
    month: "2026-08",
    label: "8月",
    income_cents: 2_060_000,
    expense_cents: 1_040_000,
    refund_cents: 28_000,
  },
  {
    month: "2026-09",
    label: "9月",
    income_cents: 2_180_000,
    expense_cents: 1_120_000,
    refund_cents: 56_000,
  },
  {
    month: "2026-10",
    label: "10月",
    income_cents: 2_210_000,
    expense_cents: 1_290_000,
    refund_cents: 35_000,
  },
  {
    month: "2026-11",
    label: "11月",
    income_cents: 2_340_000,
    expense_cents: 1_180_000,
    refund_cents: 64_000,
  },
  {
    month: "2026-12",
    label: "12月",
    income_cents: 2_216_000,
    expense_cents: 1_061_000,
    refund_cents: 48_000,
  },
];
