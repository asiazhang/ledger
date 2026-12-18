import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { messageApi } from "@ledger/test-support/message-mock";
import { findButton } from "@ledger/test-support/dom";
import { mount, flushPromises } from "@vue/test-utils";
import { NAlert } from "naive-ui";
import { setActivePinia, createPinia } from "pinia";
import type { BalanceCacheAudit } from "@ledger/types";

import { makeAccount, makeFakeSink, resetToastSink } from "./factories";
import { useReferenceStore } from "@/stores/reference";
import { registerToastSink } from "@ledger/loadable";

import BalanceCacheSettings from "@/settings/BalanceCacheSettings.vue";

const driftReport: BalanceCacheAudit = {
  accounts_checked: 19,
  drifts: [
    { account_id: "acc-1", account_name: "老婆的且慢", cached_cents: null, actual_cents: -4100000 },
    { account_id: "acc-2", account_name: "且慢", cached_cents: 9602657, actual_cents: 8765093 },
  ],
  repaired: true,
};

const cleanReport: BalanceCacheAudit = {
  accounts_checked: 19,
  drifts: [],
  repaired: false,
};

describe("BalanceCacheSettings.vue", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    resetToastSink();
  });

  it("点击一键修复调用 audit_balance_cache，逐户差异就地展示（含缓存缺失形态）", async () => {
    wireInvokeSeam({ defaults: { audit_balance_cache: driftReport } });
    const wrapper = mount(BalanceCacheSettings);
    await findButton(wrapper, "一键修复")!.trigger("click");
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("audit_balance_cache");
    const html = wrapper.html();
    expect(html).toContain("修复完成：已校准 2 个账户");
    expect(html).toContain("（缓存行缺失）");
    expect(html).toContain("老婆的且慢");
    expect(html).toContain("且慢");
    expect(messageApi.success).toHaveBeenCalled();
  });

  it("漂移报告：缓存值补币种符号与实时可比，且横幅呈 warning 色", async () => {
    wireInvokeSeam({
      defaults: {
        audit_balance_cache: driftReport,
        list_currencies: [{ code: "USD", name: "美元", symbol: "$", decimal_places: 2 }],
        list_accounts: [makeAccount({ id: "acc-2", currency_code: "USD" })],
        list_categories: [],
        list_merchants: [],
        list_insurers: [],
      },
    });
    await useReferenceStore().refresh();
    const wrapper = mount(BalanceCacheSettings);
    await findButton(wrapper, "一键修复")!.trigger("click");
    await flushPromises();
    const html = wrapper.html();
    expect(html).toContain("$");
    const alert = wrapper.findComponent(NAlert);
    expect(alert.exists()).toBe(true);
    expect(alert.props("type")).toBe("warning");
  });

  it("零漂移：呈现「无需修复」而非成功计数，且不渲染差异表", async () => {
    wireInvokeSeam({ defaults: { audit_balance_cache: cleanReport } });
    const wrapper = mount(BalanceCacheSettings);
    await findButton(wrapper, "一键修复")!.trigger("click");
    await flushPromises();
    const html = wrapper.html();
    expect(html).toContain("无需修复");
    expect(html).toContain("全部 19 个账户");
    expect(html).not.toContain("修复完成：已校准");
    expect(wrapper.find('[data-testid="balance-cache-drifts"]').exists()).toBe(false);
  });

  it("命令异常：错误走 useLoadable error 通道（裸 errorMessage），且不呈现修复完成报告", async () => {
    const sink = makeFakeSink();
    registerToastSink(sink);
    wireInvokeSeam({
      overrides: { audit_balance_cache: () => Promise.reject(new Error("database is locked")) },
    });
    const wrapper = mount(BalanceCacheSettings);
    await findButton(wrapper, "一键修复")!.trigger("click");
    await flushPromises();
    expect(sink.error).toHaveBeenCalledWith("database is locked");
    expect(wrapper.html()).not.toContain("修复完成");
  });
});
