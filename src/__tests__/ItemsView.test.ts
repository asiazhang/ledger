import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { assertTableScrollXAtAllTiers } from "@ledger/test-support/mobile-scroll-x";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import type { InvokeSeamOverride } from "@ledger/test-support/invoke-mock";
import { componentVm } from "@ledger/test-support/component-vm";
import { findButton } from "@ledger/test-support/dom";
import { hoverTipText } from "@ledger/test-support/tooltip";
import { mount, flushPromises, DOMWrapper } from "@vue/test-utils";
import { NPopconfirm, NSelect, NDatePicker, NRadioGroup } from "naive-ui";
import { nextTick } from "vue";
import { applyLocale } from "@ledger/i18n";
import ItemsView from "@/views/ItemsView.vue";
import { formatAmount } from "@ledger/money";
import type {
  Currency,
  ItemDailyCost,
  ItemInput,
  ItemWithDailyCost,
  Transaction,
} from "@ledger/types";

const pushMock = vi.fn();
const mockRoute = { query: {} as Record<string, string> };
vi.mock("vue-router", () => ({
  useRoute: () => mockRoute,
  useRouter: () => ({ push: pushMock }),
}));

function bodyQuery(selector: string): HTMLElement | null {
  return document.body.querySelector(selector);
}

const mockCurrencies: Currency[] = [
  { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
  { code: "USD", name: "美元", symbol: "$", decimal_places: 2 },
  { code: "JPY", name: "日元", symbol: "¥", decimal_places: 0 },
];

const [cny, usd] = mockCurrencies;

const mockItems: ItemWithDailyCost[] = [
  {
    id: "item-1",
    name: "手机",
    purchase_date: "2025-01-01",
    total_cost_cents: 1_000_000,
    currency_code: "CNY",
    cost_native_cents: 1_000_000,
    status: "in_use",
    disposal_date: null,
    residual_value_cents: null,
    purchase_transaction_id: null,
    note: null,
    created_at: "2025-01-01T00:00:00Z",
    updated_at: "2025-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    used_days: 1000,
    numerator_cents: 1_000_000,
    per_day_cents: 1000,
  },
  {
    id: "item-2",
    name: "显示器",
    purchase_date: "2026-01-01",
    total_cost_cents: 123_450,
    currency_code: "USD",
    cost_native_cents: 890_000,
    status: "in_use",
    disposal_date: null,
    residual_value_cents: null,
    purchase_transaction_id: null,
    note: null,
    created_at: "2026-01-02T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    used_days: 30,
    numerator_cents: 123_450,
    per_day_cents: 4115,
  },
];

let itemList: ItemWithDailyCost[];

let calcResponse: ItemDailyCost | null = null;

const mockExpenseTxs: Transaction[] = [
  {
    id: "tx-1",
    kind: "expense",
    amount_cents: 599_900,
    currency_code: "CNY",
    amount_native_cents: 599_900,
    fx_rate_used: null,
    fx_rate_source: null,
    source_order_no: null,
    account_id: "acc-1",
    to_account_id: null,
    funding_account_id: null,
    fundings: [],
    purchases: [],
    category_id: null,
    merchant_id: null,
    policy_id: null,
    loan_id: null,
    source: null,
    convert: null,
    refund_of_transaction_id: null,
    note: "iPhone 15",
    date: "2026-01-15",
    created_at: "2026-01-15T00:00:00Z",
    updated_at: "2026-01-15T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
  {
    id: "tx-2",
    kind: "expense",
    amount_cents: 100_000,
    currency_code: "CNY",
    amount_native_cents: 100_000,
    fx_rate_used: null,
    fx_rate_source: null,
    source_order_no: null,
    account_id: "acc-1",
    to_account_id: null,
    funding_account_id: null,
    fundings: [],
    purchases: [],
    category_id: null,
    merchant_id: null,
    policy_id: null,
    loan_id: null,
    source: null,
    convert: null,
    refund_of_transaction_id: null,
    note: "显示器",
    date: "2026-02-20",
    created_at: "2026-02-20T00:00:00Z",
    updated_at: "2026-02-20T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
];

function setupInvoke(
  expenseTxs: Transaction[] = mockExpenseTxs,
  extraOverrides: Record<string, InvokeSeamOverride> = {},
) {
  wireInvokeSeam({
    overrides: {
      list_currencies: mockCurrencies,
      list_transactions: (args?: Record<string, unknown>) => {
        const filter = (args as { filter?: { kinds?: string[] | null } | null } | undefined)
          ?.filter;
        const expenseOnly =
          Array.isArray(filter?.kinds) &&
          filter.kinds.length === 1 &&
          filter.kinds[0] === "expense";
        return Promise.resolve({
          items: expenseOnly ? expenseTxs : [],
          total: expenseOnly ? expenseTxs.length : 0,
        });
      },
      list_items: () => Promise.resolve(itemList),
      calculate_item_cost: (args?: Record<string, unknown>) => {
        void (args as { id: string; referenceDate: string | null }).id;
        if (calcResponse === null) return Promise.reject(new Error("重算失败"));
        return Promise.resolve(calcResponse);
      },
      update_item: (args?: Record<string, unknown>) => {
        const { id, input } = args as { id: string; input: { name: string } };
        itemList = itemList.map((it) => (it.id === id ? { ...it, ...input } : it));
        return Promise.resolve(null);
      },
      dispose_item: (args?: Record<string, unknown>) => {
        const { id, input } = args as {
          id: string;
          input: { disposal_date: string; residual_value_cents: number | null };
        };
        itemList = itemList.map((it) =>
          it.id === id
            ? { ...it, status: "disposed" as const, ...input, version: it.version + 1 }
            : it,
        );
        return Promise.resolve();
      },
      delete_item: (args?: Record<string, unknown>) => {
        const { id } = args as { id: string };
        itemList = itemList.filter((i) => i.id !== id);
        return Promise.resolve();
      },
      ...extraOverrides,
    },
  });
}

beforeEach(async () => {
  itemList = mockItems;
  calcResponse = null;
  mockRoute.query = {};
  setupInvoke();
  await flushPromises();
});

describe("ItemsView 物品列表", () => {
  it("渲染物品列表：名称 / 购买日期 / 总成本（formatAmount）/ 已用天数 / 每天成本", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();
    const html = wrapper.text();
    expect(html).toContain("手机");
    expect(html).toContain("显示器");
    expect(html).toContain(formatAmount(1_000_000, cny));
    expect(html).toContain(formatAmount(123_450, usd));
    expect(html).toContain("1000");
    expect(html).toContain("30");
    expect(html).toContain(formatAmount(1000, cny));
    expect(html).toContain(formatAmount(4115, usd));
    const trigger = wrapper.find('[data-testid="item-per-day-cost-info"]');
    expect(trigger.exists()).toBe(true);
    const tip = await hoverTipText(trigger);
    expect(tip).toContain("总成本 − 残值");
    expect(tip).toContain("下限 0");
    expect(tip).toContain("含购入当日");
  });

  it("不含新增物品表单，顶部常驻创建唯一入口提示（issue #207）", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();
    expect(wrapper.text()).not.toContain("新增物品");
    expect(wrapper.find('input[placeholder="物品名称"]').exists()).toBe(false);
    const hint = wrapper.find('[data-testid="item-create-hint"]');
    expect(hint.exists()).toBe(true);
    expect(hint.text()).toContain("物品不支持直接新增");
    expect(hint.text()).toContain("「交易」页右键一笔支出交易");
    expect(hint.text()).toContain("加入物品");
  });

  it("触控输入轴下提示改「⋯」菜单文案且不出现「右键」；指针轴保留右键（issue #2387）", async () => {
    setFakeMedia({ hover: "none", pointer: "coarse" });
    const touchWrapper = mount(ItemsView);
    await flushPromises();
    const touchHint = touchWrapper.find('[data-testid="item-create-hint"]');
    expect(touchHint.text()).toContain("「⋯」菜单");
    expect(touchHint.text()).not.toContain("右键");
    touchWrapper.unmount();

    itemList = [];
    const emptyWrapper = mount(ItemsView);
    await flushPromises();
    const guide = emptyWrapper.find('[data-testid="item-empty-guide"]');
    expect(guide.text()).toContain("「⋯」菜单");
    expect(guide.text()).not.toContain("右键");
    emptyWrapper.unmount();
  });

  it("点击提示条「去交易页」跳转交易视图（issue #207）", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();
    const btn = wrapper.find('[data-testid="item-go-transactions"]');
    expect(btn.exists()).toBe(true);
    expect(btn.text()).toContain("去交易页");
    await btn.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "transactions" });
  });

  it("列表空态显示创建引导文案（issue #207）", async () => {
    itemList = [];
    const wrapper = mount(ItemsView);
    await flushPromises();
    const guide = wrapper.find('[data-testid="item-empty-guide"]');
    expect(guide.exists()).toBe(true);
    expect(guide.text()).toContain("「交易」页右键一笔支出交易");
    expect(guide.text()).toContain("加入物品");
  });

  it("英文界面：列表卡片与创建提示以英文渲染（issue #352）", async () => {
    await applyLocale("en-US");
    let text = "";
    let hintText = "";
    try {
      const wrapper = mount(ItemsView);
      await flushPromises();
      text = wrapper.text();
      hintText = wrapper.find('[data-testid="item-create-hint"]').text();
    } finally {
      await applyLocale("zh-CN");
      await nextTick();
    }
    expect(text).toContain("Items");
    expect(hintText).toContain("Items cannot be added directly");
    expect(text).toContain("Go to Transactions");
  });

  it("点击删除并确认：delete_item 收到对应 id，列表移除该物品", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();

    const deleteBtn = findButton(wrapper, "删除", { exact: true });
    expect(deleteBtn).toBeTruthy();
    await deleteBtn!.trigger("click");
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "delete_item")).toBe(false);

    wrapper.findComponent(NPopconfirm).vm.$emit("positiveClick");
    await flushPromises();

    const deleteCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "delete_item");
    expect(deleteCalls).toHaveLength(1);
    expect((deleteCalls[0][1] as { id: string }).id).toBe("item-1");
    expect(wrapper.text()).not.toContain("手机");
    expect(wrapper.text()).toContain("显示器");
  });
});

describe("ItemsView 物品编辑（issue #117）", () => {
  it("点编辑打开弹窗并预填当前行字段", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();

    const editBtn = findButton(wrapper, "编辑", { exact: true });
    expect(editBtn).toBeTruthy();
    await editBtn!.trigger("click");
    await flushPromises();

    const modal = bodyQuery('[data-testid="item-edit-modal"]');
    expect(modal).not.toBeNull();
    const nameInput = new DOMWrapper(modal!.querySelector('input[placeholder="物品名称"]'));
    expect((nameInput.element as HTMLInputElement).value).toBe("手机");
    const costInput = new DOMWrapper(modal!.querySelector('input[placeholder="总成本（元）"]'));
    expect((costInput.element as HTMLInputElement).value).toBe("10000");
  });

  it("修改后保存：update_item 收到按 id 与整数分入参，列表重拉可见新名称", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();

    const editBtn = findButton(wrapper, "编辑", { exact: true });
    await editBtn!.trigger("click");
    await flushPromises();

    const modal = bodyQuery('[data-testid="item-edit-modal"]')!;
    await new DOMWrapper(modal.querySelector('input[placeholder="物品名称"]')).setValue("手机 Pro");
    await new DOMWrapper(modal.querySelector('input[placeholder="总成本（元）"]')).setValue(
      "12000",
    );
    await new DOMWrapper(
      modal.querySelector('input[placeholder="品牌 / 型号 / 渠道（可选）"]'),
    ).setValue("顶配");

    const saveBtn = [...modal.querySelectorAll("button")].find((b) => b.textContent === "保存");
    saveBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();

    const calls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "update_item");
    expect(calls).toHaveLength(1);
    const [, args] = calls[0];
    const { id, input } = args as { id: string; input: ItemInput };
    expect(id).toBe("item-1");
    expect(input.name).toBe("手机 Pro");
    expect(input.total_cost_cents).toBe(1_200_000);
    expect(input.currency_code).toBe("CNY");
    expect(input.note).toBe("顶配");
    expect(input.purchase_date).toBe("2025-01-01");

    expect(wrapper.text()).toContain("手机 Pro");
    await new Promise((r) => setTimeout(r, 300));
    const modalEl = bodyQuery('[data-testid="item-edit-modal"]') as HTMLElement | null;
    expect(modalEl === null || modalEl.style.display === "none").toBe(true);
  });

  it("编辑弹窗名称清空时提示且不调用 update_item", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();

    const editBtn = findButton(wrapper, "编辑", { exact: true });
    await editBtn!.trigger("click");
    await flushPromises();

    const modal = bodyQuery('[data-testid="item-edit-modal"]')!;
    await new DOMWrapper(modal.querySelector('input[placeholder="物品名称"]')).setValue("  ");
    const saveBtn = [...modal.querySelectorAll("button")].find((b) => b.textContent === "保存");
    saveBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "update_item")).toBe(false);
    expect(bodyQuery('[data-testid="item-edit-modal"]')).not.toBeNull();
  });
});

describe("ItemsView 物品详情（issue #117）", () => {
  it("点详情打开弹窗并展示成本分解：分子 ÷ 天数 = 每天成本", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();

    const detailBtn = findButton(wrapper, "详情", { exact: true });
    expect(detailBtn).toBeTruthy();
    await detailBtn!.trigger("click");
    await flushPromises();

    const modal = bodyQuery('[data-testid="item-detail-modal"]');
    expect(modal).not.toBeNull();
    const text = modal!.textContent ?? "";
    expect(text).toContain("手机");
    expect(text).toContain(formatAmount(1_000_000, cny));
    expect(text).toContain("1000");
    expect(text).toContain(formatAmount(1000, cny));
    expect(text).toContain("每天成本分解");
  });

  it("详情展示备注与购买日期", async () => {
    itemList = [itemList[0]];
    itemList[0] = { ...itemList[0], note: "HHKB", purchase_date: "2025-06-01" };
    const wrapper = mount(ItemsView);
    await flushPromises();

    const detailBtn = findButton(wrapper, "详情", { exact: true });
    await detailBtn!.trigger("click");
    await flushPromises();

    const text = bodyQuery('[data-testid="item-detail-modal"]')!.textContent ?? "";
    expect(text).toContain("HHKB");
    expect(text).toContain("2025-06-01");
  });

  it("「本位币折算」行按账本本位币基准渲染符号与后缀，不取设备展示币种（#858 拆分遗留，issue #1664 范围外修复）", async () => {
    itemList = [mockItems[1]];
    setupInvoke(mockExpenseTxs, { get_base_currency: { code: "USD" } });
    const wrapper = mount(ItemsView);
    await flushPromises();

    const detailBtn = findButton(wrapper, "详情", { exact: true });
    await detailBtn!.trigger("click");
    await flushPromises();

    const text = bodyQuery('[data-testid="item-detail-modal"]')!.textContent ?? "";
    expect(text).toContain(formatAmount(890_000, usd));
    expect(text).toContain("USD");
    expect(text).not.toContain("¥8,900");
    expect(text).not.toContain("CNY");
  });
});

describe("ItemsView 关联购买交易（issue #119）：编辑弹窗换关语义", () => {
  it("编辑弹窗预填既有关联且可手动调成本，换关后锁定并携带新溯源 id", async () => {
    itemList = [
      {
        ...itemList[0],
        purchase_transaction_id: "tx-1",
        purchase_date: "2026-01-15",
        total_cost_cents: 599_900,
      },
    ];
    const wrapper = mount(ItemsView);
    await flushPromises();

    const editBtn = findButton(wrapper, "编辑", { exact: true });
    await editBtn!.trigger("click");
    await flushPromises();

    const modal = bodyQuery('[data-testid="item-edit-modal"]')!;
    const modalSelect = wrapper
      .findAllComponents(NSelect)
      .find((s) => s.props("placeholder") === "关联购买交易");
    expect(modalSelect, "编辑弹窗应有「关联购买交易」下拉").toBeTruthy();
    expect(modalSelect!.props("value")).toBe("tx-1");
    const costInput = modal.querySelector('input[placeholder="总成本（元）"]') as HTMLInputElement;
    expect(costInput.value).toBe("5999");
    expect(costInput.disabled).toBe(false);

    componentVm(modalSelect!).$emit("update:value", "tx-2");
    await flushPromises();
    const costAfterSwitch = modal.querySelector(
      'input[placeholder="总成本（元）"]',
    ) as HTMLInputElement;
    expect(costAfterSwitch.value).toBe("1000");
    expect(costAfterSwitch.disabled).toBe(true);
    expect(modal.textContent).toContain("以新关联交易为准");

    await new DOMWrapper(modal.querySelector('input[placeholder="物品名称"]')).setValue(
      "显示器 4K",
    );
    const saveBtn = [...modal.querySelectorAll("button")].find((b) => b.textContent === "保存");
    saveBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();

    const saved = mockInvoke.mock.calls.filter(([cmd]) => cmd === "update_item")[0][1] as {
      id: string;
      input: ItemInput;
    };
    expect(saved.id).toBe("item-1");
    expect(saved.input.purchase_transaction_id).toBe("tx-2");
    expect(saved.input.purchase_date).toBe("2026-02-20");
    expect(saved.input.total_cost_cents).toBe(100_000);
  });

  it("详情展示关联购买交易溯源", async () => {
    itemList = [{ ...itemList[0], purchase_transaction_id: "tx-1" }];
    const wrapper = mount(ItemsView);
    await flushPromises();

    const detailBtn = findButton(wrapper, "详情", { exact: true });
    await detailBtn!.trigger("click");
    await flushPromises();

    const text = bodyQuery('[data-testid="item-detail-modal"]')!.textContent ?? "";
    expect(text).toContain("关联购买交易");
    expect(text).toContain("2026-01-15");
    expect(text).toContain(formatAmount(599_900, cny));
    expect(text).toContain("iPhone 15");
  });
});

describe("ItemsView 关联交易超出最近 100 笔（#2305）", () => {
  const txOld: Transaction = {
    ...mockExpenseTxs[0]!,
    id: "tx-old",
    amount_cents: 77_700,
    date: "2024-05-01",
    note: "旧手机交易",
  };

  function setupPagingInvoke() {
    const pageOne: Transaction[] = [
      mockExpenseTxs[1]!,
      ...Array.from({ length: 99 }, (_, i) => ({
        ...mockExpenseTxs[1]!,
        id: `filler-${i}`,
      })),
    ];
    setupInvoke(mockExpenseTxs.slice(1), {
      list_transactions: (args?: Record<string, unknown>) => {
        const filter = (args as { filter?: { page?: number | null } | null } | undefined)?.filter;
        if (filter?.page === 2) return Promise.resolve({ items: [txOld], total: 101 });
        if (filter?.page === 1) return Promise.resolve({ items: pageOne, total: 101 });
        return Promise.resolve({ items: mockExpenseTxs.slice(1), total: 101 });
      },
    });
    itemList = [{ ...itemList[0], purchase_transaction_id: "tx-old" }];
  }

  it("编辑打开时把当前关联交易置顶注入下拉（突破最近 100 笔限制）", async () => {
    setupPagingInvoke();
    const wrapper = mount(ItemsView);
    await flushPromises();
    await findButton(wrapper, "编辑", { exact: true })!.trigger("click");
    await flushPromises();
    const modalSelect = wrapper
      .findAllComponents(NSelect)
      .find((s) => s.props("placeholder") === "关联购买交易");
    expect(modalSelect, "编辑弹窗应有「关联购买交易」下拉").toBeTruthy();
    expect(modalSelect!.props("value")).toBe("tx-old");
    const options = modalSelect!.props("options") as Array<{ label: string; value: string }>;
    expect(options[0].value).toBe("tx-old");
    expect(options[0].label).toContain("2024-05-01");
    expect(options[0].label).toContain("旧手机交易");
  });

  it("详情打开时补载关联交易并展示日期/金额/备注", async () => {
    setupPagingInvoke();
    const wrapper = mount(ItemsView);
    await flushPromises();
    await findButton(wrapper, "详情", { exact: true })!.trigger("click");
    await flushPromises();
    const text = bodyQuery('[data-testid="item-detail-modal"]')!.textContent ?? "";
    expect(text).toContain("2024-05-01");
    expect(text).toContain(formatAmount(77_700, cny));
    expect(text).toContain("旧手机交易");
  });
});

describe("ItemsView 物品处置（issue #120）", () => {
  it("点处置打开弹窗：处置日期默认今天、残值为空，确认后 dispose_item 收到整数分入参", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();

    const disposeBtn = findButton(wrapper, "处置", { exact: true });
    expect(disposeBtn).toBeTruthy();
    await disposeBtn!.trigger("click");
    await flushPromises();

    const modal = bodyQuery('[data-testid="item-dispose-modal"]');
    expect(modal).not.toBeNull();
    const dateInput = modal!.querySelector("input")!;
    expect(dateInput.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const residualInput = new DOMWrapper(
      modal!.querySelector('input[placeholder="残值（元，可选）"]')!,
    );
    expect((residualInput.element as HTMLInputElement).value).toBe("");

    await residualInput.setValue("200");
    const confirmBtn = [...modal!.querySelectorAll("button")].find(
      (b) => b.textContent === "确认处置",
    );
    confirmBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();

    const calls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "dispose_item");
    expect(calls).toHaveLength(1);
    const [, args] = calls[0];
    expect(args).toEqual({
      id: "item-1",
      input: {
        disposal_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        residual_value_cents: 20_000,
      },
    });
    expect(wrapper.text()).toContain("已处置");
  });

  it("已处置物品点处置信息打开弹窗并预填处置字段，可修正后保存", async () => {
    itemList = [
      {
        ...mockItems[0],
        status: "disposed",
        disposal_date: "2026-06-01",
        residual_value_cents: 10_000,
      },
    ];
    const wrapper = mount(ItemsView);
    await flushPromises();

    const editDisposeBtn = findButton(wrapper, "处置信息", { exact: true });
    expect(editDisposeBtn).toBeTruthy();
    await editDisposeBtn!.trigger("click");
    await flushPromises();

    const modal = bodyQuery('[data-testid="item-dispose-modal"]')!;
    const residualInput = new DOMWrapper(
      modal.querySelector('input[placeholder="残值（元，可选）"]')!,
    );
    expect((residualInput.element as HTMLInputElement).value).toBe("100");

    await residualInput.setValue("300");
    const saveBtn = [...modal.querySelectorAll("button")].find((b) => b.textContent === "保存");
    saveBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();

    const calls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "dispose_item");
    expect(calls).toHaveLength(1);
    const [, args] = calls[0];
    expect((args as { input: { residual_value_cents: number } }).input.residual_value_cents).toBe(
      30_000,
    );
    expect(wrapper.text()).toContain("已处置 2026-06-01");
  });

  it("已处置物品详情展示处置日期与残值（formatAmount）", async () => {
    itemList = [
      {
        ...mockItems[0],
        status: "disposed",
        disposal_date: "2026-06-01",
        residual_value_cents: 10_000,
      },
    ];
    const wrapper = mount(ItemsView);
    await flushPromises();

    const detailBtn = findButton(wrapper, "详情", { exact: true });
    await detailBtn!.trigger("click");
    await flushPromises();

    const modal = bodyQuery('[data-testid="item-detail-modal"]');
    expect(modal).not.toBeNull();
    expect(modal!.textContent).toContain("已处置");
    expect(modal!.textContent).toContain("2026-06-01");
    expect(modal!.textContent).toContain(formatAmount(10000, cny));
  });

  it("处置日期为空时提示且不调用 dispose_item", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();

    const disposeBtn = findButton(wrapper, "处置", { exact: true });
    await disposeBtn!.trigger("click");
    await flushPromises();

    const modal = bodyQuery('[data-testid="item-dispose-modal"]')!;
    const dateInputEl = modal.querySelector("input") as HTMLInputElement;
    const dateInput = new DOMWrapper(dateInputEl);
    await dateInput.setValue("");
    const confirmBtn = [...modal.querySelectorAll("button")].find(
      (b) => b.textContent === "确认处置",
    );
    confirmBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "dispose_item")).toBe(false);
    expect(bodyQuery('[data-testid="item-dispose-modal"]')).not.toBeNull();
  });
});

describe("ItemsView 自选参考日重算（issue #121）", () => {
  async function openDetailModal(wrapper: ReturnType<typeof mount>) {
    const detailBtn = findButton(wrapper, "详情", { exact: true });
    await detailBtn!.trigger("click");
    await flushPromises();
    const modal = bodyQuery('[data-testid="item-detail-modal"]');
    expect(modal).not.toBeNull();
    return modal!;
  }

  it("打开详情不自动重算；选择参考日后调用 calculate_item_cost 并展示重算结果", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();
    const modal = await openDetailModal(wrapper);

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "calculate_item_cost")).toBe(false);
    expect(modal.textContent).toContain("1000");

    calcResponse = { used_days: 2000, numerator_cents: 1_000_000, per_day_cents: 500 };
    const picker = wrapper
      .findAllComponents(NDatePicker)
      .find((s) => s.props("placeholder") === "自选参考日");
    expect(picker, "详情弹窗应有「自选参考日」选择器").toBeTruthy();
    picker!.vm.$emit("update:formatted-value", "2026-03-01");
    await flushPromises();

    const calls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "calculate_item_cost");
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toEqual({ id: "item-1", referenceDate: "2026-03-01" });
    const text = modal.textContent ?? "";
    expect(text).toContain("2000");
    expect(text).toContain(formatAmount(500, cny));
    expect(text).toContain(formatAmount(1_000_000, cny));
  });

  it("清空参考日回退缺省口径（referenceDate 传 null）", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();
    await openDetailModal(wrapper);

    const picker = wrapper
      .findAllComponents(NDatePicker)
      .find((s) => s.props("placeholder") === "自选参考日")!;
    calcResponse = { used_days: 2000, numerator_cents: 1_000_000, per_day_cents: 500 };
    picker.vm.$emit("update:formatted-value", "2026-03-01");
    await flushPromises();
    expect(modalText()).toContain("2000");

    calcResponse = { used_days: 1000, numerator_cents: 1_000_000, per_day_cents: 1000 };
    picker.vm.$emit("update:formatted-value", null);
    await flushPromises();

    const calls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "calculate_item_cost");
    expect(calls).toHaveLength(2);
    expect((calls[1][1] as { referenceDate: string | null }).referenceDate).toBeNull();
    expect(modalText()).toContain("1000");
  });

  it("重算失败提示且保留原值", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();
    const modal = await openDetailModal(wrapper);

    const picker = wrapper
      .findAllComponents(NDatePicker)
      .find((s) => s.props("placeholder") === "自选参考日")!;
    picker.vm.$emit("update:formatted-value", "2026-03-01");
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "calculate_item_cost")).toBe(true);
    const text = modal.textContent ?? "";
    expect(text).toContain("1000");
    expect(text).toContain(formatAmount(1000, cny));
  });

  function modalText(): string {
    return bodyQuery('[data-testid="item-detail-modal"]')!.textContent ?? "";
  }
});

describe("ItemsView 来源跳转落点（issue #708）", () => {
  beforeAll(() => {
    if (Element.prototype.scrollIntoView) vi.mocked(Element.prototype.scrollIntoView).mockClear();
    Element.prototype.scrollIntoView = vi.fn();
  });

  beforeEach(() => {
    vi.mocked(Element.prototype.scrollIntoView).mockClear();
  });

  it("focus 在场：列表渲染后对应行获得高亮类，行锚点 data-item-id 恒在", async () => {
    itemList = [
      { ...mockItems[0], id: "it-1" },
      { ...mockItems[1], id: "it-2" },
    ];
    mockRoute.query = { focus: "it-2" };
    const wrapper = mount(ItemsView);
    await flushPromises();

    const rows = wrapper.findAll("tr[data-item-id]");
    expect(rows.map((r) => r.attributes("data-item-id"))).toEqual(["it-1", "it-2"]);
    expect(rows[0].classes()).not.toContain("item-row-focus");
    expect(rows[1].classes()).toContain("item-row-focus");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("已处置物品行同样可高亮（来源列可点击，跳转不落空）", async () => {
    itemList = [{ ...mockItems[0], id: "it-9", status: "disposed", disposal_date: "2026-06-01" }];
    mockRoute.query = { focus: "it-9" };
    const wrapper = mount(ItemsView);
    await flushPromises();

    const rows = wrapper.findAll("tr[data-item-id]");
    expect(rows).toHaveLength(1);
    expect(rows[0].classes()).toContain("item-row-focus");
  });

  it("无 focus：全部行无高亮（安全空转）", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();
    expect(wrapper.findAll("tr.item-row-focus").length).toBe(0);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it("读一次语义：消费后 query 变化（页签切换 replace 保留残留 focus 场景）不重新高亮", async () => {
    itemList = [
      { ...mockItems[0], id: "it-1" },
      { ...mockItems[1], id: "it-9" },
    ];
    mockRoute.query = { focus: "it-1" };
    const wrapper = mount(ItemsView);
    await flushPromises();

    mockRoute.query = { tab: "items", focus: "it-9" };
    await flushPromises();
    const highlighted = wrapper.findAll("tr.item-row-focus");
    expect(highlighted.length).toBe(1);
    expect(highlighted[0].attributes("data-item-id")).toBe("it-1");
  });
});

describe("ItemsView 移动档横向滚动下限（issue #849 / ADR-0088 决策 11 票⑨）", () => {
  it("全列声明 width/minWidth 且 scroll-x = 列宽总和下限，手机/平板横屏/桌面三档均生效", async () => {
    await assertTableScrollXAtAllTiers(() => mount(ItemsView), 900);
  });
});

describe("ItemsView 列表排序（#2303）", () => {
  it("购买日期/总价/每日成本列头可排序", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();
    const firstRowName = () => wrapper.findAll("tbody tr")[0]!.text();
    const clickTh = async (label: string) => {
      const th = wrapper.findAll("th").find((el) => el.text().includes(label))!;
      await th.trigger("click");
      await flushPromises();
    };

    await clickTh("购买日期");
    expect(firstRowName()).toContain("显示器");
    await clickTh("购买日期");
    expect(firstRowName()).toContain("手机");

    await clickTh("总成本");
    expect(firstRowName()).toContain("手机");
    await clickTh("总成本");
    expect(firstRowName()).toContain("显示器");

    await clickTh("每天成本");
    expect(firstRowName()).toContain("显示器");
    await clickTh("每天成本");
    expect(firstRowName()).toContain("手机");
  });
});

describe("ItemsView 第1批正确性修复（#10）", () => {
  it("换关到异币种交易：币种展示跟随新交易币种且不再标「不可修改」，保存入参币种同步", async () => {
    const txUsd: Transaction = { ...mockExpenseTxs[1]!, currency_code: "USD" };
    setupInvoke([mockExpenseTxs[0]!, txUsd]);
    itemList = [
      {
        ...mockItems[0],
        purchase_transaction_id: "tx-1",
        currency_code: "CNY",
        total_cost_cents: 599_900,
      },
    ];
    const wrapper = mount(ItemsView);
    await flushPromises();
    await findButton(wrapper, "编辑", { exact: true })!.trigger("click");
    await flushPromises();
    const modal = bodyQuery('[data-testid="item-edit-modal"]')!;
    expect(modal.textContent).toContain("CNY（不可修改）");
    const modalSelect = wrapper
      .findAllComponents(NSelect)
      .find((s) => s.props("placeholder") === "关联购买交易")!;
    componentVm(modalSelect).$emit("update:value", "tx-2");
    await flushPromises();
    expect(modal.textContent).toContain("USD");
    expect(modal.textContent).not.toContain("不可修改");
    const saveBtn = [...modal.querySelectorAll("button")].find((b) => b.textContent === "保存");
    saveBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();
    const saved = mockInvoke.mock.calls.filter(([cmd]) => cmd === "update_item")[0][1] as {
      input: ItemInput;
    };
    expect(saved.input.currency_code).toBe("USD");
    expect(saved.input.purchase_transaction_id).toBe("tx-2");
  });

  it("关联候选下拉过滤已被其他物品绑定的交易，保留本物品当前关联（#10）", async () => {
    itemList = [
      { ...mockItems[0], purchase_transaction_id: "tx-1" },
      { ...mockItems[1], purchase_transaction_id: "tx-2" },
    ];
    const wrapper = mount(ItemsView);
    await flushPromises();
    await findButton(wrapper, "编辑", { exact: true })!.trigger("click");
    await flushPromises();
    const modalSelect = wrapper
      .findAllComponents(NSelect)
      .find((s) => s.props("placeholder") === "关联购买交易")!;
    const options = modalSelect.props("options") as Array<{ value: string }>;
    const values = options.map((o) => o.value);
    expect(values).toContain("tx-1");
    expect(values).not.toContain("tx-2");
  });

  it("JPY 0 小数位：编辑成本按币种换算展示且保存不放大 100 倍（#10）", async () => {
    itemList = [
      {
        ...mockItems[0],
        currency_code: "JPY",
        total_cost_cents: 5000,
        cost_native_cents: 5000,
        purchase_transaction_id: null,
      },
    ];
    const wrapper = mount(ItemsView);
    await flushPromises();
    await findButton(wrapper, "编辑", { exact: true })!.trigger("click");
    await flushPromises();
    const modal = bodyQuery('[data-testid="item-edit-modal"]')!;
    const costInput = modal.querySelector('input[placeholder="总成本（元）"]') as HTMLInputElement;
    expect(costInput.value).toBe("5000");
    const saveBtn = [...modal.querySelectorAll("button")].find((b) => b.textContent === "保存");
    saveBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();
    const saved = mockInvoke.mock.calls.filter(([cmd]) => cmd === "update_item")[0][1] as {
      input: ItemInput;
    };
    expect(saved.input.total_cost_cents).toBe(5000);
    expect(saved.input.currency_code).toBe("JPY");
  });

  it("编辑弹窗先开后补载：关联交易分页未返回时弹窗已打开且选择器 loading（#10）", async () => {
    setupInvoke(mockExpenseTxs, {
      list_transactions: (args?: Record<string, unknown>) => {
        const filter = (args as { filter?: { page?: number | null } | null } | undefined)?.filter;
        if (filter?.page != null) return new Promise(() => {});
        return Promise.resolve({ items: mockExpenseTxs, total: mockExpenseTxs.length });
      },
    });
    itemList = [{ ...mockItems[0], purchase_transaction_id: "tx-missing" }];
    const wrapper = mount(ItemsView);
    await flushPromises();
    await findButton(wrapper, "编辑", { exact: true })!.trigger("click");
    await nextTick();
    await nextTick();
    expect(bodyQuery('[data-testid="item-edit-modal"]')).not.toBeNull();
    const modalSelect = wrapper
      .findAllComponents(NSelect)
      .find((s) => s.props("placeholder") === "关联购买交易")!;
    expect(modalSelect.props("loading")).toBe(true);
  });

  it("编辑总成本非法文本：字段错误红显且不调用 update_item（ADR-0058，#14）", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();
    await findButton(wrapper, "编辑", { exact: true })!.trigger("click");
    await flushPromises();
    const modal = bodyQuery('[data-testid="item-edit-modal"]')!;
    const costInput = new DOMWrapper(modal.querySelector('input[placeholder="总成本（元）"]')!);
    await costInput.setValue("abc");
    await costInput.trigger("blur");
    await flushPromises();
    const root = (costInput.element as HTMLElement).closest(".n-input")!;
    expect(root.classList.contains("n-input--error-status")).toBe(true);
    expect((costInput.element as HTMLInputElement).getAttribute("inputmode")).toBe("decimal");
    const saveBtn = [...modal.querySelectorAll("button")].find((b) => b.textContent === "保存");
    saveBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "update_item")).toBe(false);
  });

  it("编辑弹窗脏态：改动后点取消被拦截（确认放弃才关），未改动可直接关（#16）", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();
    await findButton(wrapper, "编辑", { exact: true })!.trigger("click");
    await flushPromises();
    const modal = bodyQuery('[data-testid="item-edit-modal"]')!;
    await new DOMWrapper(modal.querySelector('input[placeholder="物品名称"]')).setValue("被改过");
    const cancelBtn = [...modal.querySelectorAll("button")].find((b) => b.textContent === "取消")!;
    cancelBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();
    expect(bodyQuery('[data-testid="item-edit-modal"]')).not.toBeNull();
    const nameAfter = modal.querySelector('input[placeholder="物品名称"]') as HTMLInputElement;
    expect(nameAfter.value).toBe("被改过");
  });

  it("详情参考日重算失败：回滚参考日选择（latest-wins 失败回滚）（#10）", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();
    await findButton(wrapper, "详情", { exact: true })!.trigger("click");
    await flushPromises();
    const picker = wrapper
      .findAllComponents(NDatePicker)
      .find((s) => s.props("placeholder") === "自选参考日")!;
    componentVm(picker).$emit("update:formatted-value", "2026-03-01");
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "calculate_item_cost")).toBe(true);
    const pickerAfter = wrapper
      .findAllComponents(NDatePicker)
      .find((s) => s.props("placeholder") === "自选参考日")!;
    expect(pickerAfter.props("formattedValue")).toBeFalsy();
  });
});

describe("ItemsView 第3批：搜索筛选/深链/已用天数排序（#17/#20）", () => {
  it("名称搜索过滤与状态分段筛选", async () => {
    itemList = [
      mockItems[0]!,
      { ...mockItems[1]!, status: "disposed", disposal_date: "2026-03-01" },
    ];
    const wrapper = mount(ItemsView);
    await flushPromises();
    const search = wrapper.find('[data-testid="item-search"] input');
    await search.setValue("显示器");
    await flushPromises();
    expect(wrapper.findAll("tbody tr")).toHaveLength(1);
    expect(wrapper.find("tbody tr").text()).toContain("显示器");
    await search.setValue("");
    await flushPromises();
    componentVm(wrapper.findComponent(NRadioGroup)).$emit("update:value", "disposed");
    await flushPromises();
    expect(wrapper.findAll("tbody tr")).toHaveLength(1);
    expect(wrapper.find("tbody tr").text()).toContain("显示器");
  });

  it("详情关联交易为深链：点击跳交易页并带 focus（#17）", async () => {
    pushMock.mockClear();
    itemList = [{ ...mockItems[0], purchase_transaction_id: "tx-1" }];
    const wrapper = mount(ItemsView);
    await flushPromises();
    await findButton(wrapper, "详情", { exact: true })!.trigger("click");
    await flushPromises();
    const linkEl = bodyQuery('[data-testid="item-detail-linked-tx-link"]');
    expect(linkEl).not.toBeNull();
    expect(linkEl!.classList.contains("underline-link")).toBe(true);
    linkEl!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(pushMock).toHaveBeenCalledWith({
      name: "transactions",
      query: { focus: "tx-1" },
    });
  });

  it("已用天数列可排序且按计数口径分组展示（#20）", async () => {
    const wrapper = mount(ItemsView);
    await flushPromises();
    const th = wrapper.findAll("th").find((el) => el.text().includes("已用天数"))!;
    await th.trigger("click");
    await flushPromises();
    await th.trigger("click");
    await flushPromises();
    expect(wrapper.findAll("tbody tr")[0]!.text()).toContain("显示器");
  });
});
