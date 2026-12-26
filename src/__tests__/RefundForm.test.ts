import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { deferred } from "@ledger/test-support/deferred";
import { mount, flushPromises } from "@vue/test-utils";
import { NInput, NSelect } from "naive-ui";
import { registerToastSink } from "@ledger/loadable";
import { useReferenceStore } from "@/stores/reference";
import RefundForm from "@/transaction/RefundForm.vue";
import type { Transaction, TransactionListResult } from "@ledger/types";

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

function makeRefund(id: string, amountCents: number): Transaction {
  return {
    ...fixedTx,
    id,
    kind: "refund",
    amount_cents: amountCents,
    amount_native_cents: amountCents,
    refund_of_transaction_id: fixedTx.id,
  };
}

describe("RefundForm.vue", () => {
  beforeEach(async () => {
    wireInvokeSeam({
      overrides: {
        list_transactions: { items: [], total: 0 },
      },
    });
    const store = useReferenceStore();
    await store.refresh();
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

  function listCalls() {
    return mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_transactions");
  }

  it("金额字段下说明退款抵减统计且可部分退款（#2308）", async () => {
    const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
    await flushPromises();
    const hint = wrapper.get('[data-testid="refund-stat-hint"]');
    expect(hint.text()).toContain("抵减");
    expect(hint.text()).toContain("部分退款");
    expect(hint.element.closest(".n-form-item-feedback")).not.toBeNull();
    expect(
      hint.element.closest(".n-form-item")!.querySelector('input[placeholder="退款金额"]'),
    ).not.toBeNull();
  });

  it("主要输入控件统一 280px 节奏，金额与币种同行合计 280px（#2500）", async () => {
    const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
    await flushPromises();
    const widths = wrapper
      .findAll(".n-input, .n-select, .n-tree-select")
      .map((el) => /width:\s*(\d+)px/.exec(el.attributes("style") ?? "")?.[1])
      .filter((w): w is string => w !== undefined);
    expect(new Set(widths)).toEqual(new Set(["160", "112", "280"]));
  });

  describe("精确关联查询与加载/失败态（#2607）", () => {
    it("按 refund_of_transaction_id 与 kinds=['refund'] 分页查询，不拉全量交易", async () => {
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      await flushPromises();
      expect(listCalls()).toHaveLength(1);
      expect(listCalls()[0][1]).toEqual({
        filter: {
          refund_of_transaction_id: fixedTx.id,
          kinds: ["refund"],
          page: 1,
          page_size: 100,
        },
      });
      expect(wrapper.find('[data-testid="refund-load-error"]').exists()).toBe(false);
    });

    it("关联退款超过 100 笔时按 total 翻页取齐并正确计算剩余可退", async () => {
      const page1 = Array.from({ length: 100 }, (_, i) => makeRefund(`r-${i}`, 10));
      const page2 = [makeRefund("r-100", 500)];
      wireInvokeSeam({
        overrides: {
          list_transactions: (args: { filter?: { page?: number } }) =>
            args?.filter?.page === 2 ? { items: page2, total: 101 } : { items: page1, total: 101 },
        },
      });
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      await flushPromises();
      expect(listCalls()).toHaveLength(2);
      expect(listCalls()[1][1]).toEqual({
        filter: {
          refund_of_transaction_id: fixedTx.id,
          kinds: ["refund"],
          page: 2,
          page_size: 100,
        },
      });
      expect(wrapper.text()).toContain("剩余可退");
      expect(wrapper.text()).toContain("15");
      expect(hasErrorStatus(wrapper)).toBe(true);
      expect(submitButton(wrapper).attributes("disabled")).toBeDefined();
    });

    it("加载中禁用提交按钮且回车不发起写入", async () => {
      const gate = deferred<TransactionListResult>();
      wireInvokeSeam({
        overrides: { list_transactions: () => gate.promise },
      });
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      expect(submitButton(wrapper).attributes("disabled")).toBeDefined();
      amountInput(wrapper).element.dispatchEvent(
        new KeyboardEvent("keyup", { key: "Enter", bubbles: true }),
      );
      await flushPromises();
      expect(createCalls()).toHaveLength(0);
      gate.resolve({ items: [], total: 0 });
      await flushPromises();
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
    });

    it("加载失败时显式告警、禁用提交（不静默归零、不弹重复 toast），点重试成功后恢复可用", async () => {
      const toastSpy = vi.fn();
      registerToastSink({ error: toastSpy });
      let attempt = 0;
      wireInvokeSeam({
        overrides: {
          list_transactions: () => {
            attempt += 1;
            if (attempt === 1) return Promise.reject(new Error("网络断开"));
            return Promise.resolve({ items: [makeRefund("r-1", 1000)], total: 1 });
          },
        },
      });
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      await flushPromises();
      const errAlert = wrapper.get('[data-testid="refund-load-error"]');
      expect(errAlert.text()).toContain("网络断开");
      expect(toastSpy).not.toHaveBeenCalled();
      expect(submitButton(wrapper).attributes("disabled")).toBeDefined();
      await errAlert.get('[data-testid="refund-retry"]').trigger("click");
      await flushPromises();
      expect(wrapper.find('[data-testid="refund-load-error"]').exists()).toBe(false);
      expect(wrapper.text()).toContain("超过剩余可退");
      expect(wrapper.text()).toContain("20");
    });
  });

  describe("字段错误态与行内退款（ADR-0058 / #415 / #2299 / #2500）", () => {
    it("输入非法文本即时红显、保存禁用、失焦不清空，修正后恢复", async () => {
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      await flushPromises();
      await amountInput(wrapper).setValue("4.30发");
      expect(hasErrorStatus(wrapper)).toBe(true);
      expect(submitButton(wrapper).attributes("disabled")).toBeDefined();
      await amountInput(wrapper).trigger("blur");
      expect((amountInput(wrapper).element as HTMLInputElement).value).toBe("4.30发");
      expect(hasErrorStatus(wrapper)).toBe(true);
      await amountInput(wrapper).setValue("4.30");
      expect(hasErrorStatus(wrapper)).toBe(false);
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
    });

    it("多个小数点（4.3.0）与超两位小数（4.305）同样即时红显", async () => {
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      await flushPromises();
      await amountInput(wrapper).setValue("4.3.0");
      expect(hasErrorStatus(wrapper)).toBe(true);
      await amountInput(wrapper).setValue("4.305");
      expect(hasErrorStatus(wrapper)).toBe(true);
    });

    it("清空后未失焦不红；失焦红；重新输入合法解除", async () => {
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      await flushPromises();
      expect((amountInput(wrapper).element as HTMLInputElement).value).toBe("30");
      await amountInput(wrapper).setValue("");
      expect(hasErrorStatus(wrapper)).toBe(false);
      await amountInput(wrapper).trigger("blur");
      expect(hasErrorStatus(wrapper)).toBe(true);
      await amountInput(wrapper).setValue("12");
      expect(hasErrorStatus(wrapper)).toBe(false);
    });

    it("纯零/负数不红、提交走业务类校验通道（不发起 create_transaction）", async () => {
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      await flushPromises();
      await amountInput(wrapper).setValue("0");
      expect(hasErrorStatus(wrapper)).toBe(false);
      await submitButton(wrapper).trigger("click");
      await flushPromises();
      expect(createCalls()).toHaveLength(0);
      await amountInput(wrapper).setValue("-5");
      await submitButton(wrapper).trigger("click");
      await flushPromises();
      expect(createCalls()).toHaveLength(0);
    });

    it("创建成功后表单不留潜伏红态", async () => {
      wireInvokeSeam({
        overrides: {
          list_transactions: { items: [], total: 0 },
          create_transaction: "refund-id",
        },
      });
      const wrapper = mount(RefundForm, { props: { fixedTarget: fixedTx } });
      await flushPromises();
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
      wireInvokeSeam({
        overrides: {
          list_transactions: { items: [], total: 0 },
          create_transaction: "refund-id",
        },
      });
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

    it("剩余可退提示与超额拦截：已退 10 元后显示剩余 20 元", async () => {
      wireInvokeSeam({
        overrides: {
          list_transactions: { items: [makeRefund("refund-1", 1000)], total: 1 },
        },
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
      wireInvokeSeam({
        overrides: {
          list_transactions: { items: [makeRefund("refund-1", 1000)], total: 1 },
        },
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

    it("无剩余可退时不显示快捷填充按钮（#2500）", async () => {
      wireInvokeSeam({
        overrides: {
          list_transactions: { items: [makeRefund("refund-full", 3000)], total: 1 },
        },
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
          list_transactions: { items: [], total: 0 },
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

  describe("币种随继承目标推导（issue #1770 / ADR-0134 决策 5）", () => {
    it("行内模式：币种随原交易币种显示且锁定", async () => {
      const usdFixedTx: Transaction = {
        ...fixedTx,
        id: "txn-usd",
        currency_code: "USD",
        amount_cents: 5000,
        amount_native_cents: 3600,
      };
      const wrapper = mount(RefundForm, { props: { fixedTarget: usdFixedTx } });
      await flushPromises();
      const locked = wrapper.findAllComponents(NSelect).filter((s) => s.props("disabled"));
      expect(locked.length).toBeGreaterThanOrEqual(1);
      expect(locked[0].props("value")).toBe("USD");
      expect(locked[0].props("disabled")).toBe(true);
    });
  });
});
