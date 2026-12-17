import { describe, it, expect } from "vitest";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { flushPromises } from "@vue/test-utils";
import { useItemsStore } from "@/item/items";
import type { ItemInput, ItemWithDailyCost } from "@ledger/types";

function baseItem(over: Partial<ItemWithDailyCost> = {}): ItemWithDailyCost {
  return {
    id: "item-1",
    name: "手机",
    purchase_date: "2025-01-01",
    total_cost_cents: 1_000_000,
    currency_code: "CNY",
    cost_native_cents: 1_000_000,
    status: "in_use",
    disposal_date: null,
    residual_value_cents: null,
    note: null,
    purchase_transaction_id: null,
    created_at: "2025-01-01T00:00:00Z",
    updated_at: "2025-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    used_days: 1000,
    numerator_cents: 1_000_000,
    per_day_cents: 1000,
    ...over,
  };
}

const createInput: ItemInput = {
  name: "笔记本",
  purchase_date: "2026-01-01",
  total_cost_cents: 500_000,
  currency_code: "CNY",
  note: null,
};

describe("useItemsStore", () => {
  it("update 失败时抛出错误且不重拉", async () => {
    const initial = [baseItem()];
    wireInvokeSeam({
      defaults: { list_items: initial },
      overrides: { update_item: () => Promise.reject(new Error("物品不存在")) },
    });
    const store = useItemsStore();
    await flushPromises();
    const versionBefore = store.version;

    await expect(
      store.update("no-such", {
        name: "x",
        purchase_date: "2025-01-01",
        total_cost_cents: 100,
        currency_code: "CNY",
      }),
    ).rejects.toThrow("物品不存在");
    expect(store.version).toBe(versionBefore);
    expect(store.items[0].name).toBe("手机");
  });

  it("dispose 失败时抛出错误且不重拉", async () => {
    const initial = [baseItem()];
    wireInvokeSeam({
      defaults: { list_items: initial },
      overrides: { dispose_item: () => Promise.reject(new Error("处置日期早于购买日期")) },
    });
    const store = useItemsStore();
    await flushPromises();
    const versionBefore = store.version;

    await expect(
      store.dispose("item-1", { disposal_date: "2024-12-31", residual_value_cents: null }),
    ).rejects.toThrow("处置日期早于购买日期");
    expect(store.version).toBe(versionBefore);
    expect(store.items[0].status).toBe("in_use");
  });

  it("remove 失败时抛出错误且不重拉", async () => {
    const initial = [baseItem()];
    wireInvokeSeam({
      defaults: { list_items: initial },
      overrides: { delete_item: () => Promise.reject(new Error("物品不存在")) },
    });
    const store = useItemsStore();
    await flushPromises();

    await expect(store.remove("item-1")).rejects.toThrow("物品不存在");
    expect(store.items).toEqual(initial);
  });

  it("写入成功后重拉失败不反转写动作成败：动作正常返回，失败信号由 status 承载（ADR-0123 决策 3）", async () => {
    let listCalls = 0;
    wireInvokeSeam({
      overrides: {
        list_items: () => {
          listCalls++;
          return listCalls === 1
            ? Promise.resolve([baseItem()])
            : Promise.reject(new Error("重拉失败"));
        },
        create_item: () => "item-new",
      },
    });
    const store = useItemsStore();
    await flushPromises();

    await expect(store.create(createInput)).resolves.toBe("item-new");
    expect(store.status).toBe("error");
  });
});
