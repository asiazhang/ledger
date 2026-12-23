import { describe, expect, it } from "vitest";
import { NIcon } from "naive-ui";
import type { DropdownOption } from "naive-ui";
import type { VNode } from "vue";
import {
  AddCircleOutline,
  CashOutline,
  CopyOutline,
  CreateOutline,
  TrashOutline,
} from "@vicons/ionicons5";
import {
  buildRowMenuOptions,
  renderRowMenuIcon,
  supportsRowDetail,
  supportsRowDuplicate,
  supportsRowEdit,
} from "@/transaction/transaction-row-menu";
import { TRANSACTION_KINDS, type TransactionFunding } from "@ledger/types";
import { makeFunding, makePurchase } from "./factories";

function iconComponentOf(option: DropdownOption): unknown {
  const render = option.icon;
  if (!render) return undefined;
  const iconVNode = render() as VNode;
  expect(iconVNode.type).toBe(NIcon);
  const slot = iconVNode.children as { default: () => VNode };
  return slot.default().type;
}

describe("renderRowMenuIcon（行菜单图标渲染工厂）", () => {
  it("返回渲染函数，经 NIcon 包裹指定图标组件（尺寸由全局菜单样式统一）", () => {
    const render = renderRowMenuIcon(CashOutline);
    expect(typeof render).toBe("function");
    expect(iconComponentOf({ icon: render })).toBe(CashOutline);
  });
});

describe("buildRowMenuOptions（行右键菜单选项）", () => {
  it("expense 行：编辑 / 退款 / 加入物品 / 分隔线 / 删除，加入物品默认可用", () => {
    const options = buildRowMenuOptions({
      kind: "expense",
      fundings: [],
      purchases: [],
      source_order_no: null,
    });
    expect(options.map((o) => "key" in o && o.key)).toEqual([
      "edit",
      "duplicate",
      "refund",
      "add-item",
      "menu-divider",
      "delete",
    ]);
    const addItem = options.find((o) => "key" in o && o.key === "add-item");
    expect(addItem).toMatchObject({ label: "加入物品", disabled: false });
  });

  it("expense 行已建物品：加入物品置灰禁用（溯源唯一的界面呈现）", () => {
    const options = buildRowMenuOptions(
      { kind: "expense", fundings: [], purchases: [], source_order_no: null },
      { hasItem: true },
    );
    const addItem = options.find((o) => "key" in o && o.key === "add-item");
    expect(addItem).toMatchObject({
      label: "已加入物品",
      disabled: true,
      props: { title: expect.stringContaining("已创建物品") },
    });
    expect(options.map((o) => "key" in o && o.key)).toEqual([
      "edit",
      "duplicate",
      "refund",
      "add-item",
      "menu-divider",
      "delete",
    ]);
  });

  it.each(["income", "transfer"] as const)(
    "%s 行：编辑 / 再记同款 / 分隔线 / 删除（无退款/加入物品）",
    (kind) => {
      const options = buildRowMenuOptions({
        kind,
        fundings: [],
        purchases: [],
        source_order_no: null,
      });
      expect(options.map((o) => "key" in o && o.key)).toEqual([
        "edit",
        "duplicate",
        "menu-divider",
        "delete",
      ]);
      expect(options[0]).toMatchObject({ label: "编辑" });
      expect(options[0].disabled).toBeFalsy();
    },
  );

  it("buy 行：编辑 / 分隔线 / 删除（投资表单编辑模式，issue #180）", () => {
    const options = buildRowMenuOptions({
      kind: "buy",
      fundings: [],
      purchases: [],
      source_order_no: null,
    });
    expect(options.map((o) => "key" in o && o.key)).toEqual(["edit", "menu-divider", "delete"]);
    expect(options[0]).toMatchObject({ label: "编辑" });
    expect(options[0].disabled).toBeFalsy();
  });

  it("sell 行：编辑 / 分隔线 / 删除（投资表单编辑模式，issue #180）", () => {
    const options = buildRowMenuOptions({
      kind: "sell",
      fundings: [],
      purchases: [],
      source_order_no: null,
    });
    expect(options.map((o) => "key" in o && o.key)).toEqual(["edit", "menu-divider", "delete"]);
  });

  it("refund 行：仅删除（编辑破坏关联语义，本期边界外）", () => {
    const options = buildRowMenuOptions({
      kind: "refund",
      fundings: [],
      purchases: [],
      source_order_no: null,
    });
    expect(options.map((o) => "key" in o && o.key)).toEqual(["delete"]);
  });

  it("convert 行：仅只读「详情」（无现金腿 kind 无编辑/软删入口，ADR-0106 决策 10 / #1048）", () => {
    const options = buildRowMenuOptions({
      kind: "convert",
      fundings: [],
      purchases: [],
      source_order_no: null,
    });
    expect(options.map((o) => "key" in o && o.key)).toEqual(["detail"]);
    expect(options[0]).toMatchObject({ label: "详情", key: "detail" });
  });

  it("split 行：仅只读「详情」（无现金腿 kind 无编辑/软删入口，ADR-0106 决策 10 / #1052）", () => {
    const options = buildRowMenuOptions({
      kind: "split",
      fundings: [],
      purchases: [],
      source_order_no: null,
    });
    expect(options.map((o) => "key" in o && o.key)).toEqual(["detail"]);
    expect(options[0]).toMatchObject({ label: "详情", key: "detail" });
  });

  it("dividend 行：仅只读「详情」（界面只读 kind 无编辑/软删入口，ADR-0109 / #1078）", () => {
    const options = buildRowMenuOptions({
      kind: "dividend",
      fundings: [],
      purchases: [],
      source_order_no: null,
    });
    expect(options.map((o) => "key" in o && o.key)).toEqual(["detail"]);
    expect(options[0]).toMatchObject({ label: "详情", key: "detail" });
  });

  it("expense 行挂图标：编辑 CreateOutline、退款 CashOutline、加入物品 AddCircleOutline、删除 TrashOutline", () => {
    const options = buildRowMenuOptions({
      kind: "expense",
      fundings: [],
      purchases: [],
      source_order_no: null,
    });
    const byKey = (key: string) => options.find((o) => "key" in o && o.key === key)!;
    expect(iconComponentOf(byKey("edit"))).toBe(CreateOutline);
    expect(iconComponentOf(byKey("refund"))).toBe(CashOutline);
    expect(iconComponentOf(byKey("add-item"))).toBe(AddCircleOutline);
    expect(iconComponentOf(byKey("delete"))).toBe(TrashOutline);
    expect(byKey("menu-divider").icon).toBeUndefined();
  });

  it("删除项着主题 error 色：经 DropdownOption props 注入（不硬编码色值），图标+文字整体生效", () => {
    const errorColor = "#d03050";
    const options = buildRowMenuOptions(
      { kind: "expense", fundings: [], purchases: [], source_order_no: null },
      { errorColor },
    );
    const byKey = (key: string) => options.find((o) => "key" in o && o.key === key)!;
    const del = byKey("delete");
    expect(del.props).toMatchObject({
      style: {
        color: errorColor,
        "--n-prefix-color": errorColor,
        "--n-option-text-color-hover": errorColor,
        "--n-option-text-color-active": errorColor,
      },
    });
    expect(byKey("edit").props).toBeUndefined();
    expect(byKey("refund").props).toBeUndefined();
    expect(byKey("add-item").props).toBeUndefined();
    const only = buildRowMenuOptions(
      { kind: "income", fundings: [], purchases: [], source_order_no: null },
      { errorColor },
    );
    expect(only[only.length - 1].props).toMatchObject({
      style: { color: errorColor, "--n-prefix-color": errorColor },
    });
  });

  it("未传 errorColor 时删除项不注入 props（向后兼容）", () => {
    const options = buildRowMenuOptions({
      kind: "expense",
      fundings: [],
      purchases: [],
      source_order_no: null,
    });
    const del = options.find((o) => "key" in o && o.key === "delete")!;
    expect(del.props).toBeUndefined();
  });
});

describe("分解行菜单形态（issue #1861 / ADR-0138 决策 8）", () => {
  const fundings: TransactionFunding[] = [
    makeFunding({ account_id: "acc-1" }),
    makeFunding({ account_id: "acc-2" }),
  ];

  it("分解 expense 行：详情 / 加入物品 / 分隔线 / 删除——编辑与退款表单未支持分解（本票范围外），不开放", () => {
    const options = buildRowMenuOptions({
      kind: "expense",
      fundings,
      purchases: [],
      source_order_no: null,
    });
    expect(options.map((o) => "key" in o && o.key)).toEqual([
      "detail",
      "add-item",
      "menu-divider",
      "delete",
    ]);
    expect(options[0]).toMatchObject({ label: "详情", key: "detail" });
  });

  it("分解 refund 行：详情 / 分隔线 / 删除（派生分解行同样进只读详情）", () => {
    const options = buildRowMenuOptions({
      kind: "refund",
      fundings,
      purchases: [],
      source_order_no: null,
    });
    expect(options.map((o) => "key" in o && o.key)).toEqual(["detail", "menu-divider", "delete"]);
  });

  it("分解 income 行：详情 / 分隔线 / 删除（无 expense 专属项）", () => {
    const options = buildRowMenuOptions({
      kind: "income",
      fundings,
      purchases: [],
      source_order_no: null,
    });
    expect(options.map((o) => "key" in o && o.key)).toEqual(["detail", "menu-divider", "delete"]);
  });
});

describe("行激活开放闭集（ADR-0106 决策 10 / #1048、ADR-0109 / #1078）", () => {
  it("可编辑 = 除 refund（破坏关联语义）与 convert / split（无现金腿只读）外的全部 kind", () => {
    expect(
      TRANSACTION_KINDS.filter((kind) =>
        supportsRowEdit({ kind, fundings: [], purchases: [], source_order_no: null }),
      ),
    ).toEqual(["income", "expense", "transfer", "buy", "sell"]);
  });

  it("只读详情 = convert / split / dividend 三种界面只读 kind（ADR-0106 决策 10 / ADR-0109）", () => {
    expect(
      TRANSACTION_KINDS.filter((kind) =>
        supportsRowDetail({ kind, fundings: [], purchases: [], source_order_no: null }),
      ),
    ).toEqual(["convert", "split", "dividend"]);
  });

  it("带非空分解的行：编辑不开放、只读详情开放（编辑表单未支持分解，ADR-0138 决策 8）", () => {
    const fundings: TransactionFunding[] = [makeFunding(), makeFunding()];
    expect(
      supportsRowEdit({ kind: "expense", fundings, purchases: [], source_order_no: null }),
    ).toBe(false);
    expect(
      supportsRowEdit({ kind: "income", fundings, purchases: [], source_order_no: null }),
    ).toBe(false);
    expect(
      supportsRowDetail({ kind: "expense", fundings, purchases: [], source_order_no: null }),
    ).toBe(true);
    expect(
      supportsRowDetail({ kind: "refund", fundings, purchases: [], source_order_no: null }),
    ).toBe(true);
  });
});

describe("购买项行菜单形态（issue #1884 / ADR-0138 决策 15）", () => {
  const purchases = [makePurchase(), makePurchase({ name: "洗衣液", quantity: 2 })];

  it("购买项 expense 行：详情 / 退款 / 加入物品 / 分隔线 / 删除（无编辑项）", () => {
    const options = buildRowMenuOptions({
      kind: "expense",
      fundings: [],
      purchases,
      source_order_no: null,
    });
    expect(options.map((o) => "key" in o && o.key)).toEqual([
      "detail",
      "refund",
      "add-item",
      "menu-divider",
      "delete",
    ]);
  });

  it("购买项行：编辑不开放、只读详情开放（详情是清单与长商品名全文出口）", () => {
    expect(
      supportsRowEdit({ kind: "expense", fundings: [], purchases, source_order_no: null }),
    ).toBe(false);
    expect(
      supportsRowDetail({ kind: "expense", fundings: [], purchases, source_order_no: null }),
    ).toBe(true);
  });

  it("无购买项行零回归：编辑照常开放、无详情项", () => {
    expect(
      supportsRowEdit({ kind: "expense", fundings: [], purchases: [], source_order_no: null }),
    ).toBe(true);
    expect(
      supportsRowDetail({ kind: "expense", fundings: [], purchases: [], source_order_no: null }),
    ).toBe(false);
  });
});

describe("再记一笔（同款）菜单项（#2314）", () => {
  it("expense/income/transfer 行含 duplicate 项（编辑之后）", () => {
    for (const kind of ["expense", "income", "transfer"] as const) {
      const options = buildRowMenuOptions({
        kind,
        fundings: [],
        purchases: [],
        source_order_no: null,
      });
      const dup = options.find((o) => "key" in o && o.key === "duplicate");
      expect(dup, kind).toMatchObject({ label: "再记一笔（同款）" });
      expect(iconComponentOf(dup!)).toBe(CopyOutline);
    }
  });

  it("buy/sell/refund/convert 与分解/购买项行不开放再记同款", () => {
    for (const kind of ["buy", "sell", "refund", "convert", "split", "dividend"] as const) {
      expect(
        supportsRowDuplicate({ kind, fundings: [], purchases: [], source_order_no: null }),
        kind,
      ).toBe(false);
    }
    expect(
      supportsRowDuplicate({
        kind: "expense",
        fundings: [makeFunding()],
        purchases: [],
        source_order_no: null,
      }),
    ).toBe(false);
    expect(
      supportsRowDuplicate({
        kind: "expense",
        fundings: [],
        purchases: [makePurchase()],
        source_order_no: null,
      }),
    ).toBe(false);
    const buyOptions = buildRowMenuOptions({
      kind: "buy",
      fundings: [],
      purchases: [],
      source_order_no: null,
    });
    expect(buyOptions.map((o) => "key" in o && o.key)).not.toContain("duplicate");
  });
});
