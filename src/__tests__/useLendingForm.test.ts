import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { useReferenceStore } from "@/stores/reference";
import { resolveLendingDirection } from "@/transaction/lending";
import { useLendingForm } from "@/transaction/useLendingForm";
import type { Account, Transaction } from "@ledger/types";

const mockAccounts: Account[] = [
  acc("acc-cash", "现金", "cash"),
  acc("acc-bank", "银行", "bank"),
  acc("acc-recv-zhang", "借出·张三", "receivable"),
  acc("acc-recv-co", "借出·XX公司", "receivable"),
  acc("acc-debt-li", "借入·李四", "debt"),
];

function acc(id: string, name: string, type: Account["type"]): Account {
  return {
    id,
    name,
    type,
    currency_code: "CNY",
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

function optionIds(options: Array<{ value: string }>) {
  return options.map((o) => o.value);
}

function merchantCreateCalls() {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_merchant");
}

const FUND_IDS = ["acc-cash", "acc-bank"];
const RECV_IDS = ["acc-recv-zhang", "acc-recv-co"];
const DEBT_IDS = ["acc-debt-li"];

const REFERENCE_OVERRIDES = {
  list_accounts: mockAccounts,
};

describe("useLendingForm（借贷变体 composable，issue #374 S3）", () => {
  beforeEach(async () => {
    wireInvokeSeam({ overrides: { ...REFERENCE_OVERRIDES } });
    await useReferenceStore().refresh();
  });

  describe("账户过滤集随方向切换", () => {
    it("默认预置「借出」：转出=资金账户、转入=receivable 账户", () => {
      const form = useLendingForm();
      expect(form.direction.value).toBe("lend");
      expect(optionIds(form.fromAccountOptions.value)).toEqual(FUND_IDS);
      expect(optionIds(form.toAccountOptions.value)).toEqual(RECV_IDS);
    });

    it("「借入」入口预置：转出=debt 账户、转入=资金账户", () => {
      const form = useLendingForm({ initialDirection: "borrow" });
      expect(form.direction.value).toBe("borrow");
      expect(optionIds(form.fromAccountOptions.value)).toEqual(DEBT_IDS);
      expect(optionIds(form.toAccountOptions.value)).toEqual(FUND_IDS);
    });

    it("方向 toggle 覆盖四个方向：每方向转出/转入侧别与过滤表一致", () => {
      const form = useLendingForm();
      form.setDirection("collect");
      expect(optionIds(form.fromAccountOptions.value)).toEqual(RECV_IDS);
      expect(optionIds(form.toAccountOptions.value)).toEqual(FUND_IDS);
      form.setDirection("borrow");
      expect(optionIds(form.fromAccountOptions.value)).toEqual(DEBT_IDS);
      expect(optionIds(form.toAccountOptions.value)).toEqual(FUND_IDS);
      form.setDirection("repay");
      expect(optionIds(form.fromAccountOptions.value)).toEqual(FUND_IDS);
      expect(optionIds(form.toAccountOptions.value)).toEqual(DEBT_IDS);
    });
  });

  describe("方向切换时的已选账户处置", () => {
    it("反向方向（借出↔收回）：交换两端，不丢已选账户", () => {
      const form = useLendingForm();
      form.accountId.value = "acc-cash";
      form.toAccountId.value = "acc-recv-zhang";
      form.setDirection("collect");
      expect(form.direction.value).toBe("collect");
      expect(form.accountId.value).toBe("acc-recv-zhang");
      expect(form.toAccountId.value).toBe("acc-cash");
    });

    it("反向方向（借入↔还款）：交换两端", () => {
      const form = useLendingForm({ initialDirection: "borrow" });
      form.accountId.value = "acc-debt-li";
      form.toAccountId.value = "acc-bank";
      form.setDirection("repay");
      expect(form.accountId.value).toBe("acc-bank");
      expect(form.toAccountId.value).toBe("acc-debt-li");
    });

    it("不可交换的方向切换：越侧的已选账户清空、仍合规的保留", () => {
      const form = useLendingForm();
      form.accountId.value = "acc-cash";
      form.toAccountId.value = "acc-recv-zhang";
      form.setDirection("repay");
      expect(form.accountId.value).toBe("acc-cash");
      expect(form.toAccountId.value).toBeNull();
    });

    it("借贷户互转的非法组合切走时：越侧清空、合规侧保留", () => {
      const form = useLendingForm();
      form.accountId.value = "acc-recv-zhang";
      form.toAccountId.value = "acc-debt-li";
      form.setDirection("repay");
      expect(form.accountId.value).toBeNull();
      expect(form.toAccountId.value).toBe("acc-debt-li");
    });
  });

  describe("提交路由（与转账同构）", () => {
    it("借出提交调 create_transaction：kind=transfer、方向即双账户填法", async () => {
      wireInvokeSeam({ overrides: { ...REFERENCE_OVERRIDES, create_transaction: "new-txn-id" } });
      const form = useLendingForm();
      form.accountId.value = "acc-cash";
      form.toAccountId.value = "acc-recv-zhang";
      form.amountText.value = "1000";

      await form.submit();

      expect(mockInvoke).toHaveBeenCalledWith("create_transaction", {
        input: expect.objectContaining({
          kind: "transfer",
          account_id: "acc-cash",
          to_account_id: "acc-recv-zhang",
          funding_account_id: null,
        }),
      });
    });

    it("保存并再记一笔：保留已选历史日期，第二笔仍用该日期", async () => {
      wireInvokeSeam({ overrides: { ...REFERENCE_OVERRIDES, create_transaction: "new-txn-id" } });
      const form = useLendingForm();
      const historicalDate = new Date(2026, 0, 15).getTime();
      form.accountId.value = "acc-cash";
      form.toAccountId.value = "acc-recv-zhang";
      form.amountText.value = "1000";
      form.date.value = historicalDate;

      await form.submitAndRecordAnother();
      expect(form.date.value).toBe(historicalDate);

      form.amountText.value = "500";
      await form.submit();
      const creates = mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction");
      expect(creates).toHaveLength(2);
      expect((creates[1][1] as { input: { date: string } }).input.date).toBe("2026-01-15");
    });

    it("还款提交同样落 transfer（debt→资金）", async () => {
      wireInvokeSeam({ overrides: { ...REFERENCE_OVERRIDES, create_transaction: "new-txn-id" } });
      const form = useLendingForm({ initialDirection: "borrow" });
      form.setDirection("repay");
      form.accountId.value = "acc-bank";
      form.toAccountId.value = "acc-debt-li";
      form.amountText.value = "200";

      await form.submit();

      expect(mockInvoke).toHaveBeenCalledWith("create_transaction", {
        input: expect.objectContaining({
          kind: "transfer",
          account_id: "acc-bank",
          to_account_id: "acc-debt-li",
          funding_account_id: null,
        }),
      });
    });

    it("语义校验复用转账：转出=转入拒绝写入", async () => {
      const form = useLendingForm();
      form.accountId.value = "acc-cash";
      form.toAccountId.value = "acc-cash";
      form.amountText.value = "100";

      await form.submit();

      expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction")).toHaveLength(0);
    });
  });

  describe("商户输入（issue #875 / ADR-0092：借贷可关联商户）", () => {
    it("不填商户：merchant_id 为 null，不调 create_merchant", async () => {
      wireInvokeSeam({ overrides: { ...REFERENCE_OVERRIDES, create_transaction: "new-txn-id" } });
      const form = useLendingForm();
      form.accountId.value = "acc-cash";
      form.toAccountId.value = "acc-recv-zhang";
      form.amountText.value = "1000";

      await form.submit();

      expect(mockInvoke).toHaveBeenCalledWith("create_transaction", {
        input: expect.objectContaining({ kind: "transfer", merchant_id: null }),
      });
      expect(merchantCreateCalls()).toHaveLength(0);
    });

    it("选中已有商户（value 为 id）：原样携带，不调 create_merchant", async () => {
      wireInvokeSeam({ overrides: { ...REFERENCE_OVERRIDES, create_transaction: "new-txn-id" } });
      const form = useLendingForm();
      form.accountId.value = "acc-cash";
      form.toAccountId.value = "acc-recv-zhang";
      form.amountText.value = "1000";
      form.merchantRef.value = "mch-1";

      await form.submit();

      expect(mockInvoke).toHaveBeenCalledWith("create_transaction", {
        input: expect.objectContaining({ kind: "transfer", merchant_id: "mch-1" }),
      });
      expect(merchantCreateCalls()).toHaveLength(0);
    });

    it("输入新名字（未命中）：保存即建商户并携带新 id（与支出表单同款自由文本即建）", async () => {
      wireInvokeSeam({
        overrides: {
          ...REFERENCE_OVERRIDES,
          create_transaction: "new-txn-id",
          create_merchant: () => Promise.resolve("mch-new"),
        },
      });
      const form = useLendingForm();
      form.accountId.value = "acc-cash";
      form.toAccountId.value = "acc-recv-zhang";
      form.amountText.value = "1000";
      form.merchantRef.value = "魏有鼎";

      await form.submit();

      expect(merchantCreateCalls()).toHaveLength(1);
      expect(merchantCreateCalls()[0]).toEqual(["create_merchant", { input: { name: "魏有鼎" } }]);
      expect(mockInvoke).toHaveBeenCalledWith("create_transaction", {
        input: expect.objectContaining({ kind: "transfer", merchant_id: "mch-new" }),
      });
    });
  });

  describe("编辑模式（借贷形态回填）", () => {
    const editingTx: Transaction = {
      id: "txn-200",
      kind: "transfer",
      amount_cents: 30000,
      currency_code: "CNY",
      amount_native_cents: 30000,
      fx_rate_used: null,
      fx_rate_source: null,
      source_order_no: null,
      account_id: "acc-cash",
      to_account_id: "acc-recv-zhang",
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
      note: "借给张三",
      date: "2026-05-01",
      created_at: "2026-05-01T00:00:00Z",
      updated_at: "2026-05-01T00:00:00Z",
      version: 1,
      device_id: "test",
      is_deleted: false,
    };

    it("按既有交易的账户类型派生方向并回填（含金额）", () => {
      const form = useLendingForm({ editing: () => editingTx });
      expect(form.direction.value).toBe("lend");
      expect(form.accountId.value).toBe("acc-cash");
      expect(form.toAccountId.value).toBe("acc-recv-zhang");
      expect(form.amountText.value).toBe("300");
    });

    it("提交走更新命令、kind 恒 transfer（方向只影响双账户填法）", async () => {
      wireInvokeSeam({ overrides: { ...REFERENCE_OVERRIDES, update_transaction: undefined } });
      const onUpdated = vi.fn();
      const form = useLendingForm({ editing: () => editingTx, onUpdated });
      form.amountText.value = "500";

      await form.submit();

      expect(mockInvoke).toHaveBeenCalledWith("update_transaction", {
        id: "txn-200",
        input: expect.objectContaining({
          kind: "transfer",
          account_id: "acc-cash",
          to_account_id: "acc-recv-zhang",
          funding_account_id: null,
        }),
      });
      expect(onUpdated).toHaveBeenCalledTimes(1);
    });

    it("账户类型缺失（未知账户）回退预置方向，不误判借贷", () => {
      const unknownTx = { ...editingTx, to_account_id: "acc-gone" };
      const form = useLendingForm({ editing: () => unknownTx, initialDirection: "borrow" });
      expect(form.direction.value).toBe("borrow");
    });

    it("回填行上商户并在提交时原样保留（借贷编辑不静默清数据）", async () => {
      wireInvokeSeam({ overrides: { ...REFERENCE_OVERRIDES, update_transaction: undefined } });
      const form = useLendingForm({ editing: () => ({ ...editingTx, merchant_id: "mch-1" }) });
      expect(form.merchantRef.value).toBe("mch-1");
      form.amountText.value = "300";

      await form.submit();

      expect(mockInvoke).toHaveBeenCalledWith("update_transaction", {
        id: "txn-200",
        input: expect.objectContaining({ kind: "transfer", merchant_id: "mch-1" }),
      });
    });

    it("编辑时清除商户：merchant_id 为 null（显式清空而非静默）", async () => {
      wireInvokeSeam({ overrides: { ...REFERENCE_OVERRIDES, update_transaction: undefined } });
      const form = useLendingForm({ editing: () => ({ ...editingTx, merchant_id: "mch-1" }) });
      form.merchantRef.value = null;
      form.amountText.value = "300";

      await form.submit();

      expect(mockInvoke).toHaveBeenCalledWith("update_transaction", {
        id: "txn-200",
        input: expect.objectContaining({ kind: "transfer", merchant_id: null }),
      });
    });
  });
});

describe("resolveLendingDirection（编辑形态识别，S1 消费点）", () => {
  const typeOf = (id: string) => mockAccounts.find((a) => a.id === id)?.type;

  it("四个方向的转账识别为对应借贷方向", () => {
    expect(
      resolveLendingDirection(
        { kind: "transfer", account_id: "acc-cash", to_account_id: "acc-recv-zhang" },
        typeOf,
      ),
    ).toBe("lend");
    expect(
      resolveLendingDirection(
        { kind: "transfer", account_id: "acc-recv-zhang", to_account_id: "acc-cash" },
        typeOf,
      ),
    ).toBe("collect");
    expect(
      resolveLendingDirection(
        { kind: "transfer", account_id: "acc-debt-li", to_account_id: "acc-cash" },
        typeOf,
      ),
    ).toBe("borrow");
    expect(
      resolveLendingDirection(
        { kind: "transfer", account_id: "acc-cash", to_account_id: "acc-debt-li" },
        typeOf,
      ),
    ).toBe("repay");
  });

  it("普通转账 / 非 transfer → null（按普通转账呈现）；借贷侧 + 缺失对端 → 仍派借贷（issue #374 修订）", () => {
    expect(
      resolveLendingDirection(
        { kind: "transfer", account_id: "acc-cash", to_account_id: "acc-bank" },
        typeOf,
      ),
    ).toBeNull();
    expect(
      resolveLendingDirection(
        { kind: "expense", account_id: "acc-cash", to_account_id: null },
        typeOf,
      ),
    ).toBeNull();
    expect(
      resolveLendingDirection(
        { kind: "transfer", account_id: "acc-gone", to_account_id: "acc-recv-zhang" },
        typeOf,
      ),
    ).toBe("lend");
  });
});

describe("useLendingForm 账户归档（spec #1952 / ADR-0142 决策 4）：选择面排除 + 编辑面补值", () => {
  const archivedRecv: Account = {
    ...acc("acc-recv-arch", "借出·旧账", "receivable"),
    is_archived: true,
  };

  beforeEach(async () => {
    wireInvokeSeam({ overrides: { list_accounts: [...mockAccounts, archivedRecv] } });
    await useReferenceStore().refresh();
  });

  it("归档账户不进任一侧的新选择面（借出方向：转入侧；收回方向：转出侧）", () => {
    const form = useLendingForm();
    expect(optionIds(form.toAccountOptions.value)).toEqual(RECV_IDS);
    form.setDirection("collect");
    expect(optionIds(form.fromAccountOptions.value)).toEqual(RECV_IDS);
  });

  it("编辑挂归档借出账户的历史借贷：该账户补回选项、标「已归档」、保持选中", () => {
    const editingTx: Transaction = {
      id: "txn-arch-lend",
      kind: "transfer",
      amount_cents: 30000,
      currency_code: "CNY",
      amount_native_cents: 30000,
      fx_rate_used: null,
      fx_rate_source: null,
      source_order_no: null,
      account_id: "acc-cash",
      to_account_id: "acc-recv-arch",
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
      note: "借给旧账",
      date: "2026-05-01",
      created_at: "2026-05-01T00:00:00Z",
      updated_at: "2026-05-01T00:00:00Z",
      version: 1,
      device_id: "test",
      is_deleted: false,
    };
    const form = useLendingForm({ editing: () => editingTx });
    expect(form.direction.value).toBe("lend");
    expect(form.toAccountId.value).toBe("acc-recv-arch");
    expect(form.toAccountOptions.value).toContainEqual({
      label: "借出·旧账（已归档）",
      value: "acc-recv-arch",
    });
    expect(optionIds(form.fromAccountOptions.value)).toEqual(FUND_IDS);
  });
});
