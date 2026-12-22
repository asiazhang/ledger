import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { makeTransaction } from "./factories";
import { mount, flushPromises } from "@vue/test-utils";
import { NInput, NSelect } from "naive-ui";
import { useReferenceStore } from "@/stores/reference";
import TransferForm from "@/transaction/TransferForm.vue";
import type { Account, Transaction } from "@ledger/types";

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
];

describe("TransferForm.vue", () => {
  beforeEach(async () => {
    wireInvokeSeam({
      overrides: {
        list_accounts: mockAccounts,
      },
    });
    const store = useReferenceStore();
    await store.refresh();
  });

  it("挂载并显示提交按钮文本", () => {
    const wrapper = mount(TransferForm);
    expect(wrapper.text()).toContain("记转账");
  });

  it("主按钮与保存并再记一笔同属节奏容器末块按钮组（#2492）", () => {
    const wrapper = mount(TransferForm);
    const actions = wrapper.get('[data-testid="transfer-form-actions"]');
    expect(actions.text()).toContain("记转账");
    expect(actions.text()).toContain("保存并再记一笔");
    const slot = actions.element.parentElement;
    const space = slot?.parentElement;
    expect(space).not.toBeNull();
    expect(space!.classList.contains("n-space")).toBe(true);
    expect(space!.lastElementChild).toBe(slot);
  });

  it("币种灰框旁说明随转出账户推导且两端须同币种（#2308）", () => {
    const wrapper = mount(TransferForm);
    const hint = wrapper.get('[data-testid="transfer-currency-hint"]');
    expect(hint.text()).toContain("随转出账户推导");
    expect(hint.text()).toContain("同一币种");
    const item = hint.element.closest(".n-form-item");
    expect(item).not.toBeNull();
    expect(item!.querySelector('input[placeholder="金额"]')).not.toBeNull();
    expect(hint.element.closest(".n-form-item-feedback")).not.toBeNull();
  });

  it("主要输入控件统一 280px 节奏，金额与币种同行合计 280px（#2500）", () => {
    const wrapper = mount(TransferForm);
    const widths = wrapper
      .findAll(".n-input, .n-select, .n-tree-select")
      .map((el) => /width:\s*(\d+)px/.exec(el.attributes("style") ?? "")?.[1])
      .filter((w): w is string => w !== undefined);
    expect(new Set(widths)).toEqual(new Set(["160", "112", "280"]));
  });

  function amountInput(wrapper: ReturnType<typeof mount>) {
    return wrapper.find('input[placeholder="金额"]');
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
    return wrapper.findAll("button").find((b) => b.text() === "记转账" || b.text() === "保存修改")!;
  }

  function selectAccount(wrapper: ReturnType<typeof mount>, index: number, accountId: string) {
    return wrapper.findAllComponents(NSelect)[index].vm.$emit("update:value", accountId);
  }

  function createCalls() {
    return mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction");
  }

  describe("字段错误态（ADR-0058 / #415）", () => {
    const editingTx: Transaction = {
      id: "txn-1",
      kind: "transfer",
      amount_cents: 50000,
      currency_code: "CNY",
      amount_native_cents: 50000,
      fx_rate_used: null,
      fx_rate_source: null,
      source_order_no: null,
      account_id: "acc-1",
      to_account_id: "acc-2",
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
      note: null,
      date: "2026-02-01",
      created_at: "2026-02-01T00:00:00Z",
      updated_at: "2026-02-01T00:00:00Z",
      version: 1,
      device_id: "test",
      is_deleted: false,
    };

    it("初始为空不红，保存按钮可点", () => {
      const wrapper = mount(TransferForm);
      expect(hasErrorStatus(wrapper)).toBe(false);
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
    });

    it("输入解析失败文本（4.30发）即时红显、保存禁用、非法文本原样保留", async () => {
      const wrapper = mount(TransferForm);
      await amountInput(wrapper).setValue("4.30发");
      expect(hasErrorStatus(wrapper)).toBe(true);
      expect(submitButton(wrapper).attributes("disabled")).toBeDefined();
      expect((amountInput(wrapper).element as HTMLInputElement).value).toBe("4.30发");
    });

    it("多个小数点（4.3.0）与超两位小数（4.305）同样即时红显", async () => {
      const wrapper = mount(TransferForm);
      await amountInput(wrapper).setValue("4.3.0");
      expect(hasErrorStatus(wrapper)).toBe(true);
      await amountInput(wrapper).setValue("4.305");
      expect(hasErrorStatus(wrapper)).toBe(true);
    });

    it("非法文本失焦不清空、红态持续；修正后红态解除、保存恢复可点", async () => {
      const wrapper = mount(TransferForm);
      await amountInput(wrapper).setValue("4.30发");
      await amountInput(wrapper).trigger("blur");
      expect((amountInput(wrapper).element as HTMLInputElement).value).toBe("4.30发");
      expect(hasErrorStatus(wrapper)).toBe(true);
      expect(submitButton(wrapper).attributes("disabled")).toBeDefined();
      await amountInput(wrapper).setValue("4.30");
      expect(hasErrorStatus(wrapper)).toBe(false);
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
    });

    it("清空后未失焦不红；失焦红；重新输入合法解除", async () => {
      const wrapper = mount(TransferForm);
      await amountInput(wrapper).setValue("12");
      await amountInput(wrapper).setValue("");
      expect(hasErrorStatus(wrapper)).toBe(false);
      await amountInput(wrapper).trigger("blur");
      expect(hasErrorStatus(wrapper)).toBe(true);
      await amountInput(wrapper).setValue("12");
      expect(hasErrorStatus(wrapper)).toBe(false);
    });

    it("保存尝试时空值红显兜底，不发起提交（格式类 toast 被红态取代）", async () => {
      const wrapper = mount(TransferForm);
      await submitButton(wrapper).trigger("click");
      expect(hasErrorStatus(wrapper)).toBe(true);
      expect(createCalls()).toHaveLength(0);
    });

    it("编辑弹窗合法回填（500 元）不显示红态、保存可点", () => {
      const wrapper = mount(TransferForm, {
        props: { editing: editingTx },
      });
      expect((amountInput(wrapper).element as HTMLInputElement).value).toBe("500");
      expect(hasErrorStatus(wrapper)).toBe(false);
      expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
    });

    it("纯零/负数不红、保存可点、提交走业务类校验通道（不发起 create_transaction）", async () => {
      const wrapper = mount(TransferForm);
      await selectAccount(wrapper, 1, "acc-1");
      await selectAccount(wrapper, 2, "acc-2");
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
      wireInvokeSeam({
        overrides: {
          list_accounts: mockAccounts,
          create_transaction: "new-id",
        },
      });
      const wrapper = mount(TransferForm);
      await submitButton(wrapper).trigger("click");
      await amountInput(wrapper).setValue("12");
      await amountInput(wrapper).trigger("blur");
      await selectAccount(wrapper, 1, "acc-1");
      await selectAccount(wrapper, 2, "acc-2");
      await submitButton(wrapper).trigger("click");
      await flushPromises();
      expect(createCalls()).toHaveLength(1);
      expect((amountInput(wrapper).element as HTMLInputElement).value).toBe("");
      expect(hasErrorStatus(wrapper)).toBe(false);
    });

    it("金额框 autofocus 且回车成单（issue #2300）", async () => {
      mockInvoke.mockClear();
      wireInvokeSeam({
        overrides: { list_accounts: mockAccounts, create_transaction: "new-id" },
      });
      const wrapper = mount(TransferForm);
      expect(wrapper.findAllComponents(NInput)[0].props("autofocus")).toBe(true);
      await amountInput(wrapper).setValue("12");
      await selectAccount(wrapper, 1, "acc-1");
      await selectAccount(wrapper, 2, "acc-2");
      await flushPromises();
      amountInput(wrapper).element.dispatchEvent(
        new KeyboardEvent("keyup", { key: "Enter", bubbles: true }),
      );
      await flushPromises();
      expect(createCalls()).toHaveLength(1);
    });
  });

  describe("编辑保留行上商户（issue #875 / ADR-0092）", () => {
    const editingTxWithMerchant: Transaction = makeTransaction({
      id: "txn-m",
      kind: "transfer",
      account_id: "acc-1",
      to_account_id: "acc-2",
      funding_account_id: null,
      merchant_id: "mch-1",
      date: "2026-02-01",
    });

    it("表单不渲染商户输入位，但提交把原商户 id 原样带回", async () => {
      wireInvokeSeam({ overrides: { list_accounts: mockAccounts, update_transaction: undefined } });
      const wrapper = mount(TransferForm, { props: { editing: editingTxWithMerchant } });
      expect(wrapper.text()).not.toContain("商户");

      await submitButton(wrapper).trigger("click");
      await flushPromises();

      expect(mockInvoke).toHaveBeenCalledWith("update_transaction", {
        id: "txn-m",
        input: expect.objectContaining({ kind: "transfer", merchant_id: "mch-1" }),
      });
    });
  });
});

describe("TransferForm.vue 币种一致性联动（issue #1770 / ADR-0134 决策 5）", () => {
  const usdAccount = { ...mockAccounts[0], id: "acc-usd", name: "美元户", currency_code: "USD" };

  async function mountWithAccounts(accounts: Account[]) {
    wireInvokeSeam({ overrides: { list_accounts: accounts } });
    const store = useReferenceStore();
    await store.refresh();
    return mount(TransferForm);
  }

  function selectAt(wrapper: ReturnType<typeof mount>, index: number, accountId: string) {
    return wrapper.findAllComponents(NSelect)[index].vm.$emit("update:value", accountId);
  }

  function saveButton(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll("button").find((b) => b.text() === "保存修改" || b.text() === "记转账")!;
  }

  it("币种随转出账户推导并锁定：未选退展示币种偏好，选中显示账户币种", async () => {
    const wrapper = await mountWithAccounts([...mockAccounts, usdAccount]);
    const currencySelect = wrapper.findAllComponents(NSelect)[0];
    expect(currencySelect.props("disabled")).toBe(true);
    expect(currencySelect.props("value")).toBe("CNY");
    selectAt(wrapper, 1, "acc-usd");
    await flushPromises();
    expect(currencySelect.props("value")).toBe("USD");
  });

  it("转入候选随转出币种收窄；存量脏行两端异币种红显并禁用保存", async () => {
    const wrapper = await mountWithAccounts([...mockAccounts, usdAccount]);
    selectAt(wrapper, 1, "acc-1");
    await flushPromises();
    const toSelect = wrapper.findAllComponents(NSelect)[2];
    const toOptions = toSelect.props("options") as { value: string | number }[];
    expect(toOptions.map((o) => String(o.value))).toEqual(["acc-1", "acc-2"]);
    toSelect.vm.$emit("update:value", "acc-usd");
    await flushPromises();
    expect(toSelect.props("status")).toBe("error");
    expect(saveButton(wrapper).attributes("disabled")).toBeDefined();
    const anotherButton = wrapper.findAll("button").find((b) => b.text() === "保存并再记一笔")!;
    expect(anotherButton.attributes("disabled")).toBeDefined();
  });
});
