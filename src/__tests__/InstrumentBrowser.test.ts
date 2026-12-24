import { describe, it, expect, vi, beforeEach } from "vitest";
import { deferred } from "@ledger/test-support/deferred";
import { lastInvokeArgs, mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { h, nextTick } from "vue";
import { NDialogProvider } from "naive-ui";
import { assertTableScrollXAtAllTiers } from "@ledger/test-support/mobile-scroll-x";
import { NDataTable, NSwitch } from "naive-ui";
import { useReferenceStore } from "@/stores/reference";
import InstrumentBrowser from "@/investment/InstrumentBrowser.vue";
import {
  INSTRUMENT_SYNC_PROGRESS_EVENT,
  resetInstrumentInfoSyncForTest,
} from "@/investment/useInstrumentInfoSync";
import { captureListenHandlers } from "@ledger/test-support/listen-mock";
import { hoverTipText } from "@ledger/test-support/tooltip";
import { messageCalls } from "@ledger/test-support/message-mock";
import { makeInstrument } from "./factories";
import { VIEW_STATE_KEYS } from "@ledger/utils/view-state";
import { firePricesChanged, resetPricesChangedHandler } from "./prices-changed-mock";
import type { Instrument } from "@ledger/types";

vi.mock("@/investment/usePricesChanged", async () => {
  const { capturePricesChangedHandler } = await import("./prices-changed-mock");
  return {
    usePricesChanged: (cb: () => void) => capturePricesChangedHandler(cb),
  };
});

function mountBrowser() {
  return mount(NDialogProvider, {
    slots: { default: () => h(InstrumentBrowser) },
  });
}

const mockInstruments: Instrument[] = [
  {
    id: "inst-1",
    symbol: "600000",
    type: "stock",
    name: "浦发银行",
    currency_code: "CNY",
    market: "sh",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    source: "eastmoney",
    price_cents: 1000,
    invested: true,
    price_channel: "quote",
  },
  {
    id: "inst-2",
    symbol: "000001",
    type: "stock",
    name: "平安银行",
    currency_code: "CNY",
    market: "sz",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    source: "eastmoney",
    price_cents: 1200,
    invested: false,
    price_channel: "quote",
  },
];

const BASE_DEFAULTS = {
  list_instruments: { items: mockInstruments, total: mockInstruments.length },
};

beforeEach(async () => {
  resetPricesChangedHandler();
  wireInvokeSeam({ defaults: BASE_DEFAULTS });
  const store = useReferenceStore();
  await store.refresh();
});

function bodyQuery(selector: string): HTMLElement | null {
  return document.body.querySelector(selector);
}

describe("InstrumentBrowser 来源跳转焦点定位（spec #704 / issue #1907）", () => {
  const focusInstrument: Instrument = {
    ...mockInstruments[0]!,
    id: "inst-sell",
    symbol: "600519",
    name: "招商银行",
    invested: false,
  };

  function mountWithFocus(id: string | null) {
    return mount(NDialogProvider, {
      slots: { default: () => h(InstrumentBrowser, { focusInstrumentId: id }) },
    });
  }

  it("focus id 在场：以 anchor_id 发起定位查询，页码切到锚点所在页且目标行高亮", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_instruments: (args?: { filter?: { anchor_id?: string } }) =>
          args?.filter?.anchor_id === "inst-sell"
            ? { items: [focusInstrument], total: 101, anchor_page: 3 }
            : { items: mockInstruments, total: mockInstruments.length },
      },
    });
    const wrapper = mountWithFocus("inst-sell");
    await flushPromises();
    expect(lastInvokeArgs("list_instruments").filter).toMatchObject({
      anchor_id: "inst-sell",
      page_size: 50,
    });
    expect(wrapper.find(".n-pagination .n-pagination-item--active").text()).toBe("3");
    const focusedRow = wrapper.find("tr.instrument-row-focused");
    expect(focusedRow.exists()).toBe(true);
    expect(focusedRow.text()).toContain("600519");
  });

  it("锚点不命中（anchor_page 缺省）：回落第 1 页，不高亮任何行", async () => {
    const wrapper = mountWithFocus("inst-ghost");
    await flushPromises();
    expect(wrapper.find(".n-pagination .n-pagination-item--active").text()).toBe("1");
    expect(wrapper.find("tr.instrument-row-focused").exists()).toBe(false);
  });

  it("无 focus：常规首拉，不携带 anchor_id、无高亮行", async () => {
    const wrapper = mountBrowser();
    await flushPromises();
    expect(
      (lastInvokeArgs("list_instruments").filter as { anchor_id?: string } | undefined)?.anchor_id,
    ).toBeUndefined();
    expect(wrapper.find("tr.instrument-row-focused").exists()).toBe(false);
  });
});

describe("InstrumentBrowser 走势入口退役（issue #1907）", () => {
  it("标的行不再有「走势」按钮列", async () => {
    const wrapper = mountBrowser();
    await flushPromises();
    expect(wrapper.find('[data-testid="view-trend-600000"]').exists()).toBe(false);
  });
});

describe("InstrumentBrowser 标的页工具栏", () => {
  it("工具栏包含「同步标的信息」按钮", async () => {
    const wrapper = mountBrowser();
    await flushPromises();
    expect(wrapper.find('[data-testid="sync-instrument-info"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("同步标的信息");
  });

  it("工具栏包含「只看持仓」开关", async () => {
    const wrapper = mountBrowser();
    await flushPromises();
    expect(wrapper.find('[data-testid="only-invested-switch"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("只看持仓");
  });

  it("现价列头带口径说明触发器：基金行显示的是单位净值（issue #1369）", async () => {
    const wrapper = mountBrowser();
    await flushPromises();
    const trigger = wrapper.find('[data-testid="browser-price-info"]');
    expect(trigger.exists()).toBe(true);
    expect(trigger.attributes("aria-label")).toBe("现价说明");
    expect(await hoverTipText(trigger)).toContain("单位净值");
    wrapper.unmount();
  });

  it("价格来源列头带口径说明触发器：四通道更新方式与系统标的不可删（#2309）", async () => {
    const wrapper = mountBrowser();
    await flushPromises();
    const trigger = wrapper.find('[data-testid="browser-price-source-info"]');
    expect(trigger.exists()).toBe(true);
    expect(trigger.attributes("aria-label")).toBe("价格来源说明");
    const tip = await hoverTipText(trigger);
    expect(tip).toContain("恒定价格钉死不变");
    expect(tip).toContain("无来源时现价恒空");
    expect(tip).toContain("系统同步的标的不可删除");
    wrapper.unmount();
  });

  it("勾选「只看持仓」后标的查询携带 only_invested=true", async () => {
    const wrapper = mountBrowser();
    await flushPromises();
    const sw = wrapper.find('[data-testid="only-invested-switch"]');
    await sw.trigger("click");
    await flushPromises();
    expect(lastInvokeArgs("list_instruments").filter).toMatchObject({ only_invested: true });
  });

  it("未勾选「只看持仓」时标的查询 only_invested 为 null", async () => {
    mountBrowser();
    await flushPromises();
    expect(lastInvokeArgs("list_instruments").filter).toMatchObject({ only_invested: null });
  });
});

describe("InstrumentBrowser 持仓标记列", () => {
  it("持仓标的显示「持仓」标记，未持仓显示 -", async () => {
    const wrapper = mountBrowser();
    await flushPromises();
    const investedCells = wrapper.findAll('td[data-col-key="invested"]');
    expect(investedCells.length).toBe(2);
    const texts = investedCells.map((c) => c.text());
    expect(texts).toContain("持仓");
    expect(texts).toContain("-");
  });
});

describe("InstrumentBrowser 同步标的信息按钮", () => {
  it("点击按钮触发 sync_instrument_info，进行中按钮 loading", async () => {
    let resolveSync!: (v: unknown) => void;
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        sync_instrument_info: () =>
          new Promise((res) => {
            resolveSync = res;
          }),
      },
    });
    const wrapper = mountBrowser();
    await flushPromises();
    const btn = wrapper.find('[data-testid="sync-instrument-info"]');
    await btn.trigger("click");
    await nextTick();
    expect(resolveSync).toBeDefined();
    expect(wrapper.find(".n-button--loading").exists()).toBe(true);
    resolveSync({ synced: 2, skipped: 1, message: "已同步 2 只，跳过 1 只" });
    await flushPromises();
    expect(wrapper.find(".n-button--loading").exists()).toBe(false);
  });

  it("同步成功显示结果消息", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        sync_instrument_info: () =>
          Promise.resolve({ synced: 2, skipped: 1, message: "已同步 2 只，跳过 1 只" }),
      },
    });
    const wrapper = mountBrowser();
    await flushPromises();
    await wrapper.find('[data-testid="sync-instrument-info"]').trigger("click");
    await flushPromises();
    expect(
      messageCalls().some(
        (m) => m.method === "success" && m.text.includes("已同步 2 只，跳过 1 只"),
      ),
    ).toBe(true);
    expect(wrapper.text()).not.toContain("已同步 2 只，跳过 1 只");
  });

  it("空库时同步不报错并提示「暂无标的可同步」", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_instruments: () => Promise.resolve({ items: [], total: 0 }),
        sync_instrument_info: () =>
          Promise.resolve({ synced: 0, skipped: 0, message: "暂无标的可同步" }),
      },
    });
    const wrapper = mountBrowser();
    await flushPromises();
    await wrapper.find('[data-testid="sync-instrument-info"]').trigger("click");
    await flushPromises();
    expect(
      messageCalls().some((m) => m.method === "success" && m.text.includes("暂无标的可同步")),
    ).toBe(true);
  });

  it("同步失败显示错误消息", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        sync_instrument_info: () => Promise.reject(new Error("网络错误")),
      },
    });
    const wrapper = mountBrowser();
    await flushPromises();
    await wrapper.find('[data-testid="sync-instrument-info"]').trigger("click");
    await flushPromises();
    expect(
      messageCalls().some((m) => m.method === "error" && m.text.includes("同步失败：网络错误")),
    ).toBe(true);
  });

  it("同步降级时明示「已降级、本次较慢」（issue #1376 存在性断言，ADR-0087）", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        sync_instrument_info: () =>
          Promise.resolve({
            synced: 3,
            skipped: 0,
            message: "已同步 3 只，跳过 0 只",
            bulk_degraded: true,
          }),
      },
    });
    resetInstrumentInfoSyncForTest();
    const wrapper = mountBrowser();
    await flushPromises();
    expect(wrapper.find('[data-testid="instrument-sync-degraded"]').exists()).toBe(false);

    await wrapper.find('[data-testid="sync-instrument-info"]').trigger("click");
    await flushPromises();
    const notice = wrapper.find('[data-testid="instrument-sync-degraded"]');
    expect(notice.exists()).toBe(true);
    expect(notice.text()).toBe("已降级、本次较慢");
  });

  it("正常路径（批量面命中，bulk_degraded:false）不渲染降级标注（issue #1376）", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        sync_instrument_info: () =>
          Promise.resolve({
            synced: 3,
            skipped: 0,
            message: "已同步 3 只，跳过 0 只",
            bulk_degraded: false,
          }),
      },
    });
    resetInstrumentInfoSyncForTest();
    const wrapper = mountBrowser();
    await flushPromises();
    await wrapper.find('[data-testid="sync-instrument-info"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="instrument-sync-degraded"]').exists()).toBe(false);
  });
});

describe("InstrumentBrowser 同步确定进度条（issue #897 / ADR-0095）", () => {
  it("同步进行中在列表顶部展示确定进度条，完成后收起、结果消息接棒", async () => {
    let resolveSync!: (v: unknown) => void;
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        sync_instrument_info: () =>
          new Promise((res) => {
            resolveSync = res;
          }),
      },
    });
    resetInstrumentInfoSyncForTest();
    const handlers = captureListenHandlers();
    const wrapper = mountBrowser();
    await flushPromises();
    expect(wrapper.find('[data-testid="instrument-sync-progress"]').exists()).toBe(false);

    await wrapper.find('[data-testid="sync-instrument-info"]').trigger("click");
    await nextTick();
    handlers.at(-1)!({ event: INSTRUMENT_SYNC_PROGRESS_EVENT, payload: { done: 37, total: 100 } });
    await flushPromises();

    const bar = wrapper.find('[data-testid="instrument-sync-progress"]');
    expect(bar.exists()).toBe(true);
    expect(bar.text()).toContain("同步标的信息 37/100");

    resolveSync({ synced: 100, skipped: 0, message: "已同步 100 只，跳过 0 只" });
    await flushPromises();
    expect(wrapper.find('[data-testid="instrument-sync-progress"]').exists()).toBe(false);
    expect(
      messageCalls().some(
        (m) => m.method === "success" && m.text.includes("已同步 100 只，跳过 0 只"),
      ),
    ).toBe(true);
  });
});

describe("InstrumentBrowser 价格失效信号（issue #238 / ADR-0031）", () => {
  it("信号触发后恰好重拉一次当前页查询", async () => {
    mountBrowser();
    await flushPromises();
    const before = mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_instruments").length;
    firePricesChanged();
    await flushPromises();
    const calls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_instruments");
    expect(calls.length).toBe(before + 1);
    const [, args] = calls.at(-1)!;
    expect(args).toMatchObject({
      filter: { search: null, market: null, only_invested: null, page: 1 },
    });
  });

  it("信号触发后原地重拉，保留分页状态（不重置到第 1 页抽走视线下的行）", async () => {
    const pool = Array.from({ length: 60 }, (_, i) =>
      makeInstrument({ id: `inst-${i + 1}`, symbol: String(600000 + i) }),
    );
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_instruments: (args?: Record<string, unknown>) => {
          const page = (args?.filter as { page?: number } | undefined)?.page ?? 1;
          return Promise.resolve({
            items: pool.slice((page - 1) * 50, page * 50),
            total: pool.length,
          });
        },
      },
    });
    const wrapper = mountBrowser();
    await flushPromises();
    const pageSymbols = () => wrapper.findAll('td[data-col-key="symbol"]').map((c) => c.text());
    expect(pageSymbols()).toEqual(pool.slice(0, 50).map((i) => i.symbol));

    const page2 = wrapper.findAll(".n-pagination-item").find((el) => el.text() === "2");
    expect(page2).toBeTruthy();
    await page2!.trigger("click");
    await flushPromises();
    expect(pageSymbols()).toEqual(pool.slice(50).map((i) => i.symbol));

    firePricesChanged();
    await flushPromises();
    const calls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_instruments");
    const [, args] = calls.at(-1)!;
    expect((args as { filter: { page: number } }).filter.page).toBe(2);
    expect(pageSymbols()).toEqual(pool.slice(50).map((i) => i.symbol));
  });
});

describe("InstrumentBrowser 全量同步退役（issue #698 / ADR-0081 决策 3）", () => {
  it("工具栏不再提供全量同步入口：命令、进度/取消事件与前端组装整体退役", async () => {
    const wrapper = mountBrowser();
    await flushPromises();
    expect(wrapper.find('[data-testid="full-sync"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("全量同步");
    expect(wrapper.find('[data-testid="sync-instrument-info"]').exists()).toBe(true);
  });
});

describe("InstrumentBrowser 添加投资标的入口（issue #697 / spec #690）", () => {
  it("工具栏包含「添加投资标的」按钮，点击打开统一对话框；旧「添加基金」「新建标的」入口已退役", async () => {
    const wrapper = mountBrowser();
    await flushPromises();
    expect(wrapper.find('[data-testid="add-instrument"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("添加投资标的");
    expect(wrapper.find('[data-testid="add-fund"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="create-instrument"]').exists()).toBe(false);
    await wrapper.find('[data-testid="add-instrument"]').trigger("click");
    await nextTick();
    await flushPromises();
    expect(bodyQuery('[data-testid="add-instrument-market"]')).not.toBeNull();
  });

  it("添加成功：页面级回执 + 列表重拉（回到第 1 页）", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
    });
    const wrapper = mountBrowser();
    await flushPromises();
    const before = mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_instruments").length;
    wrapper
      .findComponent({ name: "AddInstrumentModal" })
      .vm.$emit("added", "已添加投资标的：贵州茅台（600519 · 股票）最新价 123.45");
    await flushPromises();
    expect(wrapper.find('[data-testid="add-instrument-result"]').exists()).toBe(false);
    expect(
      messageCalls().some(
        (m) => m.method === "success" && m.text.includes("已添加投资标的：贵州茅台"),
      ),
    ).toBe(true);
    const after = mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_instruments").length;
    expect(after).toBe(before + 1);
  });
});

describe("InstrumentBrowser 移动档横向滚动下限（issue #849 / ADR-0088 决策 11 票⑨）", () => {
  it("全分档表格恒挂 scroll-x = 固定列宽总和 ≥990（中屏不压碎，#14c；删除恒挂即红）", async () => {
    await assertTableScrollXAtAllTiers(() => mountBrowser(), 990);
  });

  it("持仓过滤单一开关：无第二近义开关、开关带 aria-label 且与文案同 label 单元（#14a/b）", async () => {
    const wrapper = mountBrowser();
    await flushPromises();
    expect(wrapper.find('[data-testid="hide-uninvested-switch"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("隐藏无持仓标的");
    const sw = wrapper.findComponent(NSwitch);
    expect(sw.attributes("aria-label")).toBe("只看持仓");
    expect(sw.element.closest("label") ?? sw.element.parentElement?.tagName).toBeTruthy();
    wrapper.unmount();
  });

  it("现价列右对齐 + tabular-nums（与持仓/明细表一致，#14d）", async () => {
    const wrapper = mountBrowser();
    await flushPromises();
    const cols = wrapper.findComponent(NDataTable).props("columns") as Array<{
      key?: string;
      align?: string;
      className?: string;
    }>;
    const price = cols.find((c) => c.key === "price_cents")!;
    expect(price.align).toBe("right");
    expect(price.className).toContain("tabular-nums");
    wrapper.unmount();
  });
});

describe("InstrumentBrowser 自建标的删除（issue #292 / ADR-0036）", () => {
  function manualRow() {
    return makeInstrument({
      id: "inst-manual",
      symbol: "稳稳地幸福",
      type: "other",
      name: "稳稳地幸福",
      market: "unknown",
      source: "manual",
      invested: false,
    });
  }

  function listWith(...items: Instrument[]) {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_instruments: () => Promise.resolve({ items, total: items.length }),
      },
    });
  }

  async function clickDialogButton(text: string) {
    const btn = Array.from(document.body.querySelectorAll(".n-dialog button")).find(
      (b) => b.textContent?.trim() === text,
    );
    if (!btn) throw new Error(`dialog 中未找到按钮: ${text}`);
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await nextTick();
    await flushPromises();
    await new Promise((r) => setTimeout(r, 30));
  }

  it("删除按钮仅手动标的行渲染，同步行无删除动作", async () => {
    listWith(mockInstruments[0]!, manualRow());
    const wrapper = mountBrowser();
    await flushPromises();
    expect(wrapper.find('[data-testid="delete-instrument-稳稳地幸福"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="delete-instrument-600000"]').exists()).toBe(false);
  });

  it("点击删除弹确认框（含标的名称）；取消不调用 delete_instrument", async () => {
    listWith(manualRow());
    const wrapper = mountBrowser();
    await flushPromises();
    await wrapper.find('[data-testid="delete-instrument-稳稳地幸福"]').trigger("click");
    await nextTick();
    expect(document.body.querySelector(".n-dialog")).not.toBeNull();
    expect(document.body.querySelector(".n-dialog")!.textContent).toContain("稳稳地幸福");
    expect(mockInvoke).not.toHaveBeenCalledWith("delete_instrument", { id: "inst-manual" });
    await clickDialogButton("取消");
    expect(mockInvoke).not.toHaveBeenCalledWith("delete_instrument", { id: "inst-manual" });
  });

  it("确认后调用 delete_instrument，列表原地重拉并显示成功回执", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_instruments: () => Promise.resolve({ items: [manualRow()], total: 1 }),
        delete_instrument: () => Promise.resolve(),
      },
    });
    const wrapper = mountBrowser();
    await flushPromises();
    const before = mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_instruments").length;
    await wrapper.find('[data-testid="delete-instrument-稳稳地幸福"]').trigger("click");
    await nextTick();
    await clickDialogButton("删除");
    expect(mockInvoke).toHaveBeenCalledWith("delete_instrument", { id: "inst-manual" });
    expect(wrapper.find('[data-testid="delete-instrument-result"]').exists()).toBe(false);
    expect(
      messageCalls().some(
        (m) => m.method === "success" && m.text.includes("已删除标的：稳稳地幸福"),
      ),
    ).toBe(true);
    const after = mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_instruments").length;
    expect(after).toBe(before + 1);
  });

  it("删除失败（如已产生买卖流水）：显示后端中文错误，不重拉列表", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_instruments: () => Promise.resolve({ items: [manualRow()], total: 1 }),
        delete_instrument: () =>
          Promise.reject({
            kind: "Invalid",
            message: "该标的已有买卖流水，无法删除：可先删除相关交易后再试",
          }),
      },
    });
    const wrapper = mountBrowser();
    await flushPromises();
    const before = mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_instruments").length;
    await wrapper.find('[data-testid="delete-instrument-稳稳地幸福"]').trigger("click");
    await nextTick();
    await clickDialogButton("删除");
    expect(wrapper.find('[data-testid="delete-instrument-result"]').exists()).toBe(false);
    expect(
      messageCalls().some((m) => m.method === "error" && m.text.includes("已有买卖流水")),
    ).toBe(true);
    expect(messageCalls().some((m) => m.text.includes("[object Object]"))).toBe(false);
    const after = mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_instruments").length;
    expect(after).toBe(before);
  });
});

describe("InstrumentBrowser 价格来源列（issue #1189 / 词汇表「价格通道」）", () => {
  function rowsForPriceChannel() {
    return [
      makeInstrument({
        id: "inst-quote",
        symbol: "600000",
        type: "stock",
        source: "eastmoney",
        price_channel: "quote",
      }),
      makeInstrument({
        id: "inst-nav",
        symbol: "000001",
        type: "fund",
        market: "unknown",
        source: "manual",
        price_channel: "fund_nav",
      }),
      makeInstrument({
        id: "inst-constant",
        symbol: "000198",
        type: "fund",
        market: "unknown",
        source: "manual",
        price_channel: "constant",
      }),
      makeInstrument({
        id: "inst-manual",
        symbol: "稳稳地幸福",
        type: "other",
        market: "unknown",
        source: "manual",
        price_channel: "manual",
      }),
      makeInstrument({
        id: "inst-none",
        symbol: "ghost1",
        type: "stock",
        market: "unknown",
        source: "eastmoney",
        price_channel: "none",
      }),
    ];
  }

  function listWith(...items: Instrument[]) {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_instruments: () => Promise.resolve({ items, total: items.length }),
      },
    });
  }

  it("列头为「价格来源」，五通道各渲染对应标签（字典来源不再出现在列表）", async () => {
    listWith(...rowsForPriceChannel());
    const wrapper = mountBrowser();
    await flushPromises();
    const headers = wrapper.findAll("th").map((th) => th.text());
    expect(headers).toContain("价格来源");
    expect(headers).not.toContain("来源");
    const cells = wrapper.findAll('td[data-col-key="price_channel"]').map((c) => c.text());
    expect(cells).toEqual(["行情", "净值", "恒定价格", "手动报价", "无来源"]);
  });

  it("删除准入只认字典来源（价格通道无关）：手动字典行可删，同步字典行不可删", async () => {
    listWith(
      makeInstrument({
        id: "inst-east-manualch",
        symbol: "600001",
        type: "stock",
        market: "unknown",
        source: "eastmoney",
        price_channel: "manual",
      }),
      makeInstrument({
        id: "inst-manual-nav",
        symbol: "000002",
        type: "fund",
        market: "unknown",
        source: "manual",
        price_channel: "fund_nav",
      }),
    );
    const wrapper = mountBrowser();
    await flushPromises();
    expect(wrapper.find('[data-testid="delete-instrument-600001"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="delete-instrument-000002"]').exists()).toBe(true);
  });
});

describe("InstrumentBrowser 行内录价入口（issue #291 / ADR-0036；通道判定收口 issue #1060）", () => {
  function rowsForQuoteGating() {
    return [
      makeInstrument({
        id: "inst-st",
        symbol: "600000",
        type: "stock",
        source: "eastmoney",
        price_channel: "quote",
      }),
      makeInstrument({
        id: "inst-fund6",
        symbol: "000001",
        type: "fund",
        source: "manual",
        market: "unknown",
        price_channel: "fund_nav",
      }),
      makeInstrument({
        id: "inst-none",
        symbol: "ghost1",
        type: "stock",
        source: "eastmoney",
        market: "unknown",
        price_channel: "none",
      }),
      makeInstrument({
        id: "inst-other",
        symbol: "稳稳地幸福",
        type: "other",
        source: "manual",
        market: "unknown",
        price_channel: "manual",
      }),
      makeInstrument({
        id: "inst-bond",
        symbol: "019547",
        type: "bond",
        source: "manual",
        market: "unknown",
        price_channel: "manual",
      }),
      makeInstrument({
        id: "inst-fund-name",
        symbol: "稳稳地幸福2",
        type: "fund",
        source: "manual",
        market: "unknown",
        price_channel: "manual",
      }),
    ];
  }

  it("录价入口只对手动报价通道开放：行情 / 净值通道与无来源行无入口", async () => {
    const rows = rowsForQuoteGating();
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_instruments: () => Promise.resolve({ items: rows, total: rows.length }),
      },
    });
    const wrapper = mountBrowser();
    await flushPromises();
    const cells = wrapper.findAll('td[data-col-key="quote"]').map((c) => c.text());
    expect(cells).toEqual(["-", "-", "-", "录价", "录价", "录价"]);
    expect(wrapper.find('[data-testid="quote-600000"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="quote-000001"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="quote-ghost1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="quote-稳稳地幸福"]').exists()).toBe(true);
  });

  it("点击行内「录价」打开报价弹窗，弹窗内展示标的代码", async () => {
    const rows = [rowsForQuoteGating()[3]];
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_instruments: () => Promise.resolve({ items: rows, total: rows.length }),
      },
    });
    const wrapper = mountBrowser();
    await flushPromises();
    await wrapper.find('[data-testid="quote-稳稳地幸福"]').trigger("click");
    await nextTick();
    expect(document.body.textContent).toContain("录价 — 稳稳地幸福");
  });

  it("录价成功：页面级回执 + 列表零手动重拉（刷新由价格失效信号驱动）", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        record_manual_price: () =>
          Promise.resolve({ history_written: true, current_price_written: true }),
      },
    });
    const wrapper = mountBrowser();
    await flushPromises();
    const before = mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_instruments").length;
    wrapper
      .findComponent({ name: "ManualPriceModal" })
      .vm.$emit("quoted", "已录价：稳稳地幸福 现价更新为 1.318");
    await flushPromises();
    expect(wrapper.find('[data-testid="manual-quote-result"]').exists()).toBe(false);
    expect(
      messageCalls().some(
        (m) => m.method === "success" && m.text.includes("已录价：稳稳地幸福 现价更新为 1.318"),
      ),
    ).toBe(true);
    const after = mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_instruments").length;
    expect(after).toBe(before);
    firePricesChanged();
    await flushPromises();
    const refreshed = mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_instruments").length;
    expect(refreshed).toBe(before + 1);
  });
});

describe("InstrumentBrowser 空态（issue #1193）", () => {
  function listEmpty() {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_instruments: () => Promise.resolve({ items: [], total: 0 }),
      },
    });
  }

  it("库内无标的且无筛选：空态为「暂无标的」", async () => {
    listEmpty();
    const wrapper = mountBrowser();
    await flushPromises();
    const empty = wrapper.find('[data-testid="instruments-empty"]');
    expect(empty.exists()).toBe(true);
    expect(empty.text()).toBe("暂无标的");
    expect(wrapper.find('[data-testid="instruments-no-match"]').exists()).toBe(false);
  });

  it("筛选未命中：空态为「筛选条件下无匹配标的」，与「暂无标的」可区分", async () => {
    listEmpty();
    const wrapper = mountBrowser();
    await flushPromises();
    expect(wrapper.find('[data-testid="instruments-empty"]').exists()).toBe(true);
    await wrapper.find('[data-testid="only-invested-switch"]').trigger("click");
    await flushPromises();
    const noMatch = wrapper.find('[data-testid="instruments-no-match"]');
    expect(noMatch.exists()).toBe(true);
    expect(noMatch.text()).toBe("筛选条件下无匹配标的");
    expect(wrapper.find('[data-testid="instruments-empty"]').exists()).toBe(false);
  });

  it("加载门：首载在途不渲染空态，加载完成后空态才出现（空库不闪现「暂无标的」）", async () => {
    let resolveList!: (v: unknown) => void;
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_instruments: () =>
          new Promise((res) => {
            resolveList = res;
          }),
      },
    });
    const wrapper = mountBrowser();
    await nextTick();
    expect(wrapper.find('[data-testid="instruments-empty"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("暂无标的");
    resolveList({ items: [], total: 0 });
    await flushPromises();
    const empty = wrapper.find('[data-testid="instruments-empty"]');
    expect(empty.exists()).toBe(true);
    expect(empty.text()).toBe("暂无标的");
  });
});

describe("InstrumentBrowser 列表查询在途竞态（issue #1401）", () => {
  it("先发查询迟到不覆盖后发结果：列表呈现后发查询的行", async () => {
    const first = deferred<{ items: Instrument[]; total: number }>();
    const second = deferred<{ items: Instrument[]; total: number }>();
    let calls = 0;
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_instruments: () => {
          calls += 1;
          if (calls === 1) {
            return Promise.resolve({ items: mockInstruments, total: mockInstruments.length });
          }
          return calls === 2 ? first.promise : second.promise;
        },
      },
    });
    const wrapper = mountBrowser();
    await flushPromises();
    const sw = wrapper.find('[data-testid="only-invested-switch"]');
    await sw.trigger("click");
    await sw.trigger("click");
    expect(calls).toBe(3);

    second.resolve({
      items: [makeInstrument({ id: "inst-b", symbol: "BBB", name: "后发" })],
      total: 1,
    });
    await flushPromises();
    first.resolve({
      items: [makeInstrument({ id: "inst-a", symbol: "AAA", name: "先发" })],
      total: 1,
    });
    await flushPromises();

    const symbols = wrapper.findAll('td[data-col-key="symbol"]').map((c) => c.text());
    expect(symbols).toEqual(["BBB"]);
  });
});

describe("InstrumentBrowser 手动标的编辑入口（issue #2345）", () => {
  function manualRow(): Instrument {
    return makeInstrument({
      id: "inst-manual",
      symbol: "稳稳地幸福",
      type: "other",
      name: "稳稳地幸福",
      market: "unknown",
      source: "manual",
      invested: false,
    });
  }

  function listWith(...items: Instrument[]) {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        list_instruments: () => Promise.resolve({ items, total: items.length }),
        update_instrument_manual: () => Promise.resolve(),
      },
    });
  }

  it("编辑按钮仅手动标的行渲染，同步行动作恒为「-」无编辑入口", async () => {
    listWith(mockInstruments[0]!, manualRow());
    const wrapper = mountBrowser();
    await flushPromises();
    expect(wrapper.find('[data-testid="edit-instrument-稳稳地幸福"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="edit-instrument-600000"]').exists()).toBe(false);
    const cells = wrapper.findAll('td[data-col-key="actions"]').map((c) => c.text());
    expect(cells[0]).toBe("-");
    expect(cells[1]).toContain("编辑");
  });

  it("点击编辑打开改名改市场弹窗，弹窗内展示标的代码", async () => {
    listWith(manualRow());
    const wrapper = mountBrowser();
    await flushPromises();
    await wrapper.find('[data-testid="edit-instrument-稳稳地幸福"]').trigger("click");
    await nextTick();
    expect(document.body.textContent).toContain("编辑标的 — 稳稳地幸福");
  });

  it("编辑成功：页面级回执 + 列表重拉", async () => {
    listWith(manualRow());
    const wrapper = mountBrowser();
    await flushPromises();
    const before = mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_instruments").length;
    wrapper
      .findComponent({ name: "EditInstrumentModal" })
      .vm.$emit("updated", "已更新标的：好幸福");
    await flushPromises();
    expect(wrapper.find('[data-testid="edit-instrument-result"]').exists()).toBe(false);
    expect(
      messageCalls().some((m) => m.method === "success" && m.text.includes("已更新标的：好幸福")),
    ).toBe(true);
    const after = mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_instruments").length;
    expect(after).toBe(before + 1);
  });
});

describe("InstrumentBrowser 只看持仓设备偏好：单一服务端过滤开关（#14a，收编 issue #2345 前端截断路径）", () => {
  const symbolsOf = (wrapper: ReturnType<typeof mountBrowser>) =>
    wrapper.findAll('td[data-col-key="symbol"]').map((c) => c.text());

  it("默认关：首载查询 only_invested=null、无持久化记录", async () => {
    const wrapper = mountBrowser();
    await flushPromises();
    expect(symbolsOf(wrapper).sort()).toEqual(["000001", "600000"]);
    expect(lastInvokeArgs("list_instruments").filter).toMatchObject({ only_invested: null });
    expect(localStorage.getItem(VIEW_STATE_KEYS.hideUninvestedInstruments)).toBeNull();
  });

  it("开启单一开关：重新查询携带 only_invested=true（服务端过滤、分页总数随服务端）、偏好落设备存储", async () => {
    const wrapper = mountBrowser();
    await flushPromises();
    await wrapper.find('[data-testid="only-invested-switch"]').trigger("click");
    await flushPromises();
    expect(lastInvokeArgs("list_instruments").filter).toMatchObject({ only_invested: true });
    expect(localStorage.getItem(VIEW_STATE_KEYS.hideUninvestedInstruments)).toBe("true");
  });

  it("关回：查询回到 only_invested=null，设备级记录清除", async () => {
    const wrapper = mountBrowser();
    await flushPromises();
    const sw = wrapper.find('[data-testid="only-invested-switch"]');
    await sw.trigger("click");
    await flushPromises();
    await sw.trigger("click");
    await flushPromises();
    expect(lastInvokeArgs("list_instruments").filter).toMatchObject({ only_invested: null });
    expect(localStorage.getItem(VIEW_STATE_KEYS.hideUninvestedInstruments)).toBeNull();
  });

  it("预置偏好为开：首载即携带 only_invested=true（跨启动保持）", async () => {
    localStorage.setItem(VIEW_STATE_KEYS.hideUninvestedInstruments, "true");
    mountBrowser();
    await flushPromises();
    expect(lastInvokeArgs("list_instruments").filter).toMatchObject({ only_invested: true });
  });

  it("预置脏值：整体回默认关，首载 only_invested=null", async () => {
    localStorage.setItem(VIEW_STATE_KEYS.hideUninvestedInstruments, '"true"');
    mountBrowser();
    await flushPromises();
    expect(lastInvokeArgs("list_instruments").filter).toMatchObject({ only_invested: null });
  });
});
