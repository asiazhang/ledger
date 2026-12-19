import { describe, it, expect } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { NDataTable } from "naive-ui";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { deferred } from "@ledger/test-support/deferred";
import { mountViewSync, makeTxn, tablePagination, bodyRows, SHELL_OVERRIDES } from "./common";
import type { Transaction } from "@ledger/types";

describe("TransactionsView 列表加载 latest-wins（issue #2317）", () => {
  it("旧响应晚到不覆盖新筛选结果，loading 在最新请求在途期间不闪烁回退", async () => {
    const stale = deferred<{ items: Transaction[]; total: number }>();
    const fresh = deferred<{ items: Transaction[]; total: number }>();
    const pending = [stale, fresh];
    let callIndex = 0;
    wireInvokeSeam({
      overrides: {
        ...SHELL_OVERRIDES,
        list_transactions: () => pending[callIndex++]!.promise,
      },
    });

    const wrapper = mountViewSync();
    await flushPromises();
    expect(wrapper.findComponent(NDataTable).props("loading")).toBe(true);

    tablePagination(wrapper).onChange(2);
    await flushPromises();
    expect(wrapper.findComponent(NDataTable).props("loading")).toBe(true);

    stale.resolve({ items: [makeTxn(1, "acc-1", { note: "STALE-PAGE1" })], total: 45 });
    await flushPromises();
    expect(wrapper.findComponent(NDataTable).props("loading")).toBe(true);
    expect(wrapper.text()).not.toContain("STALE-PAGE1");

    fresh.resolve({ items: [makeTxn(21, "acc-1", { note: "FRESH-PAGE2" })], total: 45 });
    await flushPromises();
    expect(wrapper.findComponent(NDataTable).props("loading")).toBe(false);
    expect(bodyRows(wrapper).length).toBe(1);
    expect(wrapper.text()).toContain("FRESH-PAGE2");
    expect(wrapper.text()).not.toContain("STALE-PAGE1");
  });
});
