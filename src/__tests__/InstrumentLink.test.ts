import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import InstrumentLink from "@/investment/InstrumentLink.vue";
import { useAppStore } from "@/stores/app";
import { t } from "@ledger/i18n";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { useInvestmentsSessionStore } from "@/investment/investments-session";

const pushMock = vi.fn();
vi.mock("vue-router", () => ({
  useRouter: () => ({ push: pushMock }),
}));

beforeEach(() => {
  pushMock.mockReset();
});

describe("InstrumentLink 标的前提下钻（ADR-0107）强调色（issue #1268）", () => {
  it("暗色主题（默认）：主题强调色琥珀 + hover 变量亮琥珀", () => {
    useAppStore().setTheme("dark");
    const wrapper = mount(InstrumentLink, {
      props: { instrumentId: "inst-1", label: "600519" },
    });
    const style = wrapper.find("button").attributes("style");
    expect(style).toContain("rgb(245, 158, 11)");
    expect(style).toContain("--accent-hover: #FBBF24");
  });

  it("亮色主题：强调色切同色相加深版（#B45309 / hover #92400E）", () => {
    useAppStore().setTheme("light");
    const wrapper = mount(InstrumentLink, {
      props: { instrumentId: "inst-1", label: "600519" },
    });
    const style = wrapper.find("button").attributes("style");
    expect(style).toContain("rgb(180, 83, 9)");
    expect(style).toContain("--accent-hover: #92400E");
  });

  it("label 为空渲染纯文本「-」，无按钮、无强调色", () => {
    const wrapper = mount(InstrumentLink, {
      props: { instrumentId: "inst-1", label: null },
    });
    expect(wrapper.find("button").exists()).toBe(false);
    expect(wrapper.find("span").text()).toBe("-");
  });
});
describe("InstrumentLink 持仓下钻改址（ADR-0135 决策 6）", () => {
  it("持仓行形态（带账户）：跳投资页 ?tab=detail&account=&instrument=", async () => {
    const wrapper = mount(InstrumentLink, {
      props: { instrumentId: "inst-1", label: "600519", accountId: "acc-1" },
    });
    await wrapper.find("button").trigger("click");
    expect(pushMock).toHaveBeenCalledWith({
      name: "investments",
      query: { tab: "detail", account: "acc-1", instrument: "inst-1" },
    });
  });

  it("下钻提示可见：无原生 title，链接样式按钮带下钻图标与 aria-label（#2309）", () => {
    const wrapper = mount(InstrumentLink, {
      props: { instrumentId: "inst-1", label: "600519" },
    });
    const button = wrapper.find("button");
    expect(button.attributes("title")).toBeUndefined();
    expect(button.attributes("aria-label")).toBe(t("common.link.viewInstrument"));
    expect(button.find("svg").exists()).toBe(true);
  });

  it("触控轴：按钮热区外扩可点（touch-hit-area）", () => {
    setFakeMedia({ hover: "none", pointer: "coarse" });
    const wrapper = mount(InstrumentLink, {
      props: { instrumentId: "inst-1", label: "600519" },
    });
    const button = wrapper.find("button");
    expect(button.classes()).toContain("touch-hit-area");
    expect((button.element as HTMLElement).style.getPropertyValue("--touch-hit-inset")).toBe(
      "-10px -10px",
    );
    setFakeMedia({ hover: "hover", pointer: "fine" });
  });

  it("同路由同标的二次点击：经 session 直切明细并写筛选，不依赖路由变化（#4，删除直写即红）", async () => {
    const session = useInvestmentsSessionStore();
    const wrapper = mount(InstrumentLink, {
      props: { instrumentId: "inst-1", label: "600519", accountId: "acc-1" },
    });
    await wrapper.find("button").trigger("click");
    expect(session.activeTab).toBe("ledger");
    expect(session.detailInstrumentId).toBe("inst-1");
    expect(session.detailAccountId).toBe("acc-1");
    session.setActiveTab("holdings");
    session.setDetailInstrument(null);
    session.setDetailAccount(null);
    await wrapper.find("button").trigger("click");
    expect(session.activeTab).toBe("ledger");
    expect(session.detailInstrumentId).toBe("inst-1");
    expect(session.detailAccountId).toBe("acc-1");
  });

  it("已清仓标的形态（不带账户）：跳投资页 ?tab=detail&instrument=（无 account 键）", async () => {
    const wrapper = mount(InstrumentLink, {
      props: { instrumentId: "inst-1", label: "600519" },
    });
    await wrapper.find("button").trigger("click");
    expect(pushMock).toHaveBeenCalledWith({
      name: "investments",
      query: { tab: "detail", instrument: "inst-1" },
    });
  });
});
