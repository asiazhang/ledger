import { reactive } from "vue";
import { afterEach, describe, it, expect, beforeEach, vi } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import {
  NDataTable,
  NForm,
  NProgress,
  NSelect,
  NInputNumber,
  NDatePicker,
  NModal,
  NRadioGroup,
} from "naive-ui";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { formatAmount } from "@ledger/money";
import { useReferenceStore } from "@/stores/reference";
import { todayStr } from "@ledger/utils/date";
import BudgetView from "@/views/BudgetView.vue";
import { messageApi } from "@ledger/test-support/message-mock";
import { makeFakeSink, resetToastSink } from "./factories";
import { registerToastSink } from "@ledger/loadable";
import { findButton, findBodyButton } from "@ledger/test-support/dom";
import { accentColor } from "@ledger/theme/overrides";
import { useAppStore } from "@/stores/app";
import type { BudgetAnnualSummary, BudgetProgress, Category } from "@ledger/types";
import { CATEGORY_DRILLDOWN_KINDS } from "@/transaction/useTransactionFilter";

const pushMock = vi.fn();
const replaceMock = vi.fn();
const routeMock = reactive<{ query: Record<string, string | undefined> }>({ query: {} });
vi.mock("vue-router", () => ({
  useRoute: () => routeMock,
  useRouter: () => ({ push: pushMock, replace: replaceMock }),
}));

const mockCategories: Category[] = [
  {
    id: "cat-1",
    name: "餐饮",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
  {
    id: "cat-1-sub",
    name: "早餐",
    kind: "expense",
    parent_id: "cat-1",
    icon: null,
    sort_order: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
  {
    id: "cat-2",
    name: "工资",
    kind: "income",
    parent_id: null,
    icon: null,
    sort_order: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
  {
    id: "cat-2-sub",
    name: "理财收益",
    kind: "income",
    parent_id: "cat-2",
    icon: null,
    sort_order: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
  {
    id: "cat-deleted",
    name: "旧分类",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: true,
  },
];

const REFERENCE_OVERRIDES = { list_categories: mockCategories };

const EMPTY_ANNUAL_SUMMARY: BudgetAnnualSummary = {
  annual_budget_total_cents: 0,
  spent_cents: 0,
  over_budget: false,
};

const mockProgress: BudgetProgress = {
  budget: {
    id: "budget-1",
    category_id: "cat-1",
    period: "monthly",
    amount_cents: 50000,
    start_date: "2026-07-01",
    created_at: "2026-07-01T00:00:00Z",
    updated_at: "2026-07-01T00:00:00Z",
    version: 1,
    device_id: "dev-1",
    is_deleted: false,
  },
  category_name: "餐饮",
  target_cents: 50000,
  spent_cents: 20000,
  over_budget: false,
};

const subProgress: BudgetProgress = {
  budget: { ...mockProgress.budget, id: "budget-sub", category_id: "cat-1-sub" },
  category_name: "早餐",
  target_cents: 50000,
  spent_cents: 12000,
  over_budget: false,
};

const orphanProgress: BudgetProgress = {
  budget: { ...mockProgress.budget, id: "budget-orphan", category_id: "cat-deleted" },
  category_name: "旧分类",
  target_cents: 50000,
  spent_cents: 3000,
  over_budget: false,
};

const unknownProgress: BudgetProgress = {
  budget: { ...mockProgress.budget, id: "budget-unknown", category_id: "cat-gone" },
  category_name: "未分类",
  target_cents: 50000,
  spent_cents: 1000,
  over_budget: false,
};

function currentMonthRange() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const mm = String(m + 1).padStart(2, "0");
  const last = String(new Date(y, m + 1, 0).getDate()).padStart(2, "0");
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${last}` };
}

function dayOfYear(now = new Date()) {
  return Math.round(
    (Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) -
      Date.UTC(now.getFullYear(), 0, 0)) /
      86_400_000,
  );
}

async function mountView() {
  const wrapper = mount(BudgetView);
  await flushPromises();
  return wrapper;
}

function pickCategory(wrapper: Awaited<ReturnType<typeof mountView>>, id: string) {
  wrapper.findComponent(NSelect).vm.$emit("update:value", id);
}

async function submitAmount(wrapper: Awaited<ReturnType<typeof mountView>>, amount: number) {
  wrapper.findComponent(NInputNumber).vm.$emit("update:value", amount);
  const add = findButton(wrapper, "添加", { exact: true });
  expect(add, "应存在「添加」按钮").toBeDefined();
  await add!.trigger("click");
  await flushPromises();
}

async function openEditModal(wrapper: Awaited<ReturnType<typeof mountView>>) {
  const edit = findButton(wrapper, "编辑", { exact: true });
  expect(edit, "操作列应存在「编辑」按钮").toBeDefined();
  await edit!.trigger("click");
  await flushPromises();
}

function bodyButton(text: string, label: string) {
  const btn = findBodyButton(text, { exact: true });
  expect(btn, `应存在「${text}」按钮（${label}）`).toBeDefined();
  return btn!.element;
}

beforeEach(async () => {
  pushMock.mockReset();
  replaceMock.mockReset();
  routeMock.query = {};
  resetToastSink();
  wireInvokeSeam({
    defaults: {
      budget_annual_summary: EMPTY_ANNUAL_SUMMARY,
      budget_progress: [],
      report_date_range: { min_date: null, max_date: null },
    },
    overrides: { ...REFERENCE_OVERRIDES },
  });
  const store = useReferenceStore();
  await store.refresh();
});

afterEach(() => {
  resetToastSink();
});

describe("BudgetView 加载失败治愈（issue #1008）", () => {
  it("清单加载失败：默认策略弹裸 errorMessage（治愈原 try/finally 无 catch 的静默失败）", async () => {
    const sink = makeFakeSink();
    registerToastSink(sink);
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: [] },
      overrides: {
        ...REFERENCE_OVERRIDES,
        budget_progress: () => Promise.reject(new Error("数据库不可用")),
      },
    });
    await mountView();
    expect(sink.error).toHaveBeenCalledWith("数据库不可用");
  });
});

describe("BudgetView 预算表单（issue #183）", () => {
  it("分类下拉提供全部支出分类（顶级+子分类），子分类 label 为「父 > 子」路径名；收入分类（无论层级）不可选（issue #356）", async () => {
    const wrapper = await mountView();
    const options = wrapper.findComponent(NSelect).props("options") as {
      label: string;
      value: string;
    }[];
    expect(options).toEqual([
      { label: "餐饮", value: "cat-1" },
      { label: "餐饮 > 早餐", value: "cat-1-sub" },
    ]);
  });

  it("子分类选项：输入父名或子名的拼音均可命中（issue #356）", async () => {
    const wrapper = await mountView();
    const select = wrapper.findComponent(NSelect);
    const filter = select.props("filter") as (
      pattern: string,
      option: { label: string },
    ) => boolean;
    const sub = (select.props("options") as { label: string; value: string }[]).find(
      (o) => o.value === "cat-1-sub",
    );
    expect(sub, "下拉应包含子分类选项").toBeDefined();
    expect(filter("cy", sub!)).toBe(true);
    expect(filter("zc", sub!)).toBe(true);
    expect(filter("早餐", sub!)).toBe(true);
  });

  it("表单无日期选择器（issue #184：设置预算只剩分类与金额）", async () => {
    const wrapper = await mountView();
    expect(wrapper.findComponent(NDatePicker).exists()).toBe(false);
  });

  it("金额非正前置拦截，不发起后端调用", async () => {
    const wrapper = await mountView();
    pickCategory(wrapper, "cat-1");
    await submitAmount(wrapper, 0);
    expect(messageApi.warning).toHaveBeenCalledWith("预算金额必须为正数");
    expect(mockInvoke).not.toHaveBeenCalledWith("create_budget", expect.anything());
  });

  it("提交成功清空表单并提示；start_date 仅作记录字段传创建当日（issue #184）", async () => {
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: [] },
      overrides: {
        ...REFERENCE_OVERRIDES,
        create_budget: () => Promise.resolve("budget-1"),
      },
    });
    const wrapper = await mountView();
    pickCategory(wrapper, "cat-1");
    await submitAmount(wrapper, 500);
    expect(mockInvoke).toHaveBeenCalledWith("create_budget", {
      input: {
        category_id: "cat-1",
        period: "monthly",
        amount_cents: 50000,
        start_date: todayStr(),
      },
    });
    expect(messageApi.success).toHaveBeenCalledWith("已创建预算");
  });

  it("周期默认月度，可选年度并随提交载荷上送（issue #1946）", async () => {
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: [] },
      overrides: {
        ...REFERENCE_OVERRIDES,
        create_budget: () => Promise.resolve("budget-1"),
      },
    });
    const wrapper = await mountView();
    const radio = wrapper.findComponent(NRadioGroup);
    expect(radio.exists()).toBe(true);
    expect(radio.props("value")).toBe("monthly");
    pickCategory(wrapper, "cat-1");
    radio.vm.$emit("update:value", "yearly");
    await submitAmount(wrapper, 100);
    expect(mockInvoke).toHaveBeenCalledWith("create_budget", {
      input: {
        category_id: "cat-1",
        period: "yearly",
        amount_cents: 10000,
        start_date: todayStr(),
      },
    });
  });

  it("查重失败把后端中文错误清晰呈现，提示引导编辑已有预算（issue #184）", async () => {
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: [] },
      overrides: {
        ...REFERENCE_OVERRIDES,
        create_budget: () =>
          Promise.reject({ kind: "Invalid", message: "该分类已存在按月预算，可编辑该预算的金额" }),
      },
    });
    const wrapper = await mountView();
    pickCategory(wrapper, "cat-1");
    await submitAmount(wrapper, 100);
    expect(messageApi.error).toHaveBeenCalledWith(
      "创建失败: 该分类已存在按月预算，可编辑该预算的金额",
    );
  });
});

describe("BudgetView 子分类预算路径名呈现与孤儿回退（issue #356）", () => {
  it("预算执行列表对子分类预算显示「父 > 子」路径名", async () => {
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: [subProgress] },
      overrides: { ...REFERENCE_OVERRIDES },
    });
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("餐饮 > 早餐");
  });

  it("编辑弹窗分类只读行显示路径名", async () => {
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: [subProgress] },
      overrides: { ...REFERENCE_OVERRIDES },
    });
    const wrapper = await mountView();
    await openEditModal(wrapper);
    expect(document.body.textContent).toContain("餐饮 > 早餐");
  });

  it("孤儿预算（分类已删）显示「分类已删」徽标，编辑弹窗给出删除或重建引导（issue #2324）", async () => {
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: [orphanProgress] },
      overrides: { ...REFERENCE_OVERRIDES },
    });
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("分类已删");
    expect(wrapper.text()).not.toContain("未分类");
    await openEditModal(wrapper);
    expect(document.body.textContent).toContain("分类已删");
    expect(document.body.textContent).toContain("请删除此预算");
  });

  it("真未分类回退行（分类不在参考数据内）只显示「未分类」且不带「分类已删」徽标（issue #2324）", async () => {
    wireInvokeSeam({
      defaults: {
        budget_annual_summary: EMPTY_ANNUAL_SUMMARY,
        budget_progress: [unknownProgress],
      },
      overrides: { ...REFERENCE_OVERRIDES },
    });
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("未分类");
    expect(wrapper.text()).not.toContain("分类已删");
  });

  it("路径名呈现与孤儿回退在同一列表共存（父预算 + 子预算 + 孤儿）", async () => {
    wireInvokeSeam({
      defaults: {
        budget_annual_summary: EMPTY_ANNUAL_SUMMARY,
        budget_progress: [mockProgress, subProgress, orphanProgress, unknownProgress],
      },
      overrides: { ...REFERENCE_OVERRIDES },
    });
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("餐饮");
    expect(wrapper.text()).toContain("餐饮 > 早餐");
    expect(wrapper.text()).toContain("分类已删");
    expect(wrapper.text()).toContain("未分类");
  });
});

describe("BudgetView 编辑预算（issue #184 金额 / issue #1946 周期）", () => {
  it("桌面周期列渲染本地化标签，不再显示原始 monthly/yearly（issue #1946）", async () => {
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: [mockProgress] },
      overrides: { ...REFERENCE_OVERRIDES },
    });
    const wrapper = await mountView();
    const tableText = wrapper.findComponent(NDataTable).text();
    expect(tableText).toContain("按月");
    expect(tableText, "原始枚举值不得直接渲染").not.toContain("monthly");
  });

  it("弹窗金额与周期可改（issue #1946），分类只读、无日期选择器", async () => {
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: [mockProgress] },
      overrides: { ...REFERENCE_OVERRIDES },
    });
    const wrapper = await mountView();
    expect(wrapper.text()).not.toContain("开始日期");
    await openEditModal(wrapper);
    const modal = wrapper.findComponent(NModal);
    expect(modal.exists()).toBe(true);
    expect(modal.findAllComponents(NInputNumber).length).toBe(1);
    expect(modal.findComponent(NSelect).exists()).toBe(false);
    expect(modal.findComponent(NDatePicker).exists()).toBe(false);
    const radio = modal.findComponent(NRadioGroup);
    expect(radio.exists()).toBe(true);
    expect(radio.props("value")).toBe("monthly");
    expect(document.body.textContent).toContain("餐饮");
    expect(document.body.textContent).toContain("按月");
  });

  it("弹窗回填当前金额，保存调用 update_budget 并刷新列表", async () => {
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: [mockProgress] },
      overrides: {
        ...REFERENCE_OVERRIDES,
        update_budget: () => Promise.resolve(null),
      },
    });
    const wrapper = await mountView();
    await openEditModal(wrapper);
    const modal = wrapper.findComponent(NModal);
    const input = modal.findComponent(NInputNumber);
    expect(input.props("value")).toBe(500);
    input.vm.$emit("update:value", 800);
    const save = bodyButton("保存", "编辑弹窗");
    save.click();
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("update_budget", {
      id: "budget-1",
      input: { amount_cents: 80000, period: "monthly" },
    });
    expect(messageApi.success).toHaveBeenCalledWith("已更新预算");
    expect(messageApi.error).not.toHaveBeenCalled();
  });

  it("进度旁实际百分比可超 100 并转红（#2302）", async () => {
    wireInvokeSeam({
      defaults: {
        budget_annual_summary: EMPTY_ANNUAL_SUMMARY,
        budget_progress: [{ ...mockProgress, spent_cents: 62500, over_budget: true }],
      },
      overrides: { ...REFERENCE_OVERRIDES },
    });
    const wrapper = await mountView();
    const percent = wrapper.find('[data-testid="budget-progress-percent"]');
    expect(percent.exists()).toBe(true);
    expect(percent.text()).toBe("125%");
    expect(percent.attributes("style") ?? "").toContain("#d03050");
    const bar = wrapper.findComponent(NProgress);
    expect(bar.props("percentage")).toBe(100);
  });

  it("编辑改周期时提示按新周期重算已支出，未改时不显示（#2302）", async () => {
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: [mockProgress] },
      overrides: { ...REFERENCE_OVERRIDES, update_budget: () => Promise.resolve(null) },
    });
    const wrapper = await mountView();
    await openEditModal(wrapper);
    expect(
      document.body.querySelector('[data-testid="budget-edit-period-change-hint"]'),
    ).toBeNull();
    const modal = wrapper.findComponent(NModal);
    modal.findComponent(NRadioGroup).vm.$emit("update:value", "yearly");
    await flushPromises();
    const hint = document.body.querySelector('[data-testid="budget-edit-period-change-hint"]');
    expect(hint).not.toBeNull();
    expect(hint!.textContent).toContain("按新周期重算已支出");
  });

  it("弹窗切换周期为按年后保存，载荷携带新周期（issue #1946）", async () => {
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: [mockProgress] },
      overrides: {
        ...REFERENCE_OVERRIDES,
        update_budget: () => Promise.resolve(null),
      },
    });
    const wrapper = await mountView();
    await openEditModal(wrapper);
    const modal = wrapper.findComponent(NModal);
    modal.findComponent(NRadioGroup).vm.$emit("update:value", "yearly");
    bodyButton("保存", "编辑弹窗").click();
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("update_budget", {
      id: "budget-1",
      input: { amount_cents: 50000, period: "yearly" },
    });
    expect(messageApi.success).toHaveBeenCalledWith("已更新预算");
  });

  it("弹窗金额非正前置拦截，不发起后端调用", async () => {
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: [mockProgress] },
      overrides: { ...REFERENCE_OVERRIDES },
    });
    const wrapper = await mountView();
    await openEditModal(wrapper);
    const modal = wrapper.findComponent(NModal);
    modal.findComponent(NInputNumber).vm.$emit("update:value", 0);
    bodyButton("保存", "编辑弹窗").click();
    await flushPromises();
    expect(messageApi.warning).toHaveBeenCalledWith("预算金额必须为正数");
    expect(mockInvoke).not.toHaveBeenCalledWith("update_budget", expect.anything());
  });

  it("保存失败把后端错误清晰呈现", async () => {
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: [mockProgress] },
      overrides: {
        ...REFERENCE_OVERRIDES,
        update_budget: () => Promise.reject({ kind: "NotFound", message: "预算不存在: budget-1" }),
      },
    });
    const wrapper = await mountView();
    await openEditModal(wrapper);
    bodyButton("保存", "编辑弹窗").click();
    await flushPromises();
    expect(messageApi.error).toHaveBeenCalledWith("更新失败: 预算不存在: budget-1");
  });
});

describe("BudgetView 移动档（issue #848 / ADR-0088 决策 11 票⑧，词汇表「窗口分级」）", () => {
  function wireRows() {
    const over: typeof mockProgress = {
      ...mockProgress,
      budget: { ...mockProgress.budget, id: "budget-over", amount_cents: 10000 },
      target_cents: 10000,
      category_name: "餐饮",
      spent_cents: 12000,
      over_budget: true,
    };
    wireInvokeSeam({
      defaults: {
        budget_annual_summary: EMPTY_ANNUAL_SUMMARY,
        budget_progress: [over, mockProgress],
      },
      overrides: { ...REFERENCE_OVERRIDES },
    });
    return [over, mockProgress];
  }

  function tableOf(wrapper: Awaited<ReturnType<typeof mountView>>) {
    return wrapper.findComponent(NDataTable);
  }

  it("桌面档零变化：七列、新增表单行内横排（回归红线）", async () => {
    wireRows();
    const wrapper = await mountView();
    expect((tableOf(wrapper).props("columns") as unknown[]).length).toBe(7);
    expect(wrapper.findComponent(NForm).props("inline")).toBe(true);
  });

  it("全列声明 width/minWidth 且 scroll-x = 列宽总和下限，桌面与平板横屏均生效", async () => {
    wireRows();
    for (const width of [1024, 1280]) {
      setFakeMedia({ width });
      const wrapper = await mountView();
      const columns = tableOf(wrapper).props("columns") as Array<{
        width?: number;
        minWidth?: number;
      }>;
      for (const c of columns) {
        expect(typeof c.width === "number" || typeof c.minWidth === "number").toBe(true);
      }
      const fixedSum = columns.reduce((sum, c) => sum + Math.max(c.width ?? 0, c.minWidth ?? 0), 0);
      expect(fixedSum).toBeGreaterThanOrEqual(800);
      expect(tableOf(wrapper).props("scrollX")).toBe(fixedSum);
      wrapper.unmount();
    }
  });

  it("移动档列结构三分：分类（周期/状态并入副行）、进度（含已支/预算文案）、操作——窄屏无横向滚动前提", async () => {
    setFakeMedia({ width: 600 });
    wireRows();
    const wrapper = await mountView();
    const columns = tableOf(wrapper).props("columns") as Array<{
      key?: string;
      width?: number;
      minWidth?: number;
    }>;
    expect(columns.map((c) => c.key)).toEqual(["category_name", "progress", "actions"]);
    for (const c of columns) {
      expect(typeof c.width === "number" || typeof c.minWidth === "number").toBe(true);
    }
    const fixedSum = columns.reduce((sum, c) => sum + Math.max(c.width ?? 0, c.minWidth ?? 0), 0);
    expect(fixedSum).toBeGreaterThanOrEqual(380);
    expect(tableOf(wrapper).props("scrollX")).toBe(fixedSum);
    const rows = wrapper.findAll(".n-data-table-tbody .n-data-table-tr");
    expect(rows[0].text()).toContain("按月");
    expect(rows[0].text()).toContain("超支");
    expect(rows[1].text()).toContain("正常");
    expect(rows[1].text()).toContain(`已支出 ${formatAmount(20000)} / ${formatAmount(50000)}`);
  });

  it("移动档进度语义零变化：超支行进度条 error、正常行 success（同一命令输出，仅布局适配）", async () => {
    setFakeMedia({ width: 600 });
    wireRows();
    const wrapper = await mountView();
    const bars = wrapper.find(".n-data-table").findAllComponents(NProgress);
    expect(bars.length).toBe(2);
    expect(bars[0].props("status")).toBe("error");
    expect(bars[0].props("percentage")).toBe(100);
    expect(bars[1].props("status")).toBe("success");
    expect(bars[1].props("percentage")).toBe(40);
  });

  it("移动档操作 48px 触控目标（ADR-0088 全局验收基线）；编辑/删除语义不变", async () => {
    setFakeMedia({ width: 600 });
    wireRows();
    const wrapper = await mountView();
    for (const text of ["编辑", "删除"]) {
      const btn = findButton(wrapper, text, { exact: true });
      expect(btn, `应存在「${text}」按钮`).toBeDefined();
      const el = btn!.element as HTMLElement;
      expect(el.style.minWidth).toBe("48px");
      expect(el.style.minHeight).toBe("48px");
    }
    await openEditModal(wrapper);
    expect(wrapper.findComponent(NModal).exists()).toBe(true);
    await findButton(wrapper, "删除", { exact: true })!.trigger("click");
    await flushPromises();
    const positive = document.body.querySelector(".n-popconfirm .n-button--primary-type");
    expect(positive).not.toBeNull();
    (positive as HTMLButtonElement).click();
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("delete_budget", { id: "budget-over" });
  });

  it("跨断点缩窗实时换列（七列 ⇄ 三列）", async () => {
    wireRows();
    const wrapper = await mountView();
    expect((tableOf(wrapper).props("columns") as unknown[]).length).toBe(7);
    setFakeMedia({ width: 600 });
    await flushPromises();
    expect((tableOf(wrapper).props("columns") as unknown[]).length).toBe(3);
    setFakeMedia({ width: 1280 });
    await flushPromises();
    expect((tableOf(wrapper).props("columns") as unknown[]).length).toBe(7);
  });

  it("移动档新增预算表单纵排（标签上置 + 控件满宽），桌面横排不变", async () => {
    setFakeMedia({ width: 600 });
    const wrapper = await mountView();
    await wrapper.get('[data-testid="budget-create-open"]').trigger("click");
    await flushPromises();
    const form = wrapper.findComponent(NForm);
    expect(form.props("inline")).toBe(false);
    expect(form.props("labelPlacement")).toBe("top");
  });

  it("移动档：新增预算靠 + 按钮打开 AppModal（issue #2389），桌面档无此按钮", async () => {
    setFakeMedia({ width: 600 });
    wireRows();
    const mobile = await mountView();
    const openBtn = mobile.get('[data-testid="budget-create-open"]');
    expect(openBtn.text()).toContain("新增预算");
    await openBtn.trigger("click");
    await flushPromises();
    expect(mobile.findAllComponents(NModal).some((m) => m.props("show"))).toBe(true);
    mobile.unmount();

    setFakeMedia({ width: 1280 });
    wireRows();
    const desktop = await mountView();
    expect(desktop.find('[data-testid="budget-create-open"]').exists()).toBe(false);
  });
});

describe("预算年度汇总卡（issue #1948）", () => {
  const annualSummary = (partial: Partial<BudgetAnnualSummary>): BudgetAnnualSummary => ({
    annual_budget_total_cents: 600000,
    spent_cents: 240000,
    over_budget: false,
    ...partial,
  });

  function wireSummary(summary: BudgetAnnualSummary) {
    wireInvokeSeam({
      defaults: { budget_annual_summary: summary, budget_progress: [mockProgress] },
      overrides: { ...REFERENCE_OVERRIDES },
    });
  }

  function cardOf(wrapper: Awaited<ReturnType<typeof mountView>>) {
    return wrapper.find('[data-testid="budget-annual-summary"]');
  }

  it("显示年度预算总额（年化口径）与本年已支，正常态进度条为品牌琥珀强调色（非 success 薄荷）", async () => {
    wireSummary(annualSummary({}));
    const wrapper = await mountView();
    const card = cardOf(wrapper);
    expect(card.exists()).toBe(true);
    expect(card.text()).toContain("年度预算总额");
    expect(card.text()).toContain(formatAmount(600000));
    expect(card.text()).toContain("本年已支");
    expect(card.text()).toContain(formatAmount(240000));
    expect(card.text()).toContain("正常");
    expect(card.text()).not.toContain("已超标");
    const bar = card.findComponent(NProgress);
    expect(bar.props("status")).not.toBe("success");
    expect(bar.props("color")).toBe(accentColor(useAppStore().theme).base);
    expect(bar.props("percentage")).toBe(40);
  });

  it("已支超过年化总额：标签转「已超标」、进度条转 error、百分比封顶 100", async () => {
    wireSummary(
      annualSummary({
        annual_budget_total_cents: 600000,
        spent_cents: 810000,
        over_budget: true,
      }),
    );
    const wrapper = await mountView();
    const card = cardOf(wrapper);
    expect(card.text()).toContain("已超标");
    expect(card.text()).toContain(formatAmount(810000));
    const bar = card.findComponent(NProgress);
    expect(bar.props("status")).toBe("error");
    expect(bar.props("percentage")).toBe(100);
  });

  it("移动档同一口径：数字不变，仅字号分档（桌面 26px / 移动 19px）", async () => {
    wireSummary(annualSummary({}));
    const desktop = await mountView();
    const fontSizes = (w: Awaited<ReturnType<typeof mountView>>) =>
      cardOf(w)
        .findAll(".n-text")
        .map((t) => (t.element as HTMLElement).style.fontSize);
    expect(fontSizes(desktop)).toContain("26px");

    setFakeMedia({ width: 600 });
    await flushPromises();
    expect(cardOf(desktop).text()).toContain(formatAmount(600000));
    expect(fontSizes(desktop)).toContain("19px");
    expect(fontSizes(desktop)).not.toContain("26px");
    setFakeMedia({ width: 1280 });
    await flushPromises();
  });

  it("年度汇总补还剩金额：正常态显示还剩总额差额", async () => {
    wireSummary(annualSummary({}));
    const wrapper = await mountView();
    const line = wrapper.find('[data-testid="budget-summary-remaining"]');
    expect(line.exists()).toBe(true);
    expect(line.text()).toContain("还剩");
    expect(line.text()).toContain(formatAmount(360000));
  });

  it("年度汇总补已超金额：超支态显示超出额而非还剩", async () => {
    wireSummary(
      annualSummary({ annual_budget_total_cents: 600000, spent_cents: 810000, over_budget: true }),
    );
    const wrapper = await mountView();
    const line = wrapper.find('[data-testid="budget-summary-remaining"]');
    expect(line.text()).toContain("已超");
    expect(line.text()).toContain(formatAmount(210000));
    expect(line.text()).not.toContain("还剩");
  });

  it("无预算时汇总卡不渲染误导零值、列表显示空态引导（#2302）", async () => {
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: [] },
      overrides: { ...REFERENCE_OVERRIDES },
    });
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="budget-annual-summary"]').exists()).toBe(false);
    const empty = wrapper.find('[data-testid="budget-empty-guide"]');
    expect(empty.exists()).toBe(true);
    expect(empty.text()).toContain("还没有预算");
  });

  it("桌面档「已支出」列头带 ⓘ 且周期选择下有动态 hint（#2308）", async () => {
    wireSummary(annualSummary({}));
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="budget-spent-info"]').exists()).toBe(true);
    const hint = wrapper.get('[data-testid="budget-period-hint"]');
    expect(hint.text()).toContain("只统计当月");
    expect(hint.text()).toContain("父分类含子类");
  });
});

describe("BudgetView 已过天数与行下钻（issue #2324）", () => {
  const yearlyProgress: BudgetProgress = {
    ...mockProgress,
    budget: { ...mockProgress.budget, id: "budget-yearly", period: "yearly" },
  };

  function wireRows(rows: BudgetProgress[]) {
    wireInvokeSeam({
      defaults: { budget_annual_summary: EMPTY_ANNUAL_SUMMARY, budget_progress: rows },
      overrides: { ...REFERENCE_OVERRIDES },
    });
  }

  it("桌面周期列显示「已过 X/Y 天」确定性事实：月度按当月、年度按当年天数", async () => {
    wireRows([mockProgress, yearlyProgress]);
    const wrapper = await mountView();
    const now = new Date();
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const totalYearDays = dayOfYear(new Date(now.getFullYear(), 11, 31));
    expect(wrapper.text()).toContain(`已过 ${now.getDate()}/${lastDay} 天`);
    expect(wrapper.text()).toContain(`已过 ${dayOfYear(now)}/${totalYearDays} 天`);
  });

  it("已支出金额可点击下钻：路由参数带该分类与当月起止、收支类型集合", async () => {
    wireRows([mockProgress]);
    const wrapper = await mountView();
    const spent = findButton(wrapper, formatAmount(20000), { exact: true });
    expect(spent, "已支出金额应为可点击控件").toBeDefined();
    await spent!.trigger("click");
    await flushPromises();
    const range = currentMonthRange();
    expect(pushMock).toHaveBeenCalledWith({
      name: "transactions",
      query: {
        category: "cat-1",
        dateFrom: range.from,
        dateTo: range.to,
        kinds: CATEGORY_DRILLDOWN_KINDS,
      },
    });
  });

  it("年度预算下钻区间取当年首尾，与后端已支出口径同界", async () => {
    wireRows([yearlyProgress]);
    const wrapper = await mountView();
    const spent = findButton(wrapper, formatAmount(20000), { exact: true });
    expect(spent).toBeDefined();
    await spent!.trigger("click");
    await flushPromises();
    const y = new Date().getFullYear();
    expect(pushMock).toHaveBeenCalledWith({
      name: "transactions",
      query: {
        category: "cat-1",
        dateFrom: `${y}-01-01`,
        dateTo: `${y}-12-31`,
        kinds: CATEGORY_DRILLDOWN_KINDS,
      },
    });
  });

  it("移动档分类副行同显已过天数，已支出文案可点击下钻", async () => {
    setFakeMedia({ width: 600 });
    wireRows([mockProgress]);
    const wrapper = await mountView();
    const now = new Date();
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    expect(wrapper.text()).toContain(`按月 · 已过 ${now.getDate()}/${lastDay} 天`);
    const spent = findButton(
      wrapper,
      `已支出 ${formatAmount(20000)} / ${formatAmount(50000)} · 40%`,
      {
        exact: true,
      },
    );
    expect(spent, "移动档已支出口径文案应可点击").toBeDefined();
    await spent!.trigger("click");
    await flushPromises();
    const range = currentMonthRange();
    expect(pushMock).toHaveBeenCalledWith({
      name: "transactions",
      query: {
        category: "cat-1",
        dateFrom: range.from,
        dateTo: range.to,
        kinds: CATEGORY_DRILLDOWN_KINDS,
      },
    });
  });
});

describe("BudgetView 往年预算回顾（ADR-0029）", () => {
  const thisYear = new Date().getFullYear();
  const lastYear = thisYear - 1;
  const twoYearsAgo = thisYear - 2;

  const pastMonthlyProgress: BudgetProgress = {
    ...mockProgress,
    target_cents: 600000,
    spent_cents: 450000,
    over_budget: false,
  };
  const pastYearlyProgress: BudgetProgress = {
    ...mockProgress,
    budget: { ...mockProgress.budget, id: "budget-y", period: "yearly", amount_cents: 100000 },
    category_name: "旅行",
    target_cents: 100000,
    spent_cents: 120000,
    over_budget: true,
  };

  function wireHistory(rows: BudgetProgress[] = [pastMonthlyProgress, pastYearlyProgress]) {
    wireInvokeSeam({
      defaults: {
        budget_annual_summary: {
          annual_budget_total_cents: 700000,
          spent_cents: 570000,
          over_budget: false,
        },
        budget_progress: rows,
        report_date_range: { min_date: `${twoYearsAgo}-03-01`, max_date: `${thisYear}-07-15` },
      },
      overrides: { ...REFERENCE_OVERRIDES },
    });
  }

  it("无历史交易年份时禁用上一年与下一年按钮", async () => {
    wireInvokeSeam({
      defaults: {
        budget_annual_summary: EMPTY_ANNUAL_SUMMARY,
        budget_progress: [],
        report_date_range: { min_date: `${thisYear}-01-02`, max_date: `${thisYear}-07-15` },
      },
      overrides: { ...REFERENCE_OVERRIDES },
    });
    const wrapper = await mountView();
    expect(wrapper.get('[data-testid="budget-year-prev"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('[data-testid="budget-year-next"]').attributes("disabled")).toBeDefined();
    expect(wrapper.find('[data-testid="budget-past-banner"]').exists()).toBe(false);
  });

  it("切到往年：同步路由、带 year 查后端、隐藏增删改、展示折年目标并下钻全年", async () => {
    wireHistory();
    const wrapper = await mountView();
    await wrapper.get('[data-testid="budget-year-prev"]').trigger("click");
    await flushPromises();

    expect(replaceMock).toHaveBeenCalledWith({
      name: "budget",
      query: { year: String(lastYear) },
    });
    expect(mockInvoke).toHaveBeenCalledWith("budget_progress", { year: lastYear });
    expect(mockInvoke).toHaveBeenCalledWith("budget_annual_summary", { year: lastYear });

    expect(wrapper.get('[data-testid="budget-past-banner"]').text()).toContain(String(lastYear));
    expect(wrapper.find('[data-testid="budget-annual-summary"]').text()).toContain(
      `${lastYear} 年度预算回顾`,
    );
    expect(findButton(wrapper, "添加", { exact: true })).toBeUndefined();
    expect(findButton(wrapper, "编辑", { exact: true })).toBeUndefined();
    expect(findButton(wrapper, "删除", { exact: true })).toBeUndefined();

    expect(wrapper.text()).toContain("按月折年（×12）");
    expect(wrapper.text()).toContain("全年");
    expect(wrapper.text()).toContain(formatAmount(600000));
    expect(wrapper.text()).toContain("75%");
    expect(wrapper.text()).toContain("120%");

    const spent = findButton(wrapper, formatAmount(450000), { exact: true });
    expect(spent).toBeDefined();
    await spent!.trigger("click");
    await flushPromises();
    expect(pushMock).toHaveBeenCalledWith({
      name: "transactions",
      query: {
        category: "cat-1",
        dateFrom: `${lastYear}-01-01`,
        dateTo: `${lastYear}-12-31`,
        kinds: CATEGORY_DRILLDOWN_KINDS,
      },
    });

    await wrapper.get('[data-testid="budget-year-current"]').trigger("click");
    await flushPromises();
    expect(replaceMock).toHaveBeenLastCalledWith({ name: "budget", query: {} });
    expect(wrapper.find('[data-testid="budget-past-banner"]').exists()).toBe(false);
    expect(findButton(wrapper, "添加", { exact: true })).toBeDefined();
  });

  it("非法或未来 year 查询参数自动回退当年并清理 URL", async () => {
    routeMock.query = { year: String(thisYear + 1) };
    wireHistory();
    const wrapper = await mountView();
    expect(replaceMock).toHaveBeenCalledWith({ name: "budget", query: {} });
    expect(wrapper.get('[data-testid="budget-year-label"]').text()).toContain(String(thisYear));
    expect(wrapper.find('[data-testid="budget-past-banner"]').exists()).toBe(false);
  });

  it("移动档往年视角隐藏新增按钮与操作列，展示折年目标", async () => {
    setFakeMedia({ width: 600 });
    routeMock.query = { year: String(lastYear) };
    wireHistory([pastMonthlyProgress]);
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="budget-create-open"]').exists()).toBe(false);
    expect(findButton(wrapper, "编辑", { exact: true })).toBeUndefined();
    expect(wrapper.text()).toContain("按月折年（×12）");
    expect(wrapper.text()).toContain(
      `已支出 ${formatAmount(450000)} / ${formatAmount(600000)} · 75%`,
    );
  });

  it("空 year 参数回退当年并清理 URL，往年空列表不提示「在上方新增」", async () => {
    routeMock.query = { year: "" };
    wireHistory([]);
    const wrapper = await mountView();
    expect(replaceMock).toHaveBeenCalledWith({ name: "budget", query: {} });
    expect(wrapper.get('[data-testid="budget-year-label"]').text()).toContain(String(thisYear));

    await wrapper.get('[data-testid="budget-year-prev"]').trigger("click");
    await flushPromises();
    expect(wrapper.get('[data-testid="budget-empty-guide"]').text()).toContain("切回当年即可新增");
  });

  it("切年请求失败时清空旧年数据，避免旧年数字误挂在新年标题下", async () => {
    wireHistory();
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="budget-annual-summary"]').exists()).toBe(true);

    wireInvokeSeam({
      defaults: {
        report_date_range: { min_date: `${twoYearsAgo}-03-01`, max_date: `${thisYear}-07-15` },
      },
      overrides: {
        ...REFERENCE_OVERRIDES,
        budget_annual_summary: () => Promise.reject(new Error("读取失败")),
        budget_progress: () => Promise.reject(new Error("读取失败")),
      },
    });
    await wrapper.get('[data-testid="budget-year-prev"]').trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-testid="budget-annual-summary"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain(formatAmount(450000));
  });
});
