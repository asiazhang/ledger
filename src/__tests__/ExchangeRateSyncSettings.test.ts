import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { captureListenHandlers, type CapturedListener } from "@ledger/test-support/listen-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { NButton } from "naive-ui";
import ExchangeRateSyncSettings from "@/settings/ExchangeRateSyncSettings.vue";
import { FX_SYNC_PROGRESS_EVENT, resetFxSyncForTest } from "@/settings/useFxSync";

let progressHandlers: CapturedListener[] = [];

beforeEach(() => {
  resetFxSyncForTest();
  progressHandlers = captureListenHandlers();
});

function fireProgress(payload: unknown): void {
  expect(progressHandlers.length).toBeGreaterThan(0);
  progressHandlers.at(-1)!({ event: FX_SYNC_PROGRESS_EVENT, payload });
}

const REPORT = {
  full_backfilled: true,
  persist: {
    pairs: 10,
    points: 30,
    earliest: "2026-06-27",
    latest: "2026-09-18",
    manual_protected: 0,
  },
};

function mountCard() {
  return mount(ExchangeRateSyncSettings);
}

function syncButton(wrapper: ReturnType<typeof mountCard>) {
  return wrapper.findComponent(NButton);
}

describe("ExchangeRateSyncSettings.vue — 设置页「同步汇率」入口（issue #1545）", () => {
  it("渲染汇率同步卡片与手动触发按钮", () => {
    wireInvokeSeam();
    const wrapper = mountCard();
    expect(wrapper.text()).toContain("同步汇率");
    expect(wrapper.text()).toContain("立即同步");
  });

  it("hint 明示参考汇率只用于折算展示（#2310）", () => {
    wireInvokeSeam();
    const wrapper = mountCard();
    expect(wrapper.text()).toContain("只用于折算展示");
  });

  it("点击同步调 sync_exchange_rates，成功后呈现覆盖区间 / 条数并恢复可点", async () => {
    wireInvokeSeam({ defaults: { sync_exchange_rates: REPORT } });
    const wrapper = mountCard();
    await syncButton(wrapper).trigger("click");
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([c]) => c === "sync_exchange_rates")).toBe(true);
    expect(wrapper.text()).toContain("同步完成");
    expect(wrapper.text()).toContain("30");
    expect(wrapper.text()).toContain("2026-06-27");
    expect(wrapper.text()).toContain("2026-09-18");
    expect(syncButton(wrapper).props("disabled")).toBe(false);
  });

  it("进行中不可重复触发：在途时按钮禁用，收尾后恢复", async () => {
    let release!: () => void;
    const inFlight = new Promise<typeof REPORT>((resolve) => {
      release = () => resolve(REPORT);
    });
    wireInvokeSeam({ overrides: { sync_exchange_rates: () => inFlight } });
    const wrapper = mountCard();

    const click = syncButton(wrapper).trigger("click");
    await flushPromises();
    expect(syncButton(wrapper).props("disabled")).toBe(true);
    expect(syncButton(wrapper).props("loading")).toBe(true);

    release();
    await click;
    await flushPromises();
    expect(syncButton(wrapper).props("disabled")).toBe(false);
    expect(wrapper.text()).toContain("同步完成");
  });

  it("失败原因按码本地化且可分辨：数据源不可达 ≠ 该来源无数据", async () => {
    wireInvokeSeam({
      overrides: {
        sync_exchange_rates: () =>
          Promise.reject({
            kind: "Invalid",
            code: "fx.source-unreachable",
            message: "后端原文（与模板不同文）：连接超时",
          }),
      },
    });
    const wrapper = mountCard();
    await syncButton(wrapper).trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("汇率数据源暂时不可达");
    expect(wrapper.text()).not.toContain("连接超时");

    wireInvokeSeam({
      overrides: {
        sync_exchange_rates: () =>
          Promise.reject({
            kind: "Invalid",
            code: "fx.source-no-data",
            message: "后端原文（与模板不同文）：零记录",
          }),
      },
    });
    await syncButton(wrapper).trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("没有可用的汇率数据");
    expect(wrapper.text()).not.toContain("零记录");
    expect(wrapper.text()).not.toContain("暂时不可达");
  });

  it("同步期间按钮下方出现阶段文字：读取 → 携带天数的写入（issue #1762）", async () => {
    let release!: () => void;
    const inFlight = new Promise<typeof REPORT>((resolve) => {
      release = () => resolve(REPORT);
    });
    wireInvokeSeam({ overrides: { sync_exchange_rates: () => inFlight } });
    const wrapper = mountCard();

    const click = syncButton(wrapper).trigger("click");
    await flushPromises();

    fireProgress({ stage: "fetching", days_parsed: null });
    await flushPromises();
    expect(wrapper.text()).toContain("正在读取汇率文件");

    fireProgress({ stage: "persisting", days_parsed: 21 });
    await flushPromises();
    expect(wrapper.text()).toContain("21");
    expect(wrapper.text()).toContain("正在写入");

    release();
    await click;
    await flushPromises();
    expect(wrapper.text()).toContain("同步完成");
    expect(wrapper.text()).not.toContain("正在写入");
  });

  it("切页再切回：按钮仍禁用、阶段文字继续、完成后报告照常显示（issue #1762）", async () => {
    let release!: () => void;
    const inFlight = new Promise<typeof REPORT>((resolve) => {
      release = () => resolve(REPORT);
    });
    wireInvokeSeam({ overrides: { sync_exchange_rates: () => inFlight } });
    const first = mountCard();

    const click = syncButton(first).trigger("click");
    await flushPromises();
    fireProgress({ stage: "fetching", days_parsed: null });
    await flushPromises();

    first.unmount();
    const second = mountCard();
    await flushPromises();
    expect(syncButton(second).props("disabled")).toBe(true);
    expect(syncButton(second).props("loading")).toBe(true);
    expect(second.text()).toContain("正在读取汇率文件");

    fireProgress({ stage: "persisting", days_parsed: 21 });
    await flushPromises();
    expect(second.text()).toContain("正在写入");

    release();
    await click;
    await flushPromises();
    expect(syncButton(second).props("disabled")).toBe(false);
    expect(second.text()).toContain("同步完成");
    expect(second.text()).toContain("30");
  });

  it("撞车时就地呈现「已有汇率同步在进行」（issue #1762）", async () => {
    wireInvokeSeam({
      overrides: {
        sync_exchange_rates: () =>
          Promise.reject({
            kind: "Invalid",
            code: "fx.sync-in-progress",
            message: "后端原文（与模板不同文）：busy",
          }),
      },
    });
    const wrapper = mountCard();
    await syncButton(wrapper).trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("已有汇率同步在进行");
    expect(wrapper.text()).not.toContain("busy");
  });
});

describe("ExchangeRateSyncSettings 汇率陈旧与无外币事实（#2325）", () => {
  const usdAccount = {
    id: "acc-usd",
    name: "美元账户",
    type: "bank",
    currency_code: "USD",
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    is_hidden: false,
    is_archived: false,
  };

  async function setupFxStatus(opts: {
    latestOffsetDays: number;
    accounts: unknown[];
    ratesSequence?: string[][];
  }) {
    const { dayOffsetStr, todayStr } = await import("@ledger/utils/date");
    const dates = opts.ratesSequence ?? [
      Array.from({ length: 3 }, (_, i) => dayOffsetStr(todayStr(), opts.latestOffsetDays - i)!),
    ];
    let call = 0;
    const rateRows = (ds: string[]) =>
      ds.map((d, i) => ({
        id: `fx-${i}`,
        base_code: "USD",
        quote_code: "CNY",
        rate: 7,
        priced_at: d,
        source: "series",
        updated_at: d,
        version: 1,
        device_id: "test",
      }));
    wireInvokeSeam({
      defaults: { sync_exchange_rates: REPORT },
      overrides: {
        list_exchange_rates: () => rateRows(dates[Math.min(call++, dates.length - 1)]!),
        get_base_currency: { code: "CNY" },
        list_accounts: opts.accounts,
      },
    });
    const { useReferenceStore } = await import("@/stores/reference");
    await useReferenceStore().refresh();
    return { latest: dayOffsetStr(todayStr(), opts.latestOffsetDays)! };
  }

  it("最新汇率距今 ≥10 天（周频阈值）时呈现陈旧事实条，同步成功刷新后消失", async () => {
    const { dayOffsetStr, todayStr } = await import("@ledger/utils/date");
    const fresh = dayOffsetStr(todayStr(), -1)!;
    const { latest } = await setupFxStatus({
      latestOffsetDays: -15,
      accounts: [usdAccount],
      ratesSequence: [[dayOffsetStr(todayStr(), -15)!], [fresh]],
    });
    const wrapper = mountCard();
    await flushPromises();

    const stale = wrapper.get('[data-testid="fx-sync-stale"]');
    expect(stale.text()).toContain(latest);
    expect(stale.text()).toContain("15");
    expect(wrapper.find('[data-testid="fx-sync-no-foreign"]').exists()).toBe(false);

    await syncButton(wrapper).trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="fx-sync-stale"]').exists()).toBe(false);
  });

  it("最新汇率距今不足阈值时不呈现陈旧条", async () => {
    await setupFxStatus({ latestOffsetDays: -3, accounts: [usdAccount] });
    const wrapper = mountCard();
    await flushPromises();
    expect(wrapper.find('[data-testid="fx-sync-stale"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="fx-sync-no-foreign"]').exists()).toBe(false);
  });

  it("无外币账户时明示无外币业务无需同步，不呈现陈旧条", async () => {
    await setupFxStatus({ latestOffsetDays: -30, accounts: [] });
    const wrapper = mountCard();
    await flushPromises();
    expect(wrapper.get('[data-testid="fx-sync-no-foreign"]').text()).toContain("无任何外币账户");
    expect(wrapper.find('[data-testid="fx-sync-stale"]').exists()).toBe(false);
  });
});
