import { describe, expect, it, vi } from "vitest";
import { NPerformantEllipsis, type DataTableColumn } from "naive-ui";
import { computed, type VNode } from "vue";
import {
  buildTransactionColumns,
  displayAmountText,
  precomputeTransactionDisplayRows,
  renderPurchaseLine,
  rowActionsColumn,
  KIND_TAG_TYPE,
  type ReferenceStore,
  type PrecomputedTransactionRow,
} from "@/transaction/transaction-columns";
import AmountCell from "@/transaction/AmountCell.vue";
import type { Theme } from "@ledger/theme";
import { borderedTagColors } from "@ledger/theme/tag-colors";
import type { InputMode } from "@/composables/useInputMode";
import { kindSemanticColor } from "@ledger/theme/semantic-colors";
import {
  TRANSACTION_KINDS,
  type Account,
  type Merchant,
  type Transaction,
  type TransactionSource,
} from "@ledger/types";
import { amountPrivacyEnabled, formatAmount } from "@ledger/money";
import { sumFixedColumnWidths } from "@ledger/utils/table";
import { kindLabel } from "@/transaction/transaction-columns";
import { makeAccount, makeFunding, makeMerchant, makePurchase, makeTransaction } from "./factories";
import { applyLocale } from "@ledger/i18n";

const reference = {
  categoryPath: () => null,
  accountMap: new Map(),
  getCurrency: () => undefined,
} as unknown as ReferenceStore;

function renderColumnOf(columns: DataTableColumn<PrecomputedTransactionRow>[], key: string) {
  const hit = columns.find((c) => (c as { key?: unknown }).key === key);
  expect(hit, `列 ${key} 应存在`).toBeTruthy();
  const render = (hit as { render?: unknown }).render;
  expect(typeof render).toBe("function");
  return render as (row: PrecomputedTransactionRow, index: number) => unknown;
}

const POINTER_MODE = computed<InputMode>(() => "pointer");
const TOUCH_MODE = computed<InputMode>(() => "touch");

function precomputedRowOf(row: Transaction, theme: Theme = "dark"): PrecomputedTransactionRow {
  return precomputeTransactionDisplayRows(reference, [row], { theme })[0];
}

function amountCellOf(row: Transaction, inputMode?: InputMode, theme: Theme = "dark"): VNode {
  const render = renderColumnOf(
    buildTransactionColumns({
      theme,
      inputMode:
        inputMode === "pointer" ? POINTER_MODE : inputMode === "touch" ? TOUCH_MODE : undefined,
    }),
    "amount_native_cents",
  );
  return render(precomputedRowOf(row, theme), 0) as VNode;
}

function actionVnodeOf(cell: VNode, action: string): VNode | null {
  if ((cell.props as Record<string, unknown> | null)?.["data-tx-action"] === action) return cell;
  const children = cell.children;
  if (!Array.isArray(children)) return null;
  for (const child of children as unknown as VNode[]) {
    if (child && typeof child === "object" && "type" in child) {
      const hit = actionVnodeOf(child, action);
      if (hit) return hit;
    }
  }
  return null;
}

describe("buildTransactionColumns 金额单元格语义着色", () => {
  it("暗色主题（默认）：逐类型呈现语义色暗色变体", () => {
    for (const kind of TRANSACTION_KINDS) {
      const vnode = amountCellOf(makeTransaction({ id: `tx-${kind}`, kind }), undefined, "dark");
      expect(vnode.type).toBe(AmountCell);
      expect((vnode.props as { color: string }).color, kind).toBe(kindSemanticColor(kind, "dark"));
    }
  });

  it("亮色主题：逐类型呈现语义色亮色变体（收入绿/支出红/退款蓝维持既有亮色值）", () => {
    for (const kind of TRANSACTION_KINDS) {
      const vnode = amountCellOf(makeTransaction({ id: `tx-${kind}`, kind }), undefined, "light");
      expect(vnode.type).toBe(AmountCell);
      expect((vnode.props as { color: string }).color, kind).toBe(kindSemanticColor(kind, "light"));
    }
  });

  it("显式主题参数即时换色：暗色与亮色预计算结果语义色互不相同", () => {
    const row = makeTransaction({ id: "tx-expense", kind: "expense" });
    const darkStyle = (amountCellOf(row, undefined, "dark").props as { color: string }).color;
    const lightStyle = (amountCellOf(row, undefined, "light").props as { color: string }).color;
    expect(lightStyle).not.toBe(darkStyle);
    expect(lightStyle).toBe(kindSemanticColor("expense", "light"));
  });

  it("金额文案单点：单元格载荷携带 formatAmount 产物（含币种形态，issue #843 AmountCell 载荷）", () => {
    const row = makeTransaction({ id: "tx-cny", amount_native_cents: 123456 });
    const vnode = amountCellOf(row);
    expect((vnode.props as { text: string }).text).toBe(
      `-${formatAmount(123456, reference.getCurrency(row.currency_code))}`,
    );
  });

  it("指针轴（桌面）：金额格为轻量文本元素——语义色与文案即用户可观察产物，无交互封装", () => {
    const vnode = amountCellOf(
      makeTransaction({ id: "tx-ptr", kind: "expense" }),
      "pointer",
      "dark",
    );
    expect(vnode.type).toBe("span");
    expect(vnode.children as string).toBe(`-${formatAmount(100_00, reference.getCurrency("CNY"))}`);
    expect((vnode.props as { style: { color: string } }).style.color).toBe(
      kindSemanticColor("expense", "dark"),
    );
    expect((vnode.props as Record<string, unknown>)["aria-label"]).toBeUndefined();
  });

  it("转换行金额显示转出金额（确认单口径），不读行金额锚点（结转成本，ADR-0099）", () => {
    const row = makeTransaction({
      id: "tx-convert",
      kind: "convert",
      amount_native_cents: 359062,
      convert: {
        to_instrument_id: "inst-in",
        to_symbol: "519700",
        to_quantity: 10,
        out_amount_cents: 361561,
        in_amount_cents: 361561,
      },
    });
    const vnode = amountCellOf(row, undefined, "dark");
    expect((vnode.props as { text: string }).text).toBe(
      formatAmount(361561, reference.getCurrency(row.currency_code)),
    );
    expect((vnode.props as { color: string }).color).toBe(kindSemanticColor("convert", "dark"));
  });

  it("金额符号前缀：支出 -、收入/退款 +，其余类型不强加，负值不双写符号（#2498）", () => {
    const cases: Array<[Transaction["kind"], string]> = [
      ["expense", "-"],
      ["income", "+"],
      ["refund", "+"],
      ["transfer", ""],
      ["buy", ""],
      ["sell", ""],
      ["dividend", ""],
    ];
    for (const [kind, prefix] of cases) {
      const row = makeTransaction({ id: `tx-sign-${kind}`, kind, amount_native_cents: 123456 });
      expect(displayAmountText(reference, row), kind).toBe(
        `${prefix}${formatAmount(123456, reference.getCurrency(row.currency_code))}`,
      );
    }
    const convert = makeTransaction({
      id: "tx-sign-convert",
      kind: "convert",
      amount_native_cents: 359062,
      convert: {
        to_instrument_id: "inst-in",
        to_symbol: "519700",
        to_quantity: 10,
        out_amount_cents: 361561,
        in_amount_cents: 361561,
      },
    });
    expect(displayAmountText(reference, convert)).toBe(formatAmount(361561, undefined));
    expect(
      displayAmountText(reference, makeTransaction({ id: "tx-sign-split", kind: "split" })),
    ).toBe("-");
    const negativeIncome = makeTransaction({
      id: "tx-sign-neg",
      kind: "income",
      amount_native_cents: -6789,
    });
    expect(displayAmountText(reference, negativeIncome)).toBe(formatAmount(-6789, undefined));
    expect(displayAmountText(reference, negativeIncome)).not.toContain("+-");
  });

  it("金额符号前缀：隐私遮罩态绝不加符号（#2498）", () => {
    try {
      amountPrivacyEnabled.value = true;
      for (const kind of TRANSACTION_KINDS) {
        const row = makeTransaction({ id: `tx-mask-${kind}`, kind, amount_native_cents: 123456 });
        expect(displayAmountText(reference, row), kind).toBe(kind === "split" ? "-" : "••••");
      }
    } finally {
      amountPrivacyEnabled.value = false;
    }
  });
});

describe("buildTransactionColumns 类型列轻量标签", () => {
  function kindCellOf(row: Transaction, theme: Theme = "dark"): VNode {
    const render = renderColumnOf(buildTransactionColumns({ theme }), "kind");
    return render(precomputedRowOf(row, theme), 0) as VNode;
  }

  it("en-US：kind 列加宽容纳 Share Adjustment 且标签带 title 全文兜底", async () => {
    try {
      await applyLocale("en-US");
      const cols = buildTransactionColumns({ theme: "dark" });
      const kindCol = cols.find((c) => (c as { key?: string }).key === "kind") as {
        width?: number;
      };
      expect(kindCol.width ?? 0).toBeGreaterThanOrEqual(140);
      const row = makeTransaction({ id: "k-split", kind: "split" });
      const vnode = kindCellOf(row);
      expect(vnode.children).toBe("Share Adjustment");
      expect((vnode.props as { title?: string }).title).toBe("Share Adjustment");
    } finally {
      await applyLocale("zh-CN");
    }
  });

  it("标签为语义样式元素，色型与 KIND_TAG_TYPE → borderedTagColors 解析一致", () => {
    for (const kind of TRANSACTION_KINDS) {
      const row = makeTransaction({ id: `k-${kind}`, kind });
      const vnode = kindCellOf(row, "dark");
      expect(vnode.type).toBe("span");
      const colors = borderedTagColors("dark")[KIND_TAG_TYPE[kind]];
      const style = vnode.props as { style: Record<string, string>; class: string };
      expect(style.class).toBe("tx-kind-tag");
      expect(style.style.color).toBe(colors.text);
      expect(style.style.background).toBe(colors.background);
      expect(style.style.border).toBe(colors.border);
      expect(vnode.children as string).toBe(kindLabel(reference, row));
    }
  });

  it("类型标签低饱和中性收敛：全类型 KIND_TAG_TYPE 为 default（恢复 expense→warning 即红，#2498）", () => {
    for (const kind of TRANSACTION_KINDS) {
      expect(KIND_TAG_TYPE[kind], kind).toBe("default");
    }
    expect(KIND_TAG_TYPE.expense).not.toBe("warning");
    expect(KIND_TAG_TYPE.income).not.toBe("success");
    expect(KIND_TAG_TYPE.transfer).toBe("default");
    for (const kind of TRANSACTION_KINDS) {
      const vnode = kindCellOf(makeTransaction({ id: `k-neutral-${kind}`, kind }), "dark");
      const colors = borderedTagColors("dark").default;
      const style = vnode.props as { style: Record<string, string> };
      expect(style.style.color, kind).toBe(colors.text);
      expect(style.style.background, kind).toBe(colors.background);
      expect(style.style.border, kind).toBe(colors.border);
    }
  });
});

describe("buildTransactionColumns 来源列", () => {
  function columnByKey(key: string) {
    return renderColumnOf(buildTransactionColumns({ theme: "dark" }), key);
  }

  function sourceCellOf(row: Transaction): VNode {
    return columnByKey("source")(precomputedRowOf(row), 0) as VNode;
  }

  it("列序：来源列位于账户之后、备注之前", () => {
    const keys = buildTransactionColumns({ theme: "dark" }).map((c) => (c as { key?: string }).key);
    expect(keys.indexOf("account_id")).toBeLessThan(keys.indexOf("source"));
    expect(keys.indexOf("source")).toBeLessThan(keys.indexOf("note"));
  });

  it("有效来源：名称为委托跳转按钮，携带来源跳转语义属性（深模块经委托消费）", () => {
    const source: TransactionSource = {
      kind: "policy",
      entity_id: "pol-1",
      display_name: "重疾险",
      status: null,
    };
    const vnode = sourceCellOf(makeTransaction({ id: "t1", source }));
    const button = actionVnodeOf(vnode, "source-jump");
    expect(button, "有效来源应渲染可点击跳转按钮").toBeTruthy();
    const props = button!.props as Record<string, string>;
    expect(props["data-tx-source-kind"]).toBe("policy");
    expect(props["data-tx-source-entity"]).toBe("pol-1");
    expect(button!.children as string).toBe("重疾险");
  });

  it("软删保单：名称为占位文本，不可点击（不携带跳转动作，不提供落空的跳转）", () => {
    const source: TransactionSource = {
      kind: "policy",
      entity_id: "pol-2",
      display_name: "医疗险",
      status: "deleted",
    };
    const vnode = sourceCellOf(makeTransaction({ id: "t2", source }));
    expect(actionVnodeOf(vnode, "source-jump")).toBeNull();
    expect((vnode as VNode).children as unknown).toEqual(
      expect.arrayContaining([expect.objectContaining({ children: "医疗险" })]),
    );
  });

  it("无来源留空（占位符，手动/AI 导入口径）", () => {
    expect(sourceCellOf(makeTransaction({ id: "t3" }))).toBe("-");
  });
});

describe("buildTransactionColumns 备注列", () => {
  function noteCellOf(row: Transaction) {
    const render = renderColumnOf(buildTransactionColumns({ theme: "dark" }), "note");
    return render(precomputedRowOf(row), 0) as VNode;
  }

  it("无备注渲染占位符，不渲染复制按钮（空备注无可复制）", () => {
    expect(noteCellOf(makeTransaction({ id: "t1", note: null }))).toBe("-");
  });

  it("有备注渲染单元格容器：懒挂载省略（自省略+悬停全文）与轻量复制按钮并排，按钮携带完整备注与委托动作", () => {
    const vnode = noteCellOf(makeTransaction({ id: "t2", note: "视频会员月费" }));
    expect((vnode.props as { class: string }).class).toBe("tx-note-cell");
    const children = vnode.children as VNode[];
    expect(children).toHaveLength(2);
    expect(children[0].type).toBe(NPerformantEllipsis);
    expect((children[0].children as { default: () => string }).default()).toBe("视频会员月费");
    const button = actionVnodeOf(vnode, "copy-note");
    expect(button, "复制按钮应携带委托动作").toBeTruthy();
    expect((button!.props as Record<string, unknown>)["data-tx-note"]).toBe("视频会员月费");
    expect((button!.props as { "aria-label": string })["aria-label"]).toBe("复制备注");
    expect((button!.props as { class: string }).class).toContain("note-copy-btn");
  });
});

describe("buildTransactionColumns 列宽下限与右侧固定（issue #2386）", () => {
  function columnByKey(columns: DataTableColumn<PrecomputedTransactionRow>[], key: string) {
    const hit = columns.find((c) => (c as { key?: unknown }).key === key);
    expect(hit, `列 ${key} 应存在`).toBeTruthy();
    return hit as unknown as Record<string, unknown>;
  }

  it("备注弹性列带 minWidth 保底且纳入 scrollX 下限：scrollX 严格大于纯 width 之和，移除 minWidth 即红", () => {
    const columns = buildTransactionColumns({
      theme: "dark",
      rowActions: true,
      expandPurchases: true,
    });
    const noteMinWidth = columnByKey(columns, "note").minWidth;
    expect(typeof noteMinWidth).toBe("number");
    expect(noteMinWidth as number).toBeGreaterThanOrEqual(100);
    const fixedWidthSum = columns.reduce(
      (sum, c) => sum + (typeof c.width === "number" ? c.width : 0),
      0,
    );
    expect(sumFixedColumnWidths(columns)).toBe(fixedWidthSum + (noteMinWidth as number));
    expect(sumFixedColumnWidths(columns)).toBeGreaterThan(fixedWidthSum);
  });

  it("金额与操作列固定在右侧：平板窄桌面宽首屏无需横滑即可看到", () => {
    const columns = buildTransactionColumns({ theme: "dark", rowActions: true });
    expect(columnByKey(columns, "amount_native_cents").fixed).toBe("right");
    expect(columnByKey(columns, "actions").fixed).toBe("right");
  });
});

describe("buildTransactionColumns 金额列右对齐与等宽数字（issue #2496）", () => {
  function amountColumnOf(
    options: Omit<Parameters<typeof buildTransactionColumns>[0], "theme"> = {},
  ) {
    const hit = buildTransactionColumns({ theme: "dark", ...options }).find(
      (c) => (c as { key?: unknown }).key === "amount_native_cents",
    );
    expect(hit, "金额列应存在").toBeTruthy();
    return hit as unknown as { align?: unknown; className?: unknown };
  }

  function classTokensOf(column: { className?: unknown }): string[] {
    expect(typeof column.className, "金额列应带 className").toBe("string");
    return (column.className as string).split(/\s+/).filter(Boolean);
  }

  it("缺省：金额列右对齐且等宽数字（去掉 align 或 tabular-nums 即红）", () => {
    const column = amountColumnOf();
    expect(column.align).toBe("right");
    expect(classTokensOf(column)).toContain("tabular-nums");
  });

  it("展开购买项：金额列同时保留合并格类与等宽数字（任一被覆盖即红）", () => {
    const column = amountColumnOf({ expandPurchases: true });
    expect(column.align).toBe("right");
    const tokens = classTokensOf(column);
    expect(tokens).toContain("purchase-merged-cell");
    expect(tokens).toContain("tabular-nums");
  });

  it("桌面与触控轴：金额列对齐形态不随 inputMode 变化（触控 AmountCell 继承同一列样式）", () => {
    for (const inputMode of [POINTER_MODE, TOUCH_MODE]) {
      const column = amountColumnOf({ inputMode });
      expect(column.align).toBe("right");
      expect(classTokensOf(column)).toContain("tabular-nums");
    }
  });

  it("仅金额列带等宽数字与右对齐：其余列不受影响", () => {
    for (const column of buildTransactionColumns({ theme: "dark", rowActions: true })) {
      const key = (column as { key?: unknown }).key;
      if (key === "amount_native_cents") continue;
      const record = column as unknown as { align?: unknown; className?: unknown };
      expect(record.align, String(key)).toBeUndefined();
      expect(String(record.className ?? ""), String(key)).not.toContain("tabular-nums");
    }
  });
});

describe("buildTransactionColumns 操作列（「⋯」常显第二入口）", () => {
  const row = precomputedRowOf(makeTransaction({ id: "t-actions", kind: "expense" }));

  it("未声明 rowActions 不追加操作列（搜索结果保持只读）", () => {
    const keys = buildTransactionColumns({ theme: "dark" }).map((c) => (c as { key?: string }).key);
    expect(keys).not.toContain("actions");
  });

  it("声明 rowActions 追加末位操作列：轻量「⋯」按钮携带行菜单委托动作与显示行键", () => {
    const columns = buildTransactionColumns({ theme: "dark", rowActions: true });
    const actions = columns.find((c) => (c as { key?: string }).key === "actions");
    expect(actions).toBeTruthy();
    const keys = columns.map((c) => (c as { key?: string }).key);
    expect(keys[keys.length - 1]).toBe("actions");
    const vnode = (actions as unknown as { render: (row: Transaction) => VNode }).render(row);
    const props = vnode.props as { class: string; "aria-label": string } & Record<string, unknown>;
    expect(props.class).toBe("row-actions-btn touch-hit-area");
    expect(props["aria-label"]).toBe("更多操作");
    expect(props["data-tx-action"]).toBe("row-menu");
    expect(props["data-tx-row-key"]).toBe("t-actions:-1");
    expect(vnode.children as string).toBe("⋯");
  });

  it("rowActionsColumn（直连形态，投资明细页签）：点击以事件与目标行回调", () => {
    const onRowMenuOpen = vi.fn();
    const col = rowActionsColumn<Transaction>(onRowMenuOpen);
    const vnode = (col as unknown as { render: (row: Transaction) => VNode }).render(row);
    const props = vnode.props as { class: string; onClick: (e: MouseEvent) => void };
    expect(props.class).toBe("row-actions-btn touch-hit-area");
    const event = new MouseEvent("click", { clientX: 10, clientY: 20 });
    props.onClick(event);
    expect(onRowMenuOpen).toHaveBeenCalledWith(event, row);
  });
});

describe("buildTransactionColumns 购买项展开装配", () => {
  const ORDER_LEVEL_KEYS = [
    "date",
    "kind",
    "merchant_id",
    "account_id",
    "source",
    "amount_native_cents",
    "actions",
  ];

  function expandedRows() {
    return precomputeTransactionDisplayRows(
      reference,
      [
        makeTransaction({
          id: "t-order",
          purchases: [
            makePurchase({ name: "猫粮", quantity: 1 }),
            makePurchase({ name: "洗衣液", quantity: 2 }),
            makePurchase({ name: "纸巾", quantity: 1 }),
          ],
        }),
        makeTransaction({ id: "t-plain", note: "普通行" }),
      ],
      { theme: "dark", expandPurchases: true },
    );
  }

  function rowSpanOf(columns: DataTableColumn<PrecomputedTransactionRow>[], key: string) {
    const hit = columns.find((c) => (c as { key?: unknown }).key === key);
    expect(hit, `列 ${key} 应存在`).toBeTruthy();
    return (hit as { rowSpan?: (row: PrecomputedTransactionRow, index: number) => number }).rowSpan;
  }

  it("缺省（未声明 expandPurchases）任何列都不带 rowSpan，备注列名不变——未展开行集零变化", () => {
    const columns = buildTransactionColumns({ theme: "dark", rowActions: true });
    for (const key of [...ORDER_LEVEL_KEYS, "category_id", "note"]) {
      expect(rowSpanOf(columns, key)).toBeUndefined();
    }
    const note = columns.find((c) => (c as { key?: unknown }).key === "note");
    expect((note as { title?: string }).title).toBe("备注");
  });

  it("展开装配：订单级列带 rowSpan（首行 = 件数、续行与普通行 = 1）与合并格居中类", () => {
    const columns = buildTransactionColumns({
      theme: "dark",
      rowActions: true,
      expandPurchases: true,
    });
    const [orderFirst, orderSecond, , plainRow] = expandedRows();
    for (const key of ORDER_LEVEL_KEYS) {
      const rowSpan = rowSpanOf(columns, key);
      expect(rowSpan, key).toBeTruthy();
      expect(rowSpan!(orderFirst, 0)).toBe(3);
      expect(rowSpan!(orderSecond, 1)).toBe(1);
      expect(rowSpan!(plainRow, 3)).toBe(1);
      const col = columns.find((c) => (c as { key?: unknown }).key === key);
      expect((col as { className?: string }).className, key).toContain("purchase-merged-cell");
    }
  });

  it("展开装配：分类列与备注列不合并（分类逐行、备注两用）", () => {
    const columns = buildTransactionColumns({ theme: "dark", expandPurchases: true });
    expect(rowSpanOf(columns, "category_id")).toBeUndefined();
    expect(rowSpanOf(columns, "note")).toBeUndefined();
  });

  it("展开装配：备注列名「商品 / 备注」", () => {
    const columns = buildTransactionColumns({ theme: "dark", expandPurchases: true });
    const note = columns.find((c) => (c as { key?: unknown }).key === "note");
    expect((note as { title?: string }).title).toBe("商品 / 备注");
  });

  it("购买项单元格：商品名走 NEllipsis（悬停全文）+ 件数标注，无复制按钮", () => {
    const render = renderColumnOf(
      buildTransactionColumns({ theme: "dark", expandPurchases: true }),
      "note",
    );
    const rows = expandedRows();
    const vnode = render(rows[1], 1) as VNode;
    const children = vnode.children as VNode[];
    expect(children).toHaveLength(2);
    expect(children[0].type).toBe(NPerformantEllipsis);
    expect((children[1].children as string).length).toBeGreaterThan(0);
  });

  it("截断形态（列表）与全文形态（卡片 / 详情）经同一渲染单点分形：懒挂载省略 vs 整名渲染", () => {
    const item = makePurchase({
      name: "超长商品名『进口无谷深海鱼油成猫粮专用 10kg 装大袋』",
      quantity: 3,
    });
    const truncated = renderPurchaseLine(item, { truncate: true });
    const truncChildren = truncated.children as VNode[];
    expect(truncChildren[0].type).toBe(NPerformantEllipsis);
    expect(truncChildren).toHaveLength(2);
    const full = renderPurchaseLine(item);
    const fullChildren = full.children as VNode[];
    expect(fullChildren[0].type).not.toBe(NPerformantEllipsis);
    expect(fullChildren[0].children as string).toContain("10kg 装大袋』");
    expect(fullChildren).toHaveLength(2);
  });

  it("件数标注两形态同文案单源（transactions.purchase.quantity），全文形态可附分类标注", () => {
    const item = makePurchase({ name: "猫粮", quantity: 2 });
    const qtyText = (vnode: VNode) =>
      ((vnode.children as VNode[]).at(-1) as VNode).children as string;
    expect(qtyText(renderPurchaseLine(item, { truncate: true }))).toBe("共 2 件");
    expect(qtyText(renderPurchaseLine(item))).toBe("共 2 件");
    const withCategory = renderPurchaseLine(item, { suffix: "生活 > 宠物" });
    const children = withCategory.children as VNode[];
    expect(children).toHaveLength(3);
    expect(children[1].children as string).toBe("生活 > 宠物");
  });

  it("展开视图下非购买项行仍走原备注渲染（有备注带复制委托按钮）", () => {
    const render = renderColumnOf(
      buildTransactionColumns({ theme: "dark", expandPurchases: true }),
      "note",
    );
    const rows = expandedRows();
    const vnode = render(rows[3], 3) as VNode;
    expect((vnode.children as VNode[])[0].type).toBe(NPerformantEllipsis);
    expect(actionVnodeOf(vnode, "copy-note")).toBeTruthy();
  });

  it("rowActionsColumn 缺省不带合并装配（投资明细页签零变化）", () => {
    const col = rowActionsColumn<Transaction>(() => {});
    expect((col as { rowSpan?: unknown }).rowSpan).toBeUndefined();
    expect((col as { className?: unknown }).className).toBeUndefined();
  });
});

describe("precomputeTransactionDisplayRows 展示行预计算", () => {
  const PATHS: Record<string, string> = {
    "cat-food": "生活 > 餐饮",
    "cat-pet": "生活 > 宠物",
    "cat-del": "已删分类 > 历史",
  };
  const accounts = new Map<string, Account>([
    ["acc-recv", makeAccount({ id: "acc-recv", type: "receivable" })],
    ["acc-debt", makeAccount({ id: "acc-debt", type: "debt" })],
    ["acc-cash", makeAccount({ id: "acc-cash", type: "cash" })],
  ]);
  const merchants = new Map<string, Merchant>([
    ["mch-1", makeMerchant({ id: "mch-1", name: "京东" })],
    ["mch-del", makeMerchant({ id: "mch-del", name: "已闭店商城", is_deleted: true })],
  ]);
  const refStub = {
    categoryPath: (id: string | null | undefined) => (id ? (PATHS[id] ?? null) : null),
    accountMap: accounts,
    merchantMap: merchants,
    getCurrency: () => undefined,
  } as unknown as ReferenceStore;

  function pre(
    rows: Transaction[],
    opts?: { expandPurchases?: boolean; theme?: Theme },
  ): PrecomputedTransactionRow[] {
    return precomputeTransactionDisplayRows(refStub, rows, {
      theme: opts?.theme ?? "dark",
      expandPurchases: opts?.expandPurchases,
    });
  }

  it("四通用 kind：类型标签文案与色型与 kindLabel/KIND_TAG_TYPE 单源一致", () => {
    const rows = [
      makeTransaction({ id: "t-expense", kind: "expense" }),
      makeTransaction({ id: "t-income", kind: "income" }),
      makeTransaction({ id: "t-transfer", kind: "transfer", to_account_id: "acc-cash" }),
      makeTransaction({ id: "t-refund", kind: "refund" }),
    ];
    const computed = pre(rows);
    rows.forEach((row, i) => {
      expect(computed[i].display.kindLabel, row.kind).toBe(kindLabel(refStub, row));
      expect(computed[i].display.kindTagType).toBe(KIND_TAG_TYPE[row.kind]);
    });
  });

  it("借贷派生四方向：转账两端账户类型派生借出/收回/借入/还款（与 kindLabel 单源一致）", () => {
    const rows = [
      makeTransaction({
        id: "t-lend",
        kind: "transfer",
        account_id: "acc-cash",
        to_account_id: "acc-recv",
      }),
      makeTransaction({
        id: "t-collect",
        kind: "transfer",
        account_id: "acc-recv",
        to_account_id: "acc-cash",
      }),
      makeTransaction({
        id: "t-borrow",
        kind: "transfer",
        account_id: "acc-debt",
        to_account_id: "acc-cash",
      }),
      makeTransaction({
        id: "t-repay",
        kind: "transfer",
        account_id: "acc-cash",
        to_account_id: "acc-debt",
      }),
      makeTransaction({
        id: "t-normal",
        kind: "transfer",
        account_id: "acc-cash",
        to_account_id: "acc-cash",
      }),
    ];
    const computed = pre(rows);
    rows.forEach((row, i) => {
      expect(computed[i].display.kindLabel, row.id).toBe(kindLabel(refStub, row));
    });
    expect(computed[0].display.kindLabel).toBe("借出");
    expect(computed[1].display.kindLabel).toBe("收回");
    expect(computed[2].display.kindLabel).toBe("借入");
    expect(computed[3].display.kindLabel).toBe("还款");
    expect(computed[4].display.kindLabel).toBe("转账");
  });

  it("账户展示形态：普通转账双账户（转出在前）、buy/sell 双账户、单账户与分派逻辑一致", () => {
    const rows = [
      makeTransaction({
        id: "t-transfer",
        kind: "transfer",
        account_id: "acc-cash",
        to_account_id: "acc-recv",
      }),
      makeTransaction({
        id: "t-buy",
        kind: "buy",
        account_id: "acc-cash",
        funding_account_id: "acc-recv",
      }),
      makeTransaction({
        id: "t-sell",
        kind: "sell",
        account_id: "acc-cash",
        funding_account_id: "acc-recv",
      }),
      makeTransaction({ id: "t-single", kind: "expense", account_id: "acc-cash" }),
    ];
    const [transfer, buy, sell, single] = pre(rows);
    expect(transfer.display.accountPrimaryId).toBe("acc-cash");
    expect(transfer.display.accountSecondaryId).toBe("acc-recv");
    expect(buy.display.accountPrimaryId).toBe("acc-recv");
    expect(buy.display.accountSecondaryId).toBe("acc-cash");
    expect(sell.display.accountPrimaryId).toBe("acc-cash");
    expect(sell.display.accountSecondaryId).toBe("acc-recv");
    expect(single.display.accountPrimaryId).toBe("acc-cash");
    expect(single.display.accountSecondaryId).toBeNull();
  });

  it("出资分解行标注：「等 N 账户」「同账户 N 笔」「按比例自动分解」与既有渲染同口径", () => {
    const rows = [
      makeTransaction({
        id: "t-multi",
        account_id: null,
        fundings: [
          makeFunding({ account_id: "acc-cash" }),
          makeFunding({ account_id: "acc-recv" }),
        ],
      }),
      makeTransaction({
        id: "t-same",
        account_id: null,
        fundings: [
          makeFunding({ account_id: "acc-cash" }),
          makeFunding({ account_id: "acc-cash" }),
        ],
      }),
      makeTransaction({
        id: "t-single",
        account_id: null,
        fundings: [makeFunding({ account_id: "acc-cash" })],
      }),
      makeTransaction({
        id: "t-derived",
        account_id: null,
        fundings: [
          makeFunding({ account_id: "acc-cash", derived: true }),
          makeFunding({ account_id: "acc-recv", derived: true }),
        ],
      }),
    ];
    const [multi, same, single, derived] = pre(rows);
    expect(multi.display.fundingMarker).toBe("等 2 账户");
    expect(multi.display.fundingDerivedMarker).toBeNull();
    expect(multi.display.accountPrimaryId).toBe("acc-cash");
    expect(same.display.fundingMarker).toBe("同账户 2 笔");
    expect(single.display.fundingMarker).toBeNull();
    expect(derived.display.fundingMarker).toBe("等 2 账户");
    expect(derived.display.fundingDerivedMarker).toBe("按比例自动分解");
  });

  it("商户：软删商户可点击（历史交易口径）、未知 id 不可点击，与 MerchantLink 裁决一致", () => {
    const rows = [
      makeTransaction({ id: "t-active", merchant_id: "mch-1" }),
      makeTransaction({ id: "t-deleted", merchant_id: "mch-del" }),
      makeTransaction({ id: "t-unknown", merchant_id: "mch-missing" }),
      makeTransaction({ id: "t-none" }),
    ];
    const [active, deleted, unknown, none] = pre(rows);
    expect(active.display.merchantName).toBe("京东");
    expect(active.display.merchantClickable).toBe(true);
    expect(deleted.display.merchantName).toBe("已闭店商城");
    expect(deleted.display.merchantClickable).toBe(true);
    expect(unknown.display.merchantName).toBeNull();
    expect(unknown.display.merchantClickable).toBe(false);
    expect(none.display.merchantName).toBeNull();
    expect(none.display.merchantClickable).toBe(false);
  });

  it("来源三态：有效/已取消可点击、软删保单不可点击，展示名与状态标注与 SourceLink 同口径", () => {
    const rows = [
      makeTransaction({
        id: "t-policy",
        source: { kind: "policy", entity_id: "pol-1", display_name: "重疾险", status: null },
      }),
      makeTransaction({
        id: "t-cancelled",
        source: {
          kind: "subscription",
          entity_id: "sub-1",
          display_name: "流媒体会员",
          status: "cancelled",
        },
      }),
      makeTransaction({
        id: "t-deleted",
        source: { kind: "policy", entity_id: "pol-2", display_name: "医疗险", status: "deleted" },
      }),
    ];
    const [policy, cancelled, deleted] = pre(rows);
    expect(policy.display.sourceName).toBe("重疾险");
    expect(policy.display.sourceStatusLabel).toBeNull();
    expect(policy.display.sourceClickable).toBe(true);
    expect(cancelled.display.sourceStatusLabel).toBe("已取消");
    expect(cancelled.display.sourceClickable).toBe(true);
    expect(deleted.display.sourceStatusLabel).toBe("已删除");
    expect(deleted.display.sourceClickable).toBe(false);
  });

  it("金额：转换行转出金额、份额调整空值占位符、数字分组与隐私掩码，与 displayAmountText 单源一致", () => {
    const convert = makeTransaction({
      id: "t-convert",
      kind: "convert",
      amount_native_cents: 359062,
      convert: {
        to_instrument_id: "inst-in",
        to_symbol: "519700",
        to_quantity: 10,
        out_amount_cents: 361561,
        in_amount_cents: 361561,
      },
    });
    const split = makeTransaction({ id: "t-split", kind: "split" });
    const grouped = makeTransaction({ id: "t-grouped", amount_native_cents: 1234567 });
    const [convertRow, splitRow, groupedRow] = pre([convert, split, grouped]);
    expect(convertRow.display.amountText).toBe(displayAmountText(refStub, convert));
    expect(convertRow.display.amountText).toBe(formatAmount(361561, undefined));
    expect(splitRow.display.amountText).toBe("-");
    expect(groupedRow.display.amountText).toBe(`-${formatAmount(1234567, undefined)}`);
    const lightRow = pre([convert], { theme: "light" })[0];
    expect(lightRow.display.amountColor).toBe(kindSemanticColor("convert", "light"));
  });

  it("金额隐私模式：开启后预计算金额为恒形掩码，关闭后恢复真实数字", () => {
    const row = makeTransaction({ id: "t-privacy", amount_native_cents: 123456 });
    const before = pre([row])[0].display.amountText;
    amountPrivacyEnabled.value = true;
    const masked = pre([row])[0].display.amountText;
    expect(masked).toBe("••••");
    amountPrivacyEnabled.value = false;
    const restored = pre([row])[0].display.amountText;
    expect(restored).toBe(before);
    expect(masked).not.toBe(restored);
  });

  it("分类路径：多级路径、软删分类历史口径与未知/无分类 '-' 兜底，与 categoryPath 单源一致", () => {
    const rows = [
      makeTransaction({ id: "t-multi", category_id: "cat-food" }),
      makeTransaction({ id: "t-softdel", category_id: "cat-del" }),
      makeTransaction({ id: "t-unknown", category_id: "cat-missing" }),
      makeTransaction({ id: "t-none", category_id: null }),
    ];
    const [multi, softdel, unknown, none] = pre(rows);
    expect(multi.display.categoryPath).toBe("生活 > 餐饮");
    expect(softdel.display.categoryPath).toBe("已删分类 > 历史");
    expect(unknown.display.categoryPath).toBe("-");
    expect(none.display.categoryPath).toBe("-");
  });

  it("购买项展开行：每购买项一行、行序 = 交易序，件数标注与购买项分类随行预计算", () => {
    const tx = makeTransaction({
      id: "t-order",
      category_id: "cat-food",
      purchases: [
        makePurchase({ name: "猫粮", quantity: 2, category_id: "cat-pet" }),
        makePurchase({ name: "洗衣液", quantity: 1 }),
      ],
    });
    const plain = makeTransaction({ id: "t-plain", note: "普通行" });
    const computed = pre([tx, plain], { expandPurchases: true });
    expect(computed).toHaveLength(3);
    expect(computed.map((r) => r.purchaseIndex)).toEqual([0, 1, -1]);
    expect(computed[0].display.categoryPath).toBe("生活 > 宠物");
    expect(computed[0].display.purchaseQuantityLabel).toBe("共 2 件");
    expect(computed[1].display.categoryPath).toBe("-");
    expect(computed[1].display.purchaseQuantityLabel).toBe("共 1 件");
    expect(computed[0].display.kindLabel).toBe(computed[1].display.kindLabel);
    expect(computed[0].display.amountText).toBe(computed[1].display.amountText);
    expect(computed[2].display.categoryPath).toBe("-");
    expect(computed[2].display.purchaseQuantityLabel).toBeUndefined();
  });

  it("缺省未展开：每交易一行，零展开零变化", () => {
    const tx = makeTransaction({
      id: "t-order",
      purchases: [makePurchase({ name: "猫粮" })],
    });
    const computed = pre([tx]);
    expect(computed).toHaveLength(1);
    expect(computed[0].purchaseIndex).toBe(-1);
    expect(computed[0].display.purchaseQuantityLabel).toBeUndefined();
  });
});

describe("buildTransactionColumns 列显隐（issue #2334：仅商户/来源可隐）", () => {
  function keysOf(hiddenColumns?: readonly string[]) {
    return buildTransactionColumns({
      theme: "dark",
      rowActions: true,
      hiddenColumns,
    }).map((c) => (c as { key?: string }).key);
  }

  it("缺省全显：商户与来源列在场", () => {
    const keys = keysOf();
    expect(keys).toContain("merchant_id");
    expect(keys).toContain("source");
  });

  it("隐藏商户：仅商户列消失，其余列序不变", () => {
    const keys = keysOf(["merchant_id"]);
    expect(keys).not.toContain("merchant_id");
    expect(keys).toContain("source");
    expect(keys.indexOf("category_id")).toBeLessThan(keys.indexOf("account_id"));
    expect(keys.indexOf("account_id")).toBeLessThan(keys.indexOf("source"));
  });

  it("隐藏来源：仅来源列消失，商户仍在", () => {
    const keys = keysOf(["source"]);
    expect(keys).not.toContain("source");
    expect(keys).toContain("merchant_id");
  });

  it("两列同隐：主列日期/金额/备注与操作列不可经 hiddenColumns 移除", () => {
    const keys = keysOf([
      "merchant_id",
      "source",
      "date",
      "kind",
      "category_id",
      "account_id",
      "note",
      "amount_native_cents",
      "actions",
    ]);
    expect(keys).toEqual([
      "date",
      "kind",
      "category_id",
      "account_id",
      "note",
      "amount_native_cents",
      "actions",
    ]);
  });

  it("展开装配下隐藏不破坏存活合并列：商户/来源消失，日期等订单级列 rowSpan 仍在", () => {
    const columns = buildTransactionColumns({
      theme: "dark",
      rowActions: true,
      expandPurchases: true,
      hiddenColumns: ["merchant_id", "source"],
    });
    const keys = columns.map((c) => (c as { key?: string }).key);
    expect(keys).not.toContain("merchant_id");
    expect(keys).not.toContain("source");
    const date = columns.find((c) => (c as { key?: string }).key === "date") as unknown as {
      rowSpan?: (row: PrecomputedTransactionRow, index: number) => number;
    };
    const rows = precomputeTransactionDisplayRows(
      reference,
      [
        makeTransaction({
          id: "t-o",
          purchases: [makePurchase({ name: "x" }), makePurchase({ name: "y" })],
        }),
      ],
      { theme: "dark", expandPurchases: true },
    );
    expect(date.rowSpan!(rows[0], 0)).toBe(2);
  });
});
