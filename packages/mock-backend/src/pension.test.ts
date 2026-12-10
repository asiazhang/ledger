import { beforeEach, describe, expect, it } from "vitest";
import type {
  PensionEstimate,
  PensionProfile,
  PensionProfileInput,
  PensionProfileSnapshot,
} from "@ledger/types";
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

function sampleInput(): PensionProfileInput {
  return {
    birth_year_month: "1990-06",
    category: "male",
    contributed_years: 10,
    personal_account_balance_cents: 10_000_000,
    current_contribution_base_cents: 1_000_000,
    local_avg_wage_cents: 1_000_000,
    continue_contributing: true,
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
    pre_retirement_monthly_income_cents: null,
    target_monthly_expense_cents: null,
  };
}

describe("养老规划替身后端", () => {
  it("初始未建档返回 null，草稿试算不写库且不发信号", async () => {
    const changed = captureLedgerChanged();
    const initial = await invoke<PensionProfileSnapshot>("get_pension_profile");
    expect(initial.profile).toBeNull();
    expect(initial.annual_budget_monthly_reference_cents).toBeGreaterThanOrEqual(0);

    const est = await invoke<PensionEstimate>("estimate_pension", { input: sampleInput() });
    expect(est.basic_pension_nominal_cents).toBeGreaterThan(0);
    expect(est.basic_pension_pv_cents).toBeGreaterThan(0);
    expect((await invoke<PensionProfileSnapshot>("get_pension_profile")).profile).toBeNull();
    expect(changed()).toBe(0);
  });

  it("显式保存档案落库并递增版本，同时发射 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    const saved = await invoke<PensionProfile>("save_pension_profile", { input: sampleInput() });
    expect(saved.version).toBe(1);
    expect(changed()).toBe(1);

    const fetched = await invoke<PensionProfileSnapshot>("get_pension_profile");
    expect(fetched.profile).toMatchObject({ birth_year_month: "1990-06", version: 1 });

    const updated = await invoke<PensionProfile>("save_pension_profile", {
      input: { ...sampleInput(), continue_contributing: false },
    });
    expect(updated.version).toBe(2);
    expect(updated.continue_contributing).toBe(false);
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

  it("支持组合绑定多币种账户与攒钱目标、排除目标专属账户及全账可投资资产模式", async () => {
    const accId = await invoke<string>("create_account", {
      input: {
        name: "个人养老金专户",
        type: "cash",
        currency_code: "CNY",
        initial_balance_cents: 300_000,
      },
    });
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
        bound_account_ids: [accId],
        bound_goal_ids: [goalId],
      },
    });
    expect(boundEst.current_personal_savings_cents).toBe(300_000);
    expect(boundEst.derived_bound_monthly_contribution_cents).toBe(120_000);
    expect(boundEst.effective_personal_savings_monthly_contribution_cents).toBe(120_000);

    const invEst = await invoke<PensionEstimate>("estimate_pension", {
      input: {
        ...sampleInput(),
        personal_savings_enabled: true,
        personal_savings_source: "investable_assets",
      },
    });
    expect(invEst.current_personal_savings_cents).toBeGreaterThan(0);
  });
});
