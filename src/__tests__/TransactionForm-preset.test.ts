import { describe, it, expect, beforeEach } from "vitest";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { NSelect } from "naive-ui";
import TransactionForm from "@/transaction/TransactionForm.vue";
import ExpenseIncomeForm from "@/transaction/ExpenseIncomeForm.vue";
import TransferForm from "@/transaction/TransferForm.vue";
import { useReferenceStore } from "@/stores/reference";
import type { Account } from "@ledger/types";

const mockAccounts: Account[] = [
  {
    id: "acc-1",
    name: "现金",
    type: "cash",
    currency_code: "CNY",
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    is_hidden: false,
    is_archived: false,
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
  {
    id: "acc-2",
    name: "银行",
    type: "bank",
    currency_code: "CNY",
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    is_hidden: false,
    is_archived: false,
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
  {
    id: "acc-card",
    name: "信用卡",
    type: "credit",
    currency_code: "CNY",
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    is_hidden: false,
    is_archived: false,
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
];

describe("TransactionForm preset 账户预填（#2565）", () => {
  beforeEach(async () => {
    wireInvokeSeam({ overrides: { list_accounts: mockAccounts } });
    await useReferenceStore().refresh();
  });

  async function clickSegment(wrapper: ReturnType<typeof mount>, label: string) {
    const switcher = wrapper.get('[data-testid="create-kind-switcher"]');
    const btn = switcher.findAll("button").find((b) => b.text().trim() === label)!;
    expect(btn, `切换器应有「${label}」段`).toBeDefined();
    await btn.trigger("click");
    await flushPromises();
  }

  function categoryAccountValue(wrapper: ReturnType<typeof mount>): unknown {
    return wrapper.findComponent(ExpenseIncomeForm).findAllComponents(NSelect)[1].props("value");
  }

  function transferAccountValues(wrapper: ReturnType<typeof mount>): unknown[] {
    return wrapper
      .findComponent(TransferForm)
      .findAllComponents(NSelect)
      .map((s) => s.props("value"));
  }

  it("expense preset：账户预填 preset；切收入保账户；切转账转出不保；切回支出按 preset 重新初始化", async () => {
    const wrapper = mount(TransactionForm, {
      props: { kind: "expense", preset: { accountId: "acc-1" } },
    });
    expect(categoryAccountValue(wrapper)).toBe("acc-1");

    await clickSegment(wrapper, "收入");
    expect(wrapper.findComponent(ExpenseIncomeForm).props("kind")).toBe("income");
    expect(categoryAccountValue(wrapper)).toBe("acc-1");

    await clickSegment(wrapper, "转账");
    expect(wrapper.findComponent(TransferForm).exists()).toBe(true);
    const [currency, from, to] = transferAccountValues(wrapper);
    expect(from).toBeNull();
    expect(to).toBeNull();
    expect(currency).toBeTypeOf("string");

    await clickSegment(wrapper, "支出");
    expect(wrapper.findComponent(ExpenseIncomeForm).props("kind")).toBe("expense");
    expect(categoryAccountValue(wrapper)).toBe("acc-1");
  });

  it("transfer 还款 preset：转入取 preset、转出为空；切支出不带账户；切回转账按 preset 重新初始化转入", async () => {
    const wrapper = mount(TransactionForm, {
      props: { kind: "transfer", preset: { toAccountId: "acc-card" } },
    });
    const [, from, to] = transferAccountValues(wrapper);
    expect(from).toBeNull();
    expect(to).toBe("acc-card");

    await clickSegment(wrapper, "支出");
    expect(categoryAccountValue(wrapper)).toBeNull();

    await clickSegment(wrapper, "转账");
    const [, fromAgain, toAgain] = transferAccountValues(wrapper);
    expect(fromAgain).toBeNull();
    expect(toAgain).toBe("acc-card");
  });

  it("无 preset：支出账户为空（缺省行为不变）", async () => {
    const wrapper = mount(TransactionForm, { props: { kind: "expense" } });
    expect(categoryAccountValue(wrapper)).toBeNull();
  });

  it("共享响应式 draft：跨段切换保留金额与备注，切出再切回不丢用户输入", async () => {
    const wrapper = mount(TransactionForm, { props: { kind: "expense" } });
    const amount = wrapper.find('input[placeholder="金额"]');
    const note = wrapper.find('input[placeholder="备注（可选）"]');
    await amount.setValue("66.5");
    await note.setValue("午餐AA");

    await clickSegment(wrapper, "收入");
    expect((wrapper.find('input[placeholder="金额"]').element as HTMLInputElement).value).toBe(
      "66.5",
    );
    expect(
      (wrapper.find('input[placeholder="备注（可选）"]').element as HTMLInputElement).value,
    ).toBe("午餐AA");

    await clickSegment(wrapper, "转账");
    expect((wrapper.find('input[placeholder="金额"]').element as HTMLInputElement).value).toBe(
      "66.5",
    );
    expect(
      (wrapper.find('input[placeholder="备注（可选）"]').element as HTMLInputElement).value,
    ).toBe("午餐AA");

    await clickSegment(wrapper, "借贷");
    expect((wrapper.find('input[placeholder="金额"]').element as HTMLInputElement).value).toBe(
      "66.5",
    );
    expect(
      (wrapper.find('input[placeholder="备注（可选）"]').element as HTMLInputElement).value,
    ).toBe("午餐AA");
  });

  it("prefill 模式首次挂载不被空 sharedDraft 覆盖，修改后切段保留新值", async () => {
    const prefill = {
      id: "txn-prefill",
      kind: "expense" as const,
      amount_cents: 4200,
      currency_code: "CNY",
      amount_native_cents: 4200,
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
      refund_of_transaction_id: null,
      note: "咖啡",
      date: "2026-01-05",
      created_at: "2026-01-05T00:00:00Z",
      updated_at: "2026-01-05T00:00:00Z",
      version: 1,
      device_id: "test",
      is_deleted: false,
      source: null,
      convert: null,
    };
    const wrapper = mount(TransactionForm, { props: { kind: "expense", prefill } });
    expect((wrapper.find('input[placeholder="金额"]').element as HTMLInputElement).value).toBe(
      "42",
    );
    expect(
      (wrapper.find('input[placeholder="备注（可选）"]').element as HTMLInputElement).value,
    ).toBe("咖啡");

    await wrapper.find('input[placeholder="金额"]').setValue("55");
    await clickSegment(wrapper, "转账");
    expect((wrapper.find('input[placeholder="金额"]').element as HTMLInputElement).value).toBe(
      "55",
    );
    expect(
      (wrapper.find('input[placeholder="备注（可选）"]').element as HTMLInputElement).value,
    ).toBe("咖啡");
  });

  it("保存并再记一笔成功后清空 sharedDraft，切段不再复活已提交金额", async () => {
    wireInvokeSeam({
      overrides: { list_accounts: mockAccounts, create_transaction: "new-id" },
    });
    const wrapper = mount(TransactionForm, {
      props: { kind: "expense", preset: { accountId: "acc-1" } },
    });
    const policySelect = wrapper.findComponent(ExpenseIncomeForm).findAllComponents(NSelect)[3];
    policySelect.vm.$emit("update:value", "pol-1");
    await flushPromises();
    await wrapper.find('input[placeholder="金额"]').setValue("88");
    await wrapper.find('input[placeholder="备注（可选）"]').setValue("已提交");
    const anotherBtn = wrapper.findAll("button").find((b) => b.text().includes("保存并再记一笔"))!;
    await anotherBtn.trigger("click");
    await flushPromises();
    expect((wrapper.find('input[placeholder="金额"]').element as HTMLInputElement).value).toBe("");
    expect(
      wrapper.findComponent(ExpenseIncomeForm).findAllComponents(NSelect)[3].props("value"),
    ).toBeNull();

    await clickSegment(wrapper, "转账");
    expect((wrapper.find('input[placeholder="金额"]').element as HTMLInputElement).value).toBe("");
    expect(
      (wrapper.find('input[placeholder="备注（可选）"]').element as HTMLInputElement).value,
    ).toBe("");
  });

  it("离开收支大类后清空 merchantRef/policyId，切回不再残留", async () => {
    const wrapper = mount(TransactionForm, { props: { kind: "expense" } });
    const selects = wrapper.findComponent(ExpenseIncomeForm).findAllComponents(NSelect);
    selects[2].vm.$emit("update:value", "mch-new");
    selects[3].vm.$emit("update:value", "pol-1");
    await flushPromises();

    await clickSegment(wrapper, "收入");
    const incomeSelects = wrapper.findComponent(ExpenseIncomeForm).findAllComponents(NSelect);
    expect(incomeSelects[2].props("value")).toBe("mch-new");
    expect(incomeSelects[3].props("value")).toBe("pol-1");

    await clickSegment(wrapper, "转账");
    await clickSegment(wrapper, "支出");
    const resetSelects = wrapper.findComponent(ExpenseIncomeForm).findAllComponents(NSelect);
    expect(resetSelects[2].props("value")).toBeNull();
    expect(resetSelects[3].props("value")).toBeNull();
  });
});
