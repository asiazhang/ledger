import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { messageCalls } from "@ledger/test-support/message-mock";
import { useScheduledPlanForm } from "@/scheduled/useScheduledPlanForm";
import { useReferenceStore } from "@/stores/reference";
import { useAppStore } from "@/stores/app";
import { todayStr } from "@ledger/utils/date";
import type { Account, Category, Currency, Merchant } from "@ledger/types";

const mockCurrencies: Currency[] = [
  { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
];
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
    name: "订阅服务",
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
    id: "mch-1",
    name: "视频平台",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
];

const BASE_OVERRIDES = {
  list_accounts: mockAccounts,
  list_categories: mockCategories,
  list_merchants: mockMerchants,
  create_scheduled_transaction: "new-plan-id",
};

function lastMessage(method: string): string {
  const found = [...messageCalls()].reverse().find((c) => c.method === method);
  expect(found, `应有一次 ${method} 提示`).toBeDefined();
  return found!.text;
}

async function resolvedMerchant(merchantValue: string | null): Promise<string | null> {
  await useReferenceStore().refresh();
  const form = useScheduledPlanForm();
  form.draft.merchantRef.value = merchantValue;
  return form.resolveMerchant();
}

beforeEach(() => {
  wireInvokeSeam({ overrides: BASE_OVERRIDES });
});

describe("useScheduledPlanForm 商户解析（输入即建 + 重名兜底，ADR-0041）", () => {
  it("不填商户：null，不调用 create_merchant", async () => {
    const id = await resolvedMerchant(null);
    expect(id).toBeNull();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_merchant")).toBe(false);
  });

  it("选中已有商户（value 为 id）：原样携带，不调用 create_merchant", async () => {
    const id = await resolvedMerchant("mch-1");
    expect(id).toBe("mch-1");
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_merchant")).toBe(false);
  });

  it("输入在用商户名（未选 id）：按名复用，不调用 create_merchant", async () => {
    const id = await resolvedMerchant("视频平台");
    expect(id).toBe("mch-1");
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_merchant")).toBe(false);
  });

  it("输入空白字符：null（不即建空名商户）", async () => {
    const id = await resolvedMerchant("   ");
    expect(id).toBeNull();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_merchant")).toBe(false);
  });

  it("输入新名字（未命中）：保存即建商户并返回新 id", async () => {
    wireInvokeSeam({
      overrides: {
        create_merchant: "mch-new",
        list_merchants: mockMerchants,
        list_currencies: mockCurrencies,
        list_accounts: mockAccounts,
        list_categories: mockCategories,
      },
    });
    const id = await resolvedMerchant("盒马");
    expect(mockInvoke.mock.calls.find(([cmd]) => cmd === "create_merchant")).toEqual([
      "create_merchant",
      { input: { name: "盒马" } },
    ]);
    expect(id).toBe("mch-new");
  });

  it("即建撞重名（store 陈旧竞态）：强制重拉后按名复用已有商户，不报错", async () => {
    let stale = true;
    wireInvokeSeam({
      overrides: {
        create_merchant: () => Promise.reject(new Error("参数错误: 商户已存在: 盒马")),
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
          return rows;
        },
        list_currencies: mockCurrencies,
        list_accounts: mockAccounts,
        list_categories: mockCategories,
      },
    });
    const id = await resolvedMerchant("盒马");
    expect(id).toBe("mch-exist");
  });

  it("重名兜底后重拉仍无此名：原 create 错误上抛", async () => {
    wireInvokeSeam({
      overrides: {
        create_merchant: () => Promise.reject(new Error("商户已存在")),
        list_merchants: mockMerchants,
        list_currencies: mockCurrencies,
        list_accounts: mockAccounts,
        list_categories: mockCategories,
      },
    });
    await expect(resolvedMerchant("盒马")).rejects.toThrow("商户已存在");
  });

  it("重名兜底中重拉失败：仍上抛原 create 错误", async () => {
    await useReferenceStore().refresh();
    let pulled = false;
    wireInvokeSeam({
      overrides: {
        create_merchant: () => Promise.reject(new Error("商户已存在")),
        list_merchants: () => {
          if (pulled) return Promise.reject(new Error("重拉失败"));
          pulled = true;
          return mockMerchants;
        },
        list_currencies: mockCurrencies,
        list_accounts: mockAccounts,
        list_categories: mockCategories,
      },
    });
    const form = useScheduledPlanForm();
    form.draft.merchantRef.value = "盒马";
    await expect(form.resolveMerchant()).rejects.toThrow("商户已存在");
  });

  describe("编辑路径（订阅编辑弹窗，编辑中商户 id 参数）", () => {
    async function resolvedEditing(
      merchantValue: string | null,
      editingMerchantId: string | null,
    ): Promise<string | null> {
      wireInvokeSeam({
        overrides: {
          ...BASE_OVERRIDES,
        },
      });
      await useReferenceStore().refresh();
      const form = useScheduledPlanForm();
      form.draft.merchantRef.value = merchantValue;
      return form.resolveMerchant(editingMerchantId);
    }

    it("未改动原商户（软删不在字典）：传编辑中商户 id 原样携带（软删兜底分支）", async () => {
      const id = await resolvedEditing("mch-gone", "mch-gone");
      expect(id).toBe("mch-gone");
      expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_merchant")).toBe(false);
    });

    it("同值但不传编辑中商户 id：不再原样携带，走按名解析（兜底以参数为准）", async () => {
      wireInvokeSeam({
        overrides: {
          create_merchant: "mch-new",
          list_currencies: mockCurrencies,
          list_accounts: mockAccounts,
          list_categories: mockCategories,
        },
      });
      await useReferenceStore().refresh();
      const form = useScheduledPlanForm();
      form.draft.merchantRef.value = "mch-gone";
      const id = await form.resolveMerchant(null);
      expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_merchant")).toBe(true);
      expect(id).toBe("mch-new");
    });
  });
});

describe("useScheduledPlanForm 公共 payload 组装（CreateScheduledInput 公共字段单源）", () => {
  it("订阅形态：公共字段单源组装，备注 trim，不带形态特化键", async () => {
    await useReferenceStore().refresh();
    const form = useScheduledPlanForm();
    form.draft.note.value = "  视频会员  ";
    form.draft.accountId.value = "acc-1";
    form.draft.categoryId.value = "cat-1";
    form.draft.recurrenceInterval.value = 3;
    form.draft.startDate.value = "2026-02-15";
    expect(
      form.buildCreateInput({ kind: "subscription", amountCents: 2500, merchantId: "mch-1" }),
    ).toEqual({
      kind: "subscription",
      account_id: "acc-1",
      category_id: "cat-1",
      merchant_id: "mch-1",
      amount_cents: 2500,
      currency_code: "CNY",
      recurrence_type: "monthly",
      recurrence_interval: 3,
      recurrence_day: null,
      start_date: "2026-02-15",
      note: "视频会员",
    });
  });

  it("形态特化字段由页签携带：仅透传页签给出的键，不补空键", async () => {
    await useReferenceStore().refresh();
    const form = useScheduledPlanForm();
    const installment = form.buildCreateInput({
      kind: "installment",
      amountCents: 8333,
      merchantId: null,
      specific: { total_amount_cents: 100000, total_occurrences: 12 },
    });
    expect(installment).toMatchObject({ total_amount_cents: 100000, total_occurrences: 12 });
    expect("to_account_id" in installment).toBe(false);

    const transfer = form.buildCreateInput({
      kind: "scheduled_transfer",
      amountCents: 50000,
      merchantId: null,
      specific: { to_account_id: "acc-2", total_occurrences: null },
    });
    expect(transfer).toMatchObject({ to_account_id: "acc-2", total_occurrences: null });
    expect("total_amount_cents" in transfer).toBe(false);
  });

  it("纯空白备注组装为 null（三形态统一「空 → 无备注」口径）", async () => {
    await useReferenceStore().refresh();
    const form = useScheduledPlanForm();
    form.draft.note.value = "   ";
    form.draft.accountId.value = "acc-1";
    const input = form.buildCreateInput({
      kind: "subscription",
      amountCents: 100,
      merchantId: null,
    });
    expect(input.note).toBeNull();
  });
});

describe("useScheduledPlanForm 草稿初始态与重置", () => {
  it("初始草稿：备注空、账户/分类/商户空、币种=默认币种、周期每月×1、开始日=今天", () => {
    const form = useScheduledPlanForm();
    expect(form.draft.note.value).toBe("");
    expect(form.draft.accountId.value).toBeNull();
    expect(form.draft.categoryId.value).toBeNull();
    expect(form.draft.merchantRef.value).toBeNull();
    expect(form.draft.currencyCode.value).toBe(useAppStore().defaultCurrency);
    expect(form.draft.recurrenceType.value).toBe("monthly");
    expect(form.draft.recurrenceInterval.value).toBe(1);
    expect(form.draft.recurrenceDay.value).toBeNull();
    expect(form.draft.startDate.value).toBe(todayStr());
  });

  it("reset 回初始态：模态语义下每次打开是全新表单（账户清空 → 币种随推导回默认币种）", () => {
    const form = useScheduledPlanForm();
    form.draft.note.value = "音乐订阅";
    form.draft.accountId.value = "acc-1";
    form.draft.categoryId.value = "cat-1";
    form.draft.merchantRef.value = "盒马";
    form.draft.recurrenceType.value = "weekly";
    form.draft.recurrenceInterval.value = 2;
    form.draft.recurrenceDay.value = 5;
    form.draft.startDate.value = "2026-03-01";
    form.reset();
    expect(form.draft.note.value).toBe("");
    expect(form.draft.accountId.value).toBeNull();
    expect(form.draft.categoryId.value).toBeNull();
    expect(form.draft.merchantRef.value).toBeNull();
    expect(form.draft.currencyCode.value).toBe(useAppStore().defaultCurrency);
    expect(form.draft.recurrenceType.value).toBe("monthly");
    expect(form.draft.recurrenceInterval.value).toBe(1);
    expect(form.draft.recurrenceDay.value).toBeNull();
    expect(form.draft.startDate.value).toBe(todayStr());
  });

  it("prefillFromPlan：以原计划公共字段覆盖草稿，开始日重置为今天（再建一份 #2348）", async () => {
    await useReferenceStore().refresh();
    const form = useScheduledPlanForm();
    form.draft.note.value = "旧草稿";
    form.draft.accountId.value = null;
    form.draft.startDate.value = "2026-03-01";
    form.prefillFromPlan({
      core: {
        id: "plan-1",
        kind: "subscription",
        status: "active",
        account_id: "acc-1",
        category_id: "cat-1",
        amount_cents: 2500,
        currency_code: "CNY",
        recurrence_type: "weekly",
        recurrence_interval: 2,
        recurrence_day: null,
        start_date: "2026-01-01",
        note: "视频会员",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        version: 1,
        device_id: "test",
        is_deleted: false,
      },
      merchant_id: "mch-1",
      policy_id: null,
      total_amount_cents: null,
      total_occurrences: null,
      to_account_id: null,
      failed_occurrences: 0,
      next_pending_occurrence: null,
    });
    expect(form.draft.note.value).toBe("视频会员");
    expect(form.draft.accountId.value).toBe("acc-1");
    expect(form.draft.categoryId.value).toBe("cat-1");
    expect(form.draft.merchantRef.value).toBe("mch-1");
    expect(form.draft.recurrenceType.value).toBe("weekly");
    expect(form.draft.recurrenceInterval.value).toBe(2);
    expect(form.draft.startDate.value).toBe(todayStr());
  });

  it("prefillFromPlan：原计划无备注/无商户时预填为空且不继承隐藏 recurrenceDay（#2569）", async () => {
    await useReferenceStore().refresh();
    const form = useScheduledPlanForm();
    form.draft.note.value = "旧草稿";
    form.draft.merchantRef.value = "mch-1";
    form.prefillFromPlan({
      core: {
        id: "plan-2",
        kind: "subscription",
        status: "completed",
        account_id: "acc-1",
        category_id: null,
        amount_cents: 100,
        currency_code: "CNY",
        recurrence_type: "monthly",
        recurrence_interval: 1,
        recurrence_day: 5,
        start_date: "2025-01-05",
        note: null,
        created_at: "2025-01-01T00:00:00Z",
        updated_at: "2025-01-01T00:00:00Z",
        version: 1,
        device_id: "test",
        is_deleted: false,
      },
      merchant_id: null,
      policy_id: null,
      total_amount_cents: null,
      total_occurrences: null,
      to_account_id: null,
      failed_occurrences: 0,
      next_pending_occurrence: null,
    });
    expect(form.draft.note.value).toBe("");
    expect(form.draft.merchantRef.value).toBeNull();
    expect(form.draft.categoryId.value).toBeNull();
    expect(form.draft.recurrenceDay.value).toBeNull();
    expect(form.draft.startDate.value).toBe(todayStr());
  });

  it("周期动态示例随类型/间隔/开始日变化（#2308）", () => {
    const form = useScheduledPlanForm();
    form.draft.recurrenceType.value = "monthly";
    form.draft.recurrenceInterval.value = 2;
    form.draft.recurrenceDay.value = 5;
    form.draft.startDate.value = "2026-03-05";
    expect(form.draft.recurrenceExample.value).toContain("每月 5 日");
    expect(form.draft.recurrenceExample.value).toContain("每2月");
    form.draft.recurrenceType.value = "weekly";
    form.draft.recurrenceInterval.value = 1;
    expect(form.draft.recurrenceExample.value).toContain("每周");
  });

  it("工厂形态：两次调用独立实例，互不串扰", () => {
    const create = useScheduledPlanForm();
    const edit = useScheduledPlanForm();
    create.draft.note.value = "新建草稿";
    expect(edit.draft.note.value).toBe("");
  });
});

describe("useScheduledPlanForm 选项面（参考数据单源）", () => {
  it("账户/币种/支出分类树/在用商户选项来自参考数据", async () => {
    await useReferenceStore().refresh();
    const form = useScheduledPlanForm();
    expect(form.options.accountOptions.value.map((o) => o.value)).toEqual(["acc-1"]);
    expect(form.options.currencyOptions.value.map((o) => o.value)).toEqual(["CNY"]);
    expect(form.options.merchantOptions.value).toEqual([{ label: "视频平台", value: "mch-1" }]);
    expect(JSON.stringify(form.options.categoryTreeOptions.value)).toContain("订阅服务");
  });
});

describe("useScheduledPlanForm submitCreate 提交时序编排（spec #520）", () => {
  async function makeTransferForm(onSubmitted?: () => void) {
    await useReferenceStore().refresh();
    const form = useScheduledPlanForm({ onSubmitted });
    form.draft.note.value = "月度储蓄";
    form.draft.accountId.value = "acc-1";
    return form;
  }

  it("转账形态「显式跳过商户解析」：创建带 merchant_id=null，不调用 create_merchant", async () => {
    const form = await makeTransferForm();
    form.draft.merchantRef.value = "盒马";
    await form.submitCreate({
      kind: "scheduled_transfer",
      amountCents: 50000,
      specific: { to_account_id: "acc-1", total_occurrences: null },
    });
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
    expect(call).toBeDefined();
    expect(call![1]).toMatchObject({
      input: {
        kind: "scheduled_transfer",
        account_id: "acc-1",
        to_account_id: "acc-1",
        total_occurrences: null,
        merchant_id: null,
        amount_cents: 50000,
        currency_code: "CNY",
      },
    });
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_merchant")).toBe(false);
  });

  it("转账形态一次性（总期数=1）与有限期数（总期数=3）：创建参数带 total_occurrences", async () => {
    for (const n of [1, 3]) {
      mockInvoke.mockReset();
      wireInvokeSeam({ overrides: BASE_OVERRIDES });
      await useReferenceStore().refresh();
      const form = useScheduledPlanForm();
      form.draft.accountId.value = "acc-1";
      await form.submitCreate({
        kind: "scheduled_transfer",
        amountCents: 10000,
        specific: { to_account_id: "acc-1", total_occurrences: n },
      });
      const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
      expect(call![1]).toMatchObject({ input: { total_occurrences: n } });
    }
  });

  it("订阅形态：商户解析进编排（按名复用），创建参数为公共字段全量且不带形态特化键", async () => {
    const onSubmitted = vi.fn();
    await useReferenceStore().refresh();
    const form = useScheduledPlanForm({ onSubmitted });
    form.draft.note.value = "音乐订阅";
    form.draft.accountId.value = "acc-1";
    form.draft.merchantRef.value = "视频平台";
    await form.submitCreate({
      kind: "subscription",
      amountCents: 2500,
    });
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
    expect(call).toBeDefined();
    expect(call![1]).toEqual({
      input: {
        kind: "subscription",
        account_id: "acc-1",
        category_id: null,
        merchant_id: "mch-1",
        amount_cents: 2500,
        currency_code: "CNY",
        recurrence_type: "monthly",
        recurrence_interval: 1,
        recurrence_day: null,
        start_date: todayStr(),
        note: "音乐订阅",
      },
    });
    expect(lastMessage("success")).toBe("已创建订阅");
    expect(onSubmitted).toHaveBeenCalledTimes(1);
  });

  it("分期形态：商户解析进编排（按名复用），创建参数含分期 specific 与解析后的商户 id", async () => {
    const onSubmitted = vi.fn();
    await useReferenceStore().refresh();
    const form = useScheduledPlanForm({ onSubmitted });
    form.draft.note.value = "手机分期";
    form.draft.accountId.value = "acc-1";
    form.draft.merchantRef.value = "视频平台";
    await form.submitCreate({
      kind: "installment",
      amountCents: 8333,
      specific: { total_amount_cents: 100000, total_occurrences: 12 },
    });
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
    expect(call).toBeDefined();
    expect(call![1]).toEqual({
      input: {
        kind: "installment",
        account_id: "acc-1",
        category_id: null,
        merchant_id: "mch-1",
        amount_cents: 8333,
        currency_code: "CNY",
        recurrence_type: "monthly",
        recurrence_interval: 1,
        recurrence_day: null,
        start_date: todayStr(),
        note: "手机分期",
        total_amount_cents: 100000,
        total_occurrences: 12,
      },
    });
    expect(lastMessage("success")).toBe("已创建分期计划");
    expect(onSubmitted).toHaveBeenCalledTimes(1);
  });

  it("成功路径：创建命令 → 成功提示 → 公共草稿重置终态 → 提交成功后回调（回调见已重置草稿）", async () => {
    const seen: string[] = [];
    await useReferenceStore().refresh();
    const form = useScheduledPlanForm({
      onSubmitted: () => {
        seen.push(`note=${form.draft.note.value}`);
      },
    });
    form.draft.note.value = "月度储蓄";
    form.draft.accountId.value = "acc-1";
    form.draft.recurrenceType.value = "weekly";
    form.draft.recurrenceInterval.value = 2;
    form.draft.startDate.value = "2026-03-01";
    await form.submitCreate({
      kind: "scheduled_transfer",
      amountCents: 50000,
      specific: { to_account_id: "acc-1", total_occurrences: null },
    });
    expect(lastMessage("success")).toBe("已创建定时转账");
    expect(form.draft.note.value).toBe("");
    expect(form.draft.accountId.value).toBeNull();
    expect(form.draft.currencyCode.value).toBe(useAppStore().defaultCurrency);
    expect(form.draft.recurrenceType.value).toBe("monthly");
    expect(form.draft.recurrenceInterval.value).toBe(1);
    expect(form.draft.startDate.value).toBe(todayStr());
    expect(seen).toEqual(["note="]);
  });

  it("失败：错误提示（逐字维持 createFailed 文案）、不重置草稿、不触发提交成功后回调", async () => {
    const onSubmitted = vi.fn();
    const form = await makeTransferForm(onSubmitted);
    wireInvokeSeam({
      overrides: {
        create_scheduled_transaction: () =>
          Promise.reject(new Error("转出账户与转入账户币种不一致，定时转账不支持跨币种")),
      },
    });
    await form.submitCreate({
      kind: "scheduled_transfer",
      amountCents: 50000,
      specific: { to_account_id: "acc-1", total_occurrences: null },
    });
    expect(lastMessage("error")).toBe(
      "创建失败: 转出账户与转入账户币种不一致，定时转账不支持跨币种",
    );
    expect(form.draft.note.value).toBe("月度储蓄");
    expect(form.draft.accountId.value).toBe("acc-1");
    expect(onSubmitted).not.toHaveBeenCalled();
  });
});

describe("useScheduledPlanForm 币种一致性联动（issue #1770 / ADR-0134 决策 5）", () => {
  it("币种随所选账户推导：未选退展示币种偏好，选美元户变 USD；reset 清账户即回默认", async () => {
    const usdAccount = {
      ...mockAccounts[0],
      id: "acc-usd",
      name: "美元户",
      currency_code: "USD",
    };
    wireInvokeSeam({ overrides: { list_accounts: [...mockAccounts, usdAccount] } });
    await useReferenceStore().refresh();
    const form = useScheduledPlanForm();
    expect(form.draft.currencyCode.value).toBe(useAppStore().defaultCurrency);
    form.draft.accountId.value = "acc-usd";
    expect(form.draft.currencyCode.value).toBe("USD");
    form.reset();
    expect(form.draft.currencyCode.value).toBe(useAppStore().defaultCurrency);
  });
});

describe("useScheduledPlanForm 金额字段错误与提交锁（#2571 / ADR-0058）", () => {
  it("超精度金额即时红显 over-precision 且 amountCents 为 null（删除接线即红）", () => {
    const form = useScheduledPlanForm();
    form.amount.text.value = "12.345";
    expect(form.amount.error.value).toBe("over-precision");
    expect(form.amount.status.value).toBe("error");
    expect(form.amount.cents.value).toBeNull();
  });

  it("必填空金额：未触碰/未提交不显红，标记提交后显红；账户未选同理", () => {
    const form = useScheduledPlanForm();
    expect(form.amount.error.value).toBeNull();
    expect(form.validation.accountError.value).toBe(false);
    form.validation.markSaveAttempted();
    expect(form.amount.error.value).toBe("empty");
    expect(form.validation.accountError.value).toBe(true);
    expect(form.validation.hasFieldError.value).toBe(true);
  });

  it("合法金额 amountCents 按分换算；reset 清空金额与错误态", () => {
    const form = useScheduledPlanForm();
    form.amount.text.value = "12.34";
    expect(form.amount.error.value).toBeNull();
    expect(form.amount.cents.value).toBe(1234);
    form.validation.markSaveAttempted();
    form.reset();
    expect(form.amount.text.value).toBe("");
    expect(form.amount.error.value).toBeNull();
    expect(form.validation.accountError.value).toBe(false);
  });

  it("金额算式失焦回填：amount.markBlurred 把 10+5 回填为 15", () => {
    const form = useScheduledPlanForm();
    form.amount.text.value = "10+5";
    form.amount.markBlurred();
    expect(form.amount.text.value).toBe("15");
    expect(form.amount.cents.value).toBe(1500);
  });

  it("submitCreate 提交锁：并发双击只建一单，释放后 submitting 回落", async () => {
    await useReferenceStore().refresh();
    const form = useScheduledPlanForm();
    form.draft.accountId.value = "acc-1";
    let release: ((v: unknown) => void) | null = null;
    const gate = new Promise<unknown>((resolve) => {
      release = resolve;
    });
    wireInvokeSeam({
      overrides: {
        ...BASE_OVERRIDES,
        create_scheduled_transaction: () => gate,
      },
    });
    const first = form.submitCreate({ kind: "subscription", amountCents: 100 });
    const second = form.submitCreate({ kind: "subscription", amountCents: 100 });
    await flushMicrotasks();
    expect(
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_scheduled_transaction").length,
    ).toBe(1);
    expect(form.submitting.value).toBe(true);
    release!(null);
    await Promise.all([first, second]);
    expect(form.submitting.value).toBe(false);
  });
});

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}
