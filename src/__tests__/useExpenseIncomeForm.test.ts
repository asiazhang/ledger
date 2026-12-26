import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { deferred } from "@ledger/test-support/deferred";
import { flushPromises } from "@vue/test-utils";
import { saveTxEntryMemoryCategory, saveTxEntryMemoryMerchant } from "@ledger/utils/view-state";
import { refCategories } from "@ledger/test-support/reference-stubs";
import { useExpenseIncomeForm } from "@/transaction/useExpenseIncomeForm";
import { useReferenceStore } from "@/stores/reference";
import { usePoliciesStore } from "@/policy/policies";
import type { Account, Category, Merchant, Policy, Transaction } from "@ledger/types";
import { saveLastCategoryFormSelection } from "@ledger/utils/view-state";

const mockMerchants: Merchant[] = [
  {
    id: "mch-1",
    name: "京东",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
];

const mockPolicies: Policy[] = [
  {
    id: "pol-1",
    insurer_id: "mch-1",
    policy_number: "P2026-001",
    product_name: "重疾险",
    start_date: "2026-01-01",
    end_date: "2036-01-01",
    coverage_amount_cents: null,
    coverage_currency_code: null,
    note: null,
    is_deleted: false,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
  },
];

const editingTx: Transaction = {
  id: "txn-1",
  kind: "expense",
  amount_cents: 5000,
  currency_code: "CNY",
  amount_native_cents: 5000,
  fx_rate_used: null,
  fx_rate_source: null,
  source_order_no: null,
  account_id: "acc-1",
  to_account_id: null,
  funding_account_id: null,
  fundings: [],
  purchases: [],
  category_id: null,
  merchant_id: "mch-1",
  policy_id: null,
  loan_id: null,
  refund_of_transaction_id: null,
  note: null,
  date: "2026-02-01",
  created_at: "2026-02-01T00:00:00Z",
  updated_at: "2026-02-01T00:00:00Z",
  version: 1,
  device_id: "test",
  is_deleted: false,
  source: null,
  convert: null,
};

const BASE_DEFAULTS = {
  list_policies: mockPolicies,
  list_policy_stats: [],
};

function createCalls() {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_transaction");
}

function updateCalls() {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === "update_transaction");
}

function submitCallInput(): Record<string, unknown> | undefined {
  const call = createCalls()[0] ?? updateCalls()[0];
  return (call?.[1] as { input: Record<string, unknown> } | undefined)?.input;
}

function merchantCreateCalls() {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_merchant");
}

async function submitWithMerchant(
  merchantRef: string | null,
  options?: Parameters<typeof useExpenseIncomeForm>[1],
) {
  await useReferenceStore().refresh();
  await usePoliciesStore().refresh();
  const form = useExpenseIncomeForm("expense", options);
  form.amountText.value = "50";
  form.accountId.value = "acc-1";
  form.merchantRef.value = merchantRef;
  await form.submit();
  return submitCallInput();
}

describe("useExpenseIncomeForm 商户输入（issue #189）", () => {
  beforeEach(() => {
    wireInvokeSeam({ defaults: BASE_DEFAULTS });
  });

  it("不填商户：merchant_id 为 null，不调用 create_merchant", async () => {
    const input = await submitWithMerchant(null);
    expect(input?.merchant_id).toBeNull();
    expect(merchantCreateCalls()).toHaveLength(0);
  });

  it("选中已有商户（value 为 id）：直接携带，不调用 create_merchant", async () => {
    const input = await submitWithMerchant("mch-1");
    expect(input?.merchant_id).toBe("mch-1");
    expect(merchantCreateCalls()).toHaveLength(0);
  });

  it("输入已有商户名（未选 id）：按名解析复用，不调用 create_merchant", async () => {
    const input = await submitWithMerchant("京东");
    expect(input?.merchant_id).toBe("mch-1");
    expect(merchantCreateCalls()).toHaveLength(0);
  });

  it("输入新名字（未命中）：保存即建商户并携带新 id", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: { create_merchant: () => Promise.resolve("mch-new") },
    });
    const input = await submitWithMerchant("盒马");
    expect(merchantCreateCalls()).toHaveLength(1);
    expect(merchantCreateCalls()[0]).toEqual(["create_merchant", { input: { name: "盒马" } }]);
    expect(input?.merchant_id).toBe("mch-new");
  });

  it("即建撞重名（store 陈旧）：强制重拉后按名复用已有商户，不报错", async () => {
    let stale = true;
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_merchants: () => {
          const rows: Merchant[] = stale
            ? mockMerchants
            : [
                ...mockMerchants,
                {
                  id: "mch-exist",
                  name: "盒马",
                  updated_at: "2026-01-01T00:00:00Z",
                  version: 1,
                  device_id: "test",
                  is_deleted: false,
                },
              ];
          stale = false;
          return Promise.resolve(rows);
        },
        create_merchant: () => Promise.reject(new Error("参数错误: 商户已存在: 盒马")),
      },
    });
    const input = await submitWithMerchant("盒马");
    expect(input?.merchant_id).toBe("mch-exist");
  });

  describe("编辑模式", () => {
    it("回填既有商户并原样提交（改名/软删均不影响 id 引用）", () => {
      const form = useExpenseIncomeForm("expense", { editing: () => editingTx });
      expect(form.merchantRef.value).toBe("mch-1");
    });

    it("编辑未动商户：提交保持原 merchant_id", async () => {
      const input = await submitWithMerchant("mch-1", { editing: () => editingTx });
      expect(input?.merchant_id).toBe("mch-1");
    });

    it("编辑时清除商户：merchant_id 为 null", async () => {
      const input = await submitWithMerchant(null, { editing: () => editingTx });
      expect(input?.merchant_id).toBeNull();
    });

    it("原商户已被软删（不在在用集合）：兜底选项显示已删商户名，提交保持原 id", async () => {
      wireInvokeSeam({
        defaults: BASE_DEFAULTS,
        overrides: {},
      });
      await useReferenceStore().refresh();
      const editingDeleted: Transaction = { ...editingTx, merchant_id: "mch-del" };
      const form = useExpenseIncomeForm("expense", { editing: () => editingDeleted });
      expect(form.merchantRef.value).toBe("mch-del");
      expect(form.merchantOptions.value).toContainEqual({
        label: "已删商户（已删除商户）",
        value: "mch-del",
      });
      expect(form.pendingNewMerchantName.value).toBeNull();
      form.amountText.value = "50";
      form.accountId.value = "acc-1";
      await form.submit();
      const input = submitCallInput() as { merchant_id: string | null };
      expect(input.merchant_id).toBe("mch-del");
    });

    it("新建模式带出已软删商户 id（记忆/再记同款）：不放行、merchant_id 为 null 且不按 UUID 建商户", async () => {
      const input = await submitWithMerchant("mch-del");
      expect(input?.merchant_id).toBeNull();
      expect(merchantCreateCalls()).toHaveLength(0);
    });

    it("记住的商户已被删：新建表单不预填该商户", async () => {
      saveTxEntryMemoryMerchant("expense", "mch-del");
      await useReferenceStore().refresh();
      const form = useExpenseIncomeForm("expense");
      expect(form.merchantRef.value).toBeNull();
      form.merchantRef.value = "mch-del";
      expect(form.pendingNewMerchantName.value).toBeNull();
    });
  });

  describe("保单选择器（issue #361）", () => {
    async function submitWithPolicy(policyId: string | null) {
      await useReferenceStore().refresh();
      await usePoliciesStore().refresh();
      const form = useExpenseIncomeForm("expense");
      form.amountText.value = "50";
      form.accountId.value = "acc-1";
      form.policyId.value = policyId;
      await form.submit();
      return submitCallInput();
    }

    it("不选保单：policy_id 为 null（不挂单与现状一致）", async () => {
      const input = await submitWithPolicy(null);
      expect(input?.policy_id).toBeNull();
    });

    it("选中已有保单：policy_id 原样携带", async () => {
      const input = await submitWithPolicy("pol-1");
      expect(input?.policy_id).toBe("pol-1");
    });

    it("选项含未删除保单（险种 · 保司（保单号）标签，#13）", async () => {
      await usePoliciesStore().refresh();
      const form = useExpenseIncomeForm("expense");
      expect(form.policyOptions.value).toEqual([
        { label: "重疾险 · —（P2026-001）", value: "pol-1" },
      ]);
    });

    it("复制（prefill）原挂保单已软删（不在活跃列表）：兜底选项标注已删除并引导重选，不退化为裸 UUID", async () => {
      const prefillWithDeletedPolicy: Transaction = { ...editingTx, policy_id: "pol-del" };
      wireInvokeSeam({ defaults: { list_policies: [], list_policy_stats: [] } });
      await usePoliciesStore().refresh();
      const form = useExpenseIncomeForm("expense", { prefill: () => prefillWithDeletedPolicy });
      expect(form.policyId.value).toBe("pol-del");
      expect(form.policyOptions.value).toContainEqual({
        label: "（已删除保单）",
        value: "pol-del",
      });
    });

    it("编辑回填原挂保单；原保单已软删（不在列表）时提交保持原 id（历史引用不置空），兜底选项可显示", async () => {
      const editingWithPolicy: Transaction = { ...editingTx, policy_id: "pol-1" };
      const form = useExpenseIncomeForm("expense", { editing: () => editingWithPolicy });
      expect(form.policyId.value).toBe("pol-1");
      wireInvokeSeam({ defaults: { list_policies: [] } });
      await usePoliciesStore().refresh();
      expect(form.policyOptions.value.some((o) => o.value === "pol-1")).toBe(true);
      form.amountText.value = "50";
      form.accountId.value = "acc-1";
      await form.submit();
      const input = submitCallInput() as { policy_id: string | null };
      expect(input.policy_id).toBe("pol-1");
    });
  });
});

describe("useExpenseIncomeForm 币种一致性联动（issue #1770 / ADR-0134 决策 5）", () => {
  it("币种随所选账户推导：未选退展示币种偏好，选 USD 户变 USD", async () => {
    const usdAccount: Account = {
      id: "acc-usd",
      name: "美元户",
      type: "cash",
      currency_code: "USD",
      initial_balance_cents: 0,
      created_at: "2026-01-01T00:00:00Z",
      is_hidden: false,
      is_archived: false,
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "test",
      is_deleted: false,
    };
    wireInvokeSeam({ overrides: { list_accounts: [usdAccount] } });
    await useReferenceStore().refresh();
    const form = useExpenseIncomeForm("expense");
    expect(form.currencyCode.value).toBe("CNY");
    form.accountId.value = "acc-usd";
    expect(form.currencyCode.value).toBe("USD");
  });
});

describe("useExpenseIncomeForm 防重复提交与账户字段错误（issue #2299）", () => {
  beforeEach(() => {
    wireInvokeSeam({ defaults: BASE_DEFAULTS });
  });

  it("未选账户提交：accountError 置位且不发写入，选账户后解除", async () => {
    const form = useExpenseIncomeForm("expense");
    form.amountText.value = "50";
    await form.submit();
    expect(form.accountError.value).toBe(true);
    expect(form.hasFieldError.value).toBe(true);
    expect(createCalls()).toHaveLength(0);
    form.accountId.value = "acc-1";
    expect(form.accountError.value).toBe(false);
  });

  it("在途重复 submit 只发一次写入，submitting 在途为真、结束后复位", async () => {
    const gate = deferred<string>();
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: { create_transaction: () => gate.promise },
    });
    const form = useExpenseIncomeForm("expense");
    form.amountText.value = "50";
    form.accountId.value = "acc-1";
    const first = form.submit();
    const second = form.submit();
    expect(form.submitting.value).toBe(true);
    gate.resolve("txn-new");
    await Promise.all([first, second]);
    expect(createCalls()).toHaveLength(1);
    expect(form.submitting.value).toBe(false);
  });

  it("写入失败后 submitting 复位，可再次提交", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: { create_transaction: () => Promise.reject(new Error("写入失败")) },
    });
    const form = useExpenseIncomeForm("expense");
    form.amountText.value = "50";
    form.accountId.value = "acc-1";
    await form.submit();
    expect(form.submitting.value).toBe(false);
    expect(createCalls()).toHaveLength(1);
  });
});

describe("useExpenseIncomeForm 分类/商户记忆、联想、再记同款（#2314）", () => {
  const expCat2: Category = {
    id: "cat-2",
    name: "交通",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  };
  const incCat: Category = {
    ...expCat2,
    id: "cat-inc",
    name: "工资",
    kind: "income",
  };

  beforeEach(() => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        create_transaction: () => Promise.resolve("txn-new"),
        list_categories: [
          expCat2,
          incCat,
          {
            id: "cat-1",
            name: "餐饮",
            kind: "expense" as const,
            parent_id: null,
            icon: null,
            sort_order: 0,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
            version: 1,
            device_id: "test",
            is_deleted: false,
          },
        ],
      },
    });
  });

  it("支出提交记住分类/商户作下次默认，收入不串入支出记忆", async () => {
    await useReferenceStore().refresh();
    const expense = useExpenseIncomeForm("expense");
    expense.amountText.value = "50";
    expense.accountId.value = "acc-1";
    expense.categoryId.value = "cat-2";
    expense.merchantRef.value = "mch-1";
    await expense.submit();
    expect(createCalls()).toHaveLength(1);

    const nextExpense = useExpenseIncomeForm("expense");
    expect(nextExpense.categoryId.value).toBe("cat-2");
    expect(nextExpense.merchantRef.value).toBe("mch-1");

    const income = useExpenseIncomeForm("income");
    expect(income.categoryId.value).toBeNull();
    expect(income.merchantRef.value).toBeNull();
  });

  it("选已知商户联想最近一笔分类：分类未选时带入，仍是记忆默认时带入", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_categories: [expCat2, incCat],
        list_transactions: () =>
          Promise.resolve({ items: [{ ...editingTx, category_id: "cat-2" }], total: 1 }),
      },
    });
    await useReferenceStore().refresh();
    const form = useExpenseIncomeForm("expense");
    form.merchantRef.value = "mch-1";
    await flushPromises();
    expect(form.categoryId.value).toBe("cat-2");
  });

  it("选已知商户联想最近一笔分类：已手动选分类绝不覆盖", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_categories: [expCat2, incCat],
        list_transactions: () =>
          Promise.resolve({ items: [{ ...editingTx, category_id: "cat-2" }], total: 1 }),
      },
    });
    await useReferenceStore().refresh();
    const form = useExpenseIncomeForm("expense");
    form.categoryId.value = "cat-1";
    form.merchantRef.value = "mch-1";
    await flushPromises();
    expect(form.categoryId.value).toBe("cat-1");
  });

  it("选已知商户联想最近一笔分类：分类仍是记忆默认时带入（降级口径）", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_categories: [...refCategories, expCat2],
        list_transactions: () =>
          Promise.resolve({ items: [{ ...editingTx, category_id: "cat-2" }], total: 1 }),
      },
    });
    saveTxEntryMemoryCategory("expense", "cat-1");
    await useReferenceStore().refresh();
    const form = useExpenseIncomeForm("expense");
    expect(form.categoryId.value).toBe("cat-1");
    form.merchantRef.value = "mch-1";
    await flushPromises();
    expect(form.categoryId.value).toBe("cat-2");
  });

  it("自由文本新建商户提交前明示名；选中已知商户与已有名不提示", async () => {
    await useReferenceStore().refresh();
    const form = useExpenseIncomeForm("expense");
    expect(form.pendingNewMerchantName.value).toBeNull();
    form.merchantRef.value = "盒马";
    expect(form.pendingNewMerchantName.value).toBe("盒马");
    form.merchantRef.value = "mch-1";
    expect(form.pendingNewMerchantName.value).toBeNull();
    form.merchantRef.value = "京东";
    expect(form.pendingNewMerchantName.value).toBeNull();
  });

  it("再记一笔（同款）预填：原行字段带入、日期为今天（非原日期）、提交为新建", async () => {
    await useReferenceStore().refresh();
    const form = useExpenseIncomeForm("expense", { prefill: () => editingTx });
    expect(form.amountText.value).toBe("50");
    expect(form.accountId.value).toBe("acc-1");
    expect(form.merchantRef.value).toBe("mch-1");
    expect(new Date(form.date.value).toISOString().slice(0, 10)).not.toBe("2026-02-01");
    await form.submit();
    expect(createCalls()).toHaveLength(1);
    expect(updateCalls()).toHaveLength(0);
  });

  it("保存并再记一笔：保存成功不触发 onCreated、金额清空可再提交第二笔、保留已选历史日期", async () => {
    await useReferenceStore().refresh();
    let createdCount = 0;
    const form = useExpenseIncomeForm("expense", {
      onCreated: () => {
        createdCount += 1;
      },
    });
    const historicalDate = new Date(2026, 0, 15).getTime();
    form.amountText.value = "12+8.5";
    form.accountId.value = "acc-1";
    form.categoryId.value = "cat-2";
    form.date.value = historicalDate;
    await form.submitAndRecordAnother();
    expect(createCalls()).toHaveLength(1);
    expect(submitCallInput()?.amount_cents).toBe(2050);
    expect(submitCallInput()?.date).toBe("2026-01-15");
    expect(createdCount).toBe(0);
    expect(form.amountText.value).toBe("");
    expect(form.categoryId.value).toBe("cat-2");
    expect(form.date.value).toBe(historicalDate);

    form.amountText.value = "30";
    await form.submit();
    expect(createCalls()).toHaveLength(2);
    expect((createCalls()[1][1] as { input: { date: string } }).input.date).toBe("2026-01-15");
    expect(createdCount).toBe(1);
  });

  it("金额算式失焦回填：markAmountBlurred 把 20*3 回填为 60", async () => {
    await useReferenceStore().refresh();
    const form = useExpenseIncomeForm("expense");
    form.amountText.value = "20*3";
    form.markAmountBlurred();
    expect(form.amountText.value).toBe("60");
    form.amountText.value = "1/0";
    form.markAmountBlurred();
    expect(form.amountText.value).toBe("1/0");
    expect(form.amountError.value).toBe("parse-error");
  });
});

describe("useExpenseIncomeForm 记住上次账户/分类（issue #2300）", () => {
  const accounts: Account[] = [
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
  const categories: Category[] = [
    {
      id: "cat-1",
      name: "餐饮",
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

  beforeEach(async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_accounts: accounts,
        list_categories: categories,
        create_transaction: () => Promise.resolve("txn-new"),
      },
    });
    await useReferenceStore().refresh();
  });

  it("创建成功后新表单默认带入上次账户与分类；收入表单不串用支出记忆", async () => {
    const first = useExpenseIncomeForm("expense");
    first.amountText.value = "12.5";
    first.accountId.value = "acc-2";
    first.categoryId.value = "cat-1";
    await first.submit();
    expect(createCalls()).toHaveLength(1);
    expect(submitCallInput()).toMatchObject({ account_id: "acc-2", category_id: "cat-1" });

    const second = useExpenseIncomeForm("expense");
    expect(second.accountId.value).toBe("acc-2");
    expect(second.categoryId.value).toBe("cat-1");

    const income = useExpenseIncomeForm("income");
    expect(income.accountId.value).toBeNull();
    expect(income.categoryId.value).toBeNull();
  });

  it("记忆的账户已不存在（或不可选）时不带入，分类仍带入", async () => {
    saveLastCategoryFormSelection({
      expense: { accountId: "acc-missing", categoryId: "cat-1" },
    });
    const form = useExpenseIncomeForm("expense");
    expect(form.accountId.value).toBeNull();
    expect(form.categoryId.value).toBe("cat-1");
  });

  it("创建失败不写入记忆；编辑模式回填原行字段而非记忆值", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_accounts: accounts,
        list_categories: categories,
        create_transaction: () => Promise.reject(new Error("写入失败")),
      },
    });
    const failed = useExpenseIncomeForm("expense");
    failed.amountText.value = "12.5";
    failed.accountId.value = "acc-2";
    failed.categoryId.value = "cat-1";
    await failed.submit();
    expect(useExpenseIncomeForm("expense").accountId.value).toBeNull();

    saveLastCategoryFormSelection({
      expense: { accountId: "acc-2", categoryId: "cat-1" },
    });
    const editing = useExpenseIncomeForm("expense", { editing: () => editingTx });
    expect(editing.accountId.value).toBe("acc-1");
    expect(editing.categoryId.value).toBeNull();
  });
});

describe("useExpenseIncomeForm preset 账户（#2565）", () => {
  const accounts: Account[] = [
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

  beforeEach(async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: { list_accounts: accounts },
    });
    await useReferenceStore().refresh();
  });

  it("preset 胜过上次选择记忆：支出形态账户取 preset 而非记忆账户", () => {
    saveLastCategoryFormSelection({ expense: { accountId: "acc-2", categoryId: null } });
    const form = useExpenseIncomeForm("expense", { preset: () => ({ accountId: "acc-1" }) });
    expect(form.accountId.value).toBe("acc-1");
  });

  it("无 preset：上次选择记忆照旧生效（缺省行为不变）", () => {
    saveLastCategoryFormSelection({ expense: { accountId: "acc-2", categoryId: null } });
    const form = useExpenseIncomeForm("expense");
    expect(form.accountId.value).toBe("acc-2");
  });

  it("draft 账户胜过 preset：段切换草稿携带的账户不被 preset 覆盖", () => {
    saveLastCategoryFormSelection({ expense: { accountId: "acc-2", categoryId: null } });
    const draft = {
      amountText: "88",
      date: Date.now(),
      note: "",
      accountId: "acc-2",
    };
    const form = useExpenseIncomeForm("expense", {
      preset: () => ({ accountId: "acc-1" }),
      draft: () => draft,
    });
    expect(form.accountId.value).toBe("acc-2");
  });

  it("draft 未携带账户时 preset 生效（切回支出按 preset 重新初始化）", () => {
    const draft = { amountText: "88", date: Date.now(), note: "" };
    const form = useExpenseIncomeForm("expense", {
      preset: () => ({ accountId: "acc-1" }),
      draft: () => draft,
    });
    expect(form.accountId.value).toBe("acc-1");
  });

  it("editing 胜过 preset：编辑回填原账户不被 preset 覆盖", () => {
    const form = useExpenseIncomeForm("expense", {
      editing: () => editingTx,
      preset: () => ({ accountId: "acc-2" }),
    });
    expect(form.accountId.value).toBe("acc-1");
  });
});
