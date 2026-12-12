import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { NMessageProvider, NTooltip } from "naive-ui";
import AppPopover from "@ledger/ui-kit/AppPopover.vue";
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
import { makePensionEstimate, makePensionProfile, makePensionProfileSnapshot } from "./factories";
import type { PensionEstimate } from "@ledger/types";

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

function commandCalls(name: string) {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === name);
}

describe("PensionView 养老规划纯只读统计总览（ADR-0146）", () => {
  beforeEach(() => {
    pushMock.mockReset();
    resetFakeMedia();
  });

  afterEach(async () => {
    resetFakeMedia();
    await applyLocale("zh-CN");
  });

  it("未建档空态：展示电子社保卡 6 项准备清单与免责，点击开始配置跳向 /pension/setup", async () => {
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

    await findButtonByTestId(wrapper, "pension-start-setup")!.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "pensionSetup" });
  });

  it("已建档统计页：纯只读无表单输入与保存还原按钮，主示现值月领、拆解、三柱对比、替代率标尺、缺口与分列积累", async () => {
    const profile = makePensionProfile({
      personal_savings_enabled: true,
      pre_retirement_monthly_income_cents: 1_500_000,
      target_monthly_expense_cents: 1_500_000,
    });
    const estimate = makePensionEstimate({
      personal_savings_enabled: true,
      current_contributed_months: 120,
      current_personal_account_cents: 10_000_000,
      projected_personal_account_cents: 120_000_000,
      current_personal_savings_cents: 20_000_000,
      projected_personal_savings_cents: 90_000_000,
      personal_savings_monthly_nominal_cents: 400_000,
      personal_savings_monthly_pv_cents: 205_000,
      total_monthly_nominal_cents: 2_480_473,
      total_monthly_pv_cents: 1_272_707,
      basic_pension_base_share: 1_054_832 / 2_480_473,
      basic_pension_personal_share: 1_025_641 / 2_480_473,
      personal_savings_share: 400_000 / 2_480_473,
      projected_pre_retirement_monthly_income_nominal_cents: 4_500_000,
      basic_replacement_rate: 0.4623,
      total_replacement_rate: 0.5512,
      basic_replacement_tier: "tight",
      total_replacement_tier: "balanced",
      target_monthly_expense_pv_cents: 1_500_000,
      monthly_surplus_pv_cents: -227_293,
      reserve_gap_pv_cents: 50_000_000,
      reserve_gap_nominal_cents: 97_000_000,
    });
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile }),
        estimate_pension: estimate,
      },
    });
    await useReferenceStore().refresh();
    const wrapper = mountView();
    await flushPromises();

    expect(wrapper.findAll("input")).toHaveLength(0);
    expect(wrapper.find('[data-testid="pension-save"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="pension-revert"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="pension-draft-status"]').exists()).toBe(false);

    expect(wrapper.find('[data-testid="pension-pv-hero"]').text()).toContain(
      formatAmount(1_272_707, cny),
    );
    expect(wrapper.find('[data-testid="pension-nominal-hero"]').text()).toContain(
      formatAmount(2_480_473, cny),
    );
    expect(wrapper.find('[data-testid="pension-retirement-kpi"]').text()).toContain(
      estimate.schedule.effective_retirement_year_month,
    );
    expect(wrapper.find('[data-testid="pension-replacement-kpi"]').text()).toContain("55.1%");
    expect(wrapper.find('[data-testid="pension-balance-kpi"]').text()).toContain(
      formatAmount(227_293, cny),
    );

    expect(wrapper.find('[data-testid="pension-leg-base"]').text()).toContain(
      formatAmount(estimate.basic_pension_base_nominal_cents, cny),
    );
    expect(wrapper.find('[data-testid="pension-leg-personal"]').text()).toContain(
      formatAmount(estimate.basic_pension_personal_nominal_cents, cny),
    );
    expect(wrapper.find('[data-testid="pension-leg-savings"]').text()).toContain("16.1%");

    expect(wrapper.find('[data-testid="pension-compare-pre-income"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-compare-post-pension"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-compare-local-wage"]').exists()).toBe(true);

    expect(wrapper.find('[data-testid="pension-replacement-marker-basic"]').text()).toContain(
      "46.2%",
    );
    expect(wrapper.find('[data-testid="pension-replacement-marker-total"]').text()).toContain(
      "55.1%",
    );
    expect(wrapper.find('[data-testid="pension-replacement-basic"]').text()).toContain("开支缩减");
    expect(wrapper.find('[data-testid="pension-replacement-total"]').text()).toContain("基本平衡");

    expect(wrapper.find('[data-testid="pension-milestone-account"]').text()).toContain(
      formatAmount(10_000_000, cny),
    );
    expect(wrapper.find('[data-testid="pension-milestone-account"]').text()).toContain(
      formatAmount(120_000_000, cny),
    );
    expect(wrapper.find('[data-testid="pension-projected-savings"]').text()).toContain(
      formatAmount(20_000_000, cny),
    );
    expect(wrapper.find('[data-testid="pension-projected-savings"]').text()).toContain(
      formatAmount(90_000_000, cny),
    );

    await findButtonByTestId(wrapper, "pension-edit-config")!.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "pensionSetup" });

    await findButtonByTestId(wrapper, "pension-go-savings-goal")!.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({
      name: "savingsGoals",
      query: {
        create: "1",
        name: "养老储备缺口补充",
        targetCents: "50000000",
      },
    });
    expect(commandCalls("create_savings_goal")).toHaveLength(0);
    expect(commandCalls("update_savings_goal")).toHaveLength(0);
  });

  it("未填月收入或目标开支时，KPI 显示未设置并可直达向导第 3 步；折叠面板展开可见口径与配置摘要", async () => {
    const profile = makePensionProfile();
    const estimate = makePensionEstimate();
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile }),
        estimate_pension: estimate,
      },
    });
    const wrapper = mountView();
    await flushPromises();

    expect(wrapper.find('[data-testid="pension-replacement-kpi"]').text()).toContain("未设置");
    expect(wrapper.find('[data-testid="pension-balance-kpi"]').text()).toContain("未设置");
    expect(wrapper.find('[data-testid="pension-replacement-card"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="pension-gap-card"]').exists()).toBe(false);

    await findButtonByTestId(wrapper, "pension-setup-income-cta")!.trigger("click");
    expect(pushMock).toHaveBeenLastCalledWith({
      name: "pensionSetup",
      query: { step: "3" },
    });

    await findButtonByTestId(wrapper, "pension-setup-expense-cta")!.trigger("click");
    expect(pushMock).toHaveBeenLastCalledWith({
      name: "pensionSetup",
      query: { step: "3" },
    });

    await wrapper.find(".n-collapse-item__header-main").trigger("click");
    await flushPromises();
    const collapse = wrapper.find('[data-testid="pension-details-collapse"]');
    expect(collapse.text()).toContain("综合平均缴费指数");
    expect(collapse.text()).toContain("退休前继续缴费");
  });

  it("异常边界与数据健康横幅：缴费不足、已退休、预期寿命边界、绑定已删除/归档/缺价提示及直达修复", async () => {
    const profile = makePensionProfile({
      personal_savings_enabled: true,
      personal_savings_source: "bound",
      bound_account_ids: ["acc-regular"],
      life_expectancy_age: 63,
    });
    const alertEst: PensionEstimate = makePensionEstimate({
      already_retired: true,
      months_to_retirement: 0,
      insufficient_contribution_years: true,
      shortfall_months: 96,
      delayed_fulfillment: {
        shortfall_months: 96,
        delayed_retirement_year_month: "2061-06",
        delayed_retirement_age_years: 71,
        delayed_retirement_age_months: 0,
        divisor_months: 56,
        basic_pension_nominal_cents: 350_000,
        basic_pension_pv_cents: 210_000,
      },
      personal_savings_enabled: true,
      personal_savings_source: "bound",
      life_expectancy_age: 63,
      personal_savings_payout_months: 0,
      life_expectancy_not_greater_than_retirement: true,
      unpriced_holdings_count: 2,
      bound_account_statuses: [
        {
          id: "acc-regular",
          name: "已归档专户",
          state: "archived",
          contribution_cny_cents: 300_000,
        },
        {
          id: "acc-gone",
          name: "已删券商户",
          state: "deleted",
          contribution_cny_cents: 0,
        },
      ],
    });

    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile }),
        estimate_pension: alertEst,
      },
    });
    await useReferenceStore().refresh();
    const wrapper = mountView();
    await flushPromises();

    expect(wrapper.find('[data-testid="pension-shortfall-alert"]').text()).toContain("2061-06");
    expect(wrapper.find('[data-testid="pension-already-retired-alert"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-life-expectancy-alert"]').text()).toContain("63");
    expect(wrapper.find('[data-testid="pension-bound-deleted-alert"]').text()).toContain(
      "已删券商户",
    );
    expect(wrapper.find('[data-testid="pension-unpriced-holdings-alert"]').text()).toContain("2");
    expect(wrapper.find('[data-testid="pension-bound-archived-hint"]').text()).toContain(
      "已归档专户",
    );

    await findButtonByTestId(wrapper, "pension-fix-deleted-bindings")!.trigger("click");
    expect(pushMock).toHaveBeenLastCalledWith({
      name: "pensionSetup",
      query: { step: "2" },
    });

    await findButtonByTestId(wrapper, "pension-fix-life-expectancy")!.trigger("click");
    expect(pushMock).toHaveBeenLastCalledWith({
      name: "pensionSetup",
      query: { step: "3" },
    });
  });

  it("了解计算方式弹层：接入 Overlay Suppression，支持 ESC/closeTopOverlay 与显式关闭", async () => {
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

    expect(closeTopOverlay()).toBe(true);
    await flushPromises();
    expect(modal.props("show")).toBe(false);
    expect(closeTopOverlay()).toBe(false);

    await findButtonByTestId(wrapper, "pension-methodology-btn")!.trigger("click");
    await flushPromises();
    await findBodyButtonByTestId("pension-methodology-close")!.trigger("click");
    await flushPromises();
    expect(modal.props("show")).toBe(false);
  });

  it("窗口分级换档与英文界面：移动档附带触控类，en-US 正确切换统计文案", async () => {
    setFakeMedia({ width: 1200 });
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({
          profile: makePensionProfile({ personal_savings_enabled: true }),
        }),
        estimate_pension: makePensionEstimate({ personal_savings_enabled: true }),
      },
    });
    const wrapper = mountView();
    await flushPromises();

    expect(findButtonByTestId(wrapper, "pension-edit-config")!.classes()).not.toContain(
      "touch-hit-area",
    );

    setFakeMedia({ width: 600 });
    await flushPromises();
    expect(findButtonByTestId(wrapper, "pension-edit-config")!.classes()).toContain(
      "touch-hit-area",
    );
    expect(findButtonByTestId(wrapper, "pension-methodology-btn")!.classes()).toContain(
      "touch-hit-area",
    );

    await applyLocale("en-US");
    await flushPromises();
    expect(wrapper.text()).toContain("Edit Setup");
    expect(wrapper.text()).toContain("Est. Monthly Pension (Nominal)");
    expect(wrapper.text()).toContain("Current → At-Retirement Accumulation");
  });

  it("月领来源拆解提示：桌面端走 NTooltip，触控端走 AppPopover 点击展开", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({
          profile: makePensionProfile({ personal_savings_enabled: true }),
        }),
        estimate_pension: makePensionEstimate({ personal_savings_enabled: true }),
      },
    });
    const wrapper = mountView();
    await flushPromises();

    expect(wrapper.find('[data-testid="pension-leg-base-tip"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-leg-personal-tip"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-leg-savings-tip"]').exists()).toBe(true);
    expect(wrapper.findAllComponents(NTooltip)).toHaveLength(3);
    expect(wrapper.findAllComponents(AppPopover)).toHaveLength(0);
    expect(findButtonByTestId(wrapper, "pension-leg-base-tip")!.classes()).not.toContain(
      "touch-hit-area",
    );

    setFakeMedia({ hover: "none", pointer: "coarse" });
    await flushPromises();
    expect(wrapper.findAllComponents(NTooltip)).toHaveLength(0);
    expect(wrapper.findAllComponents(AppPopover)).toHaveLength(3);
    expect(findButtonByTestId(wrapper, "pension-leg-base-tip")!.classes()).toContain(
      "touch-hit-area",
    );

    await findButtonByTestId(wrapper, "pension-leg-base-tip")!.trigger("click");
    await flushPromises();
    expect(document.body.textContent).toContain("社会统筹基金");
  });
});
