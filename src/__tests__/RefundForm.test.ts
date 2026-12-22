import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { deferred } from "@ledger/test-support/deferred";
import { mount, flushPromises } from "@vue/test-utils";
import { NInput, NSelect } from "naive-ui";
import { useReferenceStore } from "@/stores/reference";
import RefundForm from "@/transaction/RefundForm.vue";
import type { Transaction } from "@ledger/types";

const fixedTx: Transaction = {
  id: "txn-001",
  kind: "expense",
  amount_cents: 3000,
  currency_code: "CNY",
  amount_native_cents: 3000,
  fx_rate_used: null,
  fx_rate_source: null,
  source_order_no: null,
  account_id: "acc-1",
  to_account_id: null,
  funding_account_id: null,
  fundings: [],
  purchases: [],
  category_id: "cat-1",
  merchant_id: null,
  policy_id: null,
  loan_id: null,
  source: null,
  convert: null,
  refund_of_transaction_id: null,
  note: null,
  date: "2026-01-01",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  version: 1,
  device_id: "test",
  is_deleted: false,
};

describe("RefundForm.vue", () => {
  beforeEach(async () => {
    wireInvokeSeam({
      overrides: {},
    });
    const store = useReferenceStore();
    await store.refresh();
  });

  it("金额字段下说明退款抵减统计且可部分退款（#2308）", () => {
    const wrapper = mount(RefundForm);
    const hint = wrapper.get('[data-testid="refund-stat-hint"]');
    expect(hint.text()).toContain("抵减");
    expect(hint.text()).toContain("部分退款");
    expect(hint.element.closest(".n-form-item-feedback")).not.toBeNull();
    expect(
      hint.element.closest(".n-form-item")!.querySelector('input[placeholder="退款金额"]'),
    ).not.toBeNull();
  });

  it("主要输入控件统一 280px 节奏，金额与币种同行合计 280px（#2500）", () => {
    const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
    const widths = wrapper
      .findAll(".n-input, .n-select, .n-tree-select")
      .map((el) => /width:\s*(\d+)px/.exec(el.attributes("style") ?? "")?.[1])
      .filter((w): w is string => w !== undefined);
    expect(new Set(widths)).toEqual(new Set(["160", "112", "280"]));
  });

  function amountInput(wrapper: ReturnType<typeof mount>) {
    return wrapper.find('input[placeholder="退款金额"]');
  }

  function amountInputRoot(wrapper: ReturnType<typeof mount>) {
    const el = amountInput(wrapper).element.closest(".n-input");
    expect(el).not.toBeNull();
    return el as Element;
  }

  function hasErrorStatus(wrapper: ReturnType<typeof mount>) {
    return amountInputRoot(wrapper).classList.contains("n-input--error-status");
  }

  function submitButton(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll("button").find((b) => b.text() === "记退款")!;
  }

  function createCalls() {
    return mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction");
  }

  describe("字段错误态（ADR-0058 / #415）", () => {
    it("初始为空不红，保存按钮可点（搜索选择模式）", () => {
      const wrapper = mount(RefundForm);
      expect(hasErrorStatus(wrapper)).toBe(false);
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
    });

    it("输入解析失败文本（4.30发）即时红显、保存禁用、非法文本原样保留", async () => {
      const wrapper = mount(RefundForm);
      await amountInput(wrapper).setValue("4.30发");
      expect(hasErrorStatus(wrapper)).toBe(true);
      expect(submitButton(wrapper).attributes("disabled")).toBeDefined();
      expect((amountInput(wrapper).element as HTMLInputElement).value).toBe("4.30发");
    });

    it("多个小数点（4.3.0）与超两位小数（4.305）同样即时红显", async () => {
      const wrapper = mount(RefundForm);
      await amountInput(wrapper).setValue("4.3.0");
      expect(hasErrorStatus(wrapper)).toBe(true);
      await amountInput(wrapper).setValue("4.305");
      expect(hasErrorStatus(wrapper)).toBe(true);
    });

    it("非法文本失焦不清空、红态持续；修正后红态解除、保存恢复可点", async () => {
      const wrapper = mount(RefundForm);
      await amountInput(wrapper).setValue("4.30发");
      await amountInput(wrapper).trigger("blur");
      expect((amountInput(wrapper).element as HTMLInputElement).value).toBe("4.30发");
      expect(hasErrorStatus(wrapper)).toBe(true);
      expect(submitButton(wrapper).attributes("disabled")).toBeDefined();
      await amountInput(wrapper).setValue("4.30");
      expect(hasErrorStatus(wrapper)).toBe(false);
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
    });

    it("清空后未失焦不红；失焦红；重新输入合法解除（行内模式回填金额）", async () => {
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      expect((amountInput(wrapper).element as HTMLInputElement).value).toBe("30");
      expect(hasErrorStatus(wrapper)).toBe(false);
      await amountInput(wrapper).setValue("");
      expect(hasErrorStatus(wrapper)).toBe(false);
      await amountInput(wrapper).trigger("blur");
      expect(hasErrorStatus(wrapper)).toBe(true);
      await amountInput(wrapper).setValue("12");
      expect(hasErrorStatus(wrapper)).toBe(false);
    });

    it("保存尝试时空值红显兜底，不发起提交（格式类 toast 被红态取代）", async () => {
      const wrapper = mount(RefundForm);
      await submitButton(wrapper).trigger("click");
      expect(hasErrorStatus(wrapper)).toBe(true);
      expect(createCalls()).toHaveLength(0);
    });

    it("行内模式合法回填（30 元）不显示红态、保存可点", () => {
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      expect(hasErrorStatus(wrapper)).toBe(false);
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
    });

    it("纯零/负数不红、保存可点、提交走业务类校验通道（不发起 create_transaction）", async () => {
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      await amountInput(wrapper).setValue("0");
      expect(hasErrorStatus(wrapper)).toBe(false);
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
      await submitButton(wrapper).trigger("click");
      await flushPromises();
      expect(createCalls()).toHaveLength(0);
      await amountInput(wrapper).setValue("-5");
      expect(hasErrorStatus(wrapper)).toBe(false);
      await submitButton(wrapper).trigger("click");
      await flushPromises();
      expect(createCalls()).toHaveLength(0);
    });

    it("创建成功后表单不留潜伏红态（清空金额但初始为空不红，ADR-0058 决策 2）", async () => {
      wireInvokeSeam({ overrides: { create_transaction: "refund-id" } });
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      await amountInput(wrapper).setValue("");
      await submitButton(wrapper).trigger("click");
      expect(hasErrorStatus(wrapper)).toBe(true);
      expect(createCalls()).toHaveLength(0);
      await amountInput(wrapper).setValue("12");
      await amountInput(wrapper).trigger("blur");
      await submitButton(wrapper).trigger("click");
      await flushPromises();
      expect(createCalls()).toHaveLength(1);
      expect((amountInput(wrapper).element as HTMLInputElement).value).toBe("");
      expect(hasErrorStatus(wrapper)).toBe(false);
      expect(wrapper.emitted("created")).toHaveLength(1);
    });

    it("金额框 autofocus 且回车成单（issue #2300）", async () => {
      mockInvoke.mockClear();
      wireInvokeSeam({ overrides: { create_transaction: "refund-id" } });
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      expect(wrapper.findAllComponents(NInput)[0].props("autofocus")).toBe(true);
      await flushPromises();
      amountInput(wrapper).element.dispatchEvent(
        new KeyboardEvent("keyup", { key: "Enter", bubbles: true }),
      );
      await flushPromises();
      expect(createCalls()).toHaveLength(1);
      expect(wrapper.emitted("created")).toHaveLength(1);
    });

    it("剩余可退提示：已退 10 元后显示剩余 20 元，超额红框拦截且提交禁用（issue #2299）", async () => {
      const refundRow: Transaction = {
        ...fixedTx,
        id: "refund-1",
        kind: "refund",
        amount_cents: 1000,
        amount_native_cents: 1000,
        refund_of_transaction_id: "txn-001",
      };
      wireInvokeSeam({
        overrides: { list_transactions: { items: [fixedTx, refundRow], total: 2 } },
      });
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      await flushPromises();
      await amountInput(wrapper).setValue("12");
      expect(wrapper.text()).toContain("剩余可退");
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
      await amountInput(wrapper).setValue("21");
      expect(hasErrorStatus(wrapper)).toBe(true);
      expect(submitButton(wrapper).attributes("disabled")).toBeDefined();
      expect(wrapper.text()).toContain("超过剩余可退");
      await submitButton(wrapper).trigger("click");
      await flushPromises();
      expect(createCalls()).toHaveLength(0);
    });

    it("一键填入剩余可退：已退 10 元后点按钮金额框填 20 元（#2500）", async () => {
      const refundRow: Transaction = {
        ...fixedTx,
        id: "refund-1",
        kind: "refund",
        amount_cents: 1000,
        amount_native_cents: 1000,
        refund_of_transaction_id: "txn-001",
      };
      wireInvokeSeam({
        overrides: { list_transactions: { items: [fixedTx, refundRow], total: 2 } },
      });
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      await flushPromises();
      await amountInput(wrapper).setValue("12");
      const fill = wrapper.get('[data-testid="refund-fill-remaining"]');
      expect(fill.text()).toContain("填入剩余可退");
      await fill.trigger("click");
      expect((amountInput(wrapper).element as HTMLInputElement).value).toBe("20");
      expect(wrapper.find('[data-testid="refund-fill-remaining"]').exists()).toBe(false);
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
    });

    it("无剩余可退或未定目标时不显示快捷填充按钮（#2500）", async () => {
      const searchWrapper = mount(RefundForm);
      expect(searchWrapper.find('[data-testid="refund-fill-remaining"]').exists()).toBe(false);
      const refundRow: Transaction = {
        ...fixedTx,
        id: "refund-full",
        kind: "refund",
        amount_cents: 3000,
        amount_native_cents: 3000,
        refund_of_transaction_id: "txn-001",
      };
      wireInvokeSeam({
        overrides: { list_transactions: { items: [fixedTx, refundRow], total: 2 } },
      });
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      await flushPromises();
      await amountInput(wrapper).setValue("12");
      expect(wrapper.find('[data-testid="refund-fill-remaining"]').exists()).toBe(false);
    });

    it("在途重复点击只发一次退款写入（issue #2299）", async () => {
      const gate = deferred<string>();
      wireInvokeSeam({
        overrides: {
          list_transactions: { items: [fixedTx], total: 1 },
          create_transaction: () => gate.promise,
        },
      });
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      await flushPromises();
      await amountInput(wrapper).setValue("12");
      const btn = submitButton(wrapper);
      void btn.trigger("click");
      void btn.trigger("click");
      gate.resolve("refund-new");
      await flushPromises();
      expect(createCalls()).toHaveLength(1);
    });
  });
});

describe("RefundForm.vue 币种随继承目标推导（issue #1770 / ADR-0134 决策 5）", () => {
  const usdFixedTx: Transaction = {
    ...fixedTx,
    id: "txn-usd",
    currency_code: "USD",
    amount_cents: 5000,
    amount_native_cents: 3600,
  };

  function currencySelect(wrapper: ReturnType<typeof mount>) {
    const locked = wrapper.findAllComponents(NSelect).filter((s) => s.props("disabled"));
    expect(locked.length).toBeGreaterThanOrEqual(1);
    return locked[0];
  }

  it("行内模式：币种随原交易币种显示且锁定（不再恒 CNY）", async () => {
    const wrapper = mount(RefundForm, { props: { fixedTarget: usdFixedTx } });
    expect(currencySelect(wrapper).props("value")).toBe("USD");
    expect(currencySelect(wrapper).props("disabled")).toBe(true);
  });

  it("未定目标（搜索模式打开）：币种回落展示币种偏好且锁定", () => {
    const wrapper = mount(RefundForm);
    expect(currencySelect(wrapper).props("value")).toBe("CNY");
    expect(currencySelect(wrapper).props("disabled")).toBe(true);
  });
});
