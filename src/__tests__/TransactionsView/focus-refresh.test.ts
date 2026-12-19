import { afterEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { SEARCH_DEBOUNCE_MS } from "@/composables/search-debounce";
import { bodyRows, listCalls, makeTxn, mountView, setTxnDb } from "./common";

describe("窗口聚焦静默刷新（#2327）", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("聚焦后防抖只请求一次且列表更新为新数据", async () => {
    setTxnDb([makeTxn(1, "acc-1", { note: "旧备注" })]);
    const wrapper = await mountView();
    expect(bodyRows(wrapper)[0].text()).toContain("旧备注");
    const baseline = listCalls().length;

    setTxnDb([makeTxn(2, "acc-1", { note: "聚焦后新备注" })]);
    vi.useFakeTimers();
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    await flushPromises();

    expect(listCalls().length).toBe(baseline + 1);
    expect(bodyRows(wrapper)[0].text()).toContain("聚焦后新备注");
    wrapper.unmount();
  });
});
