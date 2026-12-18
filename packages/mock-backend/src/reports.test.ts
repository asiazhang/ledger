import { beforeEach, describe, expect, it } from "vitest";
import { installMockBackend } from "./index";
import { invoke } from "./tauri/core";
import { listen } from "./tauri/event";

beforeEach(() => {
  installMockBackend();
});

function captureLedgerChanged(): () => number {
  let count = 0;
  void listen("ledger:changed", () => {
    count++;
  });
  return () => count;
}

interface MonthlyRow {
  month: string;
  income_cents: number;
  expense_cents: number;
  refund_cents: number;
}

interface CategoryRow {
  category_id: string;
  category_name: string;
  amount_cents: number;
}

interface MerchantRow {
  merchant_id: string;
  merchant_name: string;
  amount_cents: number;
  transaction_count: number;
}

async function monthlyFeb(): Promise<MonthlyRow[]> {
  return invoke<MonthlyRow[]>("monthly_summary", {
    year: 2026,
    from: "2026-02-01",
    to: "2026-02-28",
  });
}

describe("报表日期极值：report_date_range", () => {
  it("极值随自建与删除收窄：自建早于种子的交易成为新最小，删除后回到原极值", async () => {
    const before = await invoke<{ min_date: string | null; max_date: string | null }>(
      "report_date_range",
    );
    const id = await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 100,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        date: "2026-01-01",
      },
    });
    await expect(invoke("report_date_range")).resolves.toEqual({
      min_date: "2026-01-01",
      max_date: before.max_date,
    });

    await invoke<void>("delete_transaction", { id });
    await expect(invoke("report_date_range")).resolves.toEqual(before);
  });
});

describe("月度汇总：monthly_summary（毛值三列，相对增量口径）", () => {
  it("自建二月三笔后该月行三列各增自建额，期间边界含两端", async () => {
    const before = (await monthlyFeb()).find((r) => r.month === "2026-02");
    const beforeDay = await invoke<MonthlyRow[]>("monthly_summary", {
      year: 2026,
      from: "2026-02-03",
      to: "2026-02-03",
    });

    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 6_600,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        category_id: "mock-cat-transport",
        date: "2026-02-03",
      },
    });
    await invoke<string>("create_transaction", {
      input: {
        kind: "income",
        amount_cents: 8_800,
        currency_code: "CNY",
        account_id: "mock-acc-bank",
        category_id: "mock-cat-salary",
        date: "2026-02-04",
      },
    });
    await invoke<string>("create_transaction", {
      input: {
        kind: "refund",
        amount_cents: 1_500,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        category_id: "mock-cat-transport",
        date: "2026-02-05",
      },
    });

    const row = (await monthlyFeb()).find((r) => r.month === "2026-02");
    expect(row).toEqual({
      month: "2026-02",
      income_cents: (before?.income_cents ?? 0) + 8_800,
      expense_cents: (before?.expense_cents ?? 0) + 6_600,
      refund_cents: (before?.refund_cents ?? 0) + 1_500,
    });

    const day = await invoke<MonthlyRow[]>("monthly_summary", {
      year: 2026,
      from: "2026-02-03",
      to: "2026-02-03",
    });
    const beforeDayRow = beforeDay.find((r) => r.month === "2026-02");
    expect(day.find((r) => r.month === "2026-02")?.expense_cents).toBe(
      (beforeDayRow?.expense_cents ?? 0) + 6_600,
    );
    expect(day.find((r) => r.month === "2026-02")?.income_cents).toBe(
      beforeDayRow?.income_cents ?? 0,
    );

    const legacy = await invoke<MonthlyRow[]>("monthly_summary", {
      year: 2026,
      from: null,
      to: null,
    });
    expect(legacy.find((r) => r.month === "2026-02")).toEqual(row);
  });
});

describe("分类份额：category_shares（净值口径，自建分类验证）", () => {
  it("自建分类两笔支出后该月分类行数额为自建和，且分类汇总和等于范围毛支出减退款", async () => {
    const categoryId = await invoke<string>("create_category", {
      input: { name: "报表自建分类", kind: "expense" },
    });
    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 4_400,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        category_id: categoryId,
        date: "2026-02-10",
      },
    });
    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 1_600,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        category_id: categoryId,
        date: "2026-02-11",
      },
    });

    const rows = await invoke<CategoryRow[]>("category_shares", {
      kind: "expense",
      month: null,
      year: null,
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(rows.find((r) => r.category_id === categoryId)).toEqual({
      category_id: categoryId,
      category_name: "报表自建分类",
      amount_cents: 6_000,
    });

    const monthly = (await monthlyFeb()).find((r) => r.month === "2026-02");
    expect(rows.reduce((sum, r) => sum + r.amount_cents, 0)).toBe(
      (monthly?.expense_cents ?? 0) - (monthly?.refund_cents ?? 0),
    );

    const legacy = await invoke<CategoryRow[]>("category_shares", {
      kind: "expense",
      month: "2026-02",
      year: 2026,
      from: null,
      to: null,
    });
    expect(legacy.find((r) => r.category_id === categoryId)?.amount_cents).toBe(6_000);
  });

  it("子类直归本类不模拟上卷：早餐子类支出后早餐行增自建额、父分类行不变", async () => {
    const args = {
      kind: "expense",
      month: null,
      year: null,
      from: "2026-02-01",
      to: "2026-02-28",
    };
    const before = await invoke<CategoryRow[]>("category_shares", args);
    const breakfastBefore =
      before.find((r) => r.category_id === "mock-cat-food-breakfast")?.amount_cents ?? 0;
    const foodBefore = before.find((r) => r.category_id === "mock-cat-food")?.amount_cents ?? 0;

    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 4_400,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        category_id: "mock-cat-food-breakfast",
        date: "2026-02-12",
      },
    });

    const rows = await invoke<CategoryRow[]>("category_shares", args);
    expect(rows.find((r) => r.category_id === "mock-cat-food-breakfast")?.amount_cents).toBe(
      breakfastBefore + 4_400,
    );
    expect(rows.find((r) => r.category_id === "mock-cat-food")?.amount_cents ?? 0).toBe(foodBefore);
  });
});

describe("商户消费排行：merchant_shares（expense_net + 同口径笔数 + total，自建验证）", () => {
  it("自建商户两笔后行数额与笔数为自建值，total 随自建增；topN 截断不改 total", async () => {
    const merchantId = await invoke<string>("create_merchant", {
      input: { name: "报表自建商户" },
    });
    const otherId = await invoke<string>("create_merchant", {
      input: { name: "报表自建商户二" },
    });
    const before = await invoke<{ rows: MerchantRow[]; total_cents: number }>("merchant_shares", {
      year: 2026,
      from: "2026-02-01",
      to: "2026-02-28",
      topN: null,
    });

    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 1_000,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        merchant_id: merchantId,
        date: "2026-02-10",
      },
    });
    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 2_000,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        merchant_id: merchantId,
        date: "2026-02-11",
      },
    });
    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 500,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        merchant_id: otherId,
        date: "2026-02-12",
      },
    });

    const report = await invoke<{ rows: MerchantRow[]; total_cents: number }>("merchant_shares", {
      year: 2026,
      from: "2026-02-01",
      to: "2026-02-28",
      topN: null,
    });
    expect(report.rows.find((r) => r.merchant_id === merchantId)).toEqual({
      merchant_id: merchantId,
      merchant_name: "报表自建商户",
      amount_cents: 3_000,
      transaction_count: 2,
    });
    expect(report.total_cents).toBe(before.total_cents + 3_500);

    const topped = await invoke<{ rows: MerchantRow[]; total_cents: number }>("merchant_shares", {
      year: 2026,
      from: "2026-02-01",
      to: "2026-02-28",
      topN: 1,
    });
    expect(topped.rows).toHaveLength(1);
    expect(topped.rows[0]).toEqual(report.rows[0]);
    expect(topped.total_cents).toBe(report.total_cents);

    const legacy = await invoke<{ rows: MerchantRow[]; total_cents: number }>("merchant_shares", {
      year: 2026,
      from: null,
      to: null,
      topN: null,
    });
    expect(
      legacy.rows.find((r) => r.merchant_id === merchantId)?.amount_cents,
    ).toBeGreaterThanOrEqual(3_000);
  });

  it("软删商户历史引用照常统计（自建商户软删后仍有行）", async () => {
    const merchantId = await invoke<string>("create_merchant", {
      input: { name: "待删报表商户" },
    });
    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 3_300,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        merchant_id: merchantId,
        date: "2026-02-20",
      },
    });
    await invoke<void>("delete_merchant", { id: merchantId });

    const report = await invoke<{ rows: MerchantRow[]; total_cents: number }>("merchant_shares", {
      year: 2026,
      from: "2026-02-01",
      to: "2026-02-28",
      topN: null,
    });
    expect(report.rows.find((r) => r.merchant_id === merchantId)).toEqual({
      merchant_id: merchantId,
      merchant_name: "待删报表商户",
      amount_cents: 3_300,
      transaction_count: 1,
    });
  });
});

describe("报表域读命令不发 ledger:changed", () => {
  it("四条聚合命令全部零信号", async () => {
    const changed = captureLedgerChanged();
    await invoke("report_date_range");
    await invoke("monthly_summary", { year: 2026, from: null, to: null });
    await invoke("category_shares", {
      kind: "expense",
      month: null,
      year: null,
      from: null,
      to: null,
    });
    await invoke("merchant_shares", { year: 2026, from: null, to: null, topN: null });
    expect(changed()).toBe(0);
  });
});
