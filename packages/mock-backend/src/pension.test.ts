import { beforeEach, describe, expect, it } from "vitest";
import type { PensionEstimate, PensionProfile, PensionProfileInput } from "@ledger/types";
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
  };
}

describe("养老规划替身后端", () => {
  it("初始未建档返回 null，草稿试算不写库且不发信号", async () => {
    const changed = captureLedgerChanged();
    expect(await invoke<PensionProfile | null>("get_pension_profile")).toBeNull();

    const est = await invoke<PensionEstimate>("estimate_pension", { input: sampleInput() });
    expect(est.basic_pension_nominal_cents).toBeGreaterThan(0);
    expect(est.basic_pension_pv_cents).toBeGreaterThan(0);
    expect(await invoke<PensionProfile | null>("get_pension_profile")).toBeNull();
    expect(changed()).toBe(0);
  });

  it("显式保存档案落库并递增版本，同时发射 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    const saved = await invoke<PensionProfile>("save_pension_profile", { input: sampleInput() });
    expect(saved.version).toBe(1);
    expect(changed()).toBe(1);

    const fetched = await invoke<PensionProfile | null>("get_pension_profile");
    expect(fetched).toMatchObject({ birth_year_month: "1990-06", version: 1 });

    const updated = await invoke<PensionProfile>("save_pension_profile", {
      input: { ...sampleInput(), continue_contributing: false },
    });
    expect(updated.version).toBe(2);
    expect(updated.continue_contributing).toBe(false);
    expect(changed()).toBe(2);
  });
});
