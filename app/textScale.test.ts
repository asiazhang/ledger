import { fontScale, setFontScale } from "nsh";
import { expect, open, test } from "nsh/test";
import {
  TEXT_SCALE_OPTIONS,
  hydrateAppStore,
  normalizeTextScaleSetting,
  resetAppStore,
  resetTextScalePreference,
  setTextScalePreference,
  stepTextScale,
  textScaleSetting,
} from "./state/appStore";
import { resetOverlays } from "./overlayRegistry";
import { resetRouter } from "./state/router";
import { resetShortcutState } from "./state/shortcuts";
import { resetStorageCache, saveLocal } from "./state/storage";

function resetAllState() {
  resetStorageCache();
  resetAppStore();
  resetOverlays();
  resetRouter();
  resetShortcutState();
}

function createMockModules() {
  return {
    "ledger-native": {
      "LedgerRuntime.bootstrap": async () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.getBootStatus": () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.latestEventSeq": () => 0,
      "LedgerRuntime.waitEvents": () => new Promise(() => {}),
      "LedgerRuntime.restartApp": async () => ({ phase: "ready" }),
      "LedgerRuntime.prepareExit": async () => {},
      "LedgerRuntime.logFrontendError": () => {},
      "LedgerRuntime.setAutoUpdateEnabled": () => {},
      "LedgerRuntime.appBuildInfo": () => ({
        version: "0.21.1",
        git_sha: "abc1234",
        build_profile: "debug",
      }),
      "LedgerScheduled.setAutoExecutionEnabled": () => {},
      "LedgerCurrencies.listCurrencies": async () => [
        { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
      ],
      "LedgerAccounts.listAccounts": async () => [
        { id: "acc-1", name: "现金钱包", type: "cash", currency_code: "CNY", is_archived: false },
      ],
      "LedgerCategories.listCategories": async () => [
        { id: "cat-1", name: "餐饮", kind: "expense", parent_id: null, sort_order: 0 },
      ],
      "LedgerMerchants.listMerchants": async () => [],
      "LedgerInsurer.listInsurers": async () => [],
      "LedgerSettings.getBaseCurrency": async () => ({ code: "CNY" }),
      "LedgerSettings.getLogLevel": async () => ({ level: "info" }),
      "LedgerBook.listBooks": async () => ({
        books: [{ id: "b1", name: "默认账本", dir: "/tmp/b1" }],
        active_id: "b1",
        mutable: true,
        fallback_reason: null,
      }),
      "LedgerReports.dashboardNetWorthSnapshot": async () => ({
        overview: {
          native_currency: "CNY",
          net_worth_cents: 1285000,
          accounts_balance_cents: 1000000,
          holdings_market_value_cents: 285000,
          physical_assets_value_cents: 0,
        },
        balance_sheet: {
          native_currency: "CNY",
          as_of_date: "2026-12-27",
          total_assets_cents: 1285000,
          total_liabilities_cents: 0,
          net_worth_cents: 1285000,
          accounts_balance_cents: 1000000,
          holdings_market_value_cents: 285000,
          physical_assets_value_cents: 0,
          hidden_holdings_native_cents: 0,
          unpriced_holding_count: 0,
          buckets: [],
        },
        net_worth_trend: {
          native_currency: "CNY",
          granularity: "month",
          points: [
            { date: "2026-10-31", net_worth_cents: 1100000 },
            { date: "2026-11-30", net_worth_cents: 1200000 },
            { date: "2026-12-27", net_worth_cents: 1285000 },
          ],
          missing_price_total: 0,
          missing_fx_total: 0,
        },
      }),
      "LedgerReports.monthlySummary": async () => [],
      "LedgerReports.reportDateRange": async () => ({
        min_date: "2026-01-01",
        max_date: "2026-12-27",
      }),
      "LedgerBudget.budgetAnnualSummary": async () => ({
        annual_budget_total_cents: 0,
        spent_cents: 0,
        over_budget: false,
      }),
      "LedgerFinancialFreedom.financialFreedom": async () => ({
        ratio: 0,
        numerator_cents: 0,
        denominator_cents: 0,
        coverage_years: 0,
        native_currency: "CNY",
      }),
      "LedgerInvestment.listHoldings": async () => [],
      "LedgerInvestment.listInstruments": async () => ({ items: [], total: 0 }),
      "LedgerInvestment.cumulativePnlNativeTotal": async () => ({
        total_cents: 0,
        native_currency: "CNY",
      }),
      "LedgerScheduled.listScheduledTransactions": async () => [],
      "LedgerScheduled.subscriptionSpendOverview": async () => ({
        native_currency: "CNY",
        this_month_native_cents: 0,
        this_year_native_cents: 0,
        months: [],
        rows: [],
        projected_month_native_cents: 0,
        projected_year_native_cents: 0,
      }),
      "LedgerSavingsGoal.savingsGoalProgress": async () => [],
      "LedgerTransactions.listTransactions": async () => ({
        items: [
          {
            id: "tx-1",
            kind: "expense",
            date: "2026-12-27",
            account_id: "acc-1",
            to_account_id: null,
            funding_account_id: null,
            category_id: "cat-1",
            merchant_id: null,
            policy_id: null,
            loan_id: null,
            amount_cents: 5600,
            amount_native_cents: 5600,
            currency_code: "CNY",
            fx_rate_used: null,
            fx_rate_source: null,
            note: "午餐",
            source: null,
            convert: null,
            refund_of_transaction_id: null,
            fundings: [],
            purchases: [],
            source_order_no: null,
            created_at: "2026-12-27T04:00:00Z",
            version: 1,
            device_id: "dev1",
            updated_at: "2026-12-27T04:00:00Z",
            is_deleted: false,
          },
        ],
        total: 1,
        summary: {
          income_native_cents: 0,
          expense_native_cents: 5600,
          refund_native_cents: 0,
          transfer_native_cents: 0,
          net_cashflow_native_cents: -5600,
          missing_fx_count: 0,
        },
      }),
      "LedgerEncryption.getRememberPassphraseSupport": async () => ({
        supported: false,
        mode: "biometry",
      }),
    },
  };
}

function findNode(nodes: any[], testID: string): any {
  for (const node of nodes) {
    if (node.testID === testID) return node;
    if (node.children) {
      const hit = findNode(node.children, testID);
      if (hit) return hit;
    }
  }
  return null;
}

function collectTextHeights(node: any): number[] {
  const out: number[] = [];
  if (node?.type === "text") out.push(node.frame.height);
  for (const child of node?.children ?? []) {
    out.push(...collectTextHeights(child));
  }
  return out;
}

function collectVerticalOverflows(node: any, out: string[] = []): string[] {
  if (!node || !node.frame) return out;
  const parentBottom = node.frame.y + node.frame.height;
  for (const child of node.children ?? []) {
    if (!child || !child.frame) continue;
    if (child.type === "text" && node.frame.height > 0 && node.frame.height <= 44) {
      if (
        child.frame.height > node.frame.height + 1 ||
        child.frame.y + child.frame.height > parentBottom + 1.5
      ) {
        out.push(
          `${node.testID ?? node.type}(h=${node.frame.height}) < text(h=${child.frame.height},y=${child.frame.y},py=${node.frame.y})`,
        );
      }
    }
    collectVerticalOverflows(child, out);
  }
  return out;
}

test("textScale presets exclude shrink tier and normalize strictly", () => {
  expect(TEXT_SCALE_OPTIONS.map((o) => o.id)).toEqual(["system", "100", "115", "130", "150"]);
  expect(normalizeTextScaleSetting("system")).toBe("system");
  expect(normalizeTextScaleSetting("100")).toBe("100");
  expect(normalizeTextScaleSetting("115")).toBe("115");
  expect(normalizeTextScaleSetting("130")).toBe("130");
  expect(normalizeTextScaleSetting("150")).toBe("150");
  expect(normalizeTextScaleSetting("90")).toBeNull();
  expect(normalizeTextScaleSetting(1.5)).toBeNull();
  expect(normalizeTextScaleSetting("small")).toBeNull();
});

test("textScale hydrates, persists, steps from effective fontScale, and resets", () => {
  resetAllState();
  saveLocal("text_scale", "130");
  hydrateAppStore();
  expect(textScaleSetting()).toBe("130");
  expect(fontScale()).toBeCloseTo(1.3, 4);

  setTextScalePreference("115");
  expect(textScaleSetting()).toBe("115");
  expect(fontScale()).toBeCloseTo(1.15, 4);
  setTextScalePreference("130");

  expect(stepTextScale("increase")).toBe("150");
  expect(stepTextScale("increase")).toBe("150");
  expect(stepTextScale("decrease")).toBe("130");
  expect(stepTextScale("decrease")).toBe("115");
  expect(stepTextScale("decrease")).toBe("100");
  expect(stepTextScale("decrease")).toBe("100");

  resetTextScalePreference();
  expect(textScaleSetting()).toBe("system");

  setFontScale(1.2);
  expect(stepTextScale("increase")).toBe("130");
  resetTextScalePreference();

  setFontScale(1.2);
  expect(stepTextScale("decrease")).toBe("115");
  resetTextScalePreference();

  setFontScale(1.6);
  expect(stepTextScale("increase")).toBe("150");
  resetTextScalePreference();

  setFontScale(1.6);
  expect(stepTextScale("decrease")).toBe("150");

  resetAppStore();
  expect(textScaleSetting()).toBe("system");
});

test("plot labels already scale natively under fontScale without manual multiplication", async () => {
  const app1 = await open("./components/ComponentsTestApp.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 900,
    fontScale: 1.0,
  });
  await app1.waitFor("id:sample-bar-plot");
  const plot1 = findNode(app1.layoutTree(), "sample-bar-plot");

  const app2 = await open("./components/ComponentsTestApp.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 900,
    fontScale: 1.5,
  });
  await app2.waitFor("id:sample-bar-plot");
  const plot2 = findNode(app2.layoutTree(), "sample-bar-plot");

  const h1 = collectTextHeights(plot1);
  const h2 = collectTextHeights(plot2);
  expect(h1.length).toBeGreaterThan(0);
  expect(h2.length).toBe(h1.length);
  for (let i = 0; i < h1.length; i++) {
    expect(h2[i]).toBeGreaterThan(h1[i]);
  }
});

test("settings text scale persists, resizes preview text, and shortcuts keep mod+0 for AI", async () => {
  resetAllState();
  const app = await open("./App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    fontScale: 1.0,
    storage: {
      last_route_name: JSON.stringify("settings"),
    },
    modules: createMockModules(),
  });

  await app.waitFor("id:settings-text-scale-select");
  await app.waitFor("id:settings-text-scale-preview");
  const previewAt100 = findNode(app.layoutTree(), "settings-text-scale-preview");
  const baseHeights = collectTextHeights(previewAt100);
  expect(baseHeights.length).toBe(3);

  await app.press("id:settings-text-scale-select");
  await app.waitFor("text:特大（150%）");
  await app.press("text:特大（150%）");
  await app.waitUntil(() => app.storage().text_scale === JSON.stringify("150"));

  const previewAt150 = findNode(app.layoutTree(), "settings-text-scale-preview");
  const scaledHeights = collectTextHeights(previewAt150);
  expect(scaledHeights.length).toBe(3);
  for (let i = 0; i < 3; i++) {
    expect(scaledHeights[i]).toBeGreaterThan(baseHeights[i]);
  }

  await app.keyboard.press("ctrl+-");
  await app.waitUntil(() => app.storage().text_scale === JSON.stringify("130"));
  await app.keyboard.press("ctrl+=");
  await app.waitUntil(() => app.storage().text_scale === JSON.stringify("150"));
  await app.keyboard.press("ctrl+shift+0");
  await app.waitUntil(() => app.storage().text_scale === JSON.stringify("system"));

  await app.keyboard.press("ctrl+0");
  await app.waitFor("id:ai-session-rail");
  expect(app.storage().text_scale).toBe(JSON.stringify("system"));
});

test("core views have no vertical text overflow in controls at fontScale 1.5", async () => {
  resetAllState();
  const app = await open("./App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    fontScale: 1.5,
    modules: createMockModules(),
  });

  await app.waitFor("id:desktop-shell");
  await app.waitFor("id:net-worth-value");
  const dashboardOverflows = collectVerticalOverflows(findNode(app.layoutTree(), "desktop-shell"));
  if (dashboardOverflows.length > 0) console.log("DASHBOARD_OVERFLOWS:", dashboardOverflows);

  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-text-scale-preview");
  const settingsOverflows = collectVerticalOverflows(findNode(app.layoutTree(), "settings-view"));
  if (settingsOverflows.length > 0) console.log("SETTINGS_OVERFLOWS:", settingsOverflows);

  await app.press("id:nav-item-transactions");
  await app.waitFor("id:tx-create-btn");
  await app.waitFor("text:午餐");
  const txOverflows = collectVerticalOverflows(findNode(app.layoutTree(), "desktop-shell"));
  if (txOverflows.length > 0) console.log("TX_OVERFLOWS:", txOverflows);

  await app.press("id:tx-create-btn");
  await app.waitFor("id:tx-form-title");
  const modalTree = app.layoutTree();
  const modalOverflows = modalTree.flatMap((root: any) => collectVerticalOverflows(root));
  if (modalOverflows.length > 0) console.log("MODAL_OVERFLOWS:", modalOverflows);

  await app.press("id:tx-form-cancel");
  await app.setViewport(390, 844);
  await app.waitFor("id:mobile-shell");
  await app.press("id:mobile-menu-btn");
  await app.waitFor("id:mobile-nav-item-settings");
  const mobileDrawerOverflows = app
    .layoutTree()
    .flatMap((root: any) => collectVerticalOverflows(root));
  if (mobileDrawerOverflows.length > 0) {
    console.log("MOBILE_DRAWER_OVERFLOWS:", mobileDrawerOverflows);
  }
  await app.press("id:mobile-nav-item-settings");
  await app.waitFor("id:settings-tab-appearance");
  await app.press("id:settings-tab-appearance");
  await app.waitFor("id:settings-text-scale-preview");
  const mobileSettingsOverflows = collectVerticalOverflows(
    findNode(app.layoutTree(), "settings-view"),
  );
  if (mobileSettingsOverflows.length > 0) {
    console.log("MOBILE_SETTINGS_OVERFLOWS:", mobileSettingsOverflows);
  }

  expect(dashboardOverflows).toEqual([]);
  expect(settingsOverflows).toEqual([]);
  expect(txOverflows).toEqual([]);
  expect(modalOverflows).toEqual([]);
  expect(mobileDrawerOverflows).toEqual([]);
  expect(mobileSettingsOverflows).toEqual([]);
});
