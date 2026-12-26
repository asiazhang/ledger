import {
  merchantDb,
  makeTxn,
  mountView,
  listCalls,
  lastListFilter,
  tablePagination,
  bodyRows,
  deleteCalls,
  createCalls,
  openMenuOnRow,
  rowMenu,
  rowMenuKeys,
  selectRowMenu,
  setTxnDb,
  setMerchantDb,
  pushMock,
  SHELL_DEFAULTS,
  SHELL_OVERRIDES,
} from "./common";
import {
  mockInvoke,
  wireInvokeSeam,
  type InvokeSeamDispatcher,
} from "@ledger/test-support/invoke-mock";
import {
  clickDialogButton,
  dialogText,
  pressReleaseOnDialogMask,
  visibleModalText,
} from "@ledger/test-support/dom";
import { describe, it, expect, beforeEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { NDataTable, NPopconfirm, NSelect, NModal, NInput } from "naive-ui";
import ExpenseIncomeForm from "@/transaction/ExpenseIncomeForm.vue";
import TransferForm from "@/transaction/TransferForm.vue";
import RefundForm from "@/transaction/RefundForm.vue";
import AddItemForm from "@/item/AddItemForm.vue";
import InfoTip from "@/components/InfoTip.vue";
import { useReferenceStore } from "@/stores/reference";
import { formatAmount } from "@ledger/money";
import { messageApi } from "@ledger/test-support/message-mock";
import { refCurrencies } from "@ledger/test-support/reference-stubs";
import type { Transaction } from "@ledger/types";

const cny = refCurrencies[0];

describe("TransactionsView 行右键菜单（issue #151）", () => {
  const menuDb: Transaction[] = [
    makeTxn(1, "acc-1", { kind: "expense", amount_cents: 3000, note: "咖啡" }),
    makeTxn(2, "acc-1", { kind: "income", amount_cents: 5000 }),
    makeTxn(3, "acc-2", { kind: "transfer", to_account_id: "acc-1" }),
  ];

  beforeEach(() => {
    setTxnDb([...menuDb]);
  });

  it("行操作提示收进工具栏帮助气泡，不再列表上方常驻占行（#2499）", async () => {
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="transactions-row-hint"]').exists()).toBe(false);
    const tip = wrapper.findComponent(InfoTip);
    expect(tip.exists()).toBe(true);
    expect(tip.props("text")).toContain("右键");
    expect(tip.props("text")).toContain("退款");
    expect(wrapper.find('[data-testid="transactions-row-hint-info"]').exists()).toBe(true);
  });

  it("expense 行右键出现「编辑」「退款」「加入物品」菜单项，非 expense 可编辑行首项「编辑」（issue #178）", async () => {
    const wrapper = await mountView();
    await openMenuOnRow(wrapper, 0);
    expect(rowMenu(wrapper).props("show")).toBe(true);
    expect(rowMenuKeys(wrapper)).toEqual([
      "edit",
      "duplicate",
      "refund",
      "add-item",
      "menu-divider",
      "delete",
    ]);
    await openMenuOnRow(wrapper, 1);
    expect(rowMenuKeys(wrapper)).toEqual(["edit", "duplicate", "menu-divider", "delete"]);
    await openMenuOnRow(wrapper, 2);
    expect(rowMenuKeys(wrapper)).toEqual(["edit", "duplicate", "menu-divider", "delete"]);
  });

  it("refund 行右键仅「删除」（编辑本期边界外，issue #178）", async () => {
    setTxnDb([makeTxn(1, "acc-1", { kind: "refund", refund_of_transaction_id: "txn-000" })]);
    const wrapper = await mountView();
    await openMenuOnRow(wrapper, 0);
    expect(rowMenuKeys(wrapper)).toEqual(["delete"]);
  });

  it("交易行「⋯」常显（ADR-0088 决策 6 / issue #843）：操作列末位，每行一枚「⋯」", async () => {
    const wrapper = await mountView();
    const cols = wrapper.findComponent(NDataTable).props("columns") as Array<{ key?: string }>;
    expect(cols[cols.length - 1].key).toBe("actions");
    expect(wrapper.findAll(".row-actions-btn")).toHaveLength(3);
    expect(wrapper.findAllComponents(NPopconfirm)).toHaveLength(0);
  });

  it("点「⋯」打开的菜单项集合与右键一致（同一行菜单编排工厂 open 入口）", async () => {
    const wrapper = await mountView();
    await openMenuOnRow(wrapper, 0);
    expect(rowMenuKeys(wrapper)).toEqual([
      "edit",
      "duplicate",
      "refund",
      "add-item",
      "menu-divider",
      "delete",
    ]);
    await wrapper.findAll(".row-actions-btn")[0].trigger("click");
    await flushPromises();
    expect(rowMenu(wrapper).props("show")).toBe(true);
    expect(rowMenuKeys(wrapper)).toEqual([
      "edit",
      "duplicate",
      "refund",
      "add-item",
      "menu-divider",
      "delete",
    ]);
    await openMenuOnRow(wrapper, 1);
    const rightClickKeys = rowMenuKeys(wrapper);
    await wrapper.findAll(".row-actions-btn")[1].trigger("click");
    await flushPromises();
    expect(rowMenuKeys(wrapper)).toEqual(rightClickKeys);
  });

  it("「⋯」选中的动作与右键同一分派：点删除弹二次确认（issue #151）", async () => {
    const wrapper = await mountView();
    await wrapper.findAll(".row-actions-btn")[0].trigger("click");
    await flushPromises();
    await selectRowMenu(wrapper, "delete");
    expect(dialogText()).toContain("删除后不可恢复");
  });

  it("交易列表展示商户列：商户名来自参考数据 merchantMap（issue #189）", async () => {
    setTxnDb([makeTxn(1, "acc-1", { merchant_id: "mch-1" })]);
    const wrapper = await mountView();
    const cols = wrapper.findComponent(NDataTable).props("columns") as Array<{ title?: string }>;
    expect(cols.some((c) => c.title === "商户")).toBe(true);
    expect(bodyRows(wrapper)[0].text()).toContain("京东");
  });

  it("无商户的交易商户列不渲染商户名（issue #189）", async () => {
    setTxnDb([makeTxn(1, "acc-1")]);
    const wrapper = await mountView();
    expect(bodyRows(wrapper)[0].text()).not.toContain("京东");
    expect(wrapper.findAll('button[data-tx-action="merchant-drill"]').length).toBe(0);
  });

  it("软删商户后历史交易照常显示商户名（后端含软删列表，issue #189/#191）", async () => {
    setTxnDb([makeTxn(1, "acc-1", { merchant_id: "mch-1" })]);
    const wrapper = await mountView();
    expect(bodyRows(wrapper)[0].text()).toContain("京东");

    setMerchantDb([{ ...merchantDb[0], is_deleted: true }]);
    await useReferenceStore().refresh();
    await flushPromises();
    expect(bodyRows(wrapper)[0].text()).toContain("京东");
  });

  it("商户列可点击下钻：跳转 /transactions?merchant=<id>（issue #191，#2189 起委托分发）", async () => {
    setTxnDb([makeTxn(1, "acc-1", { merchant_id: "mch-1" })]);
    const wrapper = await mountView();
    const link = wrapper.findAll('button[data-tx-action="merchant-drill"]')[0];
    expect(link.exists()).toBe(true);
    expect(link.text().trim()).toBe("京东");
    expect(link.attributes("title")).toBe("查看该商户的交易");
    await link.trigger("click");
    expect(pushMock).toHaveBeenLastCalledWith({
      name: "transactions",
      query: { merchant: "mch-1" },
    });
  });

  it("删除确认框点遮罩不关闭（issue #252）：确认/取消须显式点击", async () => {
    const wrapper = await mountView();
    await openMenuOnRow(wrapper, 0);
    await selectRowMenu(wrapper, "delete");
    expect(dialogText()).toContain("删除后不可恢复");
    await pressReleaseOnDialogMask();
    expect(dialogText()).toContain("删除后不可恢复");
    expect(deleteCalls()).toHaveLength(0);
    await clickDialogButton("取消");
    await flushPromises();
    expect(deleteCalls()).toHaveLength(0);
  });

  it("任意行右键「删除」→ 二次确认后才删除；取消不删", async () => {
    const wrapper = await mountView();
    await openMenuOnRow(wrapper, 0);
    await selectRowMenu(wrapper, "delete");
    expect(dialogText()).toContain("删除后不可恢复");
    await clickDialogButton("取消");
    await flushPromises();
    expect(deleteCalls()).toHaveLength(0);
    await openMenuOnRow(wrapper, 0);
    await selectRowMenu(wrapper, "delete");
    await clickDialogButton("删除");
    await flushPromises();
    expect(deleteCalls()).toHaveLength(1);
    expect(deleteCalls()[0][1]).toMatchObject({ id: "txn-001" });
    expect(wrapper.text()).toContain("共 2 条");
    await openMenuOnRow(wrapper, 0);
    await selectRowMenu(wrapper, "delete");
    await clickDialogButton("删除");
    await flushPromises();
    expect(deleteCalls()).toHaveLength(2);
  });

  it("删除确认与成功 toast 带入该行日期+金额+分类（issue #2300）", async () => {
    setTxnDb([
      makeTxn(1, "acc-1", {
        kind: "expense",
        amount_cents: 3000,
        amount_native_cents: 3000,
        date: "2026-01-05",
        category_id: "cat-1",
      }),
    ]);
    const wrapper = await mountView();
    await openMenuOnRow(wrapper, 0);
    await selectRowMenu(wrapper, "delete");
    const info = formatAmount(3000, cny);
    expect(dialogText()).toContain("2026-01-05");
    expect(dialogText()).toContain(info);
    expect(dialogText()).toContain("餐饮");
    expect(dialogText()).toContain("删除后不可恢复");
    await clickDialogButton("删除");
    await flushPromises();
    expect(deleteCalls()).toHaveLength(1);
    const successTexts = messageApi.success.mock.calls.map((c) => String(c[0]));
    expect(
      successTexts.some((t) => t.includes("2026-01-05") && t.includes(info) && t.includes("餐饮")),
    ).toBe(true);
  });

  function refundModal(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAllComponents(NModal).find((m) => m.props("title") === "退款")!;
  }

  it("右键退款：无需选择原交易，展示只读信息并锁定账户/币种，金额默认原交易金额", async () => {
    const wrapper = await mountView();
    await openMenuOnRow(wrapper, 0);
    await selectRowMenu(wrapper, "refund");
    const modal = refundModal(wrapper);
    expect(modal.props("show")).toBe(true);
    const form = wrapper.findComponent(RefundForm);
    expect(form.exists()).toBe(true);
    expect(visibleModalText()).toContain("2026-01-01");
    expect(visibleModalText()).toContain(formatAmount(3000, cny));
    expect(visibleModalText()).toContain("现金");
    expect((form.find('input[placeholder="退款金额"]').element as HTMLInputElement).value).toBe(
      "30",
    );
    const lockedSelects = form.findAllComponents(NSelect);
    expect(lockedSelects.length).toBe(2);
    expect(lockedSelects.every((s) => s.props("disabled"))).toBe(true);
  });

  it("右键退款提交：走 kind=refund 写路径并关联原交易，弹窗关闭回到第 1 页", async () => {
    const wrapper = await mountView();
    await openMenuOnRow(wrapper, 0);
    await selectRowMenu(wrapper, "refund");
    const form = wrapper.findComponent(RefundForm);
    form.find('input[placeholder="退款金额"]').setValue("12");
    await flushPromises();
    const base = mockInvoke.getMockImplementation()!;
    mockInvoke.mockImplementationOnce((cmd: string, args?: Record<string, unknown>) =>
      cmd === "create_transaction" ? Promise.resolve("refund-id") : base(cmd, args),
    );
    await form
      .findAll("button")
      .find((b) => b.text().includes("记退款"))!
      .trigger("click");
    await flushPromises();
    expect(createCalls()).toHaveLength(1);
    const [, args] = createCalls()[0] as [string, { input: Record<string, unknown> }];
    expect(args.input).toMatchObject({
      kind: "refund",
      amount_cents: 1200,
      refund_of_transaction_id: "txn-001",
      currency_code: "CNY",
      account_id: "acc-1",
    });
    expect(refundModal(wrapper).props("show")).toBe(false);
    expect(lastListFilter()).toMatchObject({ page: 1 });
  });

  it("同一 expense 可再次右键发起退款（部分退款语义，不阻断）", async () => {
    const wrapper = await mountView();
    for (let round = 0; round < 2; round++) {
      await openMenuOnRow(wrapper, 0);
      await selectRowMenu(wrapper, "refund");
      const form = wrapper.findComponent(RefundForm);
      expect(form.exists()).toBe(true);
      const base = mockInvoke.getMockImplementation()!;
      mockInvoke.mockImplementationOnce((cmd: string, args?: Record<string, unknown>) =>
        cmd === "create_transaction" ? Promise.resolve(`refund-${round}`) : base(cmd, args),
      );
      await form
        .findAll("button")
        .find((b) => b.text().includes("记退款"))!
        .trigger("click");
      await flushPromises();
      expect(refundModal(wrapper).props("show")).toBe(false);
    }
    expect(createCalls()).toHaveLength(2);
    for (const [, args] of createCalls() as Array<[string, { input: Record<string, unknown> }]>) {
      expect(args.input).toMatchObject({ kind: "refund", refund_of_transaction_id: "txn-001" });
    }
  });
});

describe("TransactionsView 行右键「编辑」（issue #178）", () => {
  const menuDb: Transaction[] = [
    makeTxn(1, "acc-1", { kind: "expense", amount_cents: 3000, note: "咖啡", date: "2026-01-05" }),
    makeTxn(2, "acc-1", { kind: "income", amount_cents: 5000, note: "工资", date: "2026-01-06" }),
    makeTxn(3, "acc-2", {
      kind: "transfer",
      amount_cents: 8800,
      to_account_id: "acc-1",
      note: "转账备注",
    }),
  ];

  beforeEach(() => {
    setTxnDb([...menuDb]);
  });

  function updateCalls() {
    return mockInvoke.mock.calls.filter(([cmd]) => cmd === "update_transaction");
  }

  function editModal(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAllComponents(NModal).find((m) => m.props("title") === "编辑交易")!;
  }

  async function openEditModal(wrapper: ReturnType<typeof mount>, index = 0) {
    await openMenuOnRow(wrapper, index);
    await selectRowMenu(wrapper, "edit");
  }

  it("右键编辑：弹窗打开，表单回填全部业务字段，按钮文案为「保存修改」", async () => {
    const wrapper = await mountView();
    await openEditModal(wrapper, 0);
    expect(editModal(wrapper).props("show")).toBe(true);
    const form = wrapper.findComponent(ExpenseIncomeForm);
    expect(form.props("kind")).toBe("expense");
    expect(form.props("editing")).toMatchObject({ id: "txn-001" });
    expect(form.getComponent(NInput).props("value")).toBe("30");
    expect(form.text()).toContain("保存修改");
    const inputs = form.findAllComponents(NInput);
    expect(inputs[inputs.length - 1].props("value")).toBe("咖啡");
    expect(wrapper.findAllComponents(ExpenseIncomeForm)).toHaveLength(1);
    expect(wrapper.findAllComponents(TransferForm)).toHaveLength(0);
  });

  it.each([
    ["income", ExpenseIncomeForm, "txn-002"],
    ["transfer", TransferForm, "txn-003"],
  ] as const)("%s 行编辑：按 kind 分派到对应表单", async (kind, formComponent, expectedId) => {
    const wrapper = await mountView();
    await openEditModal(wrapper, kind === "income" ? 1 : 2);
    const form = wrapper.findComponent(formComponent);
    expect(form.exists()).toBe(true);
    expect(form.props("editing")).toMatchObject({ id: expectedId });
  });

  it("编辑提交：走 update_transaction（id + 全字段载荷），弹窗关闭且刷新保持当前页", async () => {
    const wrapper = await mountView();
    await openEditModal(wrapper, 0);
    const form = wrapper.findComponent(ExpenseIncomeForm);
    form.getComponent(NInput).vm.$emit("update:value", "45");
    await flushPromises();
    const base = mockInvoke.getMockImplementation()!;
    mockInvoke.mockImplementationOnce((cmd: string, args?: Record<string, unknown>) =>
      cmd === "update_transaction" ? Promise.resolve() : base(cmd, args),
    );
    await form
      .findAll("button")
      .find((b) => b.text().includes("保存修改"))!
      .trigger("click");
    await flushPromises();
    expect(updateCalls()).toHaveLength(1);
    const [, { id, input }] = updateCalls()[0] as unknown as [
      string,
      { id: string; input: Record<string, unknown> },
    ];
    expect(id).toBe("txn-001");
    expect(input).toMatchObject({
      kind: "expense",
      amount_cents: 4500,
      currency_code: "CNY",
      account_id: "acc-1",
      note: "咖啡",
      date: "2026-01-05",
    });
    expect(input.idempotency_key).toBeUndefined();
    expect(editModal(wrapper).props("show")).toBe(false);
    expect(listCalls().length).toBeGreaterThanOrEqual(2);
  });

  it("编辑提交失败：弹窗不关闭（明确错误由表单提示）", async () => {
    const wrapper = await mountView();
    await openEditModal(wrapper, 0);
    const form = wrapper.findComponent(ExpenseIncomeForm);
    const base = mockInvoke.getMockImplementation()!;
    mockInvoke.mockImplementationOnce((cmd: string, args?: Record<string, unknown>) =>
      cmd === "update_transaction" ? Promise.reject(new Error("账户不存在")) : base(cmd, args),
    );
    await form
      .findAll("button")
      .find((b) => b.text().includes("保存修改"))!
      .trigger("click");
    await flushPromises();
    expect(editModal(wrapper).props("show")).toBe(true);
    expect(updateCalls()).toHaveLength(1);
  });

  it("编辑提交成功后刷新保持当前页与筛选（不重置回第 1 页）", async () => {
    setTxnDb(Array.from({ length: 45 }, (_, i) => makeTxn(i + 1, i % 2 === 0 ? "acc-2" : "acc-1")));
    const wrapper = await mountView();
    tablePagination(wrapper).onChange(2);
    await flushPromises();
    await openEditModal(wrapper, 0);
    const form = wrapper.findComponent(ExpenseIncomeForm);
    const base = mockInvoke.getMockImplementation()!;
    mockInvoke.mockImplementationOnce((cmd: string, args?: Record<string, unknown>) =>
      cmd === "update_transaction" ? Promise.resolve() : base(cmd, args),
    );
    await form
      .findAll("button")
      .find((b) => b.text().includes("保存修改"))!
      .trigger("click");
    await flushPromises();
    expect(lastListFilter()).toMatchObject({ page: 2 });
  });
});

describe("TransactionsView 行右键「加入物品」（issue #119）", () => {
  const menuDb: Transaction[] = [
    makeTxn(1, "acc-1", { kind: "expense", amount_cents: 3000, note: "咖啡" }),
    makeTxn(2, "acc-1", { kind: "income", amount_cents: 5000 }),
  ];

  let itemList: unknown[] = [];

  let base: InvokeSeamDispatcher;

  beforeEach(() => {
    setTxnDb([...menuDb]);
    itemList = [];
    base = wireInvokeSeam({
      defaults: SHELL_DEFAULTS,
      overrides: {
        ...SHELL_OVERRIDES,
        list_items: () => itemList,
        create_item: () => Promise.resolve("item-new"),
      },
    });
  });

  async function openAddItemModal(wrapper: ReturnType<typeof mount>) {
    await openMenuOnRow(wrapper, 0);
    await selectRowMenu(wrapper, "add-item");
  }

  function addItemModal(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAllComponents(NModal).find((m) => m.props("title") === "加入物品")!;
  }

  it("expense 行未建物品：加入物品菜单项可用，选中后弹出确认弹窗", async () => {
    const wrapper = await mountView();
    await openMenuOnRow(wrapper, 0);
    const options = rowMenu(wrapper).props("options") as Array<{
      key?: string;
      disabled?: boolean;
    }>;
    expect(options.find((o) => o.key === "add-item")).toMatchObject({ disabled: false });
    await selectRowMenu(wrapper, "add-item");
    expect(addItemModal(wrapper).props("show")).toBe(true);
    const form = wrapper.findComponent(AddItemForm);
    expect(form.exists()).toBe(true);
    expect(form.props("transaction")).toMatchObject({ id: "txn-001" });
    await openMenuOnRow(wrapper, 1);
    expect(rowMenuKeys(wrapper)).toEqual(["edit", "duplicate", "menu-divider", "delete"]);
  });

  it("该交易已建物品（溯源指针比对）：加入物品菜单项置灰", async () => {
    itemList = [
      { id: "item-1", purchase_transaction_id: "txn-001" },
      { id: "item-2", purchase_transaction_id: null },
    ];
    const wrapper = await mountView();
    await openMenuOnRow(wrapper, 0);
    const options = rowMenu(wrapper).props("options") as Array<{
      key?: string;
      disabled?: boolean;
    }>;
    expect(options.find((o) => o.key === "add-item")).toMatchObject({ disabled: true });
  });

  it("确认创建：create_item 携带溯源必填入参，弹窗关闭；物品列表经 ledger:changed 自动重拉", async () => {
    const wrapper = await mountView();
    await openAddItemModal(wrapper);
    const form = wrapper.findComponent(AddItemForm);
    form.find('input[placeholder="默认取交易备注，可微调"]').setValue("手冲壶");
    await form.find('button[data-testid="add-item-confirm"]').trigger("click");
    await flushPromises();
    const calls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_item");
    expect(calls).toHaveLength(1);
    const [, args] = calls[0] as [string, { input: Record<string, unknown> }];
    expect(args.input).toEqual({
      name: "手冲壶",
      purchase_date: "2026-01-01",
      total_cost_cents: 3000,
      currency_code: "CNY",
      note: null,
      purchase_transaction_id: "txn-001",
    });
    expect(addItemModal(wrapper).props("show")).toBe(false);
  });

  it("后端校验失败（重复创建）：弹窗保持打开，错误后不 emit created", async () => {
    const wrapper = await mountView();
    await openAddItemModal(wrapper);
    mockInvoke.mockImplementationOnce((cmd: string, args?: Record<string, unknown>) =>
      cmd === "create_item"
        ? Promise.reject(new Error("该购买交易已创建过物品，不能重复创建（溯源唯一）: txn-001"))
        : base(cmd, args),
    );
    const form = wrapper.findComponent(AddItemForm);
    await form.find('button[data-testid="add-item-confirm"]').trigger("click");
    await flushPromises();
    expect(wrapper.findComponent(AddItemForm).emitted("created")).toBeUndefined();
    expect(addItemModal(wrapper).props("show")).toBe(true);
  });
});
