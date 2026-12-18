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

interface AssetListRow {
  id: string;
  status: string;
  current_valuation_cents: number;
  current_valuation_date: string;
  current_valuation_native_cents: number | null;
}

async function holdingList(): Promise<{
  assets: AssetListRow[];
  holding_total_native_cents: number;
}> {
  return invoke("list_physical_assets", { status: null });
}

async function createAsset(
  name: string,
  initialValuationCents: number,
  valuationDate: string | null,
): Promise<string> {
  return invoke<string>("create_physical_asset", {
    input: {
      name,
      purchase_date: "2026-01-01",
      purchase_price_cents: initialValuationCents,
      purchase_currency_code: "CNY",
      initial_valuation_cents: initialValuationCents,
      initial_valuation_currency_code: "CNY",
      initial_valuation_date: valuationDate,
    },
  });
}

describe("实物资产读：夹具投影", () => {
  it("list_physical_assets 缺省在持：在持合计 = 在持行当前估值之和", async () => {
    const list = await holdingList();
    const sum = list.assets.reduce(
      (total, a) => total + (a.current_valuation_native_cents ?? 0),
      0,
    );
    expect(list.holding_total_native_cents).toBe(sum);
    expect(list.assets.every((a) => a.status === "holding")).toBe(true);
  });

  it("status 过滤已处置：自建资产处置后只出现在已处置列表，在持合计不变", async () => {
    const before = await holdingList();
    const id = await createAsset("待处置资产", 90_000, "2026-01-01");
    await invoke<void>("dispose_physical_asset", {
      id,
      input: {
        disposal_date: "2026-06-01",
        disposal_price_cents: 80_000,
        disposal_currency_code: "CNY",
      },
    });

    const disposed = await invoke<{ assets: AssetListRow[]; holding_total_native_cents: number }>(
      "list_physical_assets",
      { status: "disposed" },
    );
    expect(disposed.assets.map((a) => a.id)).toContain(id);
    expect(disposed.assets.every((a) => a.status === "disposed")).toBe(true);
    expect(disposed.holding_total_native_cents).toBe(before.holding_total_native_cents);

    const holding = await holdingList();
    expect(holding.assets.map((a) => a.id)).not.toContain(id);
    expect(holding.holding_total_native_cents).toBe(before.holding_total_native_cents);
  });

  it("get_physical_asset 与列表行当前估值一致；不存在或已删报错", async () => {
    const list = await holdingList();
    const listed = list.assets[0];
    expect(listed).toBeTruthy();
    const asset = await invoke<AssetListRow>("get_physical_asset", { id: listed!.id });
    expect(asset.current_valuation_cents).toBe(listed!.current_valuation_cents);
    expect(asset.current_valuation_date).toBe(listed!.current_valuation_date);
    expect(asset.current_valuation_native_cents).toBe(listed!.current_valuation_native_cents);

    await expect(invoke("get_physical_asset", { id: "mock-pa-none" })).rejects.toThrow(/实物资产/);
  });

  it("读命令不发 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    await invoke("list_physical_assets", { status: null });
    await invoke("get_physical_asset", { id: "mock-pa-gold" });
    expect(changed()).toBe(0);
  });
});

describe("实物资产写闭环", () => {
  it("create 建档即首条估值历史行：当前估值 = 初始估值，缺省日期锚今日；恰发一次信号", async () => {
    const before = await holdingList();
    const changed = captureLedgerChanged();
    const id = await invoke<string>("create_physical_asset", {
      input: {
        name: "浪琴手表",
        purchase_date: "2025-10-01",
        purchase_price_cents: 88_000,
        purchase_currency_code: "CNY",
        initial_valuation_cents: 90_000,
        initial_valuation_currency_code: "CNY",
        initial_valuation_date: null,
      },
    });
    expect(id).toBeTruthy();
    expect(changed()).toBe(1);

    const asset = await invoke<Record<string, unknown>>("get_physical_asset", { id });
    expect(asset).toMatchObject({
      name: "浪琴手表",
      status: "holding",
      current_valuation_cents: 90_000,
      current_valuation_date: "2026-12-15",
      current_valuation_native_cents: 90_000,
    });

    const list = await holdingList();
    expect(list.holding_total_native_cents).toBe(before.holding_total_native_cents + 90_000);
  });

  it("create 缺初始估值金额报错、不落行", async () => {
    const before = await holdingList();
    const changed = captureLedgerChanged();
    await expect(
      invoke("create_physical_asset", {
        input: { name: "无估值资产", initial_valuation_currency_code: "CNY" },
      }),
    ).rejects.toThrow(/initial_valuation_cents/);
    expect(changed()).toBe(0);
    const list = await holdingList();
    expect(list.assets).toHaveLength(before.assets.length);
  });

  it("update 仅改名称/购买信息：当前估值不动，恰发一次信号", async () => {
    const beforeAsset = await invoke<AssetListRow>("get_physical_asset", { id: "mock-pa-gold" });
    const changed = captureLedgerChanged();
    await invoke<void>("update_physical_asset", {
      id: "mock-pa-gold",
      input: {
        name: "黄金首饰（结嫣）",
        purchase_date: "2025-06-20",
        purchase_price_cents: 125_000,
        purchase_currency_code: "CNY",
      },
    });
    expect(changed()).toBe(1);

    const asset = await invoke<Record<string, unknown>>("get_physical_asset", {
      id: "mock-pa-gold",
    });
    expect(asset).toMatchObject({
      name: "黄金首饰（结嫣）",
      purchase_date: "2025-06-20",
      purchase_price_cents: 125_000,
      current_valuation_cents: beforeAsset.current_valuation_cents,
      current_valuation_date: beforeAsset.current_valuation_date,
    });
  });

  it("update_valuation 追加历史行：当前估值变最新一条，合计随动，恰发一次信号", async () => {
    const id = await createAsset("估值资产", 90_000, "2026-01-01");
    const before = await holdingList();
    const changed = captureLedgerChanged();
    await invoke<void>("update_physical_asset_valuation", {
      id,
      input: {
        amount_cents: 140_000,
        currency_code: "CNY",
        valuation_date: "2026-02-01",
      },
    });
    expect(changed()).toBe(1);

    const asset = await invoke<Record<string, unknown>>("get_physical_asset", { id });
    expect(asset).toMatchObject({
      current_valuation_cents: 140_000,
      current_valuation_date: "2026-02-01",
      current_valuation_native_cents: 140_000,
    });
    const list = await holdingList();
    expect(list.holding_total_native_cents).toBe(before.holding_total_native_cents + 50_000);
  });

  it("估值同日追加：后插者胜（插入序 tie-break）", async () => {
    const id = await createAsset("同日估值资产", 100_000, "2026-01-10");
    await invoke<void>("update_physical_asset_valuation", {
      id,
      input: { amount_cents: 133_000, currency_code: "CNY", valuation_date: "2026-01-10" },
    });
    const asset = await invoke<Record<string, unknown>>("get_physical_asset", { id });
    expect(asset).toMatchObject({
      current_valuation_cents: 133_000,
      current_valuation_date: "2026-01-10",
    });
  });

  it("dispose 转已处置：native 估值缺席、退出默认列表与在持合计，恰发一次信号", async () => {
    const id = await createAsset("待处置金饰", 120_000, "2026-01-10");
    const before = await holdingList();
    const changed = captureLedgerChanged();
    await invoke<void>("dispose_physical_asset", {
      id,
      input: {
        disposal_date: "2026-01-20",
        disposal_price_cents: 135_000,
        disposal_currency_code: "CNY",
      },
    });
    expect(changed()).toBe(1);

    const asset = await invoke<Record<string, unknown>>("get_physical_asset", { id });
    expect(asset).toMatchObject({
      status: "disposed",
      disposal_date: "2026-01-20",
      disposal_price_cents: 135_000,
      current_valuation_cents: 120_000,
      current_valuation_native_cents: null,
    });

    const holding = await holdingList();
    expect(holding.assets.map((a) => a.id)).not.toContain(id);
    expect(holding.holding_total_native_cents).toBe(before.holding_total_native_cents - 120_000);

    const disposed = await invoke<{ assets: Array<{ id: string }> }>("list_physical_assets", {
      status: "disposed",
    });
    expect(disposed.assets.map((a) => a.id)).toContain(id);
  });

  it("dispose 缺处置日期报错", async () => {
    await expect(
      invoke("dispose_physical_asset", { id: "mock-pa-gold", input: {} }),
    ).rejects.toThrow(/disposal_date/);
  });

  it("delete 软删：退出全部列表与合计，估值历史保留（详情不可达）", async () => {
    const beforeAsset = await invoke<AssetListRow>("get_physical_asset", { id: "mock-pa-gold" });
    const before = await holdingList();
    const changed = captureLedgerChanged();
    await invoke<void>("delete_physical_asset", { id: "mock-pa-gold" });
    expect(changed()).toBe(1);

    const holding = await holdingList();
    expect(holding.assets.map((a) => a.id)).not.toContain("mock-pa-gold");
    expect(holding.holding_total_native_cents).toBe(
      before.holding_total_native_cents - (beforeAsset.current_valuation_native_cents ?? 0),
    );
    await expect(invoke("get_physical_asset", { id: "mock-pa-gold" })).rejects.toThrow(/实物资产/);
  });
});
