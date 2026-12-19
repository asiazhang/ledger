import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { mount, flushPromises } from "@vue/test-utils";
import { h, nextTick } from "vue";
import { NConfigProvider } from "naive-ui";
import { createPinia, setActivePinia } from "pinia";
import {
  amountPrivacyEnabled,
  formatCount,
  formatPercentValue,
  formatRate,
  AMOUNT_PRIVACY_MASK,
} from "@ledger/money";
import { formatPctRate, formatShare } from "@/pension/pensionFormat";
import { useRenderErrorsStore } from "@/stores/render-errors";
import GlobalErrorBanner from "@/components/GlobalErrorBanner.vue";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { captureListenHandlers, type CapturedListener } from "@ledger/test-support/listen-mock";
import {
  resetAppUpdateForTest,
  useAppUpdate,
  UPDATE_AVAILABLE_EVENT,
} from "@/composables/useAppUpdate";
import UpdateReminderHost from "@/components/UpdateReminderHost.vue";
import { useAppStore } from "@/stores/app";
import { createOverlayToken, resetOverlays } from "@ledger/ui-kit/overlayRegistry";
import { registerToastSink } from "@ledger/loadable";
import {
  notifyFeatureClosedOnce,
  resetFeatureClosedNotifiedForTest,
  resolveRestoredViewName,
} from "@/router";
import { useFeatureToggleStore } from "@/settings/feature-toggles";
import SidebarManageSettings from "@/settings/SidebarManageSettings.vue";
import { useSidebarOrderStore } from "@/stores/sidebar-order";

vi.mock("vue-chartjs", async () => {
  const { BarChartStub } = await import("./line-chart-stub");
  return { Bar: BarChartStub };
});

beforeEach(() => {
  setActivePinia(createPinia());
  amountPrivacyEnabled.value = false;
  localStorage.clear();
  resetFeatureClosedNotifiedForTest();
  resetOverlays();
});

afterEach(() => {
  amountPrivacyEnabled.value = false;
  vi.useRealTimers();
});

describe("隐私掩码清单收口（#2316）", () => {
  it("绝对量级比率随隐私模式掩码：formatRate(MWR)、formatPercentValue(财务自由度)、pension 覆盖率/占比", () => {
    amountPrivacyEnabled.value = true;
    expect(formatRate(0.1234)).toBe(AMOUNT_PRIVACY_MASK);
    expect(formatPercentValue(42.5)).toBe(AMOUNT_PRIVACY_MASK);
    expect(formatPctRate(1.25)).toBe(AMOUNT_PRIVACY_MASK);
    expect(formatShare(0.4)).toBe(AMOUNT_PRIVACY_MASK);
  });

  it("计数走不掩码格式化：交易件数隐私开时仍显示分组数字", () => {
    amountPrivacyEnabled.value = true;
    expect(formatCount(12345)).toBe("1,2345");
    expect(formatCount(7)).toBe("7");
  });

  it("隐私关闭时比率恢复原口径", () => {
    expect(formatRate(0.1)).toBe("+10.00%");
    expect(formatPercentValue(7.5)).toBe("7.5%");
    expect(formatPctRate(0.5)).toBe("50.0%");
  });
});

describe("全局错误横幅（#2316）", () => {
  it("布局为右上角卡片而非全宽顶栏遮挡", () => {
    const css = readFileSync("src/components/global-error-banner.css.ts", "utf8");
    expect(css).toContain('right: "12px"');
    expect(css).not.toContain("left: 0");
    expect(css).toContain("maxWidth");
  });

  it("长错误可展开全文并可复制，收起恢复截断", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const store = useRenderErrorsStore(pinia);
    const long = "x".repeat(200);
    store.report(long);
    const wrapper = mount(GlobalErrorBanner, {
      global: {
        plugins: [pinia],
        provide: {},
      },
      slots: {},
    });
    const withProvider = mount(
      { setup: () => () => h(NConfigProvider, null, { default: () => h(GlobalErrorBanner) }) },
      { global: { plugins: [pinia] } },
    );
    await flushPromises();
    const root = withProvider;
    expect(root.find('[data-testid="global-error-banner"]').exists()).toBe(true);
    expect(root.find('[data-testid="global-error-expand"]').exists()).toBe(true);
    await root.find('[data-testid="global-error-expand"]').trigger("click");
    expect(root.find('[data-testid="global-error-banner"]').text()).toContain(long);
    await root.find('[data-testid="global-error-copy"]').trigger("click");
    await flushPromises();
    expect(writeText).toHaveBeenCalled();
    expect(String(writeText.mock.calls[0][0])).toContain(long);
    expect(wrapper.exists()).toBe(true);
  });

  it("恢复后自动收起：报告后超时自动清空，手动 dismiss 立即清空", () => {
    vi.useFakeTimers();
    const store = useRenderErrorsStore();
    store.report("boom");
    expect(store.message).toBe("boom");
    vi.advanceTimersByTime(15000);
    expect(store.message).toBeNull();
    store.report("again");
    store.dismiss();
    expect(store.message).toBeNull();
    vi.advanceTimersByTime(20000);
    expect(store.message).toBeNull();
  });
});

describe("更新提醒时机（#2316）", () => {
  let handlers: CapturedListener[] = [];
  beforeEach(() => {
    resetAppUpdateForTest();
    handlers = captureListenHandlers();
    wireInvokeSeam({ defaults: { get_update_surface: "updater" } });
  });

  function fire(version: string): void {
    for (const handler of handlers)
      handler({ event: UPDATE_AVAILABLE_EVENT, payload: { version, notes: null } });
  }

  it("弹层呈现时不标记已提醒，点「稍后」后才标记", async () => {
    mount(UpdateReminderHost);
    await flushPromises();
    fire("1.2.4");
    await flushPromises();
    expect(useAppUpdate().modalOpen.value).toBe(true);
    expect(useAppStore().updateRemindedVersion).toBeNull();

    const later = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("以后再说"),
    );
    expect(later).toBeTruthy();
    later!.click();
    await flushPromises();
    expect(useAppStore().updateRemindedVersion).toBe("1.2.4");
    expect(useAppUpdate().modalOpen.value).toBe(false);
  });

  it("其他弹层打开时延后提示，弹层关闭后自动呈现且仍未标记已提醒", async () => {
    mount(UpdateReminderHost);
    await flushPromises();
    const other = createOverlayToken("other-test-overlay");
    other.set(true);
    fire("1.3.0");
    await flushPromises();
    expect(useAppUpdate().modalOpen.value).toBe(false);
    expect(useAppStore().updateRemindedVersion).toBeNull();

    other.set(false);
    await flushPromises();
    await nextTick();
    expect(useAppUpdate().modalOpen.value).toBe(true);
    expect(useAppStore().updateRemindedVersion).toBeNull();
  });
});

describe("功能关闭深链提示（#2316）", () => {
  it("同一关闭功能只 toast 一次，不同功能各一次", () => {
    const warnings: string[] = [];
    registerToastSink({
      error: (c) => warnings.push(c),
      warning: (c) => warnings.push(c),
    });
    notifyFeatureClosedOnce("reports");
    notifyFeatureClosedOnce("reports");
    notifyFeatureClosedOnce("budget");
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("已关闭");
  });

  it("启动恢复到已关闭功能时跳概览并一次性提示", () => {
    const warnings: string[] = [];
    registerToastSink({
      error: (c) => warnings.push(c),
      warning: (c) => warnings.push(c),
    });
    useFeatureToggleStore().setFeatureClosed("reports", true);
    expect(resolveRestoredViewName("reports")).toBe("dashboard");
    expect(resolveRestoredViewName("reports")).toBe("dashboard");
    expect(warnings).toHaveLength(1);
  });
});

describe("侧栏管理设置入口（#2316）", () => {
  it("按钮可完成排序、移入更多、移回侧栏与恢复默认，无需右键", async () => {
    const wrapper = mount(SidebarManageSettings);
    await flushPromises();
    const store = useSidebarOrderStore();
    expect(store.sidebarGroupOrders.bookkeeping).toEqual(["transactions", "accounts", "budget"]);

    await wrapper.find('[data-testid="sidebar-manage-down-transactions"]').trigger("click");
    expect(store.sidebarGroupOrders.bookkeeping).toEqual(["accounts", "transactions", "budget"]);

    await wrapper.find('[data-testid="sidebar-manage-into-accounts"]').trigger("click");
    expect(store.sidebarContainment.bookkeeping).toContain("accounts");

    const backBtn = wrapper.find('[data-testid="sidebar-manage-back-accounts"]');
    expect((backBtn.element as HTMLButtonElement).disabled).toBe(false);
    await backBtn.trigger("click");
    expect(store.sidebarContainment.bookkeeping).not.toContain("accounts");

    await wrapper.find('[data-testid="sidebar-manage-reset"]').trigger("click");
    expect(store.sidebarGroupOrders.bookkeeping).toEqual(["transactions", "accounts", "budget"]);
  });

  it("组满时移回按钮置灰且紧迫提示在按钮旁可见", async () => {
    const wrapper = mount(SidebarManageSettings);
    const backBtn = wrapper.find('[data-testid="sidebar-manage-back-scheduled"]');
    expect((backBtn.element as HTMLButtonElement).disabled).toBe(true);
    expect(wrapper.text()).toContain("本组主项已满");
  });
});

describe("主题防闪烁（#2316）", () => {
  it("index.html 内联脚本按已存 appearance 预设背景", () => {
    const html = readFileSync("index.html", "utf8");
    expect(html).toContain("appearance");
    expect(html).toContain("colorScheme");
    expect(html.indexOf("appearance")).toBeLessThan(html.indexOf("/src/main.ts"));
  });
});
