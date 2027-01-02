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
import { resetShortcutState } from "../../state/shortcuts";
import { resetSidebarOrder } from "../../state/sidebarOrder";
import { resetStorageCache } from "../../state/storage";
import { clearAllToasts } from "../../state/toast";
import {
  budgetActualPercent,
  budgetPeriodProgress,
  budgetProgressPercent,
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
  resetShortcutState();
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
