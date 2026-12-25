import { deferred } from "@ledger/test-support/deferred";
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import type { InvokeSeamOverride } from "@ledger/test-support/invoke-mock";
import { componentVm } from "@ledger/test-support/component-vm";
import { clickDialogButton, dialogText, findButton } from "@ledger/test-support/dom";
import { mountWithDialog } from "@ledger/test-support/mount";
import { hoverTipText } from "@ledger/test-support/tooltip";
import { mount, flushPromises, DOMWrapper } from "@vue/test-utils";
import { NDataTable, NPopconfirm, NSelect, NDatePicker, NRadioGroup } from "naive-ui";
import { nextTick } from "vue";
import { applyLocale } from "@ledger/i18n";
import ItemsView from "@/views/ItemsView.vue";
import { useAppStore } from "@/stores/app";
import { useItemsStore } from "@/item/items";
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

function mountView() {
  return mountWithDialog(ItemsView);
}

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
    const wrapper = mountView();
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

  it("不含新增物品表单：非空列表隐藏顶部横幅并在 header-extra 提供入口与 InfoTip，空列表保留横幅（issue #207 / #17）", async () => {
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.text()).not.toContain("新增物品");
    expect(wrapper.find('input[placeholder="物品名称"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="item-create-hint"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="item-go-transactions"]').exists()).toBe(true);
    const tipTrigger = wrapper.find('[data-testid="item-create-hint-tip-info"]');
    expect(tipTrigger.exists()).toBe(true);
    const tipText = await hoverTipText(tipTrigger);
    expect(tipText).toContain("物品不支持直接新增");
    expect(tipText).toContain("「交易」页右键一笔支出交易");
    expect(tipText).toContain("加入物品");
    wrapper.unmount();

    itemList = [];
    const emptyWrapper = mountView();
    await flushPromises();
    const hint = emptyWrapper.find('[data-testid="item-create-hint"]');
    expect(hint.exists()).toBe(true);
    expect(hint.text()).toContain("物品不支持直接新增");
    expect(hint.text()).toContain("「交易」页右键一笔支出交易");
    expect(hint.text()).toContain("加入物品");
    expect(emptyWrapper.find('[data-testid="item-go-transactions"]').exists()).toBe(true);
  });

  it("触控输入轴下提示改「⋯」菜单文案且不出现「右键」；指针轴保留右键（issue #2387）", async () => {
    setFakeMedia({ hover: "none", pointer: "coarse" });
    const touchWrapper = mountView();
    await flushPromises();
    expect(touchWrapper.find('[data-testid="item-create-hint"]').exists()).toBe(false);
    const touchTip = touchWrapper.find('[data-testid="item-create-hint-tip-info"]');
    expect(touchTip.exists()).toBe(true);
    await touchTip.trigger("click");
    await flushPromises();
    expect(document.body.textContent ?? "").toContain("「⋯」菜单");
    expect(document.body.textContent ?? "").not.toContain("右键");
    touchWrapper.unmount();

    itemList = [];
    const emptyWrapper = mountView();
    await flushPromises();
    const touchHint = emptyWrapper.find('[data-testid="item-create-hint"]');
    expect(touchHint.text()).toContain("「⋯」菜单");
    expect(touchHint.text()).not.toContain("右键");
    const guide = emptyWrapper.find('[data-testid="item-empty-guide"]');
    expect(guide.text()).toContain("「⋯」菜单");
    expect(guide.text()).not.toContain("右键");
    emptyWrapper.unmount();
  });

  it("点击提示条「去交易页」跳转交易视图（issue #207）", async () => {
    const wrapper = mountView();
    await flushPromises();
    const btn = wrapper.find('[data-testid="item-go-transactions"]');
    expect(btn.exists()).toBe(true);
    expect(btn.text()).toContain("去交易页");
    await btn.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "transactions" });
  });

  it("列表空态显示创建引导文案（issue #207）", async () => {
    itemList = [];
    const wrapper = mountView();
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
      const wrapper = mountView();
      await flushPromises();
      text = wrapper.text();
      wrapper.unmount();

      itemList = [];
      const emptyWrapper = mountView();
      await flushPromises();
      hintText = emptyWrapper.find('[data-testid="item-create-hint"]').text();
    } finally {
      await applyLocale("zh-CN");
      await nextTick();
    }
    expect(text).toContain("Items");
    expect(hintText).toContain("Items cannot be added directly");
    expect(text).toContain("Go to Transactions");
  });

  it("点击删除并确认：delete_item 收到对应 id，列表移除该物品", async () => {
    const wrapper = mountView();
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
    const wrapper = mountView();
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
    const wrapper = mountView();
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
    const wrapper = mountView();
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
    const wrapper = mountView();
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
    const wrapper = mountView();
    await flushPromises();

    const detailBtn = findButton(wrapper, "详情", { exact: true });
    await detailBtn!.trigger("click");
    await flushPromises();

    const text = bodyQuery('[data-testid="item-detail-modal"]')!.textContent ?? "";
    expect(text).toContain("HHKB");
    expect(text).toContain("2025-06-01");
  });

  it("「本位币折算」行按账本本位币基准渲染符号与后缀，不取设备展示币种（#858 拆分遗留，issue #1664 范围外修复）", async () => {
    itemList = [{ ...mockItems[1], currency_code: "CNY" }];
    setupInvoke(mockExpenseTxs, { get_base_currency: { code: "USD" } });
    const wrapper = mountView();
    await flushPromises();

    const detailBtn = findButton(wrapper, "详情", { exact: true });
    await detailBtn!.trigger("click");
    await flushPromises();

    const text = bodyQuery('[data-testid="item-detail-modal"]')!.textContent ?? "";
    expect(text).toContain("本位币折算");
    expect(text).toContain(formatAmount(890_000, usd));
    expect(text).toContain("USD");
    expect(text).not.toContain("¥8,900");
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
    const wrapper = mountView();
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
    const wrapper = mountView();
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

describe("ItemsView 关联交易超出最近 100 笔（#2305 / 高优先级 #6）", () => {
  const txOld: Transaction = {
    ...mockExpenseTxs[0]!,
    id: "tx-old",
    amount_cents: 77_700,
    date: "2024-05-01",
    note: "旧手机交易",
  };

  const txUsd: Transaction = {
    ...mockExpenseTxs[0]!,
    id: "tx-usd",
    amount_cents: 19_900,
    currency_code: "USD",
    date: "2026-03-10",
    note: "海外购买",
  };

  function setupByIdInvoke() {
    setupInvoke(mockExpenseTxs.slice(1), {
      get_transaction: (args?: Record<string, unknown>) => {
        const { id } = args as { id: string };
        if (id === "tx-old") return Promise.resolve(txOld);
        return Promise.reject(new Error(`not found: ${id}`));
      },
      search_transactions: (args?: Record<string, unknown>) => {
        const { query } = args as { query: string };
        if (query === "海外") {
          return Promise.resolve({ items: [txUsd], total: 1, summary: {} });
        }
        return Promise.resolve({ items: [txOld], total: 1, summary: {} });
      },
    });
    itemList = [{ ...itemList[0], purchase_transaction_id: "tx-old" }];
  }

  it("编辑打开不等待关联交易：立即开窗并按 id 单笔异步加载，不翻页 list_transactions", async () => {
    const pendingTx = deferred<Transaction>();
    setupInvoke(mockExpenseTxs.slice(1), {
      get_transaction: () => pendingTx.promise,
    });
    itemList = [{ ...itemList[0], purchase_transaction_id: "tx-old" }];
    const wrapper = mountView();
    await flushPromises();
    await findButton(wrapper, "编辑", { exact: true })!.trigger("click");
    await nextTick();
    expect(bodyQuery('[data-testid="item-edit-modal"]')).not.toBeNull();
    const modalSelect = wrapper
      .findAllComponents(NSelect)
      .find((s) => s.props("placeholder") === "关联购买交易")!;
    expect(modalSelect.props("loading")).toBe(true);

    pendingTx.resolve(txOld);
    await flushPromises();
    expect(modalSelect.props("loading")).toBe(false);
    expect(modalSelect.props("value")).toBe("tx-old");
    const options = modalSelect.props("options") as Array<{ label: string; value: string }>;
    expect(options[0].value).toBe("tx-old");
    expect(options[0].label).toContain("2024-05-01");
    expect(options[0].label).toContain("旧手机交易");
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_transactions")).toHaveLength(1);
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "get_transaction")).toBe(true);
  });

  it("详情打开时立即显示并按 id 补载关联交易（加载中显示占位）", async () => {
    const pendingTx = deferred<Transaction>();
    setupInvoke(mockExpenseTxs.slice(1), {
      get_transaction: () => pendingTx.promise,
    });
    itemList = [{ ...itemList[0], purchase_transaction_id: "tx-old" }];
    const wrapper = mountView();
    await flushPromises();
    await findButton(wrapper, "详情", { exact: true })!.trigger("click");
    await nextTick();
    expect(bodyQuery('[data-testid="item-detail-linked-loading"]')).not.toBeNull();

    pendingTx.resolve(txOld);
    await flushPromises();
    const text = bodyQuery('[data-testid="item-detail-modal"]')!.textContent ?? "";
    expect(text).toContain("2024-05-01");
    expect(text).toContain(formatAmount(77_700, cny));
    expect(text).toContain("旧手机交易");
  });

  it("编辑弹窗搜索历史支出并跨币种换绑时联动显示新币种且文案与落库一致", async () => {
    setupByIdInvoke();
    const wrapper = mountView();
    await flushPromises();
    await findButton(wrapper, "编辑", { exact: true })!.trigger("click");
    await flushPromises();

    const modalSelect = wrapper
      .findAllComponents(NSelect)
      .find((s) => s.props("placeholder") === "关联购买交易")!;
    modalSelect.vm.$emit("search", "海外");
    await new Promise((r) => setTimeout(r, 300));
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "search_transactions")).toBe(true);
    componentVm(modalSelect).$emit("update:value", "tx-usd");
    await flushPromises();

    const currencyText = bodyQuery('[data-testid="item-edit-currency"]')!.textContent ?? "";
    expect(currencyText).toContain("USD");
    expect(currencyText).toContain("原 CNY");

    const modal = bodyQuery('[data-testid="item-edit-modal"]')!;
    const saveBtn = [...modal.querySelectorAll("button")].find((b) => b.textContent === "保存")!;
    saveBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();

    const saved = mockInvoke.mock.calls.filter(([cmd]) => cmd === "update_item")[0][1] as {
      id: string;
      input: ItemInput;
    };
    expect(saved.input.currency_code).toBe("USD");
    expect(saved.input.purchase_transaction_id).toBe("tx-usd");
  });
});

describe("ItemsView 物品处置（issue #120）", () => {
  it("点处置打开弹窗：处置日期默认今天、残值为空，确认后 dispose_item 收到整数分入参", async () => {
    const wrapper = mountView();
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
    const wrapper = mountView();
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
    const wrapper = mountView();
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
    const wrapper = mountView();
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
  async function openDetailModal(wrapper: ReturnType<typeof mountView>) {
    const detailBtn = findButton(wrapper, "详情", { exact: true });
    await detailBtn!.trigger("click");
    await flushPromises();
    const modal = bodyQuery('[data-testid="item-detail-modal"]');
    expect(modal).not.toBeNull();
    return modal!;
  }

  it("打开详情不自动重算；选择参考日后调用 calculate_item_cost 并展示重算结果", async () => {
    const wrapper = mountView();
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
    const wrapper = mountView();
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

  it("重算失败提示且保留原值，参考日不提交非法新日期", async () => {
    const wrapper = mountView();
    await flushPromises();
    const modal = await openDetailModal(wrapper);

    const picker = wrapper
      .findAllComponents(NDatePicker)
      .find((s) => s.props("placeholder") === "自选参考日")!;
    picker.vm.$emit("update:formatted-value", "2024-01-01");
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "calculate_item_cost")).toBe(true);
    expect(picker.props("formattedValue")).toBeNull();
    const text = modal.textContent ?? "";
    expect(text).toContain("1000");
    expect(text).toContain(formatAmount(1000, cny));
  });

  it("参考日选择器禁用早于购买日的日期，且连续切换按 latest-wins 忽略过期结果", async () => {
    const first = deferred<ItemDailyCost>();
    const second = deferred<ItemDailyCost>();
    let callIdx = 0;
    setupInvoke(mockExpenseTxs, {
      calculate_item_cost: () => (++callIdx === 1 ? first.promise : second.promise),
    });
    const wrapper = mountView();
    await flushPromises();
    const modal = await openDetailModal(wrapper);

    const picker = wrapper
      .findAllComponents(NDatePicker)
      .find((s) => s.props("placeholder") === "自选参考日")!;
    const isDisabled = picker.props("isDateDisabled") as (ts: number) => boolean;
    expect(isDisabled(new Date(2024, 11, 31).getTime())).toBe(true);
    expect(isDisabled(new Date(2025, 0, 1).getTime())).toBe(false);

    picker.vm.$emit("update:formatted-value", "2026-03-01");
    await nextTick();
    expect(bodyQuery('[data-testid="item-detail-recalc-loading"]')).not.toBeNull();
    picker.vm.$emit("update:formatted-value", "2026-04-01");
    second.resolve({ used_days: 456, numerator_cents: 1_000_000, per_day_cents: 2193 });
    await flushPromises();
    expect(picker.props("formattedValue")).toBe("2026-04-01");
    expect(modal.textContent).toContain("456");

    first.resolve({ used_days: 999, numerator_cents: 1_000_000, per_day_cents: 1001 });
    await flushPromises();
    expect(picker.props("formattedValue")).toBe("2026-04-01");
    expect(modal.textContent).toContain("456");
    expect(bodyQuery('[data-testid="item-detail-recalc-loading"]')).toBeNull();
  });

  function modalText(): string {
    return bodyQuery('[data-testid="item-detail-modal"]')!.textContent ?? "";
  }
});

describe("ItemsView 写弹窗防重（高优先级 #1）", () => {
  it("编辑弹窗提交中重复点击仅发一次 update_item 且取消按钮禁用", async () => {
    const pending = deferred<void>();
    setupInvoke(mockExpenseTxs, {
      update_item: () => pending.promise,
    });
    const wrapper = mountView();
    await flushPromises();
    await findButton(wrapper, "编辑", { exact: true })!.trigger("click");
    await flushPromises();

    const modal = bodyQuery('[data-testid="item-edit-modal"]')!;
    const saveBtn = [...modal.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("保存"),
    )!;
    const cancelBtn = [...modal.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("取消"),
    )!;
    saveBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextTick();
    expect(cancelBtn.disabled).toBe(true);
    saveBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "update_item")).toHaveLength(1);

    pending.resolve();
    await flushPromises();
  });

  it("处置弹窗提交中重复点击仅发一次 dispose_item 且取消按钮禁用", async () => {
    const pending = deferred<void>();
    setupInvoke(mockExpenseTxs, {
      dispose_item: () => pending.promise,
    });
    const wrapper = mountView();
    await flushPromises();
    await findButton(wrapper, "处置", { exact: true })!.trigger("click");
    await flushPromises();

    const modal = bodyQuery('[data-testid="item-dispose-modal"]')!;
    const confirmBtn = modal.querySelector<HTMLButtonElement>(
      '[data-testid="item-dispose-confirm"]',
    )!;
    const cancelBtn = [...modal.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("取消"),
    )!;
    confirmBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextTick();
    expect(cancelBtn.disabled).toBe(true);
    confirmBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "dispose_item")).toHaveLength(1);

    pending.resolve();
    await flushPromises();
  });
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
    const wrapper = mountView();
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
    const wrapper = mountView();
    await flushPromises();

    const rows = wrapper.findAll("tr[data-item-id]");
    expect(rows).toHaveLength(1);
    expect(rows[0].classes()).toContain("item-row-focus");
  });

  it("无 focus：全部行无高亮（安全空转）", async () => {
    const wrapper = mountView();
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
    const wrapper = mountView();
    await flushPromises();

    mockRoute.query = { tab: "items", focus: "it-9" };
    await flushPromises();
    const highlighted = wrapper.findAll("tr.item-row-focus");
    expect(highlighted.length).toBe(1);
    expect(highlighted[0].attributes("data-item-id")).toBe("it-1");
  });
});

describe("ItemsView 移动档横向滚动下限与行操作收口（issue #849 / 高优先级 #7）", () => {
  it("桌面/平板横屏保留 950px 滚动下限；移动档与触控轴收口为 ≥48px 的「⋯」菜单", async () => {
    for (const width of [1024, 1280]) {
      setFakeMedia({ width, hover: "hover", pointer: "fine" });
      const wrapper = mountView();
      await flushPromises();
      const table = wrapper.findComponent(NDataTable);
      const columns = table.props("columns") as unknown as Array<{
        width?: number;
        minWidth?: number;
      }>;
      const fixedSum = columns.reduce((sum, c) => sum + Math.max(c.width ?? 0, c.minWidth ?? 0), 0);
      expect(fixedSum).toBeGreaterThanOrEqual(900);
      expect(table.props("scrollX")).toBe(fixedSum);
      wrapper.unmount();
    }

    setFakeMedia({ width: 400, hover: "none", pointer: "coarse" });
    const mobile = mountView();
    await flushPromises();
    const table = mobile.findComponent(NDataTable);
    const columns = table.props("columns") as unknown as Array<{
      width?: number;
      minWidth?: number;
    }>;
    const fixedSum = columns.reduce((sum, c) => sum + Math.max(c.width ?? 0, c.minWidth ?? 0), 0);
    expect(table.props("scrollX")).toBe(fixedSum);
    const menuBtn = mobile.find('[data-testid="row-menu-item-1"]');
    expect(menuBtn.exists()).toBe(true);
    expect((menuBtn.element as HTMLElement).style.minWidth).toBe("48px");
    expect((menuBtn.element as HTMLElement).style.minHeight).toBe("48px");
    expect(mobile.find("tbody .n-button--tiny-type").exists()).toBe(false);
    mobile.unmount();
  });
});

describe("ItemsView 列表排序（#2303）", () => {
  it("购买日期/总价/每日成本列头可排序", async () => {
    const wrapper = mountView();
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
    expect(modal.textContent).toContain("CNY（随关联交易确定）");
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

  it("编辑弹窗先开后补载：关联交易按 id 补载未返回时弹窗已打开且选择器 loading（#10）", async () => {
    setupInvoke(mockExpenseTxs, {
      get_transaction: () => new Promise(() => {}),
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

describe("ItemsView 中优先级修复（#8–#10, #12, #13, #15, #16）", () => {
  it("状态筛选带件数、名称搜索与已用天数排序；严守 ADR-0014 不做金额汇总", async () => {
    itemList = [
      mockItems[0],
      {
        ...mockItems[1],
        id: "item-d",
        name: "旧键盘",
        status: "disposed",
        disposal_date: "2026-05-01",
        used_days: 50,
      },
    ];
    const wrapper = mountView();
    await flushPromises();

    const filterGroup = wrapper.find('[data-testid="item-status-filter"]');
    expect(filterGroup.text()).toContain("全部 2");
    expect(filterGroup.text()).toContain("在用 1");
    expect(filterGroup.text()).toContain("已处置 1");

    const cols = wrapper.findComponent(NDataTable).props("columns") as Array<{
      key: string;
      align?: string;
      className?: string;
      ellipsis?: unknown;
      sorter?: unknown;
    }>;
    expect(cols.find((c) => c.key === "name")?.ellipsis).toEqual({ tooltip: true });
    expect(cols.find((c) => c.key === "total_cost_cents")?.align).toBe("right");
    expect(cols.find((c) => c.key === "total_cost_cents")?.className).toBe("tabular-nums");
    expect(cols.find((c) => c.key === "used_days")?.align).toBe("right");
    expect(typeof cols.find((c) => c.key === "used_days")?.sorter).toBe("function");
    expect(cols.find((c) => c.key === "per_day_cents")?.align).toBe("right");
    expect(wrapper.find(".n-tag").exists()).toBe(true);

    const radios = filterGroup.findAll('input[type="radio"]');
    await radios[2].setValue(true);
    await flushPromises();
    expect(wrapper.findAll("tbody tr")).toHaveLength(1);
    expect(wrapper.text()).toContain("旧键盘");

    await radios[0].setValue(true);
    await flushPromises();
    await wrapper.find('[data-testid="item-search"] input').setValue("手机");
    await flushPromises();
    expect(wrapper.findAll("tbody tr")).toHaveLength(1);
    expect(wrapper.text()).toContain("手机");
  });

  it("详情关联交易可点击跳转原交易（携带 focus query）", async () => {
    pushMock.mockClear();
    itemList = [{ ...mockItems[0], purchase_transaction_id: "tx-1" }];
    const wrapper = mountView();
    await flushPromises();
    await findButton(wrapper, "详情", { exact: true })!.trigger("click");
    await flushPromises();

    const linkBtn = bodyQuery('[data-testid="item-detail-linked-tx-link"]')!;
    expect(linkBtn).not.toBeNull();
    linkBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();
    expect(pushMock).toHaveBeenCalledWith({ name: "transactions", query: { focus: "tx-1" } });
  });

  it("baseCurrencyCode 复用 useAppStore().defaultCurrency，双错误同时保留带前缀语境（#15）", async () => {
    useAppStore().setDefaultCurrency("USD");
    itemList = [mockItems[1]];
    setupInvoke(mockExpenseTxs, {
      list_items: () => Promise.reject(new Error("列表挂了")),
      list_transactions: () => Promise.reject(new Error("交易挂了")),
      get_base_currency: () => Promise.reject(new Error("币种挂了")),
    });
    const wrapper = mountView();
    await flushPromises();

    const alertText = wrapper.find('[data-testid="items-error-alert"]').text();
    expect(alertText).toContain("物品列表加载失败");
    expect(alertText).toContain("列表挂了");
    expect(alertText).toContain("关联数据加载失败");
    expect(alertText).toContain("交易挂了");
    expect(alertText).toContain("币种挂了");
    useAppStore().setDefaultCurrency("CNY");
  });

  it("非 CNY 账本在 getBaseCurrency 失败时回退 useAppStore().defaultCurrency 渲染符号（#15）", async () => {
    useAppStore().setDefaultCurrency("USD");
    itemList = [{ ...mockItems[1], currency_code: "CNY" }];
    setupInvoke(mockExpenseTxs, {
      get_base_currency: () => Promise.reject(new Error("币种暂不可用")),
    });
    const wrapper = mountView();
    await flushPromises();
    await findButton(wrapper, "详情", { exact: true })!.trigger("click");
    await flushPromises();
    const text = bodyQuery('[data-testid="item-detail-modal"]')!.textContent ?? "";
    expect(text).toContain("USD");
    expect(text).toContain(formatAmount(890_000, usd));
    useAppStore().setDefaultCurrency("CNY");
  });

  it("JPY 非两位小数币种编辑回填与提交往返不被放大或缩小 100 倍（#16）", async () => {
    itemList = [
      {
        ...mockItems[0],
        id: "item-jpy",
        name: "日版主机",
        currency_code: "JPY",
        total_cost_cents: 59800,
        numerator_cents: 59800,
        residual_value_cents: 10000,
      },
    ];
    const wrapper = mountView();
    await flushPromises();

    await findButton(wrapper, "编辑", { exact: true })!.trigger("click");
    await flushPromises();
    const modal = bodyQuery('[data-testid="item-edit-modal"]')!;
    const costInput = modal.querySelector<HTMLInputElement>('input[placeholder="总成本（元）"]')!;
    expect(costInput.getAttribute("inputmode")).toBe("decimal");
    expect(costInput.value).toBe("59800");

    await new DOMWrapper(costInput).trigger("keyup.enter");
    await flushPromises();
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "update_item");
    expect(call).toBeTruthy();
    expect((call![1] as { input: ItemInput }).input.total_cost_cents).toBe(59800);
  });

  it("处置弹窗 JPY 残值回填与提交往返、未来日期与早于购买日禁用（#12 #16）", async () => {
    itemList = [
      {
        ...mockItems[0],
        id: "item-jpy-d",
        currency_code: "JPY",
        status: "disposed",
        purchase_date: "2025-02-01",
        disposal_date: "2025-03-01",
        residual_value_cents: 5000,
      },
    ];
    const wrapper = mountView();
    await flushPromises();
    await findButton(wrapper, "处置信息", { exact: true })!.trigger("click");
    await flushPromises();
    const modal = bodyQuery('[data-testid="item-dispose-modal"]')!;
    const residualInput = modal.querySelector<HTMLInputElement>(
      'input[placeholder="残值（元，可选）"]',
    )!;
    expect(residualInput.getAttribute("inputmode")).toBe("decimal");
    expect(residualInput.value).toBe("5000");

    const disposePicker = wrapper
      .findAllComponents(NDatePicker)
      .find((p) => p.props("formattedValue") === "2025-03-01")!;
    const isDisabled = disposePicker.props("isDateDisabled") as (ts: number) => boolean;
    expect(isDisabled(new Date(2025, 0, 31).getTime())).toBe(true);
    expect(isDisabled(new Date(2099, 0, 1).getTime())).toBe(true);

    await new DOMWrapper(residualInput).trigger("keyup.enter");
    await flushPromises();
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "dispose_item");
    expect(call).toBeTruthy();
    expect(
      (call![1] as { input: { residual_value_cents: number } }).input.residual_value_cents,
    ).toBe(5000);
  });
});

function isModalOpen(testid: string): boolean {
  const el = bodyQuery(`[data-testid="${testid}"]`);
  return el !== null && el.style.display !== "none";
}

function pressEsc() {
  document.dispatchEvent(
    new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true }),
  );
}

describe("ItemsView 低优先级修复（#17–#19）", () => {
  it("详情同币种隐藏本位币折算行，异币种显示（#18）", async () => {
    itemList = [
      { ...mockItems[0], id: "same-cur", name: "同币种手机", currency_code: "CNY" },
      { ...mockItems[1], id: "diff-cur", name: "异币种显示器", currency_code: "USD" },
    ];
    setupInvoke(mockExpenseTxs, { get_base_currency: { code: "CNY" } });
    const wrapper = mountView();
    await flushPromises();

    const detailButtons = wrapper.findAll("button").filter((b) => b.text() === "详情");
    await detailButtons[0].trigger("click");
    await flushPromises();
    expect(bodyQuery('[data-testid="item-detail-modal"]')!.textContent ?? "").not.toContain(
      "本位币折算",
    );

    pressEsc();
    await flushPromises();

    await detailButtons[1].trigger("click");
    await flushPromises();
    expect(bodyQuery('[data-testid="item-detail-modal"]')!.textContent ?? "").toContain(
      "本位币折算",
    );
  });

  it("store 更新后已打开的详情弹窗随之同步，物品被移除时自动关闭（#18）", async () => {
    itemList = [{ ...mockItems[0], id: "item-sync", name: "旧名称", note: "旧备注" }];
    const wrapper = mountView();
    await flushPromises();

    await findButton(wrapper, "详情", { exact: true })!.trigger("click");
    await flushPromises();
    expect(bodyQuery('[data-testid="item-detail-modal"]')!.textContent ?? "").toContain("旧名称");

    const store = useItemsStore();
    store.items = [{ ...store.items[0], name: "新名称", note: "新备注" }];
    await nextTick();
    await flushPromises();
    const updatedText = bodyQuery('[data-testid="item-detail-modal"]')!.textContent ?? "";
    expect(updatedText).toContain("新名称");
    expect(updatedText).toContain("新备注");
    expect(updatedText).not.toContain("旧名称");

    store.items = [];
    await nextTick();
    await flushPromises();
    expect(isModalOpen("item-detail-modal")).toBe(false);
  });

  it("状态筛选 NRadioGroup 具备 name 与 aria-label（#19）", async () => {
    const wrapper = mountView();
    await flushPromises();
    const group = wrapper.find('[data-testid="item-status-filter"]');
    expect(group.exists()).toBe(true);
    expect(group.attributes("aria-label")).toBe("物品状态筛选");
    expect(group.find('input[type="radio"]').attributes("name")).toBe("item-status-filter");
  });

  it("编辑弹窗脏表单 ESC 弹丢弃确认：取消保留、确认关闭；干净表单直接关闭（#19）", async () => {
    const wrapper = mountView();
    await flushPromises();

    await findButton(wrapper, "编辑", { exact: true })!.trigger("click");
    await flushPromises();
    pressEsc();
    await flushPromises();
    expect(dialogText()).toBe("");
    expect(isModalOpen("item-edit-modal")).toBe(false);

    await findButton(wrapper, "编辑", { exact: true })!.trigger("click");
    await flushPromises();
    const nameInput = bodyQuery('[data-testid="item-edit-modal"]')!.querySelector<HTMLInputElement>(
      'input[placeholder="物品名称"]',
    )!;
    await new DOMWrapper(nameInput).setValue("改过的手机");
    pressEsc();
    await flushPromises();
    expect(dialogText()).toContain("放弃未保存的修改");
    expect(isModalOpen("item-edit-modal")).toBe(true);

    await clickDialogButton("继续编辑");
    await flushPromises();
    expect(isModalOpen("item-edit-modal")).toBe(true);
    expect(nameInput.value).toBe("改过的手机");

    pressEsc();
    await flushPromises();
    await clickDialogButton("放弃修改并返回");
    await flushPromises();
    expect(isModalOpen("item-edit-modal")).toBe(false);
  });

  it("编辑弹窗提交成功直接关闭不弹确认，提交中按 ESC 不弹确认也不关闭（#19）", async () => {
    const gate = deferred<null>();
    setupInvoke(mockExpenseTxs, {
      update_item: (args?: Record<string, unknown>) => {
        const { id, input } = args as { id: string; input: { name: string } };
        itemList = itemList.map((it) => (it.id === id ? { ...it, ...input } : it));
        return gate.promise;
      },
    });
    const wrapper = mountView();
    await flushPromises();

    await findButton(wrapper, "编辑", { exact: true })!.trigger("click");
    await flushPromises();
    const modal = bodyQuery('[data-testid="item-edit-modal"]')!;
    const nameInput = modal.querySelector<HTMLInputElement>('input[placeholder="物品名称"]')!;
    await new DOMWrapper(nameInput).setValue("保存中手机");
    await new DOMWrapper(nameInput).trigger("keyup.enter");
    await flushPromises();

    pressEsc();
    await flushPromises();
    expect(dialogText()).toBe("");
    expect(isModalOpen("item-edit-modal")).toBe(true);

    gate.resolve(null);
    await flushPromises();
    expect(dialogText()).toBe("");
    expect(isModalOpen("item-edit-modal")).toBe(false);
  });
});
