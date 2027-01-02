import { expect, open, test } from "nsh/test";
import { setLocale } from "nsh/i18n";
import { AMOUNT_PRIVACY_MASK, amountPrivacyEnabled } from "../../money";
import { resetOverlays } from "../../overlayRegistry";
import type { Account, BudgetProgress, Category, SavingsGoalProgress } from "../../types";
import { resetAppStore } from "../../state/appStore";
import { resetBookStore } from "../../state/bookStore";
import { resetCoreDomainState } from "../../state/coreDomain";
import { resetDesktopState } from "../../state/desktop";
import { resetEncryptionGateState } from "../../state/encryptionGate";
import { resetFeatureToggles } from "../../state/featureToggles";
import { resetReferenceStore } from "../../state/referenceStore";
import { resetRouter } from "../../state/router";
import { resetSidebarOrder } from "../../state/sidebarOrder";
import { resetStorageCache } from "../../state/storage";
import { clearAllToasts } from "../../state/toast";
import {
  budgetActualPercent,
  budgetPeriodProgress,
  budgetProgressPercent,
  buildBudgetTreeRows,
  buildExpenseCategoryOptions,
  resolveBranchPeriodConstraint,
  resolveEarliestBudgetYear,
} from "./budgetHelpers";
import {
  computeActiveGoalsSummary,
  goalSavedPercent,
  isGoalOverdue,
} from "../savings-goal/savingsGoalHelpers";

function resetAllState() {
  amountPrivacyEnabled.set(false);
  resetOverlays();
  resetStorageCache();
  resetAppStore();
  resetFeatureToggles();
  resetSidebarOrder();
  resetRouter();
  resetReferenceStore();
  resetBookStore();
  resetEncryptionGateState();
  resetDesktopState();
  resetCoreDomainState();
  clearAllToasts();
  setLocale("zh-Hans");
}

function createPlanningMock() {
  let idSeq = 300;
  const accounts: Account[] = [
    {
      id: "a1",
      name: "招行储蓄",
      type: "bank",
      currency_code: "CNY",
      initial_balance_cents: 5000000,
      created_at: "2026-01-01T00:00:00Z",
      is_hidden: false,
      is_archived: false,
      credit_limit_cents: null,
      statement_day: null,
      due_day: null,
      version: 1,
      device_id: "dev1",
      updated_at: "2026-01-01T00:00:00Z",
      is_deleted: false,
    },
    {
      id: "a2",
      name: "支付宝余额",
      type: "ewallet",
      currency_code: "CNY",
      initial_balance_cents: 1200000,
      created_at: "2026-01-01T00:00:00Z",
      is_hidden: false,
      is_archived: false,
      credit_limit_cents: null,
      statement_day: null,
      due_day: null,
      version: 1,
      device_id: "dev1",
      updated_at: "2026-01-01T00:00:00Z",
      is_deleted: false,
    },
  ];

  const categories: Category[] = [
    {
      id: "c1",
      name: "餐饮",
      kind: "expense",
      parent_id: null,
      icon: null,
      sort_order: 0,
      created_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "dev1",
      updated_at: "2026-01-01T00:00:00Z",
      is_deleted: false,
    },
    {
      id: "c2",
      name: "交通",
      kind: "expense",
      parent_id: null,
      icon: null,
      sort_order: 1,
      created_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "dev1",
      updated_at: "2026-01-01T00:00:00Z",
      is_deleted: false,
    },
  ];

  const budgets: BudgetProgress[] = [
    {
      budget: {
        id: "bg1",
        category_id: "c1",
        period: "monthly",
        amount_cents: 300000,
        start_date: "2026-01-01",
        created_at: "2026-01-01T00:00:00Z",
        version: 1,
        device_id: "dev1",
        updated_at: "2026-01-01T00:00:00Z",
        is_deleted: false,
      },
      category_name: "餐饮",
      target_cents: 300000,
      spent_cents: 180000,
      over_budget: false,
      parent_id: null,
      parent_name: null,
      over_allocated_cents: 0,
      unallocated_pool: null,
    },
  ];

  const goals: SavingsGoalProgress[] = [
    {
      goal: {
        id: "sg1",
        name: "应急基金",
        target_amount_cents: 10000000,
        deadline: "2027-12-31",
        status: "active",
        planned_monthly_cents: 500000,
        archived_saved_cents: null,
        account_ids: ["a1"],
        created_at: "2026-01-01T00:00:00Z",
        version: 1,
        device_id: "dev1",
        updated_at: "2026-01-01T00:00:00Z",
        is_deleted: false,
      },
      saved_cents: 5000000,
      remaining_cents: 5000000,
      achieved: false,
      currency_code: "CNY",
      pace_monthly_cents: 500000,
      pace_source: "manual",
      eta_months: 10,
      eta_month: "2027-10",
      required_monthly_cents: 416667,
      pace_delta_cents: 83333,
      unpriced_holdings_count: 0,
      excluded_account_ids: [],
    },
    {
      goal: {
        id: "sg2",
        name: "已归档旅行",
        target_amount_cents: 2000000,
        deadline: null,
        status: "archived",
        planned_monthly_cents: null,
        archived_saved_cents: 2000000,
        account_ids: ["a1"],
        created_at: "2025-01-01T00:00:00Z",
        version: 1,
        device_id: "dev1",
        updated_at: "2025-12-01T00:00:00Z",
        is_deleted: false,
      },
      saved_cents: 2000000,
      remaining_cents: 0,
      achieved: true,
      currency_code: "CNY",
      pace_monthly_cents: null,
      pace_source: null,
      eta_months: null,
      eta_month: null,
      required_monthly_cents: null,
      pace_delta_cents: null,
      unpriced_holdings_count: 0,
      excluded_account_ids: [],
    },
  ];

  const modules = {
    "ledger-native": {
      "LedgerRuntime.bootstrap": async () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.getBootStatus": () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.latestEventSeq": () => 0,
      "LedgerRuntime.waitEvents": () => new Promise(() => {}),
      "LedgerRuntime.prepareExit": async () => {},
      "LedgerRuntime.logFrontendError": () => {},
      "LedgerRuntime.setAutoUpdateEnabled": () => {},
      "LedgerScheduled.setAutoExecutionEnabled": () => {},
      "LedgerBook.listBooks": async () => ({
        books: [{ id: "b1", name: "主账本", dir: "/tmp/b1" }],
        active_id: "b1",
        mutable: true,
        fallback_reason: null,
      }),
      "LedgerCurrencies.listCurrencies": async () => [
        { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
      ],
      "LedgerSettings.getBaseCurrency": async () => ({ code: "CNY" }),
      "LedgerSettings.getLogLevel": async () => ({ level: "info" }),
      "LedgerInsurer.listInsurers": async () => [],
      "LedgerMerchants.listMerchants": async () => [],
      "LedgerCategories.listCategories": async () => [...categories],
      "LedgerAccounts.listAccounts": async () => [...accounts],
      "LedgerReports.reportDateRange": async () => ({
        min_date: "2024-03-01",
        max_date: "2026-12-20",
      }),
      "LedgerBudget.budgetProgress": async (year?: number | null) =>
        year && year < 2026
          ? budgets.map((b) => ({
              ...b,
              target_cents:
                b.budget.period === "monthly" ? b.budget.amount_cents * 12 : b.budget.amount_cents,
              spent_cents: 2400000,
            }))
          : [...budgets],
      "LedgerBudget.budgetAnnualSummary": async () => {
        const total = budgets.reduce(
          (acc, b) =>
            acc +
            (b.budget.period === "monthly" ? b.budget.amount_cents * 12 : b.budget.amount_cents),
          0,
        );
        const spent = budgets.reduce((acc, b) => acc + b.spent_cents, 0);
        return {
          annual_budget_total_cents: total,
          spent_cents: spent,
          over_budget: spent > total,
        };
      },
      "LedgerBudget.createBudget": async (input: Record<string, unknown>) => {
        const id = `bg${++idSeq}`;
        const cat = categories.find((c) => c.id === input.category_id);
        budgets.push({
          budget: {
            id,
            category_id: String(input.category_id),
            period: (input.period as "monthly" | "yearly") ?? "monthly",
            amount_cents: Number(input.amount_cents),
            start_date: String(input.start_date),
            created_at: "2026-12-20T00:00:00Z",
            version: 1,
            device_id: "dev1",
            updated_at: "2026-12-20T00:00:00Z",
            is_deleted: false,
          },
          category_name: cat?.name ?? "",
          target_cents: Number(input.amount_cents),
          spent_cents: 0,
          over_budget: false,
          parent_id: cat?.parent_id ?? null,
          parent_name: cat?.parent_id
            ? (categories.find((p) => p.id === cat.parent_id)?.name ?? null)
            : null,
          over_allocated_cents: 0,
          unallocated_pool: null,
        });
        return id;
      },
      "LedgerBudget.updateBudget": async (id: string, input: Record<string, unknown>) => {
        const found = budgets.find((b) => b.budget.id === id);
        if (!found) return;
        found.budget.amount_cents = Number(input.amount_cents);
        if (input.period === "monthly" || input.period === "yearly") {
          found.budget.period = input.period;
        }
        found.target_cents = Number(input.amount_cents);
      },
      "LedgerBudget.deleteBudget": async (id: string) => {
        const idx = budgets.findIndex((b) => b.budget.id === id);
        if (idx >= 0) budgets.splice(idx, 1);
      },
      "LedgerSavingsGoal.savingsGoalProgress": async () => [...goals],
      "LedgerSavingsGoal.createSavingsGoal": async (input: Record<string, unknown>) => {
        const id = `sg${++idSeq}`;
        goals.push({
          goal: {
            id,
            name: String(input.name),
            target_amount_cents: Number(input.target_amount_cents),
            deadline: (input.deadline as string | null) ?? null,
            status: "active",
            planned_monthly_cents: (input.planned_monthly_cents as number | null) ?? null,
            archived_saved_cents: null,
            account_ids: Array.isArray(input.account_ids) ? (input.account_ids as string[]) : [],
            created_at: "2026-12-20T00:00:00Z",
            version: 1,
            device_id: "dev1",
            updated_at: "2026-12-20T00:00:00Z",
            is_deleted: false,
          },
          saved_cents: 1200000,
          remaining_cents: Math.max(0, Number(input.target_amount_cents) - 1200000),
          achieved: false,
          currency_code: "CNY",
          pace_monthly_cents: null,
          pace_source: null,
          eta_months: null,
          eta_month: null,
          required_monthly_cents: null,
          pace_delta_cents: null,
          unpriced_holdings_count: 0,
          excluded_account_ids: [],
        });
        return id;
      },
      "LedgerSavingsGoal.updateSavingsGoal": async (id: string, input: Record<string, unknown>) => {
        const row = goals.find((g) => g.goal.id === id);
        if (!row) return;
        row.goal.name = String(input.name);
        row.goal.target_amount_cents = Number(input.target_amount_cents);
      },
      "LedgerSavingsGoal.archiveSavingsGoal": async (id: string) => {
        const row = goals.find((g) => g.goal.id === id);
        if (row) row.goal.status = "archived";
      },
      "LedgerSavingsGoal.unarchiveSavingsGoal": async (id: string) => {
        const target = goals.find((g) => g.goal.id === id);
        if (!target) return;
        const activeConflicts = goals
          .filter((g) => g.goal.status === "active")
          .flatMap((g) => g.goal.account_ids)
          .filter((aid) => target.goal.account_ids.includes(aid));
        if (activeConflicts.length > 0) {
          const err = new Error("账户冲突") as Error & { code?: string; params?: string[] };
          err.code = "savings-goal.unarchive-account-conflict";
          err.params = activeConflicts;
          throw err;
        }
        target.goal.status = "active";
      },
      "LedgerSavingsGoal.deleteSavingsGoal": async (id: string) => {
        const idx = goals.findIndex((g) => g.goal.id === id);
        if (idx >= 0) goals.splice(idx, 1);
      },
    },
  };

  return { modules, budgets, goals };
}

test("budget and savings helpers compute period progress, percentages, and overdue status", () => {
  const prog = budgetPeriodProgress("monthly", "2026-12-10");
  expect(prog?.totalDays).toBe(31);
  expect(prog?.elapsedDays).toBe(10);
  expect(resolveEarliestBudgetYear("2023-05-01", 2026)).toBe(2023);
  expect(budgetProgressPercent({ spent_cents: 150, target_cents: 100 })).toBe(100);
  expect(budgetActualPercent({ spent_cents: 150, target_cents: 100 })).toBe(150);

  const mock = createPlanningMock();
  expect(goalSavedPercent(mock.goals[0]!)).toBe(50);
  expect(isGoalOverdue(mock.goals[0]!, "2028-01-01")).toBe(true);
  expect(isGoalOverdue(mock.goals[0]!, "2026-12-27")).toBe(false);
  expect(computeActiveGoalsSummary([mock.goals[0]!])?.percent).toBe(50);
});

test("BudgetView supports create, edit period/amount, delete, and past-year read-only review", async () => {
  resetAllState();
  const mock = createPlanningMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-budget");
  await app.waitFor("id:view-budget");
  await app.waitFor("id:budget-annual-summary");
  await app.waitFor("id:budget-spent-bg1");

  await app.press("id:budget-edit-bg1");
  await app.waitFor("id:budget-edit-dialog");
  await app.press("id:budget-edit-period-yearly");
  await app.waitFor("id:budget-edit-period-change-hint");
  await app.clear("id:budget-edit-amount");
  await app.type("id:budget-edit-amount", "36000");
  await app.press("id:budget-edit-save");
  await app.waitUntil(() => !app.shows("id:budget-edit-dialog"));
  expect(mock.budgets[0]?.budget.period).toBe("yearly");
  expect(mock.budgets[0]?.budget.amount_cents).toBe(3600000);

  await app.press("id:budget-year-prev");
  await app.waitFor("id:budget-past-banner");
  expect(app.shows("id:budget-create-card")).toBe(false);
  expect(app.shows("id:budget-create-open")).toBe(false);
  await app.press("id:budget-year-current");
  await app.waitUntil(() => !app.shows("id:budget-past-banner"));

  expect(app.texts("id:budget-year-prev")[0]).toContain(",");
  expect(app.texts("id:budget-year-next")[0]).toContain(".");
  const initialYearText = app.texts("id:budget-year-label")[0] ?? "";
  const initialYear = Number(initialYearText.match(/\d{4}/)?.[0]);
  expect(initialYear).toBeGreaterThan(2024);
  await app.keyboard.press(",");
  await app.waitFor("id:budget-past-banner");
  expect(app.texts("id:budget-year-label")[0]).toContain(String(initialYear - 1));
  expect(app.texts("id:budget-year-current")[0]).toContain("Esc");
  await app.keyboard.press(".");
  await app.waitUntil(() => !app.shows("id:budget-past-banner"));
  expect(app.texts("id:budget-year-label")[0]).toContain(String(initialYear));
  await app.keyboard.press(".");
  expect(app.texts("id:budget-year-label")[0]).toContain(String(initialYear));

  await app.press("id:privacy-toggle-btn");
  await app.waitUntil(() => app.texts("id:budget-progress-percent-bg1")[0] === AMOUNT_PRIVACY_MASK);
  await app.press("id:privacy-toggle-btn");

  expect(app.shows("id:budget-create-card")).toBe(false);
  await app.press("id:budget-create-open");
  await app.waitFor("id:budget-create-dialog");
  await app.press("id:budget-create-category");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.type("id:budget-create-amount", "500");
  await app.press("id:budget-create-submit");
  await app.waitUntil(() => !app.shows("id:budget-create-dialog") && mock.budgets.length === 2);

  await app.press("id:budget-more-bg1");
  await app.waitFor("id:budget-delete-bg1");
  await app.press("id:budget-delete-bg1");
  await app.waitFor("id:budget-delete-dialog");
  await app.keyboard.press(",");
  expect(app.shows("id:budget-past-banner")).toBe(false);
  expect(app.texts("id:budget-year-label")[0]).toContain(String(initialYear));
  await app.press("id:budget-delete-confirm");
  await app.waitUntil(() => mock.budgets.length === 1);
});

test("SavingsGoalsView supports create, edit, archive, unarchive conflict, delete, and privacy mask", async () => {
  resetAllState();
  const mock = createPlanningMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-savingsGoals");
  await app.waitFor("id:view-savingsGoals");
  await app.waitFor("id:savings-goal-summary");

  const percentBox = app.layout("id:savings-goal-summary-percent");
  const progressBox = app.layout("id:savings-goal-summary-progress");
  expect(percentBox).toBeTruthy();
  expect(progressBox).toBeTruthy();
  expect(progressBox!.x).toBeGreaterThanOrEqual(percentBox!.x + percentBox!.width);
  expect(progressBox!.width).toBeGreaterThanOrEqual(48);
  expect(progressBox!.y).toBeGreaterThanOrEqual(percentBox!.y);
  expect(progressBox!.y + progressBox!.height).toBeLessThanOrEqual(
    percentBox!.y + percentBox!.height,
  );

  await app.press("id:savings-goal-new");
  await app.waitFor("id:savings-goal-form-modal");
  await app.type("id:savings-goal-name", "购车基金");
  await app.type("id:savings-goal-amount", "50000");
  await app.press("id:savings-goal-acct-a2");
  await app.press("id:savings-goal-save");
  await app.waitUntil(() => !app.shows("id:savings-goal-form-modal"));
  await app.waitFor("id:savings-goal-created-next-steps");
  expect(mock.goals.some((g) => g.goal.name === "购车基金")).toBe(true);

  await app.press("id:savings-goal-archived-toggle");
  await app.waitFor("id:savings-goals-archived-table");
  await app.press("id:savings-goal-unarchive-sg2");
  await app.waitUntil(
    () => mock.goals.find((g) => g.goal.id === "sg2")?.goal.status === "archived",
  );

  await app.press("id:savings-goal-archive-sg1");
  await app.waitUntil(
    () => mock.goals.find((g) => g.goal.id === "sg1")?.goal.status === "archived",
  );

  await app.press("id:savings-goal-unarchive-sg2");
  await app.waitUntil(() => mock.goals.find((g) => g.goal.id === "sg2")?.goal.status === "active");

  await app.press("id:privacy-toggle-btn");
  await app.waitUntil(() => app.texts("id:savings-goal-summary-saved")[0] === AMOUNT_PRIVACY_MASK);
  await app.press("id:privacy-toggle-btn");

  await app.press("id:savings-goal-delete-sg2");
  await app.waitFor("id:savings-goal-delete-dialog");
  await app.press("id:savings-goal-delete-confirm");
  await app.waitUntil(() => !mock.goals.some((g) => g.goal.id === "sg2"));
});

test("SavingsGoalsView renders hero summary and mobile goal cards within 360px", async () => {
  resetAllState();
  const mock = createPlanningMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 360,
    height: 780,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("savingsGoals") },
    modules: mock.modules,
  });

  await app.waitFor("id:mobile-shell");
  await app.waitFor("id:savings-goal-summary");
  await app.waitFor("id:savings-goals-mobile-list");
  expect(app.shows("id:savings-goals-table")).toBe(false);

  for (const id of [
    "savings-goal-summary",
    "savings-goal-shortcuts",
    "savings-goals-mobile-list",
    "savings-goal-card-sg1",
    "savings-goal-edit-sg1",
    "savings-goal-archive-sg1",
    "savings-goal-delete-sg1",
  ]) {
    const box = app.layout(`id:${id}`);
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360.5);
  }

  await app.press("id:savings-goal-archived-toggle");
  await app.waitFor("id:savings-goals-archived-mobile-list");
  expect(app.shows("id:savings-goals-archived-table")).toBe(false);
  expect(app.shows("id:savings-goal-unarchive-sg2")).toBe(true);

  await app.press("id:savings-goal-guide-btn");
  await app.waitFor("id:savings-goal-guide-modal");
  for (const id of [
    "savings-guide-model",
    "savings-guide-flow",
    "savings-guide-pace",
    "savings-guide-lifecycle",
    "savings-guide-relation",
  ]) {
    const box = app.layout(`id:${id}`);
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360.5);
  }
});

test("BudgetView renders compact mobile rows with visible progress bar, create button, and row action sheet within 360px", async () => {
  resetAllState();
  const mock = createPlanningMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 360,
    height: 780,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("budget") },
    modules: mock.modules,
  });

  await app.waitFor("id:mobile-shell");
  await app.waitFor("id:budget-mobile-list");
  expect(app.shows("id:budget-data-table")).toBe(false);
  expect(app.shows("id:budget-create-card")).toBe(false);
  expect(app.shows("id:budget-create-open")).toBe(true);
  await app.waitFor("id:budget-mobile-card-bg1");
  await app.waitFor("id:budget-progress-percent-bg1");

  const card = app.layout("id:budget-mobile-card-bg1");
  const pct = app.layout("id:budget-progress-percent-bg1");
  expect(card).not.toBeNull();
  expect(pct).not.toBeNull();
  expect(card!.height).toBeLessThanOrEqual(72);
  expect(card!.x + card!.width).toBeLessThanOrEqual(360.5);
  expect(pct!.x + pct!.width).toBeLessThanOrEqual(360.5);

  await app.press("id:budget-mobile-card-bg1");
  await app.waitFor("id:budget-row-actions-dialog");
  expect(app.shows("id:budget-spent-bg1")).toBe(true);
  expect(app.shows("id:budget-edit-bg1")).toBe(true);
  expect(app.shows("id:budget-delete-bg1")).toBe(true);
  await app.press("id:budget-edit-bg1");
  await app.waitFor("id:budget-edit-dialog");
});

test("mobile PinyinCombobox anchors filtered popover directly under input above keyboard", async () => {
  resetAllState();
  const mock = createPlanningMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 390,
    height: 844,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("budget") },
    modules: {
      "ledger-native": {
        ...mock.modules["ledger-native"],
        "LedgerCategories.listCategories": async () => [
          {
            id: "p1",
            name: "人情",
            kind: "expense",
            parent_id: null,
            icon: null,
            sort_order: 0,
            created_at: "2026-01-01T00:00:00Z",
            version: 1,
            device_id: "dev1",
            updated_at: "2026-01-01T00:00:00Z",
            is_deleted: false,
          },
          {
            id: "c-hb",
            name: "礼金红包",
            kind: "expense",
            parent_id: "p1",
            icon: null,
            sort_order: 0,
            created_at: "2026-01-01T00:00:00Z",
            version: 1,
            device_id: "dev1",
            updated_at: "2026-01-01T00:00:00Z",
            is_deleted: false,
          },
        ],
      },
    },
  });

  await app.waitFor("id:budget-create-open");
  await app.press("id:budget-create-open");
  await app.waitFor("id:budget-create-dialog");
  await app.press("id:budget-create-category");
  await app.setKeyboardHeight(300);
  await app.type("id:budget-create-category", "Hb");
  await app.waitUntil(() => app.shows("text:人情 > 礼金红包"));

  const input = app.layout("id:budget-create-category");
  const row = app.layout("text:人情 > 礼金红包");
  expect(input).not.toBeNull();
  expect(row).not.toBeNull();
  expect(row!.clipped).toBe(false);
  expect(row!.y).toBeGreaterThan(input!.y);
  expect(row!.y).toBeLessThan(input!.y + 120);
});

test("BudgetGuideModal opens from budget header and fits within 360x780 mobile viewport", async () => {
  resetAllState();
  const mock = createPlanningMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 360,
    height: 780,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("budget") },
    modules: mock.modules,
  });

  await app.waitFor("id:budget-guide-btn");
  await app.press("id:budget-guide-btn");
  await app.waitFor("id:budget-guide-modal");
  await app.waitFor("id:budget-guide-annual");
  await app.waitFor("id:budget-guide-hierarchy");
  await app.waitFor("id:budget-guide-spent");
  await app.waitFor("id:budget-guide-review");

  const card = app.layout("id:budget-guide-modal-card");
  expect(card).not.toBeNull();
  expect(card!.x + card!.width).toBeLessThanOrEqual(360.5);
});

test("BudgetView keeps previous summary and rows visible with aligned year title while switching years", async () => {
  resetAllState();
  const mock = createPlanningMock();
  let resolvePastProgress: ((rows: BudgetProgress[]) => void) | null = null;
  let resolvePastSummary:
    | ((value: {
        annual_budget_total_cents: number;
        spent_cents: number;
        over_budget: boolean;
      }) => void)
    | null = null;

  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: {
      "ledger-native": {
        ...mock.modules["ledger-native"],
        "LedgerBudget.budgetProgress": async (year?: number | null) => {
          if (year !== null && year !== undefined) {
            return await new Promise<BudgetProgress[]>((resolve) => {
              resolvePastProgress = resolve;
            });
          }
          return [...mock.budgets];
        },
        "LedgerBudget.budgetAnnualSummary": async (year?: number | null) => {
          if (year !== null && year !== undefined) {
            return await new Promise((resolve) => {
              resolvePastSummary = resolve;
            });
          }
          return {
            annual_budget_total_cents: 3600000,
            spent_cents: 180000,
            over_budget: false,
          };
        },
      },
    },
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-budget");
  await app.waitFor("id:budget-annual-summary");
  await app.waitFor("id:budget-spent-bg1");

  const initialYearText = app.texts("id:budget-year-label")[0] ?? "";
  const initialYear = Number(initialYearText.match(/\d{4}/)?.[0]);
  const prevYear = initialYear - 1;

  await app.keyboard.press(",");
  await app.waitFor("id:budget-past-banner");
  expect(app.texts("id:budget-year-label")[0]).toContain(String(prevYear));
  expect(app.shows("id:budget-annual-summary")).toBe(true);
  expect(app.shows("id:budget-spent-bg1")).toBe(true);
  expect(app.texts("id:budget-summary-title")[0]).toContain("本年度预算");
  expect(app.texts("id:budget-summary-title")[0]).not.toContain(String(prevYear));

  await app.waitUntil(() => resolvePastProgress !== null && resolvePastSummary !== null);
  resolvePastProgress!(
    mock.budgets.map((b) => ({
      ...b,
      target_cents: b.budget.amount_cents * 12,
      spent_cents: 2400000,
    })),
  );
  resolvePastSummary!({
    annual_budget_total_cents: 3600000,
    spent_cents: 2400000,
    over_budget: false,
  });
  await app.waitUntil(() =>
    (app.texts("id:budget-summary-title")[0] ?? "").includes(String(prevYear)),
  );
});

test("BudgetView Escape closes guide modal first and returns to current year when on a past year", async () => {
  resetAllState();
  const mock = createPlanningMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-budget");
  await app.waitFor("id:budget-annual-summary");

  const initialYearText = app.texts("id:budget-year-label")[0] ?? "";
  const initialYear = Number(initialYearText.match(/\d{4}/)?.[0]);

  await app.keyboard.press(",");
  await app.waitFor("id:budget-past-banner");
  expect(app.texts("id:budget-year-label")[0]).toContain(String(initialYear - 1));
  expect(app.texts("id:budget-year-current")[0]).toContain("Esc");

  await app.press("id:budget-guide-btn");
  await app.waitFor("id:budget-guide-modal");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:budget-guide-modal"));
  expect(app.shows("id:budget-past-banner")).toBe(true);
  expect(app.texts("id:budget-year-label")[0]).toContain(String(initialYear - 1));

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:budget-past-banner"));
  expect(app.texts("id:budget-year-label")[0]).toContain(String(initialYear));

  await app.keyboard.press("escape");
  expect(app.texts("id:budget-year-label")[0]).toContain(String(initialYear));
});

test("budget tree helpers group envelope branches, derive parent summaries, and resolve branch period constraints", () => {
  const mkCat = (id: string, name: string, parent_id: string | null, sort_order = 0): Category => ({
    id,
    name,
    kind: "expense",
    parent_id,
    icon: null,
    sort_order,
    created_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "dev1",
    updated_at: "2026-01-01T00:00:00Z",
    is_deleted: false,
  });
  const mkBudget = (
    id: string,
    category_id: string,
    category_name: string,
    period: "monthly" | "yearly",
    target_cents: number,
    spent_cents: number,
    overrides: Partial<BudgetProgress> = {},
  ): BudgetProgress => ({
    budget: {
      id,
      category_id,
      period,
      amount_cents: target_cents,
      start_date: "2026-01-01",
      created_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "dev1",
      updated_at: "2026-01-01T00:00:00Z",
      is_deleted: false,
    },
    category_name,
    target_cents,
    spent_cents,
    over_budget: spent_cents > target_cents,
    parent_id: null,
    parent_name: null,
    over_allocated_cents: 0,
    unallocated_pool: null,
    ...overrides,
  });

  const cats: Category[] = [
    mkCat("dining", "餐饮", null, 0),
    mkCat("takeout", "外卖", "dining", 0),
    mkCat("party", "聚餐", "dining", 1),
    mkCat("housing", "住房", null, 1),
    mkCat("rent", "房租", "housing", 0),
    mkCat("utility", "水电", "housing", 1),
    mkCat("travel", "旅行", null, 2),
  ];

  const rows: BudgetProgress[] = [
    mkBudget("b-dining", "dining", "餐饮", "monthly", 200000, 150000, {
      unallocated_pool: { target_cents: 60000, spent_cents: 30000, over_budget: false },
    }),
    mkBudget("b-takeout", "takeout", "外卖", "monthly", 80000, 70000, {
      parent_id: "dining",
      parent_name: "餐饮",
    }),
    mkBudget("b-party", "party", "聚餐", "monthly", 60000, 50000, {
      parent_id: "dining",
      parent_name: "餐饮",
    }),
    mkBudget("b-rent", "rent", "房租", "yearly", 3600000, 1200000, {
      parent_id: "housing",
      parent_name: "住房",
    }),
    mkBudget("b-utility", "utility", "水电", "yearly", 600000, 200000, {
      parent_id: "housing",
      parent_name: "住房",
    }),
    mkBudget("b-travel", "travel", "旅行", "yearly", 1000000, 0),
  ];

  const expanded = buildBudgetTreeRows(rows, { collapsedIds: new Set(), sortDir: 1 });
  expect(expanded.map((r) => `${r.kind}:${r.id}`)).toEqual([
    "parent_summary:summary:housing",
    "budget:b-rent",
    "budget:b-utility",
    "budget:b-travel",
    "budget:b-dining",
    "budget:b-takeout",
    "budget:b-party",
    "unallocated_pool:pool:dining",
  ]);
  const housingSummary = expanded.find((r) => r.id === "summary:housing");
  expect(housingSummary?.kind).toBe("parent_summary");
  expect(housingSummary?.targetCents).toBe(4200000);
  expect(housingSummary?.spentCents).toBe(1400000);

  const collapsed = buildBudgetTreeRows(rows, {
    collapsedIds: new Set(["dining", "housing"]),
    sortDir: 1,
  });
  expect(collapsed.map((r) => r.id)).toEqual(["summary:housing", "b-travel", "b-dining"]);

  expect(resolveBranchPeriodConstraint("takeout", cats, [rows[0]!])).toEqual({
    period: "monthly",
    reason: "parent",
  });
  expect(resolveBranchPeriodConstraint("utility", cats, [rows[3]!])).toEqual({
    period: "yearly",
    reason: "sibling",
  });
  expect(resolveBranchPeriodConstraint("housing", cats, [rows[3]!])).toEqual({
    period: "yearly",
    reason: "child",
  });
  expect(resolveBranchPeriodConstraint("travel", cats, rows)).toBeNull();
  expect(resolveBranchPeriodConstraint("dining", cats, [rows[0]!], "b-dining")).toBeNull();

  const options = buildExpenseCategoryOptions(cats, new Set(["dining"]), "已设预算");
  expect(options.find((o) => o.value === "dining")?.disabled).toBe(true);
  expect(options.find((o) => o.value === "dining")?.title).toBe("餐饮 · 已设预算");
  expect(options.find((o) => o.value === "takeout")?.disabled).toBeUndefined();
});

function createEnvelopeTreeMock() {
  const mkCat = (
    id: string,
    name: string,
    parent_id: string | null,
    sort_order: number,
    is_deleted = false,
  ): Category => ({
    id,
    name,
    kind: "expense",
    parent_id,
    icon: null,
    sort_order,
    created_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "dev1",
    updated_at: "2026-01-01T00:00:00Z",
    is_deleted,
  });
  const mkBudget = (
    id: string,
    category_id: string,
    category_name: string,
    period: "monthly" | "yearly",
    target_cents: number,
    spent_cents: number,
    overrides: Partial<BudgetProgress> = {},
  ): BudgetProgress => ({
    budget: {
      id,
      category_id,
      period,
      amount_cents: target_cents,
      start_date: "2026-01-01",
      created_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "dev1",
      updated_at: "2026-01-01T00:00:00Z",
      is_deleted: false,
    },
    category_name,
    target_cents,
    spent_cents,
    over_budget: spent_cents > target_cents,
    parent_id: null,
    parent_name: null,
    over_allocated_cents: 0,
    unallocated_pool: null,
    ...overrides,
  });

  const categories: Category[] = [
    mkCat("dining", "餐饮", null, 0),
    mkCat("takeout", "外卖", "dining", 0),
    mkCat("party", "聚餐", "dining", 1),
    mkCat("drink", "饮品", "dining", 2),
    mkCat("housing", "住房", null, 1),
    mkCat("rent", "房租", "housing", 0),
    mkCat("utility", "水电", "housing", 1),
    mkCat("fun", "娱乐", null, 2),
    mkCat("games", "游戏", "fun", 0),
    mkCat("travel", "旅行", null, 3),
    mkCat("oldcat", "旧分类", null, 4, true),
  ];

  const budgets: BudgetProgress[] = [
    mkBudget("b-dining", "dining", "餐饮", "monthly", 200000, 150000, {
      unallocated_pool: { target_cents: 60000, spent_cents: 30000, over_budget: false },
    }),
    mkBudget("b-takeout", "takeout", "外卖", "monthly", 80000, 70000, {
      parent_id: "dining",
      parent_name: "餐饮",
    }),
    mkBudget("b-party", "party", "聚餐", "monthly", 60000, 50000, {
      parent_id: "dining",
      parent_name: "餐饮",
    }),
    mkBudget("b-rent", "rent", "房租", "yearly", 3600000, 1200000, {
      parent_id: "housing",
      parent_name: "住房",
    }),
    mkBudget("b-fun", "fun", "娱乐", "monthly", 50000, 60000, {
      over_allocated_cents: 30000,
    }),
    mkBudget("b-games", "games", "游戏", "monthly", 80000, 60000, {
      parent_id: "fun",
      parent_name: "娱乐",
    }),
    mkBudget("b-travel", "travel", "旅行", "yearly", 1000000, 100000),
    mkBudget("b-old", "oldcat", "旧分类", "monthly", 20000, 0),
  ];

  const base = createPlanningMock();
  return {
    modules: {
      "ledger-native": {
        ...base.modules["ledger-native"],
        "LedgerCategories.listCategories": async () => [...categories],
        "LedgerBudget.budgetProgress": async () => [...budgets],
        "LedgerBudget.budgetAnnualSummary": async () => ({
          annual_budget_total_cents: 200000 * 12 + 3600000 + 50000 * 12 + 1000000 + 20000 * 12,
          spent_cents: 150000 + 1200000 + 60000 + 100000,
          over_budget: false,
        }),
      },
    },
  };
}

test("BudgetView renders collapsible envelope tree, unallocated pool, over-allocation warning, read-only parent summary, and flat sort", async () => {
  resetAllState();
  const mock = createEnvelopeTreeMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-budget");
  await app.waitFor("id:budget-name-b-dining");
  await app.waitFor("id:budget-unallocated-pool-dining");
  await app.waitFor("id:budget-parent-summary-housing");
  await app.waitFor("id:budget-over-allocated-b-fun");

  expect(app.texts("id:budget-name-b-takeout")[0]).toBe("外卖");
  expect(app.texts("id:budget-name-b-party")[0]).toBe("聚餐");
  expect(app.texts("id:budget-unallocated-pool-dining").join(" ")).toContain("其他（未单列）");
  expect(app.texts("id:budget-over-allocated-b-fun").join(" ")).toContain("超额分配");
  expect(app.shows("id:budget-toggle-travel")).toBe(false);
  expect(app.shows("id:budget-toggle-oldcat")).toBe(false);
  expect(app.shows("text:分类已删")).toBe(true);
  expect(app.shows("id:budget-edit-summary:housing")).toBe(false);
  expect(app.shows("id:budget-more-summary:housing")).toBe(false);
  expect(app.shows("id:budget-unallocated-pool-fun")).toBe(false);

  expect(app.shows("id:budget-parent-summary-housing")).toBe(true);
  expect(app.shows("id:budget-edit-summary:housing")).toBe(false);
  expect(app.shows("id:budget-more-summary:housing")).toBe(false);
  expect(app.shows("id:budget-spent-summary:housing")).toBe(false);
  expect(app.shows("id:budget-edit-dialog")).toBe(false);
  expect(app.shows("id:budget-delete-dialog")).toBe(false);

  await app.press("id:budget-toggle-dining");
  await app.waitUntil(() => !app.shows("id:budget-name-b-takeout"));
  expect(app.shows("id:budget-name-b-party")).toBe(false);
  expect(app.shows("id:budget-unallocated-pool-dining")).toBe(false);
  await app.press("id:budget-toggle-dining");
  await app.waitFor("id:budget-name-b-takeout");
  await app.waitFor("id:budget-unallocated-pool-dining");

  await app.press("id:budget-toggle-housing");
  await app.waitUntil(() => !app.shows("id:budget-name-b-rent"));
  await app.press("id:budget-toggle-housing");
  await app.waitFor("id:budget-name-b-rent");

  await app.press("id:sort:spent");
  await app.waitUntil(() => !app.shows("id:budget-parent-summary-housing"));
  expect(app.shows("id:budget-unallocated-pool-dining")).toBe(false);
  expect(app.shows("id:budget-toggle-dining")).toBe(false);
  expect(app.texts("id:budget-name-b-takeout")[0]).toBe("餐饮 > 外卖");

  await app.press("id:sort:remaining");
  await app.waitUntil(() => app.texts("id:budget-name-b-takeout")[0] === "餐饮 > 外卖");
  expect(app.shows("id:budget-parent-summary-housing")).toBe(false);

  await app.press("id:sort:progress");
  await app.waitUntil(() => app.texts("id:budget-name-b-takeout")[0] === "餐饮 > 外卖");
  expect(app.shows("id:budget-parent-summary-housing")).toBe(false);

  await app.press("id:sort:target");
  await app.waitUntil(() => app.texts("id:budget-name-b-takeout")[0] === "餐饮 > 外卖");
  expect(app.shows("id:budget-parent-summary-housing")).toBe(false);
  expect(app.shows("id:budget-unallocated-pool-dining")).toBe(false);

  await app.press("id:sort:period");
  await app.waitUntil(() => app.texts("id:budget-name-b-takeout")[0] === "餐饮 > 外卖");
  expect(app.shows("id:budget-parent-summary-housing")).toBe(false);
  expect(app.shows("id:budget-unallocated-pool-dining")).toBe(false);

  await app.press("id:sort:category");
  await app.waitFor("id:budget-parent-summary-housing");
  await app.waitFor("id:budget-unallocated-pool-dining");
  expect(app.texts("id:budget-name-b-takeout")[0]).toBe("外卖");
});

test("BudgetView mobile list shows envelope tree grouping and only opens actions for real budgets", async () => {
  resetAllState();
  const mock = createEnvelopeTreeMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 360,
    height: 780,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("budget") },
    modules: mock.modules,
  });

  await app.waitFor("id:mobile-shell");
  await app.waitFor("id:budget-mobile-list");
  await app.waitFor("id:budget-mobile-card-b-dining");
  await app.waitFor("id:budget-mobile-card-b-takeout");
  await app.waitFor("id:budget-mobile-pool-dining");
  await app.waitFor("id:budget-mobile-summary-housing");
  await app.waitFor("id:budget-mobile-card-b-rent");
  expect(app.shows("id:budget-toggle-dining")).toBe(false);

  const diningBox = app.layout("id:budget-mobile-card-b-dining");
  const takeoutBox = app.layout("id:budget-mobile-card-b-takeout");
  const poolBox = app.layout("id:budget-mobile-pool-dining");
  const summaryBox = app.layout("id:budget-mobile-summary-housing");
  const rentBox = app.layout("id:budget-mobile-card-b-rent");
  expect(diningBox!.y).toBeLessThan(takeoutBox!.y);
  expect(takeoutBox!.y).toBeLessThan(poolBox!.y);
  expect(summaryBox!.y).toBeLessThan(rentBox!.y);

  await app.press("id:budget-mobile-summary-housing");
  await app.waitUntil(() => !app.shows("id:budget-mobile-card-b-rent"));
  expect(app.shows("id:budget-row-actions-dialog")).toBe(false);
  await app.press("id:budget-mobile-summary-housing");
  await app.waitFor("id:budget-mobile-card-b-rent");
  expect(app.shows("id:budget-row-actions-dialog")).toBe(false);

  await expect(app.press("id:budget-mobile-pool-dining")).rejects.toThrow();
  expect(app.shows("id:budget-row-actions-dialog")).toBe(false);

  await app.press("id:budget-mobile-card-b-takeout");
  await app.waitFor("id:budget-row-actions-dialog");
});

test("BudgetView create and edit dialogs lock period to branch period and mark budgeted categories", async () => {
  resetAllState();
  const mock = createEnvelopeTreeMock();
  const app = await open("../../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-budget");
  await app.waitFor("id:budget-name-b-dining");

  await app.press("id:budget-edit-b-dining");
  await app.waitFor("id:budget-edit-dialog");
  await app.waitFor("id:budget-edit-branch-period-hint");
  expect(app.texts("id:budget-edit-branch-period-hint").join(" ")).toContain("按月");
  await expect(app.press("id:budget-edit-period-yearly")).rejects.toThrow("disabled");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:budget-edit-dialog"));

  await app.press("id:budget-create-open");
  await app.waitFor("id:budget-create-dialog");
  await app.press("id:budget-create-category");
  await app.waitFor("text:餐饮 · 已设预算");
  await expect(app.press("text:餐饮 · 已设预算")).rejects.toThrow("disabled");
  await app.type("id:budget-create-category", "水电");
  await app.waitFor("text:住房 > 水电");
  await app.press("text:住房 > 水电");
  await app.waitFor("id:budget-branch-period-hint");
  expect(app.texts("id:budget-branch-period-hint").join(" ")).toContain("按年");
  await expect(app.press("id:budget-create-period-monthly")).rejects.toThrow("disabled");
  expect(app.texts("id:budget-period-hint").join(" ")).toContain("按年预算");
});
