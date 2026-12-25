import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises, DOMWrapper } from "@vue/test-utils";
import PolicyAgreementSection from "@/policy/PolicyAgreementSection.vue";
import { makePolicy } from "./factories";
import { formatAmount } from "@ledger/money";
import { refCurrencies } from "@ledger/test-support/reference-stubs";
import type {
  Policy,
  ScheduledTransactionDetail,
  ScheduledTransactionWithExt,
} from "@ledger/types";
import { componentVm, fireProp } from "@ledger/test-support/component-vm";
import { NPopconfirm } from "naive-ui";

const pushMock = vi.fn();
vi.mock("vue-router", () => ({
  useRouter: () => ({ push: pushMock }),
}));

const cny = refCurrencies[0];

const policy: Policy = makePolicy({ id: "policy-1", insurer_id: "ins-1", product_name: "重疾险" });

function makeSegment(partial: {
  id: string;
  status: ScheduledTransactionWithExt["core"]["status"];
  amount_cents: number;
  created_at: string;
}): ScheduledTransactionWithExt {
  return {
    core: {
      id: partial.id,
      kind: "subscription",
      status: partial.status,
      account_id: "acc-1",
      category_id: null,
      amount_cents: partial.amount_cents,
      currency_code: "CNY",
      recurrence_type: "yearly",
      recurrence_interval: 1,
      recurrence_day: null,
      start_date: "2026-01-01",
      note: "重疾险",
      created_at: partial.created_at,
      updated_at: partial.created_at,
      version: 1,
      device_id: "test",
      is_deleted: false,
    },
    merchant_id: null,
    policy_id: "policy-1",
    total_amount_cents: null,
    total_occurrences: null,
    to_account_id: null,
    failed_occurrences: 0,
    next_pending_occurrence: null,
  };
}

let plans: ScheduledTransactionWithExt[];

function detailFor(planId: string): ScheduledTransactionDetail {
  return {
    core: plans.find((p) => p.core.id === planId)!.core,
    extension: { scheduled_transaction_id: planId, merchant_id: "mer-1", policy_id: "policy-1" },
    pending_occurrences: [],
    completed_occurrences: 0,
    completed_amount_cents: 0,
    occurrences: [
      {
        id: `occ-${planId}`,
        scheduled_transaction_id: planId,
        scheduled_date: "2027-01-01",
        status: "pending",
        transaction_id: null,
        amount_cents: 300_000,
        created_at: "",
        updated_at: "",
        version: 1,
        device_id: "test",
        is_deleted: false,
      },
    ],
  };
}

function setupInvoke() {
  wireInvokeSeam({
    defaults: { list_policies: [policy], create_scheduled_transaction: "plan-new" },
    overrides: {
      list_scheduled_transactions: () => plans,
      get_scheduled_transaction_detail: (args) =>
        Promise.resolve(detailFor((args as { id: string }).id)),
      update_scheduled_transaction_status: () => Promise.resolve(),
    },
  });
}

function mountSection() {
  return mount(PolicyAgreementSection, { props: { policy }, attachTo: document.body });
}

function formButton(testid: string): DOMWrapper<HTMLButtonElement> {
  return new DOMWrapper(document.querySelector(`[data-testid="${testid}"]`)!);
}

function amountInput(): DOMWrapper<HTMLInputElement> {
  const form = document.querySelector('[data-testid="policy-agreement-form"]')!;
  return new DOMWrapper(form.querySelector('[data-testid="policy-agreement-amount"] input')!);
}

async function selectAccount(wrapper: ReturnType<typeof mount>) {
  componentVm(wrapper.findComponent('[data-testid="policy-agreement-account"]')).$emit(
    "update:value",
    "acc-1",
  );
  await flushPromises();
}

beforeEach(async () => {
  plans = [];
  setupInvoke();
  await flushPromises();
});

describe("PolicyAgreementSection 缴费协议区（issue #362）", () => {
  it("展示协议历史：多段（含已取消）按创建先后排列（1 张保单 → 多段协议可展示）", async () => {
    plans = [
      makeSegment({
        id: "plan-old",
        status: "cancelled",
        amount_cents: 300_000,
        created_at: "2026-01-01T00:00:00Z",
      }),
      makeSegment({
        id: "plan-new",
        status: "active",
        amount_cents: 360_000,
        created_at: "2027-01-01T00:00:00Z",
      }),
    ];
    const wrapper = mountSection();
    await flushPromises();
    const table = document.querySelector('[data-testid="policy-agreement-segments"]')!;
    expect(table.textContent).toContain(formatAmount(300_000, cny));
    expect(table.textContent).toContain(formatAmount(360_000, cny));
    expect(table.textContent).toContain("已取消");
    expect(wrapper.find('[data-testid="policy-agreement-rebuild-open"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="policy-agreement-add"]').exists()).toBe(false);
  });

  it("趸交/缴清（无协议）：显示空态与「添加缴费协议」入口", async () => {
    const wrapper = mountSection();
    await flushPromises();
    expect(wrapper.find('[data-testid="policy-agreement-add"]').exists()).toBe(true);
  });

  it("添加缴费协议：创建入参携带保单引用且不挂商户，备注带险种，成功后重拉历史", async () => {
    const wrapper = mountSection();
    await flushPromises();
    await wrapper.find('[data-testid="policy-agreement-add"]').trigger("click");
    await flushPromises();
    await amountInput().setValue("3000");
    await selectAccount(wrapper);

    await formButton("policy-agreement-submit").trigger("click");
    await flushPromises();

    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
    expect(call).toBeTruthy();
    expect(call![1]).toMatchObject({
      input: {
        kind: "subscription",
        policy_id: "policy-1",
        merchant_id: null,
        amount_cents: 300_000,
        note: "重疾险",
      },
    });
    expect(
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_scheduled_transactions").length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("改价：先取消旧协议再按新金额重建，新段起始日预填下期扣款日并携带引用", async () => {
    plans = [
      makeSegment({
        id: "plan-1",
        status: "active",
        amount_cents: 300_000,
        created_at: "2026-01-01T00:00:00Z",
      }),
    ];
    const wrapper = mountSection();
    await flushPromises();
    await wrapper.find('[data-testid="policy-agreement-rebuild-open"]').trigger("click");
    await flushPromises();
    await amountInput().setValue("3600");
    await selectAccount(wrapper);

    await formButton("policy-agreement-submit").trigger("click");
    await flushPromises();

    const cancelCallIdx = mockInvoke.mock.calls.findIndex(
      ([cmd]) => cmd === "update_scheduled_transaction_status",
    );
    const createCallIdx = mockInvoke.mock.calls.findIndex(
      ([cmd]) => cmd === "create_scheduled_transaction",
    );
    expect(cancelCallIdx).toBeGreaterThanOrEqual(0);
    expect(mockInvoke.mock.calls[cancelCallIdx][1]).toMatchObject({
      input: { id: "plan-1", new_status: "cancelled" },
    });
    expect(createCallIdx).toBeGreaterThan(cancelCallIdx);
    expect(mockInvoke.mock.calls[createCallIdx][1]).toMatchObject({
      input: {
        kind: "subscription",
        policy_id: "policy-1",
        amount_cents: 360_000,
        currency_code: "CNY",
        recurrence_type: "yearly",
        account_id: "acc-1",
        start_date: "2027-01-01",
      },
    });
  });

  it("改价半失败（取消成功、创建失败）：刷新历史、保留表单并转添加模式，直接重试不再重复取消", async () => {
    plans = [
      makeSegment({
        id: "plan-1",
        status: "active",
        amount_cents: 300_000,
        created_at: "2026-01-01T00:00:00Z",
      }),
    ];
    let createAttempts = 0;
    wireInvokeSeam({
      defaults: { list_policies: [policy], list_policy_stats: [] },
      overrides: {
        list_scheduled_transactions: () => plans,
        get_scheduled_transaction_detail: (args) =>
          Promise.resolve(detailFor((args as { id: string }).id)),
        update_scheduled_transaction_status: () => Promise.resolve(),
        create_scheduled_transaction: () => {
          createAttempts += 1;
          return createAttempts === 1
            ? Promise.reject(new Error("boom"))
            : Promise.resolve("plan-new");
        },
      },
    });
    const wrapper = mountSection();
    await flushPromises();
    await wrapper.find('[data-testid="policy-agreement-rebuild-open"]').trigger("click");
    await flushPromises();
    await amountInput().setValue("3600");
    await selectAccount(wrapper);

    await formButton("policy-agreement-submit").trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-testid="policy-agreement-form"]').exists()).toBe(true);
    expect((amountInput().element as HTMLInputElement).value).toBe("3600");
    expect(
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_scheduled_transactions").length,
    ).toBeGreaterThanOrEqual(2);

    await formButton("policy-agreement-submit").trigger("click");
    await flushPromises();
    expect(createAttempts).toBe(2);
    expect(
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "update_scheduled_transaction_status").length,
    ).toBe(1);
    expect(wrapper.find('[data-testid="policy-agreement-form"]').exists()).toBe(false);
  });

  it("防重入：创建在途时再次点击提交不再重复创建（只发一次 create）", async () => {
    let resolveCreate!: (v: string) => void;
    wireInvokeSeam({
      defaults: { list_policies: [policy], list_policy_stats: [] },
      overrides: {
        list_scheduled_transactions: () => plans,
        create_scheduled_transaction: () =>
          new Promise<string>((resolve) => {
            resolveCreate = resolve;
          }),
      },
    });
    const wrapper = mountSection();
    await flushPromises();
    await wrapper.find('[data-testid="policy-agreement-add"]').trigger("click");
    await flushPromises();
    await amountInput().setValue("3000");
    await selectAccount(wrapper);
    const submitBtn = formButton("policy-agreement-submit");
    await submitBtn.trigger("click");
    await submitBtn.trigger("click");
    await flushPromises();
    const createCount = () =>
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_scheduled_transaction").length;
    expect(createCount()).toBe(1);
    resolveCreate("plan-new");
    await flushPromises();
    expect(createCount()).toBe(1);
  });

  it("金额非法时提交：警告且不发起任何写入", async () => {
    plans = [];
    const wrapper = mountSection();
    await flushPromises();
    await wrapper.find('[data-testid="policy-agreement-add"]').trigger("click");
    await flushPromises();
    await amountInput().setValue("0");
    await selectAccount(wrapper);

    await formButton("policy-agreement-submit").trigger("click");
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_scheduled_transaction")).toBe(
      false,
    );
  });

  it("活跃协议区有查看定时计划深链入口，周期预览文案随字段更新（#17/#20）", async () => {
    pushMock.mockClear();
    plans = [
      makeSegment({
        id: "plan-1",
        status: "active",
        amount_cents: 300_000,
        created_at: "2026-01-01T00:00:00Z",
      }),
    ];
    const wrapper = mountSection();
    await flushPromises();
    const link = wrapper.find('[data-testid="policy-agreement-plan-link"]');
    expect(link.exists()).toBe(true);
    await link.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "scheduled", query: { focus: "plan-1" } });

    expect(wrapper.find('[data-testid="policy-agreement-cancel-plan"]').exists()).toBe(true);
    fireProp(wrapper.findComponent(NPopconfirm), "onPositiveClick");
    await flushPromises();
    const cancelCall = mockInvoke.mock.calls.find(
      ([cmd]) => cmd === "update_scheduled_transaction_status",
    );
    expect(cancelCall).toBeTruthy();
    expect(cancelCall![1]).toMatchObject({ input: { id: "plan-1", new_status: "cancelled" } });

    await wrapper.find('[data-testid="policy-agreement-rebuild-open"]').trigger("click");
    await flushPromises();
    const example = wrapper.find('[data-testid="policy-agreement-recurrence-example"]');
    expect(example.exists()).toBe(true);
    expect(example.text()).toContain("示例");
  });

  it("协议金额非法文本字段错误红显且不发起创建（#14）", async () => {
    const wrapper = mountSection();
    await flushPromises();
    await wrapper.find('[data-testid="policy-agreement-add"]').trigger("click");
    await flushPromises();
    const input = amountInput();
    await input.setValue("abc");
    await input.trigger("blur");
    await flushPromises();
    const root = (input.element as HTMLElement).closest(".n-input")!;
    expect(root.classList.contains("n-input--error-status")).toBe(true);
    await selectAccount(wrapper);
    await formButton("policy-agreement-submit").trigger("click");
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_scheduled_transaction")).toBe(
      false,
    );
  });

  it("加载失败：内联警告+重试，隐藏表格与新建/改价按钮，不伪装空态（#12）", async () => {
    let fail = true;
    wireInvokeSeam({
      defaults: { list_policies: [policy], list_policy_stats: [] },
      overrides: {
        list_scheduled_transactions: () =>
          fail ? Promise.reject(new Error("网络断开")) : Promise.resolve(plans),
      },
    });
    const wrapper = mountSection();
    await flushPromises();
    expect(wrapper.find('[data-testid="policy-agreement-load-error"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="policy-agreement-load-error"]').text()).toContain(
      "网络断开",
    );
    expect(wrapper.find('[data-testid="policy-agreement-add"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="policy-agreement-rebuild-open"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="policy-agreement-segments"]').exists()).toBe(false);

    fail = false;
    await wrapper.find('[data-testid="policy-agreement-retry"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="policy-agreement-load-error"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="policy-agreement-add"]').exists()).toBe(true);
  });

  it("改价：拉到下期扣款日后才展开表单（按钮 loading 期间表单不出现）（#12）", async () => {
    plans = [
      makeSegment({
        id: "plan-1",
        status: "active",
        amount_cents: 300_000,
        created_at: "2026-01-01T00:00:00Z",
      }),
    ];
    let resolveDetail!: (v: ScheduledTransactionDetail) => void;
    wireInvokeSeam({
      defaults: { list_policies: [policy], list_policy_stats: [] },
      overrides: {
        list_scheduled_transactions: () => plans,
        get_scheduled_transaction_detail: (args) =>
          new Promise<ScheduledTransactionDetail>((resolve) => {
            resolveDetail = (v) => resolve(v);
            void args;
          }),
      },
    });
    const wrapper = mountSection();
    await flushPromises();
    const btn = wrapper.find('[data-testid="policy-agreement-rebuild-open"]');
    await btn.trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="policy-agreement-form"]').exists()).toBe(false);
    resolveDetail(detailFor("plan-1"));
    await flushPromises();
    expect(wrapper.find('[data-testid="policy-agreement-form"]').exists()).toBe(true);
  });
});
