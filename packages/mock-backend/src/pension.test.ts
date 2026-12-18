import { beforeEach, describe, expect, it } from "vitest";
import type {
  ExchangeRate,
  PensionEstimate,
  PensionProfile,
  PensionProfileInput,
  PensionProfileSnapshot,
} from "@ledger/types";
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

function sampleInput(): PensionProfileInput {
  return {
    birth_year_month: "1990-06",
    category: "male",
    contributed_months: 120,
    personal_account_balance_cents: 10_000_000,
    current_contribution_base_cents: 1_000_000,
    local_avg_wage_cents: 1_000_000,
    city_code: null,
    employment_end_year_month: null,
    flexible_contribution_index: null,
    retirement_age_override: null,
    wage_growth_rate: 0.04,
    base_growth_rate: 0.04,
    account_interest_rate: 0.03,
    historical_avg_index: null,
    inflation_rate: 0.025,
    life_expectancy_age: 85,
    post_retirement_return_rate: 0.02,
    personal_savings_enabled: false,
    personal_savings_source: "manual",
    personal_savings_manual_balance_cents: 0,
    personal_savings_monthly_contribution_cents: 0,
    personal_savings_pre_return_rate: 0.05,
    bound_account_ids: [],
    bound_goal_ids: [],
    monthly_contribution_override_cents: null,
    pre_retirement_monthly_expense_cents: null,
  };
}

function profileToInput(profile: PensionProfile): PensionProfileInput {
  return {
    birth_year_month: profile.birth_year_month,
    category: profile.category,
    contributed_months: profile.contributed_months,
    personal_account_balance_cents: profile.personal_account_balance_cents,
    current_contribution_base_cents: profile.current_contribution_base_cents,
    local_avg_wage_cents: profile.local_avg_wage_cents,
    city_code: profile.city_code,
    employment_end_year_month: profile.employment_end_year_month,
    flexible_contribution_index: profile.flexible_contribution_index,
    retirement_age_override: profile.retirement_age_override,
    wage_growth_rate: profile.wage_growth_rate,
    base_growth_rate: profile.base_growth_rate,
    account_interest_rate: profile.account_interest_rate,
    historical_avg_index: profile.historical_avg_index,
    inflation_rate: profile.inflation_rate,
    life_expectancy_age: profile.life_expectancy_age,
    post_retirement_return_rate: profile.post_retirement_return_rate,
    personal_savings_enabled: profile.personal_savings_enabled,
    personal_savings_source: profile.personal_savings_source,
    personal_savings_manual_balance_cents: profile.personal_savings_manual_balance_cents,
    personal_savings_monthly_contribution_cents:
      profile.personal_savings_monthly_contribution_cents,
    personal_savings_pre_return_rate: profile.personal_savings_pre_return_rate,
    bound_account_ids: [...profile.bound_account_ids],
    bound_goal_ids: [...profile.bound_goal_ids],
    monthly_contribution_override_cents: profile.monthly_contribution_override_cents,
    pre_retirement_monthly_expense_cents: profile.pre_retirement_monthly_expense_cents,
  };
}

describe("养老规划替身后端", () => {
  it("默认夹具预置完整已建档档案，且草稿试算不改库、不发信号", async () => {
    const changed = captureLedgerChanged();
    const initial = await invoke<PensionProfileSnapshot>("get_pension_profile");
    expect(initial.profile).not.toBeNull();
    expect(initial.recent_monthly_income_reference_cents).toBeGreaterThanOrEqual(0);
    expect(initial.recent_monthly_expense_reference_cents).toBeGreaterThanOrEqual(0);

    const est = await invoke<PensionEstimate>("estimate_pension", {
      input: profileToInput(initial.profile!),
    });
    expect(est.basic_pension_nominal_cents).toBeGreaterThan(0);
    const goalRows =
      await invoke<
        Array<{ goal: { id: string }; saved_cents: number; pace_monthly_cents: number | null }>
      >("savings_goal_progress");
    const boundGoals = goalRows.filter((r) => initial.profile!.bound_goal_ids.includes(r.goal.id));
    expect(est.current_personal_savings_cents).toBe(
      boundGoals.reduce((sum, r) => sum + r.saved_cents, 0),
    );
    expect(est.derived_bound_monthly_contribution_cents).toBe(
      boundGoals.reduce((sum, r) => sum + (r.pace_monthly_cents ?? 0), 0),
    );
    expect(est.total_expense_coverage_rate).not.toBeNull();
    expect(est.total_expense_coverage_tier).not.toBeNull();
    expect(est.monthly_surplus_pv_cents).not.toBeNull();

    await invoke<PensionEstimate>("estimate_pension", {
      input: { ...sampleInput(), birth_year_month: "1985-03", contributed_months: 180 },
    });
    const afterDraft = await invoke<PensionProfileSnapshot>("get_pension_profile");
    expect(afterDraft.profile?.birth_year_month).toBe(initial.profile!.birth_year_month);
    expect(afterDraft.profile?.version).toBe(initial.profile!.version);
    expect(changed()).toBe(0);
  });

  it("未建档空态返回 null，草稿试算不写库，显式保存后递增版本并发 ledger:changed", async () => {
    db().pension_profile = null;
    const changed = captureLedgerChanged();
    const initial = await invoke<PensionProfileSnapshot>("get_pension_profile");
    expect(initial.profile).toBeNull();
    expect(initial.recent_monthly_income_reference_cents).toBeGreaterThanOrEqual(0);
    expect(initial.recent_monthly_expense_reference_cents).toBeGreaterThanOrEqual(0);

    const est = await invoke<PensionEstimate>("estimate_pension", { input: sampleInput() });
    expect(est.basic_pension_nominal_cents).toBeGreaterThan(0);
    expect(est.basic_pension_pv_cents).toBeGreaterThan(0);
    expect((await invoke<PensionProfileSnapshot>("get_pension_profile")).profile).toBeNull();
    expect(changed()).toBe(0);

    const saved = await invoke<PensionProfile>("save_pension_profile", { input: sampleInput() });
    expect(saved.version).toBe(1);
    expect(changed()).toBe(1);

    const fetched = await invoke<PensionProfileSnapshot>("get_pension_profile");
    expect(fetched.profile).toMatchObject({ birth_year_month: "1990-06", version: 1 });

    const updated = await invoke<PensionProfile>("save_pension_profile", {
      input: { ...sampleInput(), employment_end_year_month: "2026-01" },
    });
    expect(updated.version).toBe(2);
    expect(updated.employment_end_year_month).toBe("2026-01");
    expect(updated.flexible_contribution_index).toBeNull();
    expect(changed()).toBe(2);
  });

  it("个人养老储蓄开关、PMT 摊领、0% 退化与退休年龄边界与域引擎一致", async () => {
    const disabledEst = await invoke<PensionEstimate>("estimate_pension", {
      input: {
        ...sampleInput(),
        personal_savings_enabled: false,
        personal_savings_manual_balance_cents: 50_000_000,
      },
    });
    expect(disabledEst.personal_savings_enabled).toBe(false);
    expect(disabledEst.personal_savings_monthly_nominal_cents).toBe(0);
    expect(disabledEst.total_monthly_nominal_cents).toBe(disabledEst.basic_pension_nominal_cents);

    const enabledEst = await invoke<PensionEstimate>("estimate_pension", {
      input: {
        ...sampleInput(),
        personal_savings_enabled: true,
        personal_savings_manual_balance_cents: 20_000_000,
        personal_savings_monthly_contribution_cents: 300_000,
        personal_savings_pre_return_rate: 0.05,
        post_retirement_return_rate: 0.02,
      },
    });
    expect(enabledEst.personal_savings_enabled).toBe(true);
    expect(enabledEst.personal_savings_monthly_nominal_cents).toBeGreaterThan(0);
    expect(enabledEst.total_monthly_nominal_cents).toBe(
      enabledEst.basic_pension_nominal_cents + enabledEst.personal_savings_monthly_nominal_cents,
    );
    expect(
      enabledEst.basic_pension_base_share +
        enabledEst.basic_pension_personal_share +
        enabledEst.personal_savings_share,
    ).toBeCloseTo(1, 5);

    const zeroPostEst = await invoke<PensionEstimate>("estimate_pension", {
      input: {
        ...sampleInput(),
        personal_savings_enabled: true,
        personal_savings_manual_balance_cents: 24_000_000,
        personal_savings_monthly_contribution_cents: 0,
        personal_savings_pre_return_rate: 0,
        post_retirement_return_rate: 0,
        inflation_rate: 0,
      },
    });
    expect(zeroPostEst.personal_savings_monthly_nominal_cents).toBe(
      Math.round(
        zeroPostEst.projected_personal_savings_cents / zeroPostEst.personal_savings_payout_months,
      ),
    );

    const boundaryEst = await invoke<PensionEstimate>("estimate_pension", {
      input: {
        ...sampleInput(),
        personal_savings_enabled: true,
        personal_savings_manual_balance_cents: 20_000_000,
        retirement_age_override: 65,
        life_expectancy_age: 65,
      },
    });
    expect(boundaryEst.life_expectancy_not_greater_than_retirement).toBe(true);
    expect(boundaryEst.personal_savings_payout_months).toBe(0);
    expect(boundaryEst.personal_savings_monthly_nominal_cents).toBe(0);
  });

  it("支持组合绑定多币种投资账户、缺价持仓计数、缺汇率报错与排除目标专属账户", async () => {
    const usdInvestId = await invoke<string>("create_account", {
      input: {
        name: "美股养老券商",
        type: "investment",
        currency_code: "USD",
        initial_balance_cents: 100_000,
      },
    });
    const baselineUnpriced = (
      await invoke<PensionEstimate>("estimate_pension", {
        input: {
          ...sampleInput(),
          personal_savings_enabled: true,
          personal_savings_source: "investable_assets",
        },
      })
    ).unpriced_holdings_count;
    db().holdings.push(
      {
        id: "test-hld-usd-priced",
        account_id: usdInvestId,
        instrument_id: "mock-inst-custom",
        quantity: 10,
        cost_basis_cents: 40_000,
        cost_currency_code: "USD",
        latest_price_cents: 5_000,
        latest_price_currency_code: "USD",
        latest_nav_date: null,
        market_value_cents: 50_000,
        unrealized_pnl_cents: 10_000,
        native_market_value_cents: 360_000,
        native_unrealized_pnl_cents: 72_000,
        updated_at: "2026-01-01T00:00:00Z",
      },
      {
        id: "test-hld-usd-unpriced",
        account_id: usdInvestId,
        instrument_id: "mock-inst-bond",
        quantity: 5,
        cost_basis_cents: 10_000,
        cost_currency_code: "USD",
        latest_price_cents: null,
        latest_price_currency_code: null,
        latest_nav_date: null,
        market_value_cents: null,
        unrealized_pnl_cents: null,
        native_market_value_cents: null,
        native_unrealized_pnl_cents: null,
        updated_at: "2026-01-01T00:00:00Z",
      },
    );

    const goalId = await invoke<string>("create_savings_goal", {
      input: { name: "养老目标", target_amount_cents: 1_000_000, deadline: null },
    });
    await invoke("update_savings_goal", {
      id: goalId,
      input: {
        name: "养老目标",
        target_amount_cents: 1_000_000,
        deadline: null,
        planned_monthly_cents: 120_000,
      },
    });
    const goals =
      await invoke<Array<{ goal: { id: string; account_id: string } }>>("savings_goal_progress");
    const goalAccId = goals.find((g) => g.goal.id === goalId)!.goal.account_id;

    await expect(
      invoke("estimate_pension", {
        input: {
          ...sampleInput(),
          personal_savings_enabled: true,
          personal_savings_source: "bound",
          bound_account_ids: [goalAccId],
        },
      }),
    ).rejects.toThrow();

    const boundEst = await invoke<PensionEstimate>("estimate_pension", {
      input: {
        ...sampleInput(),
        personal_savings_enabled: true,
        personal_savings_source: "bound",
        bound_account_ids: [usdInvestId],
        bound_goal_ids: [goalId],
      },
    });
    const rates = await invoke<ExchangeRate[]>("list_exchange_rates");
    const usdCny = rates.find((r) => r.base_code === "USD" && r.quote_code === "CNY");
    expect(usdCny).toBeTruthy();
    expect(boundEst.current_personal_savings_cents).toBe(
      Math.round(100_000 * usdCny!.rate) + Math.round(50_000 * usdCny!.rate),
    );
    expect(boundEst.unpriced_holdings_count).toBe(1);
    expect(boundEst.derived_bound_monthly_contribution_cents).toBe(120_000);
    expect(boundEst.effective_personal_savings_monthly_contribution_cents).toBe(120_000);

    const overriddenEst = await invoke<PensionEstimate>("estimate_pension", {
      input: {
        ...sampleInput(),
        personal_savings_enabled: true,
        personal_savings_source: "bound",
        bound_account_ids: [usdInvestId],
        bound_goal_ids: [goalId],
        monthly_contribution_override_cents: 250_000,
      },
    });
    expect(overriddenEst.derived_bound_monthly_contribution_cents).toBe(120_000);
    expect(overriddenEst.effective_personal_savings_monthly_contribution_cents).toBe(250_000);

    const jpyAccId = await invoke<string>("create_account", {
      input: {
        name: "日元账户",
        type: "cash",
        currency_code: "JPY",
        initial_balance_cents: 500_000,
      },
    });
    await expect(
      invoke("estimate_pension", {
        input: {
          ...sampleInput(),
          personal_savings_enabled: true,
          personal_savings_source: "bound",
          bound_account_ids: [jpyAccId],
        },
      }),
    ).rejects.toThrow(/JPY/);

    const hiddenAccId = await invoke<string>("create_account", {
      input: {
        name: "隐藏投资账户",
        type: "investment",
        currency_code: "CNY",
        initial_balance_cents: 0,
      },
    });
    db().accounts.find((a) => a.id === hiddenAccId)!.is_hidden = true;
    db().holdings.push({
      id: "test-hld-hidden-unpriced",
      account_id: hiddenAccId,
      instrument_id: "mock-inst-bond",
      quantity: 3,
      cost_basis_cents: 1_000,
      cost_currency_code: "CNY",
      latest_price_cents: null,
      latest_price_currency_code: null,
      latest_nav_date: null,
      market_value_cents: null,
      unrealized_pnl_cents: null,
      native_market_value_cents: null,
      native_unrealized_pnl_cents: null,
      updated_at: "2026-01-01T00:00:00Z",
    });

    const invEst = await invoke<PensionEstimate>("estimate_pension", {
      input: {
        ...sampleInput(),
        personal_savings_enabled: true,
        personal_savings_source: "investable_assets",
      },
    });
    expect(invEst.current_personal_savings_cents).toBeGreaterThan(0);
    expect(invEst.unpriced_holdings_count).toBe(baselineUnpriced + 1);
  });

  it("归档账户与目标照常计入并标记状态，软删项贡献清零并标记 deleted", async () => {
    const accA = await invoke<string>("create_account", {
      input: {
        name: "养老专户A",
        type: "cash",
        currency_code: "CNY",
        initial_balance_cents: 200_000,
      },
    });
    const accB = await invoke<string>("create_account", {
      input: { name: "养老专户B", type: "cash", currency_code: "CNY", initial_balance_cents: 0 },
    });
    const goalArchived = await invoke<string>("create_savings_goal", {
      input: { name: "已归档养老目标", target_amount_cents: 500_000, deadline: null },
    });
    const goalDeleted = await invoke<string>("create_savings_goal", {
      input: { name: "已删除养老目标", target_amount_cents: 500_000, deadline: null },
    });
    await invoke("archive_savings_goal", { id: goalArchived });
    await invoke("archive_account", { id: accA });
    await invoke("delete_account", { id: accB });
    await invoke("delete_savings_goal", { id: goalDeleted });

    const est = await invoke<PensionEstimate>("estimate_pension", {
      input: {
        ...sampleInput(),
        personal_savings_enabled: true,
        personal_savings_source: "bound",
        bound_account_ids: [accA, accB],
        bound_goal_ids: [goalArchived, goalDeleted],
      },
    });
    expect(est.current_personal_savings_cents).toBe(200_000);
    expect(est.bound_account_statuses).toEqual([
      { id: accA, name: "养老专户A", state: "archived", contribution_cny_cents: 200_000 },
      { id: accB, name: "养老专户B", state: "deleted", contribution_cny_cents: 0 },
    ]);
    expect(est.bound_goal_statuses).toEqual([
      {
        id: goalArchived,
        name: "已归档养老目标",
        state: "archived",
        contribution_cny_cents: 0,
      },
      {
        id: goalDeleted,
        name: "已删除养老目标",
        state: "deleted",
        contribution_cny_cents: 0,
      },
    ]);
  });

  it("交互流转：跨模块转账蓄水后重算同步提升个人养老储蓄与预估月领，基本养老金隔离不变", async () => {
    const profile = (await invoke<PensionProfileSnapshot>("get_pension_profile")).profile!;
    const input = profileToInput(profile);
    const before = await invoke<PensionEstimate>("estimate_pension", { input });

    await invoke("create_transaction", {
      input: {
        kind: "transfer",
        amount_cents: 200_000,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        to_account_id: "mock-acc-goal-emergency",
        date: "2026-01-14",
        note: "养老储蓄加仓",
      },
    });

    const after = await invoke<PensionEstimate>("estimate_pension", { input });
    expect(after.current_personal_savings_cents).toBe(
      before.current_personal_savings_cents + 200_000,
    );
    expect(after.personal_savings_monthly_nominal_cents).toBeGreaterThan(
      before.personal_savings_monthly_nominal_cents,
    );
    expect(after.total_monthly_nominal_cents).toBeGreaterThan(before.total_monthly_nominal_cents);
    expect(after.basic_pension_nominal_cents).toBe(before.basic_pension_nominal_cents);
  });

  it("三柱对比、双档支出覆盖率、养老缺口与缴费不足延缴参考分支", async () => {
    const gapEst = await invoke<PensionEstimate>("estimate_pension", {
      input: {
        ...sampleInput(),
        pre_retirement_monthly_expense_cents: 5_000_000,
      },
    });
    expect(gapEst.projected_pre_retirement_monthly_expense_nominal_cents).toBeGreaterThan(
      5_000_000,
    );
    expect(gapEst.basic_expense_coverage_rate).toBeGreaterThan(0);
    expect(gapEst.total_expense_coverage_rate).toBe(gapEst.basic_expense_coverage_rate);
    expect(gapEst.monthly_surplus_pv_cents).toBeLessThan(0);
    expect(gapEst.reserve_gap_pv_cents).toBeGreaterThan(0);
    expect(gapEst.reserve_gap_nominal_cents).toBeGreaterThan(gapEst.reserve_gap_pv_cents!);

    const insufficientEst = await invoke<PensionEstimate>("estimate_pension", {
      input: {
        ...sampleInput(),
        birth_year_month: "1968-01",
        contributed_months: 24,
        employment_end_year_month: "2026-01",
      },
    });
    expect(insufficientEst.insufficient_contribution_years).toBe(true);
    expect(insufficientEst.shortfall_months).toBeGreaterThan(0);
    expect(insufficientEst.basic_pension_nominal_cents).toBe(0);
    expect(insufficientEst.delayed_fulfillment).not.toBeNull();
    expect(insufficientEst.delayed_fulfillment!.basic_pension_nominal_cents).toBeGreaterThan(0);
  });

  it("停止就业后灵活就业续交按所选指数推演（与域引擎零增长手算一致）", async () => {
    const flexEst = await invoke<PensionEstimate>("estimate_pension", {
      input: {
        ...sampleInput(),
        birth_year_month: "1980-01",
        retirement_age_override: 60,
        contributed_months: 180,
        personal_account_balance_cents: 13_900_000,
        current_contribution_base_cents: 1_000_000,
        local_avg_wage_cents: 1_000_000,
        city_code: null,
        employment_end_year_month: "2026-01",
        flexible_contribution_index: 0.6,
        wage_growth_rate: 0,
        base_growth_rate: 0,
        account_interest_rate: 0,
        inflation_rate: 0,
      },
    });
    expect(flexEst.total_contributed_months_at_retirement).toBeGreaterThan(180);
    expect(flexEst.flexible_employment_monthly_cents_at_switch).toBe(120_000);

    const stoppedEst = await invoke<PensionEstimate>("estimate_pension", {
      input: {
        ...sampleInput(),
        birth_year_month: "1980-01",
        retirement_age_override: 60,
        contributed_months: 180,
        personal_account_balance_cents: 13_900_000,
        current_contribution_base_cents: 1_000_000,
        local_avg_wage_cents: 1_000_000,
        city_code: null,
        employment_end_year_month: "2026-01",
        wage_growth_rate: 0,
        base_growth_rate: 0,
        account_interest_rate: 0,
        inflation_rate: 0,
      },
    });
    expect(stoppedEst.total_contributed_months_at_retirement).toBe(180);
    expect(stoppedEst.projected_personal_account_cents).toBe(13_900_000);
    expect(stoppedEst.flexible_employment_monthly_cents_at_switch).toBeNull();
    expect(flexEst.projected_personal_account_cents).toBeGreaterThan(
      stoppedEst.projected_personal_account_cents,
    );
    expect(flexEst.total_contributed_months_at_retirement).toBeGreaterThan(
      stoppedEst.total_contributed_months_at_retirement,
    );
  });
});
