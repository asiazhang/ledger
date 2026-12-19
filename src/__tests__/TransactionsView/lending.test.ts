import {
  mountView,
  setAccountDb,
  setTxnDb,
  makeTxn,
  bodyRows,
  openMenuOnRow,
  selectRowMenu,
} from "./common";
import { mockInvoke } from "@ledger/test-support/invoke-mock";
import { describe, it, expect, beforeEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { NButton, NInput, NModal, NSelect } from "naive-ui";
import { useReferenceStore } from "@/stores/reference";
import LendingForm from "@/transaction/LendingForm.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import TransferForm from "@/transaction/TransferForm.vue";
import TransactionForm from "@/transaction/TransactionForm.vue";
import type { Account } from "@ledger/types";

const lendingAccounts: Account[] = [
  { id: "acc-cash", name: "现金", type: "cash" },
  { id: "acc-bank", name: "银行", type: "bank" },
  { id: "acc-recv-zhang", name: "借出·张三", type: "receivable" },
  { id: "acc-debt-li", name: "借入·李四", type: "debt" },
].map((a) => ({
  currency_code: "CNY",
  initial_balance_cents: 0,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  version: 1,
  device_id: "test",
  is_deleted: false,
  is_hidden: false,
  ...a,
})) as Account[];

beforeEach(async () => {
  setAccountDb(lendingAccounts);
  await useReferenceStore().refresh();
});

describe("交易列表借贷类型标签（issue #374：transfer 派生视角，不新增 kind）", () => {
  beforeEach(() => {
    setTxnDb([
      makeTxn(1, "acc-cash", {
        kind: "transfer",
        to_account_id: "acc-recv-zhang",
        note: "借给张三",
      }),
      makeTxn(2, "acc-recv-zhang", {
        kind: "transfer",
        to_account_id: "acc-cash",
        note: "张三还钱",
      }),
      makeTxn(3, "acc-debt-li", {
        kind: "transfer",
        to_account_id: "acc-cash",
        note: "向李四借入",
      }),
      makeTxn(4, "acc-cash", { kind: "transfer", to_account_id: "acc-debt-li", note: "还李四" }),
      makeTxn(5, "acc-cash", { kind: "transfer", to_account_id: "acc-bank", note: "普通转账" }),
      makeTxn(6, "acc-cash", { kind: "expense", note: "午饭" }),
    ]);
  });

  it("借贷转账显示借出/收回/借入/还款专属文案，普通转账仍显示转账、支出不变", async () => {
    const wrapper = await mountView();
    const kindTexts = bodyRows(wrapper).map((r) => r.findAll(".n-data-table-td")[1].text());
    expect(kindTexts).toEqual(["借出", "收回", "借入", "还款", "转账", "支出"]);
  });
});

describe("交易列表借贷编辑形态识别（issue #374）", () => {
  beforeEach(() => {
    setTxnDb([
      makeTxn(1, "acc-cash", {
        kind: "transfer",
        to_account_id: "acc-recv-zhang",
        note: "借给张三",
      }),
      makeTxn(2, "acc-cash", { kind: "transfer", to_account_id: "acc-bank", note: "普通转账" }),
    ]);
  });

  function editModal(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAllComponents(NModal).find((m) => m.props("title") === "编辑交易")!;
  }

  async function openEditModal(wrapper: ReturnType<typeof mount>, index = 0) {
    await openMenuOnRow(wrapper, index);
    await selectRowMenu(wrapper, "edit");
  }

  it("借贷转账编辑：以借贷变体回填（LendingForm），普通转账仍走转账表单", async () => {
    const wrapper = await mountView();
    await openEditModal(wrapper, 0);
    expect(editModal(wrapper).props("show")).toBe(true);
    const form = wrapper.findComponent(TransactionForm);
    const lending = form.findComponent(LendingForm);
    expect(lending.exists()).toBe(true);
    expect(form.findComponent(TransferForm).exists()).toBe(false);
    const dirButtons = lending
      .findAllComponents(NButton)
      .filter((b) => ["借出", "收回", "借入", "还款"].includes(b.text()));
    expect(dirButtons.map((b) => b.text())).toEqual(["借出", "收回", "借入", "还款"]);
    const active = dirButtons.find((b) => b.props("type") === "primary");
    expect(active?.text()).toBe("借出");
    const selects = lending.findAllComponents(PinyinSelect);
    const [fromSelect, toSelect] = selects.map((s) => s.findComponent(NSelect));
    expect(fromSelect.props("value")).toBe("acc-cash");
    expect(toSelect.props("value")).toBe("acc-recv-zhang");
    expect((lending.find('input[placeholder="金额"]').element as HTMLInputElement).value).toBe("1");
  });

  it("普通转账编辑仍分派 TransferForm（不误判为借贷）", async () => {
    const wrapper = await mountView();
    await openEditModal(wrapper, 1);
    const form = wrapper.findComponent(TransactionForm);
    expect(form.findComponent(TransferForm).exists()).toBe(true);
    expect(form.findComponent(LendingForm).exists()).toBe(false);
  });
});

describe("记一笔借贷入口完整链路（issue #374）", () => {
  async function openLendModal(wrapper: ReturnType<typeof mount>, label: string) {
    const arrow = wrapper.find('button[aria-label="更多记账类型"]');
    await arrow.trigger("click");
    await flushPromises();
    const item = [...document.body.querySelectorAll(".n-dropdown-option")].find(
      (el) => el.textContent?.trim() === label,
    );
    expect(item, `下拉菜单中应存在「${label}」项`).toBeDefined();
    (item!.querySelector(".n-dropdown-option-body") as HTMLElement).click();
    await flushPromises();
  }

  it("「借出」入口：账户下拉按方向过滤（转出=资金账户/转入=借出款），提交落 transfer 与转账同构", async () => {
    const wrapper = await mountView();
    await openLendModal(wrapper, "借出");
    expect(wrapper.findComponent(NModal).props("title")).toBe("记一笔 · 借出");
    const form = wrapper.findComponent(TransactionForm).findComponent(LendingForm);

    const selects = form.findAllComponents(PinyinSelect);
    const [fromSelect, toSelect] = selects.map((s) => s.findComponent(NSelect));
    const fromOptions = fromSelect.props("options") as Array<{ value: string }>;
    const toOptions = toSelect.props("options") as Array<{ value: string }>;
    expect(fromOptions.map((o) => o.value)).toEqual(["acc-cash", "acc-bank"]);
    expect(toOptions.map((o) => o.value)).toEqual(["acc-recv-zhang"]);

    fromSelect.vm.$emit("update:value", "acc-cash");
    toSelect.vm.$emit("update:value", "acc-recv-zhang");
    form.find('input[placeholder="金额"]').setValue("1000");
    await flushPromises();
    const base = mockInvoke.getMockImplementation()!;
    mockInvoke.mockImplementationOnce((cmd: string, args?: Record<string, unknown>) =>
      cmd === "create_transaction" ? Promise.resolve("new-id") : base(cmd, args),
    );
    const submitBtn = form.findAllComponents(NButton).find((b) => b.text() === "记借出")!;
    await submitBtn.trigger("click");
    await flushPromises();

    const createCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction");
    expect(createCalls).toHaveLength(1);
    const [, args] = createCalls[0] as [string, { input: Record<string, unknown> }];
    expect(args.input).toMatchObject({
      kind: "transfer",
      amount_cents: 100000,
      currency_code: "CNY",
      account_id: "acc-cash",
      to_account_id: "acc-recv-zhang",
    });
  });

  it("「借入」入口预置反向过滤（转出=负债/转入=资金账户）", async () => {
    const wrapper = await mountView();
    await openLendModal(wrapper, "借入");
    expect(wrapper.findComponent(NModal).props("title")).toBe("记一笔 · 借入");
    const form = wrapper.findComponent(TransactionForm).findComponent(LendingForm);
    const selects = form.findAllComponents(PinyinSelect);
    const [fromSelect, toSelect] = selects.map((s) => s.findComponent(NSelect));
    const fromOptions = fromSelect.props("options") as Array<{ value: string }>;
    const toOptions = toSelect.props("options") as Array<{ value: string }>;
    expect(fromOptions.map((o) => o.value)).toEqual(["acc-debt-li"]);
    expect(toOptions.map((o) => o.value)).toEqual(["acc-cash", "acc-bank"]);
  });

  it("「借出」入口暴露商户输入位：自由文本提交即建商户并携带 id", async () => {
    const wrapper = await mountView();
    await openLendModal(wrapper, "借出");
    const form = wrapper.findComponent(TransactionForm).findComponent(LendingForm);
    const selects = form.findAllComponents(PinyinSelect);
    expect(selects).toHaveLength(3);
    expect(form.text()).toContain("商户");
    const [fromSelect, toSelect, merchantSelect] = selects;
    fromSelect.vm.$emit("update:value", "acc-cash");
    toSelect.vm.$emit("update:value", "acc-recv-zhang");
    merchantSelect.vm.$emit("update:value", "魏有鼎");
    form.find('input[placeholder="金额"]').setValue("1000");
    await flushPromises();

    const base = mockInvoke.getMockImplementation()!;
    mockInvoke.mockImplementationOnce((cmd: string, args?: Record<string, unknown>) =>
      cmd === "create_merchant" ? Promise.resolve("mch-new") : base(cmd, args),
    );
    mockInvoke.mockImplementationOnce((cmd: string, args?: Record<string, unknown>) =>
      cmd === "create_transaction" ? Promise.resolve("new-id") : base(cmd, args),
    );
    const submitBtn = form.findAllComponents(NButton).find((b) => b.text() === "记借出")!;
    await submitBtn.trigger("click");
    await flushPromises();

    expect(mockInvoke).toHaveBeenCalledWith("create_merchant", { input: { name: "魏有鼎" } });
    const createCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction");
    expect(createCalls).toHaveLength(1);
    const [, args] = createCalls[0] as [string, { input: Record<string, unknown> }];
    expect(args.input).toMatchObject({ kind: "transfer", merchant_id: "mch-new" });
  });
});

describe("借贷金额字段错误态（ADR-0058 / issue #416，共享接缝装配验证）", () => {
  async function openLendModal(wrapper: ReturnType<typeof mount>, label: string) {
    const arrow = wrapper.find('button[aria-label="更多记账类型"]');
    await arrow.trigger("click");
    await flushPromises();
    const item = [...document.body.querySelectorAll(".n-dropdown-option")].find(
      (el) => el.textContent?.trim() === label,
    );
    expect(item, `下拉菜单中应存在「${label}」项`).toBeDefined();
    (item!.querySelector(".n-dropdown-option-body") as HTMLElement).click();
    await flushPromises();
  }

  function amountInput(form: ReturnType<typeof mount>) {
    return form.find('input[placeholder="金额"]');
  }

  function hasErrorStatus(form: ReturnType<typeof mount>) {
    const el = amountInput(form).element.closest(".n-input");
    expect(el).not.toBeNull();
    return (el as Element).classList.contains("n-input--error-status");
  }

  function submitButton(form: ReturnType<typeof mount>, label: string) {
    return form.findAllComponents(NButton).find((b) => b.text() === label)!;
  }

  it("金额输入解析失败文本（4.30发）即时红显、记借出禁用、非法文本原样保留", async () => {
    const wrapper = await mountView();
    await openLendModal(wrapper, "借出");
    const form = wrapper.findComponent(TransactionForm).findComponent(LendingForm);
    await amountInput(form).setValue("4.30发");
    expect(hasErrorStatus(form)).toBe(true);
    expect(submitButton(form, "记借出").attributes("disabled")).toBeDefined();
    expect((amountInput(form).element as HTMLInputElement).value).toBe("4.30发");
  });

  it("清空失焦红、修正解除、记借出恢复可点", async () => {
    const wrapper = await mountView();
    await openLendModal(wrapper, "借出");
    const form = wrapper.findComponent(TransactionForm).findComponent(LendingForm);
    await amountInput(form).setValue("100");
    await amountInput(form).setValue("");
    expect(hasErrorStatus(form)).toBe(false);
    await amountInput(form).trigger("blur");
    expect(hasErrorStatus(form)).toBe(true);
    await amountInput(form).setValue("100");
    expect(hasErrorStatus(form)).toBe(false);
    expect(submitButton(form, "记借出").attributes("disabled")).toBeUndefined();
  });

  it("方向动态 hint 随所选方向变化且币种锁定有说明（#2308）", async () => {
    const wrapper = await mountView();
    await openLendModal(wrapper, "借出");
    const form = wrapper.findComponent(TransactionForm).findComponent(LendingForm);
    expect(form.get('[data-testid="lending-direction-hint"]').text()).toContain("借出款");
    expect(form.get('[data-testid="lending-currency-hint"]').text()).toContain("转出账户");
    await form
      .findAllComponents(NButton)
      .find((b) => b.text() === "借入")!
      .trigger("click");
    expect(form.get('[data-testid="lending-direction-hint"]').text()).toContain("负债");
  });

  it("金额框 autofocus 且回车成单（issue #2300）", async () => {
    const wrapper = await mountView();
    await openLendModal(wrapper, "借出");
    const form = wrapper.findComponent(TransactionForm).findComponent(LendingForm);
    expect(form.findAllComponents(NInput)[0].props("autofocus")).toBe(true);
    const selects = form.findAllComponents(PinyinSelect);
    const [fromSelect, toSelect] = selects.map((s) => s.findComponent(NSelect));
    fromSelect.vm.$emit("update:value", "acc-cash");
    toSelect.vm.$emit("update:value", "acc-recv-zhang");
    await amountInput(form).setValue("100");
    await flushPromises();
    amountInput(form).element.dispatchEvent(
      new KeyboardEvent("keyup", { key: "Enter", bubbles: true }),
    );
    await flushPromises();
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction")).toHaveLength(1);
  });

  it("保存尝试空值红显兜底，不发起提交（红态取代格式类 toast）", async () => {
    const wrapper = await mountView();
    await openLendModal(wrapper, "借出");
    const form = wrapper.findComponent(TransactionForm).findComponent(LendingForm);
    await submitButton(form, "记借出").trigger("click");
    await flushPromises();
    expect(hasErrorStatus(form)).toBe(true);
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction")).toHaveLength(0);
  });
});
