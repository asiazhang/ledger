import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { NMessageProvider, NSelect } from "naive-ui";
import { h } from "vue";
import { wireInvokeSeam, mockInvoke } from "@ledger/test-support/invoke-mock";
import { findButtonByTestId, findBodyButtonByTestId } from "@ledger/test-support/dom";
import { resetFakeMedia, setFakeMedia } from "@ledger/test-support/media-mock";
import { closeTopOverlay } from "@ledger/ui-kit/overlayRegistry";
import { applyLocale } from "@ledger/i18n";
import { formatAmount } from "@ledger/money";
import { refCurrencies } from "@ledger/test-support/reference-stubs";
import { useReferenceStore } from "@/stores/reference";
import PensionView from "@/views/PensionView.vue";
import PensionMethodologyModal from "@/pension/PensionMethodologyModal.vue";
import {
  makeAccount,
  makePensionEstimate,
  makePensionProfile,
  makePensionProfileSnapshot,
  makeSavingsGoal,
  makeSavingsGoalProgress,
} from "./factories";
import type { PensionEstimate, PensionProfile, PensionProfileInput } from "@ledger/types";

const pushMock = vi.fn();
vi.mock("vue-router", () => ({
  useRouter: () => ({ push: pushMock }),
}));

const cny = refCurrencies[0];

function mountView() {
  return mount(NMessageProvider, {
    slots: { default: () => h(PensionView) },
  });
}

async function setInput(wrapper: ReturnType<typeof mount>, testid: string, value: string) {
  const input = wrapper.find(`[data-testid="${testid}"] input`);
  await input.setValue(value);
  await input.trigger("input");
}

function commandCalls(name: string) {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === name);
}

describe("PensionView 养老规划工作台（issue #2216 / ADR-0146）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    pushMock.mockReset();
    resetFakeMedia();
  });

  afterEach(async () => {
    vi.useRealTimers();
    resetFakeMedia();
    await applyLocale("zh-CN");
  });

  it("未建档空态：展示电子社保卡 6 项准备清单与估算免责，不预填虚拟档案、不触发试算或保存", async () => {
    wireInvokeSeam({
      defaults: { get_pension_profile: makePensionProfileSnapshot() },
    });
    const wrapper = mountView();
    await flushPromises();

    expect(commandCalls("get_pension_profile")).toHaveLength(1);
    expect(commandCalls("estimate_pension")).toHaveLength(0);
    expect(commandCalls("save_pension_profile")).toHaveLength(0);

    const emptyCard = wrapper.find('[data-testid="pension-empty-guide"]');
    expect(emptyCard.exists()).toBe(true);
    expect(emptyCard.text()).toContain("出生年月");
    expect(emptyCard.text()).toContain("个人账户当前储存额");
    expect(emptyCard.text()).toContain("当地当前社平工资");
    expect(emptyCard.text()).toContain("仅作参考估算");
    expect(emptyCard.text()).toContain("绝不计入账本净资产");
  });

  it("点击开始后输入完整参数仅触发只读 estimate_pension 预览，不触发 save_pension_profile", async () => {
    const estimate = makePensionEstimate();
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot(),
        estimate_pension: estimate,
      },
    });
    await useReferenceStore().refresh();
    const wrapper = mountView();
    await flushPromises();

    await findButtonByTestId(wrapper, "pension-start-setup")!.trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-testid="pension-empty-guide"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="pension-incomplete-hint"]').exists()).toBe(true);
    expect(commandCalls("estimate_pension")).toHaveLength(0);

    await setInput(wrapper, "pension-birth-ym", "1990-06");
    await setInput(wrapper, "pension-contributed-years", "10");
    await setInput(wrapper, "pension-account-balance", "100000");
    await setInput(wrapper, "pension-contribution-base", "10000");
    await setInput(wrapper, "pension-local-avg-wage", "10000");

    vi.advanceTimersByTime(200);
    await flushPromises();

    expect(commandCalls("estimate_pension")).toHaveLength(1);
    expect(commandCalls("save_pension_profile")).toHaveLength(0);
    expect(wrapper.find('[data-testid="pension-nominal-hero"]').text()).toContain(
      formatAmount(estimate.basic_pension_nominal_cents, cny),
    );
    expect(wrapper.find('[data-testid="pension-pv-hero"]').text()).toContain(
      formatAmount(estimate.basic_pension_pv_cents, cny),
    );
    expect(wrapper.find('[data-testid="pension-leg-base"]').text()).toContain(
      formatAmount(estimate.basic_pension_base_nominal_cents, cny),
    );
    expect(wrapper.find('[data-testid="pension-leg-personal"]').text()).toContain(
      formatAmount(estimate.basic_pension_personal_nominal_cents, cny),
    );
  });

  it("显式保存档案落库；修改草稿后点击还原恢复已保存参数且不写库", async () => {
    let stored: PensionProfile | null = null;
    wireInvokeSeam({
      overrides: {
        get_pension_profile: () => Promise.resolve(makePensionProfileSnapshot({ profile: stored })),
        estimate_pension: () => Promise.resolve(makePensionEstimate()),
        save_pension_profile: (args) => {
          const { input } = args as { input: PensionProfileInput };
          stored = makePensionProfile({
            ...input,
            version: (stored?.version ?? 0) + 1,
          });
          return Promise.resolve(stored);
        },
      },
    });

    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "pension-start-setup")!.trigger("click");
    await flushPromises();

    await setInput(wrapper, "pension-birth-ym", "1990-06");
    await setInput(wrapper, "pension-contributed-years", "10");
    await setInput(wrapper, "pension-account-balance", "100000");
    await setInput(wrapper, "pension-contribution-base", "10000");
    await setInput(wrapper, "pension-local-avg-wage", "10000");
    vi.advanceTimersByTime(200);
    await flushPromises();

    await findButtonByTestId(wrapper, "pension-save")!.trigger("click");
    await flushPromises();
    const estimateCallsAfterSave = commandCalls("estimate_pension").length;
    vi.advanceTimersByTime(200);
    await flushPromises();
    expect(commandCalls("estimate_pension")).toHaveLength(estimateCallsAfterSave);

    expect(commandCalls("save_pension_profile")).toHaveLength(1);
    expect(stored).not.toBeNull();
    expect(stored!.personal_account_balance_cents).toBe(10_000_000);
    expect(wrapper.find('[data-testid="pension-draft-status"]').text()).toContain("已同步");

    await setInput(wrapper, "pension-contributed-years", "15");
    vi.advanceTimersByTime(200);
    await flushPromises();
    expect(wrapper.find('[data-testid="pension-draft-status"]').text()).toContain("未保存修改");

    await findButtonByTestId(wrapper, "pension-revert")!.trigger("click");
    await flushPromises();
    const estimateCallsAfterRevert = commandCalls("estimate_pension").length;
    vi.advanceTimersByTime(200);
    await flushPromises();
    expect(commandCalls("estimate_pension")).toHaveLength(estimateCallsAfterRevert);

    expect(commandCalls("save_pension_profile")).toHaveLength(1);
    expect(
      (wrapper.find('[data-testid="pension-contributed-years"] input').element as HTMLInputElement)
        .value,
    ).toBe("10");
    expect(wrapper.find('[data-testid="pension-draft-status"]').text()).toContain("已同步");
  });

  it("缴费年限不足与已达退休年龄边界渲染对应警示与延缴参考", async () => {
    const profile = makePensionProfile({ continue_contributing: false, contributed_years: 12 });
    const shortfallEst: PensionEstimate = makePensionEstimate({
      already_retired: true,
      months_to_retirement: 0,
      basic_pension_base_nominal_cents: 0,
      basic_pension_personal_nominal_cents: 0,
      basic_pension_nominal_cents: 0,
      basic_pension_base_pv_cents: 0,
      basic_pension_personal_pv_cents: 0,
      basic_pension_pv_cents: 0,
      total_monthly_nominal_cents: 0,
      total_monthly_pv_cents: 0,
      insufficient_contribution_years: true,
      shortfall_years: 8,
      delayed_fulfillment: {
        shortfall_years: 8,
        delayed_retirement_year_month: "2061-06",
        delayed_retirement_age_years: 71,
        delayed_retirement_age_months: 0,
        divisor_months: 56,
        basic_pension_nominal_cents: 350_000,
        basic_pension_pv_cents: 210_000,
      },
    });

    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile }),
        estimate_pension: shortfallEst,
      },
    });
    await useReferenceStore().refresh();

    const wrapper = mountView();
    await flushPromises();

    const shortfallAlert = wrapper.find('[data-testid="pension-shortfall-alert"]');
    expect(shortfallAlert.exists()).toBe(true);
    expect(shortfallAlert.text()).toContain("8");
    expect(shortfallAlert.text()).toContain("2061-06");
    expect(shortfallAlert.text()).toContain(formatAmount(350_000, cny));
    expect(wrapper.find('[data-testid="pension-already-retired-alert"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-nominal-hero"]').text()).toContain(
      formatAmount(0, cny),
    );
  });

  it("英文界面：空态引导、个人养老储蓄与三段式结果切换为英文", async () => {
    await applyLocale("en-US");
    wireInvokeSeam({
      defaults: { get_pension_profile: makePensionProfileSnapshot() },
    });
    const wrapper = mountView();
    await flushPromises();

    expect(wrapper.text()).toContain("Set Up Your Pension Profile");
    expect(wrapper.text()).toContain("Estimate only:");
    expect(wrapper.text()).toContain("Start Setup");

    await applyLocale("zh-CN");
    const profile = makePensionProfile({ personal_savings_enabled: true });
    const est = makePensionEstimate({ personal_savings_enabled: true });
    await applyLocale("en-US");
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile }),
        estimate_pension: est,
      },
    });
    const workbenchWrapper = mountView();
    await flushPromises();

    expect(workbenchWrapper.text()).toContain("Personal Retirement Savings");
    expect(workbenchWrapper.text()).toContain("1. Past Accumulation");
    expect(workbenchWrapper.text()).toContain("2. Projected Accumulation at Retirement");
    expect(workbenchWrapper.text()).toContain("3. Post-Retirement Life");
  });

  it("开启个人养老储蓄并调整预期寿命与退休后收益：实时试算三段式与三项拆解占比", async () => {
    const basicEst = makePensionEstimate();
    const withSavingsEst = makePensionEstimate({
      personal_savings_enabled: true,
      life_expectancy_age: 88,
      personal_savings_payout_months: 300,
      current_personal_savings_cents: 20_000_000,
      projected_personal_savings_cents: 90_000_000,
      personal_savings_monthly_nominal_cents: 400_000,
      personal_savings_monthly_pv_cents: 205_000,
      total_monthly_nominal_cents: 2_480_473,
      total_monthly_pv_cents: 1_272_707,
      basic_pension_base_share: 1_054_832 / 2_480_473,
      basic_pension_personal_share: 1_025_641 / 2_480_473,
      personal_savings_share: 400_000 / 2_480_473,
    });
    wireInvokeSeam({
      overrides: {
        get_pension_profile: () =>
          Promise.resolve(makePensionProfileSnapshot({ profile: makePensionProfile() })),
        estimate_pension: (args) => {
          const { input } = args as { input: PensionProfileInput };
          return Promise.resolve(input.personal_savings_enabled ? withSavingsEst : basicEst);
        },
      },
    });
    await useReferenceStore().refresh();
    const wrapper = mountView();
    await flushPromises();

    expect(wrapper.find('[data-testid="pension-leg-savings"]').exists()).toBe(false);

    await wrapper.find('[data-testid="pension-personal-savings-switch"]').trigger("click");
    await flushPromises();

    await setInput(wrapper, "pension-savings-balance", "200000");
    await setInput(wrapper, "pension-savings-monthly", "3000");
    await setInput(wrapper, "pension-savings-pre-return", "6");

    await wrapper.find(".n-collapse-item__header-main").trigger("click");
    await flushPromises();
    await setInput(wrapper, "pension-life-expectancy", "88");
    await setInput(wrapper, "pension-post-return", "1.5");

    vi.advanceTimersByTime(200);
    await flushPromises();

    const lastCall = commandCalls("estimate_pension").at(-1)?.[1] as {
      input: PensionProfileInput;
    };
    expect(lastCall.input).toMatchObject({
      personal_savings_enabled: true,
      personal_savings_manual_balance_cents: 20_000_000,
      personal_savings_monthly_contribution_cents: 300_000,
      personal_savings_pre_return_rate: 0.06,
      life_expectancy_age: 88,
      post_retirement_return_rate: 0.015,
    });

    expect(wrapper.find('[data-testid="pension-stage-past"]').text()).toContain("过去积累");
    expect(wrapper.find('[data-testid="pension-stage-past"]').text()).toContain(
      formatAmount(20_000_000, cny),
    );
    expect(wrapper.find('[data-testid="pension-stage-retirement"]').text()).toContain(
      formatAmount(90_000_000, cny),
    );
    expect(wrapper.find('[data-testid="pension-nominal-hero"]').text()).toContain(
      formatAmount(2_480_473, cny),
    );
    expect(wrapper.find('[data-testid="pension-pv-hero"]').text()).toContain(
      formatAmount(1_272_707, cny),
    );
    const savingsLeg = wrapper.find('[data-testid="pension-leg-savings"]');
    expect(savingsLeg.exists()).toBe(true);
    expect(savingsLeg.text()).toContain(formatAmount(400_000, cny));
    expect(savingsLeg.text()).toContain("16.1%");
  });

  it("关闭个人养老储蓄开关即时回落仅基本养老金，重新开启保留草稿参数", async () => {
    const basicEst = makePensionEstimate();
    const withSavingsEst = makePensionEstimate({
      personal_savings_enabled: true,
      personal_savings_monthly_nominal_cents: 300_000,
      personal_savings_monthly_pv_cents: 150_000,
      total_monthly_nominal_cents: 2_380_473,
      total_monthly_pv_cents: 1_217_707,
      basic_pension_base_share: 1_054_832 / 2_380_473,
      basic_pension_personal_share: 1_025_641 / 2_380_473,
      personal_savings_share: 300_000 / 2_380_473,
    });
    wireInvokeSeam({
      overrides: {
        get_pension_profile: () =>
          Promise.resolve(makePensionProfileSnapshot({ profile: makePensionProfile() })),
        estimate_pension: (args) => {
          const { input } = args as { input: PensionProfileInput };
          return Promise.resolve(input.personal_savings_enabled ? withSavingsEst : basicEst);
        },
      },
    });
    await useReferenceStore().refresh();
    const wrapper = mountView();
    await flushPromises();

    await wrapper.find('[data-testid="pension-personal-savings-switch"]').trigger("click");
    await flushPromises();
    await setInput(wrapper, "pension-savings-balance", "180000");
    await setInput(wrapper, "pension-savings-monthly", "2500");
    vi.advanceTimersByTime(200);
    await flushPromises();

    expect(wrapper.find('[data-testid="pension-leg-savings"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-nominal-hero"]').text()).toContain(
      formatAmount(2_380_473, cny),
    );

    await wrapper.find('[data-testid="pension-personal-savings-switch"]').trigger("click");
    vi.advanceTimersByTime(200);
    await flushPromises();

    expect(wrapper.find('[data-testid="pension-leg-savings"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="pension-nominal-hero"]').text()).toContain(
      formatAmount(basicEst.basic_pension_nominal_cents, cny),
    );

    await wrapper.find('[data-testid="pension-personal-savings-switch"]').trigger("click");
    vi.advanceTimersByTime(200);
    await flushPromises();

    const reopenedCall = commandCalls("estimate_pension").at(-1)?.[1] as {
      input: PensionProfileInput;
    };
    expect(reopenedCall.input.personal_savings_enabled).toBe(true);
    expect(reopenedCall.input.personal_savings_manual_balance_cents).toBe(18_000_000);
    expect(reopenedCall.input.personal_savings_monthly_contribution_cents).toBe(250_000);
    expect(wrapper.find('[data-testid="pension-leg-savings"]').exists()).toBe(true);
  });

  it("退休年龄不小于预期寿命时渲染明确边界提示并引导调高预期寿命", async () => {
    const profile = makePensionProfile({
      personal_savings_enabled: true,
      life_expectancy_age: 63,
    });
    const boundaryEst = makePensionEstimate({
      personal_savings_enabled: true,
      life_expectancy_age: 63,
      personal_savings_payout_months: 0,
      life_expectancy_not_greater_than_retirement: true,
      personal_savings_monthly_nominal_cents: 0,
      personal_savings_monthly_pv_cents: 0,
    });
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile }),
        estimate_pension: boundaryEst,
      },
    });
    const wrapper = mountView();
    await flushPromises();

    const alert = wrapper.find('[data-testid="pension-life-expectancy-alert"]');
    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain("63");
    expect(alert.text()).toContain("调高预期寿命");
  });

  it("保存与还原完整保留个人养老储蓄与预期寿命参数", async () => {
    let stored: PensionProfile | null = makePensionProfile({
      personal_savings_enabled: true,
      personal_savings_manual_balance_cents: 10_000_000,
      personal_savings_monthly_contribution_cents: 100_000,
      life_expectancy_age: 86,
      post_retirement_return_rate: 0.025,
    });
    wireInvokeSeam({
      overrides: {
        get_pension_profile: () => Promise.resolve(makePensionProfileSnapshot({ profile: stored })),
        estimate_pension: () =>
          Promise.resolve(makePensionEstimate({ personal_savings_enabled: true })),
        save_pension_profile: (args) => {
          const { input } = args as { input: PensionProfileInput };
          stored = makePensionProfile({ ...input, version: (stored?.version ?? 0) + 1 });
          return Promise.resolve(stored);
        },
      },
    });
    const wrapper = mountView();
    await flushPromises();

    await setInput(wrapper, "pension-savings-balance", "250000");
    vi.advanceTimersByTime(200);
    await flushPromises();
    expect(wrapper.find('[data-testid="pension-draft-status"]').text()).toContain("未保存修改");

    await findButtonByTestId(wrapper, "pension-revert")!.trigger("click");
    await flushPromises();
    expect(
      (wrapper.find('[data-testid="pension-savings-balance"] input').element as HTMLInputElement)
        .value,
    ).toBe("100000");
    expect(wrapper.find('[data-testid="pension-draft-status"]').text()).toContain("已同步");

    await setInput(wrapper, "pension-savings-balance", "300000");
    vi.advanceTimersByTime(200);
    await flushPromises();
    await findButtonByTestId(wrapper, "pension-save")!.trigger("click");
    await flushPromises();
    expect(stored!.personal_savings_manual_balance_cents).toBe(30_000_000);
    expect(stored!.life_expectancy_age).toBe(86);
  });

  it("年度预算折月一键抄入：单次填充目标月开支并触发试算，不反向修改预算", async () => {
    const profile = makePensionProfile();
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({
          profile,
          annual_budget_monthly_reference_cents: 500_000,
        }),
        estimate_pension: makePensionEstimate(),
      },
    });
    await useReferenceStore().refresh();
    const wrapper = mountView();
    await flushPromises();

    const btn = findButtonByTestId(wrapper, "pension-use-budget-ref")!;
    expect(btn.text()).toContain("5000");
    await btn.trigger("click");
    vi.advanceTimersByTime(200);
    await flushPromises();

    expect(
      (wrapper.find('[data-testid="pension-target-expense"] input').element as HTMLInputElement)
        .value,
    ).toBe("5000");
    const lastEstCall = commandCalls("estimate_pension").at(-1)?.[1] as {
      input: PensionProfileInput;
    };
    expect(lastEstCall.input.target_monthly_expense_cents).toBe(500_000);
    expect(commandCalls("create_budget")).toHaveLength(0);
    expect(commandCalls("update_budget")).toHaveLength(0);
    expect(commandCalls("delete_budget")).toHaveLength(0);
  });

  it("三柱对比与双档替代率：未填月收入时替代率缺席，填收入后展示双档跃迁", async () => {
    const profile = makePensionProfile();
    const noIncomeEst = makePensionEstimate();
    wireInvokeSeam({
      overrides: {
        get_pension_profile: () => Promise.resolve(makePensionProfileSnapshot({ profile })),
        estimate_pension: (args) => {
          const { input } = args as { input: PensionProfileInput };
          if (!input.pre_retirement_monthly_income_cents) {
            return Promise.resolve(noIncomeEst);
          }
          return Promise.resolve(
            makePensionEstimate({
              personal_savings_enabled: true,
              personal_savings_monthly_nominal_cents: 1_500_000,
              total_monthly_nominal_cents: 3_580_473,
              projected_pre_retirement_monthly_income_nominal_cents: 4_500_000,
              basic_replacement_rate: 0.4623,
              total_replacement_rate: 0.7956,
              basic_replacement_tier: "tight",
              total_replacement_tier: "comfortable",
            }),
          );
        },
      },
    });
    const wrapper = mountView();
    await flushPromises();

    expect(wrapper.find('[data-testid="pension-compare-post-pension"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-compare-local-wage"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-compare-pre-income"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="pension-replacement-card"]').exists()).toBe(false);

    await setInput(wrapper, "pension-pre-income", "15000");
    vi.advanceTimersByTime(200);
    await flushPromises();

    expect(wrapper.find('[data-testid="pension-compare-pre-income"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-replacement-card"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-replacement-basic"]').text()).toContain("46.2%");
    expect(wrapper.find('[data-testid="pension-replacement-basic"]').text()).toContain("开支缩减");
    expect(wrapper.find('[data-testid="pension-replacement-total"]').text()).toContain("79.6%");
    expect(wrapper.find('[data-testid="pension-replacement-total"]').text()).toContain("开支宽裕");
  });

  it("养老缺口提示与单向跳转攒钱：点击跳转携带建议目标且不自动创建储蓄目标", async () => {
    const profile = makePensionProfile({ target_monthly_expense_cents: 1_500_000 });
    const gapEst = makePensionEstimate({
      target_monthly_expense_pv_cents: 1_500_000,
      monthly_surplus_pv_cents: -432_293,
      reserve_gap_pv_cents: 90_000_000,
      reserve_gap_nominal_cents: 180_000_000,
    });
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile }),
        estimate_pension: gapEst,
      },
    });
    await useReferenceStore().refresh();
    const wrapper = mountView();
    await flushPromises();

    const gapAlert = wrapper.find('[data-testid="pension-gap-shortfall"]');
    expect(gapAlert.exists()).toBe(true);
    expect(gapAlert.text()).toContain(formatAmount(432_293, cny));
    expect(gapAlert.text()).toContain(formatAmount(90_000_000, cny));

    await findButtonByTestId(wrapper, "pension-go-savings-goal")!.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({
      name: "savingsGoals",
      query: {
        create: "1",
        name: "养老储备缺口补充",
        targetCents: "90000000",
      },
    });
    expect(commandCalls("create_savings_goal")).toHaveLength(0);
    expect(commandCalls("update_savings_goal")).toHaveLength(0);
  });

  it("了解计算方式弹层：接入 Overlay Suppression，支持 ESC/closeTopOverlay 与显式关闭，明示不支持项", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile: makePensionProfile() }),
        estimate_pension: makePensionEstimate(),
      },
    });
    const wrapper = mountView();
    await flushPromises();

    await findButtonByTestId(wrapper, "pension-methodology-btn")!.trigger("click");
    await flushPromises();

    const modal = wrapper.findComponent(PensionMethodologyModal);
    expect(modal.props("show")).toBe(true);
    const unsupported = document.body.querySelector(
      '[data-testid="pension-methodology-unsupported"]',
    );
    expect(unsupported).not.toBeNull();
    expect(unsupported!.textContent).toContain("企业年金");
    expect(unsupported!.textContent).toContain("城乡居民");
    expect(unsupported!.textContent).toContain("过渡性养老金");
    expect(unsupported!.textContent).toContain("蒙特卡洛");

    expect(closeTopOverlay()).toBe(true);
    await flushPromises();
    expect(modal.props("show")).toBe(false);
    expect(closeTopOverlay()).toBe(false);

    await findButtonByTestId(wrapper, "pension-methodology-btn")!.trigger("click");
    await flushPromises();
    expect(modal.props("show")).toBe(true);
    await findBodyButtonByTestId("pension-methodology-close")!.trigger("click");
    await flushPromises();
    expect(modal.props("show")).toBe(false);
    expect(closeTopOverlay()).toBe(false);
  });

  it("窗口分级换档：<840dp 移动档切换上下堆叠布局并附带触控目标类，≥840dp 恢复桌面分栏", async () => {
    setFakeMedia({ width: 1200 });
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile: makePensionProfile() }),
        estimate_pension: makePensionEstimate(),
      },
    });
    const wrapper = mountView();
    await flushPromises();

    expect(findButtonByTestId(wrapper, "pension-save")!.classes()).not.toContain("touch-hit-area");

    setFakeMedia({ width: 600 });
    await flushPromises();
    expect(findButtonByTestId(wrapper, "pension-save")!.classes()).toContain("touch-hit-area");
    expect(findButtonByTestId(wrapper, "pension-methodology-btn")!.classes()).toContain(
      "touch-hit-area",
    );
  });

  it("三互斥来源切换、排除目标专属账户候选项、归档/软删提示与缺价持仓提示", async () => {
    const regularAcc = makeAccount({ id: "acc-regular", name: "个人养老金专户", type: "cash" });
    const goalAcc = makeAccount({ id: "acc-goal-1", name: "目标专属户", type: "cash" });
    const goalProg = makeSavingsGoalProgress({
      goal: makeSavingsGoal({ id: "goal-1", name: "养老目标", account_id: "acc-goal-1" }),
      saved_cents: 500_000,
      pace_monthly_cents: 100_000,
    });

    const profile = makePensionProfile({
      personal_savings_enabled: true,
      personal_savings_source: "bound",
      bound_account_ids: ["acc-regular"],
      bound_goal_ids: ["goal-1"],
    });
    const boundEst = makePensionEstimate({
      personal_savings_enabled: true,
      personal_savings_source: "bound",
      current_personal_savings_cents: 800_000,
      derived_bound_monthly_contribution_cents: 100_000,
      effective_personal_savings_monthly_contribution_cents: 100_000,
      unpriced_holdings_count: 2,
      bound_account_statuses: [
        {
          id: "acc-regular",
          name: "已归档专户",
          state: "archived",
          contribution_cny_cents: 300_000,
        },
        { id: "acc-gone", name: "已删券商户", state: "deleted", contribution_cny_cents: 0 },
      ],
      bound_goal_statuses: [
        { id: "goal-1", name: "养老目标", state: "active", contribution_cny_cents: 500_000 },
      ],
    });

    wireInvokeSeam({
      overrides: {
        get_pension_profile: makePensionProfileSnapshot({ profile }),
        list_accounts: [regularAcc, goalAcc],
        savings_goal_progress: [goalProg],
        estimate_pension: boundEst,
      },
    });
    const wrapper = mountView();
    await flushPromises();

    const accountSelect = wrapper
      .findComponent('[data-testid="pension-bound-accounts"]')
      .findComponent(NSelect);
    const options = accountSelect.props("options") as Array<{ label: string; value: string }>;
    expect(options.map((o) => o.value)).toEqual(["acc-regular"]);

    expect(wrapper.find('[data-testid="pension-bound-archived-hint"]').text()).toContain(
      "已归档专户",
    );
    expect(wrapper.find('[data-testid="pension-bound-deleted-alert"]').text()).toContain(
      "已删券商户",
    );
    expect(wrapper.find('[data-testid="pension-unpriced-holdings-alert"]').text()).toContain("2");

    await setInput(wrapper, "pension-savings-monthly-override", "2500");
    vi.advanceTimersByTime(200);
    await flushPromises();
    const lastOverrideCall = commandCalls("estimate_pension").at(-1)?.[1] as {
      input: PensionProfileInput;
    };
    expect(lastOverrideCall.input.monthly_contribution_override_cents).toBe(250_000);

    await wrapper.find('[data-testid="pension-savings-source-investable_assets"] input').setValue();
    vi.advanceTimersByTime(200);
    await flushPromises();
    const lastInvCall = commandCalls("estimate_pension").at(-1)?.[1] as {
      input: PensionProfileInput;
    };
    expect(lastInvCall.input.personal_savings_source).toBe("investable_assets");
    expect(wrapper.find('[data-testid="pension-investable-assets-hint"]').exists()).toBe(true);
  });
});
