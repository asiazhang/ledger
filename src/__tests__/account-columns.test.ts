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

function makeRow(overrides: Partial<Account> = {}): AccountBalance {
  return { account: makeAccount(overrides), balance_cents: 1000 };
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
