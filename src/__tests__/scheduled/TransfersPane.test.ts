import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { NDataTable, NForm, NModal, NSelect, NTag } from "naive-ui";
import { dayOffsetStr, todayStr } from "@ledger/utils/date";
import { H_OVERFLOW_HOST_CLASS } from "@/components/h-scroll-hint.css.ts";
import TransfersPane from "@/scheduled/TransfersPane.vue";
import { findInputByTestId as findInput } from "@ledger/test-support/dom";
import { mountFlushed } from "@ledger/test-support/mount";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { makeOccurrence, makeTransferPlan } from "../factories";
import { formatAmount } from "@ledger/money";
import type {
  Account,
  Currency,
  ScheduledStatus,
  ScheduledTransactionDetail,
  ScheduledTransactionOccurrence,
  ScheduledTransactionWithExt,
} from "@ledger/types";
import { componentVm } from "@ledger/test-support/component-vm";

const mockCurrencies: Currency[] = [
  { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
  { code: "USD", name: "美元", symbol: "$", decimal_places: 2 },
];

const cny = mockCurrencies[0];

const mockAccounts: Account[] = [
  makeAccount("acc-cny1", "招商银行", "CNY"),
  makeAccount("acc-cny2", "支付宝", "CNY"),
  makeAccount("acc-usd", "美券商", "USD"),
];

function makeAccount(id: string, name: string, currency_code: string): Account {
  return {
    id,
    name,
    type: "cash",
    currency_code,
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    is_hidden: false,
    is_archived: false,
  };
}

function makeDetail(
  plan: ScheduledTransactionWithExt,
  pending_occurrences: ScheduledTransactionOccurrence[],
): ScheduledTransactionDetail {
  return {
    core: plan.core,
    extension: {
      scheduled_transaction_id: plan.core.id,
      to_account_id: plan.to_account_id ?? "",
      total_occurrences: plan.total_occurrences,
    },
    pending_occurrences,
    completed_occurrences: 0,
    completed_amount_cents: 0,
    occurrences: pending_occurrences,
  };
}

let mockPlans: ScheduledTransactionWithExt[] = [];
const mockDetails = new Map<string, ScheduledTransactionDetail>();
let failCreate = false;

function mountView() {
  return mountFlushed(TransfersPane);
}

beforeEach(async () => {
  mockPlans = [];
  mockDetails.clear();
  failCreate = false;
  const seam = wireInvokeSeam({
    defaults: {
      list_currencies: mockCurrencies,
      list_accounts: mockAccounts,
    },
    overrides: {
      list_scheduled_transactions: () => mockPlans,
      get_scheduled_transaction_detail: (args) => {
        const detail = mockDetails.get(String(args?.id));
        return detail ? Promise.resolve(detail) : Promise.reject(new Error("无此计划详情"));
      },
      create_scheduled_transaction: (args) => {
        if (failCreate) {
          return Promise.reject(new Error("转出账户与转入账户币种不一致，定时转账不支持跨币种"));
        }
        const input = args?.input as {
          kind: string;
          note: string | null;
          to_account_id: string | null;
          total_occurrences: number | null;
        };
        const id = `new-transfer-${input.note ?? ""}`;
        const plan = makeTransferPlan(
          { id, note: input.note ?? null },
          input.to_account_id,
          input.total_occurrences ?? null,
        );
        mockPlans = [...mockPlans, plan];
        mockDetails.set(id, makeDetail(plan, []));
        return id;
      },
      update_scheduled_transaction_status: (args) => {
        const { id, new_status } = args as { id: string; new_status: ScheduledStatus };
        mockPlans = mockPlans.map((p) =>
          p.core.id === id ? { ...p, core: { ...p.core, status: new_status } } : p,
        );
        const detail = mockDetails.get(id);
        if (detail) {
          mockDetails.set(id, { ...detail, core: { ...detail.core, status: new_status } });
        }
      },
    },
    refreshReferenceStores: true,
  });
  await seam.ready;
});

describe("TransfersPane 清单渲染冒烟（编排用例见 useScheduledPlanList.test.ts）", () => {
  it("只展示定时转账计划，订阅 / 分期不出现", async () => {
    const transfer = makeTransferPlan({ id: "t1", note: "月度储蓄" }, "acc-cny2");
    mockPlans = [
      transfer,
      makeTransferPlan({ id: "s1", note: "某订阅", kind: "subscription" }, null),
      makeTransferPlan({ id: "i1", note: "某分期", kind: "installment" }, null),
    ];
    mockDetails.set("t1", makeDetail(transfer, []));
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("月度储蓄");
    expect(wrapper.text()).not.toContain("某订阅");
    expect(wrapper.text()).not.toContain("某分期");
  });

  it("清单展示转出→转入账户、金额、周期与下期转账日期", async () => {
    const transfer = makeTransferPlan(
      { id: "t1", note: "月度储蓄", amount_cents: 50000, recurrence_interval: 2 },
      "acc-cny2",
    );
    mockPlans = [transfer];
    mockDetails.set(
      "t1",
      makeDetail(transfer, [
        makeOccurrence({ id: "o2", scheduled_date: "2026-04-01" }),
        makeOccurrence({ id: "o1", scheduled_date: "2026-03-01" }),
      ]),
    );
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("招商银行");
    expect(wrapper.text()).toContain("支付宝");
    expect(wrapper.text()).toContain(formatAmount(50000, cny));
    expect(wrapper.text()).toContain("每2月");
    const cell = wrapper.find('[data-testid="next-transfer-t1"]');
    expect(cell.text()).toContain("2026-03-01");
    expect(cell.text()).not.toContain("2026-04-01");
  });

  it("状态过滤按钮接线：completed 行经「已完成」过滤可见", async () => {
    const done = makeTransferPlan(
      { id: "d1", note: "一次性转账", status: "completed" },
      "acc-cny2",
    );
    const active = makeTransferPlan({ id: "a1", note: "循环转账" }, "acc-cny2");
    mockPlans = [done, active];
    mockDetails.set("d1", makeDetail(done, []));
    mockDetails.set("a1", makeDetail(active, []));
    const wrapper = await mountView();
    expect(wrapper.text()).not.toContain("一次性转账");
    await wrapper.find('[data-testid="filter-completed"]').trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("一次性转账");
    expect(wrapper.text()).not.toContain("循环转账");
  });
});

describe("TransfersPane 操作列渲染与确认交互（可用性矩阵与状态机见模块测试）", () => {
  it("active 行点「暂停」发出状态命令（交互冒烟：描述符 → 按钮 onClick 接线）", async () => {
    const plan = makeTransferPlan({ id: "a1" }, "acc-cny2");
    mockPlans = [plan];
    mockDetails.set("a1", makeDetail(plan, []));
    const wrapper = await mountView();
    await wrapper.find('[data-testid="op-pause-a1"]').trigger("click");
    await flushPromises();
    expect(document.body.querySelector(".n-popconfirm")?.textContent).toContain("可随时恢复");
    (
      document.body.querySelector(".n-popconfirm .n-button--primary-type") as HTMLButtonElement
    ).click();
    await flushPromises();
    expect(
      mockInvoke.mock.calls.some(
        ([cmd, args]) =>
          cmd === "update_scheduled_transaction_status" &&
          (args as { input: { new_status: string } }).input.new_status === "paused",
      ),
    ).toBe(true);
  });

  it("已完成 / 已取消的转账不再提供状态操作", async () => {
    const done = makeTransferPlan({ id: "d1", status: "completed" }, "acc-cny2");
    mockPlans = [done];
    mockDetails.set("d1", makeDetail(done, []));
    const wrapper = await mountView();
    await wrapper.find('[data-testid="filter-completed"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="op-pause-d1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="op-resume-d1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="op-cancel-d1"]').exists()).toBe(false);
  });

  it("取消需二次确认（AppPopconfirm），确认后走状态命令", async () => {
    const plan = makeTransferPlan({ id: "a1" }, "acc-cny2");
    mockPlans = [plan];
    mockDetails.set("a1", makeDetail(plan, []));
    const wrapper = await mountView();
    await wrapper.find('[data-testid="op-cancel-a1"]').trigger("click");
    await flushPromises();
    const positive = document.body.querySelector(".n-popconfirm .n-button--primary-type");
    expect(positive).not.toBeNull();
    (positive as HTMLButtonElement).click();
    await flushPromises();
    expect(
      mockInvoke.mock.calls.some(
        ([cmd, args]) =>
          cmd === "update_scheduled_transaction_status" &&
          (args as { input: { new_status: string } }).input.new_status === "cancelled",
      ),
    ).toBe(true);
  });
});

describe("TransfersPane 新建定时转账（转账形态真差异，issue #203）", () => {
  async function openCreateModal(wrapper: ReturnType<typeof mount>) {
    await wrapper.find('[data-testid="transfer-create-open"]').trigger("click");
    await flushPromises();
  }

  function accountSelect(wrapper: ReturnType<typeof mount>, testid: string) {
    return wrapper.findComponent(`[data-testid="${testid}"]`).findComponent(NSelect);
  }

  it("点击「新建转账」打开模态对话框", async () => {
    const wrapper = await mountView();
    const modal = wrapper.findComponent(NModal);
    expect(modal.props("show")).toBe(false);
    await openCreateModal(wrapper);
    expect(modal.props("show")).toBe(true);
  });

  it("新建表单周期下拉统一为「每天/每周/每月/每年」（#309 显式可见变化，单源选项表）", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    const recurrenceSelect = wrapper
      .findComponent('[data-testid="transfer-recurrence"]')
      .findComponent(NSelect);
    expect(recurrenceSelect.props("options")).toEqual([
      { label: "每天", value: "daily" },
      { label: "每周", value: "weekly" },
      { label: "每月", value: "monthly" },
      { label: "每年", value: "yearly" },
    ]);
  });

  it("转入账户候选按转出账户币种过滤（Vitest 验收项）", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    const toSelect = accountSelect(wrapper, "transfer-to-account");
    expect((toSelect.props("options") as { value: string }[]).map((o) => o.value)).toEqual([
      "acc-cny1",
      "acc-cny2",
      "acc-usd",
    ]);
    accountSelect(wrapper, "transfer-from-account").vm.$emit("update:value", "acc-cny1");
    await flushPromises();
    expect((toSelect.props("options") as { value: string }[]).map((o) => o.value)).toEqual([
      "acc-cny2",
    ]);
    accountSelect(wrapper, "transfer-from-account").vm.$emit("update:value", "acc-usd");
    await flushPromises();
    expect((toSelect.props("options") as { value: string }[]).map((o) => o.value)).toEqual([]);
  });

  it("切换转出账户后清空币种不再匹配的转入账户选中", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    accountSelect(wrapper, "transfer-from-account").vm.$emit("update:value", "acc-cny1");
    await flushPromises();
    accountSelect(wrapper, "transfer-to-account").vm.$emit("update:value", "acc-cny2");
    await flushPromises();
    accountSelect(wrapper, "transfer-from-account").vm.$emit("update:value", "acc-usd");
    await flushPromises();
    expect(accountSelect(wrapper, "transfer-to-account").props("value")).toBeNull();
  });

  it("币种自动跟随转出账户币种", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    accountSelect(wrapper, "transfer-from-account").vm.$emit("update:value", "acc-usd");
    await flushPromises();
    const currencySelect = wrapper
      .findComponent('[data-testid="transfer-currency"]')
      .findComponent(NSelect);
    expect(currencySelect.props("value")).toBe("USD");
  });

  it("创建成功后关闭弹窗并刷新清单，新转账出现在列表（页签直传特化字段与元转分）", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    accountSelect(wrapper, "transfer-from-account").vm.$emit("update:value", "acc-cny1");
    await flushPromises();
    accountSelect(wrapper, "transfer-to-account").vm.$emit("update:value", "acc-cny2");
    await flushPromises();
    const amountInput = findInput(wrapper, "transfer-amount");
    await amountInput.setValue("500");
    await amountInput.trigger("input");
    componentVm(wrapper.findComponent('[data-testid="transfer-total-occurrences"]')).$emit(
      "update:value",
      3,
    );
    await flushPromises();
    await wrapper.findComponent('[data-testid="transfer-create"]').trigger("click");
    await flushPromises();
    expect(wrapper.findComponent(NModal).props("show")).toBe(false);
    expect(wrapper.text()).toContain("支付宝");
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
    expect(call).toBeDefined();
    expect(call![1]).toMatchObject({
      input: {
        kind: "scheduled_transfer",
        account_id: "acc-cny1",
        to_account_id: "acc-cny2",
        amount_cents: 50000,
        total_occurrences: 3,
        merchant_id: null,
      },
    });
  });

  it("行「再建一份」：预填转入账户/金额/期数打开新建弹窗，改名后提交走既有创建路径（#2348）", async () => {
    const plan = makeTransferPlan(
      {
        id: "t1",
        note: "月度储蓄",
        amount_cents: 50000,
        recurrence_interval: 2,
        start_date: "2026-01-01",
      },
      "acc-cny2",
      3,
    );
    mockPlans = [plan];
    mockDetails.set("t1", makeDetail(plan, []));
    const wrapper = await mountView();
    await wrapper.find('[data-testid="op-duplicate-t1"]').trigger("click");
    await flushPromises();
    expect(wrapper.findComponent(NModal).props("show")).toBe(true);
    expect(findInput(wrapper, "transfer-note").element.value).toBe("月度储蓄");
    expect(findInput(wrapper, "transfer-amount").element.value).toBe("500");
    expect(accountSelect(wrapper, "transfer-from-account").props("value")).toBe("acc-cny1");
    expect(accountSelect(wrapper, "transfer-to-account").props("value")).toBe("acc-cny2");
    expect(findInput(wrapper, "transfer-total-occurrences").element.value).toBe("3");
    expect(
      document.body.querySelector('[data-testid="transfer-duplicate-hint"]')?.textContent ?? "",
    ).toContain("请改名");
    await findInput(wrapper, "transfer-note").setValue("季度储蓄");
    await findInput(wrapper, "transfer-note").trigger("input");
    await wrapper.findComponent('[data-testid="transfer-create"]').trigger("click");
    await flushPromises();
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
    expect(call).toBeDefined();
    expect(call![1]).toMatchObject({
      input: {
        kind: "scheduled_transfer",
        account_id: "acc-cny1",
        to_account_id: "acc-cny2",
        amount_cents: 50000,
        total_occurrences: 3,
        merchant_id: null,
        note: "季度储蓄",
        recurrence_interval: 2,
        start_date: todayStr(),
      },
    });
  });

  it("取消「再建一份」后再点「新建转账」表单应完全空白且不带旧转入账户/金额/期数（#2569）", async () => {
    const plan = makeTransferPlan(
      {
        id: "t-dup",
        note: "原转账",
        amount_cents: 50000,
        recurrence_interval: 2,
        recurrence_day: 12,
      },
      "acc-cny2",
      3,
    );
    mockPlans = [plan];
    mockDetails.set("t-dup", makeDetail(plan, []));
    const wrapper = await mountView();
    await wrapper.find('[data-testid="op-duplicate-t-dup"]').trigger("click");
    await flushPromises();
    expect(findInput(wrapper, "transfer-note").element.value).toBe("原转账");
    expect(accountSelect(wrapper, "transfer-to-account").props("value")).toBe("acc-cny2");
    await wrapper.findComponent('[data-testid="transfer-create-cancel"]').trigger("click");
    await flushPromises();

    await openCreateModal(wrapper);
    expect(findInput(wrapper, "transfer-note").element.value).toBe("");
    expect(findInput(wrapper, "transfer-amount").element.value).toBe("");
    expect(findInput(wrapper, "transfer-total-occurrences").element.value).toBe("");
    expect(accountSelect(wrapper, "transfer-from-account").props("value")).toBeNull();
    expect(accountSelect(wrapper, "transfer-to-account").props("value")).toBeNull();
    expect(document.body.querySelector('[data-testid="transfer-duplicate-hint"]')).toBeNull();
  });

  it("未选转出 / 转入账户或金额为 0 时不提交创建", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    await wrapper.findComponent('[data-testid="transfer-create"]').trigger("click");
    await flushPromises();
    accountSelect(wrapper, "transfer-from-account").vm.$emit("update:value", "acc-cny1");
    accountSelect(wrapper, "transfer-to-account").vm.$emit("update:value", "acc-cny2");
    await flushPromises();
    await wrapper.findComponent('[data-testid="transfer-create"]').trigger("click");
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_scheduled_transaction")).toBe(
      false,
    );
  });

  it("后端拒绝（币种不一致）时错误提示且弹窗保持打开", async () => {
    failCreate = true;
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    accountSelect(wrapper, "transfer-from-account").vm.$emit("update:value", "acc-cny1");
    accountSelect(wrapper, "transfer-to-account").vm.$emit("update:value", "acc-cny2");
    await flushPromises();
    const amountInput = findInput(wrapper, "transfer-amount");
    await amountInput.setValue("500");
    await amountInput.trigger("input");
    await wrapper.findComponent('[data-testid="transfer-create"]').trigger("click");
    await flushPromises();
    expect(wrapper.findComponent(NModal).props("show")).toBe(true);
  });

  it("弹窗不出现商户字段（定时转账不使用商户）", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    expect(wrapper.findComponent('[data-testid="transfer-merchant"]').exists()).toBe(false);
  });
});

describe("TransfersPane 移动档（issue #848 / ADR-0088 决策 11 票⑧）", () => {
  function wirePlan() {
    const plan = makeTransferPlan(
      { id: "t1", note: "月度储蓄", amount_cents: 50000 },
      "acc-cny2",
      null,
    );
    mockPlans = [plan];
    mockDetails.set(
      "t1",
      makeDetail(plan, [makeOccurrence({ id: "o1", scheduled_date: "2026-03-01" })]),
    );
    return plan;
  }

  function tableOf(wrapper: Awaited<ReturnType<typeof mountView>>) {
    return wrapper.findComponent(NDataTable);
  }

  async function openRowMenu(wrapper: Awaited<ReturnType<typeof mountView>>, rowId: string) {
    await wrapper.find(`[data-testid="row-menu-${rowId}"]`).trigger("click");
    await flushPromises();
  }

  function clickMenuOption(key: string, rowId: string) {
    const el = document.body.querySelector(`[data-testid="op-${key}-${rowId}"]`);
    expect(el, `菜单应含 ${key} 项`).not.toBeNull();
    ((el!.querySelector(".n-dropdown-option-body") ?? el!) as HTMLElement).click();
  }

  function expectScrollX(wrapper: Awaited<ReturnType<typeof mountView>>, minSum: number) {
    const table = wrapper.findComponent(NDataTable);
    const columns = table.props("columns") as Array<{ width?: number; minWidth?: number }>;
    for (const c of columns) {
      expect(typeof c.width === "number" || typeof c.minWidth === "number").toBe(true);
    }
    const fixedSum = columns.reduce((sum, c) => sum + Math.max(c.width ?? 0, c.minWidth ?? 0), 0);
    expect(fixedSum).toBeGreaterThanOrEqual(minSum);
    expect(table.props("scrollX")).toBe(fixedSum);
  }

  it("360px 新建转账表单顶标签且控件满宽（issue #2301）", async () => {
    setFakeMedia({ width: 360 });
    const wrapper = await mountView();
    await wrapper.find('[data-testid="transfer-create-open"]').trigger("click");
    await flushPromises();
    expect(wrapper.findAllComponents(NForm).some((f) => f.props("labelPlacement") === "top")).toBe(
      true,
    );
    const note = wrapper.findComponent('[data-testid="transfer-note"]');
    expect(note.exists()).toBe(true);
    expect(note.attributes("style") ?? "").toContain("width: 100%");
  });

  it("移动档列结构三分（备注/金额/操作），桌面档九列一字不动", async () => {
    wirePlan();
    const desktop = await mountView();
    expect((tableOf(desktop).props("columns") as unknown[]).length).toBe(9);
    expectScrollX(desktop, 1200);
    desktop.unmount();

    setFakeMedia({ width: 600 });
    const mobile = await mountView();
    const columns = tableOf(mobile).props("columns") as Array<{ key?: string }>;
    expect(columns.map((c) => c.key)).toEqual(["note", "amount", "actions"]);
    expectScrollX(mobile, 330);
  });

  it("移动档信息并入副行不丢失：状态/周期/开始日/双向账户/金额/下期转账", async () => {
    setFakeMedia({ width: 600 });
    wirePlan();
    const wrapper = await mountView();
    const row = wrapper.find(".n-data-table-tbody .n-data-table-tr");
    const text = row.text();
    expect(text).toContain("月度储蓄");
    expect(text).toContain("进行中");
    expect(text).toContain("每月");
    expect(text).toContain("2026-01-01");
    expect(text).toContain("招商银行");
    expect(text).toContain("支付宝");
    expect(text).toContain(formatAmount(50000, cny));
    const next = wrapper.find('[data-testid="next-transfer-t1"]');
    expect(next.exists()).toBe(true);
    expect(next.text()).toContain("2026-03-01");
  });

  it("移动档生命周期操作经 ⋯ 菜单可达：触发钮 ≥48px，取消选中后确认弹层", async () => {
    setFakeMedia({ width: 600 });
    wirePlan();
    const wrapper = await mountView();
    const trigger = wrapper.find('[data-testid="row-menu-t1"]');
    expect(trigger.exists(), "应存在 ⋯ 菜单触发钮").toBe(true);
    const el = trigger.element as HTMLElement;
    expect(el.style.minWidth).toBe("48px");
    expect(el.style.minHeight).toBe("48px");
    await openRowMenu(wrapper, "t1");
    clickMenuOption("cancel", "t1");
    await flushPromises();
    expect(
      mockInvoke.mock.calls.some(([cmd]) => cmd === "update_scheduled_transaction_status"),
    ).toBe(false);
    const positive = document.body.querySelector(".n-popconfirm .n-button--primary-type");
    expect(positive).not.toBeNull();
    (positive as HTMLButtonElement).click();
    await flushPromises();
    expect(
      mockInvoke.mock.calls.some(
        ([cmd, args]) =>
          cmd === "update_scheduled_transaction_status" &&
          (args as { input: { new_status: string } }).input.new_status === "cancelled",
      ),
    ).toBe(true);
  });

  it("跨断点缩窗实时换列（九列 ⇄ 三列）", async () => {
    wirePlan();
    const wrapper = await mountView();
    expect((tableOf(wrapper).props("columns") as unknown[]).length).toBe(9);
    setFakeMedia({ width: 600 });
    await flushPromises();
    expect((tableOf(wrapper).props("columns") as unknown[]).length).toBe(3);
    setFakeMedia({ width: 1280 });
    await flushPromises();
    expect((tableOf(wrapper).props("columns") as unknown[]).length).toBe(9);
  });
});

describe("TransfersPane 列表细节打磨（#2303）", () => {
  it("下期转账缀相对描述且逾期红字；下期列头可按日期排序；已完成状态为成功语义标签", async () => {
    const overdueDate = dayOffsetStr(todayStr(), -5)!;
    const futureDate = dayOffsetStr(todayStr(), 10)!;
    const overdue = makeTransferPlan({ id: "o1", note: "逾期转账" }, "acc-cny2");
    const future = makeTransferPlan({ id: "f1", note: "未来转账" }, "acc-cny2");
    mockPlans = [future, overdue];
    mockDetails.set(
      "o1",
      makeDetail(overdue, [makeOccurrence({ id: "oo", scheduled_date: overdueDate })]),
    );
    mockDetails.set(
      "f1",
      makeDetail(future, [makeOccurrence({ id: "of", scheduled_date: futureDate })]),
    );
    const wrapper = await mountView();
    const overdueCell = wrapper.find('[data-testid="next-transfer-o1"]');
    expect(overdueCell.text()).toContain("已逾期 5 天");
    expect((overdueCell.element as HTMLElement).getAttribute("style") ?? "").toMatch(/color:/);
    expect(wrapper.find('[data-testid="next-transfer-f1"]').text()).toContain("10 天后");

    const nextTh = wrapper.findAll("th").find((th) => th.text().includes("下期转账"))!;
    await nextTh.trigger("click");
    await flushPromises();
    expect(wrapper.findAll("tbody tr")[0]!.text()).toContain("未来转账");
    await nextTh.trigger("click");
    await flushPromises();
    expect(wrapper.findAll("tbody tr")[0]!.text()).toContain("逾期转账");

    const done = makeTransferPlan({ id: "d1", note: "完成转账", status: "completed" }, "acc-cny2");
    mockPlans = [done];
    mockDetails.set("d1", makeDetail(done, []));
    const wrapper2 = await mountView();
    await wrapper2.find('[data-testid="filter-completed"]').trigger("click");
    await flushPromises();
    const statusTag = wrapper2.findAllComponents(NTag).find((tag) => tag.text() === "已完成");
    expect(statusTag).toBeDefined();
    expect(statusTag!.props("type")).toBe("success");
  });

  it("桌面表接入横滚渐隐宿主与固定操作列；failed 期次计数红标透出（#2569）", async () => {
    const failedPlan = {
      ...makeTransferPlan({ id: "t-fail", note: "失败转账" }, "acc-cny2"),
      failed_occurrences: 3,
    };
    const okPlan = makeTransferPlan({ id: "t-ok", note: "正常转账" }, "acc-cny2");
    mockPlans = [failedPlan, okPlan];
    mockDetails.set("t-fail", makeDetail(failedPlan, []));
    mockDetails.set("t-ok", makeDetail(okPlan, []));
    const wrapper = await mountView();
    const table = wrapper.findComponent(NDataTable);
    expect(table.classes()).toContain(H_OVERFLOW_HOST_CLASS);
    const columns = table.props("columns") as Array<{ key?: string; fixed?: string }>;
    expect(columns.find((c) => c.key === "actions")?.fixed).toBe("right");

    expect(wrapper.find('[data-testid="failed-badge-t-fail"]').text()).toBe("失败 3 期");
    expect(wrapper.find('[data-testid="failed-badge-t-ok"]').exists()).toBe(false);
  });
});
