import { expect, open, test } from "nsh/test";
import { setLocale } from "nsh/i18n";
import { resetOverlays } from "../overlayRegistry";
import { resetAppStore } from "../state/appStore";
import { resetBookStore } from "../state/bookStore";
import { resetDesktopState } from "../state/desktop";
import { resetEncryptionGateState } from "../state/encryptionGate";
import { resetFeatureToggles } from "../state/featureToggles";
import { resetReferenceStore } from "../state/referenceStore";
import { resetRouter } from "../state/router";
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
  computeEffectiveRetirement,
  coverageScalePct,
  hasUnfinishedConfig,
  isValidBirthYearMonth,
  loadUnfinishedConfig,
  saveUnfinishedConfig,
} from "./pension/pensionHelpers";
import { dayDiffIso, isPolicyExpired } from "./policy/policyHelpers";
import {
  canTogglePauseResume,
  composeStartDate,
  computeDueRelative,
  cyclePresetToRecurrence,
  isScheduledTab,
  isZeroExecutionActive,
  recurrenceLabel,
  resolveInstallmentTotals,
  splitInstallmentCents,
  splitInstallmentSchedule,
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
  resetDesktopState();
  clearAllToasts();
  setLocale("zh-Hans");
}

function createExtendedMock() {
  return {
    "ledger-native": {
      "LedgerRuntime.getBootStatus": () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.bootstrap": async () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.latestEventSeq": () => 0,
      "LedgerRuntime.waitEvents": () => new Promise(() => {}),
      "LedgerRuntime.appBuildInfo": () => ({ version: "0.12.0", commit: "abc1234" }),
      "LedgerRuntime.getApiServerStatus": () => ({
        address: "127.0.0.1:9527",
        state: "failed",
        locked: false,
        reason: "port-in-use",
      }),
      "LedgerAgent.probeProviders": async () => [],
      "LedgerAgent.getProviderExecutableOverrides": () => ({}),
      "LedgerAgent.listSessions": async () => [],
      "LedgerAgent.hasActiveAgentWork": () => ({
        active_sessions: 0,
        pending_approvals: 0,
        has_work: false,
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
      "LedgerAccounts.auditBalanceCache": async () => ({
        accounts_checked: 1,
        drifts: [],
        repaired: false,
      }),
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
      "LedgerSync.syncExchangeRates": async () => ({
        full_backfilled: false,
        persist: { pairs: 0, points: 0, earliest: null, latest: null, manual_protected: 0 },
      }),
    },
  };
}

test("scheduled helpers classify tabs, zero execution, and status toggles", () => {
  resetAllState();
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
  expect(computeDueRelative("2026-12-29", "2026-12-29")).toEqual({ days: 0, isOverdue: false });
  expect(computeDueRelative("2027-01-03", "2026-12-29")).toEqual({ days: 5, isOverdue: false });
  expect(computeDueRelative("2026-12-26", "2026-12-29")).toEqual({ days: -3, isOverdue: true });
  expect(splitInstallmentCents(10000, 3)).toEqual({ perCents: 3333, lastCents: 3334 });
  expect(splitInstallmentCents(12000, 12)).toEqual({ perCents: 1000, lastCents: 1000 });
  expect(splitInstallmentCents(2, 3)).toBeNull();
  expect(cyclePresetToRecurrence("monthly")).toEqual({ type: "monthly", interval: 1 });
  expect(cyclePresetToRecurrence("quarterly")).toEqual({ type: "monthly", interval: 3 });
  expect(cyclePresetToRecurrence("semiannual")).toEqual({ type: "monthly", interval: 6 });
  expect(cyclePresetToRecurrence("yearly")).toEqual({ type: "yearly", interval: 1 });
  expect(recurrenceLabel("monthly", 3)).toBe("每季（每 3 个月）");
  expect(recurrenceLabel("monthly", 6)).toBe("半年（每 6 个月）");
  expect(recurrenceLabel("weekly", 2)).toBe("每2周");
  expect(composeStartDate("2026-12", 15)).toBe("2026-12-15");
  expect(composeStartDate("2026-02", 31)).toBe("2026-02-28");
  expect(composeStartDate("2024-02", 31)).toBe("2024-02-29");
  expect(composeStartDate("bad", 10)).toBeNull();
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
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: createExtendedMock(),
  });

  await app.waitFor("id:desktop-shell");

  await app.press("id:group-more-bookkeeping");
  await app.waitFor("id:more-tab-subscriptions");
  await app.waitFor("id:more-tab-installments");
  await app.waitFor("id:more-tab-transfers");
  await app.waitFor("id:more-tab-loans");
  await app.waitFor("id:more-tab-merchants");
  await app.press("id:more-tab-subscriptions");
  await app.waitFor("id:scheduled-view-subscriptions");
  await app.waitFor("id:auto-exec-status-icon");
  expect(app.shows("id:scheduled-auto-exec-banner")).toBe(false);
  await app.waitFor("id:subscription-spend-panel");
  await app.waitFor("id:spend-this-month");
  expect(app.texts("id:scheduled-create-btn")[0]).toContain("新建订阅");
  expect(app.texts("id:scheduled-create-btn")[0]).toContain("n");
  expect(app.texts("id:subscription-guide-btn")[0]).toContain("?");
  expect(app.shows("text:下期扣款")).toBe(true);
  await app.press("id:more-tab-installments");
  await app.waitFor("id:scheduled-view-installments");
  expect(app.texts("id:scheduled-create-btn")[0]).toContain("新建分期");
  expect(app.texts("id:scheduled-create-btn")[0]).toContain("n");
  expect(app.texts("id:installment-guide-btn")[0]).toContain("?");
  expect(app.shows("text:分期 / 进度")).toBe(true);
  expect(app.shows("text:总金额")).toBe(true);
  expect(app.shows("text:下期扣款")).toBe(true);
  await app.press("id:more-tab-transfers");
  await app.waitFor("id:scheduled-view-transfers");
  expect(app.texts("id:scheduled-create-btn")[0]).toContain("新建定时转账");
  expect(app.texts("id:scheduled-create-btn")[0]).toContain("n");
  expect(app.texts("id:transfer-guide-btn")[0]).toContain("?");
  expect(app.shows("text:转出账户")).toBe(true);
  expect(app.shows("text:转入账户")).toBe(true);
  expect(app.shows("text:下期转账")).toBe(true);

  await app.press("id:more-tab-loans");
  await app.waitFor("id:loans-view");
  await app.waitFor("id:auto-exec-status-icon");
  await app.waitFor("id:loan-empty-guide");

  await app.press("id:group-more-assets");
  expect(app.shows("id:more-tab-loans")).toBe(false);
  await app.waitFor("id:more-tab-policies");
  await app.press("id:more-tab-policies");
  await app.waitFor("id:policies-view");
  await app.press("id:policy-manage-insurers");
  await app.waitFor("id:insurers-manager-modal");
  await app.waitFor("id:insurers-view");
  await app.press("id:insurers-manager-close-btn");
  await app.waitUntil(() => !app.shows("id:insurers-manager-modal"));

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
  await app.waitFor("id:ai-workbench-view");
  await app.press("id:ai-toolbar-api-status");
  await app.waitFor("id:ai-api-status-modal");
  await app.waitFor("id:api-server-status-card");
  await app.waitFor("id:api-server-failed-alert");
  expect(app.shows("id:prompt-body")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:ai-api-status-modal"));

  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-features");
  await app.waitFor("id:feature-toggle-scheduled");
  await app.press("id:feature-toggle-scheduled");
  expect(app.shows("id:settings-auto-exec-card")).toBe(true);
  await app.press("id:feature-toggle-loans");
  expect(app.shows("id:settings-auto-exec-card")).toBe(false);

  await app.press("id:settings-tab-backup");
  await app.waitFor("id:settings-backup-dir-input");
  await app.type("id:settings-backup-dir-input", "/invalid/dir");
  await app.press("id:settings-backup-save-dir");
  await app.waitFor("id:settings-backup-error");

  await app.press("id:settings-tab-encryption");
  await app.type("id:settings-encryption-passphrase", "draft-secret");
  await app.type("id:settings-encryption-confirm-passphrase", "draft-secret");
  await app.press("id:settings-encryption-enable-btn");
  await app.waitFor("id:settings-encryption-enable-confirm-modal");
  await app.press("id:settings-encryption-enable-confirm-modal-confirm");
  await app.waitFor("id:settings-encryption-error");
  expect(app.texts("id:settings-encryption-error")[0]).toContain("口令过弱");

  await app.press("id:settings-tab-sync");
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

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock,
  });
  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-encryption");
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
  await app.press("id:settings-tab-encryption");
  await app.waitFor("id:settings-encryption-change-open");
  await app.press("id:settings-encryption-change-open");
  await app.waitFor("id:settings-encryption-change-modal");

  await app.type("id:settings-encryption-passphrase", "strong-passphrase-123");
  await app.type("id:settings-encryption-new-passphrase", "strong-passphrase-456");
  await app.type("id:settings-encryption-change-confirm", "strong-passphrase-456");
  await app.press("id:settings-encryption-change-btn");
  await app.waitFor("id:unlock-screen");

  await app.type("id:unlock-passphrase-input", "strong-passphrase-456");
  await app.press("id:unlock-submit-btn");
  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-settings");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-tab-encryption");
  await app.waitFor("id:settings-encryption-disable-open");
  await app.press("id:settings-encryption-disable-open");
  await app.waitFor("id:settings-encryption-disable-modal");

  await app.type("id:settings-encryption-disable-passphrase", "strong-passphrase-456");
  await app.press("id:settings-encryption-disable-btn");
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

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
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
  expect(app.shows("text:基本信息")).toBe(true);
  expect(app.shows("text:参保地与历史缴费")).toBe(true);
  expect(app.shows("text:未来缴费计划")).toBe(true);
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

test("computeEffectiveRetirement matches statutory delay schedule and override", () => {
  expect(computeEffectiveRetirement("1990-01", "male", null)).toEqual({
    yearMonth: "2053-01",
    ageYears: 63,
    ageMonths: 0,
  });
  expect(computeEffectiveRetirement("1960-01", "male", null)).toEqual({
    yearMonth: "2020-01",
    ageYears: 60,
    ageMonths: 0,
  });
  expect(computeEffectiveRetirement("1970-01", "female_55", null)).toEqual({
    yearMonth: "2025-02",
    ageYears: 55,
    ageMonths: 1,
  });
  expect(computeEffectiveRetirement("1990-01", "male", 65)).toEqual({
    yearMonth: "2055-01",
    ageYears: 65,
    ageMonths: 0,
  });
  expect(computeEffectiveRetirement("invalid", "male", null)).toBeNull();
});

test("PensionSetupView validates controls inline without popping a toast for flexible employment end month", async () => {
  resetAllState();
  const capturedInputs: Array<{
    employment_end_year_month: string | null;
    flexible_contribution_index: number | null;
    contributed_months: number;
  }> = [];
  const mock = createExtendedMock();
  const native = mock["ledger-native"] as Record<string, unknown>;
  native["LedgerPension.estimatePension"] = async (input: {
    employment_end_year_month: string | null;
    flexible_contribution_index: number | null;
    contributed_months: number;
  }) => {
    capturedInputs.push({
      employment_end_year_month: input.employment_end_year_month,
      flexible_contribution_index: input.flexible_contribution_index,
      contributed_months: input.contributed_months,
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
      employment_end_year_month: input.employment_end_year_month,
      flexible_contribution_index: input.flexible_contribution_index,
      flexible_employment_monthly_cents_at_switch: null,
    };
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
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
  expect(app.shows("text:基本信息")).toBe(true);
  expect(app.shows("text:参保地与历史缴费")).toBe(true);
  expect(app.shows("text:未来缴费计划")).toBe(true);

  const callsBeforeFlexible = capturedInputs.length;
  await app.press("id:pension-future-path");
  await app.press("text:指定年月后灵活就业续交");
  await app.waitFor("id:pension-employment-end-ym-field");

  const fieldTexts = app.texts("id:pension-employment-end-ym-field");
  expect(fieldTexts.some((txt) => txt.includes("填写灵活就业缴费指数前须先填写停止就业年月"))).toBe(
    true,
  );
  expect(capturedInputs.length).toBe(callsBeforeFlexible);
  expect(app.shows("id:toast-item")).toBe(false);

  await expect(app.press("id:pension-next-btn")).rejects.toThrow(/disabled/i);
  expect(app.shows("id:pension-wizard-step-1")).toBe(true);
  expect(app.shows("id:toast-item")).toBe(false);

  await expect(app.press("id:pension-preview-btn")).rejects.toThrow(/disabled/i);

  await app.press("id:pension-save-btn");
  expect(app.shows("id:pension-wizard-step-1")).toBe(true);
  expect(app.shows("id:toast-item")).toBe(false);

  await app.clear("id:pension-employment-end-ym");
  await app.type("id:pension-employment-end-ym", "2035-06");
  await app.keyboard.press("enter");
  await app.waitUntil(() =>
    capturedInputs.some(
      (i) => i.employment_end_year_month === "2035-06" && i.flexible_contribution_index === 0.6,
    ),
  );
  expect(
    app
      .texts("id:pension-employment-end-ym-field")
      .some((txt) => txt.includes("填写灵活就业缴费指数前须先填写停止就业年月")),
  ).toBe(false);

  await app.press("id:pension-preview-btn");

  await app.press("id:pension-next-btn");
  await app.waitFor("id:pension-wizard-step-2");
  await app.waitFor("id:pension-savings-intro");
  expect(
    app.texts("id:pension-savings-intro").some((txt) => txt.includes("另外为退休存的钱")),
  ).toBe(true);
  await app.press("id:pension-next-btn");
  await app.waitFor("id:pension-wizard-step-3");
  await app.waitFor("id:pension-life-expectancy-field");
  await app.waitFor("id:pension-retirement-age-override-field");
  expect(app.shows("text:退休时间与弹性覆盖")).toBe(true);
  expect(app.shows("text:测算假设（默认开箱即用）")).toBe(true);
  expect(app.texts("id:pension-wizard-step-3").some((txt) => txt.includes("2053-01"))).toBe(true);
});

test("ScheduledPlanModal adapts create forms for subscription, installment auto-split, and same-currency transfer", async () => {
  resetAllState();
  const created: Array<Record<string, unknown>> = [];
  const mock = createExtendedMock();
  const native = mock["ledger-native"] as Record<string, unknown>;
  native["LedgerCurrencies.listCurrencies"] = async () => [
    { code: "CNY", name: "人民币", symbol: "¥", minor_units: 2 },
    { code: "USD", name: "美元", symbol: "$", minor_units: 2 },
  ];
  native["LedgerAccounts.listAccounts"] = async () => [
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
    {
      id: "a2",
      name: "支付宝",
      type: "ewallet",
      currency_code: "CNY",
      initial_balance_cents: 50000,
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
      id: "a3",
      name: "美元账户",
      type: "bank",
      currency_code: "USD",
      initial_balance_cents: 10000,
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
  native["LedgerScheduled.createScheduledTransaction"] = async (input: Record<string, unknown>) => {
    created.push(input);
    return "plan-new";
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:group-more-bookkeeping");
  await app.waitFor("id:more-tab-subscriptions");
  await app.press("id:more-tab-subscriptions");
  await app.waitFor("id:scheduled-view-subscriptions");

  await app.press("id:scheduled-create-btn");
  await app.waitFor("id:scheduled-plan-modal");
  expect(app.texts("id:scheduled-plan-save-btn")[0]).toBe("创建订阅");
  expect(app.shows("id:scheduled-category-select")).toBe(true);
  expect(app.shows("id:scheduled-merchant-select")).toBe(true);
  expect(app.shows("id:scheduled-start-month-input")).toBe(true);
  expect(app.shows("id:scheduled-start-date-input")).toBe(false);
  expect(app.shows("id:scheduled-total-amount-input")).toBe(false);
  expect(app.shows("id:scheduled-to-account-select")).toBe(false);
  expect(app.shows("text:币种")).toBe(false);
  expect(app.shows("id:scheduled-interval-input")).toBe(false);
  await app.press("id:scheduled-recurrence-select");
  expect(app.shows("text:每季（每 3 个月）")).toBe(true);
  expect(app.shows("text:半年（每 6 个月）")).toBe(true);
  expect(app.shows("text:每年")).toBe(true);
  expect(app.shows("text:每天")).toBe(false);
  expect(app.shows("text:每周")).toBe(false);
  await app.keyboard.press("escape");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:scheduled-plan-modal"));

  await app.press("id:more-tab-installments");
  await app.waitFor("id:scheduled-view-installments");
  await app.press("id:scheduled-create-btn");
  await app.waitFor("id:scheduled-plan-modal");
  expect(app.texts("id:scheduled-plan-save-btn")[0]).toBe("创建分期");
  expect(app.shows("id:scheduled-amount-input")).toBe(false);
  expect(app.shows("id:scheduled-total-amount-input")).toBe(true);
  expect(app.shows("id:scheduled-interest-mode-select")).toBe(true);
  expect(app.shows("id:scheduled-interest-input")).toBe(true);
  expect(app.shows("id:scheduled-recurrence-select")).toBe(false);
  expect(app.shows("id:scheduled-interval-input")).toBe(false);
  expect(app.shows("text:币种")).toBe(false);
  expect(app.shows("id:scheduled-start-month-input")).toBe(true);
  await app.clear("id:scheduled-start-month-input");
  await app.type("id:scheduled-start-month-input", "2026-02");
  await app.keyboard.press("enter");
  await app.press("id:scheduled-day-select");
  await app.waitFor("id:month-day-cell-31");
  await app.press("id:month-day-cell-31");
  await app.waitFor("text:小月无该日时自动取月末");
  await app.waitFor("id:scheduled-first-charge-preview");
  expect(
    app.texts("id:scheduled-first-charge-preview").some((txt) => txt.includes("2026-02-28")),
  ).toBe(true);
  await app.clear("id:scheduled-total-amount-input");
  await app.type("id:scheduled-total-amount-input", "100");
  await app.clear("id:scheduled-occurrences-input");
  await app.type("id:scheduled-occurrences-input", "3");
  await app.clear("id:scheduled-interest-input");
  await app.type("id:scheduled-interest-input", "6");
  await app.waitFor("id:scheduled-installment-preview");
  expect(
    app
      .texts("id:scheduled-installment-preview")
      .some((txt) => txt.includes("106") && txt.includes("35.33") && txt.includes("35.34")),
  ).toBe(true);
  await app.press("id:scheduled-plan-save-btn");
  await app.waitUntil(() => created.length === 1);
  expect(created[0].kind).toBe("installment");
  expect(created[0].recurrence_type).toBe("monthly");
  expect(created[0].recurrence_interval).toBe(1);
  expect(created[0].recurrence_day).toBe(31);
  expect(created[0].start_date).toBe("2026-02-28");
  expect(created[0].amount_cents).toBe(3533);
  expect(created[0].total_amount_cents).toBe(10600);
  expect(created[0].total_interest_cents).toBe(600);
  expect(created[0].total_occurrences).toBe(3);

  await app.press("id:more-tab-transfers");
  await app.waitFor("id:scheduled-view-transfers");
  await app.press("id:scheduled-create-btn");
  await app.waitFor("id:scheduled-plan-modal");
  expect(app.texts("id:scheduled-plan-save-btn")[0]).toBe("创建转账");
  expect(app.shows("id:scheduled-category-select")).toBe(false);
  expect(app.shows("id:scheduled-merchant-select")).toBe(false);
  expect(app.shows("id:scheduled-to-account-select")).toBe(true);
  await app.press("id:scheduled-to-account-select");
  expect(app.shows("text:美元账户 (USD)")).toBe(false);
  expect(app.shows("text:支付宝 (CNY)")).toBe(true);
});

test("installment interest helpers preserve ADR-0159 split invariant across input modes", () => {
  const split = splitInstallmentSchedule(10102, 101, 3);
  expect(split).toEqual({
    perTotalCents: 3367,
    lastTotalCents: 3368,
    perInterestCents: 33,
    lastInterestCents: 35,
    perPrincipalCents: 3334,
    lastPrincipalCents: 3333,
  });
  expect(split!.perPrincipalCents + split!.perInterestCents).toBe(split!.perTotalCents);
  expect(split!.lastPrincipalCents + split!.lastInterestCents).toBe(split!.lastTotalCents);
  expect(split!.perPrincipalCents * 2 + split!.lastPrincipalCents).toBe(10001);

  expect(resolveInstallmentTotals(10000, 12, "total_interest", 720)).toEqual({
    totalAmountCents: 10720,
    totalInterestCents: 720,
  });
  expect(resolveInstallmentTotals(10000, 12, "per_interest", 60)).toEqual({
    totalAmountCents: 10720,
    totalInterestCents: 720,
  });
  expect(resolveInstallmentTotals(10000, 12, "total_amount", 10720)).toEqual({
    totalAmountCents: 10720,
    totalInterestCents: 720,
  });
  expect(resolveInstallmentTotals(10000, 12, "total_amount", 9999)).toBe(null);
  expect(splitInstallmentSchedule(3000, 3000, 3)).toBe(null);
  expect(splitInstallmentSchedule(3000, -1, 3)).toBe(null);
});

test("scheduled lists load without per-row detail fan-out and installment progress reads list DTO", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const native = mock["ledger-native"] as Record<string, unknown>;
  let detailCalls = 0;
  let listCalls = 0;
  const installmentPlan = {
    core: {
      id: "inst1",
      kind: "installment",
      status: "active",
      account_id: "a1",
      category_id: "cat-inst",
      amount_cents: 10000,
      currency_code: "CNY",
      recurrence_type: "monthly",
      recurrence_interval: 1,
      recurrence_day: null,
      start_date: "2026-01-15",
      note: "Phone Plan",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "dev1",
      is_deleted: false,
    },
    merchant_id: null,
    policy_id: null,
    total_amount_cents: 120000,
    total_interest_cents: 0,
    total_occurrences: 12,
    to_account_id: null,
    failed_occurrences: 0,
    next_pending_occurrence: { scheduled_date: "2027-01-15", amount_cents: 10000 },
    completed_occurrences: 3,
    completed_amount_cents: 30000,
  };
  const subscriptionPlan = {
    ...installmentPlan,
    core: { ...installmentPlan.core, id: "sub1", kind: "subscription", note: "Cloud Pro" },
    total_amount_cents: null,
    total_occurrences: null,
    completed_occurrences: 2,
    completed_amount_cents: 20000,
  };
  const transferPlan = {
    ...installmentPlan,
    core: { ...installmentPlan.core, id: "tr1", kind: "scheduled_transfer", note: "To Savings" },
    total_amount_cents: null,
    total_occurrences: 6,
    to_account_id: "a1",
    completed_occurrences: 1,
    completed_amount_cents: 10000,
  };
  native["LedgerCategories.listCategories"] = async () => [
    {
      id: "cat-inst-parent",
      name: "数码",
      kind: "expense",
      parent_id: null,
      icon: null,
      sort_order: 0,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "dev1",
      is_deleted: false,
    },
    {
      id: "cat-inst",
      name: "手机",
      kind: "expense",
      parent_id: "cat-inst-parent",
      icon: null,
      sort_order: 1,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "dev1",
      is_deleted: false,
    },
  ];
  native["LedgerScheduled.listScheduledTransactions"] = async () => {
    listCalls += 1;
    return [installmentPlan, subscriptionPlan, transferPlan];
  };
  native["LedgerScheduled.getScheduledTransactionDetail"] = async () => {
    detailCalls += 1;
    return {
      core: installmentPlan.core,
      extension: {
        scheduled_transaction_id: "inst1",
        merchant_id: null,
        total_amount_cents: 120000,
        total_interest_cents: 0,
        total_occurrences: 12,
      },
      pending_occurrences: [],
      completed_occurrences: 3,
      completed_amount_cents: 30000,
      occurrences: [],
    };
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1600,
    height: 1000,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    colorScheme: "light",
    modules: mock,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:group-more-bookkeeping");
  await app.waitFor("id:more-tab-installments");
  await app.press("id:more-tab-installments");
  await app.waitFor("id:scheduled-view-installments");
  await app.waitFor("id:scheduled-installment-progress-inst1");
  expect(listCalls).toBeGreaterThan(0);
  expect(detailCalls).toBe(0);
  expect(app.texts("id:scheduled-installment-progress-inst1")[0]).toContain("3/12");
  expect(app.texts("id:scheduled-installment-progress-inst1")[0]).toContain("300");
  expect(app.texts("id:scheduled-installment-percent-inst1")[0]).toBe("25%");
  expect(app.texts("id:scheduled-installment-category-inst1")[0]).toBe("数码 > 手机");
  expect(app.shows("id:installment-summary-inline")).toBe(true);
  expect(app.texts("id:installment-summary-inline")[0]).toContain("进行中 1 笔");
  expect(app.texts("id:installment-summary-inline")[0]).toContain("900");
  expect(app.shows("text:免息")).toBe(true);

  await app.waitFor("id:scheduled-detail-btn-inst1");
  await app.press("id:scheduled-detail-btn-inst1");
  await app.waitFor("id:scheduled-plan-detail-modal-card");
  expect(detailCalls).toBe(1);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:scheduled-plan-detail-modal"));

  const listBeforeSub = listCalls;
  await app.press("id:more-tab-subscriptions");
  await app.waitFor("id:scheduled-view-subscriptions");
  await app.waitFor("id:subscription-spend-panel");
  await app.waitFor("id:scheduled-detail-btn-sub1");
  expect(listCalls).toBeGreaterThan(listBeforeSub);
  expect(detailCalls).toBe(1);
  const listBeforeTransfer = listCalls;
  await app.press("id:more-tab-transfers");
  await app.waitFor("id:scheduled-view-transfers");
  await app.waitFor("id:scheduled-detail-btn-tr1");
  expect(app.texts("id:scheduled-transfer-executed-tr1")[0]).toContain("1 / 6 期");
  expect(app.texts("id:scheduled-transfer-executed-tr1")[0]).toContain("100");
  expect(listCalls).toBeGreaterThan(listBeforeTransfer);
  expect(detailCalls).toBe(1);
});

test("wide business dialogs adapt cleanly across 360px / 600px / 1200px viewports", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const native = mock["ledger-native"] as Record<string, unknown>;
  const samplePlan = {
    core: {
      id: "sp1",
      kind: "subscription",
      status: "active",
      account_id: "a1",
      category_id: "c1",
      amount_cents: 9900,
      currency_code: "CNY",
      recurrence_type: "monthly",
      recurrence_interval: 1,
      recurrence_day: 15,
      start_date: "2026-01-15",
      note: "Cloud Pro",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "dev1",
      is_deleted: false,
    },
    merchant_id: null,
    policy_id: null,
    total_amount_cents: null,
    total_interest_cents: null,
    total_occurrences: null,
    to_account_id: null,
    failed_occurrences: 0,
    next_pending_occurrence: { scheduled_date: "2027-01-15", amount_cents: 9900 },
    completed_occurrences: 2,
    completed_amount_cents: 19800,
  };
  native["LedgerScheduled.listScheduledTransactions"] = async () => [samplePlan];
  native["LedgerScheduled.getScheduledTransactionDetail"] = async () => ({
    core: samplePlan.core,
    extension: {
      scheduled_transaction_id: "sp1",
      merchant_id: null,
      policy_id: null,
    },
    pending_occurrences: [],
    completed_occurrences: 2,
    completed_amount_cents: 19800,
    occurrences: Array.from({ length: 12 }, (_, idx) => ({
      id: `occ-${idx + 1}`,
      scheduled_transaction_id: "sp1",
      scheduled_date: `2026-${String(idx + 1).padStart(2, "0")}-15`,
      status: idx < 2 ? "completed" : "pending",
      transaction_id: idx < 2 ? `tx-${idx + 1}` : null,
      amount_cents: 9900,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "dev1",
      is_deleted: false,
    })),
  });

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 1000,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    colorScheme: "light",
    modules: mock,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:group-more-bookkeeping");
  await app.waitFor("id:more-tab-subscriptions");
  await app.press("id:more-tab-subscriptions");
  await app.waitFor("id:scheduled-view-subscriptions");

  await app.waitFor("id:scheduled-detail-btn-sp1");
  await app.press("id:scheduled-detail-btn-sp1");
  await app.waitFor("id:scheduled-plan-detail-modal-card");
  expect(app.layout("id:scheduled-plan-detail-modal-card")?.width).toBe(620);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:scheduled-plan-detail-modal"));

  await app.waitFor("id:scheduled-create-btn");
  await app.press("id:scheduled-create-btn");
  await app.waitFor("id:scheduled-plan-modal-card");
  expect(app.layout("id:scheduled-plan-modal-card")?.width).toBe(540);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:scheduled-plan-modal"));

  await app.waitFor("id:more-tab-loans");
  await app.press("id:more-tab-loans");
  await app.waitFor("id:loans-view");
  await app.press("id:loan-create-open");
  await app.waitFor("id:loan-create-modal-card");
  expect(app.layout("id:loan-create-modal-card")?.width).toBe(560);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:loan-create-modal"));

  await app.setViewport(360, 780);
  await app.waitFor("id:loans-view");
  await app.waitFor("id:loan-create-open");
  await app.press("id:loan-create-open");
  await app.waitFor("id:loan-create-modal-card");
  const phoneLoan = app.layout("id:loan-create-modal-card")!;
  expect(phoneLoan.x).toBe(0);
  expect(phoneLoan.y).toBe(0);
  expect(phoneLoan.width).toBe(360);
  expect(phoneLoan.height).toBe(780);
  await app.waitFor("id:loan-name-input");
  const phoneLoanSubmit = app.layout("id:loan-create-submit-btn");
  expect(phoneLoanSubmit).not.toBe(null);
  expect(phoneLoanSubmit!.x + phoneLoanSubmit!.width).toBeLessThanOrEqual(360);
  if (phoneLoanSubmit!.y + phoneLoanSubmit!.height > 780 - 34) {
    await app.scroll("id:loan-create-modal-card", 400);
  }
  await app.waitUntil(() => {
    const r = app.layout("id:loan-create-submit-btn");
    return Boolean(r && r.y >= 0 && r.y + r.height <= 780);
  });
  const phoneLoanSubmitAfter = app.layout("id:loan-create-submit-btn")!;
  expect(phoneLoanSubmitAfter.x + phoneLoanSubmitAfter.width).toBeLessThanOrEqual(360);
  expect(phoneLoanSubmitAfter.y).toBeGreaterThanOrEqual(0);
  expect(phoneLoanSubmitAfter.y + phoneLoanSubmitAfter.height).toBeLessThanOrEqual(780);

  await app.setViewport(600, 900);
  await app.waitUntil(() => app.layout("id:loan-create-modal-card")?.width === 560);
  const tabletLoan = app.layout("id:loan-create-modal-card")!;
  expect(tabletLoan.width).toBe(560);
  expect(Math.abs(tabletLoan.x - (600 - 560) / 2)).toBeLessThanOrEqual(1);
  expect(tabletLoan.height).toBeLessThan(900);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:loan-create-modal"));

  await app.press("id:more-tab-subscriptions");
  await app.waitFor("id:scheduled-view-subscriptions");
  await app.waitFor("id:scheduled-mobile-row-sp1");
  await app.press("id:scheduled-mobile-row-sp1");
  await app.waitFor("id:scheduled-detail-btn-sp1");
  await app.press("id:scheduled-detail-btn-sp1");
  await app.waitFor("id:scheduled-plan-detail-modal-card");
  const tabletDetail = app.layout("id:scheduled-plan-detail-modal-card")!;
  expect(tabletDetail.width).toBe(568);
  expect(Math.abs(tabletDetail.x - (600 - 568) / 2)).toBeLessThanOrEqual(1);
  expect(tabletDetail.height).toBeLessThan(900);
  await app.waitFor("text:2026-01-15");
  const tabletDetailClose = app.layout("text:关闭")!;
  expect(tabletDetailClose.x + tabletDetailClose.width).toBeLessThanOrEqual(600);
  expect(tabletDetailClose.y).toBeGreaterThanOrEqual(0);
  expect(tabletDetailClose.y + tabletDetailClose.height).toBeLessThanOrEqual(900);

  await app.setViewport(360, 780);
  await app.waitUntil(() => app.layout("id:scheduled-plan-detail-modal-card")?.width === 360);
  const phoneDetail = app.layout("id:scheduled-plan-detail-modal-card")!;
  expect(phoneDetail.x).toBe(0);
  expect(phoneDetail.y).toBe(0);
  expect(phoneDetail.width).toBe(360);
  expect(phoneDetail.height).toBe(780);
  await app.waitFor("text:2026-01-15");
  const phoneDetailClose = app.layout("text:关闭");
  expect(phoneDetailClose).not.toBe(null);
  expect(phoneDetailClose!.x + phoneDetailClose!.width).toBeLessThanOrEqual(360);
  expect(phoneDetailClose!.y + phoneDetailClose!.height).toBeLessThanOrEqual(780);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:scheduled-plan-detail-modal"));

  await app.waitFor("id:scheduled-create-btn");
  await app.press("id:scheduled-create-btn");
  await app.waitFor("id:scheduled-plan-modal-card");
  const phonePlan = app.layout("id:scheduled-plan-modal-card")!;
  expect(phonePlan.x).toBe(0);
  expect(phonePlan.y).toBe(0);
  expect(phonePlan.width).toBe(360);
  expect(phonePlan.height).toBe(780);
  const phonePlanSave = app.layout("id:scheduled-plan-save-btn");
  expect(phonePlanSave).not.toBe(null);
  expect(phonePlanSave!.x + phonePlanSave!.width).toBeLessThanOrEqual(360);
  if (phonePlanSave!.y + phonePlanSave!.height > 780 - 34) {
    await app.scroll("id:scheduled-plan-modal-card", 400);
  }
  await app.waitUntil(() => {
    const r = app.layout("id:scheduled-plan-save-btn");
    return Boolean(r && r.y >= 0 && r.y + r.height <= 780);
  });
  const phonePlanSaveAfter = app.layout("id:scheduled-plan-save-btn")!;
  expect(phonePlanSaveAfter.x + phonePlanSaveAfter.width).toBeLessThanOrEqual(360);
  expect(phonePlanSaveAfter.y).toBeGreaterThanOrEqual(0);
  expect(phonePlanSaveAfter.y + phonePlanSaveAfter.height).toBeLessThanOrEqual(780);

  await app.setViewport(600, 900);
  await app.waitUntil(() => app.layout("id:scheduled-plan-modal-card")?.width === 540);
  const tabletPlan = app.layout("id:scheduled-plan-modal-card")!;
  expect(tabletPlan.width).toBe(540);
  expect(Math.abs(tabletPlan.x - (600 - 540) / 2)).toBeLessThanOrEqual(1);
  expect(tabletPlan.height).toBeLessThan(900);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:scheduled-plan-modal"));
});

test("PoliciesView stays contained and scrolls horizontally at 360x780 and 600x900 on touch", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const samplePolicy: Policy = {
    id: "pol-1",
    insurer_id: "ins1",
    policy_number: "PN-2026-001",
    product_name: "终身重疾险",
    start_date: "2025-01-01",
    end_date: "2055-01-01",
    coverage_amount_cents: 50_000_000,
    coverage_currency_code: "CNY",
    note: null,
    is_deleted: false,
    created_at: "2025-01-01T00:00:00Z",
    updated_at: "2025-01-01T00:00:00Z",
    version: 1,
    device_id: "dev1",
  };
  const nativeMock = mock["ledger-native"] as Record<string, unknown>;
  nativeMock["LedgerPolicy.listPolicies"] = async () => [samplePolicy];
  nativeMock["LedgerPolicy.listPolicyStats"] = async () => [
    {
      policy_id: "pol-1",
      native_currency: "CNY",
      total_paid_native_cents: 1_200_000,
      total_inflow_native_cents: 0,
      last_paid_date: "2026-01-01",
      paid_count: 2,
    },
  ];

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 1200,
    height: 760,
    colorScheme: "light",
    modules: mock,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:group-more-assets");
  await app.waitFor("id:more-tab-policies");
  await app.press("id:more-tab-policies");
  await app.waitFor("id:policies-view");
  await app.waitFor("text:PN-2026-001");

  await app.setViewport(360, 780);
  await app.waitFor("id:mobile-shell");
  await app.waitFor("id:policies-data-table-scroll");

  const phoneScroll = app.layout("id:policies-data-table-scroll")!;
  expect(phoneScroll.x).toBeGreaterThanOrEqual(0);
  expect(phoneScroll.x + phoneScroll.width).toBeLessThanOrEqual(360.5);
  const phoneTable = app.layout("id:policies-data-table")!;
  expect(phoneTable.width).toBeGreaterThan(phoneScroll.width);

  await app.drag("id:policies-data-table-scroll", { x: -300, y: 0 });
  await app.scroll("id:policies-data-table-scroll", 900);
  await app.waitUntil(() => {
    const op = app.layout("id:policies-data-table >> text:操作");
    return Boolean(op && !op.clipped && op.x + op.width <= 360.5);
  });

  await app.setViewport(600, 900);
  await app.waitUntil(() => {
    const box = app.layout("id:policies-data-table-scroll");
    return Boolean(box && box.width > 500);
  });
  const tabletScroll = app.layout("id:policies-data-table-scroll")!;
  expect(tabletScroll.x).toBeGreaterThanOrEqual(0);
  expect(tabletScroll.x + tabletScroll.width).toBeLessThanOrEqual(600.5);
  const tabletTable = app.layout("id:policies-data-table")!;
  expect(tabletTable.width).toBeGreaterThan(tabletScroll.width);

  await app.scroll("id:policies-data-table-scroll", -800);
  await app.drag("id:policies-data-table-scroll", { x: -550, y: 0 });
  await app.waitUntil(() => {
    const op = app.layout("id:policies-data-table >> text:操作");
    return Boolean(op && !op.clipped && op.x + op.width <= 600.5);
  });
});

function createPensionOverviewMock() {
  const mock = createExtendedMock();
  const native = mock["ledger-native"] as Record<string, unknown>;
  native["LedgerPension.getPensionProfile"] = async () => ({
    profile: {
      birth_year_month: "1990-01",
      category: "male",
      contributed_months: 120,
      personal_account_balance_cents: 10_000_000,
      current_contribution_base_cents: 1_500_000,
      local_avg_wage_cents: 1_200_000,
      city_code: "beijing",
      employment_end_year_month: null,
      flexible_contribution_index: null,
      retirement_age_override: null,
      wage_growth_rate: 0.03,
      base_growth_rate: 0.03,
      account_interest_rate: 0.03,
      historical_avg_index: 1,
      inflation_rate: 0.02,
      life_expectancy_age: 85,
      post_retirement_return_rate: 0.025,
      personal_savings_enabled: true,
      personal_savings_source: "manual",
      personal_savings_manual_balance_cents: 5_000_000,
      personal_savings_monthly_contribution_cents: 200_000,
      personal_savings_pre_return_rate: 0.04,
      bound_goal_ids: [],
      legacy_bound_account_ids: [],
      monthly_contribution_override_cents: null,
      pre_retirement_monthly_expense_cents: 1_200_000,
      created_at: 0,
      updated_at: 0,
    },
    recent_monthly_income_reference_cents: 1_500_000,
    recent_monthly_expense_reference_cents: 800_000,
  });
  native["LedgerPension.estimatePension"] = async () => ({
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
    personal_savings_source: "manual",
    life_expectancy_age: 85,
    personal_savings_payout_months: 264,
    life_expectancy_not_greater_than_retirement: false,
    current_personal_savings_cents: 5_000_000,
    derived_bound_monthly_contribution_cents: 0,
    effective_personal_savings_monthly_contribution_cents: 200_000,
    unpriced_holdings_count: 0,
    bound_goal_statuses: [],
    projected_personal_savings_cents: 20_000_000,
    personal_savings_monthly_nominal_cents: 100_000,
    personal_savings_monthly_pv_cents: 58_000,
    total_monthly_nominal_cents: 1_227_000,
    total_monthly_pv_cents: 702_000,
    basic_pension_base_share: 0.57,
    basic_pension_personal_share: 0.35,
    personal_savings_share: 0.08,
    projected_pre_retirement_monthly_expense_nominal_cents: 1_800_000,
    projected_pre_retirement_monthly_expense_pv_cents: 1_200_000,
    basic_expense_coverage_rate: 0.54,
    total_expense_coverage_rate: 0.59,
    basic_expense_coverage_tier: "tight",
    total_expense_coverage_tier: "balanced",
    monthly_surplus_pv_cents: -498_000,
    reserve_gap_pv_cents: 10_000_000,
    reserve_gap_nominal_cents: 15_000_000,
    employment_end_year_month: null,
    flexible_contribution_index: null,
    flexible_employment_monthly_cents_at_switch: null,
  });
  return mock;
}

test("PensionView overview scrolls vertically and stays contained at 360x780 on touch", async () => {
  resetAllState();
  const mock = createPensionOverviewMock();

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 360,
    height: 780,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("pension") },
    modules: mock,
  });

  await app.waitFor("id:mobile-shell");
  await app.waitFor("id:pension-overview-scroll");
  await app.waitFor("id:pension-kpi-strip");

  for (const id of [
    "pension-methodology-btn",
    "pension-edit-config",
    "pension-kpi-strip",
    "pension-breakdown-card",
    "pension-comparison-card",
    "pension-milestones-card",
  ]) {
    const box = app.layout(`id:${id}`);
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360.5);
  }

  await app.scroll("id:pension-overview-scroll", 900);
  await app.waitUntil(() => {
    const milestone = app.layout("id:pension-milestones-card");
    return Boolean(milestone && !milestone.clipped && milestone.y + milestone.height <= 780.5);
  });

  await app.scroll("id:pension-overview-scroll", -900);
  await app.waitFor("id:pension-methodology-btn");
  await app.press("id:pension-methodology-btn");
  await app.waitFor("id:pension-methodology-modal");
  for (const id of [
    "pension-methodology-sources",
    "pension-methodology-timeline",
    "pension-methodology-pv",
    "pension-methodology-coverage",
    "pension-methodology-scope",
  ]) {
    const box = app.layout(`id:${id}`);
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360.5);
  }
  expect(app.texts("id:pension-methodology-pv").some((txt) => txt.includes("你的当前测算"))).toBe(
    true,
  );
});

test("PensionView desktop overview shows profile summary on header left and omits empty alerts strip", async () => {
  resetAllState();
  const mock = createPensionOverviewMock();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    width: 1280,
    height: 800,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("pension") },
    modules: mock,
  });

  await app.waitFor("id:desktop-shell");
  await app.waitFor("id:pension-overview-header");
  await app.waitFor("id:pension-overview-meta");
  await app.waitFor("id:pension-kpi-strip");

  const metaTexts = app.texts("id:pension-overview-meta").join(" ");
  expect(metaTexts).toContain("北京");
  expect(metaTexts).toContain("男职工");
  expect(metaTexts).toContain("含个人储蓄");
  expect(metaTexts).toContain("预期寿命 85 岁");
  expect(metaTexts).toContain("不计入净资产");

  const headerBox = app.layout("id:pension-overview-header");
  const metaBox = app.layout("id:pension-overview-meta");
  const methodologyBox = app.layout("id:pension-methodology-btn");
  const kpiBox = app.layout("id:pension-kpi-strip");
  expect(headerBox && metaBox && methodologyBox && kpiBox).toBeTruthy();
  expect(metaBox!.x + metaBox!.width).toBeLessThanOrEqual(methodologyBox!.x);
  expect(app.shows("id:pension-alerts-strip")).toBe(false);
  expect(kpiBox!.y - (headerBox!.y + headerBox!.height)).toBeLessThanOrEqual(13);

  const scaleBox = app.layout("id:pension-coverage-scale");
  const currentMarker = app.layout("id:pension-coverage-marker-current");
  const labelBox = app.layout("id:pension-coverage-marker-label");
  expect(scaleBox && currentMarker && labelBox).toBeTruthy();
  expect(app.shows("id:pension-coverage-marker-basic")).toBe(false);
  expect(currentMarker!.x).toBeGreaterThanOrEqual(scaleBox!.x);
  expect(currentMarker!.x + currentMarker!.width).toBeLessThanOrEqual(
    scaleBox!.x + scaleBox!.width,
  );
  expect(labelBox!.x).toBeGreaterThanOrEqual(scaleBox!.x);
  expect(labelBox!.x + labelBox!.width).toBeLessThanOrEqual(scaleBox!.x + scaleBox!.width);
  expect(
    Math.abs(labelBox!.x + labelBox!.width / 2 - (currentMarker!.x + currentMarker!.width / 2)),
  ).toBeLessThanOrEqual(2);
  expect(app.texts("id:pension-coverage-marker-label").join("")).toContain("59%");
});

test("LoanMethodologyModal renders visual guide sections within 360x780 on touch", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 360,
    height: 780,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("loans") },
    modules: mock,
  });

  await app.waitFor("id:mobile-shell");
  await app.waitFor("id:loan-methodology-btn");
  await app.press("id:loan-methodology-btn");
  await app.waitFor("id:loan-methodology-modal");

  for (const id of [
    "loan-methodology-dual",
    "loan-methodology-modes",
    "loan-methodology-recalc",
    "loan-methodology-order",
    "loan-methodology-scope",
  ]) {
    const box = app.layout(`id:${id}`);
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360.5);
  }
});

test("SubscriptionGuideModal renders visual guide sections within 360x780 on touch", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 360,
    height: 780,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("subscriptions") },
    modules: mock,
  });

  await app.waitFor("id:mobile-shell");
  await app.waitFor("id:subscription-guide-btn");
  await app.press("id:subscription-guide-btn");
  await app.waitFor("id:subscription-guide-modal");

  for (const id of [
    "subscription-guide-spend",
    "subscription-guide-exec",
    "subscription-guide-lifecycle",
    "subscription-guide-scope",
  ]) {
    const box = app.layout(`id:${id}`);
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360.5);
  }
});

test("Installment and Transfer guide modals render within 360x780 on touch", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 360,
    height: 780,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("installments") },
    modules: mock,
  });

  await app.waitFor("id:mobile-shell");
  await app.waitFor("id:installment-guide-btn");
  await app.press("id:installment-guide-btn");
  await app.waitFor("id:installment-guide-modal");
  for (const id of [
    "installment-guide-split",
    "installment-guide-exec",
    "installment-guide-lifecycle",
    "installment-guide-scope",
  ]) {
    const box = app.layout(`id:${id}`);
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360.5);
  }
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:installment-guide-modal"));

  await app.press("id:more-tab-transfers");
  await app.waitFor("id:transfer-guide-btn");
  await app.press("id:transfer-guide-btn");
  await app.waitFor("id:transfer-guide-modal");
  for (const id of [
    "transfer-guide-flow",
    "transfer-guide-cycle",
    "transfer-guide-lifecycle",
    "transfer-guide-scope",
  ]) {
    const box = app.layout(`id:${id}`);
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360.5);
  }
});

test("ScheduledView subscriptions support ,/. year shortcuts and keep SubscriptionSpendPanel title aligned while loading", async () => {
  resetAllState();
  const base = createExtendedMock();
  let resolvePastOverview: ((value: unknown) => void) | null = null;
  const mock = {
    "ledger-native": {
      ...base["ledger-native"],
      "LedgerReports.reportDateRange": async () => ({
        min_date: "2024-03-01",
        max_date: "2026-12-20",
      }),
      "LedgerScheduled.subscriptionSpendOverview": async (year?: number | null) => {
        if (year !== null && year !== undefined) {
          return await new Promise((resolve) => {
            resolvePastOverview = resolve;
          });
        }
        return base["ledger-native"]["LedgerScheduled.subscriptionSpendOverview"]();
      },
    },
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:group-more-bookkeeping");
  await app.waitFor("id:more-tab-subscriptions");
  await app.waitFor("id:subscription-spend-panel");
  await app.waitFor("id:spend-this-month");

  expect(app.texts("id:scheduled-year-prev")[0]).toContain(",");
  expect(app.texts("id:scheduled-year-next")[0]).toContain(".");
  const initialYearText = app.texts("id:scheduled-year-label")[0] ?? "";
  const initialYear = Number(initialYearText.match(/\d{4}/)?.[0]);
  const prevYear = initialYear - 1;

  await app.keyboard.press(",");
  await app.waitFor("id:scheduled-past-banner");
  expect(app.texts("id:scheduled-year-label")[0]).toContain(String(prevYear));
  expect(app.texts("id:scheduled-year-current")[0]).toContain("Esc");
  expect(app.shows("id:spend-this-month")).toBe(true);
  expect(app.texts("id:subscription-spend-panel")[0]).toContain("实际花费");
  expect(app.texts("id:subscription-spend-panel")[0]).not.toContain(`${prevYear} 年`);

  await app.waitUntil(() => resolvePastOverview !== null);
  resolvePastOverview!({
    native_currency: "CNY",
    this_month_native_cents: 0,
    this_year_native_cents: 24000,
    projected_month_native_cents: 12000,
    projected_year_native_cents: 144000,
    months: [{ month: `${prevYear}-12`, native_cents: 24000 }],
    rows: [],
  });
  await app.waitUntil(() =>
    (app.texts("id:subscription-spend-panel")[0] ?? "").includes(`${prevYear} 年`),
  );
  expect(app.shows("id:spend-year-monthly-avg")).toBe(true);

  await app.keyboard.press(".");
  await app.waitUntil(() => !app.shows("id:scheduled-past-banner"));
  expect(app.texts("id:scheduled-year-label")[0]).toContain(String(initialYear));

  await app.keyboard.press(",");
  await app.waitFor("id:scheduled-past-banner");
  expect(app.texts("id:scheduled-year-label")[0]).toContain(String(prevYear));
  await app.press("id:subscription-guide-btn");
  await app.waitFor("id:subscription-guide-modal");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:subscription-guide-modal"));
  expect(app.shows("id:scheduled-past-banner")).toBe(true);
  expect(app.texts("id:scheduled-year-label")[0]).toContain(String(prevYear));
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:scheduled-past-banner"));
  expect(app.texts("id:scheduled-year-label")[0]).toContain(String(initialYear));
});

test("ScheduledView installments support m/q/y, ,/., and Esc period filter shortcuts", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:group-more-bookkeeping");
  await app.waitFor("id:more-tab-installments");
  await app.press("id:more-tab-installments");
  await app.waitFor("id:installment-period-bar");

  expect(app.texts("id:installment-unit-month")[0]).toContain("m");
  expect(app.texts("id:installment-unit-quarter")[0]).toContain("q");
  expect(app.texts("id:installment-unit-year")[0]).toContain("y");
  expect(app.shows("id:installment-period-clear")).toBe(false);

  await app.keyboard.press("q");
  await app.waitUntil(() => (app.value("id:installment-period-input") ?? "").includes("Q"));
  const quarterVal = app.value("id:installment-period-input");
  expect(app.texts("id:installment-period-clear")[0]).toBe("全部Esc");

  await app.keyboard.press(",");
  await app.waitUntil(() => app.value("id:installment-period-input") !== quarterVal);
  await app.keyboard.press(".");
  await app.waitUntil(() => app.value("id:installment-period-input") === quarterVal);

  await app.keyboard.press("y");
  await app.waitUntil(() => /^\d{4}$/.test(app.value("id:installment-period-input") ?? ""));
  const yearVal = Number(app.value("id:installment-period-input"));
  await app.keyboard.press(",");
  await app.waitUntil(() => app.value("id:installment-period-input") === String(yearVal - 1));

  await app.press("id:installment-guide-btn");
  await app.waitFor("id:installment-guide-modal");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:installment-guide-modal"));
  expect(app.value("id:installment-period-input")).toBe(String(yearVal - 1));

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:installment-period-clear"));
});

test("PoliciesView mutation refreshes once despite echoed ledger:changed and external events still refresh", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const nativeMock = mock["ledger-native"] as Record<string, unknown>;
  let eventSeq = 0;
  let listCalls = 0;
  let emitEvents:
    | ((batch: {
        seq: number;
        events: Array<{ seq: number; event: string; payload?: unknown }>;
      }) => void)
    | null = null;
  const rows: Policy[] = [];

  nativeMock["LedgerRuntime.latestEventSeq"] = () => eventSeq;
  nativeMock["LedgerRuntime.waitEvents"] = () =>
    new Promise((resolve) => {
      emitEvents = resolve as typeof emitEvents;
    });
  nativeMock["LedgerInsurer.listInsurers"] = async () => [
    {
      id: "ins-1",
      name: "平安人寿",
      phone: null,
      note: null,
      is_deleted: false,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "dev1",
    },
  ];
  nativeMock["LedgerPolicy.listPolicies"] = async () => {
    listCalls += 1;
    return [...rows];
  };
  nativeMock["LedgerPolicy.createPolicy"] = async (input: {
    insurer_id: string;
    policy_number: string;
    product_name: string;
    start_date: string;
    end_date: string | null;
    coverage_amount_cents: number | null;
    coverage_currency_code: string | null;
    note: string | null;
  }) => {
    const created: Policy = {
      id: `pol-${rows.length + 1}`,
      insurer_id: input.insurer_id,
      policy_number: input.policy_number,
      product_name: input.product_name,
      start_date: input.start_date,
      end_date: input.end_date,
      coverage_amount_cents: input.coverage_amount_cents,
      coverage_currency_code: input.coverage_currency_code,
      note: input.note,
      is_deleted: false,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "dev1",
    };
    rows.push(created);
    eventSeq += 1;
    return created;
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "light",
    modules: mock,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:group-more-assets");
  await app.waitFor("id:more-tab-policies");
  await app.press("id:more-tab-policies");
  await app.waitFor("id:policies-view");
  await app.waitUntil(() => emitEvents !== null);
  const callsAfterMount = listCalls;

  await app.press("id:policy-new");
  await app.waitFor("id:policy-product-input");
  await app.type("id:policy-product-input", "重疾险");
  await app.type("id:policy-number-input", "PN-SINGLE-1");
  await app.press("id:policy-save-btn");
  await app.waitFor("text:PN-SINGLE-1");
  const echoSeq = eventSeq;
  expect(listCalls).toBe(callsAfterMount + 1);

  const resolveEcho = emitEvents!;
  emitEvents = null;
  resolveEcho({
    seq: echoSeq,
    events: [{ seq: echoSeq, event: "ledger:changed", payload: { kinds: ["policies"] } }],
  });
  await new Promise((r) => setTimeout(r, 420));
  expect(listCalls).toBe(callsAfterMount + 1);

  await app.waitUntil(() => emitEvents !== null);
  const callsBeforeExt = listCalls;
  rows.push({
    id: "pol-ext",
    insurer_id: "ins-1",
    policy_number: "PN-EXTERNAL-2",
    product_name: "医疗险",
    start_date: "2026-01-01",
    end_date: null,
    coverage_amount_cents: null,
    coverage_currency_code: null,
    note: null,
    is_deleted: false,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "dev1",
  });
  eventSeq += 1;
  const resolveExt = emitEvents!;
  emitEvents = null;
  resolveExt({
    seq: eventSeq,
    events: [{ seq: eventSeq, event: "ledger:changed", payload: { kinds: ["policies"] } }],
  });
  await app.waitFor("text:PN-EXTERNAL-2");
  expect({ callsAfterMount, callsBeforeExt, listCalls }).toEqual({
    callsAfterMount: 1,
    callsBeforeExt: 2,
    listCalls: 3,
  });
});

test("ItemGuideModal opens from ItemsView, shows live item example, and closes with Escape", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 800,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("items") },
    modules: mock,
  });

  await app.waitFor("id:items-view");
  await app.waitFor("text:MacBook Pro");
  expect(app.shows("id:items-new-btn")).toBe(false);
  expect(app.shows("text:详情")).toBe(false);
  expect(app.shows("text:编辑")).toBe(false);
  expect(app.shows("id:items-go-transactions-btn")).toBe(true);
  await app.waitFor("id:items-guide-btn");
  await app.press("id:items-guide-btn");
  await app.waitFor("id:item-guide-modal");
  await app.waitFor("id:item-guide-formula");
  await app.waitFor("id:item-guide-lifecycle");
  await app.waitFor("id:item-guide-entry");
  await app.waitFor("id:item-guide-scope");

  const formulaText = app.texts("id:item-guide-formula").join(" ");
  expect(formulaText).toContain("你的当前物品");
  expect(formulaText).toContain("MacBook Pro");
  expect(formulaText).toContain("500");
  const itemCard = app.layout("id:item-guide-modal-card");
  const itemFooter = app.layout("id:item-guide-footer-close");
  expect(itemCard).not.toBeNull();
  expect(itemFooter).not.toBeNull();
  expect(itemFooter!.clipped).toBe(false);
  expect(itemFooter!.y + itemFooter!.height).toBeLessThanOrEqual(itemCard!.y + itemCard!.height);

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:item-guide-modal"));
});

test("ItemGuideModal falls back to sample when items list is empty and fits 360x780 touch", async () => {
  resetAllState();
  const mock = createExtendedMock();
  mock["ledger-native"]["LedgerItem.listItems"] = async () => [];
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 360,
    height: 780,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("items") },
    modules: mock,
  });

  await app.waitFor("id:mobile-shell");
  await app.waitFor("id:items-view");
  expect(app.shows("id:items-new-btn")).toBe(false);
  expect(app.shows("id:items-empty-go-transactions-btn")).toBe(true);
  await app.waitFor("id:items-empty-guide-btn");
  await app.press("id:items-empty-guide-btn");
  await app.waitFor("id:item-guide-modal");

  for (const id of [
    "item-guide-formula",
    "item-guide-lifecycle",
    "item-guide-entry",
    "item-guide-scope",
  ]) {
    const box = app.layout(`id:${id}`);
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360.5);
  }

  expect(app.texts("id:item-guide-formula").join(" ")).toContain("示例口径");
  expect(app.texts("id:item-guide-entry").join(" ")).toContain("⋯");
});

test("ItemsView removes detail and edit buttons and jumps to linked source transaction", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const fetchedTxIds: string[] = [];
  const native = mock["ledger-native"] as Record<string, unknown>;
  native["LedgerItem.listItems"] = async () => [
    {
      id: "it-linked",
      name: "咖啡机",
      purchase_date: "2026-02-01",
      total_cost_cents: 120_000,
      currency_code: "CNY",
      cost_native_cents: 120_000,
      status: "in_use",
      disposal_date: null,
      residual_value_cents: null,
      used_days: 10,
      numerator_cents: 120_000,
      per_day_cents: 12_000,
      note: null,
      purchase_transaction_id: "tx-linked-1",
    },
  ];
  native["LedgerTransactions.getTransaction"] = async (id: string) => {
    fetchedTxIds.push(id);
    return {
      id,
      kind: "expense",
      date: "2026-02-01",
      amount_cents: 120_000,
      currency_code: "CNY",
      amount_native_cents: 120_000,
      fx_rate_used: null,
      fx_rate_source: null,
      account_id: "a1",
      to_account_id: null,
      funding_account_id: null,
      category_id: "c1",
      merchant_id: null,
      policy_id: null,
      loan_id: null,
      source: null,
      convert: null,
      refund_of_transaction_id: null,
      fundings: [],
      purchases: [],
      source_order_no: null,
      note: "咖啡机",
      created_at: "2026-02-01T00:00:00Z",
      updated_at: "2026-02-01T00:00:00Z",
      version: 1,
      device_id: "d1",
      is_deleted: false,
    };
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 800,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("items") },
    modules: mock,
  });

  await app.waitFor("id:items-view");
  await app.waitFor("text:咖啡机");
  expect(app.shows("text:详情")).toBe(false);
  expect(app.shows("text:编辑")).toBe(false);
  await app.waitFor("id:item-view-tx-0");
  await app.press("id:item-view-tx-0");
  await app.waitFor("id:view-transactions");
  await app.waitUntil(() => fetchedTxIds.includes("tx-linked-1"));
});

test("ItemsView renders colored status badges and filters items by period picker and shortcuts", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 800,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("items") },
    modules: mock,
  });

  await app.waitFor("id:items-view");
  await app.waitFor("text:MacBook Pro");
  expect(app.shows("text:旧手机")).toBe(true);
  expect(app.shows("id:item-status-badge-0")).toBe(true);
  expect(app.shows("id:item-status-badge-1")).toBe(true);
  expect(app.shows("id:items-unit-month")).toBe(true);
  expect(app.shows("id:items-unit-quarter")).toBe(true);
  expect(app.shows("id:items-unit-year")).toBe(true);
  expect(app.shows("id:items-period-input")).toBe(true);

  const findCenterY = (testID: string): number | null => {
    const walk = (node: {
      testID?: string | null;
      frame: { y: number; height: number };
      children: (typeof node)[];
    }): number | null => {
      if (node.testID === testID) return node.frame.y + node.frame.height / 2;
      for (const child of node.children) {
        const hit = walk(child);
        if (hit !== null) return hit;
      }
      return null;
    };
    const tree = app.layoutTree() as unknown as
      | Parameters<typeof walk>[0]
      | Parameters<typeof walk>[0][];
    if (Array.isArray(tree)) {
      for (const root of tree) {
        const hit = walk(root);
        if (hit !== null) return hit;
      }
      return null;
    }
    return walk(tree);
  };
  const toolbarCenters = [
    findCenterY("items-unit-month"),
    findCenterY("items-period-input"),
    findCenterY("items-search"),
    findCenterY("items-status-filter-all"),
    findCenterY("items-guide-btn"),
    findCenterY("items-go-transactions-btn"),
  ];
  expect(toolbarCenters.every((y) => y !== null)).toBe(true);
  const ys = toolbarCenters as number[];
  expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(4);

  await app.press("id:items-unit-year");
  await app.waitFor("id:items-period-clear");
  expect(app.shows("text:MacBook Pro")).toBe(false);
  expect(app.shows("text:旧手机")).toBe(false);

  await app.keyboard.press(",");
  await app.waitUntil(() => app.shows("text:MacBook Pro") && !app.shows("text:旧手机"));

  await app.keyboard.press("escape");
  await app.waitUntil(() => app.shows("text:MacBook Pro") && app.shows("text:旧手机"));
  expect(app.shows("id:items-period-clear")).toBe(false);
});

test("ItemsView distinguishes disposal methods with distinct semantic badge colors", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const native = mock["ledger-native"] as Record<string, unknown>;
  const baseItem = {
    purchase_date: "2025-01-01",
    total_cost_cents: 100_000,
    currency_code: "CNY",
    cost_native_cents: 100_000,
    disposal_date: "2026-01-01",
    residual_value_cents: 0,
    disposal_note: null,
    used_days: 365,
    numerator_cents: 100_000,
    per_day_cents: 274,
    note: null,
    purchase_transaction_id: null,
  };
  native["LedgerItem.listItems"] = async () => [
    {
      ...baseItem,
      id: "it-in-use",
      name: "在用电脑",
      status: "in_use",
      disposal_date: null,
      residual_value_cents: null,
      disposal_method: null,
    },
    { ...baseItem, id: "it-sold", name: "出售相机", status: "disposed", disposal_method: "sold" },
    {
      ...baseItem,
      id: "it-trade-in",
      name: "换新手机",
      status: "disposed",
      disposal_method: "trade_in",
    },
    {
      ...baseItem,
      id: "it-gifted",
      name: "赠送平板",
      status: "disposed",
      disposal_method: "gifted",
    },
    {
      ...baseItem,
      id: "it-scrapped",
      name: "报废耳机",
      status: "disposed",
      disposal_method: "scrapped",
    },
    { ...baseItem, id: "it-lost", name: "遗失雨伞", status: "disposed", disposal_method: "lost" },
    {
      ...baseItem,
      id: "it-legacy",
      name: "旧处置物",
      status: "disposed",
      disposal_method: null,
    },
  ];

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 800,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("items") },
    modules: mock,
  });

  await app.waitFor("id:items-view");
  await app.waitFor("text:旧处置物");

  const badgeBg = (idx: number) => app.viewStyle(`id:item-status-badge-${idx}`)?.backgroundColor;
  const badgeTextColor = (idx: number, text: string) =>
    app.spanStyle(`id:item-status-badge-${idx} >> text:${text}`).color;

  const inUseBg = badgeBg(0);
  const soldBg = badgeBg(1);
  const tradeInBg = badgeBg(2);
  const giftedBg = badgeBg(3);
  const scrappedBg = badgeBg(4);
  const lostBg = badgeBg(5);
  const legacyBg = badgeBg(6);

  expect(scrappedBg).toBe(legacyBg);
  expect(new Set([inUseBg, soldBg, tradeInBg, giftedBg, scrappedBg, lostBg]).size).toBe(6);

  expect(
    new Set([
      badgeTextColor(0, "在用"),
      badgeTextColor(1, "出售 2026-01-01"),
      badgeTextColor(2, "以旧换新 2026-01-01"),
      badgeTextColor(3, "赠送 2026-01-01"),
      badgeTextColor(4, "报废 2026-01-01"),
      badgeTextColor(5, "遗失 2026-01-01"),
    ]).size,
  ).toBe(6);
  expect(badgeTextColor(4, "报废 2026-01-01")).toBe(badgeTextColor(6, "已处置 2026-01-01"));
});

test("ItemsView renders layered cost, duration, and daily cost cells with progress bars", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const native = mock["ledger-native"] as Record<string, unknown>;
  native["LedgerItem.listItems"] = async () => [
    {
      id: "it-falling",
      name: "新耳机",
      purchase_date: "2026-01-01",
      total_cost_cents: 100_000,
      currency_code: "CNY",
      cost_native_cents: 100_000,
      status: "in_use",
      disposal_date: null,
      residual_value_cents: null,
      disposal_method: null,
      disposal_note: null,
      used_days: 15,
      numerator_cents: 100_000,
      per_day_cents: 6_667,
      note: null,
      purchase_transaction_id: null,
    },
    {
      id: "it-frozen-res",
      name: "二手相机",
      purchase_date: "2024-10-01",
      total_cost_cents: 1_000_000,
      currency_code: "CNY",
      cost_native_cents: 1_000_000,
      status: "disposed",
      disposal_date: "2026-01-01",
      residual_value_cents: 200_000,
      disposal_method: "sold",
      disposal_note: null,
      used_days: 455,
      numerator_cents: 800_000,
      per_day_cents: 1_758,
      note: null,
      purchase_transaction_id: null,
    },
    {
      id: "it-breakeven",
      name: "回本显卡",
      purchase_date: "2024-01-01",
      total_cost_cents: 500_000,
      currency_code: "CNY",
      cost_native_cents: 500_000,
      status: "disposed",
      disposal_date: "2025-12-26",
      residual_value_cents: 550_000,
      disposal_method: "sold",
      disposal_note: null,
      used_days: 725,
      numerator_cents: 0,
      per_day_cents: 0,
      note: null,
      purchase_transaction_id: null,
    },
  ];

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 800,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("items") },
    modules: mock,
  });

  await app.waitFor("id:items-view");
  await app.waitFor("text:回本显卡");

  expect(app.shows("id:item-residual-bar-0")).toBe(false);
  expect(app.shows("id:item-residual-bar-1")).toBe(true);
  expect(app.shows("id:item-residual-bar-2")).toBe(true);
  expect(app.shows("id:item-total-cost-1 >> text:残值 ¥2000 · 20%")).toBe(true);
  expect(app.shows("id:item-total-cost-2 >> text:残值 ¥5500 · 100%")).toBe(true);

  expect(app.shows("id:item-used-days-bar-0")).toBe(true);
  expect(app.shows("id:item-used-days-bar-1")).toBe(true);
  expect(app.shows("id:item-used-days-1 >> text:≈ 1年3个月")).toBe(true);
  expect(app.shows("id:item-used-days-2 >> text:≈ 2年")).toBe(true);

  expect(app.shows("id:item-per-day-0 >> text:每天在降")).toBe(true);
  expect(app.shows("id:item-per-day-1 >> text:不再变化")).toBe(true);
  expect(app.shows("id:item-per-day-2 >> text:已回本")).toBe(true);

  const fallingColor = app.spanStyle("id:item-per-day-0 >> text:每天在降").color;
  const frozenColor = app.spanStyle("id:item-per-day-1 >> text:不再变化").color;
  const breakEvenColor = app.spanStyle("id:item-per-day-2 >> text:已回本").color;
  expect(new Set([fallingColor, frozenColor, breakEvenColor]).size).toBe(3);
});

test("ItemsView displays source transaction category under item name and filters by category", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const native = mock["ledger-native"] as Record<string, unknown>;
  native["LedgerCategories.listCategories"] = async () => [
    {
      id: "cat-parent",
      name: "数码",
      kind: "expense",
      parent_id: null,
      icon: null,
      sort_order: 0,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "d1",
      is_deleted: false,
    },
    {
      id: "cat-child",
      name: "相机",
      kind: "expense",
      parent_id: "cat-parent",
      icon: null,
      sort_order: 1,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "d1",
      is_deleted: false,
    },
  ];
  native["LedgerItem.listItems"] = async () => [
    {
      id: "it-cam",
      name: "索尼 A7M4",
      category_id: "cat-child",
      purchase_date: "2026-01-01",
      total_cost_cents: 1_500_000,
      currency_code: "CNY",
      cost_native_cents: 1_500_000,
      status: "in_use",
      disposal_date: null,
      residual_value_cents: null,
      disposal_method: null,
      disposal_note: null,
      used_days: 30,
      numerator_cents: 1_500_000,
      per_day_cents: 50_000,
      note: null,
      purchase_transaction_id: "tx-1",
    },
    {
      id: "it-legacy",
      name: "旧桌子",
      category_id: null,
      purchase_date: "2025-01-01",
      total_cost_cents: 200_000,
      currency_code: "CNY",
      cost_native_cents: 200_000,
      status: "in_use",
      disposal_date: null,
      residual_value_cents: null,
      disposal_method: null,
      disposal_note: null,
      used_days: 365,
      numerator_cents: 200_000,
      per_day_cents: 548,
      note: null,
      purchase_transaction_id: null,
    },
  ];

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 800,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("items") },
    modules: mock,
  });

  await app.waitFor("id:items-view");
  await app.waitFor("text:旧桌子");
  await app.waitFor("id:item-category-0");
  expect(app.texts("id:item-category-0").join("")).toBe("数码 > 相机");
  expect(app.shows("id:item-category-1")).toBe(false);

  await app.type("id:items-search", "数码");
  await app.waitUntil(() => app.shows("text:索尼 A7M4") && !app.shows("text:旧桌子"));
});

test("ItemDisposeModal supports method selection, zero residual, live preview, validation, and restore", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const disposedCalls: Array<{ id: string; input: Record<string, unknown> }> = [];
  const restoredIds: string[] = [];
  const native = mock["ledger-native"] as Record<string, unknown>;
  native["LedgerItem.listItems"] = async () => [
    {
      id: "it-1",
      name: "MacBook Pro",
      purchase_date: "2026-01-01",
      total_cost_cents: 1_500_000,
      currency_code: "CNY",
      cost_native_cents: 1_500_000,
      status: "in_use",
      disposal_date: null,
      residual_value_cents: null,
      disposal_method: null,
      disposal_note: null,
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
      cost_native_cents: 500_000,
      status: "disposed",
      disposal_date: "2025-01-01",
      residual_value_cents: 100_000,
      disposal_method: null,
      disposal_note: null,
      used_days: 366,
      numerator_cents: 400_000,
      per_day_cents: 1_093,
      note: null,
      purchase_transaction_id: null,
    },
  ];
  native["LedgerItem.disposeItem"] = async (id: string, input: Record<string, unknown>) => {
    disposedCalls.push({ id, input });
  };
  native["LedgerItem.restoreItem"] = async (id: string) => {
    restoredIds.push(id);
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 800,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("items") },
    modules: mock,
  });

  await app.waitFor("id:items-view");
  await app.waitFor("id:item-dispose-0");
  await app.press("id:item-dispose-0");
  await app.waitFor("id:item-dispose-dialog");
  await app.waitFor("id:item-dispose-summary");
  await app.waitFor("id:item-dispose-preview");
  expect(app.texts("id:item-dispose-summary").join(" ")).toContain("MacBook Pro");
  expect(app.shows("id:item-dispose-method-error")).toBe(false);
  expect(app.shows("id:item-dispose-zero-residual-hint")).toBe(false);
  expect(app.shows("id:item-restore-btn")).toBe(false);

  await app.press("id:item-dispose-method-scrapped");
  await app.waitFor("id:item-dispose-zero-residual-hint");

  await app.press("id:item-dispose-method-sold");
  await app.waitUntil(() => !app.shows("id:item-dispose-zero-residual-hint"));
  await app.press("id:item-dispose-method-sold");
  expect(app.shows("id:item-dispose-method-error")).toBe(false);
  await app.type("id:item-dispose-note-input", "二手平台");
  await app.clear("id:item-dispose-date-input");
  await app.type("id:item-dispose-date-input", "2099-01-01");
  await app.waitFor("id:item-dispose-date-error");
  expect(app.texts("id:item-dispose-date-error").join(" ")).toContain("不能晚于今天");
  await app.clear("id:item-dispose-date-input");
  await app.type("id:item-dispose-date-input", "2026-01-20");
  await app.waitUntil(() => !app.shows("id:item-dispose-date-error"));
  await app.press("id:item-dispose-submit-btn");
  await app.waitUntil(() => !app.shows("id:item-dispose-dialog"));

  expect(disposedCalls).toEqual([
    {
      id: "it-1",
      input: {
        disposal_date: "2026-01-20",
        residual_value_cents: null,
        disposal_method: "sold",
        disposal_note: "二手平台",
      },
    },
  ]);

  await app.press("id:item-dispose-1");
  await app.waitFor("id:item-dispose-dialog");
  await app.waitFor("id:item-restore-btn");
  await app.press("id:item-restore-btn");
  await app.waitUntil(() => !app.shows("id:item-dispose-dialog"));
  expect(restoredIds).toEqual(["it-2"]);
});

test("PolicyGuideModal opens from PoliciesView, shows live policy example, and closes with Escape", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const samplePolicy: Policy = {
    id: "pol-guide-1",
    insurer_id: "ins1",
    policy_number: "PN-GUIDE-001",
    product_name: "终身重疾险",
    start_date: "2025-01-01",
    end_date: "2055-01-01",
    coverage_amount_cents: 50_000_000,
    coverage_currency_code: "CNY",
    note: null,
    is_deleted: false,
    created_at: "2025-01-01T00:00:00Z",
    updated_at: "2025-01-01T00:00:00Z",
    version: 1,
    device_id: "dev1",
  };
  const nativeMock = mock["ledger-native"] as Record<string, unknown>;
  nativeMock["LedgerPolicy.listPolicies"] = async () => [samplePolicy];
  nativeMock["LedgerPolicy.listPolicyStats"] = async () => [
    {
      policy_id: "pol-guide-1",
      native_currency: "CNY",
      total_paid_native_cents: 1_200_000,
      total_inflow_native_cents: 200_000,
      next_charge_date: null,
      is_expired: false,
    },
  ];
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "macos",
    width: 1200,
    height: 800,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("policies") },
    modules: mock,
  });

  await app.waitFor("id:policies-view");
  await app.waitFor("text:终身重疾险");
  await app.waitFor("id:policy-guide-btn");
  await app.press("id:policy-guide-btn");
  await app.waitFor("id:policy-guide-modal");
  await app.waitFor("id:policy-guide-overview");
  await app.waitFor("id:policy-guide-lifecycle");
  await app.waitFor("id:policy-guide-entry");
  await app.waitFor("id:policy-guide-scope");

  const overviewText = app.texts("id:policy-guide-overview").join(" ");
  expect(overviewText).toContain("你的当前保单");
  expect(overviewText).toContain("终身重疾险");
  expect(overviewText).toContain("¥50,0000");
  expect(overviewText).toContain("¥1,2000");
  expect(overviewText).toContain("¥2000");
  const policyCard = app.layout("id:policy-guide-modal-card");
  const policyFooter = app.layout("id:policy-guide-footer-close");
  expect(policyCard).not.toBeNull();
  expect(policyFooter).not.toBeNull();
  expect(policyFooter!.clipped).toBe(false);
  expect(policyFooter!.y + policyFooter!.height).toBeLessThanOrEqual(
    policyCard!.y + policyCard!.height,
  );

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:policy-guide-modal"));
});

test("PolicyGuideModal falls back to sample when policies list is empty and fits 360x780 touch", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const nativeMock = mock["ledger-native"] as Record<string, unknown>;
  nativeMock["LedgerPolicy.listPolicies"] = async () => [];
  nativeMock["LedgerPolicy.listPolicyStats"] = async () => [];
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "android",
    width: 360,
    height: 780,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("policies") },
    modules: mock,
  });

  await app.waitFor("id:mobile-shell");
  await app.waitFor("id:policies-view");
  await app.waitFor("id:policy-empty-guide-btn");
  await app.press("id:policy-empty-guide-btn");
  await app.waitFor("id:policy-guide-modal");

  for (const id of [
    "policy-guide-overview",
    "policy-guide-lifecycle",
    "policy-guide-entry",
    "policy-guide-scope",
  ]) {
    const box = app.layout(`id:${id}`);
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360.5);
  }

  expect(app.texts("id:policy-guide-overview").join(" ")).toContain("示例口径");
});

test("PoliciesView shows linked transaction details, fixed-term progress bar, and insurers modal", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const nativeMock = mock["ledger-native"] as Record<string, unknown>;
  const capturedFilters: Record<string, unknown>[] = [];
  nativeMock["LedgerPolicy.listPolicies"] = async () => [
    {
      id: "pol-term",
      insurer_id: "ins-1",
      policy_number: "PN-TERM-1",
      product_name: "年度百万医疗",
      start_date: "2026-01-01",
      end_date: "2026-12-31",
      coverage_amount_cents: 200_000_000,
      coverage_currency_code: "CNY",
      note: "自动续保",
      is_deleted: false,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "dev1",
    },
    {
      id: "pol-life",
      insurer_id: "ins-1",
      policy_number: "PN-LIFE-1",
      product_name: "终身重疾险",
      start_date: "2024-01-01",
      end_date: null,
      coverage_amount_cents: 50_000_000,
      coverage_currency_code: "CNY",
      note: null,
      is_deleted: false,
      created_at: "2024-01-01T00:00:00Z",
      updated_at: "2024-01-01T00:00:00Z",
      version: 1,
      device_id: "dev1",
    },
  ];
  nativeMock["LedgerPolicy.listPolicyStats"] = async () => [
    {
      policy_id: "pol-term",
      native_currency: "CNY",
      total_paid_native_cents: 120_000,
      total_inflow_native_cents: 30_000,
      next_charge_date: "2027-01-01",
      is_expired: false,
    },
    {
      policy_id: "pol-life",
      native_currency: "CNY",
      total_paid_native_cents: 500_000,
      total_inflow_native_cents: 0,
      next_charge_date: null,
      is_expired: false,
    },
  ];
  nativeMock["LedgerTransactions.listTransactions"] = async (filter: Record<string, unknown>) => {
    capturedFilters.push(filter);
    if (filter.policy_id === "pol-term") {
      return {
        total: 2,
        items: [
          {
            id: "tx-inflow-1",
            kind: "income",
            amount_cents: 30_000,
            currency_code: "CNY",
            amount_native_cents: 30_000,
            fx_rate_used: null,
            fx_rate_source: null,
            account_id: "acc-1",
            to_account_id: null,
            funding_account_id: null,
            category_id: null,
            merchant_id: null,
            policy_id: "pol-term",
            loan_id: null,
            source: {
              kind: "policy",
              entity_id: "pol-term",
              display_name: "年度百万医疗",
              status: null,
            },
            convert: null,
            refund_of_transaction_id: null,
            fundings: [],
            purchases: [],
            source_order_no: null,
            note: "门诊理赔",
            date: "2026-06-15",
            created_at: "2026-06-15T00:00:00Z",
            updated_at: "2026-06-15T00:00:00Z",
            version: 1,
            device_id: "dev1",
            is_deleted: false,
          },
          {
            id: "tx-prem-1",
            kind: "expense",
            amount_cents: 120_000,
            currency_code: "CNY",
            amount_native_cents: 120_000,
            fx_rate_used: null,
            fx_rate_source: null,
            account_id: "acc-1",
            to_account_id: null,
            funding_account_id: null,
            category_id: null,
            merchant_id: null,
            policy_id: "pol-term",
            loan_id: null,
            source: {
              kind: "policy",
              entity_id: "pol-term",
              display_name: "年度百万医疗",
              status: null,
            },
            convert: null,
            refund_of_transaction_id: null,
            fundings: [],
            purchases: [],
            source_order_no: null,
            note: "首年保费",
            date: "2026-01-01",
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
            version: 1,
            device_id: "dev1",
            is_deleted: false,
          },
        ],
      };
    }
    return { total: 0, items: [] };
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:group-more-assets");
  await app.waitFor("id:more-tab-policies");
  await app.press("id:more-tab-policies");
  await app.waitFor("id:policies-view");
  await app.waitFor("id:policy-period-progress-pol-term");
  expect(app.shows("id:policy-period-progress-pol-life")).toBe(false);
  expect(app.shows("id:policy-insurer-tag-pol-term")).toBe(true);
  expect(app.shows("id:policy-status-badge-pol-term")).toBe(true);
  expect(app.shows("text:长期/终身保障")).toBe(true);
  expect(app.shows("id:policy-paid-pol-term >> text:查看流水 ›")).toBe(true);
  expect(app.shows("id:policy-inflow-pol-term >> text:查看流水 ›")).toBe(true);

  await app.press("id:policy-detail-btn-pol-term");
  await app.waitFor("id:policy-detail-modal");
  await app.waitFor("id:policy-detail-tx-row-tx-inflow-1");
  await app.waitFor("id:policy-detail-tx-row-tx-prem-1");
  expect(app.shows("id:policy-detail-period-progress")).toBe(true);
  expect(capturedFilters.some((f) => f.policy_id === "pol-term")).toBe(true);
  const modalText = app.texts("id:policy-detail-modal").join(" ");
  expect(modalText).toContain("门诊理赔");
  expect(modalText).toContain("首年保费");
  expect(modalText).toContain("共 2 笔");
  await app.press("id:policy-detail-close-btn");
  await app.waitUntil(() => !app.shows("id:policy-detail-modal"));

  await app.press("id:policy-manage-insurers");
  await app.waitFor("id:insurers-manager-modal");
  await app.waitFor("id:insurers-view");
  await app.press("id:insurers-manager-close-btn");
  await app.waitUntil(() => !app.shows("id:insurers-manager-modal"));
  await app.waitFor("id:policies-data-table");
});

test("InsurerManager supports inline create, duplicate hint, policy counts, search empty state, inline edit/delete, and layered Escape", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const native = mock["ledger-native"] as Record<string, unknown>;
  const insurerRows: Array<{
    id: string;
    name: string;
    is_deleted: boolean;
    updated_at: string;
    version: number;
    device_id: string;
  }> = [
    {
      id: "ins-used",
      name: "平安保险",
      is_deleted: false,
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "d1",
    },
    {
      id: "ins-free",
      name: "友邦保险",
      is_deleted: false,
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "d1",
    },
  ];
  native["LedgerInsurer.listInsurers"] = async () => insurerRows.map((row) => ({ ...row }));
  native["LedgerInsurer.createInsurer"] = async (input: { name: string }) => {
    const created = {
      id: `ins-${insurerRows.length + 1}`,
      name: input.name,
      is_deleted: false,
      updated_at: "2026-01-02T00:00:00Z",
      version: 1,
      device_id: "d1",
    };
    insurerRows.push(created);
    return created;
  };
  native["LedgerInsurer.updateInsurer"] = async (id: string, input: { name?: string }) => {
    const found = insurerRows.find((r) => r.id === id);
    if (found && input.name) found.name = input.name;
    return found;
  };
  native["LedgerInsurer.deleteInsurer"] = async (id: string) => {
    const idx = insurerRows.findIndex((r) => r.id === id);
    if (idx >= 0) insurerRows.splice(idx, 1);
  };
  native["LedgerPolicy.listPolicies"] = async () => [
    {
      id: "pol-1",
      insurer_id: "ins-used",
      policy_number: "PA-001",
      product_name: "重疾险",
      start_date: "2025-01-01",
      end_date: "2035-01-01",
      coverage_amount_cents: 50_000_000,
      coverage_currency_code: "CNY",
      note: null,
      created_at: "2025-01-01T00:00:00Z",
      updated_at: "2025-01-01T00:00:00Z",
      version: 1,
      device_id: "d1",
      is_deleted: false,
    },
  ];
  native["LedgerPolicy.listPolicyStats"] = async () => [];

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    width: 1280,
    height: 820,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("policies") },
    modules: mock,
  });

  await app.waitFor("id:policies-view");
  await app.press("id:policy-manage-insurers");
  await app.waitFor("id:insurers-manager-modal");
  await app.waitFor("id:insurer-row-ins-used");
  expect(app.texts("id:insurers-manager-count").join("")).toContain("共 2 家");
  expect(app.texts("id:insurer-policy-count-ins-used").join("")).toContain("1 张保单");
  expect(app.texts("id:insurer-policy-count-ins-free").join("")).toContain("未使用");

  await app.type("id:insurer-create-input", "平安保险");
  await app.waitFor("id:insurer-create-duplicate");

  await app.clear("id:insurer-create-input");
  await app.type("id:insurer-create-input", "泰康人寿");
  await app.press("id:insurer-create-btn");
  await app.waitFor("id:insurer-row-ins-3");
  expect(app.texts("id:insurers-manager-count").join("")).toContain("共 3 家");

  await app.clear("id:insurer-search");
  await app.type("id:insurer-search", "不存在的保司");
  await app.waitFor("id:insurer-empty-state");
  expect(app.texts("id:insurer-empty-state").join("")).toContain("未找到匹配的保险公司");
  await app.press("id:insurer-search-clear-btn");
  await app.waitFor("id:insurer-row-ins-used");

  await app.press("id:insurer-edit-ins-free");
  await app.waitFor("id:insurer-name-input");
  await app.clear("id:insurer-name-input");
  await app.type("id:insurer-name-input", "平安保险");
  await app.waitFor("id:insurer-edit-duplicate");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:insurer-name-input"));
  expect(app.shows("id:insurers-manager-modal")).toBe(true);

  await app.press("id:insurer-edit-ins-free");
  await app.waitFor("id:insurer-name-input");
  await app.clear("id:insurer-name-input");
  await app.type("id:insurer-name-input", "AIA 友邦");
  await app.press("id:insurer-save-btn");
  await app.waitUntil(() => !app.shows("id:insurer-name-input"));
  expect(app.texts("id:insurer-row-ins-free").join("")).toContain("AIA 友邦");

  await app.press("id:insurer-delete-ins-used");
  await app.waitFor("id:insurer-delete-confirm-btn");
  expect(app.texts("id:insurer-row-ins-used").join("")).toContain("关联 1 张保单");
  await app.press("id:insurer-delete-confirm-btn");
  await app.waitUntil(() => !app.shows("id:insurer-row-ins-used"));
  expect(app.texts("id:insurers-manager-count").join("")).toContain("共 2 家");
});

test("ItemsView and PoliciesView support keyboard-first shortcuts without leaving the view", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const native = mock["ledger-native"] as Record<string, unknown>;
  native["LedgerPolicy.listPolicies"] = async () => [
    {
      id: "pol-active",
      insurer_id: "ins-1",
      policy_number: "AC-001",
      product_name: "重疾守护",
      start_date: "2025-01-01",
      end_date: "2035-01-01",
      coverage_amount_cents: 50_000_000,
      coverage_currency_code: "CNY",
      note: null,
      created_at: "2025-01-01T00:00:00Z",
      updated_at: "2025-01-01T00:00:00Z",
      version: 1,
      device_id: "d1",
      is_deleted: false,
    },
    {
      id: "pol-expired",
      insurer_id: "ins-1",
      policy_number: "EX-002",
      product_name: "旧医疗险",
      start_date: "2020-01-01",
      end_date: "2021-01-01",
      coverage_amount_cents: 10_000_000,
      coverage_currency_code: "CNY",
      note: null,
      created_at: "2020-01-01T00:00:00Z",
      updated_at: "2020-01-01T00:00:00Z",
      version: 1,
      device_id: "d1",
      is_deleted: false,
    },
  ];
  native["LedgerPolicy.listPolicyStats"] = async () => [];

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("items") },
    modules: mock,
  });

  await app.waitFor("id:items-view");
  await app.waitFor("text:MacBook Pro");
  await app.keyboard.press("mod+f");
  await app.keyboard.press("m");
  await app.keyboard.press("a");
  await app.keyboard.press("c");
  await app.waitUntil(() => app.shows("text:MacBook Pro") && !app.shows("text:旧手机"));
  expect(app.shows("id:items-view")).toBe(true);
  await app.keyboard.press("escape");
  await app.waitUntil(() => app.shows("text:MacBook Pro") && app.shows("text:旧手机"));

  await app.press("id:group-more-assets");
  await app.waitFor("id:more-tab-policies");
  await app.press("id:more-tab-policies");
  await app.waitFor("id:policies-view");
  await app.waitFor("text:重疾守护");
  expect(app.shows("text:旧医疗险")).toBe(true);

  await app.keyboard.press("u");
  await app.waitUntil(() => app.shows("text:重疾守护") && !app.shows("text:旧医疗险"));
  await app.keyboard.press("d");
  await app.waitUntil(() => !app.shows("text:重疾守护") && app.shows("text:旧医疗险"));
  await app.keyboard.press("a");
  await app.waitUntil(() => app.shows("text:重疾守护") && app.shows("text:旧医疗险"));

  await app.keyboard.press("mod+f");
  await app.keyboard.press("a");
  await app.keyboard.press("c");
  await app.waitUntil(() => app.shows("text:重疾守护") && !app.shows("text:旧医疗险"));
  await app.keyboard.press("escape");
  await app.waitUntil(() => app.shows("text:重疾守护") && app.shows("text:旧医疗险"));

  await app.keyboard.press("c");
  await app.waitFor("id:insurers-manager-modal");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:insurers-manager-modal"));

  await app.keyboard.press("n");
  await app.waitFor("id:policy-form-modal-card");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:policy-form-modal-card"));
});

test("PhysicalAssetsView renders layered rows, unified toolbar, keyboard shortcuts, and fixed dispose labels", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const native = mock["ledger-native"] as Record<string, unknown>;
  const allAssets = [
    {
      id: "pa-home",
      name: "自住房产",
      purchase_date: "2020-05-01",
      purchase_price_cents: 200_000_000,
      purchase_currency_code: "CNY",
      status: "holding",
      disposal_date: null,
      disposal_price_cents: null,
      disposal_currency_code: null,
      created_at: "2020-05-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "d1",
      is_deleted: false,
      current_valuation_cents: 220_000_000,
      current_valuation_currency_code: "CNY",
      current_valuation_date: "2025-01-01",
      current_valuation_native_cents: 220_000_000,
      native_currency: "CNY",
      valuation_history: [
        { valuation_date: "2020-05-01", amount_cents: 200_000_000, currency_code: "CNY" },
        { valuation_date: "2023-01-01", amount_cents: 235_000_000, currency_code: "CNY" },
        { valuation_date: "2025-01-01", amount_cents: 220_000_000, currency_code: "CNY" },
      ],
    },
    {
      id: "pa-piano",
      name: "旧钢琴",
      purchase_date: "2019-01-01",
      purchase_price_cents: 5_000_000,
      purchase_currency_code: "CNY",
      status: "disposed",
      disposal_date: "2025-12-01",
      disposal_price_cents: 0,
      disposal_currency_code: "CNY",
      created_at: "2019-01-01T00:00:00Z",
      updated_at: "2025-12-01T00:00:00Z",
      version: 2,
      device_id: "d1",
      is_deleted: false,
      current_valuation_cents: 3_000_000,
      current_valuation_currency_code: "CNY",
      current_valuation_date: "2025-11-01",
      current_valuation_native_cents: 3_000_000,
      native_currency: "CNY",
    },
    {
      id: "pa-watch",
      name: "Overseas Watch",
      purchase_date: null,
      purchase_price_cents: null,
      purchase_currency_code: null,
      status: "holding",
      disposal_date: null,
      disposal_price_cents: null,
      disposal_currency_code: null,
      created_at: "2025-06-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "d1",
      is_deleted: false,
      current_valuation_cents: 100_000,
      current_valuation_currency_code: "USD",
      current_valuation_date: "2026-01-01",
      current_valuation_native_cents: 720_000,
      native_currency: "CNY",
    },
  ];
  const requestedStatuses: Array<string | null> = [];
  native["LedgerPhysicalAsset.listPhysicalAssets"] = async (status: string | null) => {
    requestedStatuses.push(status);
    const filtered = status ? allAssets.filter((a) => a.status === status) : allAssets;
    return {
      assets: filtered,
      holding_total_native_cents: 220_720_000,
      native_currency: "CNY",
    };
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("physicalAssets") },
    modules: mock,
  });

  await app.waitFor("id:physical-assets-view");
  await app.waitFor("id:physical-asset-name-pa-home");
  expect(app.shows("id:physical-asset-stale-summary")).toBe(true);
  expect(app.shows("id:physical-asset-allocation-strip")).toBe(true);
  expect(app.shows("id:physical-asset-freshness-bar-pa-home")).toBe(true);
  expect(app.shows("id:physical-asset-trend-pa-home")).toBe(true);
  expect(app.texts("id:physical-asset-trend-pa-home").join(" ")).toContain("3 次估值");
  expect(app.shows("id:physical-asset-trend-pa-watch")).toBe(false);
  expect(app.texts("id:physical-asset-name-pa-home").join(" ")).toContain("购于 2020-05-01");
  expect(app.texts("id:physical-asset-valuation-pa-home").join(" ")).toContain("较购入");
  expect(app.texts("id:physical-asset-valuation-pa-watch").join(" ")).toContain("原币");
  expect(app.texts("id:physical-asset-val-date-pa-home").join(" ")).toContain("待更新");
  expect(app.texts("id:physical-asset-disposal-pa-piano").join(" ")).toContain("零回收");

  await app.press("id:physical-asset-guide-btn");
  await app.waitFor("id:physical-asset-guide-modal");
  expect(app.shows("id:physical-asset-guide-chart")).toBe(true);
  expect(app.shows("id:physical-asset-guide-compare")).toBe(true);
  expect(app.shows("id:physical-asset-guide-scope")).toBe(true);
  expect(app.texts("id:physical-asset-guide-modal").join(" ")).toContain("自住房产");
  expect(app.texts("id:physical-asset-guide-chart").join(" ")).toContain("3 次真实估值记录");
  const paGuideCard = app.layout("id:physical-asset-guide-modal-card");
  const paGuideFooter = app.layout("id:physical-asset-guide-footer-close");
  expect(paGuideCard).not.toBeNull();
  expect(paGuideFooter).not.toBeNull();
  expect(paGuideCard!.y).toBeGreaterThanOrEqual(0);
  expect(paGuideCard!.y + paGuideCard!.height).toBeLessThanOrEqual(820);
  expect(paGuideFooter!.clipped).toBe(false);
  expect(paGuideFooter!.y + paGuideFooter!.height).toBeLessThanOrEqual(
    paGuideCard!.y + paGuideCard!.height,
  );
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:physical-asset-guide-modal"));

  await app.press("id:physical-asset-card-pa-home >> id:physical-asset-update-valuation");
  await app.waitFor("id:physical-asset-valuation-dialog-card");
  await app.waitFor("id:physical-asset-valuation-preview");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:physical-asset-valuation-dialog-card"));

  const holdingBg = app.viewStyle("id:physical-asset-status-pa-home")?.backgroundColor;
  const disposedBg = app.viewStyle("id:physical-asset-status-pa-piano")?.backgroundColor;
  expect(holdingBg).not.toBe(disposedBg);

  await app.press("id:physical-asset-dispose-pa-piano");
  await app.waitFor("id:physical-asset-dispose-dialog-card");
  const disposeText = app.texts("id:physical-asset-dispose-dialog-card").join(" ");
  expect(disposeText).toContain("处置信息");
  expect(disposeText).toContain("处置日期");
  expect(disposeText).toContain("处置价（可选）");
  expect(disposeText).not.toContain("购买价");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:physical-asset-dispose-dialog-card"));

  await app.keyboard.press("mod+f");
  await app.keyboard.press("w");
  await app.keyboard.press("a");
  await app.waitUntil(
    () =>
      app.shows("id:physical-asset-card-pa-watch") && !app.shows("id:physical-asset-card-pa-home"),
  );
  await app.keyboard.press("escape");
  await app.waitUntil(
    () =>
      app.shows("id:physical-asset-card-pa-home") && app.shows("id:physical-asset-card-pa-watch"),
  );

  await app.keyboard.press("u");
  await app.waitUntil(() => requestedStatuses.includes("holding"));
  await app.keyboard.press("d");
  await app.waitUntil(() => requestedStatuses.includes("disposed"));
  await app.keyboard.press("a");
  await app.waitUntil(() => requestedStatuses.length >= 4);

  await app.keyboard.press("n");
  await app.waitFor("id:physical-asset-form-modal-card");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:physical-asset-form-modal-card"));
});

test("LoansView sorts anomaly first, opens detail on card press, confirms rollbacks, handles shortcuts, and renders prepay preview values", async () => {
  resetAllState();
  const mock = createExtendedMock();
  const native = mock["ledger-native"] as Record<string, unknown>;
  let cancelCalled = 0;
  let revokeRateCalled = 0;
  const baseLoanA = {
    id: "loan-a",
    name: "公积金贷款",
    debt_account_id: "a1",
    default_payment_account_id: "a1",
    interest_category_id: "c1",
    repayment_method: "equal_payment",
    initial_principal_cents: 100_000_000,
    annual_rate_bps: 310,
    total_periods: 120,
    repayment_day: 15,
    first_repayment_date: "2025-01-15",
    status: "active",
    created_at: "2025-01-01T00:00:00Z",
    updated_at: "2025-01-01T00:00:00Z",
    version: 1,
    device_id: "d1",
    is_deleted: false,
  };
  const baseLoanB = {
    ...baseLoanA,
    id: "loan-b",
    name: "车贷",
    initial_principal_cents: 20_000_000,
    annual_rate_bps: 420,
  };
  native["LedgerLoan.listLoans"] = async () => [
    {
      loan: baseLoanA,
      current_annual_rate_bps: 310,
      remaining_principal_cents: 90_000_000,
      next_due_date: "2026-06-15",
      next_planned_payment_cents: 970_000,
      paid_principal_cents: 10_000_000,
      paid_interest_cents: 2_500_000,
      paid_periods: 12,
      pending_periods: 108,
      has_anomaly: false,
    },
    {
      loan: baseLoanB,
      current_annual_rate_bps: 420,
      remaining_principal_cents: 15_000_000,
      next_due_date: "2027-01-15",
      next_planned_payment_cents: 450_000,
      paid_principal_cents: 5_000_000,
      paid_interest_cents: 800_000,
      paid_periods: 1,
      pending_periods: 1,
      has_anomaly: true,
    },
  ];
  native["LedgerLoan.getLoan"] = async (id: string) => ({
    loan: id === "loan-b" ? baseLoanB : baseLoanA,
    current_annual_rate_bps: id === "loan-b" ? 420 : 310,
    remaining_principal_cents: id === "loan-b" ? 15_000_000 : 90_000_000,
    occurrences: [
      {
        id: "occ-1",
        loan_id: id,
        period_number: 1,
        due_date: "2026-01-15",
        planned_payment_cents: 450_000,
        planned_principal_cents: 400_000,
        planned_interest_cents: 50_000,
        actual_payment_cents: 450_000,
        actual_interest_cents: 50_000,
        status: "paid",
        payment_tx_id: "tx-1",
        interest_tx_id: "tx-2",
        idempotency_key: "k1",
        created_at: "2025-01-01T00:00:00Z",
        updated_at: "2025-01-01T00:00:00Z",
        version: 1,
        device_id: "d1",
        is_deleted: false,
      },
      {
        id: "occ-2",
        loan_id: id,
        period_number: 2,
        due_date: "2027-01-15",
        planned_payment_cents: 450_000,
        planned_principal_cents: 401_000,
        planned_interest_cents: 49_000,
        actual_payment_cents: null,
        actual_interest_cents: null,
        status: "pending",
        payment_tx_id: null,
        interest_tx_id: null,
        idempotency_key: "k2",
        created_at: "2025-01-01T00:00:00Z",
        updated_at: "2025-01-01T00:00:00Z",
        version: 1,
        device_id: "d1",
        is_deleted: false,
      },
    ],
    rate_changes: [
      {
        id: "rc-1",
        loan_id: id,
        effective_date: "2026-01-01",
        annual_rate_bps: 380,
        note: "LPR下调",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        version: 1,
        device_id: "d1",
        is_deleted: false,
      },
    ],
    prepayments: [],
    reconciliation: {
      loan_id: id,
      anomalous_occurrences: [],
      anomalous_prepayments: [],
      debt_balance_cents: -14_000_000,
      pending_principal_cents: 15_000_000,
      balance_deviation_cents: 1_000_000,
      balance_deviates: true,
    },
  });
  native["LedgerLoan.cancelPaidOccurrence"] = async () => {
    cancelCalled += 1;
    return {};
  };
  native["LedgerLoan.revokeRateChange"] = async () => {
    revokeRateCalled += 1;
    return {};
  };
  native["LedgerLoan.previewPrepayment"] = async () => ({
    new_payment_cents: 320_000,
    new_end_date: "2029-06-15",
    remaining_periods: 30,
    required_periods: 30,
    shorten_term_valid: true,
    total_interest_after_cents: 500_000,
    interest_saved_vs_now_cents: 180_000,
    new_balance_cents: 10_000_000,
    current_total_interest_cents: 680_000,
  });

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("loans") },
    modules: mock,
  });

  await app.waitFor("id:loans-view");
  await app.waitFor("id:loan-card-loan-b");
  const cardAY = app.layout("id:loan-card-loan-a")?.y ?? 0;
  const cardBY = app.layout("id:loan-card-loan-b")?.y ?? 0;
  expect(cardBY).toBeLessThan(cardAY);
  expect(app.texts("id:loan-card-loan-a").join(" ")).toContain("已还 12 / 120 期");

  await app.press("id:loan-open-loan-b");
  await app.waitFor("id:loan-detail-view");
  await app.waitFor("id:loan-overview-card");
  expect(app.shows("id:loan-balance-deviation-alert")).toBe(true);
  expect(app.shows("id:loan-open-debt-account-btn")).toBe(true);
  expect(app.texts("id:loan-overview-card").join(" ")).toContain("建档本金");
  expect(app.texts("id:loan-detail-view").join(" ")).toContain("LPR下调");
  expect(app.texts("id:loan-detail-view").join(" ")).toContain("撤销本期");

  await app.keyboard.press("p");
  await app.waitFor("id:loan-pay-modal-card");
  expect(app.texts("id:loan-pay-modal-card").join(" ")).toContain("第 2 期");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:loan-pay-modal"));

  await app.keyboard.press("r");
  await app.waitFor("id:loan-rate-modal-card");
  expect(app.texts("id:loan-rate-modal-card").join(" ")).toContain("4.20%");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:loan-rate-modal"));

  await app.press("id:loan-prepay-open");
  await app.waitFor("id:loan-prepay-modal-card");
  await app.type("id:loan-prepay-principal-input", "5000");
  await app.press("id:loan-prepay-preview-btn");
  await app.waitFor("id:loan-prepay-preview");
  const previewText = app.texts("id:loan-prepay-preview").join(" ");
  expect(previewText).toContain("1800");
  expect(previewText).toContain("3200");
  expect(previewText).toContain("30 期");
  expect(previewText).toContain("2029-06-15");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:loan-prepay-modal"));

  await app.press("id:loan-settle-open");
  await app.waitFor("id:loan-settle-total");
  expect(app.texts("id:loan-settle-total").join(" ")).toContain("15,0000");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:loan-prepay-modal"));

  await app.press("text:撤销本期");
  await app.waitFor("id:loan-action-confirm-modal");
  expect(cancelCalled).toBe(0);
  await app.press("id:loan-action-confirm-btn");
  await app.waitUntil(() => cancelCalled === 1);

  await app.press("text:撤销");
  await app.waitFor("id:loan-action-confirm-modal");
  expect(revokeRateCalled).toBe(0);
  await app.press("id:loan-action-confirm-btn");
  await app.waitUntil(() => revokeRateCalled === 1);

  await app.keyboard.press("[");
  await app.waitFor("id:loans-view");
});
