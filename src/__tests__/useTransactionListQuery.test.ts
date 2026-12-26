import { defineComponent } from "vue";
import { mount, flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { SEARCH_DEBOUNCE_MS } from "@/composables/search-debounce";
import { useTransactionListQuery } from "@/transaction/useTransactionListQuery";
import { makeTransaction } from "./factories";
import type { Transaction, TransactionListResult } from "@ledger/types";

function listResult(items: Transaction[], total = items.length): TransactionListResult {
  return { items, total };
}

function mountQuery(options?: {
  onClampEmptyPage?: () => void;
  onLoadError?: (msg: string) => void;
  currentPage?: () => number;
}) {
  let query!: ReturnType<typeof useTransactionListQuery>;
  const Host = defineComponent({
    setup() {
      query = useTransactionListQuery({
        buildFilter: () => ({ page: options?.currentPage?.() ?? 1, page_size: 20 }),
        currentPage: options?.currentPage ?? (() => 1),
        onClampEmptyPage: options?.onClampEmptyPage ?? (() => {}),
        onLoadError: options?.onLoadError ?? (() => {}),
      });
      return () => null;
    },
  });
  const wrapper = mount(Host);
  return { wrapper, query };
}

describe("useTransactionListQuery", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("foreground load updates loading, data, total, and summary", async () => {
    const row = makeTransaction({ id: "t-1", note: "首载" });
    let resolveReq!: (res: TransactionListResult) => void;
    wireInvokeSeam({
      overrides: {
        list_transactions: () =>
          new Promise<TransactionListResult>((resolve) => {
            resolveReq = resolve;
          }),
      },
    });
    const { wrapper, query } = mountQuery();
    const pending = query.load();
    expect(query.loading.value).toBe(true);
    resolveReq(listResult([row], 1));
    await pending;
    expect(query.loading.value).toBe(false);
    expect(query.data.value).toEqual([row]);
    expect(query.total.value).toBe(1);
    wrapper.unmount();
  });

  it("silent focus refresh never sets loading and swallows errors while keeping existing data", async () => {
    const initial = makeTransaction({ id: "t-old", note: "旧记录" });
    let shouldFail = false;
    let calls = 0;
    let resolveSecond!: (res: TransactionListResult) => void;
    wireInvokeSeam({
      overrides: {
        list_transactions: () => {
          calls += 1;
          if (shouldFail) return Promise.reject(new Error("网络波动"));
          if (calls === 1) return Promise.resolve(listResult([initial], 1));
          return new Promise<TransactionListResult>((resolve) => {
            resolveSecond = resolve;
          });
        },
      },
    });
    const onLoadError = vi.fn();
    const { wrapper, query } = mountQuery({ onLoadError });
    await query.load();
    expect(query.data.value).toEqual([initial]);

    const loadingSamples: boolean[] = [];
    const pendingSilent = query.load({ silent: true });
    loadingSamples.push(query.loading.value);
    resolveSecond(listResult([makeTransaction({ id: "t-new", note: "新记录" })], 1));
    await pendingSilent;
    loadingSamples.push(query.loading.value);
    expect(loadingSamples).toEqual([false, false]);
    expect(query.data.value[0].id).toBe("t-new");

    shouldFail = true;
    await query.load({ silent: true });
    expect(query.loading.value).toBe(false);
    expect(onLoadError).not.toHaveBeenCalled();
    expect(query.data.value[0].id).toBe("t-new");
    wrapper.unmount();
  });

  it("foreground load failure reports error via onLoadError", async () => {
    wireInvokeSeam({
      overrides: {
        list_transactions: () => Promise.reject(new Error("数据库不可用")),
      },
    });
    const onLoadError = vi.fn();
    const { wrapper, query } = mountQuery({ onLoadError });
    await query.load();
    expect(query.loading.value).toBe(false);
    expect(onLoadError).toHaveBeenCalledWith("数据库不可用");
    wrapper.unmount();
  });

  it("focus refresh debounces and skips when a request is already in flight", async () => {
    vi.useFakeTimers();
    let calls = 0;
    let resolveInFlight!: (res: TransactionListResult) => void;
    wireInvokeSeam({
      overrides: {
        list_transactions: () => {
          calls += 1;
          return new Promise<TransactionListResult>((resolve) => {
            resolveInFlight = resolve;
          });
        },
      },
    });
    const { wrapper, query } = mountQuery();
    const first = query.load();
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    await flushPromises();
    expect(calls).toBe(1);

    resolveInFlight(listResult([], 0));
    await first;

    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    await flushPromises();
    expect(calls).toBe(2);
    resolveInFlight(listResult([], 0));
    wrapper.unmount();
  });

  it("late foreground response does not overwrite newer foreground response", async () => {
    const resolves: Array<(res: TransactionListResult) => void> = [];
    wireInvokeSeam({
      overrides: {
        list_transactions: () =>
          new Promise<TransactionListResult>((resolve) => {
            resolves.push(resolve);
          }),
      },
    });
    const { wrapper, query } = mountQuery();
    const first = query.load();
    const second = query.load();
    resolves[1](listResult([makeTransaction({ id: "newer" })], 1));
    await second;
    resolves[0](listResult([makeTransaction({ id: "older" })], 1));
    await first;
    expect(query.data.value[0].id).toBe("newer");
    expect(query.loading.value).toBe(false);
    wrapper.unmount();
  });

  it("invokes onClampEmptyPage when current page is empty while total > 0", async () => {
    wireInvokeSeam({
      overrides: {
        list_transactions: () => Promise.resolve(listResult([], 5)),
      },
    });
    const onClampEmptyPage = vi.fn();
    const { wrapper, query } = mountQuery({ currentPage: () => 2, onClampEmptyPage });
    await query.load();
    expect(onClampEmptyPage).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });
});
