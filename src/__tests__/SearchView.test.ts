import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import { NAlert, NButton, NDataTable, NDatePicker, NModal, NPagination, NSpin } from "naive-ui";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { useAppStore } from "@/stores/app";
import { useReferenceStore } from "@/stores/reference";
import { useSearchSessionStore } from "@/search/search-session";
import { SEARCH_DEBOUNCE_MS } from "@/composables/search-debounce";
import SearchView from "@/views/SearchView.vue";
import {
  searchAmountInputMobile,
  searchAmountRangeMobile,
  searchEmptyCenter,
  searchPaginationMobile,
  searchPaginationRow,
} from "@/views/SearchView.css";
import { summaryStrip, summaryValue } from "@/transaction/transaction-summary-strip.css.ts";
import { fireViewReset, clearViewResets } from "@/composables/viewResetRegistry";
import { applyLocale } from "@ledger/i18n";
import { resetOverlays } from "@ledger/ui-kit/overlayRegistry";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { findButton } from "@ledger/test-support/dom";
import { makePurchase, makeTransaction } from "./factories";
import { refCurrencies } from "@ledger/test-support/reference-stubs";
import { formatAmount } from "@ledger/money";
import type { Account, Category, Merchant, Transaction } from "@ledger/types";

const cny = refCurrencies[0];

beforeAll(() => {
  Element.prototype.scrollTo = () => {};
});

const pushMock = vi.fn();
vi.mock("vue-router", () => ({
  useRouter: () => ({ push: pushMock }),
}));

const mockAccounts: Account[] = [
  {
    id: "acc-cash",
    name: "现金",
    type: "cash",
    currency_code: "CNY",
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    is_hidden: false,
    is_archived: false,
  },
  {
    id: "acc-bank",
    name: "银行",
    type: "bank",
    currency_code: "CNY",
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    is_hidden: false,
    is_archived: false,
  },
];

const mockCategories: Category[] = [
  {
    id: "cat-food",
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
];

const mockMerchants: Merchant[] = [
  {
    id: "mer-jd",
    name: "京东",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
];

const mockTransactions: Transaction[] = [
  ...Array.from({ length: 25 }, (_, i) =>
    makeTransaction({
      id: `tx-${i + 1}`,
      note: i < 23 ? "午餐" : "报销",
      date: `2026-02-${String(i + 1).padStart(2, "0")}`,
      amount_cents: 1000 + i * 100,
      amount_native_cents: 1000 + i * 100,
      account_id: "acc-cash",
      category_id: "cat-food",
    }),
  ),
  makeTransaction({
    id: "tx-tr",
    note: "转账",
    date: "2026-02-26",
    amount_cents: 1500,
    amount_native_cents: 1500,
    account_id: "acc-cash",
    category_id: "cat-food",
    kind: "transfer",
    to_account_id: "acc-bank",
  }),
  makeTransaction({
    id: "tx-mer",
    note: "家电采购",
    date: "2026-03-01",
    amount_cents: 100,
    amount_native_cents: 100,
    account_id: "acc-cash",
    category_id: "cat-food",
    merchant_id: "mer-jd",
  }),
  makeTransaction({
    id: "tx-po",
    note: "采购订单",
    date: "2024-06-01",
    amount_cents: 128,
    amount_native_cents: 128,
    account_id: "acc-cash",
    category_id: "cat-food",
    purchases: [
      makePurchase({ name: "渴望猫粮", quantity: 1 }),
      makePurchase({ name: "洗衣液", quantity: 2 }),
      makePurchase({ name: "纸巾", quantity: 3 }),
    ],
  }),
];

const MOCK_RANGE = { min_date: "2025-12-15", max_date: "2026-03-01" };

function searchCalls() {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === "search_transactions");
}

function lastSearchArgs() {
  const calls = searchCalls();
  expect(calls.length).toBeGreaterThan(0);
  return calls[calls.length - 1][1] as {
    query: string;
    page: number;
    pageSize: number;
    amountMinCents: number | null;
    amountMaxCents: number | null;
    dateFrom: string | null;
    dateTo: string | null;
  };
}

async function typeAndSearch(wrapper: VueWrapper, text: string, delay = SEARCH_DEBOUNCE_MS) {
  await wrapper.find("input").setValue(text);
  await nextTick();
  await vi.advanceTimersByTimeAsync(delay);
  await nextTick();
  await nextTick();
}

function minAmountInput(wrapper: VueWrapper) {
  const el = wrapper
    .findAll("input")
    .find((i) => i.attributes("placeholder")?.includes("最低金额"));
  expect(el).toBeTruthy();
  return el!;
}

function maxAmountInput(wrapper: VueWrapper) {
  const el = wrapper
    .findAll("input")
    .find((i) => i.attributes("placeholder")?.includes("最高金额"));
  expect(el).toBeTruthy();
  return el!;
}

async function applyFilters() {
  await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
  await nextTick();
  await nextTick();
}

function freezeToday() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 1, 10, 12, 0, 0));
}

const chip = (wrapper: VueWrapper, label: string) =>
  wrapper.findAllComponents(NButton).find((b) => b.text().trim() === label)!;

async function clickChip(wrapper: VueWrapper, label: string) {
  await chip(wrapper, label).trigger("click");
  await flushPromises();
}

const lit = (wrapper: VueWrapper, label: string) =>
  chip(wrapper, label).props("type") === "primary";

const stepButton = (wrapper: VueWrapper, key: "prev" | "next") =>
  wrapper
    .findAllComponents(NButton)
    .find((b) => b.attributes("aria-label") === (key === "prev" ? "上一个周期" : "下一个周期"))!;

async function step(wrapper: VueWrapper, key: "prev" | "next") {
  await stepButton(wrapper, key).trigger("click");
  await flushPromises();
}

const periodLabel = (wrapper: VueWrapper) => wrapper.find(".period-label-text").text();

beforeEach(async () => {
  pushMock.mockReset();
  wireInvokeSeam({
    overrides: {
      list_accounts: mockAccounts,
      list_categories: mockCategories,
      list_merchants: mockMerchants,
      report_date_range: MOCK_RANGE,
      search_transactions: (args?: Record<string, unknown>) => {
        const {
          query,
          page = 1,
          pageSize = 20,
          amountMinCents = null,
          amountMaxCents = null,
          dateFrom = null,
          dateTo = null,
        } = (args ?? {}) as {
          query?: string;
          page?: number;
          pageSize?: number;
          amountMinCents?: number | null;
          amountMaxCents?: number | null;
          dateFrom?: string | null;
          dateTo?: string | null;
        };
        const all = mockTransactions.filter((t) => {
          if (query && !(t.note ?? "").includes(query)) return false;
          if (amountMinCents != null && t.amount_cents < amountMinCents) return false;
          if (amountMaxCents != null && t.amount_cents > amountMaxCents) return false;
          if (dateFrom && t.date < dateFrom) return false;
          if (dateTo && t.date > dateTo) return false;
          return true;
        });
        const summary = {
          income_net_cents: 0,
          expense_net_cents: 0,
          transfer_cents: 0,
          buy_cents: 0,
          sell_cents: 0,
        };
        for (const t of all) {
          if (t.kind === "income" || t.kind === "dividend")
            summary.income_net_cents += t.amount_native_cents;
          else if (t.kind === "expense") summary.expense_net_cents += t.amount_native_cents;
          else if (t.kind === "refund") summary.expense_net_cents -= t.amount_native_cents;
          else if (t.kind === "transfer") summary.transfer_cents += t.amount_native_cents;
          else if (t.kind === "buy") summary.buy_cents += t.amount_native_cents;
          else if (t.kind === "sell") summary.sell_cents += t.amount_native_cents;
        }
        const start = (page - 1) * pageSize;
        return Promise.resolve({
          items: all.slice(start, start + pageSize),
          total: all.length,
          summary,
        });
      },
    },
  });
  const store = useReferenceStore();
  await store.refresh();
});

afterEach(() => {
  vi.useRealTimers();
  resetOverlays();
  clearViewResets();
});

describe("SearchView.vue", () => {
  it("空输入显示占位提示且不触发搜索", async () => {
    const wrapper = mount(SearchView);
    await flushPromises();
    expect(wrapper.text()).toContain("输入关键字或设置筛选开始搜索");
    expect(searchCalls().length).toBe(0);
  });

  it("i18n：切 en-US 后空态/占位即时切换英文，还原后中文逐字不变（issue #348）", async () => {
    const wrapper = mount(SearchView);
    await flushPromises();
    expect(wrapper.text()).toContain("输入关键字或设置筛选开始搜索");
    try {
      await applyLocale("en-US");
      await nextTick();
      expect(wrapper.text()).toContain("Enter a keyword or set filters to start searching");
      expect(wrapper.find("input").attributes("placeholder")).toContain("Search note, order no.");
    } finally {
      await applyLocale("zh-CN");
      await nextTick();
    }
    expect(wrapper.text()).toContain("输入关键字或设置筛选开始搜索");
  });

  it("移动档搜索框使用精简 placeholder（issue #2387）", async () => {
    setFakeMedia({ width: 390 });
    const wrapper = mount(SearchView);
    await flushPromises();
    expect(wrapper.find("input").attributes("placeholder")).toBe("输入关键字搜索");
  });

  it("时间控件仅剩快捷选择行：五芯片就位、默认「全部」点亮，无日期选择器残留（issue #526）", async () => {
    const wrapper = mount(SearchView);
    await flushPromises();
    const keywordInput = wrapper.find("input");
    expect(keywordInput.attributes("placeholder")).toContain("输入关键字");
    expect(minAmountInput(wrapper).attributes("placeholder")).toBe("最低金额");
    expect(maxAmountInput(wrapper).attributes("placeholder")).toBe("最高金额");
    for (const label of ["全部", "当月", "当季", "当年", "去年"]) {
      expect(chip(wrapper, label)).toBeTruthy();
    }
    expect(lit(wrapper, "全部")).toBe(true);
    for (const label of ["当月", "当季", "当年", "去年"]) {
      expect(lit(wrapper, label)).toBe(false);
    }
    const placeholders = wrapper.findAll("input").map((i) => i.attributes("placeholder"));
    expect(placeholders).not.toContain("起始日期");
    expect(placeholders).not.toContain("结束日期");
  });

  it("输入后未达 SEARCH_DEBOUNCE_MS 不搜索，到点恰好触发一次", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "午餐", SEARCH_DEBOUNCE_MS - 1);
    expect(searchCalls().length).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await nextTick();
    await nextTick();
    expect(searchCalls().length).toBe(1);
    expect(wrapper.text()).toContain("共 23 笔");
  });

  it("连续输入只触发一次搜索（防抖合并）", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await wrapper.find("input").setValue("午");
    await nextTick();
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 100);
    await wrapper.find("input").setValue("午餐");
    await nextTick();
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    await nextTick();
    await nextTick();
    expect(searchCalls().length).toBe(1);
    expect(lastSearchArgs().query).toBe("午餐");
  });

  it("清空在途搜索：作废在途请求，迟到结果不落位、回占位态（issue #1008 invalidate 接线）", async () => {
    vi.useFakeTimers();
    let release!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    wireInvokeSeam({ overrides: { search_transactions: () => pending } });
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "午餐");
    expect(searchCalls().length).toBe(1);
    await wrapper.find("input").setValue("");
    await nextTick();
    expect(wrapper.text()).toContain("输入关键字或设置筛选开始搜索");
    expect(wrapper.findComponent(NDataTable).exists()).toBe(false);
    release({
      items: [makeTransaction({ id: "late", note: "午餐" })],
      total: 1,
      summary: {
        income_net_cents: 0,
        expense_net_cents: 1000,
        transfer_cents: 0,
        buy_cents: 0,
        sell_cents: 0,
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    await nextTick();
    await nextTick();
    expect(wrapper.text()).toContain("输入关键字或设置筛选开始搜索");
    expect(wrapper.text()).not.toContain("共 1 笔");
    expect(searchCalls().length).toBe(1);
  });

  it("搜索结果渲染表格并展示结构化汇总条带", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "报销");
    const strip = wrapper.get('[data-testid="search-hit-summary"]');
    expect(strip.classes()).toContain(summaryStrip);
    expect(strip.get('[data-testid="search-hit-count"]').text()).toBe("共 2 笔");
    expect(strip.get('[data-testid="search-summary-expense"]').text()).toBe("净支出¥67");
    expect(strip.get('[data-testid="search-summary-expense"] span:last-child').classes()).toContain(
      summaryValue,
    );
    expect(wrapper.text()).toContain("报销");
    expect(wrapper.text()).toContain(formatAmount(3300, cny));
    expect(wrapper.text()).toContain("支出");
    expect(wrapper.text()).toContain("餐饮");
    expect(wrapper.text()).toContain("现金");
  });

  it("搜索结果展示商户（复用交易列表信息口径的商户列）", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "家电采购");
    expect(wrapper.text()).toContain("共 1 笔");
    expect(wrapper.text()).toContain("商户");
    expect(wrapper.text()).toContain("京东");
  });

  it("invoke(search_transactions) 参数正确（query/page/pageSize）", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "午餐");
    expect(lastSearchArgs()).toMatchObject({
      query: "午餐",
      page: 1,
      pageSize: 20,
      amountMinCents: null,
      amountMaxCents: null,
      dateFrom: null,
      dateTo: null,
    });
  });

  it("分页：点击第 2 页携带 page=2 重新搜索，合计维持全量命中集不变", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "午餐");
    const page1Summary = wrapper.get('[data-testid="search-hit-summary"]').text();
    expect(page1Summary).toContain("共 23 笔");
    expect(page1Summary).toContain("净支出¥483");

    const pageTwo = wrapper.findAll(".n-pagination-item").find((el) => el.text() === "2");
    expect(pageTwo).toBeTruthy();
    await pageTwo!.trigger("click");
    await nextTick();
    await nextTick();

    expect(lastSearchArgs()).toMatchObject({ query: "午餐", page: 2, pageSize: 20 });
    expect(wrapper.get('[data-testid="search-hit-summary"]').text()).toBe(page1Summary);
  });

  it("混合类型汇总展示与 en-US 切换一致", async () => {
    wireInvokeSeam({
      overrides: {
        list_accounts: mockAccounts,
        list_categories: mockCategories,
        list_merchants: mockMerchants,
        report_date_range: MOCK_RANGE,
        search_transactions: () =>
          Promise.resolve({
            items: [makeTransaction({ id: "m1", note: "混合" })],
            total: 5,
            summary: {
              income_net_cents: 50000,
              expense_net_cents: 20000,
              transfer_cents: 10000,
              buy_cents: 30000,
              sell_cents: 5000,
            },
          }),
      },
    });
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "混合");
    const zhSummary = wrapper.get('[data-testid="search-hit-summary"]');
    expect(zhSummary.get('[data-testid="search-hit-count"]').text()).toBe("共 5 笔");
    expect(zhSummary.get('[data-testid="search-summary-income"]').text()).toBe("净收入¥500");
    expect(zhSummary.get('[data-testid="search-summary-expense"]').text()).toBe("净支出¥200");
    expect(zhSummary.get('[data-testid="search-summary-net"]').text()).toBe("净额¥300");
    expect(zhSummary.get('[data-testid="search-summary-transfer"]').text()).toBe("转账¥100");
    expect(zhSummary.get('[data-testid="search-summary-buy"]').text()).toBe("买入¥300");
    expect(zhSummary.get('[data-testid="search-summary-sell"]').text()).toBe("卖出¥50");
    try {
      await applyLocale("en-US");
      await nextTick();
      const enSummary = wrapper.get('[data-testid="search-hit-summary"]');
      expect(enSummary.get('[data-testid="search-hit-count"]').text()).toBe("5 results");
      expect(enSummary.get('[data-testid="search-summary-income"]').text()).toContain("Net income");
      expect(enSummary.get('[data-testid="search-summary-expense"]').text()).toContain(
        "Net expense",
      );
    } finally {
      await applyLocale("zh-CN");
      await nextTick();
    }
  });

  it("无匹配结果隐藏冗余「共 0 笔」，仅显示空态提示", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "不存在的关键字");
    expect(wrapper.find('[data-testid="search-hit-summary"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("共 0 笔");
    expect(wrapper.text()).toContain("无匹配结果");
  });

  it("无结果空态区分「清除筛选」与「重置搜索」", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "不存在的关键字");
    expect(wrapper.text()).toContain("无匹配结果");
    expect(wrapper.find('[data-testid="search-empty-clear-filters"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="search-clear-filters"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="search-empty-reset-search"]').text()).toContain("重置搜索");
    expect(wrapper.get('[data-testid="search-reset-search"]').text()).toContain("重置搜索");

    await minAmountInput(wrapper).setValue("10");
    await applyFilters();
    expect(wrapper.text()).toContain("无匹配结果");
    const clearBtn = wrapper.get('[data-testid="search-empty-clear-filters"]');
    expect(clearBtn.text()).toContain("清除筛选");
    await clearBtn.trigger("click");
    await applyFilters();
    expect((wrapper.find("input").element as HTMLInputElement).value).toBe("不存在的关键字");
    expect((minAmountInput(wrapper).element as HTMLInputElement).value).toBe("");
    expect(wrapper.find('[data-testid="search-empty-clear-filters"]').exists()).toBe(false);

    const resetBtn = wrapper.get('[data-testid="search-empty-reset-search"]');
    expect(resetBtn.text()).toContain("重置搜索");
    await resetBtn.trigger("click");
    await nextTick();
    await nextTick();
    expect(wrapper.text()).not.toContain("无匹配结果");
    expect(wrapper.text()).toContain("输入关键字或设置筛选开始搜索");
    expect((wrapper.find("input").element as HTMLInputElement).value).toBe("");
  });

  it("结果只读：不渲染删除操作", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "报销");
    expect(wrapper.text()).not.toContain("删除");
  });

  describe("金额筛选（issue #41）", () => {
    it("单边筛选：只填最低金额生效，金额小数元 → 分（15.5 → 1550）", async () => {
      vi.useFakeTimers();
      const wrapper = mount(SearchView);
      await nextTick();
      await minAmountInput(wrapper).setValue("15.5");
      await applyFilters();
      expect(searchCalls().length).toBe(1);
      expect(lastSearchArgs()).toMatchObject({
        query: "",
        page: 1,
        pageSize: 20,
        amountMinCents: 1550,
        amountMaxCents: null,
        dateFrom: null,
        dateTo: null,
      });
    });

    it("单边筛选：只填最高金额生效", async () => {
      vi.useFakeTimers();
      const wrapper = mount(SearchView);
      await nextTick();
      await maxAmountInput(wrapper).setValue("20");
      await applyFilters();
      expect(lastSearchArgs()).toMatchObject({
        query: "",
        amountMinCents: null,
        amountMaxCents: 2000,
      });
    });

    it("无关键字仅筛选可出结果", async () => {
      vi.useFakeTimers();
      const wrapper = mount(SearchView);
      await nextTick();
      await minAmountInput(wrapper).setValue("30");
      await applyFilters();
      expect(wrapper.text()).toContain("共 5 笔");
      expect(lastSearchArgs()).toMatchObject({ query: "", amountMinCents: 3000 });
    });

    it("筛选变化同样按 SEARCH_DEBOUNCE_MS 防抖触发查询", async () => {
      vi.useFakeTimers();
      const wrapper = mount(SearchView);
      await nextTick();
      await minAmountInput(wrapper).setValue("10");
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 1);
      expect(searchCalls().length).toBe(0);
      await minAmountInput(wrapper).setValue("15");
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 100);
      expect(searchCalls().length).toBe(0);
      await vi.advanceTimersByTimeAsync(100);
      await nextTick();
      await nextTick();
      expect(searchCalls().length).toBe(1);
      expect(lastSearchArgs()).toMatchObject({ query: "", amountMinCents: 1500 });
    });

    it("筛选激活时显示当前筛选条件，清除后重置", async () => {
      vi.useFakeTimers();
      const wrapper = mount(SearchView);
      await nextTick();
      await minAmountInput(wrapper).setValue("15.5");
      await applyFilters();
      expect(wrapper.text()).toContain("已应用筛选");
      expect(wrapper.text()).toContain(`最低 ${formatAmount(1550, cny)}`);

      const clearBtn = findButton(wrapper, "清除筛选", { exact: true });
      expect(clearBtn).toBeTruthy();
      await clearBtn!.trigger("click");
      await applyFilters();
      expect(wrapper.text()).not.toContain("已应用筛选");
      expect(minAmountInput(wrapper).element as HTMLInputElement).toHaveProperty("value", "");
      expect(wrapper.text()).toContain("输入关键字或设置筛选开始搜索");
      expect(searchCalls().length).toBe(1);
    });

    it("非法金额输入视为无筛选，不触发查询", async () => {
      vi.useFakeTimers();
      const wrapper = mount(SearchView);
      await nextTick();
      await minAmountInput(wrapper).setValue("abc");
      await applyFilters();
      expect(searchCalls().length).toBe(0);
      expect(wrapper.text()).toContain("输入关键字或设置筛选开始搜索");
      expect(wrapper.text()).toContain("金额格式不正确");
    });

    it("金额区间倒置（min > max）显示字段错误且不触发查询（issue #2299）", async () => {
      vi.useFakeTimers();
      const wrapper = mount(SearchView);
      await nextTick();
      await minAmountInput(wrapper).setValue("100");
      await maxAmountInput(wrapper).setValue("10");
      await applyFilters();
      expect(searchCalls().length).toBe(0);
      expect(wrapper.text()).toContain("最低金额不能大于最高金额");
      await maxAmountInput(wrapper).setValue("200");
      await applyFilters();
      expect(searchCalls().length).toBe(1);
      expect(lastSearchArgs()).toMatchObject({ amountMinCents: 10000, amountMaxCents: 20000 });
    });

    it("金额框补数字输入模式（issue #2299）", async () => {
      const wrapper = mount(SearchView);
      await flushPromises();
      expect(minAmountInput(wrapper).attributes("inputmode")).toBe("decimal");
      expect(maxAmountInput(wrapper).attributes("inputmode")).toBe("decimal");
    });
  });

  describe("时间范围快捷选择（issue #526 / ADR-0070）", () => {
    it("点「当月」写入双端有界快照并防抖自动搜索，芯片点亮切换", async () => {
      freezeToday();
      const wrapper = mount(SearchView);
      await nextTick();
      await clickChip(wrapper, "当月");
      expect(searchCalls().length).toBe(0);
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 1);
      expect(searchCalls().length).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      await nextTick();
      await nextTick();
      expect(searchCalls().length).toBe(1);
      expect(lastSearchArgs()).toMatchObject({
        dateFrom: "2026-02-01",
        dateTo: "2026-02-28",
      });
      expect(wrapper.text()).toContain("共 26 笔");
      expect(lit(wrapper, "当月")).toBe(true);
      expect(lit(wrapper, "全部")).toBe(false);
    });

    it("五枚日期芯片各自写入对应自然周期快照（当季/当年/去年），命中数随期间变化", async () => {
      freezeToday();
      const wrapper = mount(SearchView);
      await nextTick();
      await clickChip(wrapper, "当季");
      await applyFilters();
      expect(lastSearchArgs()).toMatchObject({ dateFrom: "2026-01-01", dateTo: "2026-03-31" });
      expect(wrapper.text()).toContain("共 27 笔");
      expect(lit(wrapper, "当季")).toBe(true);
      await clickChip(wrapper, "当年");
      await applyFilters();
      expect(lastSearchArgs()).toMatchObject({ dateFrom: "2026-01-01", dateTo: "2026-12-31" });
      expect(wrapper.text()).toContain("共 27 笔");
      await clickChip(wrapper, "去年");
      await applyFilters();
      expect(lastSearchArgs()).toMatchObject({ dateFrom: "2025-01-01", dateTo: "2025-12-31" });
      expect(wrapper.find('[data-testid="search-hit-summary"]').exists()).toBe(false);
      expect(wrapper.text()).toContain("无匹配结果");
      expect(lit(wrapper, "去年")).toBe(true);
    });

    it("点「全部」一键清除日期条件：双空载荷，回默认态（issue #526）", async () => {
      freezeToday();
      const wrapper = mount(SearchView);
      await nextTick();
      await typeAndSearch(wrapper, "午餐");
      await clickChip(wrapper, "当月");
      await applyFilters();
      expect(lastSearchArgs()).toMatchObject({ dateFrom: "2026-02-01", dateTo: "2026-02-28" });
      await clickChip(wrapper, "全部");
      await applyFilters();
      expect(lastSearchArgs()).toMatchObject({ query: "午餐", dateFrom: null, dateTo: null });
      expect(wrapper.text()).toContain("共 23 笔");
      expect(lit(wrapper, "全部")).toBe(true);
      expect(lit(wrapper, "当月")).toBe(false);
    });

    it("重复点同一芯片不重复搜索（同值守卫：快照未变不动作）", async () => {
      freezeToday();
      const wrapper = mount(SearchView);
      await nextTick();
      await clickChip(wrapper, "当月");
      await applyFilters();
      expect(searchCalls().length).toBe(1);
      await clickChip(wrapper, "当月");
      await applyFilters();
      expect(searchCalls().length).toBe(1);
    });

    it("关键字＋金额＋时间范围 AND 组合：载荷日期双端有界（原日期选择器组合用例改造）", async () => {
      freezeToday();
      const wrapper = mount(SearchView);
      await nextTick();
      await typeAndSearch(wrapper, "午餐");
      await minAmountInput(wrapper).setValue("15");
      await maxAmountInput(wrapper).setValue("30");
      await clickChip(wrapper, "当月");
      await applyFilters();
      expect(lastSearchArgs()).toMatchObject({
        query: "午餐",
        amountMinCents: 1500,
        amountMaxCents: 3000,
        dateFrom: "2026-02-01",
        dateTo: "2026-02-28",
      });
    });

    it("「清除筛选」把日期条件一并清回「全部」（双空）", async () => {
      freezeToday();
      const wrapper = mount(SearchView);
      await nextTick();
      await minAmountInput(wrapper).setValue("15.5");
      await clickChip(wrapper, "当月");
      await applyFilters();
      expect(searchCalls().length).toBe(1);
      expect(wrapper.text()).toContain("已应用筛选");
      expect(wrapper.text()).toContain(`最低 ${formatAmount(1550, cny)}`);
      expect(wrapper.text()).toContain("起始 2026-02-01");
      expect(wrapper.text()).toContain("结束 2026-02-28");

      const clearBtn = findButton(wrapper, "清除筛选", { exact: true });
      expect(clearBtn).toBeTruthy();
      await clearBtn!.trigger("click");
      await applyFilters();
      expect(wrapper.text()).not.toContain("已应用筛选");
      expect(minAmountInput(wrapper).element as HTMLInputElement).toHaveProperty("value", "");
      expect(lit(wrapper, "全部")).toBe(true);
      expect(lit(wrapper, "当月")).toBe(false);
      expect(wrapper.text()).toContain("输入关键字或设置筛选开始搜索");
      expect(searchCalls().length).toBe(1);
    });

    it("「全部」态步进器置灰、期间标签占位，面板仍可开", async () => {
      freezeToday();
      const wrapper = mount(SearchView);
      await flushPromises();
      expect(stepButton(wrapper, "prev").props("disabled")).toBe(true);
      expect(stepButton(wrapper, "next").props("disabled")).toBe(true);
      expect(periodLabel(wrapper)).toBe("选择期间");
      const trigger = wrapper.find(".period-label");
      await trigger.trigger("click");
      await nextTick();
      expect(wrapper.find('button[aria-haspopup="dialog"]').attributes("aria-expanded")).toBe(
        "true",
      );
    });

    it("期间直达面板钳制于数据期间边界：全部态默认月档，界外月份不可选", async () => {
      freezeToday();
      const wrapper = mount(SearchView);
      await flushPromises();
      const picker = wrapper.findComponent(NDatePicker);
      expect(picker.props("type")).toBe("month");
      const isDisabled = picker.props("isDateDisabled") as (
        timestamp: number,
        detail: unknown,
      ) => boolean;
      expect(isDisabled(0, { type: "month", year: 2025, month: 10 })).toBe(true);
      expect(isDisabled(0, { type: "month", year: 2025, month: 11 })).toBe(false);
      expect(isDisabled(0, { type: "month", year: 2026, month: 2 })).toBe(false);
      expect(isDisabled(0, { type: "month", year: 2026, month: 3 })).toBe(true);
    });

    it("期间直达面板点选写入精确期间快照：防抖搜索载荷双端有界（视图接缝端到端）", async () => {
      freezeToday();
      const wrapper = mount(SearchView);
      await flushPromises();
      const picker = wrapper.findComponent(NDatePicker);
      picker.vm.$emit("update:value", new Date(2025, 11, 15, 12).getTime());
      await flushPromises();
      expect(searchCalls().length).toBe(0);
      await applyFilters();
      expect(searchCalls().length).toBe(1);
      expect(lastSearchArgs()).toMatchObject({ dateFrom: "2025-12-01", dateTo: "2025-12-31" });
      for (const label of ["全部", "当月", "当季", "当年", "去年"]) {
        expect(lit(wrapper, label)).toBe(false);
      }
      expect(periodLabel(wrapper)).toBe("2025年12月");
      expect(stepButton(wrapper, "prev").props("disabled")).toBe(true);
    });

    it("期间步进写有界快照并受数据期间边界钳制（边界外置灰）", async () => {
      freezeToday();
      const wrapper = mount(SearchView);
      await flushPromises();
      await clickChip(wrapper, "当月");
      await applyFilters();
      expect(periodLabel(wrapper)).toBe("2026年2月");
      expect(stepButton(wrapper, "next").props("disabled")).toBe(false);
      await step(wrapper, "next");
      await applyFilters();
      expect(lastSearchArgs()).toMatchObject({ dateFrom: "2026-03-01", dateTo: "2026-03-31" });
      expect(periodLabel(wrapper)).toBe("2026年3月");
      for (const label of ["全部", "当月", "当季", "当年", "去年"]) {
        expect(lit(wrapper, label)).toBe(false);
      }
      expect(stepButton(wrapper, "next").props("disabled")).toBe(true);
      await step(wrapper, "prev");
      await applyFilters();
      await step(wrapper, "prev");
      await applyFilters();
      await step(wrapper, "prev");
      await applyFilters();
      expect(lastSearchArgs()).toMatchObject({ dateFrom: "2025-12-01", dateTo: "2025-12-31" });
      expect(periodLabel(wrapper)).toBe("2025年12月");
      expect(stepButton(wrapper, "prev").props("disabled")).toBe(true);
    });
  });
});

describe("SearchView 转账行双向账户名（issue #99，#2189 起单元格轻量化 + 表级委托）", () => {
  it("搜索结果转账行显示「转出 → 转入」双向账户名，两个名字各自可点击、各自跳转对应账户", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "转账");
    expect(wrapper.text()).toContain("共 1 笔");
    const links = wrapper.findAll('button[data-tx-action="account-drill"]');
    expect(links.length).toBe(2);
    expect(links.map((l) => l.text().trim())).toEqual(["现金", "银行"]);
    expect(wrapper.text()).toContain("→");
    expect(links[0].attributes("title")).toBe("查看该账户的交易");
    expect(links[1].attributes("title")).toBe("查看该账户的交易");
    await links[0].trigger("click");
    expect(pushMock).toHaveBeenLastCalledWith({
      name: "transactions",
      query: { account: "acc-cash" },
    });
    await links[1].trigger("click");
    expect(pushMock).toHaveBeenLastCalledWith({
      name: "transactions",
      query: { account: "acc-bank" },
    });
  });

  it("搜索结果非转账行仍显示单个主账户名（可点击）", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "报销");
    const links = wrapper.findAll('button[data-tx-action="account-drill"]');
    expect(links.length).toBe(2);
    expect(links.map((l) => l.text().trim())).toEqual(["现金", "现金"]);
    await links[0].trigger("click");
    expect(pushMock).toHaveBeenLastCalledWith({
      name: "transactions",
      query: { account: "acc-cash" },
    });
  });
});

describe("SearchView 移动档卡片复用（issue #846，第二消费方）", () => {
  it("移动档结果渲染卡片列表（只读形态）而非表格，分页语义不变", async () => {
    setFakeMedia({ width: 839 });
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "午餐");
    expect(wrapper.text()).toContain("共 23 笔");
    expect(wrapper.findAll(".transaction-card").length).toBe(20);
    expect(wrapper.findComponent(NDataTable).exists()).toBe(false);
    expect(wrapper.findAll(".transaction-card .row-actions-btn").length).toBe(0);
    expect(wrapper.text()).not.toContain("删除");
    expect(wrapper.find(".create-fab").exists()).toBe(false);
    const pager = wrapper.findComponent(NPagination);
    expect(pager.props("simple")).toBe(true);
    expect(pager.classes()).toContain(searchPaginationMobile);
    pager.vm.$emit("update:page", 2);
    await nextTick();
    await nextTick();
    expect(lastSearchArgs()).toMatchObject({ query: "午餐", page: 2, pageSize: 20 });
  });

  it("移动档整卡点击打开只读详情弹窗（可定位原交易，无编辑/删除操作）", async () => {
    setFakeMedia({ width: 839 });
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "午餐");
    await wrapper.find(".transaction-card").trigger("click");
    await flushPromises();
    const modal = wrapper.findComponent(NModal);
    expect(modal.exists()).toBe(true);
    expect(modal.props("show")).toBe(true);
    const locateBtn = document.body.querySelector(
      '[data-testid="search-detail-locate"]',
    ) as HTMLElement | null;
    expect(locateBtn).toBeTruthy();
    expect(document.body.textContent).toContain("在交易页定位");
    expect(document.body.textContent).not.toContain("删除");
    locateBtn!.click();
    await flushPromises();
    expect(pushMock).toHaveBeenCalledWith({
      name: "transactions",
      query: { focus: "tx-1" },
    });
    wrapper.unmount();
  });

  it("桌面档表格形态不变（卡片仅移动档渲染）", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "午餐");
    expect(wrapper.findComponent(NDataTable).exists()).toBe(true);
    expect(wrapper.find(".transaction-card").exists()).toBe(false);
  });
});

describe("SearchView 商品名命中面（issue #1885 / ADR-0138 决策 14）", () => {
  it("命中交易整单呈现全部购买项行（不裁剪命中行），订单级金额只出现一次", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "采购订单");
    expect(wrapper.text()).toContain("共 1 笔");
    const bodyRows = wrapper.findComponent(NDataTable).findAll("tbody tr");
    expect(bodyRows.length).toBe(3);
    for (const [name, qty] of [
      ["渴望猫粮", "共 1 件"],
      ["洗衣液", "共 2 件"],
      ["纸巾", "共 3 件"],
    ] as const) {
      expect(wrapper.text()).toContain(name);
      expect(wrapper.text()).toContain(qty);
    }
    expect(wrapper.text()).toContain("商品 / 备注");
    const amountText = formatAmount(128, cny);
    const tableText = wrapper.findComponent(NDataTable).text();
    expect(tableText.split(amountText).length - 1).toBe(1);
    expect(wrapper.get('[data-testid="search-hit-summary"]').text()).toContain(amountText);
    expect(lastSearchArgs()).toMatchObject({ query: "采购订单" });
  });

  it("无购买项的存量行搜索呈现零变化（备注形态渲染）", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "报销");
    const bodyRows = wrapper.findComponent(NDataTable).findAll("tbody tr");
    expect(bodyRows.length).toBe(2);
    expect(wrapper.text()).toContain("报销");
    expect(wrapper.text()).not.toContain("渴望猫粮");
  });

  it("移动档命中同样整单呈现：卡片内逐行列出购买项", async () => {
    setFakeMedia({ width: 839 });
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "采购订单");
    expect(wrapper.text()).toContain("共 1 笔");
    const card = wrapper.find(".transaction-card");
    expect(card.exists()).toBe(true);
    for (const name of ["渴望猫粮", "洗衣液", "纸巾"]) {
      expect(card.text()).toContain(name);
    }
    const amountText = formatAmount(128, cny);
    expect(card.text().split(amountText).length - 1).toBe(1);
  });

  it("命中购买项标粗高亮，陪跑购买项不标粗（桌面与移动一致）", async () => {
    wireInvokeSeam({
      overrides: {
        list_accounts: mockAccounts,
        list_categories: mockCategories,
        list_merchants: mockMerchants,
        report_date_range: MOCK_RANGE,
        search_transactions: () =>
          Promise.resolve({
            items: [mockTransactions.find((t) => t.id === "tx-po")!],
            total: 1,
            summary: {
              income_net_cents: 0,
              expense_net_cents: 128,
              transfer_cents: 0,
              buy_cents: 0,
              sell_cents: 0,
            },
          }),
      },
    });
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "猫粮");
    const hits = wrapper.findAll('[data-purchase-hit="true"]');
    expect(hits.length).toBe(1);
    expect(hits[0].text()).toContain("渴望猫粮");
    expect(hits[0].attributes("style")).toContain("font-weight: 600");

    await wrapper.find("input").setValue("洗衣液");
    await nextTick();
    expect(wrapper.find('[data-purchase-hit="true"]').text()).toContain("渴望猫粮");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    await nextTick();
    await nextTick();
    expect(wrapper.findAll('[data-purchase-hit="true"]').length).toBe(1);
    expect(wrapper.find('[data-purchase-hit="true"]').text()).toContain("洗衣液");

    setFakeMedia({ width: 839 });
    const mobile = mount(SearchView);
    await nextTick();
    await typeAndSearch(mobile, "纸巾");
    const mobileHits = mobile.findAll('[data-purchase-hit="true"]');
    expect(mobileHits.length).toBe(1);
    expect(mobileHits[0].text()).toContain("纸巾");
  });
});

describe("SearchView 会话保留与页大小（issue #2301）", () => {
  it("离开再回：关键词/筛选/页码不丢且按原页码恢复搜索", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "午餐");
    await minAmountInput(wrapper).setValue("10");
    await applyFilters();
    const pageTwo = wrapper.findAll(".n-pagination-item").find((el) => el.text() === "2");
    await pageTwo!.trigger("click");
    await nextTick();
    await nextTick();
    expect(lastSearchArgs()).toMatchObject({ query: "午餐", page: 2, amountMinCents: 1000 });
    const callsBefore = searchCalls().length;
    wrapper.unmount();

    const restored = mount(SearchView);
    await flushPromises();
    expect((restored.find("input").element as HTMLInputElement).value).toBe("午餐");
    expect(
      (
        restored.findAll("input").find((i) => i.attributes("placeholder")?.includes("最低金额"))!
          .element as HTMLInputElement
      ).value,
    ).toBe("10");
    expect(restored.text()).toContain("共");
    expect(searchCalls().length).toBeGreaterThan(callsBefore);
    expect(lastSearchArgs()).toMatchObject({ query: "午餐", page: 2, amountMinCents: 1000 });
  });

  it("页大小选择：切换 10 条/页回到第 1 页并按新页大小搜索", async () => {
    setFakeMedia({ width: 600 });
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "午餐");
    expect(wrapper.findAll(".transaction-card").length).toBe(20);
    const pager = wrapper.findComponent(NPagination);
    pager.vm.$emit("update:pageSize", 10);
    await nextTick();
    await nextTick();
    await flushPromises();
    expect(lastSearchArgs()).toMatchObject({ query: "午餐", page: 1, pageSize: 10 });
    expect(wrapper.findAll(".transaction-card").length).toBe(10);
  });
});

describe("SearchView 高优先级 UI/UX 修复回归", () => {
  it("加载三态：首次输入/恢复会话/无结果改条件均在结果区展示搜索中，不误显空态", async () => {
    vi.useFakeTimers();
    let release!: (value: unknown) => void;
    const pending = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    wireInvokeSeam({
      overrides: {
        list_accounts: mockAccounts,
        list_categories: mockCategories,
        list_merchants: mockMerchants,
        report_date_range: MOCK_RANGE,
        search_transactions: () => pending(),
      },
    });
    const wrapper = mount(SearchView);
    await nextTick();
    expect(wrapper.find('[data-testid="search-initial-empty"]').exists()).toBe(true);

    await wrapper.find("input").setValue("午餐");
    await nextTick();
    expect(wrapper.find('[data-testid="search-loading"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="search-initial-empty"]').exists()).toBe(false);

    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    await nextTick();
    expect(wrapper.find('[data-testid="search-loading"]').exists()).toBe(true);
    expect(wrapper.findComponent(NSpin).props("show")).toBe(true);

    release({
      items: [],
      total: 0,
      summary: {
        income_net_cents: 0,
        expense_net_cents: 0,
        transfer_cents: 0,
        buy_cents: 0,
        sell_cents: 0,
      },
    });
    await flushPromises();
    expect(wrapper.find('[data-testid="search-no-results"]').exists()).toBe(true);

    await wrapper.find("input").setValue("午餐2");
    await nextTick();
    expect(wrapper.find('[data-testid="search-loading"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="search-no-results"]').exists()).toBe(false);
    release({
      items: [],
      total: 0,
      summary: {
        income_net_cents: 0,
        expense_net_cents: 0,
        transfer_cents: 0,
        buy_cents: 0,
        sell_cents: 0,
      },
    });
    await flushPromises();
    wrapper.unmount();

    const session = useSearchSessionStore();
    session.keyword = "恢复";
    const restored = mount(SearchView);
    await nextTick();
    expect(restored.find('[data-testid="search-loading"]').exists()).toBe(true);
    expect(restored.find('[data-testid="search-initial-empty"]').exists()).toBe(false);
    release({
      items: [],
      total: 0,
      summary: {
        income_net_cents: 0,
        expense_net_cents: 0,
        transfer_cents: 0,
        buy_cents: 0,
        sell_cents: 0,
      },
    });
    await flushPromises();
    expect(restored.find('[data-testid="search-no-results"]').exists()).toBe(true);
  });

  it("错误态与重试：首次失败不落初始空态，二次失败不滞留旧结果，点重试重拉恢复", async () => {
    vi.useFakeTimers();
    let shouldFail = true;
    wireInvokeSeam({
      overrides: {
        list_accounts: mockAccounts,
        list_categories: mockCategories,
        list_merchants: mockMerchants,
        report_date_range: MOCK_RANGE,
        search_transactions: () => {
          if (shouldFail) return Promise.reject(new Error("search boom"));
          return Promise.resolve({
            items: [makeTransaction({ id: "ok-1", note: "报销" })],
            total: 1,
            summary: {
              income_net_cents: 0,
              expense_net_cents: 1000,
              transfer_cents: 0,
              buy_cents: 0,
              sell_cents: 0,
            },
          });
        },
      },
    });
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "报销");
    await flushPromises();
    const firstAlert = wrapper.get('[data-testid="search-error"]');
    expect(wrapper.findComponent(NAlert).props("type")).toBe("error");
    expect(firstAlert.text()).toContain("search boom");
    expect(wrapper.find('[data-testid="search-initial-empty"]').exists()).toBe(false);

    shouldFail = false;
    await wrapper.get('[data-testid="search-retry"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="search-error"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="search-hit-summary"]').text()).toContain("共 1 笔");

    shouldFail = true;
    await typeAndSearch(wrapper, "报销2");
    await flushPromises();
    expect(wrapper.find('[data-testid="search-error"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="search-hit-summary"]').exists()).toBe(false);
    expect(wrapper.findComponent(NDataTable).exists()).toBe(false);

    shouldFail = false;
    await wrapper.get('[data-testid="search-retry"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="search-error"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="search-hit-summary"]').text()).toContain("共 1 笔");
  });

  it("金额同源解析：表达式/尾点正常换算，倒置/负数/超精度排除已应用筛选且不抹掉旧结果", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();

    await minAmountInput(wrapper).setValue("10+20");
    await applyFilters();
    expect(lastSearchArgs()).toMatchObject({ amountMinCents: 3000, amountMaxCents: null });
    expect(wrapper.text()).toContain("已应用筛选");
    expect(wrapper.text()).toContain(`最低 ${formatAmount(3000, cny)}`);

    await minAmountInput(wrapper).setValue("10.");
    await applyFilters();
    expect(lastSearchArgs()).toMatchObject({ amountMinCents: 1000, amountMaxCents: null });
    expect(wrapper.text()).toContain(`最低 ${formatAmount(1000, cny)}`);
    const callsAfterValid = searchCalls().length;
    const prevSummary = wrapper.get('[data-testid="search-hit-summary"]').text();

    await maxAmountInput(wrapper).setValue("5");
    await applyFilters();
    expect(searchCalls().length).toBe(callsAfterValid);
    expect(wrapper.find('[data-testid="search-amount-range-error"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain("已应用筛选");
    expect(wrapper.get('[data-testid="search-hit-summary"]').text()).toBe(prevSummary);

    await maxAmountInput(wrapper).setValue("");
    await minAmountInput(wrapper).setValue("-5");
    await applyFilters();
    expect(searchCalls().length).toBe(callsAfterValid);
    expect(wrapper.find('[data-testid="search-amount-min-error"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain("已应用筛选");
    expect(wrapper.get('[data-testid="search-hit-summary"]').text()).toBe(prevSummary);

    await minAmountInput(wrapper).setValue("12.345");
    await applyFilters();
    expect(searchCalls().length).toBe(callsAfterValid);
    expect(wrapper.find('[data-testid="search-amount-min-error"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain("已应用筛选");
    expect(wrapper.get('[data-testid="search-hit-summary"]').text()).toBe(prevSummary);
  });

  it("越界页码自动钳制并写回会话 store 后重拉", async () => {
    vi.useFakeTimers();
    const session = useSearchSessionStore();
    session.keyword = "午餐";
    session.setPage(5);
    const wrapper = mount(SearchView);
    await flushPromises();
    expect(session.page).toBe(2);
    expect(lastSearchArgs()).toMatchObject({ query: "午餐", page: 2, pageSize: 20 });
    expect(wrapper.get('[data-testid="search-hit-summary"]').text()).toContain("共 23 笔");
    expect(wrapper.findComponent(NDataTable).findAll("tbody tr").length).toBe(3);
  });

  it("触控轴下筛选栏与空态 tiny 按钮挂 touch-hit-area", async () => {
    setFakeMedia({ width: 390, hover: "none", pointer: "coarse" });
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "不存在的关键字");
    await minAmountInput(wrapper).setValue("10");
    await applyFilters();
    for (const id of [
      "search-clear-filters",
      "search-reset-search",
      "search-empty-clear-filters",
      "search-empty-reset-search",
    ]) {
      const btn = wrapper.get(`[data-testid="${id}"]`);
      expect(btn.classes(), id).toContain("touch-hit-area");
      expect(btn.attributes("style"), id).toContain("--touch-hit-inset: -13px -14px");
    }
  });

  it("i18n：en-US 切换重置搜索与搜索中文案同步", async () => {
    vi.useFakeTimers();
    let release!: (value: unknown) => void;
    wireInvokeSeam({
      overrides: {
        list_accounts: mockAccounts,
        list_categories: mockCategories,
        list_merchants: mockMerchants,
        report_date_range: MOCK_RANGE,
        search_transactions: () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      },
    });
    const wrapper = mount(SearchView);
    await nextTick();
    try {
      await applyLocale("en-US");
      await nextTick();
      await wrapper.find("input").setValue("lunch");
      await nextTick();
      expect(wrapper.get('[data-testid="search-loading"]').text()).toContain("Searching…");
      expect(wrapper.get('[data-testid="search-reset-search"]').text()).toContain("Reset search");
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
      await nextTick();
      release({
        items: [],
        total: 0,
        summary: {
          income_net_cents: 0,
          expense_net_cents: 0,
          transfer_cents: 0,
          buy_cents: 0,
          sell_cents: 0,
        },
      });
      await flushPromises();
    } finally {
      await applyLocale("zh-CN");
      await nextTick();
    }
  });
});

describe("SearchView 中优先级 UI/UX 修复回归（#8-#13）", () => {
  it("#8 桌面表格补齐 row-key 与订单块样式类 purchase-block-row / purchase-block-last", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "采购订单");
    const table = wrapper.findComponent(NDataTable);
    const rows = table.findAll("tbody tr");
    expect(rows.length).toBe(3);
    expect(rows[0].classes()).toContain("purchase-block-row");
    expect(rows[0].classes()).not.toContain("purchase-block-last");
    expect(rows[1].classes()).toContain("purchase-block-row");
    expect(rows[1].classes()).not.toContain("purchase-block-last");
    expect(rows[2].classes()).toContain("purchase-block-row");
    expect(rows[2].classes()).toContain("purchase-block-last");
    const rowKeyFn = table.props("rowKey") as (row: Transaction) => string;
    const data = table.props("data") as Transaction[];
    expect(new Set(data.map(rowKeyFn)).size).toBe(3);
  });

  it("#9 注册 ViewReset：Esc 复位清空关键字、筛选与结果并回到第 1 页", async () => {
    vi.useFakeTimers();
    const session = useSearchSessionStore();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "午餐");
    await minAmountInput(wrapper).setValue("10");
    await applyFilters();
    expect(wrapper.find('[data-testid="search-hit-summary"]').exists()).toBe(true);
    expect(fireViewReset()).toBe(true);
    await nextTick();
    expect(session.keyword).toBe("");
    expect(session.amountMinYuan).toBe("");
    expect(session.page).toBe(1);
    expect(wrapper.find('[data-testid="search-initial-empty"]').exists()).toBe(true);
  });

  it("#9 接入分页快捷键 [ / ]、期间快捷键 , / . 与指针轴快捷键提示", async () => {
    freezeToday();
    setFakeMedia({ hover: "hover", pointer: "fine", width: 1280 });
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "午餐");
    expect(wrapper.text()).toContain("[ 上一页 · ] 下一页");
    const pager = wrapper.findComponent(NPagination);
    expect(pager.props("showQuickJumper")).toBe(true);
    expect(wrapper.find(`.${searchPaginationRow}`).exists()).toBe(true);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "]" }));
    await flushPromises();
    expect(lastSearchArgs()).toMatchObject({ query: "午餐", page: 2 });

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "[" }));
    await flushPromises();
    expect(lastSearchArgs()).toMatchObject({ query: "午餐", page: 1 });

    await clickChip(wrapper, "当月");
    await applyFilters();
    expect(periodLabel(wrapper)).toBe("2026年2月");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "." }));
    await applyFilters();
    expect(periodLabel(wrapper)).toBe("2026年3月");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "," }));
    await applyFilters();
    expect(periodLabel(wrapper)).toBe("2026年2月");
    wrapper.unmount();
  });

  it("#10 无障碍：role=search、input aria-label/type/enterkeyhint、报错 alert 与命中汇总 live 区", async () => {
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    expect(wrapper.find('[role="search"]').exists()).toBe(true);

    const kwInput = wrapper.find("input");
    expect(kwInput.attributes("type")).toBe("search");
    expect(kwInput.attributes("enterkeyhint")).toBe("search");
    expect(kwInput.attributes("aria-label")).toBe("搜索关键字");

    expect(minAmountInput(wrapper).attributes("aria-label")).toBe("最低金额");
    expect(maxAmountInput(wrapper).attributes("aria-label")).toBe("最高金额");

    await minAmountInput(wrapper).setValue("abc");
    await nextTick();
    expect(minAmountInput(wrapper).attributes("aria-invalid")).toBe("true");
    expect(minAmountInput(wrapper).attributes("aria-describedby")).toBe("search-amount-min-error");
    const errEl = wrapper.get('[data-testid="search-amount-min-error"]');
    expect(errEl.attributes("id")).toBe("search-amount-min-error");
    expect(errEl.attributes("role")).toBe("alert");

    await minAmountInput(wrapper).setValue("100");
    await maxAmountInput(wrapper).setValue("10");
    await nextTick();
    expect(maxAmountInput(wrapper).attributes("aria-invalid")).toBe("true");
    expect(maxAmountInput(wrapper).attributes("aria-describedby")).toBe(
      "search-amount-range-error",
    );
    expect(wrapper.get('[data-testid="search-amount-range-error"]').attributes("role")).toBe(
      "alert",
    );

    await minAmountInput(wrapper).setValue("");
    await maxAmountInput(wrapper).setValue("");
    await typeAndSearch(wrapper, "报销");
    const summary = wrapper.get('[data-testid="search-hit-summary"]');
    expect(summary.attributes("role")).toBe("status");
    expect(summary.attributes("aria-live")).toBe("polite");
  });

  it("#12 桌面行点击打开只读详情并支持定位原交易，账户/商户下钻透传当前日期范围", async () => {
    freezeToday();
    const wrapper = mount(SearchView);
    await nextTick();
    await clickChip(wrapper, "当季");
    await typeAndSearch(wrapper, "家电采购");
    const acctBtn = wrapper.find('button[data-tx-action="account-drill"]');
    await acctBtn.trigger("click");
    expect(pushMock).toHaveBeenLastCalledWith({
      name: "transactions",
      query: { account: "acc-cash", dateFrom: "2026-01-01", dateTo: "2026-03-31" },
    });
    const merchBtn = wrapper.find('button[data-tx-action="merchant-drill"]');
    await merchBtn.trigger("click");
    expect(pushMock).toHaveBeenLastCalledWith({
      name: "transactions",
      query: { merchant: "mer-jd", dateFrom: "2026-01-01", dateTo: "2026-03-31" },
    });
    expect(wrapper.findComponent(NModal).props("show")).toBe(false);

    const row = wrapper.findComponent(NDataTable).find("tbody tr");
    await row.trigger("click");
    await flushPromises();
    expect(wrapper.findComponent(NModal).props("show")).toBe(true);
    const locateBtn = document.body.querySelector(
      '[data-testid="search-detail-locate"]',
    ) as HTMLElement | null;
    expect(locateBtn).toBeTruthy();
    locateBtn!.click();
    await flushPromises();
    expect(pushMock).toHaveBeenLastCalledWith({
      name: "transactions",
      query: { focus: "tx-mer" },
    });
    wrapper.unmount();
  });

  it("#13 翻页回顶部 & 卸载清理 debounce 与作废在途请求", async () => {
    vi.useFakeTimers();
    const scrollSpy = vi.spyOn(Element.prototype, "scrollTo");
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "午餐");
    scrollSpy.mockClear();
    const pager = wrapper.findComponent(NPagination);
    pager.vm.$emit("update:page", 2);
    await flushPromises();
    expect(scrollSpy).toHaveBeenCalledWith({ top: 0 });
    scrollSpy.mockRestore();

    let release!: (value: unknown) => void;
    wireInvokeSeam({
      overrides: {
        list_accounts: mockAccounts,
        list_categories: mockCategories,
        list_merchants: mockMerchants,
        report_date_range: MOCK_RANGE,
        search_transactions: () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      },
    });
    const callsBeforeDebounce = searchCalls().length;
    await wrapper.find("input").setValue("待取消防抖");
    await nextTick();
    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS + 100);
    expect(searchCalls().length).toBe(callsBeforeDebounce);

    const pendingWrapper = mount(SearchView);
    await nextTick();
    await pendingWrapper.find("input").setValue("待取消在途");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    await nextTick();
    pendingWrapper.unmount();
    release({
      items: [makeTransaction({ id: "late-unmount", note: "晚到" })],
      total: 1,
      summary: {
        income_net_cents: 0,
        expense_net_cents: 100,
        transfer_cents: 0,
        buy_cents: 0,
        sell_cents: 0,
      },
    });
    await flushPromises();
  });
});

describe("SearchView 低优先级 UI/UX 修复回归（#14-#16）", () => {
  it("#14 移动档金额框弹性双列并呈现 ~ 分隔符，空态置于居中容器", async () => {
    setFakeMedia({ width: 390, hover: "none", pointer: "coarse" });
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await flushPromises();
    const range = wrapper.get('[data-testid="search-amount-range"]');
    expect(range.classes()).toContain(searchAmountRangeMobile);
    expect(wrapper.get('[data-testid="search-amount-sep"]').text()).toBe("~");
    const minRoot = minAmountInput(wrapper).element.closest(".n-input");
    const maxRoot = maxAmountInput(wrapper).element.closest(".n-input");
    expect(minRoot?.classList.contains(searchAmountInputMobile)).toBe(true);
    expect(maxRoot?.classList.contains(searchAmountInputMobile)).toBe(true);
    const initialCenter = wrapper.get('[data-testid="search-empty-center"]');
    expect(initialCenter.classes()).toContain(searchEmptyCenter);
    expect(initialCenter.find('[data-testid="search-initial-empty"]').exists()).toBe(true);

    await typeAndSearch(wrapper, "不存在的关键字");
    const noResultsCenter = wrapper.get('[data-testid="search-empty-center"]');
    expect(noResultsCenter.classes()).toContain(searchEmptyCenter);
    expect(noResultsCenter.find('[data-testid="search-no-results"]').exists()).toBe(true);
  });

  it("#15 指针轴挂载自动聚焦关键字框，触控轴不聚焦，搜索前缀图标存在", async () => {
    setFakeMedia({ width: 1280, hover: "hover", pointer: "fine" });
    const desktop = mount(SearchView, { attachTo: document.body });
    await flushPromises();
    expect(desktop.find('[data-testid="search-keyword-icon"]').exists()).toBe(true);
    expect(document.activeElement).toBe(desktop.find("input").element);
    desktop.unmount();

    setFakeMedia({ width: 390, hover: "none", pointer: "coarse" });
    const mobile = mount(SearchView, { attachTo: document.body });
    await flushPromises();
    expect(mobile.find('[data-testid="search-keyword-icon"]').exists()).toBe(true);
    expect(document.activeElement).not.toBe(mobile.find("input").element);
    mobile.unmount();
  });

  it("#15 非购买项字段统一命中高亮（桌面与移动：备注/商户/账户/分类）", async () => {
    wireInvokeSeam({
      overrides: {
        list_accounts: mockAccounts,
        list_categories: mockCategories,
        list_merchants: mockMerchants,
        report_date_range: MOCK_RANGE,
        search_transactions: () =>
          Promise.resolve({
            items: [mockTransactions.find((t) => t.id === "tx-mer")!],
            total: 1,
            summary: {
              income_net_cents: 0,
              expense_net_cents: 100,
              transfer_cents: 0,
              buy_cents: 0,
              sell_cents: 0,
            },
          }),
      },
    });
    vi.useFakeTimers();
    const wrapper = mount(SearchView);
    await nextTick();
    await typeAndSearch(wrapper, "家电采购");
    const noteHit = wrapper.find('[data-search-hit="note"]');
    expect(noteHit.exists()).toBe(true);
    expect(noteHit.text()).toContain("家电采购");
    expect(noteHit.classes()).toContain("search-hit");
    expect(wrapper.find('[data-search-hit="merchant"]').exists()).toBe(false);

    await typeAndSearch(wrapper, "京东");
    const merchantHit = wrapper.find('[data-search-hit="merchant"]');
    expect(merchantHit.exists()).toBe(true);
    expect(merchantHit.text()).toContain("京东");
    expect(merchantHit.classes()).toContain("search-hit");

    await typeAndSearch(wrapper, "现金");
    const accountHit = wrapper.find('[data-search-hit="account"]');
    expect(accountHit.exists()).toBe(true);
    expect(accountHit.text()).toContain("现金");
    expect(accountHit.classes()).toContain("search-hit");

    await typeAndSearch(wrapper, "餐饮");
    const categoryHit = wrapper.find('[data-search-hit="category"]');
    expect(categoryHit.exists()).toBe(true);
    expect(categoryHit.text()).toContain("餐饮");
    expect(categoryHit.classes()).toContain("search-hit");

    wrapper.unmount();

    setFakeMedia({ width: 390, hover: "none", pointer: "coarse" });
    const mobile = mount(SearchView);
    await nextTick();
    await typeAndSearch(mobile, "家电采购");
    const mobileNoteHit = mobile.find('[data-search-hit="note"]');
    expect(mobileNoteHit.exists()).toBe(true);
    expect(mobileNoteHit.text()).toContain("家电采购");
    expect(mobileNoteHit.classes()).toContain("search-hit");
    await typeAndSearch(mobile, "京东");
    expect(mobile.find('[data-search-hit="merchant"]').classes()).toContain("search-hit");
    await typeAndSearch(mobile, "现金");
    expect(mobile.find('[data-search-hit="account"]').classes()).toContain("search-hit");
    await typeAndSearch(mobile, "餐饮");
    expect(mobile.find('[data-search-hit="category"]').classes()).toContain("search-hit");
    mobile.unmount();
  });

  it("#16 金额框随默认币种动态显示前缀符号且不硬编码「元」（zh/en 一致）", async () => {
    const app = useAppStore();
    wireInvokeSeam({
      overrides: {
        list_currencies: [
          { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
          { code: "USD", name: "美元", symbol: "$", decimal_places: 2 },
        ],
        list_accounts: mockAccounts,
        list_categories: mockCategories,
        list_merchants: mockMerchants,
        report_date_range: MOCK_RANGE,
      },
      refreshReferenceStores: true,
    });
    await useReferenceStore().refresh();
    try {
      const wrapper = mount(SearchView);
      await flushPromises();
      const range = wrapper.get('[data-testid="search-amount-range"]');
      expect(range.text()).toContain("¥");
      expect(range.text()).not.toContain("元");
      expect(minAmountInput(wrapper).attributes("placeholder")).toBe("最低金额");
      expect(maxAmountInput(wrapper).attributes("placeholder")).toBe("最高金额");

      app.setDefaultCurrency("USD");
      await nextTick();
      expect(range.text()).toContain("$");
      expect(range.text()).not.toContain("¥");
      expect(minAmountInput(wrapper).attributes("placeholder")).not.toContain("元");

      await applyLocale("en-US");
      await nextTick();
      expect(range.text()).toContain("$");
      const inputs = range.findAll("input");
      expect(inputs[0].attributes("placeholder")).toBe("Min amount");
      expect(inputs[1].attributes("placeholder")).toBe("Max amount");
    } finally {
      app.setDefaultCurrency("CNY");
      await applyLocale("zh-CN");
      await nextTick();
    }
  });
});
