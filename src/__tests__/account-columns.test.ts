import { describe, expect, it } from "vitest";
import type { VNode } from "vue";
import { buildAccountColumns } from "@/accounts/account-columns";
import { MOBILE_CELL_STYLE, MOBILE_SUB_STYLE } from "@/components/mobile-cells";
import type { Account, AccountBalance } from "@ledger/types";

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: "acc-1",
    name: "现金",
    type: "cash",
    currency_code: "CNY",
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    is_hidden: false,
    is_archived: false,
    ...overrides,
  };
}

function makeRow(overrides: Partial<Account> = {}, balanceCents = 1000): AccountBalance {
  return { account: makeAccount(overrides), balance_cents: balanceCents };
}

type RenderFn = (row: AccountBalance) => VNode | string;

function columnRender(isMobile: boolean, key: string): RenderFn {
  const columns = buildAccountColumns({
    isMobile,
    warningColor: "#f0a020",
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
      warningColor: "#f0a020",
      getCurrency: () => undefined,
      accountTypeLabel: () => "现金",
      onOpenMenu: () => {},
    }) as Array<{ key?: string; align?: string; className?: string }>;
    const balance = columns.find((c) => c.key === "balance_cents");
    expect(balance?.align).toBe("right");
    expect(balance?.className).toContain("tabular-nums");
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
    expect(sub?.props?.style).toContain(MOBILE_SUB_STYLE);
    expect(sub?.children).toBe("现金 · CNY");
  });
});
