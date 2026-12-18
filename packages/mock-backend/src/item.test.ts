import { beforeEach, describe, expect, it } from "vitest";
import { installMockBackend } from "./index";
import { invoke } from "./tauri/core";
import { listen } from "./tauri/event";

beforeEach(() => {
  installMockBackend();
});

function captureLedgerChanged(): () => number {
  let count = 0;
  void listen("ledger:changed", () => {
    count++;
  });
  return () => count;
}

interface ItemRow {
  id: string;
  name: string;
  status: string;
  purchase_date: string;
  disposal_date: string | null;
  residual_value_cents: number | null;
  used_days: number;
  numerator_cents: number;
  per_day_cents: number;
}

async function itemOf(id: string): Promise<ItemRow> {
  const rows = await invoke<ItemRow[]>("list_items");
  const row = rows.find((r) => r.id === id);
  if (!row) throw new Error(`测试辅助：物品行缺席 ${id}`);
  return row;
}

function inclusiveDays(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
}

function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function createItem(
  name: string,
  purchaseDate: string,
  totalCostCents: number,
): Promise<string> {
  return invoke<string>("create_item", {
    input: {
      name,
      purchase_date: purchaseDate,
      total_cost_cents: totalCostCents,
      currency_code: "CNY",
      purchase_transaction_id: null,
    },
  });
}

describe("物品列表读：与计算命令同口径", () => {
  it("已处置物品：列表三元组与 calculate_item_cost 缺省参考日一致，且分子 = 总成本 − 残值", async () => {
    const row = await itemOf("mock-item-stroller");
    expect(row.status).toBe("disposed");
    const cost = await invoke<ItemRow>("calculate_item_cost", { id: row.id });
    expect(cost).toEqual({
      used_days: row.used_days,
      numerator_cents: row.numerator_cents,
      per_day_cents: row.per_day_cents,
    });
    expect(row.used_days).toBe(inclusiveDays(row.purchase_date, row.disposal_date!));
    expect(row.numerator_cents).toBeGreaterThanOrEqual(0);
    expect(row.per_day_cents).toBeCloseTo(row.numerator_cents / row.used_days, 9);
  });

  it("在用物品：列表行与计算命令缺省一致，每天成本 = 分子 / 使用天数", async () => {
    const row = await itemOf("mock-item-phone");
    expect(row.status).toBe("in_use");
    const cost = await invoke<ItemRow>("calculate_item_cost", { id: row.id });
    expect(cost).toEqual({
      used_days: row.used_days,
      numerator_cents: row.numerator_cents,
      per_day_cents: row.per_day_cents,
    });
    expect(row.per_day_cents).toBeCloseTo(row.numerator_cents / row.used_days, 9);
  });

  it("读命令不发 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    await invoke("list_items");
    await invoke("calculate_item_cost", { id: "mock-item-phone" });
    expect(changed()).toBe(0);
  });
});

describe("calculate_item_cost：自选参考日重算", () => {
  it("自建已处置物品缺省沿用列表口径：摊到处置日（含起止两端）", async () => {
    const id = await createItem("已处置自建物品", "2026-01-01", 100_000);
    await invoke<void>("dispose_item", {
      id,
      input: { disposal_date: "2026-01-11", residual_value_cents: 10_000 },
    });
    const cost = await invoke<ItemRow>("calculate_item_cost", { id });
    expect(cost).toEqual({ used_days: 11, numerator_cents: 90_000, per_day_cents: 90_000 / 11 });
  });

  it("自选参考日覆盖目标日（含未来日预览）：从列表行购买日推 19 天 → 20 天", async () => {
    const row = await itemOf("mock-item-phone");
    const referenceDate = shiftDate(row.purchase_date, 19);
    const cost = await invoke<ItemRow>("calculate_item_cost", { id: row.id, referenceDate });
    expect(cost.used_days).toBe(20);
    expect(cost.numerator_cents).toBe(row.numerator_cents);
    expect(cost.per_day_cents).toBeCloseTo(row.numerator_cents / 20, 9);
  });

  it("参考日早于购买日报错，不静默回绕", async () => {
    const id = await createItem("参考日自建物品", "2026-06-01", 10_000);
    await expect(
      invoke("calculate_item_cost", { id, referenceDate: "2026-05-31" }),
    ).rejects.toThrow(/早于购买日期/);
  });
});

describe("物品写闭环：建档 → 列表出现 → 处置 → 三元组重锚", () => {
  it("create_item 落内存（关联购买交易校验在用），列表出现，恰发一次信号", async () => {
    const txnId = await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 25_000,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        category_id: "mock-cat-shopping",
        date: "2025-12-01",
      },
    });
    const changed = captureLedgerChanged();
    const id = await invoke<string>("create_item", {
      input: {
        name: "电吹风",
        purchase_date: "2025-12-01",
        total_cost_cents: 25_000,
        currency_code: "CNY",
        purchase_transaction_id: txnId,
      },
    });
    expect(id).toBeTruthy();
    expect(changed()).toBe(1);

    const row = await itemOf(id);
    expect(row).toMatchObject({
      name: "电吹风",
      status: "in_use",
      purchase_date: "2025-12-01",
      used_days: inclusiveDays("2025-12-01", "2026-12-15"),
      numerator_cents: 25_000,
    });
    expect(row.per_day_cents).toBeCloseTo(25_000 / row.used_days, 9);
  });

  it("未来购买日的在用物品列表不翻车：目标日取购买日当天起算 1 天（#1977 过页发现的错位）", async () => {
    const id = await invoke<string>("create_item", {
      input: {
        name: "未来买入",
        purchase_date: "2027-06-01",
        total_cost_cents: 10_000,
        currency_code: "CNY",
        purchase_transaction_id: null,
      },
    });
    const rows = await invoke<ItemRow[]>("list_items");
    const row = rows.find((r) => r.id === id);
    expect(row).toMatchObject({
      status: "in_use",
      purchase_date: "2027-06-01",
      used_days: 1,
      numerator_cents: 10_000,
    });
  });

  it("create_item 关联不存在交易拒绝：不落行、不发信号", async () => {
    const before = await invoke<ItemRow[]>("list_items");
    const changed = captureLedgerChanged();
    await expect(
      invoke("create_item", {
        input: {
          name: "无源物品",
          purchase_date: "2026-01-01",
          total_cost_cents: 1_000,
          currency_code: "CNY",
          purchase_transaction_id: "mock-txn-999",
        },
      }),
    ).rejects.toThrow(/关联交易不存在/);
    expect(changed()).toBe(0);
    const rows = await invoke<ItemRow[]>("list_items");
    expect(rows).toHaveLength(before.length);
  });

  it("update_item 全量替换编辑面字段，缺省关联保留既有指针，恰发一次信号", async () => {
    const changed = captureLedgerChanged();
    await invoke<void>("update_item", {
      id: "mock-item-phone",
      input: {
        name: "智能手机 Pro",
        purchase_date: "2026-01-01",
        total_cost_cents: 500_000,
        currency_code: "CNY",
        note: "改过",
      },
    });
    expect(changed()).toBe(1);

    const row = await itemOf("mock-item-phone");
    const expectedDays = inclusiveDays("2026-01-01", "2026-12-15");
    expect(row).toMatchObject({
      name: "智能手机 Pro",
      purchase_date: "2026-01-01",
      used_days: expectedDays,
      numerator_cents: 500_000,
    });
    expect(row.per_day_cents).toBeCloseTo(500_000 / expectedDays, 9);
  });

  it("dispose_item 置 disposed + 处置日 + 残值，三元组重锚到处置日，恰发一次信号", async () => {
    const id = await createItem("待处置物品", "2026-12-01", 500_000);
    const changed = captureLedgerChanged();
    await invoke<void>("dispose_item", {
      id,
      input: { disposal_date: "2026-12-10", residual_value_cents: 100_000 },
    });
    expect(changed()).toBe(1);

    const row = await itemOf(id);
    expect(row).toMatchObject({
      status: "disposed",
      disposal_date: "2026-12-10",
      residual_value_cents: 100_000,
      used_days: 10,
      numerator_cents: 400_000,
    });
    expect(row.per_day_cents).toBe(40_000.0);
  });

  it("残值 ≥ 总成本：分子下限 0，每天成本 0（不输出负成本）", async () => {
    const id = await createItem("残值封顶物品", "2026-12-01", 500_000);
    await invoke<void>("dispose_item", {
      id,
      input: { disposal_date: "2026-12-10", residual_value_cents: 500_000 },
    });
    const row = await itemOf(id);
    expect(row).toMatchObject({ numerator_cents: 0, used_days: 10, per_day_cents: 0.0 });
  });

  it("再次处置 = 修正处置信息（改日期与残值），版本递增仍一次信号", async () => {
    const id = await createItem("修正处置物品", "2026-12-01", 500_000);
    await invoke<void>("dispose_item", {
      id,
      input: { disposal_date: "2026-12-10", residual_value_cents: 100_000 },
    });
    const changed = captureLedgerChanged();
    await invoke<void>("dispose_item", {
      id,
      input: { disposal_date: "2026-12-12", residual_value_cents: 200_000 },
    });
    expect(changed()).toBe(1);

    const row = await itemOf(id);
    expect(row).toMatchObject({ disposal_date: "2026-12-12", residual_value_cents: 200_000 });
    expect(row.used_days).toBe(12);
    expect(row.per_day_cents).toBeCloseTo(300_000 / 12, 9);
  });

  it("处置日期早于购买日 / 晚于替身今日均拒绝，不落状态不发信号", async () => {
    const id = await createItem("处置校验物品", "2026-12-01", 500_000);
    const changed = captureLedgerChanged();
    await expect(
      invoke("dispose_item", {
        id,
        input: { disposal_date: "2026-11-30" },
      }),
    ).rejects.toThrow(/早于购买日期/);
    await expect(
      invoke("dispose_item", {
        id,
        input: { disposal_date: "2026-12-16" },
      }),
    ).rejects.toThrow(/不能晚于今天/);
    expect(changed()).toBe(0);
    expect((await itemOf(id)).status).toBe("in_use");
  });

  it("delete_item 软删后列表不再返回，恰发一次信号", async () => {
    const before = await invoke<ItemRow[]>("list_items");
    const changed = captureLedgerChanged();
    await invoke<void>("delete_item", { id: "mock-item-phone" });
    expect(changed()).toBe(1);

    const rows = await invoke<ItemRow[]>("list_items");
    expect(rows.map((r) => r.id)).toEqual(
      before.map((r) => r.id).filter((id) => id !== "mock-item-phone"),
    );
  });
});
