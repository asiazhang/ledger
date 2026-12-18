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

interface BudgetRow {
  id: string;
  category_id: string;
  period: string;
  amount_cents: number;
  version?: number;
}

interface ProgressRow {
  budget: { id: string };
  spent_cents: number;
  over_budget: boolean;
}

async function progressOf(budgetId: string): Promise<ProgressRow> {
  const rows = await invoke<ProgressRow[]>("budget_progress");
  const row = rows.find((r) => r.budget.id === budgetId);
  if (!row) throw new Error(`测试辅助：进度行缺席 ${budgetId}`);
  return row;
}

async function createExpense(categoryId: string, date: string, amountCents: number): Promise<void> {
  await invoke<string>("create_transaction", {
    input: {
      kind: "expense",
      amount_cents: amountCents,
      currency_code: "CNY",
      account_id: "mock-acc-cash",
      category_id: categoryId,
      date,
    },
  });
}

describe("预算清单读：夹具投影", () => {
  it("读命令不发 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    await invoke("list_budgets");
    expect(changed()).toBe(0);
  });
});

describe("预算写闭环", () => {
  it("create_budget 落内存并返回 id，list_budgets 出现新行，恰发一次 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    const id = await invoke<string>("create_budget", {
      input: {
        category_id: "mock-cat-food-breakfast",
        period: "monthly",
        amount_cents: 100_000,
        start_date: "2026-01-15",
      },
    });
    expect(id).toBeTruthy();

    const budgets = await invoke<BudgetRow[]>("list_budgets");
    const created = budgets.find((b) => b.id === id);
    expect(created).toMatchObject({
      category_id: "mock-cat-food-breakfast",
      period: "monthly",
      amount_cents: 100_000,
    });
    expect(changed()).toBe(1);
  });

  it("create_budget 引用不存在的分类以存在性校验拒绝（spec #1964 取向）", async () => {
    await expect(
      invoke<string>("create_budget", {
        input: {
          category_id: "mock-cat-none",
          period: "monthly",
          amount_cents: 100,
          start_date: "2026-01-15",
        },
      }),
    ).rejects.toThrow(/mock-cat-none/);
  });

  it("update_budget 改金额与周期（period 缺省不改），list 反映，恰发一次 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    await invoke<void>("update_budget", {
      id: "mock-bud-food-monthly",
      input: { amount_cents: 3_000 },
    });
    await invoke<void>("update_budget", {
      id: "mock-bud-edu-yearly",
      input: { amount_cents: 600_000, period: "monthly" },
    });
    expect(changed()).toBe(2);

    const budgets = await invoke<BudgetRow[]>("list_budgets");
    const food = budgets.find((b) => b.id === "mock-bud-food-monthly");
    expect(food).toMatchObject({ period: "monthly", amount_cents: 3_000 });
    expect(food?.version).toBe(2);
    expect(budgets.find((b) => b.id === "mock-bud-edu-yearly")).toMatchObject({
      period: "monthly",
      amount_cents: 600_000,
    });
  });

  it("update_budget 不存在的预算行报错", async () => {
    await expect(
      invoke<void>("update_budget", { id: "mock-bud-none", input: { amount_cents: 1 } }),
    ).rejects.toThrow(/mock-bud-none/);
  });

  it("delete_budget 软删：list 不再出现，恰发一次 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    await invoke<void>("delete_budget", { id: "mock-bud-food-monthly" });
    expect(changed()).toBe(1);

    const budgets = await invoke<Array<{ id: string }>>("list_budgets");
    expect(budgets.map((b) => b.id)).not.toContain("mock-bud-food-monthly");
  });

  it("delete_budget 不存在的预算行报错", async () => {
    await expect(invoke<void>("delete_budget", { id: "mock-bud-none" })).rejects.toThrow(
      /mock-bud-none/,
    );
  });
});

describe("预算进度：自建预算与窗口增量", () => {
  it("当月窗口只计当月交易、年度窗口计本年交易：自建增量互证", async () => {
    const id = await invoke<string>("create_budget", {
      input: {
        category_id: "mock-cat-medical",
        period: "monthly",
        amount_cents: 100_000_000,
        start_date: "2026-01-01",
      },
    });
    const monthlyBaseline = (await progressOf(id)).spent_cents;

    await createExpense("mock-cat-medical", "2026-12-10", 5_000);
    expect((await progressOf(id)).spent_cents).toBe(monthlyBaseline + 5_000);

    await createExpense("mock-cat-medical", "2026-03-08", 7_000);
    expect((await progressOf(id)).spent_cents).toBe(monthlyBaseline + 5_000);

    await invoke<void>("update_budget", {
      id,
      input: { amount_cents: 100_000_000, period: "yearly" },
    });
    const yearlyAfterMarch = (await progressOf(id)).spent_cents;
    expect(yearlyAfterMarch).toBeGreaterThanOrEqual(monthlyBaseline + 12_000);

    await invoke<void>("update_budget", {
      id,
      input: { amount_cents: 100_000_000, period: "monthly" },
    });
    expect((await progressOf(id)).spent_cents).toBe(monthlyBaseline + 5_000);
  });

  it("超标判定：金额改到已支之下后 over_budget 翻真", async () => {
    const id = await invoke<string>("create_budget", {
      input: {
        category_id: "mock-cat-medical",
        period: "monthly",
        amount_cents: 100_000_000,
        start_date: "2026-01-01",
      },
    });
    await createExpense("mock-cat-medical", "2026-12-10", 5_000);
    const before = await progressOf(id);
    expect(before.over_budget).toBe(false);

    await invoke<void>("update_budget", { id, input: { amount_cents: 100 } });
    const after = await progressOf(id);
    expect(after.spent_cents).toBe(before.spent_cents);
    expect(after.over_budget).toBe(true);
  });

  it("建预算 → 列表出现 → 进度变化：当月新增交易逐笔计入", async () => {
    await createExpense("mock-cat-food-breakfast", "2026-12-10", 3_000);

    const id = await invoke<string>("create_budget", {
      input: {
        category_id: "mock-cat-food-breakfast",
        period: "monthly",
        amount_cents: 100_000_000,
        start_date: "2026-12-01",
      },
    });

    const budgets = await invoke<Array<{ id: string }>>("list_budgets");
    expect(budgets.map((b) => b.id)).toContain(id);

    const before = await progressOf(id);
    expect(before.spent_cents).toBeGreaterThanOrEqual(3_000);
    await createExpense("mock-cat-food-breakfast", "2026-12-11", 2_000);
    expect((await progressOf(id)).spent_cents).toBe(before.spent_cents + 2_000);
  });

  it("软删预算不进进度（删除后进度行消失）", async () => {
    await invoke<void>("delete_budget", { id: "mock-bud-food-monthly" });
    const rows = await invoke<Array<{ budget: { id: string } }>>("budget_progress");
    expect(rows.map((r) => r.budget.id)).not.toContain("mock-bud-food-monthly");
  });
});

describe("预算年度汇总：月预算 ×12 年化 + 本年已支", () => {
  it("未设预算分类的支出不进本年已支；已设分类的当月支出逐笔计入", async () => {
    const before = await invoke<{ spent_cents: number }>("budget_annual_summary");

    await createExpense("mock-cat-food-breakfast", "2026-12-10", 100_000);
    expect((await invoke<{ spent_cents: number }>("budget_annual_summary")).spent_cents).toBe(
      before.spent_cents,
    );

    await createExpense("mock-cat-food", "2026-12-10", 40_000);
    expect((await invoke<{ spent_cents: number }>("budget_annual_summary")).spent_cents).toBe(
      before.spent_cents + 40_000,
    );
  });

  it("软删自建预算后年化总额回落（月预算 ×12 部分退出）", async () => {
    const before = await invoke<{ annual_budget_total_cents: number }>("budget_annual_summary");

    const id = await invoke<string>("create_budget", {
      input: {
        category_id: "mock-cat-medical",
        period: "monthly",
        amount_cents: 100_000,
        start_date: "2026-12-01",
      },
    });
    expect(
      (await invoke<{ annual_budget_total_cents: number }>("budget_annual_summary"))
        .annual_budget_total_cents,
    ).toBe(before.annual_budget_total_cents + 1_200_000);

    await invoke<void>("delete_budget", { id });
    expect(
      (await invoke<{ annual_budget_total_cents: number }>("budget_annual_summary"))
        .annual_budget_total_cents,
    ).toBe(before.annual_budget_total_cents);
  });

  it("超标判定：覆盖分类当月支出超过年化总额后 over_budget 翻真", async () => {
    await invoke<void>("delete_budget", { id: "mock-bud-food-monthly" });
    await invoke<void>("delete_budget", { id: "mock-bud-edu-yearly" });
    const id = await invoke<string>("create_budget", {
      input: {
        category_id: "mock-cat-medical",
        period: "monthly",
        amount_cents: 100,
        start_date: "2026-01-01",
      },
    });
    const before = await invoke<{ annual_budget_total_cents: number; spent_cents: number }>(
      "budget_annual_summary",
    );
    expect(before.annual_budget_total_cents).toBe(1_200);

    await createExpense("mock-cat-medical", "2026-12-10", 10_000_000);
    const after = await invoke<{ spent_cents: number; over_budget: boolean }>(
      "budget_annual_summary",
    );
    expect(after.spent_cents).toBe(before.spent_cents + 10_000_000);
    expect(after.over_budget).toBe(true);
    void id;
  });

  it("读命令不发 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    await invoke("budget_progress");
    await invoke("budget_annual_summary");
    expect(changed()).toBe(0);
  });
});
