import { beforeEach, describe, expect, it } from "vitest";
import { installMockBackend } from "./index";
import { db } from "./state";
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

  it("同名同额商户排序满足反对称性与稳定次级键（merchant_id 码点序）", async () => {
    const m1 = await invoke<string>("create_merchant", { input: { name: "同名商户" } });
    const m2 = await invoke<string>("create_merchant", { input: { name: "同名商户" } });
    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 1_234,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        merchant_id: m1,
        date: "2026-03-10",
      },
    });
    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 1_234,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        merchant_id: m2,
        date: "2026-03-11",
      },
    });

    const args = { year: 2026, from: "2026-03-01", to: "2026-03-31", topN: null };
    const forward = await invoke<{ rows: MerchantRow[]; total_cents: number }>(
      "merchant_shares",
      args,
    );
    const forwardIds = forward.rows
      .filter((r) => r.merchant_name === "同名商户")
      .map((r) => r.merchant_id);

    db().transactions.reverse();
    db().merchants.reverse();

    const reversed = await invoke<{ rows: MerchantRow[]; total_cents: number }>(
      "merchant_shares",
      args,
    );
    const reversedIds = reversed.rows
      .filter((r) => r.merchant_name === "同名商户")
      .map((r) => r.merchant_id);

    const expected = [m1, m2].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(forwardIds).toEqual(expected);
    expect(reversedIds).toEqual(expected);
  });

  it("同额不同名商户按码点序排列（不受 localeCompare 大小写与区域排序影响）", async () => {
    const names = ["a商户", "乙商户", "B商户", "一商户"];
    const ids = new Map<string, string>();
    for (const name of names) {
      const id = await invoke<string>("create_merchant", { input: { name } });
      ids.set(name, id);
      await invoke<string>("create_transaction", {
        input: {
          kind: "expense",
          amount_cents: 2_222,
          currency_code: "CNY",
          account_id: "mock-acc-cash",
          merchant_id: id,
          date: "2026-04-05",
        },
      });
    }

    const report = await invoke<{ rows: MerchantRow[]; total_cents: number }>("merchant_shares", {
      year: 2026,
      from: "2026-04-01",
      to: "2026-04-30",
      topN: null,
    });
    const matched = report.rows.filter((r) => ids.has(r.merchant_name)).map((r) => r.merchant_name);
    expect(matched).toEqual(["B商户", "a商户", "一商户", "乙商户"]);
  });
});

describe("报表域读命令不发 ledger:changed", () => {
  it("六条聚合命令全部零信号", async () => {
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
    await invoke("spending_rhythm", { from: "2026-01-01", to: "2026-12-31", topN: 10 });
    await invoke("account_flow_summary", { from: "2026-01-01", to: "2026-12-31" });
    expect(changed()).toBe(0);
  });
});

describe("消费节奏与大额排行：spending_rhythm", () => {
  it("关联退款扣减单笔大额净支出，且按星期桶合计等于期间净支出", async () => {
    const expId = await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 500_000,
        currency_code: "CNY",
        account_id: "mock-acc-bank",
        category_id: "mock-cat-shopping",
        note: "大额测试支出",
        date: "2026-08-03",
      },
    });
    await invoke<string>("create_transaction", {
      input: {
        kind: "refund",
        amount_cents: 120_000,
        currency_code: "CNY",
        account_id: "mock-acc-bank",
        category_id: "mock-cat-shopping",
        refund_of_transaction_id: expId,
        note: "部分退款",
        date: "2026-08-05",
      },
    });

    const report = await invoke<{
      total_net_expense_cents: number;
      days_in_period: number;
      active_month_count: number;
      weekday_rows: Array<{ weekday: number; amount_cents: number; day_count: number }>;
      top_expenses: Array<{
        transaction_id: string;
        net_amount_cents: number;
        gross_amount_cents: number;
        refund_cents: number;
      }>;
    }>("spending_rhythm", {
      from: "2026-08-01",
      to: "2026-08-31",
      topN: 5,
    });

    expect(report.days_in_period).toBe(31);
    expect(report.active_month_count).toBe(1);
    expect(report.weekday_rows).toHaveLength(7);
    expect(report.weekday_rows.reduce((s, r) => s + r.day_count, 0)).toBe(31);
    expect(report.weekday_rows.reduce((s, r) => s + r.amount_cents, 0)).toBe(
      report.total_net_expense_cents,
    );
    const hit = report.top_expenses.find((r) => r.transaction_id === expId);
    expect(hit).toMatchObject({
      transaction_id: expId,
      gross_amount_cents: 500_000,
      refund_cents: 120_000,
      net_amount_cents: 380_000,
    });
    expect(report.top_expenses.length).toBeLessThanOrEqual(5);
  });
});

describe("按账户/出资来源汇总：account_flow_summary", () => {
  it("分解出资与派生退款按子行归因，合计严格等于期间月度总收支与总净支出", async () => {
    const expId = await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 10_000,
        currency_code: "CNY",
        account_id: null,
        funding: [
          { account_id: "mock-acc-bank", amount_cents: 7_000 },
          { account_id: "mock-acc-cash", amount_cents: 3_000 },
        ],
        category_id: "mock-cat-shopping",
        date: "2026-09-10",
      },
    });
    await invoke<string>("create_transaction", {
      input: {
        kind: "refund",
        amount_cents: 1_000,
        currency_code: "CNY",
        account_id: null,
        refund_of_transaction_id: expId,
        category_id: "mock-cat-shopping",
        date: "2026-09-11",
      },
    });
    await invoke<string>("create_transaction", {
      input: {
        kind: "transfer",
        amount_cents: 50_000,
        currency_code: "CNY",
        account_id: "mock-acc-bank",
        to_account_id: "mock-acc-ewallet",
        date: "2026-09-12",
      },
    });

    const sepMonthly = (
      await invoke<MonthlyRow[]>("monthly_summary", {
        year: 2026,
        from: "2026-09-01",
        to: "2026-09-30",
      })
    ).find((r) => r.month === "2026-09");
    const flow = await invoke<{
      rows: Array<{ account_id: string; income_cents: number; expense_cents: number }>;
      total_income_cents: number;
      total_expense_cents: number;
    }>("account_flow_summary", { from: "2026-09-01", to: "2026-09-30" });

    expect(flow.total_income_cents).toBe(sepMonthly?.income_cents ?? 0);
    expect(flow.total_expense_cents).toBe(
      (sepMonthly?.expense_cents ?? 0) - (sepMonthly?.refund_cents ?? 0),
    );
    expect(flow.rows.reduce((s, r) => s + r.income_cents, 0)).toBe(flow.total_income_cents);
    expect(flow.rows.reduce((s, r) => s + r.expense_cents, 0)).toBe(flow.total_expense_cents);
  });
});
