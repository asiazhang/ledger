import { expect, open, test } from "nsh/test";
import { setLocale } from "../i18n";
import { resetOverlays } from "../overlayRegistry";
import { resetAppStore } from "../state/appStore";
import { resetBookStore } from "../state/bookStore";
import { resetDesktopState } from "../state/desktop";
import { resetEncryptionGateState } from "../state/encryptionGate";
import { resetFeatureToggles } from "../state/featureToggles";
import { resetReferenceStore } from "../state/referenceStore";
import { resetRouter } from "../state/router";
import { resetShortcutState } from "../state/shortcuts";
import { resetSidebarOrder } from "../state/sidebarOrder";
import { resetStorageCache } from "../state/storage";
import { clearAllToasts } from "../state/toast";
import {
  formatRatePercent,
  hasMissingLeg,
  percentTextToBps,
  repaymentProgressPercent,
} from "./loan/loanHelpers";
import {
  CITY_AVG_WAGES,
  deriveContributionBaseYuan,
  findCityAvgWage,
} from "./pension/cityAvgWages";
import {
  buildBreakdownLegs,
  clearUnfinishedConfig,
  coverageScalePct,
  hasUnfinishedConfig,
  isValidBirthYearMonth,
  loadUnfinishedConfig,
  saveUnfinishedConfig,
} from "./pension/pensionHelpers";
import { dayDiffIso, isPolicyExpired } from "./policy/policyHelpers";
import {
  canTogglePauseResume,
  isScheduledTab,
  isZeroExecutionActive,
} from "./scheduled/scheduledHelpers";
import type { PensionEstimate, Policy } from "../types";

function resetAllState() {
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
  clearAllToasts();
  setLocale("zh-CN");
}

function createExtendedMock() {
  return {
    "ledger-native": {
      "LedgerRuntime.getBootStatus": () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.bootstrap": async () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.latestEventSeq": () => 0,
      "LedgerRuntime.waitEvents": () => new Promise(() => {}),
      "LedgerRuntime.appBuildInfo": () => ({ version: "0.12.0", commit: "abc1234" }),
      "LedgerRuntime.getAiPrompt": () => "Use Authorization: Bearer test-token",
      "LedgerRuntime.getApiServerStatus": () => ({
        address: "127.0.0.1:9527",
        state: "failed",
        locked: false,
        reason: "port-in-use",
      }),
      "LedgerRuntime.logFrontendError": () => {},
      "LedgerRuntime.prepareExit": async () => {},
      "LedgerRuntime.createPreUpdateBackup": async () => ({ path: "/tmp/pre.db" }),
      "LedgerRuntime.setAutoUpdateEnabled": () => {},
      "LedgerCurrencies.listCurrencies": async () => [
        { code: "CNY", name: "人民币", symbol: "¥", minor_units: 2 },
      ],
      "LedgerAccounts.listAccounts": async () => [
        {
          id: "a1",
          name: "招商银行",
          type: "bank",
          currency_code: "CNY",
          initial_balance_cents: 100000,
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
      ],
      "LedgerAccounts.auditBalanceCache": async () => ({ mismatched: [] }),
      "LedgerCategories.listCategories": async () => [],
      "LedgerMerchants.listMerchants": async () => [],
      "LedgerInsurer.listInsurers": async () => [
        {
          id: "ins1",
          name: "平安保险",
          is_deleted: false,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
          version: 1,
          device_id: "dev1",
        },
      ],
      "LedgerSettings.getBaseCurrency": async () => ({ code: "CNY" }),
      "LedgerSettings.getLogLevel": async () => ({ level: "info" }),
      "LedgerSettings.setBaseCurrency": async (code: string) => ({ code }),
      "LedgerSettings.setLogLevel": async () => {},
      "LedgerBook.listBooks": async () => ({
        books: [{ id: "default", name: "默认账本", path: "/tmp/default" }],
        active_id: "default",
        mutable: true,
        fallback_reason: null,
      }),
      "LedgerDashboard.dashboardOverview": async () => ({
        native_currency: "CNY",
        net_worth_cents: 100000,
        total_assets_cents: 100000,
        total_liabilities_cents: 0,
        liquid_cash_cents: 100000,
        investable_assets_cents: 0,
        physical_assets_cents: 0,
        month_income_cents: 0,
        month_expense_cents: 0,
        month_refund_cents: 0,
        month_net_cents: 0,
        recent_transactions: [],
        upcoming_scheduled: [],
        upcoming_loans: [],
        expiring_policies: [],
        active_goals: [],
        budget_summary: null,
        net_worth_mini_trend: [],
        portfolio_stats: null,
      }),
      "LedgerScheduled.listScheduledTransactions": async () => [],
      "LedgerScheduled.subscriptionSpendOverview": async () => ({
        native_currency: "CNY",
        this_month_native_cents: 9900,
        this_year_native_cents: 9900,
        projected_month_native_cents: 12000,
        projected_year_native_cents: 144000,
        months: [{ month: "2026-12", native_cents: 9900 }],
        rows: [
          {
            plan_id: "sp1",
            note: "Cloud Pro",
            merchant_name: null,
            status: "active",
            amount_cents: 9900,
            currency_code: "CNY",
            this_month_native_cents: 0,
            this_year_native_cents: 0,
          },
        ],
      }),
      "LedgerScheduled.setAutoExecutionEnabled": () => {},
      "LedgerLoan.listLoans": async () => [],
      "LedgerPolicy.listPolicies": async () => [],
      "LedgerPolicy.listPolicyStats": async () => [],
      "LedgerPhysicalAsset.listPhysicalAssets": async () => ({
        assets: [],
        holding_total_native_cents: 0,
        native_currency: "CNY",
      }),
      "LedgerItem.listItems": async () => [
        {
          id: "it-1",
          name: "MacBook Pro",
          purchase_date: "2026-01-01",
          total_cost_cents: 1_500_000,
          currency_code: "CNY",
          status: "in_use",
          disposal_date: null,
          residual_value_cents: null,
          used_days: 30,
          numerator_cents: 1_500_000,
          per_day_cents: 50_000,
          note: null,
          purchase_transaction_id: null,
        },
        {
          id: "it-2",
          name: "旧手机",
          purchase_date: "2024-01-01",
          total_cost_cents: 500_000,
          currency_code: "CNY",
          status: "disposed",
          disposal_date: "2025-01-01",
          residual_value_cents: 100_000,
          used_days: 366,
          numerator_cents: 400_000,
          per_day_cents: 1_093,
          note: null,
          purchase_transaction_id: null,
        },
      ],
      "LedgerPension.getPensionProfile": async () => ({
        profile: null,
        recent_monthly_income_reference_cents: 1_500_000,
        recent_monthly_expense_reference_cents: 800_000,
      }),
      "LedgerSavingsGoal.savingsGoalProgress": async () => [],
      "LedgerBackup.getAutoBackupState": async () => ({
        enabled: false,
        last_backup_at: null,
        consecutive_failures: 0,
        failure_alerting: false,
      }),
      "LedgerBackup.listBackups": async () => [],
      "LedgerBackup.getBookFingerprint": async () => "fp-test-1234",
      "LedgerBackup.getDeviceId": async () => "dev-1",
      "LedgerBackup.setAutoBackupDir": async () => {
        throw { code: "backup.dir-invalid", message: "目录不可写" };
      },
      "LedgerDataLocation.getDataLocationInfo": async () => ({
        active_dir: "/tmp/ledger",
        configured_dir: null,
        pending_restart: false,
        fallback_reason: null,
      }),
      "LedgerEncryption.getEncryptionStatus": async () => ({
        locked: false,
        file_encrypted: false,
      }),
      "LedgerEncryption.getRememberPassphraseSupport": async () => ({
        supported: false,
        mode: "biometry",
      }),
      "LedgerEncryption.enableEncryption": async () => {
        throw { code: "encryption.weak", message: "口令过弱" };
      },
      "LedgerSyncChannel.getSyncStatus": async () => ({
        device_id: "dev-1",
        channel_configured: false,
        last_sync_at: null,
        parked_count: 0,
        library_encrypted: false,
        last_failure_at: null,
        last_failure_code: null,
        consecutive_failures: 0,
        failure_alerting: false,
      }),
      "LedgerSyncChannel.getSyncChannelConfig": async () => ({
        space_id: "default",
        endpoint: "",
        region: "",
        bucket: "",
        prefix: "",
        access_key: "",
        has_secret: false,
        secret_warning: null,
        path_style: false,
        configured: false,
      }),
      "LedgerSyncChannel.getParkedOps": async () => [],
      "LedgerSyncChannel.setSyncChannelConfig": async () => {
        throw { code: "sync-channel.endpoint-insecure", message: "必须使用 https" };
      },
      "LedgerSync.syncExchangeRates": async () => ({ updated: 0 }),
    },
  };
}

test("scheduled helpers classify tabs, zero execution, and status toggles", () => {
  expect(isScheduledTab("subscriptions")).toBe(true);
  expect(isScheduledTab("installments")).toBe(true);
  expect(isScheduledTab("transfers")).toBe(true);
  expect(isScheduledTab("invalid")).toBe(false);
  expect(isZeroExecutionActive("active", 0)).toBe(true);
  expect(isZeroExecutionActive("active", 100)).toBe(false);
  expect(isZeroExecutionActive("paused", 0)).toBe(false);
  expect(canTogglePauseResume("active")).toBe(true);
  expect(canTogglePauseResume("paused")).toBe(true);
  expect(canTogglePauseResume("cancelled")).toBe(false);
  expect(canTogglePauseResume("completed")).toBe(false);
});

test("loan helpers format bps, progress, and missing legs accurately", () => {
  expect(formatRatePercent(350)).toBe("3.50%");
  expect(percentTextToBps("3.45")).toBe(345);
  expect(percentTextToBps("-1")).toBeNull();
  expect(percentTextToBps("abc")).toBeNull();
  expect(repaymentProgressPercent(100_000, 25_000)).toBe(75);
  expect(repaymentProgressPercent(0, 0)).toBe(0);
  expect(hasMissingLeg(["missing_transfer"])).toBe(true);
  expect(hasMissingLeg(["amount_drift"])).toBe(false);
});

test("policy helpers compute date differences and expiry state", () => {
  expect(dayDiffIso("2026-12-30", "2026-12-20")).toBe(10);
  const expiredPolicy: Policy = {
    id: "p1",
    insurer_id: "i1",
    policy_number: "PN-001",
    product_name: "重疾险",
    start_date: "2020-01-01",
    end_date: "2022-01-01",
    coverage_amount_cents: 50_000_000,
    coverage_currency_code: "CNY",
    note: null,
    is_deleted: false,
    created_at: "2020-01-01T00:00:00Z",
    updated_at: "2020-01-01T00:00:00Z",
    version: 1,
    device_id: "dev1",
  };
  expect(isPolicyExpired(expiredPolicy)).toBe(true);
  expect(
    isPolicyExpired(expiredPolicy, {
      policy_id: "p1",
      native_currency: "CNY",
      total_paid_native_cents: 1000,
      total_inflow_native_cents: 0,
      next_charge_date: null,
      is_expired: false,
    }),
  ).toBe(false);
});

test("pension helpers enforce ADR-0146 presets, unfinished draft isolation, and legs", () => {
  resetAllState();
  expect(CITY_AVG_WAGES.length).toBeGreaterThan(20);
  const bj = findCityAvgWage("beijing");
  expect(bj?.avgWageYuan).toBe(11937);
  expect(deriveContributionBaseYuan(2000, 10000)).toBe(6000);
  expect(deriveContributionBaseYuan(50000, 10000)).toBe(30000);
  expect(isValidBirthYearMonth("1990-05")).toBe(true);
  expect(isValidBirthYearMonth("1990-13")).toBe(false);

  expect(hasUnfinishedConfig()).toBe(false);
  saveUnfinishedConfig({ birth_year_month: "1992-08", contributed_months: 60 });
  expect(hasUnfinishedConfig()).toBe(true);
  expect(loadUnfinishedConfig()?.input.birth_year_month).toBe("1992-08");
  clearUnfinishedConfig();
  expect(hasUnfinishedConfig()).toBe(false);

  expect(Math.round(coverageScalePct(0.75))).toBe(50);
  expect(coverageScalePct(2.0)).toBe(100);

  const mockEst: PensionEstimate = {
    schedule: {
      statutory_age_years: 63,
      statutory_age_months: 0,
      statutory_retirement_year_month: "2053-01",
      effective_age_years: 63,
      effective_age_months: 0,
      effective_retirement_year_month: "2053-01",
      is_overridden: false,
      min_contribution_years: 20,
      divisor_months: 117,
    },
    already_retired: false,
    months_to_retirement: 300,
    derived_current_index: 1,
    combined_avg_index: 1,
    total_contributed_months_at_retirement: 420,
    projected_local_avg_wage_cents: 2_000_000,
    projected_personal_account_cents: 50_000_000,
    basic_pension_base_nominal_cents: 700_000,
    basic_pension_personal_nominal_cents: 427_000,
    basic_pension_nominal_cents: 1_127_000,
    basic_pension_base_pv_cents: 400_000,
    basic_pension_personal_pv_cents: 244_000,
    basic_pension_pv_cents: 644_000,
    insufficient_contribution_years: false,
    shortfall_months: 0,
    delayed_fulfillment: null,
    current_contributed_months: 120,
    current_personal_account_cents: 10_000_000,
    personal_savings_enabled: true,
    personal_savings_source: "bound",
    life_expectancy_age: 85,
    personal_savings_payout_months: 264,
    life_expectancy_not_greater_than_retirement: false,
    current_personal_savings_cents: 20_000_000,
    derived_bound_monthly_contribution_cents: 200_000,
    effective_personal_savings_monthly_contribution_cents: 200_000,
    unpriced_holdings_count: 0,
    bound_goal_statuses: [],
    projected_personal_savings_cents: 120_000_000,
    personal_savings_monthly_nominal_cents: 500_000,
    personal_savings_monthly_pv_cents: 285_000,
    total_monthly_nominal_cents: 1_627_000,
    total_monthly_pv_cents: 929_000,
    basic_pension_base_share: 0.43,
    basic_pension_personal_share: 0.26,
    personal_savings_share: 0.31,
    projected_pre_retirement_monthly_expense_nominal_cents: 1_500_000,
    projected_pre_retirement_monthly_expense_pv_cents: 850_000,
    basic_expense_coverage_rate: 0.76,
    total_expense_coverage_rate: 1.09,
    basic_expense_coverage_tier: "balanced",
    total_expense_coverage_tier: "comfortable",
    monthly_surplus_pv_cents: 79_000,
    reserve_gap_pv_cents: null,
    reserve_gap_nominal_cents: null,
    employment_end_year_month: null,
    flexible_contribution_index: null,
    flexible_employment_monthly_cents_at_switch: null,
  };
  expect(buildBreakdownLegs(mockEst).length).toBe(3);
  expect(buildBreakdownLegs({ ...mockEst, personal_savings_enabled: false }).length).toBe(2);
});

test("extended views navigate cleanly and cover spend panel, pension resume, AI status, and settings failure echoing", async () => {
  resetAllState();
  const app = await open("../../App.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: createExtendedMock(),
  });

  await app.waitFor("id:desktop-shell");

  await app.press("id:group-more-bookkeeping");
  await app.waitFor("id:more-tab-scheduled");
  await app.press("id:more-tab-scheduled");
  await app.waitFor("id:scheduled-view");
  await app.waitFor("id:subscription-spend-panel");
  await app.waitFor("id:spend-this-month");

  await app.press("id:group-more-assets");
  await app.waitFor("id:more-tab-loans");
  await app.press("id:more-tab-loans");
  await app.waitFor("id:loans-view");
  await app.waitFor("id:loan-empty-guide");

  await app.press("id:more-tab-policies");
  await app.waitFor("id:policies-view");
  await app.press("id:policy-manage-insurers");
  await app.waitFor("id:insurers-view");

  await app.press("id:group-more-assets");
  await app.waitFor("id:more-tab-physicalAssets");
  await app.press("id:more-tab-physicalAssets");
  await app.waitFor("id:physical-assets-view");

  await app.press("id:more-tab-items");
  await app.waitFor("id:items-view");
  await app.waitFor("text:MacBook Pro");
  expect(app.shows("text:旧手机")).toBe(true);
  expect(app.texts("id:items-status-filter-all")[0]).toBe("全部a");
  expect(app.texts("id:items-status-filter-in_use")[0]).toBe("在用u");
  expect(app.texts("id:items-status-filter-disposed")[0]).toBe("已处置d");
  expect(app.shows("text:items.statusFilter.in_use")).toBe(false);
  await app.keyboard.press("u");
  await app.waitUntil(() => !app.shows("text:旧手机"));
  expect(app.shows("text:MacBook Pro")).toBe(true);
  await app.keyboard.press("d");
  await app.waitUntil(() => app.shows("text:旧手机") && !app.shows("text:MacBook Pro"));
  await app.keyboard.press("a");
  await app.waitUntil(() => app.shows("text:MacBook Pro") && app.shows("text:旧手机"));

  await app.press("id:nav-item-pension");
  await app.waitFor("id:pension-empty-guide");
  await app.waitFor("id:pension-start-setup");

  await app.press("id:nav-item-ai");
  await app.waitFor("id:ai-prompt-view");
  await app.waitFor("id:api-server-failed-alert");
  await app.waitFor("id:prompt-body");

  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-features");
  await app.waitFor("id:feature-toggle-scheduled");
  await app.press("id:feature-toggle-scheduled");
  expect(app.shows("id:settings-tab-scheduled")).toBe(false);

  await app.press("id:settings-tab-data");
  await app.waitFor("id:settings-data-tab");
  await app.type("id:settings-backup-dir-input", "/invalid/dir");
  await app.press("id:settings-backup-save-dir");
  await app.waitFor("id:settings-backup-error");

  await app.press("id:settings-data-subtab-encryption");
  await app.type("id:settings-encryption-passphrase", "draft-secret");
  await app.type("id:settings-encryption-confirm-passphrase", "draft-secret");
  await app.press("id:settings-encryption-enable-btn");
  await app.waitFor("id:settings-encryption-enable-confirm-modal");
  await app.press("id:settings-encryption-enable-confirm-modal-confirm");
  await app.waitFor("id:settings-encryption-error");
  expect(app.texts("id:settings-encryption-error")[0]).toContain("口令过弱");

  await app.press("id:settings-data-subtab-sync");
  await app.type("id:settings-sync-endpoint", "http://insecure.local");
  await app.press("id:settings-sync-save-btn");
  await app.waitFor("id:settings-sync-error");
  expect(app.texts("id:settings-sync-error")[0]).toContain("https");
});

test("SettingsDataTab restarts backend before success feedback across encryption transitions and transitions to unlock screen when locked", async () => {
  resetAllState();
  let fileEncrypted = false;
  let bootedPhase: "ready" | "locked" = "ready";
  const events: string[] = [];
  const mock = createExtendedMock();
  const native = mock["ledger-native"] as Record<string, unknown>;
  native["LedgerRuntime.restartApp"] = async () => {
    events.push("restartApp");
    bootedPhase = fileEncrypted ? "locked" : "ready";
    return { phase: bootedPhase };
  };
  native["LedgerRuntime.getBootStatus"] = () => {
    events.push(`getBootStatus:${bootedPhase}`);
    return {
      phase: bootedPhase,
      error_code: null,
    };
  };
  native["LedgerEncryption.getEncryptionStatus"] = async () => ({
    locked: bootedPhase === "locked",
    file_encrypted: fileEncrypted,
  });
  native["LedgerEncryption.enableEncryption"] = async () => {
    events.push("enableEncryption");
    fileEncrypted = true;
  };
  native["LedgerEncryption.changeEncryptionPassphrase"] = async () => {
    events.push("changeEncryptionPassphrase");
  };
  native["LedgerEncryption.disableEncryption"] = async () => {
    events.push("disableEncryption");
    fileEncrypted = false;
  };
  native["LedgerEncryption.unlockEncryption"] = async () => {
    bootedPhase = "ready";
    return { relocated: false };
  };

  const app = await open("../../App.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock,
  });
  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-data");
  await app.waitFor("id:settings-data-tab");
  await app.press("id:settings-data-subtab-encryption");
  await app.waitFor("id:settings-encryption-enable-btn");

  await app.type("id:settings-encryption-passphrase", "strong-passphrase-123");
  await app.type("id:settings-encryption-confirm-passphrase", "strong-passphrase-123");
  await app.press("id:settings-encryption-enable-btn");
  await app.waitFor("id:settings-encryption-enable-confirm-modal");
  await app.press("id:settings-encryption-enable-confirm-modal-confirm");
  await app.waitFor("id:unlock-screen");
  expect(events.includes("restartApp")).toBe(true);

  await app.type("id:unlock-passphrase-input", "strong-passphrase-123");
  await app.press("id:unlock-submit-btn");
  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-data");
  await app.waitFor("id:settings-data-tab");
  await app.press("id:settings-data-subtab-encryption");
  await app.waitFor("id:settings-encryption-change-btn");

  await app.type("id:settings-encryption-passphrase", "strong-passphrase-123");
  await app.type("id:settings-encryption-new-passphrase", "strong-passphrase-456");
  await app.type("id:settings-encryption-change-confirm", "strong-passphrase-456");
  await app.press("id:settings-encryption-change-btn");
  await app.waitFor("id:settings-encryption-change-confirm-modal");
  await app.press("id:settings-encryption-change-confirm-modal-confirm");
  await app.waitFor("id:unlock-screen");

  await app.type("id:unlock-passphrase-input", "strong-passphrase-456");
  await app.press("id:unlock-submit-btn");
  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-data");
  await app.waitFor("id:settings-data-tab");
  await app.press("id:settings-data-subtab-encryption");
  await app.waitFor("id:settings-encryption-disable-btn");

  await app.type("id:settings-encryption-passphrase", "strong-passphrase-456");
  await app.press("id:settings-encryption-disable-btn");
  await app.waitFor("id:settings-encryption-disable-confirm-modal");
  await app.press("id:settings-encryption-disable-confirm-modal-confirm");
  await app.waitFor("id:settings-encryption-enable-btn");
  expect(app.shows("id:unlock-screen")).toBe(false);
});

test("PensionSetupView city preset combobox supports Chinese, province, initials, and full pinyin search", async () => {
  resetAllState();
  const capturedInputs: Array<{ city_code: string | null; local_avg_wage_cents: number }> = [];
  const mock = createExtendedMock();
  const native = mock["ledger-native"] as Record<string, unknown>;
  native["LedgerPension.estimatePension"] = async (input: {
    city_code: string | null;
    local_avg_wage_cents: number;
  }) => {
    capturedInputs.push({
      city_code: input.city_code,
      local_avg_wage_cents: input.local_avg_wage_cents,
    });
    return {
      schedule: {
        statutory_age_years: 63,
        statutory_age_months: 0,
        statutory_retirement_year_month: "2053-01",
        effective_age_years: 63,
        effective_age_months: 0,
        effective_retirement_year_month: "2053-01",
        is_overridden: false,
        min_contribution_years: 20,
        divisor_months: 117,
      },
      already_retired: false,
      months_to_retirement: 300,
      derived_current_index: 1,
      combined_avg_index: 1,
      total_contributed_months_at_retirement: 420,
      projected_local_avg_wage_cents: 2_000_000,
      projected_personal_account_cents: 50_000_000,
      basic_pension_base_nominal_cents: 700_000,
      basic_pension_personal_nominal_cents: 427_000,
      basic_pension_nominal_cents: 1_127_000,
      basic_pension_base_pv_cents: 400_000,
      basic_pension_personal_pv_cents: 244_000,
      basic_pension_pv_cents: 644_000,
      insufficient_contribution_years: false,
      shortfall_months: 0,
      delayed_fulfillment: null,
      current_contributed_months: 120,
      current_personal_account_cents: 10_000_000,
      personal_savings_enabled: false,
      personal_savings_source: "bound",
      life_expectancy_age: 85,
      personal_savings_payout_months: 264,
      life_expectancy_not_greater_than_retirement: false,
      current_personal_savings_cents: 0,
      derived_bound_monthly_contribution_cents: 0,
      effective_personal_savings_monthly_contribution_cents: 0,
      unpriced_holdings_count: 0,
      bound_goal_statuses: [],
      projected_personal_savings_cents: 0,
      personal_savings_monthly_nominal_cents: 0,
      personal_savings_monthly_pv_cents: 0,
      total_monthly_nominal_cents: 1_127_000,
      total_monthly_pv_cents: 644_000,
      basic_pension_base_share: 0.62,
      basic_pension_personal_share: 0.38,
      personal_savings_share: 0,
      projected_pre_retirement_monthly_expense_nominal_cents: null,
      projected_pre_retirement_monthly_expense_pv_cents: null,
      basic_expense_coverage_rate: null,
      total_expense_coverage_rate: null,
      basic_expense_coverage_tier: null,
      total_expense_coverage_tier: null,
      monthly_surplus_pv_cents: null,
      reserve_gap_pv_cents: null,
      reserve_gap_nominal_cents: null,
      employment_end_year_month: null,
      flexible_contribution_index: null,
      flexible_employment_monthly_cents_at_switch: null,
    };
  };

  const app = await open("../../App.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-pension");
  await app.waitFor("id:pension-start-setup");
  await app.press("id:pension-start-setup");
  await app.waitFor("id:pension-wizard-step-1");
  await app.waitFor("id:pension-city-preset");

  await app.clear("id:pension-city-preset");
  await app.type("id:pension-city-preset", "hz");
  expect(app.shows("text:杭州（浙江全口径）（约 8434 元）")).toBe(true);
  expect(app.shows("text:北京（约 11937 元）")).toBe(false);
  expect(app.shows("text:hangzhou")).toBe(false);

  await app.press("text:杭州（浙江全口径）（约 8434 元）");
  await app.waitUntil(() =>
    capturedInputs.some((i) => i.city_code === "hangzhou" && i.local_avg_wage_cents === 843400),
  );

  await app.clear("id:pension-city-preset");
  await app.type("id:pension-city-preset", "beijing");
  expect(app.shows("text:北京（约 11937 元）")).toBe(true);
  expect(app.shows("text:哈尔滨（黑龙江）（约 7010 元）")).toBe(false);

  await app.clear("id:pension-city-preset");
  await app.type("id:pension-city-preset", "浙江");
  expect(app.shows("text:杭州（浙江全口径）（约 8434 元）")).toBe(true);
  expect(app.shows("text:宁波（浙江全口径）（约 8434 元）")).toBe(true);

  await app.clear("id:pension-city-preset");
  await app.type("id:pension-city-preset", "zzzz");
  expect(app.shows("text:未找到匹配项")).toBe(true);
});
