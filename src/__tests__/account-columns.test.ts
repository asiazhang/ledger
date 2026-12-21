import { describe, expect, it } from "vitest";
import type { VNode } from "vue";
import { buildAccountColumns } from "@/accounts/account-columns";
import { MOBILE_CELL_STYLE } from "@/components/mobile-cells";
import type { Account, AccountBalance } from "@ledger/types";
import { makeAccount } from "./factories";

function makeRow(overrides: Partial<Account> = {}, balanceCents = 1000): AccountBalance {
  return {
    account: makeAccount({ name: "现金", type: "cash", ...overrides }),
    balance_cents: balanceCents,
  };
}

type RenderFn = (row: AccountBalance) => VNode | string;

interface ThemeColors {
  warningColor: string;
  subTextColor: string;
  surfaceColor: string;
}

const LIGHT_THEME: ThemeColors = {
  warningColor: "#f0a020",
  subTextColor: "rgb(118, 124, 130)",
  surfaceColor: "#ffffff",
};

const DARK_THEME: ThemeColors = {
  warningColor: "#f2c97d",
  subTextColor: "#8a8a8a",
  surfaceColor: "#161618",
};

function columnRender(isMobile: boolean, key: string, theme: ThemeColors = LIGHT_THEME): RenderFn {
  const columns = buildAccountColumns({
    isMobile,
    ...theme,
    getCurrency: () => undefined,
    accountTypeLabel: () => "现金",
    onOpenMenu: () => {},
  }) as Array<{ key?: string; render?: RenderFn }>;
  const column = columns.find((c) => c.key === key);
  if (!column?.render) throw new Error(`column ${key} has no render`);
  return column.render;
}

describe("buildAccountColumns 余额列", () => {
  it.each([false, true])("桌面/移动档余额列右对齐且等宽数字（isMobile=%s）", (isMobile) => {
    const columns = buildAccountColumns({
      isMobile,
      ...LIGHT_THEME,
      getCurrency: () => undefined,
      accountTypeLabel: () => "现金",
      onOpenMenu: () => {},
    }) as Array<{ key?: string; align?: string; className?: string }>;
    const balance = columns.find((c) => c.key === "balance_cents");
    expect(balance?.align).toBe("right");
    expect(balance?.className).toContain("tabular-nums");
  });

  it("桌面档余额列有界宽，排序箭头贴近表头文字（S1）", () => {
    const columns = buildAccountColumns({
      isMobile: false,
      ...LIGHT_THEME,
      getCurrency: () => undefined,
      accountTypeLabel: () => "现金",
      onOpenMenu: () => {},
    }) as Array<{ key?: string; width?: number }>;
    const balance = columns.find((c) => c.key === "balance_cents");
    expect(balance?.width).toBe(180);
  });

  it("信用卡余额单元格容器右对齐且等宽数字", () => {
    const render = columnRender(false, "balance_cents");
    const cell = render(
      makeRow({ type: "credit", credit_limit_cents: 1_000_000 }, -500_000),
    ) as unknown as VNode;
    expect(String(cell.props?.style)).toContain("align-items: flex-end");
    expect(String(cell.props?.class)).toContain("tabular-nums");
  });
});

describe("buildAccountColumns 移动档单元格样式单一来源", () => {
  it("名称单元格与副行样式取自 mobile-cells 公共常量", () => {
    const render = columnRender(true, "account.name");
    const cell = render(makeRow()) as VNode;
    expect(cell.props?.style).toBe(MOBILE_CELL_STYLE);
    const children = cell.children as VNode[];
    const sub = children[1];
    expect(String(sub?.props?.style)).toContain("font-size: 12px");
    expect(sub?.children).toBe("现金 · CNY");
  });
});

function parseRgb(color: string): [number, number, number] {
  const hex = color.trim();
  if (hex.startsWith("#")) {
    const full =
      hex.length === 4
        ? hex
            .slice(1)
            .split("")
            .map((c) => c + c)
            .join("")
        : hex.slice(1);
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
  }
  const parts = hex.match(/[\d.]+/g)?.map(Number) ?? [];
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

function relativeLuminance(color: string): number {
  const [r, g, b] = parseRgb(color).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function styleColor(style: string): string {
  const match = style.match(/color:\s*([^;]+)/);
  if (!match?.[1]) throw new Error(`no color in style: ${style}`);
  return match[1].trim();
}

function effectiveOpacity(style: string): number {
  const matches = [...style.matchAll(/opacity:\s*([\d.]+)/g)];
  return matches.length === 0 ? 1 : Number(matches[matches.length - 1]?.[1]);
}

describe("buildAccountColumns 副行与警示文字对比度", () => {
  it.each([
    ["浅色", LIGHT_THEME],
    ["暗色", DARK_THEME],
  ])("%s主题信用卡已用比例副行对比度不低于 4.5:1 且无透明度弱化", (_name, theme) => {
    const render = columnRender(false, "balance_cents", theme);
    const cell = render(
      makeRow({ type: "credit", credit_limit_cents: 1_000_000 }, -500_000),
    ) as unknown as VNode;
    const sub = (cell.children as VNode[])[1];
    const style = String(sub?.props?.style);
    expect(effectiveOpacity(style)).toBe(1);
    expect(contrastRatio(styleColor(style), theme.surfaceColor)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ["浅色", LIGHT_THEME],
    ["暗色", DARK_THEME],
  ])("%s主题高使用率警示对比度不低于 4.5:1 且无透明度弱化", (_name, theme) => {
    const render = columnRender(false, "balance_cents", theme);
    const cell = render(
      makeRow({ type: "credit", credit_limit_cents: 1_000_000 }, -950_000),
    ) as unknown as VNode;
    const sub = (cell.children as VNode[])[1];
    const style = String(sub?.props?.style);
    expect(effectiveOpacity(style)).toBe(1);
    expect(contrastRatio(styleColor(style), theme.surfaceColor)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ["浅色", LIGHT_THEME],
    ["暗色", DARK_THEME],
  ])("%s主题移动名称副行对比度不低于 4.5:1", (_name, theme) => {
    const render = columnRender(true, "account.name", theme);
    const cell = render(makeRow()) as VNode;
    const sub = (cell.children as VNode[])[1];
    const style = String(sub?.props?.style);
    expect(effectiveOpacity(style)).toBe(1);
    expect(contrastRatio(styleColor(style), theme.surfaceColor)).toBeGreaterThanOrEqual(4.5);
  });
});
