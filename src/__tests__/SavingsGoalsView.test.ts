import { describe, it, expect, beforeEach, vi } from "vitest";
import { createMemoryHistory, createRouter } from "vue-router";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { findButtonByTestId, findBodyButtonByTestId } from "@ledger/test-support/dom";
import { t } from "@ledger/i18n";
import { mount, flushPromises, DOMWrapper } from "@vue/test-utils";
import { NDataTable, NDialogProvider, NMessageProvider, NProgress, NSelect } from "naive-ui";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { deferred } from "@ledger/test-support/deferred";
import { amountPrivacyEnabled, formatAmount } from "@ledger/money";
import { useReferenceStore } from "@/stores/reference";
import { h, nextTick } from "vue";
import { registerToastSink } from "@ledger/loadable";
import { makeFakeSink } from "./factories";
import SavingsGoalsView from "@/views/SavingsGoalsView.vue";
import SavingsGoalFormModal from "@/savings-goal/SavingsGoalFormModal.vue";
import { useSidebarOrderStore } from "@/stores/sidebar-order";
import { useFeatureToggleStore } from "@/settings/feature-toggles";
import { routes } from "@/router";
import { makeAccount, makeSavingsGoal, makeSavingsGoalProgress } from "./factories";
import type { SavingsGoalProgress } from "@ledger/types";

function bodyQuery(selector: string): HTMLElement | null {
  return document.body.querySelector(selector);
}

function formInput(testid: string) {
  const modal = bodyQuery('[data-testid="savings-goal-form-modal"]')!;
  return new DOMWrapper<HTMLInputElement>(modal.querySelector(`[data-testid="${testid}"] input`));
}

function saveButton() {
  return findBodyButtonByTestId("savings-goal-save")!;
}

let progress: SavingsGoalProgress[];

const VIEW_OVERRIDES = {
  savings_goal_progress: () => Promise.resolve(progress),
  create_savings_goal: (args?: Record<string, unknown>) => {
    const { input } = args as {
      input: {
        name: string;
        target_amount_cents: number;
        deadline: string | null;
        planned_monthly_cents?: number | null;
        account_ids?: string[];
      };
    };
    const id = `goal-new-${progress.length + 1}`;
    progress = [
      ...progress,
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({
          id,
          name: input.name,
          target_amount_cents: input.target_amount_cents,
          deadline: input.deadline ?? null,
          planned_monthly_cents: input.planned_monthly_cents ?? null,
          account_ids: input.account_ids ?? [],
        }),
      }),
    ];
    return Promise.resolve(id);
  },
  update_savings_goal: (args?: Record<string, unknown>) => {
    const { id, input } = args as {
      id: string;
      input: {
        name: string;
        target_amount_cents: number;
        deadline: string | null;
        planned_monthly_cents: number | null;
        account_ids?: string[];
      };
    };
    progress = progress.map((row) =>
      row.goal.id === id
        ? {
            ...row,
            goal: {
              ...row.goal,
              name: input.name,
              target_amount_cents: input.target_amount_cents,
              deadline: input.deadline,
              planned_monthly_cents: input.planned_monthly_cents,
              account_ids: input.account_ids ?? row.goal.account_ids,
            },
            remaining_cents: input.target_amount_cents - row.saved_cents,
            achieved: row.saved_cents >= input.target_amount_cents,
          }
        : row,
    );
    return Promise.resolve();
  },
};

function deleteConfirmButton() {
  const buttons = [...document.body.querySelectorAll(".n-dialog__action button")];
  const positive = buttons.find((b) => b.textContent?.trim() === t("savingsGoals.actions.delete"));
  return positive ? new DOMWrapper(positive) : null;
}

beforeEach(() => {
  progress = [];
  wireInvokeSeam({ overrides: VIEW_OVERRIDES });
});

function mountView() {
  return mount(NDialogProvider, {
    slots: { default: () => h(NMessageProvider, () => h(SavingsGoalsView)) },
  });
}

async function expandArchived(wrapper: ReturnType<typeof mountView>) {
  const toggle = wrapper.find('[data-testid="savings-goal-archived-toggle"]');
  if (toggle.exists()) await toggle.trigger("click");
  await flushPromises();
}

describe("SavingsGoalsView 储蓄目标视图（spec #1750 / issue #1751 建档编辑 / #1753 双向推算）", () => {
  it("挂载即拉取：调用进度读命令，渲染名称 / 目标额 / 已存 / 还差 / 进行中", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", name: "买车基金", target_amount_cents: 5_000_000 }),
        saved_cents: 2_000_000,
        remaining_cents: 3_000_000,
        achieved: false,
      }),
    ];
    const wrapper = mountView();
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "savings_goal_progress")).toBe(true);
    expect(wrapper.text()).toContain("买车基金");
    expect(wrapper.text()).toContain("5,0000");
    expect(wrapper.text()).toContain("2,0000");
    expect(wrapper.text()).toContain("3,0000");
    expect(wrapper.text()).toContain("进行中");
  });

  it("?goal= 定位目标行并高亮（#2529 S5）", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", name: "买车基金" }),
      }),
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-2", name: "旅行基金" }),
      }),
    ];
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push({ name: "savingsGoals", query: { goal: "goal-2" } });
    await router.isReady();
    const wrapper = mount(NDialogProvider, {
      global: { plugins: [router] },
      slots: { default: () => h(NMessageProvider, () => h(SavingsGoalsView)) },
    });
    await flushPromises();
    const focused = wrapper.find('[data-goal-id="goal-2"]');
    expect(focused.exists()).toBe(true);
    expect(focused.classes()).toContain("savings-goal-row-focused");
    expect(wrapper.find('[data-goal-id="goal-1"]').classes()).not.toContain(
      "savings-goal-row-focused",
    );
  });

  it("达成态渲染：已达成标签在场，还差恒显带符号差值", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-2", name: "旅行基金", target_amount_cents: 1_000_000 }),
        saved_cents: 1_800_000,
        remaining_cents: -800_000,
        achieved: true,
      }),
    ];
    const wrapper = mountView();
    await flushPromises();

    const statusTags = wrapper.findAll('[data-testid="savings-goal-status"]');
    expect(statusTags.length).toBe(1);
    expect(statusTags[0].text()).toContain("已达成");
    expect(wrapper.text()).toContain("1,8000");
    expect(wrapper.text()).toContain("8000");
    expect(wrapper.text()).not.toContain("—");
    expect(statusTags[0].text()).not.toContain("进行中");
  });

  it("已存单元格下细进度条与百分比一眼可见（#2302）", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", target_amount_cents: 5_000_000 }),
        saved_cents: 2_000_000,
        remaining_cents: 3_000_000,
        achieved: false,
      }),
    ];
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.find('[data-testid="savings-goal-saved-percent"]').text()).toBe("40%");
    expect(wrapper.find('[data-testid="savings-goal-saved-progress"]').exists()).toBe(true);
  });

  it("推算落后红、超前绿按语义色区分（#2302）", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-behind", deadline: "2027-06-30" }),
        saved_cents: 300_000,
        remaining_cents: 900_000,
        pace_monthly_cents: 50_000,
        pace_source: "manual",
        required_monthly_cents: 100_000,
        pace_delta_cents: -50_000,
      }),
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-ahead", name: "超前目标", deadline: "2027-06-30" }),
        pace_monthly_cents: 200_000,
        pace_source: "plan",
        required_monthly_cents: 100_000,
        pace_delta_cents: 100_000,
      }),
    ];
    const wrapper = mountView();
    await flushPromises();
    const cells = wrapper.findAll('[data-testid="savings-goal-projection"]');
    expect(cells[0].html()).toContain("#d03050");
    expect(cells[0].text()).toContain("落后");
    expect(cells[1].html()).toContain("#18a058");
    expect(cells[1].text()).toContain("超前");
  });

  it("逾期未达成转警告标签并明示已逾期（#2302）", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-late", deadline: "2020-01-31", status: "active" }),
        saved_cents: 100_000,
        remaining_cents: 900_000,
        achieved: false,
      }),
    ];
    const wrapper = mountView();
    await flushPromises();
    const tag = wrapper.find('[data-testid="savings-goal-status"]');
    expect(tag.text()).toContain("已逾期");
    expect(tag.html()).toContain("#f0a020");
  });

  it("空列表显示空态引导", async () => {
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.find('[data-testid="savings-goal-empty-guide"]').exists()).toBe(true);
  });

  it("新建弹窗顶部 intro 说明多账户虚拟归集与月存节奏口径", async () => {
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "savings-goal-new").trigger("click");
    await flushPromises();
    const intro = bodyQuery('[data-testid="savings-goal-intro"]');
    expect(intro?.textContent).toContain("关联已有真实账户");
    expect(intro?.textContent).toContain("余额之和");
    const plannedHint = bodyQuery('[data-testid="savings-goal-planned-hint"]');
    expect(plannedHint?.textContent).toContain("留空自动按外部定时转账估算");
    expect(plannedHint?.textContent).toContain("填写则优先使用手填值");
  });

  it("新建目标：调用 create_savings_goal 携带入参，列表刷出新目标、弹窗关闭", async () => {
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "savings-goal-new").trigger("click");
    await flushPromises();
    expect(bodyQuery('[data-testid="savings-goal-form-modal"]')).not.toBeNull();
    await formInput("savings-goal-name").setValue("教育金");
    await formInput("savings-goal-amount").setValue("80000");
    await saveButton().trigger("click");
    await flushPromises();

    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_savings_goal");
    expect(call).toBeTruthy();
    expect(call![1]).toMatchObject({
      input: { name: "教育金", target_amount_cents: 8_000_000, deadline: null },
    });
    expect(wrapper.text()).toContain("教育金");
    expect(wrapper.text()).toContain("8,0000");
    expect(wrapper.findComponent(SavingsGoalFormModal).emitted("update:show")).toContainEqual([
      false,
    ]);
  });

  it("目标金额非正数：客户端拦截，不调用 create_savings_goal、弹窗不关", async () => {
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "savings-goal-new").trigger("click");
    await flushPromises();
    await formInput("savings-goal-name").setValue("坏目标");
    await formInput("savings-goal-amount").setValue("0");
    await saveButton().trigger("click");
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_savings_goal")).toBe(false);
    expect(wrapper.findComponent(SavingsGoalFormModal).emitted("update:show")).toBeUndefined();
  });

  it("编辑目标：弹窗回填并提交 update_savings_goal，列表刷出新名新额、弹窗关闭", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({
          id: "goal-1",
          name: "买车基金",
          target_amount_cents: 5_000_000,
          deadline: "2027-06-30",
          planned_monthly_cents: null,
          account_ids: [],
        }),
      }),
    ];
    const wrapper = mountView();
    await flushPromises();

    await findButtonByTestId(wrapper, "savings-goal-edit").trigger("click");
    await flushPromises();
    expect(bodyQuery('[data-testid="savings-goal-form-modal"]')).not.toBeNull();
    expect(formInput("savings-goal-name").element.value).toBe("买车基金");
    expect(formInput("savings-goal-planned-monthly").element.value).toBe("");

    await formInput("savings-goal-name").setValue("换车基金");
    await formInput("savings-goal-amount").setValue("40000");
    await formInput("savings-goal-planned-monthly").setValue("3000");
    await saveButton().trigger("click");
    await flushPromises();

    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "update_savings_goal");
    expect(call).toBeTruthy();
    expect(call![1]).toMatchObject({
      id: "goal-1",
      input: {
        name: "换车基金",
        target_amount_cents: 4_000_000,
        deadline: "2027-06-30",
        planned_monthly_cents: 300_000,
      },
    });
    expect(wrapper.text()).toContain("换车基金");
    expect(wrapper.text()).not.toContain("买车基金");
    expect(wrapper.text()).toContain("4,0000");
    expect(wrapper.findComponent(SavingsGoalFormModal).emitted("update:show")).toContainEqual([
      false,
    ]);
  });

  it("编辑目标：清空计划月存提交 null（可空列）", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({
          id: "goal-1",
          planned_monthly_cents: 500_000,
          account_ids: [],
        }),
      }),
    ];
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "savings-goal-edit").trigger("click");
    await flushPromises();

    expect(formInput("savings-goal-planned-monthly").element.value).toBe("5000");
    await formInput("savings-goal-planned-monthly").setValue("");
    await saveButton().trigger("click");
    await flushPromises();

    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "update_savings_goal");
    expect(call).toBeTruthy();
    expect(call![1]).toMatchObject({
      input: { planned_monthly_cents: null },
    });
    expect(wrapper.findComponent(SavingsGoalFormModal).emitted("update:show")).toContainEqual([
      false,
    ]);
  });

  it("计划月存非正数：客户端拦截，不调用 update_savings_goal、弹窗不关", async () => {
    progress = [makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-1" }) })];
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "savings-goal-edit").trigger("click");
    await flushPromises();
    await formInput("savings-goal-planned-monthly").setValue("0");
    await saveButton().trigger("click");
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "update_savings_goal")).toBe(false);
    expect(wrapper.findComponent(SavingsGoalFormModal).emitted("update:show")).toBeUndefined();
  });

  it("无截止 + 计划节奏：推算列显示节奏来源、还差 N 个月与预计年月", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", deadline: null }),
        saved_cents: 0,
        remaining_cents: 1_200_000,
        pace_monthly_cents: 100_000,
        pace_source: "plan",
        eta_months: 12,
        eta_month: "2027-09",
      }),
    ];
    const wrapper = mountView();
    await flushPromises();

    const cell = wrapper.find('[data-testid="savings-goal-projection"]');
    expect(cell.exists()).toBe(true);
    expect(cell.text()).toContain("按计划 ¥1000/月");
    expect(cell.text()).toContain("还差 12 个月");
    expect(cell.text()).toContain("预计 2027-09 攒够");
    expect(cell.text()).not.toContain("每月需存");
  });

  it("有截止 + 节奏：显示每月需存与落后 / 超前差值", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", deadline: "2027-06-30" }),
        saved_cents: 300_000,
        remaining_cents: 900_000,
        pace_monthly_cents: 50_000,
        pace_source: "manual",
        required_monthly_cents: 100_000,
        pace_delta_cents: -50_000,
      }),
    ];
    const wrapper = mountView();
    await flushPromises();

    const cell = wrapper.find('[data-testid="savings-goal-projection"]');
    expect(cell.text()).toContain("手填 ¥500/月");
    expect(cell.text()).toContain("每月需存 ¥1000");
    expect(cell.text()).toContain("落后 ¥500/月");
    expect(cell.text()).not.toContain("超前");
  });

  it("有截止 + 节奏充足：差值显示超前", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", deadline: "2027-06-30" }),
        pace_monthly_cents: 200_000,
        pace_source: "plan",
        required_monthly_cents: 100_000,
        pace_delta_cents: 100_000,
      }),
    ];
    const wrapper = mountView();
    await flushPromises();

    const cell = wrapper.find('[data-testid="savings-goal-projection"]');
    expect(cell.text()).toContain("超前 ¥1000/月");
    expect(cell.text()).not.toContain("落后");
  });

  it("节奏为零：推算列给设置引导而非虚构时点（双断言）", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", deadline: null }),
        pace_monthly_cents: null,
        pace_source: null,
        eta_months: null,
        eta_month: null,
      }),
    ];
    const wrapper = mountView();
    await flushPromises();

    const cell = wrapper.find('[data-testid="savings-goal-projection"]');
    expect(cell.text()).toContain("设置计划月存或挂一条自动转账计划");
    expect(cell.text()).not.toContain("预计");
    expect(cell.text()).not.toContain("还差");
  });

  it("达成态：推算整体退场（不虚构时点与月存）", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", deadline: "2027-06-30" }),
        achieved: true,
        pace_monthly_cents: 100_000,
        pace_source: "plan",
        required_monthly_cents: null,
        pace_delta_cents: null,
      }),
    ];
    const wrapper = mountView();
    await flushPromises();

    const cell = wrapper.find('[data-testid="savings-goal-projection"]');
    expect(cell.text()).toBe("");
    expect(cell.text()).not.toContain("每月需存");
    expect(cell.text()).not.toContain("还差");
  });
});

const ARCHIVE_OVERRIDES = {
  archive_savings_goal: (args?: Record<string, unknown>) => {
    const { id } = args as { id: string };
    progress = progress.map((row) =>
      row.goal.id === id ? { ...row, goal: { ...row.goal, status: "archived" as const } } : row,
    );
    return Promise.resolve();
  },
  unarchive_savings_goal: (args?: Record<string, unknown>) => {
    const { id } = args as { id: string };
    progress = progress.map((row) =>
      row.goal.id === id ? { ...row, goal: { ...row.goal, status: "active" as const } } : row,
    );
    return Promise.resolve();
  },
};

it("默认列表只显示进行中目标，归档目标只在归档卡片（归档退出默认列表）", async () => {
  progress = [
    makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-live", name: "买车基金" }) }),
    makeSavingsGoalProgress({
      goal: makeSavingsGoal({ id: "goal-arch", name: "旧目标", status: "archived" }),
      saved_cents: 100_000,
    }),
  ];
  const wrapper = mountView();
  await flushPromises();

  expect(wrapper.text()).toContain("买车基金");
  expect(wrapper.findAll('[data-testid="savings-goal-archive"]').length).toBe(1);
  expect(wrapper.text()).toContain("已归档 (1)");
  expect(wrapper.text()).not.toContain("旧目标");
  expect(wrapper.findAll('[data-testid="savings-goal-unarchive"]').length).toBe(0);
  await expandArchived(wrapper);
  expect(wrapper.text()).toContain("旧目标");
  expect(wrapper.findAll('[data-testid="savings-goal-unarchive"]').length).toBe(1);
});

it("归档表保留状态列（#2302）", async () => {
  progress = [
    makeSavingsGoalProgress({
      goal: makeSavingsGoal({ id: "goal-arch", name: "旧目标", status: "archived" }),
      saved_cents: 100_000,
    }),
  ];
  const wrapper = mountView();
  await flushPromises();
  await expandArchived(wrapper);
  const tags = wrapper.findAll('[data-testid="savings-goal-status"]');
  expect(tags.length).toBe(1);
  expect(tags[0].text()).toContain("进行中");
});

it("归档目标：调用 archive_savings_goal，读数刷新后移入归档卡片", async () => {
  progress = [makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-1" }) })];
  wireInvokeSeam({ overrides: { ...VIEW_OVERRIDES, ...ARCHIVE_OVERRIDES } });
  const wrapper = mountView();
  await flushPromises();

  await findButtonByTestId(wrapper, "savings-goal-archive").trigger("click");
  await flushPromises();

  const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "archive_savings_goal");
  expect(call).toBeTruthy();
  expect(call![1]).toMatchObject({ id: "goal-1" });
  expect(wrapper.findAll('[data-testid="savings-goal-archive"]').length).toBe(0);
  await expandArchived(wrapper);
  expect(wrapper.findAll('[data-testid="savings-goal-unarchive"]').length).toBe(1);
});

it("取消归档：归档卡片调用 unarchive_savings_goal，读数刷新回默认列表", async () => {
  progress = [
    makeSavingsGoalProgress({
      goal: makeSavingsGoal({ id: "goal-1", status: "archived" }),
      saved_cents: 100_000,
    }),
  ];
  wireInvokeSeam({ overrides: { ...VIEW_OVERRIDES, ...ARCHIVE_OVERRIDES } });
  const wrapper = mountView();
  await flushPromises();
  await expandArchived(wrapper);

  await findButtonByTestId(wrapper, "savings-goal-unarchive").trigger("click");
  await flushPromises();

  const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "unarchive_savings_goal");
  expect(call).toBeTruthy();
  expect(call![1]).toMatchObject({ id: "goal-1" });
  expect(wrapper.findAll('[data-testid="savings-goal-archive"]').length).toBe(1);
});

it("删除目标：确认弹层后调用 delete_savings_goal，目标从列表消失", async () => {
  progress = [
    makeSavingsGoalProgress({
      goal: makeSavingsGoal({ id: "goal-1", status: "archived" }),
      saved_cents: 0,
    }),
  ];
  wireInvokeSeam({
    overrides: {
      ...VIEW_OVERRIDES,
      delete_savings_goal: (args?: Record<string, unknown>) => {
        const { id } = args as { id: string };
        progress = progress.filter((row) => row.goal.id !== id);
        return Promise.resolve();
      },
    },
  });
  const wrapper = mountView();
  await flushPromises();
  await expandArchived(wrapper);

  await findButtonByTestId(wrapper, "savings-goal-delete").trigger("click");
  await flushPromises();
  expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "delete_savings_goal")).toBe(false);

  await deleteConfirmButton()!.trigger("click");
  await flushPromises();

  const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "delete_savings_goal");
  expect(call).toBeTruthy();
  expect(call![1]).toMatchObject({ id: "goal-1" });
  expect(wrapper.text()).not.toContain("买车基金");
  expect(wrapper.find('[data-testid="savings-goal-archived-card"]').exists()).toBe(false);
});

it("删除有余额目标：确认文案明示不影响真实账户，删除正常成功", async () => {
  progress = [
    makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-1" }), saved_cents: 500_000 }),
  ];
  wireInvokeSeam({
    overrides: {
      ...VIEW_OVERRIDES,
      delete_savings_goal: (args?: Record<string, unknown>) => {
        const { id } = args as { id: string };
        progress = progress.filter((row) => row.goal.id !== id);
        return Promise.resolve();
      },
    },
  });
  const wrapper = mountView();
  await flushPromises();

  await findButtonByTestId(wrapper, "savings-goal-delete").trigger("click");
  await flushPromises();
  expect(document.body.textContent).toContain("不会影响");
  expect(document.body.textContent).toContain("真实账户");
  await deleteConfirmButton()!.trigger("click");
  await flushPromises();

  expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "delete_savings_goal")).toBe(true);
  expect(wrapper.findAll('[data-testid="savings-goal-edit"]').length).toBe(0);
});

it("达成 + 关联计划仍在执行：提示在场（计划状态不由目标域改动）", async () => {
  progress = [
    makeSavingsGoalProgress({
      goal: makeSavingsGoal({ id: "goal-1" }),
      achieved: true,
      pace_monthly_cents: 100_000,
      pace_source: "plan",
    }),
  ];
  const wrapper = mountView();
  await flushPromises();

  const hint = wrapper.find('[data-testid="savings-goal-plan-hint"]');
  expect(hint.exists()).toBe(true);
  expect(hint.text()).toContain("关联计划仍在执行");
  expect(wrapper.find('[data-testid="savings-goal-projection"]').exists()).toBe(true);
});

it("达成但无在用计划（手填节奏）：不显示关联计划提示", async () => {
  progress = [
    makeSavingsGoalProgress({
      goal: makeSavingsGoal({ id: "goal-1" }),
      achieved: true,
      pace_monthly_cents: 100_000,
      pace_source: "manual",
    }),
  ];
  const wrapper = mountView();
  await flushPromises();

  expect(wrapper.find('[data-testid="savings-goal-plan-hint"]').exists()).toBe(false);
});

async function mountViewWithRouter() {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push({ name: "savingsGoals" });
  await router.isReady();
  const pushSpy = vi.spyOn(router, "push");
  const wrapper = mount(NDialogProvider, {
    global: { plugins: [router] },
    slots: { default: () => h(NMessageProvider, () => h(SavingsGoalsView)) },
  });
  await flushPromises();
  return { wrapper, router, pushSpy };
}

describe("SavingsGoalsView 向导与新建后引导", () => {
  it("空态渲染结构化引导页并可打开了解运作方式弹窗", async () => {
    const { wrapper, pushSpy } = await mountViewWithRouter();

    expect(wrapper.find('[data-testid="savings-goal-empty-guide"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="savings-goal-empty-steps"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="savings-goal-empty-rules"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="savings-goal-empty-footer-note"]').exists()).toBe(true);

    await findButtonByTestId(wrapper, "savings-goal-empty-guide-btn").trigger("click");
    await flushPromises();
    const modal = bodyQuery('[data-testid="savings-goal-guide-modal"]');
    expect(modal).not.toBeNull();
    expect(modal?.textContent).toContain("关联多个真实账户");
    expect(modal?.textContent).not.toContain("专属账户");
    expect(modal?.textContent).toContain("转账");

    await findBodyButtonByTestId("savings-goal-guide-go-transactions")!.trigger("click");
    await flushPromises();
    expect(pushSpy).toHaveBeenCalledWith({ name: "transactions" });
  });

  it("有目标时列表页头提供了解运作方式入口并支持定时转账跳转（收纳态）", async () => {
    progress = [makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-1" }) })];
    const { wrapper, pushSpy } = await mountViewWithRouter();
    const sidebarOrder = useSidebarOrderStore();
    expect(sidebarOrder.isViewContained("scheduled")).toBe(true);

    await findButtonByTestId(wrapper, "savings-goal-guide-btn").trigger("click");
    await flushPromises();
    expect(bodyQuery('[data-testid="savings-goal-guide-modal"]')).not.toBeNull();

    await findBodyButtonByTestId("savings-goal-guide-go-scheduled")!.trigger("click");
    await flushPromises();
    expect(pushSpy).toHaveBeenCalledWith({
      name: "bookkeeping-more",
      query: { tab: "scheduled", scheduledTab: "transfers" },
    });
  });

  it("新建目标填写计划月存：单次 create 原子携带 planned 与 account_ids，不触发 update（删除即变红）", async () => {
    const { wrapper, pushSpy } = await mountViewWithRouter();
    await findButtonByTestId(wrapper, "savings-goal-new").trigger("click");
    await flushPromises();

    await formInput("savings-goal-name").setValue("应急金");
    await formInput("savings-goal-amount").setValue("30000");
    await formInput("savings-goal-planned-monthly").setValue("2000");
    await saveButton().trigger("click");
    await flushPromises();

    const creates = mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_savings_goal");
    expect(creates).toHaveLength(1);
    expect(creates[0][1]).toMatchObject({
      input: {
        name: "应急金",
        target_amount_cents: 3_000_000,
        deadline: null,
        planned_monthly_cents: 200_000,
        account_ids: [],
      },
    });
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "update_savings_goal")).toBe(false);
    expect(wrapper.find('[data-testid="savings-goal-created-next-steps"]').exists()).toBe(true);

    await findButtonByTestId(wrapper, "savings-goal-next-transactions").trigger("click");
    await flushPromises();
    expect(pushSpy).toHaveBeenCalledWith({ name: "transactions" });
  });

  it("新建目标未填计划月存：只调用 create，不额外调用 update", async () => {
    const { wrapper } = await mountViewWithRouter();
    await findButtonByTestId(wrapper, "savings-goal-new").trigger("click");
    await flushPromises();

    await formInput("savings-goal-name").setValue("旅行基金");
    await formInput("savings-goal-amount").setValue("10000");
    await saveButton().trigger("click");
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_savings_goal")).toBe(true);
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "update_savings_goal")).toBe(false);
    expect(wrapper.find('[data-testid="savings-goal-created-next-steps"]').exists()).toBe(true);
  });

  it("新建目标单次 create 失败：报错且弹窗不关、不触发 update", async () => {
    const sink = makeFakeSink();
    registerToastSink(sink);
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        create_savings_goal: () => Promise.reject(new Error("boom")),
      },
    });
    const { wrapper } = await mountViewWithRouter();
    await findButtonByTestId(wrapper, "savings-goal-new").trigger("click");
    await flushPromises();

    await formInput("savings-goal-name").setValue("装修基金");
    await formInput("savings-goal-amount").setValue("60000");
    await formInput("savings-goal-planned-monthly").setValue("3000");
    await saveButton().trigger("click");
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "update_savings_goal")).toBe(false);
    expect(wrapper.findComponent(SavingsGoalFormModal).emitted("update:show")).toBeUndefined();
    expect(wrapper.find('[data-testid="savings-goal-created-next-steps"]').exists()).toBe(false);
  });

  it("定时功能关闭时隐藏去定时转账快捷入口", async () => {
    const { wrapper } = await mountViewWithRouter();
    const featureToggles = useFeatureToggleStore();
    featureToggles.setFeatureClosed("scheduled", true);
    await flushPromises();

    try {
      await findButtonByTestId(wrapper, "savings-goal-empty-guide-btn").trigger("click");
      await flushPromises();
      expect(bodyQuery('[data-testid="savings-goal-guide-go-scheduled"]')).toBeNull();
      expect(bodyQuery('[data-testid="savings-goal-guide-go-transactions"]')).not.toBeNull();
    } finally {
      featureToggles.setFeatureClosed("scheduled", false);
    }
  });
});

describe("SavingsGoalsView 多账户虚拟归集（#2488）", () => {
  const bank2 = makeAccount({ id: "acc-bank2", name: "招商银行卡", type: "bank" });
  const cash1 = makeAccount({ id: "acc-1", name: "现金", type: "cash" });

  async function seedAccounts(accounts: ReturnType<typeof makeAccount>[]) {
    const dispatcher = wireInvokeSeam({
      overrides: { ...VIEW_OVERRIDES, list_accounts: accounts },
      refreshReferenceStores: true,
    });
    await dispatcher.ready;
  }

  function accountsSelect(wrapper: ReturnType<typeof mountView>) {
    return wrapper
      .findAllComponents(NSelect)
      .find((c) => c.attributes("data-testid") === "savings-goal-accounts");
  }

  it("进行中列表：多账户标签、未估值持仓提示与已排除账户提示（点击进编辑）", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", account_ids: ["acc-1", "acc-bank2", "acc-old"] }),
        saved_cents: 100_000,
        remaining_cents: 900_000,
        unpriced_holdings_count: 2,
        excluded_account_ids: ["acc-old"],
      }),
    ];
    await seedAccounts([cash1, bank2]);
    const wrapper = mountView();
    await flushPromises();

    const tags = wrapper.find('[data-testid="savings-goal-accounts"]');
    expect(tags.exists()).toBe(true);
    expect(tags.text()).toContain("现金");
    expect(tags.text()).toContain("招商银行卡");
    expect(wrapper.text()).toContain("含 2 个未估值持仓");
    const excluded = wrapper.find('[data-testid="savings-goal-excluded-hint"]');
    expect(excluded.exists()).toBe(true);
    expect(excluded.text()).toContain("已归档或已删除");
    await excluded.trigger("click");
    await flushPromises();
    expect(bodyQuery('[data-testid="savings-goal-form-modal"]')).not.toBeNull();
  });

  it("关联账户标签可点达该账户流水（复用 AccountLink，#2552；删除接线即红）", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", account_ids: ["acc-1", "acc-bank2"] }),
      }),
    ];
    await seedAccounts([cash1, bank2]);
    const { wrapper, pushSpy } = await mountViewWithRouter();
    await flushPromises();
    const cell = wrapper.find('[data-testid="savings-goal-accounts"]');
    const btns = cell.findAll("button.account-link");
    expect(btns.map((b) => b.text())).toEqual(["现金", "招商银行卡"]);
    await btns[0].trigger("click");
    expect(pushSpy).toHaveBeenCalledWith({
      name: "transactions",
      query: { account: "acc-1" },
    });
  });

  it("关联投资账户标签直达投资明细（#2552 复用 #2544 分流）", async () => {
    const inv = makeAccount({ id: "acc-inv", name: "证券账户", type: "investment" });
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", account_ids: ["acc-inv"] }),
      }),
    ];
    await seedAccounts([inv]);
    const { wrapper, pushSpy } = await mountViewWithRouter();
    await flushPromises();
    const btn = wrapper.find('[data-testid="savings-goal-accounts"] button.account-link');
    expect(btn.text()).toBe("证券账户");
    await btn.trigger("click");
    expect(pushSpy).toHaveBeenCalledWith({
      name: "investments",
      query: { tab: "detail", account: "acc-inv" },
    });
  });

  it("归档列表：展示归档时刻余额快照与只读历史关联账户名单", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({
          id: "goal-arch",
          name: "旧目标",
          status: "archived",
          archived_saved_cents: 123_456,
          account_ids: ["acc-1", "acc-bank2"],
        }),
        saved_cents: 123_456,
        remaining_cents: 876_544,
      }),
    ];
    await seedAccounts([cash1, bank2]);
    const wrapper = mountView();
    await flushPromises();
    await expandArchived(wrapper);

    const names = wrapper.find('[data-testid="savings-goal-archived-accounts"]');
    expect(names.exists()).toBe(true);
    expect(names.text()).toContain("现金");
    expect(names.text()).toContain("招商银行卡");
    expect(wrapper.text()).toContain(formatAmount(123_456, undefined));
    expect(wrapper.text()).not.toContain(formatAmount(999_999, undefined));
  });

  it("编辑已绑已归档账户：保留可见已失效选项，保存不静默解绑，显式移除才解绑", async () => {
    const archivedAccount = makeAccount({
      id: "acc-arch",
      name: "旧卡",
      type: "bank",
      is_archived: true,
    });
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", account_ids: ["acc-arch"] }),
        saved_cents: 0,
        excluded_account_ids: ["acc-arch"],
      }),
    ];
    await seedAccounts([archivedAccount]);
    const wrapper = mountView();
    await flushPromises();
    await wrapper.find('[data-testid="savings-goal-excluded-hint"]').trigger("click");
    await flushPromises();

    const select = accountsSelect(wrapper);
    expect(select).toBeTruthy();
    expect(select!.props("value")).toEqual(["acc-arch"]);
    const staleOption = (select!.props("options") as { label: string; value: string }[]).find(
      (o) => o.value === "acc-arch",
    );
    expect(staleOption?.label).toContain(t("savingsGoals.form.accountsUnavailable"));

    await saveButton().trigger("click");
    await flushPromises();
    expect(document.body.textContent).toContain("旧卡 · 银行卡 · CNY（已失效，不再计入）");
    expect(bodyQuery('[data-testid="savings-goal-form-modal"]')).not.toBeNull();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "update_savings_goal")).toBe(false);
    expect(progress[0].goal.account_ids).toEqual(["acc-arch"]);

    select!.vm.$emit("update:value", []);
    await flushPromises();
    await saveButton().trigger("click");
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "update_savings_goal")).toBe(true);
    expect(progress[0].goal.account_ids).toEqual([]);
  });

  it("active 为空但 archived 非空：不再误显首次空态引导", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-arch", name: "旧目标", status: "archived" }),
        saved_cents: 100_000,
      }),
    ];
    const wrapper = mountView();
    await flushPromises();

    expect(wrapper.text()).toContain("暂无进行中目标");
    expect(wrapper.text()).not.toContain("开始设置您的攒钱目标");
    expect(wrapper.text()).not.toContain("旧目标");
    await expandArchived(wrapper);
    expect(wrapper.text()).toContain("旧目标");
  });

  it("取消归档冲突：toast 列出全部冲突账户名（非仅首参 id）", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({
          id: "goal-arch",
          name: "旧目标",
          status: "archived",
          account_ids: ["acc-1", "acc-bank2"],
        }),
        saved_cents: 100_000,
      }),
    ];
    const sink = makeFakeSink();
    registerToastSink(sink);
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        list_accounts: [cash1, bank2],
        unarchive_savings_goal: () =>
          Promise.reject({
            kind: "Invalid",
            code: "savings-goal.unarchive-account-conflict",
            message: "原关联账户已被其他进行中目标占用: acc-1",
            params: ["acc-1", "acc-bank2"],
          }),
      },
      refreshReferenceStores: true,
    });
    await useReferenceStore().refresh();
    const wrapper = mountView();
    await flushPromises();
    await expandArchived(wrapper);

    await findButtonByTestId(wrapper, "savings-goal-unarchive").trigger("click");
    await flushPromises();

    const errors = sink.error.mock.calls.map((c) => String(c[0])).join("\n");
    expect(errors).toContain("现金");
    expect(errors).toContain("招商银行卡");
  });

  it("表单候选：类型准入过滤、占用禁用标注、允许 0 账户空目标", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({
          id: "goal-occ",
          name: "占用目标",
          account_ids: ["acc-bank2"],
        }),
      }),
    ];
    await seedAccounts([
      cash1,
      bank2,
      makeAccount({ id: "acc-inv1", name: "证券户", type: "investment" }),
      makeAccount({ id: "acc-credit1", name: "信用卡", type: "credit" }),
      makeAccount({ id: "acc-hidden1", name: "黑洞户", type: "bank", is_hidden: true }),
      makeAccount({ id: "acc-arch1", name: "已归档户", type: "bank", is_archived: true }),
    ]);
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "savings-goal-new").trigger("click");
    await flushPromises();

    const select = accountsSelect(wrapper);
    expect(select, "关联账户多选器在场").toBeDefined();
    const options = select!.props("options") as Array<{
      label: string;
      value: string;
      disabled?: boolean;
    }>;
    const byValue = new Map(options.map((o) => [o.value, o]));
    expect([...byValue.keys()]).toContain("acc-1");
    expect([...byValue.keys()]).toContain("acc-inv1");
    expect([...byValue.keys()]).not.toContain("acc-credit1");
    expect([...byValue.keys()]).not.toContain("acc-hidden1");
    expect([...byValue.keys()]).not.toContain("acc-arch1");
    expect(byValue.get("acc-bank2")?.disabled).toBe(true);
    expect(byValue.get("acc-bank2")?.label).toContain("占用目标");

    await formInput("savings-goal-name").setValue("空目标");
    await formInput("savings-goal-amount").setValue("10000");
    await saveButton().trigger("click");
    await flushPromises();
    const creates = mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_savings_goal");
    expect(creates).toHaveLength(1);
    expect(creates[0][1]).toMatchObject({
      input: { account_ids: [], planned_monthly_cents: null },
    });
  });

  it("编辑时自身占用的账户可保留选中不被禁用", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", account_ids: ["acc-1"] }),
      }),
    ];
    await seedAccounts([cash1, bank2]);
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "savings-goal-edit").trigger("click");
    await flushPromises();

    const select = accountsSelect(wrapper);
    const options = select!.props("options") as Array<{ value: string; disabled?: boolean }>;
    expect(options.find((o) => o.value === "acc-1")?.disabled).not.toBe(true);
    expect(select!.props("value")).toEqual(["acc-1"]);
  });

  it("拉取失败时展示错误态与重试按钮且不误落空态，重试成功后恢复列表", async () => {
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        savings_goal_progress: () => Promise.reject(new Error("目标读取故障")),
      },
    });
    const wrapper = mountView();
    await flushPromises();

    const err = wrapper.find('[data-testid="savings-goal-load-error"]');
    expect(err.exists()).toBe(true);
    expect(err.text()).toContain("目标读取故障");
    expect(wrapper.find('[data-testid="savings-goal-empty-guide"]').exists()).toBe(false);

    progress = [
      makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "g-ok", name: "恢复目标" }) }),
    ];
    wireInvokeSeam({ overrides: VIEW_OVERRIDES });
    await findButtonByTestId(wrapper, "savings-goal-retry")!.trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-testid="savings-goal-load-error"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("恢复目标");
  });

  it("桌面档主表与归档表均传 scroll-x，避免窄桌面挤压裁切", async () => {
    setFakeMedia({ width: 1024, hover: "hover", pointer: "fine" });
    progress = [
      makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "g-1", status: "active" }) }),
      makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "g-2", status: "archived" }) }),
    ];
    const wrapper = mountView();
    await flushPromises();
    await expandArchived(wrapper);

    const tables = wrapper.findAllComponents(NDataTable);
    expect(tables).toHaveLength(2);
    expect(tables[0].props("scrollX")).toBe(1430);
    expect(tables[1].props("scrollX")).toBe(1000);
  });

  it("移动端精简为 3 列并使用 48x48 更多操作菜单，无重叠 tiny 行操作按钮", async () => {
    setFakeMedia({ width: 390, hover: "none", pointer: "coarse" });
    progress = [
      makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "g-1", name: "移动端目标" }) }),
    ];
    const wrapper = mountView();
    await flushPromises();

    const table = wrapper.findComponent(NDataTable);
    const cols = table.props("columns") as Array<{ key: string }>;
    expect(cols).toHaveLength(3);
    expect(wrapper.find('[data-testid="savings-goal-edit"]').exists()).toBe(false);

    const menuBtn = findButtonByTestId(wrapper, "savings-goal-row-menu")!;
    expect(menuBtn.exists()).toBe(true);
    expect((menuBtn.element as HTMLElement).style.width).toBe("48px");
    expect((menuBtn.element as HTMLElement).style.height).toBe("48px");

    await menuBtn.trigger("click");
    await flushPromises();
    expect(bodyQuery('[data-testid="savings-goal-edit"]')).not.toBeNull();
    expect(bodyQuery('[data-testid="savings-goal-archive"]')).not.toBeNull();
    expect(bodyQuery('[data-testid="savings-goal-delete"]')).not.toBeNull();
  });

  it("功能开关关闭 savingsGoals 时，?focus= 深链仍放行直达并高亮目标", async () => {
    progress = [
      makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-1", name: "买车基金" }) }),
      makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-2", name: "旅行基金" }) }),
    ];
    const featureToggles = useFeatureToggleStore();
    featureToggles.setFeatureClosed("savingsGoals", true);
    try {
      const router = createRouter({ history: createMemoryHistory(), routes });
      await router.push({ name: "savingsGoals", query: { focus: "goal-2" } });
      await router.isReady();
      expect(router.currentRoute.value.name).toBe("savingsGoals");
      const wrapper = mount(NDialogProvider, {
        global: { plugins: [router] },
        slots: { default: () => h(NMessageProvider, () => h(SavingsGoalsView)) },
      });
      await flushPromises();
      expect(wrapper.find('[data-goal-id="goal-2"]').classes()).toContain(
        "savings-goal-row-focused",
      );
    } finally {
      featureToggles.setFeatureClosed("savingsGoals", false);
    }
  });

  it("表单快速连续两次点击保存仅提交一次请求且提交中按钮禁用", async () => {
    const pending = deferred<string>();
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        create_savings_goal: () => pending.promise,
      },
    });
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "savings-goal-new").trigger("click");
    await flushPromises();

    await formInput("savings-goal-name").setValue("防重入目标");
    await formInput("savings-goal-amount").setValue("5000");
    await saveButton().trigger("click");
    await flushPromises();
    expect(saveButton().attributes("disabled")).toBeDefined();
    await saveButton().trigger("click");
    await flushPromises();

    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_savings_goal")).toHaveLength(1);
    pending.resolve("goal-new-1");
    await flushPromises();
  });

  it("引导弹窗使用中文账户类型名，不裸露英文枚举", async () => {
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "savings-goal-empty-guide-btn").trigger("click");
    await flushPromises();
    const modalText = bodyQuery('[data-testid="savings-goal-guide-modal"]')?.textContent ?? "";
    expect(modalText).toContain("现金、银行卡、电子钱包、投资、其他类型");
    expect(modalText).not.toContain("ewallet");
    expect(modalText).not.toContain("investment");
  });
});

describe("攒钱模块 UI 审查中优先级（编号 8–17）", () => {
  it("编号 8：隐私模式开启时进度条清零且百分比脱敏", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", target_amount_cents: 5_000_000 }),
        saved_cents: 2_000_000,
        remaining_cents: 3_000_000,
      }),
    ];
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.find('[data-testid="savings-goal-saved-progress"]').exists()).toBe(true);
    amountPrivacyEnabled.value = true;
    await nextTick();
    try {
      expect(wrapper.find('[data-testid="savings-goal-saved-percent"]').text()).toBe("••••");
      const bars = wrapper.findAllComponents(NProgress);
      expect(bars[0].props("percentage")).toBe(0);
    } finally {
      amountPrivacyEnabled.value = false;
      await nextTick();
    }
  });

  it("编号 11：顶部汇总卡与列表数据一致，隐私模式下金额脱敏", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", target_amount_cents: 5_000_000 }),
        saved_cents: 2_000_000,
        remaining_cents: 3_000_000,
      }),
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-2", name: "旅行基金", target_amount_cents: 1_000_000 }),
        saved_cents: 500_000,
        remaining_cents: 500_000,
      }),
    ];
    const wrapper = mountView();
    await flushPromises();
    const summary = wrapper.find('[data-testid="savings-goal-summary"]');
    expect(summary.exists()).toBe(true);
    expect(summary.find('[data-testid="savings-goal-summary-count"]').text()).toBe("2");
    expect(summary.find('[data-testid="savings-goal-summary-saved"]').text()).toContain(
      formatAmount(2_500_000),
    );
    expect(summary.find('[data-testid="savings-goal-summary-target"]').text()).toContain(
      formatAmount(6_000_000),
    );
    expect(summary.find('[data-testid="savings-goal-summary-remaining"]').text()).toContain(
      formatAmount(3_500_000),
    );
    expect(summary.find('[data-testid="savings-goal-summary-percent"]').text()).toBe("42%");
    amountPrivacyEnabled.value = true;
    await nextTick();
    try {
      expect(wrapper.find('[data-testid="savings-goal-summary-saved"]').text()).toBe("••••");
      expect(wrapper.find('[data-testid="savings-goal-summary-percent"]').text()).toBe("••••");
    } finally {
      amountPrivacyEnabled.value = false;
      await nextTick();
    }
  });

  it("编号 12：达成提示可点击直达计划页、推算引导附快捷按钮、页内常驻快捷入口", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", target_amount_cents: 1_000_000 }),
        saved_cents: 1_000_000,
        remaining_cents: 0,
        achieved: true,
        pace_monthly_cents: 100_000,
        pace_source: "plan",
      }),
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({
          id: "goal-2",
          name: "旅行基金",
          target_amount_cents: 1_000_000,
          deadline: null,
        }),
        saved_cents: 100_000,
        remaining_cents: 900_000,
      }),
    ];
    const { wrapper, pushSpy } = await mountViewWithRouter();
    const hintLink = wrapper.find('[data-testid="savings-goal-plan-hint-link"]');
    expect(hintLink.exists()).toBe(true);
    await hintLink.trigger("click");
    await flushPromises();
    expect(pushSpy).toHaveBeenCalledWith({
      name: "bookkeeping-more",
      query: { tab: "scheduled", scheduledTab: "transfers" },
    });
    const action = wrapper.find('[data-testid="savings-goal-projection-action"]');
    expect(action.exists()).toBe(true);
    await action.trigger("click");
    await flushPromises();
    expect(pushSpy).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="savings-goal-shortcut-transactions"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="savings-goal-shortcut-scheduled"]').exists()).toBe(true);
    await wrapper.find('[data-testid="savings-goal-shortcut-transactions"]').trigger("click");
    await flushPromises();
    expect(pushSpy).toHaveBeenCalledWith({ name: "transactions" });
  });

  it("编号 14：归档请求挂起期间按钮禁用且重复点击仅一次请求", async () => {
    const pending = deferred<unknown>();
    progress = [makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-1" }) })];
    wireInvokeSeam({
      overrides: { ...VIEW_OVERRIDES, archive_savings_goal: () => pending.promise },
    });
    const wrapper = mountView();
    await flushPromises();
    const archiveBtn = wrapper.find('[data-testid="savings-goal-archive"]');
    await archiveBtn.trigger("click");
    await flushPromises();
    expect(
      wrapper.find('[data-testid="savings-goal-archive"]').attributes("disabled"),
    ).toBeDefined();
    await wrapper.find('[data-testid="savings-goal-archive"]').trigger("click");
    await flushPromises();
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "archive_savings_goal")).toHaveLength(1);
    pending.resolve(undefined);
    await flushPromises();
  });

  it("编号 16：create 深链消费后清理 query，同页 focus 参数变化重新聚焦", async () => {
    progress = [
      makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-1", name: "买车基金" }) }),
      makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-2", name: "旅行基金" }) }),
    ];
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push({ name: "savingsGoals", query: { create: "1", name: "应急金" } });
    await router.isReady();
    const wrapper = mount(NDialogProvider, {
      global: { plugins: [router] },
      slots: { default: () => h(NMessageProvider, () => h(SavingsGoalsView)) },
    });
    await flushPromises();
    expect(router.currentRoute.value.query.create).toBeUndefined();
    expect(bodyQuery('[data-testid="savings-goal-form-modal"]')).not.toBeNull();
    await router.push({ name: "savingsGoals", query: { focus: "goal-2" } });
    await flushPromises();
    expect(wrapper.find('[data-goal-id="goal-2"]').classes()).toContain("savings-goal-row-focused");
  });

  it("编号 16：攒钱收纳后直达路由按 containment 转发到资产更多页", async () => {
    const sidebarOrder = useSidebarOrderStore();
    sidebarOrder.applyMoveIntoMore("savingsGoals");
    try {
      const router = createRouter({ history: createMemoryHistory(), routes });
      await router.push({ name: "savingsGoals" });
      await router.isReady();
      expect(router.currentRoute.value.name).toBe("assets-more");
      expect(router.currentRoute.value.query.tab).toBe("savingsGoals");
    } finally {
      sidebarOrder.applyMoveBackToSidebar("savingsGoals");
    }
  });

  it("编号 10：表单回车可提交、金额框带币种与数字键盘、字段错误内联呈现", async () => {
    const { wrapper } = await mountViewWithRouter();
    await findButtonByTestId(wrapper, "savings-goal-new").trigger("click");
    await flushPromises();
    await formInput("savings-goal-name").setValue("应急金");
    await saveButton().trigger("click");
    await flushPromises();
    const amountRoot = bodyQuery('[data-testid="savings-goal-amount"]')!;
    expect(amountRoot.classList.contains("n-input--error-status")).toBe(true);
    expect(formInput("savings-goal-amount").attributes("inputmode")).toBe("decimal");
    expect(formInput("savings-goal-planned-monthly").attributes("inputmode")).toBe("decimal");
    expect(saveButton().attributes("type")).toBe("submit");
    await formInput("savings-goal-amount").setValue("30000");
    const modal = bodyQuery('[data-testid="savings-goal-form-modal"]')!;
    await new DOMWrapper(modal.querySelector("form")!).trigger("submit");
    await flushPromises();
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_savings_goal")).toHaveLength(1);
  });

  it("编号 10：未保存内容点取消触发离开确认", async () => {
    const { wrapper } = await mountViewWithRouter();
    await findButtonByTestId(wrapper, "savings-goal-new").trigger("click");
    await flushPromises();
    await formInput("savings-goal-name").setValue("未保存的名字");
    const modal = bodyQuery('[data-testid="savings-goal-form-modal"]')!;
    const cancelBtn = [...modal.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === t("savingsGoals.form.cancel"),
    )!;
    await new DOMWrapper(cancelBtn).trigger("click");
    await flushPromises();
    expect(document.body.textContent).toContain(t("common.systemBack.dirtyTitle"));
  });

  it("编号 15：已失效关联账户警示与一键移除，移除后可正常保存", async () => {
    const dispatcher = wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        list_accounts: [makeAccount({ id: "acc-1", name: "现金", type: "cash" })],
      },
      refreshReferenceStores: true,
    });
    await dispatcher.ready;
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-1", account_ids: ["acc-old"] }),
        excluded_account_ids: ["acc-old"],
      }),
    ];
    const wrapper = mountView();
    await flushPromises();
    await wrapper.find('[data-testid="savings-goal-excluded-hint"]').trigger("click");
    await flushPromises();
    expect(bodyQuery('[data-testid="savings-goal-stale-alert"]')).not.toBeNull();
    await findBodyButtonByTestId("savings-goal-remove-stale")!.trigger("click");
    await flushPromises();
    expect(bodyQuery('[data-testid="savings-goal-stale-alert"]')).toBeNull();
    await saveButton().trigger("click");
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "update_savings_goal")).toBe(true);
    expect(progress[0].goal.account_ids).toEqual([]);
  });
});

describe("攒钱模块 UI 审查低优先级（编号 18–22）", () => {
  it("编号 18：主卡标题为进行中目标，已归档默认折叠带数量且可展开/收起，标题旁有冻结快照 InfoTip", async () => {
    progress = [
      makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-live", name: "买车基金" }) }),
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({ id: "goal-arch", name: "旧目标", status: "archived" }),
        saved_cents: 100_000,
      }),
    ];
    const wrapper = mountView();
    await flushPromises();

    expect(wrapper.text()).toContain("进行中目标");
    const toggle = wrapper.find('[data-testid="savings-goal-archived-toggle"]');
    expect(toggle.exists()).toBe(true);
    expect(toggle.attributes("aria-expanded")).toBe("false");
    expect(toggle.text()).toContain("已归档 (1)");
    expect(wrapper.find('[data-testid="savings-goal-archived-tip-info"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="savings-goal-archived-card"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain("旧目标");

    await toggle.trigger("click");
    await flushPromises();
    expect(
      wrapper.find('[data-testid="savings-goal-archived-toggle"]').attributes("aria-expanded"),
    ).toBe("true");
    expect(wrapper.text()).toContain("旧目标");

    await wrapper.find('[data-testid="savings-goal-archived-toggle"]').trigger("click");
    await flushPromises();
    expect(wrapper.text()).not.toContain("旧目标");
  });

  it("编号 19：定时功能关闭时空态不再展示步骤 3 强引导，恢复后出现（删除门控即红）", async () => {
    const { wrapper } = await mountViewWithRouter();
    const featureToggles = useFeatureToggleStore();
    const steps = wrapper.find('[data-testid="savings-goal-empty-steps"]');
    expect(steps.text()).toContain(t("savingsGoals.empty.steps.pace"));
    expect(steps.text()).not.toContain("记账 · 更多");

    featureToggles.setFeatureClosed("scheduled", true);
    try {
      await flushPromises();
      await nextTick();
      expect(steps.text()).not.toContain(t("savingsGoals.empty.steps.pace"));
      expect(steps.text()).toContain(t("savingsGoals.empty.steps.create"));
    } finally {
      featureToggles.setFeatureClosed("scheduled", false);
      await flushPromises();
    }
    expect(steps.text()).toContain(t("savingsGoals.empty.steps.pace"));
  });

  it("编号 20：桌面主表目标金额/已存/还差/截止日列有 sorter，按数值/日期排序后行序变化（删除 sorter 即红）", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({
          id: "g-big",
          name: "大目标",
          target_amount_cents: 9_000_000,
          deadline: "2028-01-01",
        }),
        saved_cents: 900_000,
        remaining_cents: 8_100_000,
      }),
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({
          id: "g-small",
          name: "小目标",
          target_amount_cents: 1_000_000,
          deadline: null,
        }),
        saved_cents: 100_000,
        remaining_cents: 900_000,
      }),
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({
          id: "g-mid",
          name: "中目标",
          target_amount_cents: 5_000_000,
          deadline: "2026-06-30",
        }),
        saved_cents: 500_000,
        remaining_cents: 4_500_000,
      }),
    ];
    const wrapper = mountView();
    await flushPromises();

    const cols = wrapper.findComponent(NDataTable).props("columns") as Array<{
      key: string;
      sorter?: (a: SavingsGoalProgress, b: SavingsGoalProgress) => number;
    }>;
    const byKey = new Map(cols.map((c) => [c.key, c]));
    for (const key of ["target_amount_cents", "saved_cents", "remaining_cents", "deadline"]) {
      expect(byKey.get(key)?.sorter, `${key} sorter`).toBeTypeOf("function");
    }
    const byTarget = [...progress].sort(byKey.get("target_amount_cents")!.sorter!);
    expect(byTarget.map((r) => r.goal.id)).toEqual(["g-small", "g-mid", "g-big"]);
    const byDeadline = [...progress].sort(byKey.get("deadline")!.sorter!);
    expect(byDeadline.map((r) => r.goal.id)).toEqual(["g-mid", "g-big", "g-small"]);
    const bySavedDesc = [...progress].sort(byKey.get("saved_cents")!.sorter!).reverse();
    expect(bySavedDesc[0].goal.id).toBe("g-big");
  });

  it("编号 20：已归档表补截止日列", async () => {
    progress = [
      makeSavingsGoalProgress({
        goal: makeSavingsGoal({
          id: "goal-arch",
          name: "旧目标",
          status: "archived",
          deadline: "2025-12-31",
        }),
        saved_cents: 100_000,
      }),
    ];
    const wrapper = mountView();
    await flushPromises();
    await expandArchived(wrapper);
    const archivedTable = wrapper.findAllComponents(NDataTable)[1];
    const cols = archivedTable.props("columns") as Array<{ key: string }>;
    expect(cols.map((c) => c.key)).toContain("deadline");
    expect(wrapper.text()).toContain("2025-12-31");
  });

  it("编号 22：桌面主表操作列加宽且 NSpace 显式 wrap:false（删配置即红）", async () => {
    progress = [makeSavingsGoalProgress({ goal: makeSavingsGoal({ id: "goal-1" }) })];
    const wrapper = mountView();
    await flushPromises();
    const cols = wrapper.findComponent(NDataTable).props("columns") as Array<{
      key: string;
      width?: number;
      render?: (row: SavingsGoalProgress) => unknown;
    }>;
    const actions = cols.find((c) => c.key === "actions");
    expect(actions?.width).toBeGreaterThanOrEqual(160);
    const vnode = actions!.render!(progress[0]) as { props?: Record<string, unknown> };
    expect(vnode.props?.wrap).toBe(false);
  });

  it("编号 21：关联账户选项标签含类型与币种，无可选账户时提示并可跳转账户页", async () => {
    const usdInvest = makeAccount({
      id: "acc-usd",
      name: "美股证券户",
      type: "investment",
      currency_code: "USD",
    });
    const dispatcher = wireInvokeSeam({
      overrides: { ...VIEW_OVERRIDES, list_accounts: [usdInvest] },
      refreshReferenceStores: true,
    });
    await dispatcher.ready;
    const { wrapper } = await mountViewWithRouter();
    await flushPromises();
    await findButtonByTestId(wrapper, "savings-goal-new").trigger("click");
    await flushPromises();

    const select = wrapper
      .findAllComponents(NSelect)
      .find((c) => c.attributes("data-testid") === "savings-goal-accounts");
    const options = select!.props("options") as Array<{ label: string; value: string }>;
    const usd = options.find((o) => o.value === "acc-usd");
    expect(usd?.label).toContain("美股证券户");
    expect(usd?.label).toContain("投资账户");
    expect(usd?.label).toContain("USD");
    expect(bodyQuery('[data-testid="savings-goal-no-accounts-hint"]')).toBeNull();
  });

  it("编号 21：无可选账户时展示提示文案且按钮跳转账户页（删除接线即红）", async () => {
    const dispatcher = wireInvokeSeam({
      overrides: { ...VIEW_OVERRIDES, list_accounts: [] },
      refreshReferenceStores: true,
    });
    await dispatcher.ready;
    const { wrapper, pushSpy } = await mountViewWithRouter();
    await flushPromises();
    await findButtonByTestId(wrapper, "savings-goal-new").trigger("click");
    await flushPromises();

    const hint = bodyQuery('[data-testid="savings-goal-no-accounts-hint"]');
    expect(hint).not.toBeNull();
    expect(hint!.textContent).toContain("账户");
    await findBodyButtonByTestId("savings-goal-go-accounts")!.trigger("click");
    await flushPromises();
    expect(pushSpy).toHaveBeenCalledWith({ name: "accounts" });
  });
});
