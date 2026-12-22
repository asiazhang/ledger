import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { deferred } from "@ledger/test-support/deferred";
import { useTransferForm } from "@/transaction/useTransferForm";
import { useReferenceStore } from "@/stores/reference";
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

const REFERENCE_OVERRIDES = {
  list_accounts: mockAccounts,
};

describe("useTransferForm", () => {
  beforeEach(() => {
    wireInvokeSeam({ overrides: { ...REFERENCE_OVERRIDES } });
  });

  it("submit 校验：转出转入账户相同时提示警告（不调用写入命令）", async () => {
    const form = useTransferForm();
    form.accountId.value = "acc-1";
    form.toAccountId.value = "acc-1";
    form.amountText.value = "100";

    await expect(form.submit()).resolves.toBeUndefined();
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction")).toHaveLength(0);
  });

  it("submit 调用 api.createTransaction（创建路径）", async () => {
    wireInvokeSeam({ overrides: { ...REFERENCE_OVERRIDES, create_transaction: "new-txn-id" } });
    const form = useTransferForm();
    form.accountId.value = "acc-1";
    form.toAccountId.value = "acc-2";
    form.amountText.value = "200";

    await form.submit();

    expect(mockInvoke).toHaveBeenCalledWith("create_transaction", {
      input: expect.objectContaining({ kind: "transfer" }),
    });
  });

  it("保存并再记一笔：保留已选历史日期，第二笔仍用该日期", async () => {
    wireInvokeSeam({ overrides: { ...REFERENCE_OVERRIDES, create_transaction: "new-txn-id" } });
    const onCreated = vi.fn();
    const form = useTransferForm({ onCreated });
    const historicalDate = new Date(2026, 0, 15).getTime();
    form.accountId.value = "acc-1";
    form.toAccountId.value = "acc-2";
    form.amountText.value = "200";
    form.date.value = historicalDate;

    await form.submitAndRecordAnother();

    expect(form.date.value).toBe(historicalDate);
    expect(onCreated).not.toHaveBeenCalled();
    expect(form.amountText.value).toBe("");
    const createsAfterFirst = mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction");
    expect(createsAfterFirst).toHaveLength(1);
    expect((createsAfterFirst[0][1] as { input: { date: string } }).input.date).toBe("2026-01-15");

    form.amountText.value = "50";
    await form.submit();

    const creates = mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction");
    expect(creates).toHaveLength(2);
    expect((creates[1][1] as { input: { date: string } }).input.date).toBe("2026-01-15");
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  describe("编辑模式（issue #178）", () => {
    const editingTx: Transaction = {
      id: "txn-100",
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
      note: "房租",
      date: "2026-03-01",
      created_at: "2026-03-01T00:00:00Z",
      updated_at: "2026-03-01T00:00:00Z",
      version: 3,
      device_id: "test",
      is_deleted: false,
    };

    it("创建时按既有交易回填全部业务字段", () => {
      const form = useTransferForm({ editing: () => editingTx });
      expect(form.amountText.value).toBe("500");
      expect(form.currencyCode.value).toBe("CNY");
      expect(form.accountId.value).toBe("acc-1");
      expect(form.toAccountId.value).toBe("acc-2");
      expect(form.note.value).toBe("房租");
      expect(new Date(form.date.value).toISOString().slice(0, 10)).toBe("2026-03-01");
    });

    it("submit 走更新命令：同形入参（无幂等键）+ 交易 id，成功触发 onUpdated", async () => {
      wireInvokeSeam({ overrides: { ...REFERENCE_OVERRIDES, update_transaction: undefined } });
      const onCreated = vi.fn();
      const onUpdated = vi.fn();
      const form = useTransferForm({
        onCreated,
        onUpdated,
        editing: () => ({ ...editingTx, source_order_no: "JD-9001" }),
      });
      form.toAccountId.value = "acc-1";
      form.accountId.value = "acc-2";
      form.amountText.value = "300";

      await form.submit();

      expect(mockInvoke).toHaveBeenCalledWith("update_transaction", {
        id: "txn-100",
        input: expect.objectContaining({
          kind: "transfer",
          account_id: "acc-2",
          to_account_id: "acc-1",
          funding_account_id: null,
          note: "房租",
          source_order_no: "JD-9001",
        }),
      });
      expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction")).toHaveLength(0);
      expect(onUpdated).toHaveBeenCalledTimes(1);
      expect(onCreated).not.toHaveBeenCalled();
    });

    it("提交失败不重置已填内容且不触发 onUpdated", async () => {
      wireInvokeSeam({
        overrides: {
          ...REFERENCE_OVERRIDES,
          update_transaction: () => Promise.reject("转账必须指定目标账户"),
        },
      });
      const onUpdated = vi.fn();
      const form = useTransferForm({ onUpdated, editing: () => editingTx });
      form.toAccountId.value = null;

      await expect(form.submit()).resolves.toBeUndefined();

      expect(onUpdated).not.toHaveBeenCalled();
      expect(form.amountText.value).toBe("500");
      expect(form.note.value).toBe("房租");
    });
  });

  describe("币种一致性联动（issue #1770 / ADR-0134 决策 5）", () => {
    const usdAccount: Account = {
      ...mockAccounts[0],
      id: "acc-usd",
      name: "美元户",
      currency_code: "USD",
    };

    async function formWithUsd() {
      wireInvokeSeam({ overrides: { list_accounts: [...mockAccounts, usdAccount] } });
      await useReferenceStore().refresh();
      return useTransferForm();
    }

    it("币种随转出账户推导：未选退展示币种偏好，选 USD 户变 USD（先例：useInvestmentForm）", async () => {
      const form = await formWithUsd();
      expect(form.currencyCode.value).toBe("CNY");
      form.accountId.value = "acc-usd";
      expect(form.currencyCode.value).toBe("USD");
    });

    it("转入候选随转出币种收窄；未选转出前不收窄", async () => {
      const form = await formWithUsd();
      expect(form.toAccountOptions.value.map((o) => o.value)).toEqual([
        "acc-1",
        "acc-2",
        "acc-usd",
      ]);
      form.accountId.value = "acc-usd";
      expect(form.toAccountOptions.value.map((o) => o.value)).toEqual(["acc-usd"]);
    });

    it("存量脏行编辑回填两端异币种：toEndCurrencyError 即时置位，submit 静默中止不发命令", async () => {
      wireInvokeSeam({ overrides: { list_accounts: [...mockAccounts, usdAccount] } });
      await useReferenceStore().refresh();
      const onUpdated = vi.fn();
      const dirty: Transaction = {
        id: "txn-dirty",
        kind: "transfer",
        amount_cents: 50000,
        currency_code: "CNY",
        amount_native_cents: 50000,
        fx_rate_used: null,
        fx_rate_source: null,
        source_order_no: null,
        account_id: "acc-1",
        to_account_id: "acc-usd",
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
        note: "房租",
        date: "2026-03-01",
        created_at: "2026-03-01T00:00:00Z",
        updated_at: "2026-03-01T00:00:00Z",
        version: 3,
        device_id: "test",
        is_deleted: false,
      };
      const form = useTransferForm({ editing: () => dirty, onUpdated });
      expect(form.toEndCurrencyError.value).toBe(true);

      await form.submit();

      expect(onUpdated).not.toHaveBeenCalled();
      expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "update_transaction")).toHaveLength(0);
    });
  });

  describe("账户归档（spec #1952 / ADR-0142 决策 4）：选择面排除 + 编辑面补值", () => {
    const archivedFrom: Account = {
      ...mockAccounts[0],
      id: "acc-arch-from",
      name: "旧储蓄卡",
      type: "bank",
      is_archived: true,
    };
    const archivedTo: Account = {
      ...mockAccounts[1],
      id: "acc-arch-to",
      name: "旧工资卡",
      is_archived: true,
    };

    async function formWithArchived() {
      wireInvokeSeam({ overrides: { list_accounts: [...mockAccounts, archivedFrom, archivedTo] } });
      await useReferenceStore().refresh();
      return useTransferForm();
    }

    function editingTransfer(accountId: string, toAccountId: string): Transaction {
      return {
        ...editingTx,
        account_id: accountId,
        to_account_id: toAccountId,
      };
    }

    const editingTx: Transaction = {
      id: "txn-arch",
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
      note: "房租",
      date: "2026-03-01",
      created_at: "2026-03-01T00:00:00Z",
      updated_at: "2026-03-01T00:00:00Z",
      version: 3,
      device_id: "test",
      is_deleted: false,
    };

    it("新建：两端候选都不含归档账户", async () => {
      const form = await formWithArchived();
      expect(form.accountOptions.value.map((o) => o.value)).toEqual(["acc-1", "acc-2"]);
      expect(form.toAccountOptions.value.map((o) => o.value)).toEqual(["acc-1", "acc-2"]);
    });

    it("新建：转出账户已补值也不从转出侧漏进转入候选（补值只补已存值，不扩新选择面）", async () => {
      wireInvokeSeam({
        overrides: { list_accounts: [...mockAccounts, archivedFrom, archivedTo] },
      });
      await useReferenceStore().refresh();
      const form = useTransferForm({
        editing: () => editingTransfer("acc-arch-from", "acc-2"),
      });
      form.toAccountId.value = null;
      expect(form.accountOptions.value[0]).toEqual({
        label: "旧储蓄卡（已归档）",
        value: "acc-arch-from",
      });
      expect(form.toAccountOptions.value.map((o) => o.value)).toEqual(["acc-1", "acc-2"]);
    });

    it("编辑：转出端已存值是归档账户 → 补回选项、标「已归档」、保持选中，提交原样携带不静默改挂", async () => {
      wireInvokeSeam({ overrides: { list_accounts: [...mockAccounts, archivedFrom, archivedTo] } });
      await useReferenceStore().refresh();
      const form = useTransferForm({
        editing: () => editingTransfer("acc-arch-from", "acc-2"),
      });
      expect(form.accountId.value).toBe("acc-arch-from");
      expect(form.accountOptions.value[0]).toEqual({
        label: "旧储蓄卡（已归档）",
        value: "acc-arch-from",
      });

      await form.submit();

      expect(mockInvoke).toHaveBeenCalledWith("update_transaction", {
        id: "txn-arch",
        input: expect.objectContaining({
          account_id: "acc-arch-from",
          to_account_id: "acc-2",
        }),
      });
    });

    it("编辑：转入端已存值是归档账户 → 补回转入候选并标「已归档」，值保持不变", async () => {
      wireInvokeSeam({ overrides: { list_accounts: [...mockAccounts, archivedFrom, archivedTo] } });
      await useReferenceStore().refresh();
      const form = useTransferForm({
        editing: () => editingTransfer("acc-1", "acc-arch-to"),
      });
      expect(form.toAccountId.value).toBe("acc-arch-to");
      expect(form.toAccountOptions.value).toContainEqual({
        label: "旧工资卡（已归档）",
        value: "acc-arch-to",
      });
      expect(form.accountOptions.value.map((o) => o.value)).toEqual(["acc-1", "acc-2"]);
    });
  });
});

describe("useTransferForm 防重复提交与账户字段错误（issue #2299）", () => {
  beforeEach(() => {
    wireInvokeSeam({ overrides: { ...REFERENCE_OVERRIDES } });
  });

  it("未选两端账户提交：对应字段错误置位且不发写入，补齐后解除", async () => {
    const form = useTransferForm();
    form.amountText.value = "100";
    await form.submit();
    expect(form.fromAccountError.value).toBe(true);
    expect(form.toAccountError.value).toBe(true);
    expect(form.hasFieldError.value).toBe(true);
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction")).toHaveLength(0);
    form.accountId.value = "acc-1";
    form.toAccountId.value = "acc-2";
    expect(form.fromAccountError.value).toBe(false);
    expect(form.toAccountError.value).toBe(false);
  });

  it("同账户转账：toAccountError 与 sameAccountError 置位且不发写入", async () => {
    const form = useTransferForm();
    form.accountId.value = "acc-1";
    form.toAccountId.value = "acc-1";
    form.amountText.value = "100";
    await form.submit();
    expect(form.sameAccountError.value).toBe(true);
    expect(form.toAccountError.value).toBe(true);
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction")).toHaveLength(0);
  });

  it("在途重复 submit 只发一次写入，submitting 在途为真、结束后复位", async () => {
    const gate = deferred<string>();
    wireInvokeSeam({
      overrides: { ...REFERENCE_OVERRIDES, create_transaction: () => gate.promise },
    });
    const form = useTransferForm();
    form.accountId.value = "acc-1";
    form.toAccountId.value = "acc-2";
    form.amountText.value = "100";
    const first = form.submit();
    const second = form.submit();
    expect(form.submitting.value).toBe(true);
    gate.resolve("txn-new");
    await Promise.all([first, second]);
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction")).toHaveLength(1);
    expect(form.submitting.value).toBe(false);
  });
});

describe("useTransferForm preset 还款形态（#2565）", () => {
  const card: Account = {
    ...mockAccounts[0],
    id: "acc-card",
    name: "信用卡",
    type: "credit",
  };
  const usdAccount: Account = {
    ...mockAccounts[0],
    id: "acc-usd",
    name: "美元户",
    currency_code: "USD",
  };
  const allAccounts = [...mockAccounts, card, usdAccount];

  async function formWithPresetAccounts(options?: Parameters<typeof useTransferForm>[0]) {
    wireInvokeSeam({ overrides: { list_accounts: allAccounts } });
    await useReferenceStore().refresh();
    return useTransferForm(options);
  }

  it("preset 还款：转入取 preset、转出为空、转入候选限同币种（排除 USD 户）", async () => {
    const form = await formWithPresetAccounts({ preset: () => ({ toAccountId: "acc-card" }) });
    expect(form.toAccountId.value).toBe("acc-card");
    expect(form.accountId.value).toBeNull();
    expect(form.toAccountOptions.value.map((o) => o.value)).toEqual(["acc-1", "acc-2", "acc-card"]);
  });

  it("preset 双端齐备：转出与转入均取 preset", async () => {
    const form = await formWithPresetAccounts({
      preset: () => ({ accountId: "acc-1", toAccountId: "acc-2" }),
    });
    expect(form.accountId.value).toBe("acc-1");
    expect(form.toAccountId.value).toBe("acc-2");
  });

  it("无 preset：两端皆空、转入候选不收窄（缺省行为不变）", async () => {
    const form = await formWithPresetAccounts();
    expect(form.accountId.value).toBeNull();
    expect(form.toAccountId.value).toBeNull();
    expect(form.toAccountOptions.value.map((o) => o.value)).toEqual([
      "acc-1",
      "acc-2",
      "acc-card",
      "acc-usd",
    ]);
  });
});
