import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { NDataTable, NForm, NModal, NSelect, NProgress, NTag } from "naive-ui";
import InstallmentsPane from "@/scheduled/InstallmentsPane.vue";
import { findInputByTestId as findInput } from "@ledger/test-support/dom";
import { mountFlushed } from "@ledger/test-support/mount";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import {
  makeInstallmentPlan,
  makeOccurrence,
  makeSubscriptionPlan,
  makeTransferPlan,
} from "../factories";
import { componentVm } from "@ledger/test-support/component-vm";
import { refCurrencies } from "@ledger/test-support/reference-stubs";
import { formatAmount } from "@ledger/money";
import { dayOffsetStr, todayStr } from "@ledger/utils/date";
import { H_OVERFLOW_HOST_CLASS } from "@/components/h-scroll-hint.css.ts";
import type {
  Account,
  Category,
  InstallmentPlan,
  Merchant,
  ScheduledStatus,
  ScheduledTransactionDetail,
  ScheduledTransactionWithExt,
} from "@ledger/types";

const cny = refCurrencies[0];

const mockAccounts: Account[] = [
  {
    id: "acc-1",
    name: "招商银行",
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
  },
];

const mockCategories: Category[] = [
  {
    id: "cat-1",
    name: "数码分期",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
];

const mockMerchants: Merchant[] = [
  {
    id: "mer-1",
    name: "京东白条",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
];

let mockMerchantsState: Merchant[] = mockMerchants;

function makeDetail(
  plan: ScheduledTransactionWithExt,
  completed: { count: number; amount: number },
  pending_occurrences: ScheduledTransactionDetail["pending_occurrences"] = [],
): ScheduledTransactionDetail {
  const extension: InstallmentPlan = {
    scheduled_transaction_id: plan.core.id,
    merchant_id: null,
    total_amount_cents: plan.total_amount_cents ?? 0,
    total_occurrences: plan.total_occurrences ?? 0,
  };
  return {
    core: plan.core,
    extension,
    pending_occurrences,
    completed_occurrences: completed.count,
    completed_amount_cents: completed.amount,
    occurrences: pending_occurrences,
  };
}

let mockPlans: ScheduledTransactionWithExt[] = [];
const mockDetails = new Map<string, ScheduledTransactionDetail>();

function modalText(testid: string) {
  return document.body.querySelector(`[data-testid="${testid}"]`)?.textContent ?? "";
}

function mountView() {
  return mountFlushed(InstallmentsPane);
}

beforeEach(async () => {
  mockPlans = [];
  mockDetails.clear();
  mockMerchantsState = mockMerchants;
  const seam = wireInvokeSeam({
    defaults: {
      list_accounts: mockAccounts,
      list_categories: mockCategories,
    },
    overrides: {
      list_merchants: () => mockMerchantsState,
      create_merchant: (args) => {
        const input = args?.input as { name: string };
        const id = `mer-new-${input.name}`;
        mockMerchantsState = [
          ...mockMerchantsState,
          {
            id,
            name: input.name,
            updated_at: "2026-01-01T00:00:00Z",
            version: 1,
            device_id: "test",
            is_deleted: false,
          },
        ];
        return id;
      },
      list_scheduled_transactions: () => mockPlans,
      get_scheduled_transaction_detail: (args) => {
        const detail = mockDetails.get(String(args?.id));
        return detail ? Promise.resolve(detail) : Promise.reject(new Error("无此计划详情"));
      },
      create_scheduled_transaction: (args) => {
        const input = args?.input as {
          kind: string;
          note: string | null;
          merchant_id: string | null;
        };
        const id = `new-${input.kind}-${input.note ?? ""}`;
        const createInput = args!.input as {
          total_amount_cents: number;
          total_occurrences: number;
        };
        const plan = makeInstallmentPlan(
          { id, note: input.note ?? null },
          createInput.total_amount_cents ?? 0,
          createInput.total_occurrences ?? 1,
          input.merchant_id,
        );
        mockPlans = [...mockPlans, plan];
        mockDetails.set(id, makeDetail(plan, { count: 0, amount: 0 }));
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

describe("InstallmentsPane 清单渲染冒烟（编排用例见 useScheduledPlanList.test.ts）", () => {
  it("只展示分期计划，订阅 / 定时转账不出现（按形态过滤归模块，此处验渲染）", async () => {
    const inst = makeInstallmentPlan({ id: "i1", note: "手机分期" }, 120000, 12);
    mockPlans = [
      inst,
      makeSubscriptionPlan({ id: "s1", note: "某订阅" }),
      makeTransferPlan({ id: "t1", note: "某定时转账" }, null),
    ];
    mockDetails.set("i1", makeDetail(inst, { count: 3, amount: 30000 }));
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("手机分期");
    expect(wrapper.text()).not.toContain("某订阅");
    expect(wrapper.text()).not.toContain("某定时转账");
  });

  it("进度格显示进度条 + 已执行金额/总额 · X/N 期（中性文案，expandDetail 接线：期数与金额取自详情命令）", async () => {
    const inst = makeInstallmentPlan({ id: "i1", note: "手机分期" }, 120000, 12);
    mockPlans = [inst];
    mockDetails.set("i1", makeDetail(inst, { count: 3, amount: 30000 }));
    const wrapper = await mountView();
    const cell = wrapper.find('[data-testid="inst-progress-i1"]');
    expect(cell.text()).toContain(formatAmount(30000, cny));
    expect(cell.text()).toContain(formatAmount(120000, cny));
    expect(cell.text()).toContain("3/12 期");
    expect(cell.text()).toContain("已执行");
    expect(cell.text()).not.toContain("已还");
    const progress = cell.findComponent(NProgress);
    expect(progress.exists()).toBe(true);
    expect(progress.props("percentage")).toBe(25);
  });

  it("已完成金额来自详情命令的 completed_amount_cents，不由前端推算", async () => {
    const inst = makeInstallmentPlan({ id: "i1", note: "手机分期" }, 1200, 12);
    mockPlans = [inst];
    mockDetails.set("i1", makeDetail(inst, { count: 1, amount: 150 }));
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="inst-progress-i1"]').text()).toContain(
      formatAmount(150, cny),
    );
  });

  it("默认只显示进行中（active）的分期，可切换过滤（默认过滤归模块，此处验渲染）", async () => {
    const a1 = makeInstallmentPlan({ id: "a1", note: "进行中分期" }, 1200, 12);
    const p1 = makeInstallmentPlan({ id: "p1", note: "已暂停分期", status: "paused" }, 600, 6);
    mockPlans = [a1, p1];
    mockDetails.set("a1", makeDetail(a1, { count: 0, amount: 0 }));
    mockDetails.set("p1", makeDetail(p1, { count: 0, amount: 0 }));
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("进行中分期");
    expect(wrapper.text()).not.toContain("已暂停分期");
    await wrapper.find('[data-testid="filter-paused"]').trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("已暂停分期");
    expect(wrapper.text()).not.toContain("进行中分期");
  });

  it("状态过滤含「已完成」：completed 行经「已完成」过滤可见（#309 显式可见变化之二，迁移步 3 落地）", async () => {
    const done = makeInstallmentPlan(
      { id: "d1", note: "已还清分期", status: "completed" },
      1200,
      12,
    );
    const active = makeInstallmentPlan({ id: "a1", note: "进行中分期" }, 1200, 12);
    mockPlans = [done, active];
    mockDetails.set("d1", makeDetail(done, { count: 12, amount: 1200 }));
    mockDetails.set("a1", makeDetail(active, { count: 0, amount: 0 }));
    const wrapper = await mountView();
    expect(wrapper.text()).not.toContain("已还清分期");
    await wrapper.find('[data-testid="filter-completed"]').trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("已还清分期");
    expect(wrapper.text()).not.toContain("进行中分期");
    expect(wrapper.find('[data-testid="op-detail-d1"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="op-pause-d1"]').exists()).toBe(false);
  });
});

describe("InstallmentsPane 操作列渲染与确认交互（可用性矩阵与状态机见模块测试）", () => {
  it("active 行点「暂停」发出状态命令（交互冒烟：描述符 → 按钮 onClick 接线）", async () => {
    const plan = makeInstallmentPlan({ id: "a1" }, 1200, 12);
    mockPlans = [plan];
    mockDetails.set("a1", makeDetail(plan, { count: 0, amount: 0 }));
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

  it("已暂停的分期可恢复", async () => {
    const plan = makeInstallmentPlan({ id: "p1", status: "paused" }, 1200, 12);
    mockPlans = [plan];
    mockDetails.set("p1", makeDetail(plan, { count: 0, amount: 0 }));
    const wrapper = await mountView();
    await wrapper.find('[data-testid="filter-paused"]').trigger("click");
    await flushPromises();
    await wrapper.find('[data-testid="op-resume-p1"]').trigger("click");
    await flushPromises();
    expect(
      mockInvoke.mock.calls.some(
        ([cmd, args]) =>
          cmd === "update_scheduled_transaction_status" &&
          (args as { input: { new_status: string } }).input.new_status === "active",
      ),
    ).toBe(true);
  });

  it("取消需二次确认（NPopconfirm），说明历史保留，确认后走状态命令", async () => {
    const plan = makeInstallmentPlan({ id: "a1" }, 1200, 12);
    mockPlans = [plan];
    mockDetails.set("a1", makeDetail(plan, { count: 0, amount: 0 }));
    const wrapper = await mountView();
    await wrapper.find('[data-testid="op-cancel-a1"]').trigger("click");
    await flushPromises();
    expect(document.body.querySelector(".n-popconfirm")?.textContent).toContain("保留");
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

  it("已取消的分期不再提供状态操作（可用性矩阵归模块，此处验渲染接线）", async () => {
    const plan = makeInstallmentPlan(
      { id: "c1", status: "cancelled", note: "已取消分期" },
      1200,
      12,
    );
    mockPlans = [plan];
    mockDetails.set("c1", makeDetail(plan, { count: 0, amount: 0 }));
    const wrapper = await mountView();
    await wrapper.find('[data-testid="filter-cancelled"]').trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("已取消分期");
    expect(wrapper.find('[data-testid="op-pause-c1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="op-resume-c1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="op-cancel-c1"]').exists()).toBe(false);
  });
});

describe("InstallmentsPane 新建分期（分期形态真差异，issue #204）", () => {
  async function openCreateModal(wrapper: ReturnType<typeof mount>) {
    await wrapper.find('[data-testid="inst-create-open"]').trigger("click");
    await flushPromises();
  }

  it("初始无弹窗，点击按钮打开「新建分期」模态对话框", async () => {
    const wrapper = await mountView();
    const modal = wrapper.findComponent(NModal);
    expect(modal.props("show")).toBe(false);
    await openCreateModal(wrapper);
    expect(modal.props("show")).toBe(true);
    expect(modal.props("title")).toBe("新建分期");
  });

  it("弹窗不出现「每月几号」字段（#204 边界，商户字段由 #206 引入）", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    const modal = wrapper.findComponent(NModal);
    expect(modal.text()).not.toContain("几号");
  });

  it("填总额与期数实时预览每期金额与末期（含尾差）", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    expect(modalText("inst-preview")).toBe("输入总金额与期数后自动计算");
    await findInput(wrapper, "inst-total").setValue("1");
    await findInput(wrapper, "inst-total").trigger("input");
    componentVm(wrapper.findComponent('[data-testid="inst-periods"]')).$emit("update:value", 3);
    await flushPromises();
    const preview = modalText("inst-preview");
    expect(preview).toContain(formatAmount(33, cny));
    expect(preview).toContain(formatAmount(34, cny));
    expect(preview).toContain("尾差");
  });

  it("整除时末期与每期相等，预览不提尾差", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    await findInput(wrapper, "inst-total").setValue("1200");
    await findInput(wrapper, "inst-total").trigger("input");
    componentVm(wrapper.findComponent('[data-testid="inst-periods"]')).$emit("update:value", 12);
    await flushPromises();
    const preview = modalText("inst-preview");
    expect(preview).toContain(formatAmount(10000, cny));
    expect(preview).not.toContain("尾差");
  });

  it("创建成功后关闭弹窗并刷新清单，新分期出现在列表（页签直传 floor 口径与特化字段）", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    await findInput(wrapper, "inst-note").setValue("手机分期");
    await findInput(wrapper, "inst-note").trigger("input");
    await findInput(wrapper, "inst-total").setValue("1000");
    await findInput(wrapper, "inst-total").trigger("input");
    componentVm(wrapper.findComponent('[data-testid="inst-periods"]')).$emit("update:value", 12);
    componentVm(wrapper.findComponent('[data-testid="inst-account"]')).$emit(
      "update:value",
      "acc-1",
    );
    await flushPromises();
    await wrapper.findComponent('[data-testid="inst-create"]').trigger("click");
    await flushPromises();
    expect(wrapper.findComponent(NModal).props("show")).toBe(false);
    expect(wrapper.text()).toContain("手机分期");
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
    expect(call).toBeDefined();
    expect(call![1]).toMatchObject({
      input: {
        kind: "installment",
        account_id: "acc-1",
        amount_cents: 8333,
        total_amount_cents: 100000,
        total_occurrences: 12,
      },
    });
  });

  it("行「再建一份」：预填总额/期数等字段打开新建弹窗，改名后提交走既有创建路径（#2348）", async () => {
    const plan = makeInstallmentPlan(
      { id: "i1", note: "手机分期", recurrence_interval: 2, start_date: "2026-01-01" },
      120000,
      12,
      "mer-1",
    );
    mockPlans = [plan];
    mockDetails.set("i1", makeDetail(plan, { count: 3, amount: 30000 }));
    const wrapper = await mountView();
    await wrapper.find('[data-testid="op-duplicate-i1"]').trigger("click");
    await flushPromises();
    expect(wrapper.findComponent(NModal).props("show")).toBe(true);
    expect(findInput(wrapper, "inst-total").element.value).toBe("1200");
    expect(findInput(wrapper, "inst-periods").element.value).toBe("12");
    expect(findInput(wrapper, "inst-note").element.value).toBe("手机分期");
    expect(modalText("inst-duplicate-hint")).toContain("请改名");
    await findInput(wrapper, "inst-note").setValue("平板分期");
    await findInput(wrapper, "inst-note").trigger("input");
    await wrapper.findComponent('[data-testid="inst-create"]').trigger("click");
    await flushPromises();
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
    expect(call).toBeDefined();
    expect(call![1]).toMatchObject({
      input: {
        kind: "installment",
        account_id: "acc-1",
        category_id: "cat-1",
        merchant_id: "mer-1",
        amount_cents: 10000,
        total_amount_cents: 120000,
        total_occurrences: 12,
        note: "平板分期",
        recurrence_interval: 2,
        start_date: todayStr(),
      },
    });
  });

  it("取消「再建一份」后再点「新建分期」表单应完全空白且不带旧总额/期数/recurrenceDay（#2569）", async () => {
    const plan = makeInstallmentPlan(
      {
        id: "i-dup",
        note: "原分期",
        recurrence_interval: 2,
        recurrence_day: 8,
      },
      120000,
      12,
      "mer-1",
    );
    mockPlans = [plan];
    mockDetails.set("i-dup", makeDetail(plan, { count: 0, amount: 0 }));
    const wrapper = await mountView();
    await wrapper.find('[data-testid="op-duplicate-i-dup"]').trigger("click");
    await flushPromises();
    expect(findInput(wrapper, "inst-total").element.value).toBe("1200");
    expect(findInput(wrapper, "inst-periods").element.value).toBe("12");
    await wrapper.findComponent('[data-testid="inst-create-cancel"]').trigger("click");
    await flushPromises();

    await openCreateModal(wrapper);
    expect(findInput(wrapper, "inst-note").element.value).toBe("");
    expect(findInput(wrapper, "inst-total").element.value).toBe("");
    expect(findInput(wrapper, "inst-periods").element.value).toBe("");
    expect(document.body.querySelector('[data-testid="inst-duplicate-hint"]')).toBeNull();
  });

  it("复制 0 位小数币种（JPY）分期时总额按对应币种回填", async () => {
    const plan = makeInstallmentPlan(
      {
        id: "i-jpy",
        note: "东京相机分期",
        currency_code: "JPY",
        amount_cents: 1000,
      },
      12000,
      12,
      "mer-1",
    );
    mockPlans = [plan];
    mockDetails.set("i-jpy", makeDetail(plan, { count: 0, amount: 0 }));
    const seam = wireInvokeSeam({
      defaults: {
        list_accounts: mockAccounts,
        list_categories: mockCategories,
      },
      overrides: {
        list_currencies: [
          ...refCurrencies,
          { code: "JPY", name: "日元", symbol: "¥", decimal_places: 0 },
        ],
        list_merchants: () => mockMerchantsState,
        list_scheduled_transactions: () => mockPlans,
        get_scheduled_transaction_detail: (args?: Record<string, unknown>) =>
          mockDetails.get(String(args?.id)) ?? Promise.reject(new Error("无此计划详情")),
      },
      refreshReferenceStores: true,
    });
    await seam.ready;
    const wrapper = await mountView();
    await wrapper.find('[data-testid="op-duplicate-i-jpy"]').trigger("click");
    await flushPromises();
    expect(findInput(wrapper, "inst-total").element.value).toBe("12000");
  });

  it("未填总额或期数时不提交", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    componentVm(wrapper.findComponent('[data-testid="inst-account"]')).$emit(
      "update:value",
      "acc-1",
    );
    await flushPromises();
    componentVm(wrapper.findComponent('[data-testid="inst-periods"]')).$emit("update:value", 12);
    await flushPromises();
    await wrapper.findComponent('[data-testid="inst-create"]').trigger("click");
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_scheduled_transaction")).toBe(
      false,
    );
  });

  it("总额低于期数（每期不足 1 分）时不提交", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    await findInput(wrapper, "inst-total").setValue("0.02");
    await findInput(wrapper, "inst-total").trigger("input");
    componentVm(wrapper.findComponent('[data-testid="inst-periods"]')).$emit("update:value", 3);
    componentVm(wrapper.findComponent('[data-testid="inst-account"]')).$emit(
      "update:value",
      "acc-1",
    );
    await flushPromises();
    await wrapper.findComponent('[data-testid="inst-create"]').trigger("click");
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_scheduled_transaction")).toBe(
      false,
    );
  });

  it("创建成功后关闭弹窗并刷新清单，新分期出现在列表", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    await findInput(wrapper, "inst-note").setValue("手机分期");
    await findInput(wrapper, "inst-note").trigger("input");
    await findInput(wrapper, "inst-total").setValue("1200");
    await findInput(wrapper, "inst-total").trigger("input");
    componentVm(wrapper.findComponent('[data-testid="inst-periods"]')).$emit("update:value", 12);
    componentVm(wrapper.findComponent('[data-testid="inst-account"]')).$emit(
      "update:value",
      "acc-1",
    );
    await flushPromises();
    await wrapper.findComponent('[data-testid="inst-create"]').trigger("click");
    await flushPromises();
    expect(wrapper.findComponent(NModal).props("show")).toBe(false);
    expect(wrapper.text()).toContain("手机分期");
  });
});

describe("InstallmentsPane 商户挂靠（issue #206：表单接缝接线冒烟，解析矩阵见 useScheduledPlanForm.test.ts）", () => {
  async function openCreateModal(wrapper: ReturnType<typeof mount>) {
    await wrapper.find('[data-testid="inst-create-open"]').trigger("click");
    await flushPromises();
  }

  async function fillRequired(wrapper: ReturnType<typeof mount>) {
    await findInput(wrapper, "inst-total").setValue("1200");
    await findInput(wrapper, "inst-total").trigger("input");
    componentVm(wrapper.findComponent('[data-testid="inst-periods"]')).$emit("update:value", 12);
    componentVm(wrapper.findComponent('[data-testid="inst-account"]')).$emit(
      "update:value",
      "acc-1",
    );
    await flushPromises();
  }

  it("商户下拉补全在用商户：选中后创建携带 merchant_id", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    const merchantSelect = wrapper
      .findComponent('[data-testid="inst-merchant"]')
      .findComponent(NSelect);
    expect(merchantSelect.exists()).toBe(true);
    const options = merchantSelect.props("options") as { label: string; value: string }[];
    expect(options.map((o) => o.label)).toEqual(["京东白条"]);
    merchantSelect.vm.$emit("update:value", "mer-1");
    await fillRequired(wrapper);
    await wrapper.findComponent('[data-testid="inst-create"]').trigger("click");
    await flushPromises();
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
    expect(call![1]).toMatchObject({ input: { merchant_id: "mer-1" } });
    expect(wrapper.text()).toContain("京东白条");
  });

  it("输入不存在的商户名保存即建：解析全仓单点走表单接缝，此处仅验接线（选中/即建矩阵见 useScheduledPlanForm.test.ts）", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    componentVm(wrapper.findComponent('[data-testid="inst-merchant"]')).$emit(
      "update:value",
      "新商户",
    );
    await fillRequired(wrapper);
    await wrapper.findComponent('[data-testid="inst-create"]').trigger("click");
    await flushPromises();
    const createCall = mockInvoke.mock.calls.find(
      ([cmd]) => cmd === "create_scheduled_transaction",
    );
    expect(createCall![1]).toMatchObject({ input: { merchant_id: "mer-new-新商户" } });
  });

  it("未选商户创建携带 null，不调用 create_merchant", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    await fillRequired(wrapper);
    await wrapper.findComponent('[data-testid="inst-create"]').trigger("click");
    await flushPromises();
    expect(mockInvoke.mock.calls.find(([cmd]) => cmd === "create_merchant")).toBeUndefined();
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
    expect(call![1]).toMatchObject({ input: { merchant_id: null } });
  });

  it("清单显示计划商户（merchantMap 派生，改名即时生效）", async () => {
    const inst = makeInstallmentPlan({ id: "i1", note: "手机分期" }, 120000, 12, "mer-1");
    mockPlans = [inst];
    mockDetails.set("i1", makeDetail(inst, { count: 0, amount: 0 }));
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("手机分期");
    expect(wrapper.text()).toContain("京东白条");
  });

  it("无商户计划不显示商户名", async () => {
    const inst = makeInstallmentPlan({ id: "i1", note: "手机分期" }, 120000, 12);
    mockPlans = [inst];
    mockDetails.set("i1", makeDetail(inst, { count: 0, amount: 0 }));
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("手机分期");
    expect(wrapper.text()).not.toContain("京东白条");
  });
});

describe("InstallmentsPane 移动档（issue #848 / ADR-0088 决策 11 票⑧）", () => {
  function wirePlan() {
    const inst = makeInstallmentPlan({ id: "i1", note: "手机分期" }, 120000, 12, "mer-1");
    mockPlans = [inst];
    mockDetails.set("i1", makeDetail(inst, { count: 3, amount: 30000 }));
    return inst;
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

  it("360px 新建分期表单顶标签且控件满宽（issue #2301）", async () => {
    setFakeMedia({ width: 360 });
    const wrapper = await mountView();
    await wrapper.find('[data-testid="inst-create-open"]').trigger("click");
    await flushPromises();
    expect(wrapper.findAllComponents(NForm).some((f) => f.props("labelPlacement") === "top")).toBe(
      true,
    );
    const note = wrapper.findComponent('[data-testid="inst-note"]');
    expect(note.exists()).toBe(true);
    expect(note.attributes("style") ?? "").toContain("width: 100%");
  });

  it("移动档列结构三分（备注/总额/操作），桌面档十列一字不动", async () => {
    wirePlan();
    const desktop = await mountView();
    expect((tableOf(desktop).props("columns") as unknown[]).length).toBe(10);
    expectScrollX(desktop, 1300);
    desktop.unmount();

    setFakeMedia({ width: 600 });
    const mobile = await mountView();
    const columns = tableOf(mobile).props("columns") as Array<{ key?: string }>;
    expect(columns.map((c) => c.key)).toEqual(["note", "total", "actions"]);
    expectScrollX(mobile, 330);
  });

  it("移动档信息并入副行不丢失：状态/周期/开始日/商户/分类/账户/总额/进度（锚点同桌面）", async () => {
    setFakeMedia({ width: 600 });
    wirePlan();
    const wrapper = await mountView();
    const row = wrapper.find(".n-data-table-tbody .n-data-table-tr");
    const text = row.text();
    expect(text).toContain("手机分期");
    expect(text).toContain("进行中");
    expect(text).toContain("每月");
    expect(text).toContain("2026-01-01");
    expect(text).toContain("京东白条");
    expect(text).toContain("数码分期");
    expect(text).toContain("招商银行");
    expect(text).toContain(formatAmount(120000, cny));
    const cell = wrapper.find('[data-testid="inst-progress-i1"]');
    expect(cell.exists()).toBe(true);
    expect(cell.text()).toContain(formatAmount(30000, cny));
    expect(cell.text()).toContain("3/12 期");
    expect(cell.text()).toContain("已执行");
    expect(cell.text()).not.toContain("已还");
    const progress = cell.findComponent(NProgress);
    expect(progress.exists()).toBe(true);
    expect(progress.props("percentage")).toBe(25);
  });

  it("移动档生命周期操作经 ⋯ 菜单可达：触发钮 ≥48px，暂停选中后确认走同一状态命令", async () => {
    setFakeMedia({ width: 600 });
    wirePlan();
    const wrapper = await mountView();
    const trigger = wrapper.find('[data-testid="row-menu-i1"]');
    expect(trigger.exists(), "应存在 ⋯ 菜单触发钮").toBe(true);
    const el = trigger.element as HTMLElement;
    expect(el.style.minWidth).toBe("48px");
    expect(el.style.minHeight).toBe("48px");
    await openRowMenu(wrapper, "i1");
    clickMenuOption("pause", "i1");
    await flushPromises();
    expect(
      mockInvoke.mock.calls.some(([cmd]) => cmd === "update_scheduled_transaction_status"),
    ).toBe(false);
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

  it("跨断点缩窗实时换列（十列 ⇄ 三列）", async () => {
    wirePlan();
    const wrapper = await mountView();
    expect((tableOf(wrapper).props("columns") as unknown[]).length).toBe(10);
    setFakeMedia({ width: 600 });
    await flushPromises();
    expect((tableOf(wrapper).props("columns") as unknown[]).length).toBe(3);
    setFakeMedia({ width: 1280 });
    await flushPromises();
    expect((tableOf(wrapper).props("columns") as unknown[]).length).toBe(10);
  });
});

describe("InstallmentsPane 列表细节打磨（#2303）", () => {
  it("总金额列头可排序；进行中状态为默认语义标签", async () => {
    const big = makeInstallmentPlan({ id: "b1", note: "大额分期" }, 120000, 12);
    const small = makeInstallmentPlan({ id: "s2", note: "小额分期" }, 1200, 12);
    mockPlans = [big, small];
    mockDetails.set("b1", makeDetail(big, { count: 0, amount: 0 }));
    mockDetails.set("s2", makeDetail(small, { count: 0, amount: 0 }));
    const wrapper = await mountView();
    const statusTag = wrapper.findAllComponents(NTag).find((tag) => tag.text() === "进行中");
    expect(statusTag).toBeDefined();
    expect(statusTag!.props("type")).toBe("default");

    const totalTh = wrapper.findAll("th").find((th) => th.text().includes("总金额"))!;
    await totalTh.trigger("click");
    await flushPromises();
    expect(wrapper.findAll("tbody tr")[0]!.text()).toContain("大额分期");
    await totalTh.trigger("click");
    await flushPromises();
    expect(wrapper.findAll("tbody tr")[0]!.text()).toContain("小额分期");
  });

  it("桌面表接入横滚渐隐宿主与固定操作列；透出下期扣款/逾期与 failed 红标（#2569）", async () => {
    const overdueDate = dayOffsetStr(todayStr(), -3)!;
    const plan = {
      ...makeInstallmentPlan({ id: "i-fail", note: "逾期分期" }, 120000, 12),
      failed_occurrences: 1,
    };
    const okPlan = makeInstallmentPlan({ id: "i-ok", note: "正常分期" }, 120000, 12);
    mockPlans = [plan, okPlan];
    mockDetails.set(
      "i-fail",
      makeDetail(plan, { count: 1, amount: 10000 }, [
        makeOccurrence({ id: "io1", scheduled_date: overdueDate, amount_cents: 10000 }),
      ]),
    );
    mockDetails.set("i-ok", makeDetail(okPlan, { count: 0, amount: 0 }));
    const wrapper = await mountView();
    const table = wrapper.findComponent(NDataTable);
    expect(table.classes()).toContain(H_OVERFLOW_HOST_CLASS);
    const columns = table.props("columns") as Array<{ key?: string; fixed?: string }>;
    expect(columns.find((c) => c.key === "actions")?.fixed).toBe("right");

    expect(wrapper.find('[data-testid="failed-badge-i-fail"]').text()).toBe("失败 1 期");
    expect(wrapper.find('[data-testid="failed-badge-i-ok"]').exists()).toBe(false);
    const nextCell = wrapper.find('[data-testid="next-installment-i-fail"]');
    expect(nextCell.exists()).toBe(true);
    expect(nextCell.text()).toContain("已逾期 3 天");
    expect((nextCell.element as HTMLElement).getAttribute("style") ?? "").toMatch(/color:/);
  });
});
