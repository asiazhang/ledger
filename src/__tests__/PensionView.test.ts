import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { NMessageProvider } from "naive-ui";
import { clickTipText, hoverTipText } from "@ledger/test-support/tooltip";
import { h } from "vue";
import { wireInvokeSeam, mockInvoke } from "@ledger/test-support/invoke-mock";
import { findButtonByTestId, findBodyButtonByTestId } from "@ledger/test-support/dom";
import { resetFakeMedia, setFakeMedia } from "@ledger/test-support/media-mock";
import { closeTopOverlay } from "@ledger/ui-kit/overlayRegistry";
import { applyLocale } from "@ledger/i18n";
import { formatAmount } from "@ledger/money";
import { refCurrencies } from "@ledger/test-support/reference-stubs";
import { useReferenceStore } from "@/stores/reference";
import { useFeatureToggleStore } from "@/settings/feature-toggles";
import PensionView from "@/views/PensionView.vue";
import PensionMethodologyModal from "@/pension/PensionMethodologyModal.vue";
import { clearUnfinishedConfig, writeUnfinishedConfig } from "@/pension/unfinishedConfig";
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
    clearUnfinishedConfig();
    resetFakeMedia();
  });

  afterEach(async () => {
    clearUnfinishedConfig();
    resetFakeMedia();
    await applyLocale("zh-CN");
  });

  it("未建档空态：准备清单仅列 2 必填 + 1 可选（不含出生年月/性别/社平工资），含查询去向与估算减压提示，点击开始配置跳向配置向导", async () => {
    wireInvokeSeam({
      defaults: { get_pension_profile: makePensionProfileSnapshot() },
    });
    const wrapper = mountView();
    await flushPromises();

    expect(commandCalls("get_pension_profile")).toHaveLength(1);
    expect(commandCalls("estimate_pension")).toHaveLength(0);
    expect(commandCalls("save_pension_profile")).toHaveLength(0);

    const guide = wrapper.find('[data-testid="pension-empty-guide"]');
    expect(guide.exists()).toBe(true);
    expect(guide.text()).toContain("养老档案");
    expect(guide.text()).toContain("基本养老金试算");
    expect(guide.text()).toContain("个人养老储蓄");
    expect(guide.text()).toContain("支出覆盖率与养老缺口");

    const prepare = wrapper.find('[data-testid="pension-empty-prepare"]');
    expect(prepare.exists()).toBe(true);
    expect(prepare.text()).toContain("已累计缴费月数");
    expect(prepare.text()).toContain("个人账户当前余额");
    expect(prepare.text()).toContain("社保个人权益记录单中的个人账户储存额");
    expect(prepare.text()).toContain("历史平均缴费指数");
    expect(prepare.text()).toContain("必填");
    expect(prepare.text()).toContain("可选");
    expect(prepare.text()).not.toContain("出生年月");
    expect(prepare.text()).not.toContain("性别");
    expect(prepare.text()).not.toContain("当地当前社平工资");
    expect(prepare.text()).toContain("电子社保卡");
    expect(prepare.text()).toContain("参保缴费明细");
    expect(prepare.text()).toContain("大致估算");

    const footer = wrapper.find('[data-testid="pension-empty-footer-note"]');
    expect(footer.text()).toContain("仅作参考估算");
    expect(footer.text()).toContain("绝不计入账本净资产");

    await findButtonByTestId(wrapper, "pension-start-setup")!.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "pensionSetup" });
  });

  it("有未完成配置时空态主按钮变为继续未完成配置并跳配置向导", async () => {
    writeUnfinishedConfig({
      version: 1,
      savedAt: "2026-12-13T10:00:00.000Z",
      step: 2,
      fields: {
        birthYearMonth: "1990-06",
        category: "male",
        contributedMonths: 180,
        personalAccountYuan: null,
        currentBaseYuan: null,
        localAvgWageYuan: null,
        futurePath: "employed",
        employmentEndYearMonth: null,
        flexibleContributionIndex: null,
        retirementAgeOverride: null,
        wageGrowthPct: 4,
        baseGrowthPct: 4,
        accountInterestPct: 3,
        historicalAvgIndex: null,
        inflationPct: 2.5,
        lifeExpectancyAge: 85,
        postRetirementReturnPct: 2,
        personalSavingsEnabled: false,
        personalSavingsPreReturnPct: 5,
        boundGoalIds: [],
        monthlyContributionOverrideYuan: null,
        preRetirementMonthlyExpenseYuan: null,
      },
      baseAutoDerived: false,
      expenseAutoFilled: false,
    });
    wireInvokeSeam({
      defaults: { get_pension_profile: makePensionProfileSnapshot() },
    });
    const wrapper = mountView();
    await flushPromises();

    expect(wrapper.find('[data-testid="pension-start-setup"]').exists()).toBe(false);
    const resume = findButtonByTestId(wrapper, "pension-resume-setup");
    expect(resume?.text()).toContain("继续未完成配置");
    await resume!.trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "pensionSetup" });
  });

  it("未建档空态系统自动辅助：展示 4 项减负能力，账本无参考数据时不亮预填标签，有参考时点亮", async () => {
    wireInvokeSeam({
      defaults: { get_pension_profile: makePensionProfileSnapshot() },
    });
    const wrapper = mountView();
    await flushPromises();

    const auto = wrapper.find('[data-testid="pension-empty-auto"]');
    expect(auto.exists()).toBe(true);
    expect(auto.text()).toContain("主要省市");
    expect(auto.text()).toContain("当前月缴费基数");
    expect(auto.text()).toContain("工资条");
    expect(auto.text()).toContain("账本近 12 个月收支");
    expect(auto.text()).toContain("2025 渐进式延迟退休");
    expect(wrapper.find('[data-testid="pension-empty-ledger-prefill-tag"]').exists()).toBe(false);
  });

  it("未建档空态账本可预填：快照任一参考值大于 0 时在对应条目旁展示当前账本可自动预填标签", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({
          recent_monthly_income_reference_cents: 4_000_000,
        }),
      },
    });
    const wrapper = mountView();
    await flushPromises();

    const tag = wrapper.find('[data-testid="pension-empty-ledger-prefill-tag"]');
    expect(tag.exists()).toBe(true);
    expect(tag.text()).toContain("当前账本可自动预填");
  });

  it("未建档空态了解计算方式：未建档首页可打开既有弹层并经顶层关闭契约与关闭按钮关闭；移动档双按钮带触控类，en-US 文案切换", async () => {
    setFakeMedia({ width: 600 });
    wireInvokeSeam({
      defaults: { get_pension_profile: makePensionProfileSnapshot() },
    });
    const wrapper = mountView();
    await flushPromises();

    expect(findButtonByTestId(wrapper, "pension-start-setup")!.classes()).toContain(
      "touch-hit-area",
    );
    expect(findButtonByTestId(wrapper, "pension-empty-methodology-btn")!.classes()).toContain(
      "touch-hit-area",
    );

    await findButtonByTestId(wrapper, "pension-empty-methodology-btn")!.trigger("click");
    await flushPromises();
    const modal = wrapper.findComponent(PensionMethodologyModal);
    expect(modal.props("show")).toBe(true);
    expect(closeTopOverlay()).toBe(true);
    await flushPromises();
    expect(modal.props("show")).toBe(false);

    await findButtonByTestId(wrapper, "pension-empty-methodology-btn")!.trigger("click");
    await flushPromises();
    await findBodyButtonByTestId("pension-methodology-close")!.trigger("click");
    await flushPromises();
    expect(modal.props("show")).toBe(false);

    await applyLocale("en-US");
    await flushPromises();
    const guide = wrapper.find('[data-testid="pension-empty-guide"]');
    expect(guide.text()).toContain("Cumulative contribution months");
    expect(guide.text()).toContain("Current personal account balance");
    expect(guide.text()).toContain("Historical average contribution index");
    expect(guide.text()).toContain("We take care of these for you");
    expect(guide.text()).toContain("Start Setup");
    expect(guide.text()).toContain("How It Works");
  });

  it("覆盖率超 100% 时双标记按 150% 量程错层不重叠（#2302）", async () => {
    const profile = makePensionProfile({
      personal_savings_enabled: true,
      pre_retirement_monthly_expense_cents: 1_500_000,
    });
    const estimate = makePensionEstimate({
      personal_savings_enabled: true,
      basic_expense_coverage_rate: 1.2,
      total_expense_coverage_rate: 1.42,
      basic_expense_coverage_tier: "comfortable",
      total_expense_coverage_tier: "comfortable",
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
    const basic = wrapper.find('[data-testid="pension-coverage-marker-basic"]');
    const total = wrapper.find('[data-testid="pension-coverage-marker-total"]');
    expect(basic.text()).toContain("120%");
    expect(total.text()).toContain("142%");
    expect(basic.attributes("style")).toContain("80%");
    expect(total.attributes("style")).toContain("94.6");
    expect(basic.attributes("style")).not.toBe(total.attributes("style"));
  });

  it("已建档统计页：纯只读无表单输入与保存还原按钮，主示现值月领、拆解、三柱对比、支出覆盖率标尺、缺口与分列积累", async () => {
    const profile = makePensionProfile({
      personal_savings_enabled: true,
      pre_retirement_monthly_expense_cents: 1_500_000,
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
      projected_pre_retirement_monthly_expense_nominal_cents: 4_500_000,
      projected_pre_retirement_monthly_expense_pv_cents: 1_500_000,
      basic_expense_coverage_rate: 0.4623,
      total_expense_coverage_rate: 0.5512,
      basic_expense_coverage_tier: "tight",
      total_expense_coverage_tier: "balanced",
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
    expect(wrapper.find('[data-testid="pension-coverage-kpi"]').text()).toContain("55%");
    expect(wrapper.find('[data-testid="pension-balance-kpi"]').text()).toContain(
      formatAmount(227_293, cny),
    );

    expect(wrapper.find('[data-testid="pension-leg-base"]').text()).toContain(
      formatAmount(estimate.basic_pension_base_nominal_cents, cny),
    );
    expect(wrapper.find('[data-testid="pension-leg-personal"]').text()).toContain(
      formatAmount(estimate.basic_pension_personal_nominal_cents, cny),
    );
    expect(wrapper.find('[data-testid="pension-leg-savings"]').text()).toContain("16%");

    expect(wrapper.find('[data-testid="pension-compare-pre-income"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-compare-post-pension"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-compare-local-wage"]').exists()).toBe(true);

    expect(wrapper.find('[data-testid="pension-coverage-marker-basic"]').text()).toContain("46%");
    expect(wrapper.find('[data-testid="pension-coverage-marker-total"]').text()).toContain("55%");
    expect(wrapper.find('[data-testid="pension-coverage-basic"]').text()).toContain("开支缩减");
    expect(wrapper.find('[data-testid="pension-coverage-total"]').text()).toContain("基本平衡");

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

    expect(wrapper.find('[data-testid="pension-coverage-kpi"]').text()).toContain("未设置");
    expect(wrapper.find('[data-testid="pension-balance-kpi"]').text()).toContain("未设置");
    expect(wrapper.find('[data-testid="pension-coverage-card"]').exists()).toBe(false);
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
      bound_goal_statuses: [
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
    const needsAction = wrapper.find('[data-testid="pension-alerts-needs-action"]');
    const infoOnly = wrapper.find('[data-testid="pension-alerts-info-only"]');
    expect(needsAction.exists()).toBe(true);
    expect(needsAction.text()).toContain("需处理");
    expect(needsAction.find('[data-testid="pension-bound-deleted-alert"]').exists()).toBe(true);
    expect(needsAction.find('[data-testid="pension-life-expectancy-alert"]').exists()).toBe(true);
    expect(needsAction.find('[data-testid="pension-unpriced-holdings-alert"]').exists()).toBe(true);
    expect(infoOnly.exists()).toBe(true);
    expect(infoOnly.text()).toContain("仅提示");
    expect(infoOnly.find('[data-testid="pension-shortfall-alert"]').exists()).toBe(true);
    expect(infoOnly.find('[data-testid="pension-bound-archived-hint"]').exists()).toBe(true);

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

  it("结果卡三术语与 CNY 口径、名义/现值主次说明在场，缴费不足分行呈现（#2310）", async () => {
    const profile = makePensionProfile({ personal_savings_enabled: true });
    const estimate = makePensionEstimate({
      personal_savings_enabled: true,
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
    expect(wrapper.text()).not.toContain("名义 = 退休当月预估能领的钱");
    expect(await hoverTipText(wrapper.find('[data-testid="pension-cny-info"]'))).toContain(
      "与账本本位币无关",
    );
    await wrapper.find('[data-testid="pension-cny-info"]').trigger("mouseleave");
    await flushPromises();
    expect(
      await hoverTipText(wrapper.find('[data-testid="pension-nominal-vs-pv-info"]')),
    ).toContain("名义 = 退休当月预估能领的钱");
    await wrapper.find('[data-testid="pension-nominal-vs-pv-info"]').trigger("mouseleave");
    await flushPromises();
    const cnyAria = wrapper.find('[data-testid="pension-cny-info"]').attributes("aria-label");
    const nominalAria = wrapper
      .find('[data-testid="pension-nominal-vs-pv-info"]')
      .attributes("aria-label");
    expect(cnyAria).toBeTruthy();
    expect(nominalAria).toBeTruthy();
    expect(cnyAria).not.toBe(nominalAria);
    expect(wrapper.find('[data-testid="pension-coverage-info"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-cny-info"]').exists()).toBe(true);
    await wrapper.find(".n-collapse-item__header-main").trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="pension-combined-index-info"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-divisor-info"]').exists()).toBe(true);
    const alert = wrapper.find('[data-testid="pension-shortfall-alert"]');
    expect(alert.find('[data-testid="pension-shortfall-nominal-line"]').exists()).toBe(true);
    expect(alert.find('[data-testid="pension-shortfall-pv-line"]').exists()).toBe(true);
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

  it("缺口卡不再重复呈现退休后收入：仅保留支出预估与缺口结论，Hero 与对比卡的名义/现值口径不丢失", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile: makePensionProfile() }),
        estimate_pension: makePensionEstimate({
          monthly_surplus_pv_cents: 100_000,
          projected_pre_retirement_monthly_expense_pv_cents: 900_000,
          projected_pre_retirement_monthly_expense_nominal_cents: 1_800_000,
        }),
      },
    });
    const wrapper = mountView();
    await flushPromises();
    const gapCard = wrapper.find('[data-testid="pension-gap-card"]');
    expect(gapCard.exists()).toBe(true);
    expect(gapCard.text()).toContain("支出预估（按当前物价）");
    expect(gapCard.text()).not.toContain("预计月领（相当于现在）");
    expect(gapCard.text()).toContain("每月盈余");
    expect(wrapper.find('[data-testid="pension-compare-post-pension"]').text()).toContain(
      "退休后预估月领",
    );
    expect(wrapper.find('[data-testid="pension-pv-hero"]').exists()).toBe(true);
  });

  it("缴费不足且无延缴推演时：警示首行是完整自洽句，不悬空冒号", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile: makePensionProfile() }),
        estimate_pension: makePensionEstimate({
          insufficient_contribution_years: true,
          shortfall_months: 96,
          delayed_fulfillment: null,
        }),
      },
    });
    const wrapper = mountView();
    await flushPromises();
    const alert = wrapper.find('[data-testid="pension-shortfall-alert"]');
    expect(alert.exists()).toBe(true);
    expect(alert.text()).not.toMatch(/计。若延缴至满最低年限：\s*$/);
    expect(alert.text()).toContain("还差 8");
    expect(alert.text()).not.toContain("若延缴至满最低年限：");
  });

  it("月领来源拆解提示：桌面端 hover 出文本，触控端点按出文本", async () => {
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
    expect(findButtonByTestId(wrapper, "pension-leg-base-tip")!.classes()).not.toContain(
      "touch-hit-area",
    );
    expect(await hoverTipText(findButtonByTestId(wrapper, "pension-leg-base-tip")!)).toContain(
      "社会统筹基金",
    );
    await findButtonByTestId(wrapper, "pension-leg-base-tip")!.trigger("mouseleave");
    await flushPromises();
    expect(await hoverTipText(findButtonByTestId(wrapper, "pension-leg-personal-tip")!)).toContain(
      "个人账户储存额",
    );
    await findButtonByTestId(wrapper, "pension-leg-personal-tip")!.trigger("mouseleave");
    await flushPromises();
    expect(await hoverTipText(findButtonByTestId(wrapper, "pension-leg-savings-tip")!)).toContain(
      "关联攒钱目标",
    );
    await findButtonByTestId(wrapper, "pension-leg-savings-tip")!.trigger("mouseleave");
    await flushPromises();

    setFakeMedia({ hover: "none", pointer: "coarse" });
    await flushPromises();
    expect(findButtonByTestId(wrapper, "pension-leg-base-tip")!.classes()).toContain(
      "touch-hit-area",
    );
    expect(await clickTipText(findButtonByTestId(wrapper, "pension-leg-base-tip")!)).toContain(
      "社会统筹基金",
    );
    await findButtonByTestId(wrapper, "pension-leg-base-tip")!.trigger("click");
    await flushPromises();
    expect(await clickTipText(findButtonByTestId(wrapper, "pension-leg-personal-tip")!)).toContain(
      "个人账户储存额",
    );
  });

  it("功能开关关闭 savingsGoals 时隐藏去攒钱页新建目标按钮", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile: makePensionProfile() }),
        estimate_pension: makePensionEstimate({
          monthly_surplus_pv_cents: -100_000,
          reserve_gap_pv_cents: 50_000_000,
          reserve_gap_nominal_cents: 80_000_000,
        }),
      },
    });
    const featureToggles = useFeatureToggleStore();
    featureToggles.setFeatureClosed("savingsGoals", true);
    try {
      const wrapper = mountView();
      await flushPromises();
      expect(wrapper.find('[data-testid="pension-go-savings-goal"]').exists()).toBe(false);
    } finally {
      featureToggles.setFeatureClosed("savingsGoals", false);
    }
  });
});
