import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createMemoryHistory, createRouter, RouterView, type RouteRecordRaw } from "vue-router";
import { NDatePicker, NDialogProvider, NInputNumber, NMessageProvider, NSelect } from "naive-ui";
import { defineComponent, h } from "vue";
import { wireInvokeSeam, mockInvoke } from "@ledger/test-support/invoke-mock";
import { findButtonByTestId, clickDialogButton, dialogText } from "@ledger/test-support/dom";
import { resetFakeMedia, setFakeMedia } from "@ledger/test-support/media-mock";
import { applyLocale } from "@ledger/i18n";
import { formatAmount } from "@ledger/money";
import { refCurrencies } from "@ledger/test-support/reference-stubs";
import { getSavedRouteName } from "@ledger/utils/view-state";
import { useReferenceStore } from "@/stores/reference";
import { routes } from "@/router";
import { useFeatureToggleStore } from "@/settings/feature-toggles";
import PensionSetupView from "@/views/PensionSetupView.vue";
import { clearUnfinishedConfig, readUnfinishedConfig } from "@/pension/unfinishedConfig";
import {
  makePensionEstimate,
  makePensionProfile,
  makePensionProfileSnapshot,
  makeSavingsGoal,
  makeSavingsGoalProgress,
} from "./factories";
import type { PensionProfile, PensionProfileInput } from "@ledger/types";

const cny = refCurrencies[0];

const BlankStub = defineComponent({ template: "<div data-testid='stub-route' />" });

function stubRoutes(realSetup = false): RouteRecordRaw[] {
  return routes.map((r) => {
    if ("redirect" in r && r.redirect !== undefined) return r;
    return {
      path: r.path,
      name: r.name,
      meta: r.meta,
      beforeEnter: r.beforeEnter,
      component: realSetup && r.name === "pensionSetup" ? PensionSetupView : BlankStub,
    } as RouteRecordRaw;
  });
}

async function mountSetup(initialPath = "/pension/setup") {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: stubRoutes(true),
  });
  router.afterEach((to) => {
    const navKey = typeof to.meta.navKey === "string" ? to.meta.navKey : to.name;
    if (typeof navKey === "string") {
      localStorage.setItem("view_state:last_route_name", navKey);
    }
  });
  await router.push(initialPath);
  await router.isReady();

  const wrapper = mount(NMessageProvider, {
    global: { plugins: [router] },
    slots: {
      default: () =>
        h(NDialogProvider, null, {
          default: () => h(RouterView),
        }),
    },
  });
  await flushPromises();
  return { wrapper, router };
}

function numberInput(wrapper: ReturnType<typeof mount>, testid: string) {
  return wrapper.findComponent(`[data-testid="${testid}"]`).findComponent(NInputNumber);
}

async function setNumberValue(
  wrapper: ReturnType<typeof mount>,
  testid: string,
  value: number | null,
) {
  numberInput(wrapper, testid).vm.$emit("update:value", value);
  await flushPromises();
}

async function setBirthYearMonth(wrapper: ReturnType<typeof mount>, value: string | null) {
  const picker = wrapper
    .findComponent('[data-testid="pension-birth-ym"]')
    .findComponent(NDatePicker);
  picker.vm.$emit("update:formatted-value", value);
  await flushPromises();
}

function commandCalls(name: string) {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === name);
}

describe("PensionSetupView 养老档案 4 步配置向导", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearUnfinishedConfig();
    resetFakeMedia();
    useFeatureToggleStore().setFeatureClosed("pension", false);
  });

  afterEach(async () => {
    vi.useRealTimers();
    clearUnfinishedConfig();
    resetFakeMedia();
    await applyLocale("zh-CN");
  });

  it("路由契约：/pension/setup 归属 pension navKey 且受功能开关守门，保存最近视图记为 pension", async () => {
    const setupRoute = routes.find((r) => r.name === "pensionSetup");
    expect(setupRoute?.path).toBe("/pension/setup");
    expect(setupRoute?.meta?.navKey).toBe("pension");

    const testRouter = createRouter({
      history: createMemoryHistory(),
      routes: stubRoutes(false),
    });
    const { saveRouteName } = await import("@ledger/utils/view-state");
    testRouter.afterEach((to) => {
      const navKey = typeof to.meta.navKey === "string" ? to.meta.navKey : to.name;
      if (typeof navKey === "string") saveRouteName(navKey);
    });

    await testRouter.push("/pension/setup");
    expect(testRouter.currentRoute.value.name).toBe("pensionSetup");
    expect(getSavedRouteName()).toBe("pension");

    useFeatureToggleStore().setFeatureClosed("pension", true);
    const closedRouter = createRouter({
      history: createMemoryHistory(),
      routes: stubRoutes(false),
    });
    await closedRouter.push("/pension/setup");
    expect(closedRouter.currentRoute.value.name).toBe("dashboard");
  });

  it("旧直绑提示标记：档案含 legacy_bound_account_ids 时设置页展示手动改绑提示", async () => {
    const stored = makePensionProfile({ legacy_bound_account_ids: ["acc-legacy"] });
    wireInvokeSeam({
      overrides: {
        get_pension_profile: () => Promise.resolve(makePensionProfileSnapshot({ profile: stored })),
        savings_goal_progress: () => Promise.resolve([]),
        estimate_pension: () => Promise.resolve(makePensionEstimate()),
      },
    });
    await useReferenceStore().refresh();
    const { wrapper } = await mountSetup();
    const alert = wrapper.find('[data-testid="pension-legacy-bound-accounts-alert"]');
    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain("手动改绑攒钱目标");
  });

  it("首次建档线性推进与防错控件：AppDatePicker + NInputNumber 约束有效，填齐后 4 步保存返回 /pension", async () => {
    let stored: PensionProfile | null = null;
    const goalProg = makeSavingsGoalProgress({
      goal: makeSavingsGoal({ id: "goal-1", name: "养老目标", account_ids: ["acc-goal-1"] }),
      saved_cents: 500_000,
      pace_monthly_cents: 100_000,
    });
    const est = makePensionEstimate({
      personal_savings_enabled: true,
      total_monthly_pv_cents: 1_272_707,
      total_monthly_nominal_cents: 2_480_473,
    });
    wireInvokeSeam({
      overrides: {
        get_pension_profile: () =>
          Promise.resolve(
            makePensionProfileSnapshot({
              profile: stored,
              recent_monthly_expense_reference_cents: 500_000,
            }),
          ),
        savings_goal_progress: () => Promise.resolve([goalProg]),
        estimate_pension: () => Promise.resolve(est),
        save_pension_profile: (args) => {
          const { input } = args as { input: PensionProfileInput };
          stored = makePensionProfile({ ...input, version: 1 });
          return Promise.resolve(stored);
        },
      },
    });
    await useReferenceStore().refresh();
    const { wrapper, router } = await mountSetup();

    expect(wrapper.find('[data-testid="pension-wizard-step-1"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-incomplete-hint"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-revert"]').exists()).toBe(false);

    const picker = wrapper
      .findComponent('[data-testid="pension-birth-ym"]')
      .findComponent(NDatePicker);
    expect(picker.props("type")).toBe("month");
    expect(picker.props("valueFormat")).toBe("yyyy-MM");

    const yearsInput = wrapper
      .findComponent('[data-testid="pension-contributed-months"]')
      .findComponent(NInputNumber);
    expect(yearsInput.props("min")).toBe(0);
    expect(yearsInput.props("max")).toBe(720);
    expect(yearsInput.props("precision")).toBe(0);
    expect(yearsInput.props("placeholder")).toContain("如：120");

    await findButtonByTestId(wrapper, "pension-wizard-next")!.trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="pension-wizard-step-1"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-step1-validation-alert"]').exists()).toBe(true);

    await setBirthYearMonth(wrapper, "1990-06");
    await setNumberValue(wrapper, "pension-contributed-months", 120);
    await setNumberValue(wrapper, "pension-account-balance", 100000);
    await setNumberValue(wrapper, "pension-contribution-base", 10000);
    await setNumberValue(wrapper, "pension-local-avg-wage", 10000);
    vi.advanceTimersByTime(200);
    await flushPromises();

    expect(commandCalls("estimate_pension")).toHaveLength(1);
    expect(commandCalls("save_pension_profile")).toHaveLength(0);
    expect(wrapper.find('[data-testid="pension-pv-hero"]').text()).toContain(
      formatAmount(1_272_707, cny),
    );

    await findButtonByTestId(wrapper, "pension-wizard-next")!.trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="pension-wizard-step-2"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-savings-source"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="pension-bound-accounts"]').exists()).toBe(false);

    await wrapper.find('[data-testid="pension-personal-savings-switch"]').trigger("click");
    await flushPromises();

    const goalSelect = wrapper
      .findComponent('[data-testid="pension-bound-goals"]')
      .findComponent(NSelect);
    goalSelect.vm.$emit("update:value", ["goal-1"]);
    await flushPromises();
    await setNumberValue(wrapper, "pension-savings-monthly-override", 3000);
    vi.advanceTimersByTime(200);
    await flushPromises();

    await findButtonByTestId(wrapper, "pension-wizard-next")!.trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="pension-wizard-step-3"]').exists()).toBe(true);

    await setNumberValue(wrapper, "pension-pre-expense", 15000);
    await findButtonByTestId(wrapper, "pension-use-recent-expense-ref")!.trigger("click");
    await wrapper.find(".n-collapse-item__header-main").trigger("click");
    await flushPromises();
    await setNumberValue(wrapper, "pension-life-expectancy", 88);
    vi.advanceTimersByTime(200);
    await flushPromises();

    expect(commandCalls("create_budget")).toHaveLength(0);
    expect(commandCalls("update_budget")).toHaveLength(0);

    await findButtonByTestId(wrapper, "pension-wizard-next")!.trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="pension-wizard-step-4"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-wizard-step-4"]').text()).toContain("1990-06");

    await findButtonByTestId(wrapper, "pension-save")!.trigger("click");
    await flushPromises();
    expect(commandCalls("save_pension_profile")).toHaveLength(1);
    expect(stored).not.toBeNull();
    expect(stored!.personal_savings_enabled).toBe(true);
    expect(stored!.personal_savings_source).toBe("bound");
    expect(stored!.bound_goal_ids).toEqual(["goal-1"]);
    expect(stored!.monthly_contribution_override_cents).toBe(300_000);
    expect(stored!.pre_retirement_monthly_expense_cents).toBe(500_000);
    expect(stored!.life_expectancy_age).toBe(88);
    expect(readUnfinishedConfig()).toBeNull();
    expect(router.currentRoute.value.name).toBe("pension");
  });

  it("已建档再编辑：支持 ?step=2 深链直达、任意步骤直接保存与还原", async () => {
    let stored: PensionProfile = makePensionProfile({
      personal_savings_enabled: true,
      personal_savings_source: "bound",
      bound_goal_ids: ["goal-1"],
      monthly_contribution_override_cents: 100_000,
    });
    wireInvokeSeam({
      overrides: {
        get_pension_profile: () => Promise.resolve(makePensionProfileSnapshot({ profile: stored })),
        savings_goal_progress: () =>
          Promise.resolve([
            makeSavingsGoalProgress({
              goal: makeSavingsGoal({
                id: "goal-1",
                name: "养老目标",
                account_ids: ["acc-goal-1"],
              }),
            }),
          ]),
        estimate_pension: () =>
          Promise.resolve(makePensionEstimate({ personal_savings_enabled: true })),
        save_pension_profile: (args) => {
          const { input } = args as { input: PensionProfileInput };
          stored = makePensionProfile({ ...input, version: stored.version + 1 });
          return Promise.resolve(stored);
        },
      },
    });

    const { wrapper, router } = await mountSetup("/pension/setup?step=2");
    expect(wrapper.find('[data-testid="pension-wizard-step-2"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-draft-status"]').text()).toContain("已同步");

    await setNumberValue(wrapper, "pension-savings-monthly-override", 2500);
    vi.advanceTimersByTime(200);
    await flushPromises();
    expect(wrapper.find('[data-testid="pension-draft-status"]').text()).toContain("未保存修改");

    await findButtonByTestId(wrapper, "pension-revert")!.trigger("click");
    await flushPromises();
    expect(numberInput(wrapper, "pension-savings-monthly-override").props("value")).toBe(1000);
    expect(wrapper.find('[data-testid="pension-draft-status"]').text()).toContain("已同步");

    await setNumberValue(wrapper, "pension-savings-monthly-override", 3000);
    vi.advanceTimersByTime(200);
    await flushPromises();
    await findButtonByTestId(wrapper, "pension-save")!.trigger("click");
    await flushPromises();
    expect(stored.monthly_contribution_override_cents).toBe(300_000);
    expect(router.currentRoute.value.name).toBe("pension");
  });

  it("第 2 步攒钱目标跟踪：无目标空态引导、开关关闭保留草稿及归档/删除目标提示", async () => {
    const profile = makePensionProfile({
      personal_savings_enabled: true,
      personal_savings_source: "bound",
      bound_goal_ids: ["goal-1"],
    });
    wireInvokeSeam({
      overrides: {
        get_pension_profile: makePensionProfileSnapshot({ profile }),
        savings_goal_progress: [],
        estimate_pension: makePensionEstimate({
          personal_savings_enabled: true,
          personal_savings_source: "bound",
          bound_goal_statuses: [
            {
              id: "goal-1",
              name: "已归档养老目标",
              state: "archived",
              contribution_cny_cents: 300_000,
            },
            { id: "goal-gone", name: "已删养老目标", state: "deleted", contribution_cny_cents: 0 },
          ],
        }),
      },
    });

    const { wrapper, router } = await mountSetup("/pension/setup?step=2");
    expect(wrapper.find('[data-testid="pension-no-goals-alert"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-bound-archived-hint"]').text()).toContain(
      "已归档养老目标",
    );
    expect(wrapper.find('[data-testid="pension-bound-deleted-alert"]').text()).toContain(
      "已删养老目标",
    );

    await findButtonByTestId(wrapper, "pension-go-create-goal")!.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("savingsGoals");

    const featureToggles = useFeatureToggleStore();
    featureToggles.setFeatureClosed("savingsGoals", true);
    try {
      const { wrapper: closedWrapper } = await mountSetup("/pension/setup?step=2");
      expect(closedWrapper.find('[data-testid="pension-go-create-goal"]').exists()).toBe(false);
    } finally {
      featureToggles.setFeatureClosed("savingsGoals", false);
    }

    const { wrapper: draftWrapper } = await mountSetup("/pension/setup?step=2");
    await setNumberValue(draftWrapper, "pension-savings-monthly-override", 2200);
    await draftWrapper.find('[data-testid="pension-personal-savings-switch"]').trigger("click");
    vi.advanceTimersByTime(200);
    await flushPromises();
    await draftWrapper.find('[data-testid="pension-personal-savings-switch"]').trigger("click");
    vi.advanceTimersByTime(200);
    await flushPromises();

    const reopenedCall = commandCalls("estimate_pension").at(-1)?.[1] as {
      input: PensionProfileInput;
    };
    expect(reopenedCall.input.personal_savings_enabled).toBe(true);
    expect(reopenedCall.input.bound_goal_ids).toEqual(["goal-1"]);
    expect(reopenedCall.input.monthly_contribution_override_cents).toBe(220_000);
  });

  it("未保存离开拦截：有改动时弹窗确认（取消留页、确认离开），无改动直接离开", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile: makePensionProfile() }),
        estimate_pension: makePensionEstimate(),
      },
    });
    const { wrapper, router } = await mountSetup("/pension/setup");

    await findButtonByTestId(wrapper, "pension-wizard-back")!.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("pension");

    await router.push("/pension/setup");
    await flushPromises();
    await setNumberValue(wrapper, "pension-contributed-months", 180);
    vi.advanceTimersByTime(200);
    await flushPromises();

    await findButtonByTestId(wrapper, "pension-wizard-back")!.trigger("click");
    await flushPromises();
    expect(dialogText()).toContain("放弃未保存的养老配置");

    await clickDialogButton("继续配置");
    expect(router.currentRoute.value.name).toBe("pensionSetup");

    await findButtonByTestId(wrapper, "pension-wizard-back")!.trigger("click");
    await flushPromises();
    await clickDialogButton("放弃修改");
    expect(router.currentRoute.value.name).toBe("pension");
  });

  it("试算未完成指路列出缺失字段并可跳对应步骤（issue #2301）", async () => {
    wireInvokeSeam({
      overrides: {
        get_pension_profile: () => Promise.resolve(makePensionProfileSnapshot({ profile: null })),
        estimate_pension: () => Promise.resolve(makePensionEstimate()),
      },
    });
    await useReferenceStore().refresh();
    const { wrapper } = await mountSetup();
    const hint = wrapper.find('[data-testid="pension-incomplete-hint"]');
    expect(hint.exists()).toBe(true);
    expect(hint.text()).toContain("出生年月");
    expect(hint.text()).toContain("已累计缴费月数");
    const goStep1 = wrapper.find('[data-testid="pension-incomplete-go-1"]');
    expect(goStep1.exists()).toBe(true);
    await goStep1.trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="pension-wizard-step-1"]').exists()).toBe(true);
  });

  it("移动预览条补覆盖率与月度结余两项（issue #2301）", async () => {
    setFakeMedia({ width: 360 });
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile: makePensionProfile() }),
        estimate_pension: makePensionEstimate({
          total_expense_coverage_rate: 0.82,
          total_expense_coverage_tier: "comfortable",
          monthly_surplus_pv_cents: 123_456,
        }),
      },
    });
    const { wrapper } = await mountSetup("/pension/setup");
    const preview = wrapper.find('[data-testid="pension-wizard-mobile-preview"]');
    expect(preview.exists()).toBe(true);
    expect(preview.text()).toContain("支出覆盖率");
    expect(preview.text()).toContain("82%");
    expect(preview.text()).toContain("月度收支");
    expect(preview.text()).toContain(formatAmount(123_456, cny));
  });

  it("移动端布局切换底部预估条与触控类，英文语言正常切换", async () => {
    setFakeMedia({ width: 600 });
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile: makePensionProfile() }),
        estimate_pension: makePensionEstimate(),
      },
    });
    const { wrapper } = await mountSetup("/pension/setup");

    expect(wrapper.find('[data-testid="pension-wizard-mobile-preview"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-wizard-live-preview"]').exists()).toBe(false);
    expect(findButtonByTestId(wrapper, "pension-wizard-next")!.classes()).toContain(
      "touch-hit-area",
    );

    await applyLocale("en-US");
    await flushPromises();
    expect(wrapper.text()).toContain("Back to Pension Overview");
    expect(wrapper.text()).toContain("Basic Pension");
    expect(wrapper.text()).toContain("Next");
  });

  it("首次建档自动识别预填：城市选择填入省市社平与 60%–300% 钳位基数，未触改直接返回不弹窗", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({
          recent_monthly_income_reference_cents: 4_000_000,
          recent_monthly_expense_reference_cents: 600_000,
        }),
        estimate_pension: makePensionEstimate(),
      },
    });
    await useReferenceStore().refresh();
    const { wrapper } = await mountSetup("/pension/setup");

    const citySelect = wrapper
      .findComponent('[data-testid="pension-city-preset"]')
      .findComponent(NSelect);
    citySelect.vm.$emit("update:value", "beijing");
    await flushPromises();

    expect(numberInput(wrapper, "pension-local-avg-wage").props("value")).toBe(11937);
    expect(numberInput(wrapper, "pension-contribution-base").props("value")).toBe(11937 * 3);
    expect(wrapper.find('[data-testid="pension-base-auto-hint"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-base-auto-hint"]').text()).toContain("工资条");
    expect(wrapper.find('[data-testid="pension-base-auto-hint"]').text()).not.toContain(
      "电子社保卡",
    );
    expect(wrapper.find('[data-testid="pension-historical-index"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("社保个人权益记录单");
    expect(wrapper.text()).toContain("早期薪资较低时可能略偏高");

    await setNumberValue(wrapper, "pension-contribution-base", 15000);
    expect(wrapper.find('[data-testid="pension-base-auto-hint"]').exists()).toBe(false);

    citySelect.vm.$emit("update:value", "shanghai");
    await flushPromises();
    expect(numberInput(wrapper, "pension-local-avg-wage").props("value")).toBe(12434);
    expect(numberInput(wrapper, "pension-contribution-base").props("value")).toBe(15000);

    await setBirthYearMonth(wrapper, "1990-06");
    await setNumberValue(wrapper, "pension-contributed-months", 120);
    await setNumberValue(wrapper, "pension-account-balance", 100000);
    await findButtonByTestId(wrapper, "pension-wizard-next")!.trigger("click");
    await flushPromises();
    await findButtonByTestId(wrapper, "pension-wizard-next")!.trigger("click");
    await flushPromises();

    expect(numberInput(wrapper, "pension-pre-expense").props("value")).toBe(6000);
    expect(wrapper.find('[data-testid="pension-expense-auto-hint"]').text()).toContain("净支出");

    const { wrapper: cleanWrapper, router: cleanRouter } = await mountSetup("/pension/setup");
    await findButtonByTestId(cleanWrapper, "pension-wizard-back")!.trigger("click");
    await flushPromises();
    expect(cleanRouter.currentRoute.value.name).toBe("pension");
  });

  it("已建档档案不被快照参考值覆盖：近 12 月收支参考仅作可选快填", async () => {
    const profile = makePensionProfile({
      pre_retirement_monthly_expense_cents: 1_800_000,
    });
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({
          profile,
          recent_monthly_income_reference_cents: 2_500_000,
          recent_monthly_expense_reference_cents: 800_000,
        }),
        estimate_pension: makePensionEstimate(),
      },
    });
    const { wrapper } = await mountSetup("/pension/setup?step=3");

    expect(numberInput(wrapper, "pension-pre-expense").props("value")).toBe(18000);
    expect(wrapper.find('[data-testid="pension-expense-auto-hint"]').exists()).toBe(false);
    expect(findButtonByTestId(wrapper, "pension-use-recent-income-ref").exists()).toBe(false);
    expect(findButtonByTestId(wrapper, "pension-use-recent-expense-ref").exists()).toBe(true);
  });

  it("Step1 三字段常驻解释与类别/出生年月/社平工资 hint（#2310）", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot(),
        estimate_pension: makePensionEstimate(),
      },
    });
    const { wrapper } = await mountSetup();
    const text = wrapper.text();
    expect(text).toContain("含视同缴费月数");
    expect(text).toContain("个人账户储存额");
    expect(text).toContain("对照工资条或社保记录微调");
    expect(text).toContain("决定法定退休年龄");
    expect(text).toContain("参保地");
  });

  it("六假设总 hint 与逐字段 ⓘ、弹性退休覆盖后果（#2310）", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({ profile: makePensionProfile() }),
        estimate_pension: makePensionEstimate(),
      },
    });
    const { wrapper } = await mountSetup("/pension/setup?step=3");
    const headers = wrapper.findAll(".n-collapse-item__header-main");
    expect(headers.length).toBeGreaterThan(0);
    await headers.at(-1)!.trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("预期寿命决定摊领终点");
    expect(wrapper.find('[data-testid="pension-wage-growth-info"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pension-life-expectancy-info"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("覆盖法定退休年龄");
  });

  it("未完成配置自动保存：合法进度防抖落本机，重进向导恢复原值与已保存状态", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot(),
        estimate_pension: makePensionEstimate(),
      },
    });
    const { wrapper } = await mountSetup();

    await setNumberValue(wrapper, "pension-contributed-months", 180);
    vi.advanceTimersByTime(1000);
    await flushPromises();

    expect(readUnfinishedConfig()?.fields.contributedMonths).toBe(180);
    expect(wrapper.find('[data-testid="pension-unfinished-status"]').text()).toContain(
      "已自动保存",
    );

    const { wrapper: reopened } = await mountSetup();
    expect(numberInput(reopened, "pension-contributed-months").props("value")).toBe(180);
    expect(reopened.find('[data-testid="pension-unfinished-status"]').text()).toContain(
      "已自动保存",
    );
  });

  it("未完成配置不合法不覆盖快照：改成越界值后自动保存停笔，已存合法进度仍可恢复", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot(),
        estimate_pension: makePensionEstimate(),
      },
    });
    const { wrapper } = await mountSetup();

    await setNumberValue(wrapper, "pension-contributed-months", 180);
    vi.advanceTimersByTime(1000);
    await flushPromises();
    expect(readUnfinishedConfig()?.fields.contributedMonths).toBe(180);

    await setNumberValue(wrapper, "pension-contributed-months", 9999);
    vi.advanceTimersByTime(1000);
    await flushPromises();

    expect(readUnfinishedConfig()?.fields.contributedMonths).toBe(180);
    expect(wrapper.find('[data-testid="pension-unfinished-status"]').text()).toContain(
      "未保存更改",
    );

    const { wrapper: reopened } = await mountSetup();
    expect(numberInput(reopened, "pension-contributed-months").props("value")).toBe(180);
  });

  it("丢弃未完成配置：确认后清本机存档并重置表单，停笔后不被内存旧值重建", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot(),
        estimate_pension: makePensionEstimate(),
      },
    });
    const { wrapper } = await mountSetup();

    await setNumberValue(wrapper, "pension-contributed-months", 180);
    vi.advanceTimersByTime(1000);
    await flushPromises();
    expect(readUnfinishedConfig()).not.toBeNull();

    await findButtonByTestId(wrapper, "pension-discard-unfinished")!.trigger("click");
    await flushPromises();
    expect(dialogText()).toContain("丢弃未完成配置");
    await clickDialogButton("丢弃");
    await flushPromises();
    vi.advanceTimersByTime(1000);
    await flushPromises();

    expect(readUnfinishedConfig()).toBeNull();
    expect(numberInput(wrapper, "pension-contributed-months").props("value")).toBeNull();
  });

  it("正式档案优先：已建档打开编辑态载入正式档案并清除本机未完成配置", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot(),
        estimate_pension: makePensionEstimate(),
      },
    });
    const { wrapper } = await mountSetup();
    await setNumberValue(wrapper, "pension-contributed-months", 180);
    vi.advanceTimersByTime(1000);
    await flushPromises();
    expect(readUnfinishedConfig()).not.toBeNull();

    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({
          profile: makePensionProfile({ contributed_months: 96 }),
        }),
        estimate_pension: makePensionEstimate(),
      },
    });
    const { wrapper: reopened } = await mountSetup();
    expect(numberInput(reopened, "pension-contributed-months").props("value")).toBe(96);
    expect(readUnfinishedConfig()).toBeNull();
  });

  it("编辑已完成档案：参保城市按 city_code 回显，改选城市保存写入新编码", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({
          profile: makePensionProfile({ city_code: "shanghai" }),
        }),
        estimate_pension: makePensionEstimate(),
      },
    });
    const { wrapper } = await mountSetup();

    const citySelect = wrapper
      .findComponent('[data-testid="pension-city-preset"]')
      .findComponent(NSelect);
    expect(citySelect.props("value")).toBe("shanghai");

    citySelect.vm.$emit("update:value", "beijing");
    await flushPromises();
    expect(numberInput(wrapper, "pension-local-avg-wage").props("value")).toBe(11937);

    await findButtonByTestId(wrapper, "pension-save").trigger("click");
    await flushPromises();
    const savedCall = commandCalls("save_pension_profile").at(0)?.[1] as
      | { input: PensionProfileInput }
      | undefined;
    expect(savedCall?.input.city_code).toBe("beijing");
  });

  it("编辑已完成档案：清空参保城市后保存写入 null", async () => {
    wireInvokeSeam({
      defaults: {
        get_pension_profile: makePensionProfileSnapshot({
          profile: makePensionProfile({ city_code: "shanghai" }),
        }),
        estimate_pension: makePensionEstimate(),
      },
    });
    const { wrapper } = await mountSetup();

    const citySelect = wrapper
      .findComponent('[data-testid="pension-city-preset"]')
      .findComponent(NSelect);
    citySelect.vm.$emit("update:value", null);
    await flushPromises();

    await findButtonByTestId(wrapper, "pension-save").trigger("click");
    await flushPromises();
    const savedCall = commandCalls("save_pension_profile").at(0)?.[1] as
      | { input: PensionProfileInput }
      | undefined;
    expect(savedCall?.input.city_code).toBeNull();
    expect(savedCall?.input.local_avg_wage_cents).toBe(
      makePensionProfile({ city_code: "shanghai" }).local_avg_wage_cents,
    );
  });
});
