import { beforeEach, describe, expect, it } from "vitest";
import type {
  ExchangeRate,
  ExchangeRateSyncReport,
  InstrumentListResult,
  ManualPriceResult,
  MarketPrice,
} from "@ledger/types";
import { installMockBackend } from "./index";
import { db } from "./state";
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

function capturePricesChanged(): () => number {
  let count = 0;
  void listen("ledger:prices-changed", () => {
    count++;
  });
  return () => count;
}

function captureFxSyncProgress(): () => number {
  let count = 0;
  void listen("ledger:fx-sync-progress", () => {
    count++;
  });
  return () => count;
}

async function rateRows(): Promise<ExchangeRate[]> {
  return invoke<ExchangeRate[]>("list_exchange_rates");
}

async function priceRows(): Promise<MarketPrice[]> {
  return invoke<MarketPrice[]>("list_market_prices");
}

async function createPricelessInstrument(): Promise<string> {
  return invoke<string>("create_instrument", {
    input: { symbol: "TESTBOND", type: "bond", name: "测试国债标的", currency_code: "CNY" },
  });
}

async function createManualInstrument(): Promise<string> {
  return invoke<string>("create_instrument", {
    input: { symbol: "TESTMANUAL", type: "other", name: "手动报价测试标的", currency_code: "CNY" },
  });
}

function priceRowFor(rows: MarketPrice[], instrumentId: string): MarketPrice {
  const row = rows.find((r) => r.instrument_id === instrumentId);
  if (!row) throw new Error("现价行缺失");
  return row;
}

describe("list_exchange_rates / create_exchange_rate：汇率读写闭环", () => {
  it("list 按 base_code, quote_code 升序返回", async () => {
    const rows = await rateRows();
    const keys = rows.map((r) => `${r.base_code}/${r.quote_code}`);
    expect(keys).toEqual([...keys].sort());
  });

  it("create 新货币对落内存：写后列表读回语义列，恰发一次 ledger:changed", async () => {
    const beforeCount = (await rateRows()).length;
    const changed = captureLedgerChanged();
    const prices = capturePricesChanged();

    const id = await invoke<string>("create_exchange_rate", {
      input: {
        base_code: "EUR",
        quote_code: "CNY",
        rate: 7.85,
        priced_at: "2026-02-01",
        source: "manual",
      },
    });
    expect(typeof id).toBe("string");

    const rows = await rateRows();
    expect(rows).toHaveLength(beforeCount + 1);
    const added = rows.find((r) => r.base_code === "EUR" && r.quote_code === "CNY");
    expect(added).toMatchObject({ rate: 7.85, priced_at: "2026-02-01", source: "manual" });

    expect(changed()).toBe(1);
    expect(prices()).toBe(0);
  });

  it("create 既有货币对 upsert：复用行 id、行数不增、语义列更新", async () => {
    const before = await rateRows();
    const existing = before.find((r) => r.base_code === "CNY" && r.quote_code === "USD");
    expect(existing).toBeDefined();

    const id = await invoke<string>("create_exchange_rate", {
      input: { base_code: "CNY", quote_code: "USD", rate: 0.15, priced_at: "2026-02-02" },
    });
    expect(id).toBe(existing!.id);

    const rows = await rateRows();
    expect(rows).toHaveLength(before.length);
    expect(rows.find((r) => r.id === existing!.id)).toMatchObject({
      rate: 0.15,
      priced_at: "2026-02-02",
    });
  });

  it("rate 非正数报错且不发信号", async () => {
    const changed = captureLedgerChanged();
    await expect(
      invoke("create_exchange_rate", {
        input: { base_code: "EUR", quote_code: "CNY", rate: 0, priced_at: "2026-02-01" },
      }),
    ).rejects.toThrow("汇率必须大于 0");
    expect(changed()).toBe(0);
  });
});

describe("sync_exchange_rates：同步报告常量态", () => {
  it("答确定性报告（覆盖区间与条数、manual_protected 与现行 manual 行数一致），不发任何事件", async () => {
    const manualCount = (await rateRows()).filter((r) => r.source === "manual").length;
    const changed = captureLedgerChanged();
    const prices = capturePricesChanged();
    const progress = captureFxSyncProgress();

    const report = await invoke<ExchangeRateSyncReport>("sync_exchange_rates");
    expect(report.full_backfilled).toBe(false);
    expect(report.persist.pairs).toBeGreaterThan(0);
    expect(report.persist.points).toBeGreaterThan(0);
    expect(report.persist.earliest).not.toBeNull();
    expect(report.persist.latest).not.toBeNull();
    expect(report.persist.manual_protected).toBe(manualCount);

    expect(changed()).toBe(0);
    expect(prices()).toBe(0);
    expect(progress()).toBe(0);
  });
});

describe("list_market_prices / create_market_price：现价缓存读写", () => {
  it("list 按 instrument_id 升序、priced_at 降序返回", async () => {
    const rows = await priceRows();
    const expected = [...rows]
      .sort((a, b) => {
        const byInstrument =
          a.instrument_id < b.instrument_id ? -1 : a.instrument_id > b.instrument_id ? 1 : 0;
        const byPricedAt = a.priced_at < b.priced_at ? 1 : a.priced_at > b.priced_at ? -1 : 0;
        return byInstrument || byPricedAt;
      })
      .map((r) => r.id);
    expect(rows.map((r) => r.id)).toEqual(expected);
  });

  it("list_exchange_rates 按 (base_code, quote_code) 复合码点序返回", async () => {
    db().exchangeRates.push(
      {
        id: "test-fx-lower",
        base_code: "aX",
        quote_code: "CNY",
        rate: 1,
        priced_at: "2026-12-12",
        source: "manual",
        updated_at: "2026-12-12T00:00:00Z",
        version: 1,
        device_id: "mock",
      },
      {
        id: "test-fx-upper",
        base_code: "BX",
        quote_code: "CNY",
        rate: 1,
        priced_at: "2026-12-12",
        source: "manual",
        updated_at: "2026-12-12T00:00:00Z",
        version: 1,
        device_id: "mock",
      },
      {
        id: "test-fx-hyphen",
        base_code: "US-",
        quote_code: "CNY",
        rate: 1,
        priced_at: "2026-12-12",
        source: "manual",
        updated_at: "2026-12-12T00:00:00Z",
        version: 1,
        device_id: "mock",
      },
      {
        id: "test-fx-slash-base",
        base_code: "US",
        quote_code: "CNY",
        rate: 1,
        priced_at: "2026-12-12",
        source: "manual",
        updated_at: "2026-12-12T00:00:00Z",
        version: 1,
        device_id: "mock",
      },
    );

    const rows = await invoke<ExchangeRate[]>("list_exchange_rates");
    const picked = rows
      .filter((r) => r.id.startsWith("test-fx-"))
      .map((r) => `${r.base_code}/${r.quote_code}`);
    expect(picked).toEqual(["BX/CNY", "US/CNY", "US-/CNY", "aX/CNY"]);
  });

  it("create 对无现价标的落新行：列表读回、标的价格列同步、恰发一次 prices-changed", async () => {
    const instrumentId = await createPricelessInstrument();
    const beforeCount = (await priceRows()).length;
    const changed = captureLedgerChanged();
    const prices = capturePricesChanged();

    const id = await invoke<string>("create_market_price", {
      input: {
        instrument_id: instrumentId,
        price_cents: 100_050,
        currency_code: "CNY",
        priced_at: "2026-02-01",
      },
    });
    expect(typeof id).toBe("string");

    const rows = await priceRows();
    expect(rows).toHaveLength(beforeCount + 1);
    const created = rows.find((r) => r.instrument_id === instrumentId);
    expect(created).toMatchObject({ price_cents: 100_050, priced_at: "2026-02-01" });

    const instruments = await invoke<InstrumentListResult>("list_instruments", { filter: null });
    const createdInst = instruments.items.find((i) => i.id === instrumentId);
    expect(createdInst?.price_cents).toBe(100_050);

    expect(prices()).toBe(1);
    expect(changed()).toBe(0);
  });

  it("create 既有行 upsert：复用行 id、行数不增、价格前进", async () => {
    const before = await priceRows();
    expect(before.length).toBeGreaterThan(0);
    const existing = before[0];

    const id = await invoke<string>("create_market_price", {
      input: {
        instrument_id: existing.instrument_id,
        price_cents: 1_500_000_000,
        currency_code: existing.currency_code,
        priced_at: "2026-02-03",
      },
    });
    expect(id).toBe(existing.id);

    const rows = await priceRows();
    expect(rows).toHaveLength(before.length);
    expect(rows.find((r) => r.instrument_id === existing.instrument_id)).toMatchObject({
      price_cents: 1_500_000_000,
      priced_at: "2026-02-03",
    });
  });

  it("price 非正数 / 标的不存在报错", async () => {
    const instrumentId = await createPricelessInstrument();
    await expect(
      invoke("create_market_price", {
        input: {
          instrument_id: instrumentId,
          price_cents: 0,
          currency_code: "CNY",
          priced_at: "2026-02-01",
        },
      }),
    ).rejects.toThrow("价格必须大于 0");
    await expect(
      invoke("create_market_price", {
        input: {
          instrument_id: "mock-inst-none",
          price_cents: 100,
          currency_code: "CNY",
          priced_at: "2026-02-01",
        },
      }),
    ).rejects.toThrow("标的不存在或已删除");
  });
});

describe("record_manual_price：手动报价两落点写入", () => {
  const quote = (instrumentId: string, date: string, priceCents: number) =>
    invoke<ManualPriceResult>("record_manual_price", {
      input: { instrument_id: instrumentId, date, price_cents: priceCents },
    });

  it("报新价：两落点均写、现价行与标的价格列同步、恰发一次 prices-changed", async () => {
    const instrumentId = await createManualInstrument();
    await quote(instrumentId, "2026-01-10", 55_000);
    const changed = captureLedgerChanged();
    const prices = capturePricesChanged();

    const result = await quote(instrumentId, "2026-01-20", 60_000);
    expect(result).toEqual({ history_written: true, current_price_written: true });

    const row = priceRowFor(await priceRows(), instrumentId);
    expect(row).toMatchObject({
      price_cents: 60_000,
      priced_at: "2026-01-20",
      source: "manual",
    });

    const instruments = await invoke<InstrumentListResult>("list_instruments", { filter: null });
    const inst = instruments.items.find((i) => i.id === instrumentId);
    expect(inst?.price_cents).toBe(60_000);

    expect(prices()).toBe(1);
    expect(changed()).toBe(0);
  });

  it("回填旧价：current_price_written=false，现价行不动，仍发一次 prices-changed", async () => {
    const instrumentId = await createManualInstrument();
    await quote(instrumentId, "2026-01-20", 60_000);
    const prices = capturePricesChanged();

    const result = await quote(instrumentId, "2026-01-08", 54_000);
    expect(result).toEqual({ history_written: true, current_price_written: false });

    const row = priceRowFor(await priceRows(), instrumentId);
    expect(row).toMatchObject({ price_cents: 60_000, priced_at: "2026-01-20" });

    expect(prices()).toBe(1);
  });

  it("回填后再报更新价：current_price_written 恢复 true（历史水位维护）", async () => {
    const instrumentId = await createManualInstrument();
    await quote(instrumentId, "2026-01-20", 60_000);
    await quote(instrumentId, "2026-01-08", 54_000);
    const result = await quote(instrumentId, "2026-01-21", 61_000);
    expect(result.current_price_written).toBe(true);

    const row = priceRowFor(await priceRows(), instrumentId);
    expect(row.price_cents).toBe(61_000);
  });

  it("首价标的（无历史）：current_price_written=true 并落现价行", async () => {
    const instrumentId = await createManualInstrument();
    const beforeCount = (await priceRows()).length;

    const result = await quote(instrumentId, "2026-01-05", 99_500);
    expect(result).toEqual({ history_written: true, current_price_written: true });

    const rows = await priceRows();
    expect(rows).toHaveLength(beforeCount + 1);
    expect(rows.find((r) => r.instrument_id === instrumentId)).toMatchObject({
      price_cents: 99_500,
      priced_at: "2026-01-05",
    });
  });

  it("price 非正数 / 日期非法 / 标的不存在报错且不发信号", async () => {
    const instrumentId = await createManualInstrument();
    const prices = capturePricesChanged();
    await expect(quote(instrumentId, "2026-01-20", 0)).rejects.toThrow("价格必须大于 0");
    await expect(quote(instrumentId, "2026/01/20", 10_000)).rejects.toThrow(
      "日期格式须为 YYYY-MM-DD",
    );
    await expect(quote("mock-inst-none", "2026-01-20", 10_000)).rejects.toThrow(
      "标的不存在或已删除",
    );
    expect(prices()).toBe(0);
  });
});
