import { beforeEach, describe, expect, it } from "vitest";
import type {
  AddFundResult,
  AddStockInstrumentResult,
  InstrumentListResult,
  InstrumentType,
} from "@ledger/types";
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

async function listInstruments(filter: unknown): Promise<InstrumentListResult> {
  return invoke<InstrumentListResult>("list_instruments", { filter });
}

async function symbolsOf(filter: unknown): Promise<string[]> {
  const result = await listInstruments(filter);
  return result.items.map((i) => i.symbol);
}

async function createManual(
  symbol: string,
  name: string,
  type: InstrumentType = "other",
): Promise<string> {
  return invoke<string>("create_instrument", {
    input: { symbol, type, name, currency_code: "CNY" },
  });
}

describe("list_instruments：排序与四维筛选", () => {
  it("无过滤按 symbol 升序返回，total 与返回行数一致", async () => {
    const result = await listInstruments(null);
    const symbols = result.items.map((i) => i.symbol);
    expect(symbols).toEqual([...symbols].sort());
    expect(result.total).toBe(result.items.length);
    expect(result.anchor_page).toBeUndefined();
  });

  it("search 对自建标的的 symbol / name 子串命中（大小写不敏感）", async () => {
    await createManual("TESTALPHA", "阿尔法测试标的");
    await createManual("TESTBETA", "贝塔测试标的");

    await expect(symbolsOf({ search: "阿尔法" })).resolves.toEqual(["TESTALPHA"]);
    await expect(symbolsOf({ search: "testalpha" })).resolves.toEqual(["TESTALPHA"]);
    await expect(symbolsOf({ search: "TEST" })).resolves.toEqual(["TESTALPHA", "TESTBETA"]);
    await expect(symbolsOf({ search: "不存在" })).resolves.toEqual([]);
  });

  it("market / type / only_invested 按自建行属性筛选", async () => {
    await createManual("TESTUNK", "未知市场测试标的");
    await invoke<AddStockInstrumentResult>("add_instrument_by_code", {
      market: "sh",
      code: "600036",
    });

    const byMarket = await listInstruments({ market: "sh" });
    expect(byMarket.items.map((i) => i.symbol)).toContain("600036");
    expect(byMarket.items.map((i) => i.symbol)).not.toContain("TESTUNK");
    expect(byMarket.items.every((i) => i.market === "sh")).toBe(true);

    const byType = await listInstruments({ type: "stock" });
    expect(byType.items.map((i) => i.symbol)).toContain("600036");
    expect(byType.items.map((i) => i.symbol)).not.toContain("TESTUNK");
    expect(byType.items.every((i) => i.type === "stock")).toBe(true);

    await expect(symbolsOf({ type: "other" })).resolves.toContain("TESTUNK");

    const invested = await listInstruments({ only_invested: true });
    expect(invested.items.every((i) => i.invested)).toBe(true);
    expect(invested.items.map((i) => i.symbol)).not.toContain("TESTUNK");
    expect(invested.items.map((i) => i.symbol)).not.toContain("600036");

    const combined = await listInstruments({ market: "sh", type: "other" });
    expect(combined.items.map((i) => i.symbol)).not.toContain("TESTUNK");
    expect(combined.items.map((i) => i.symbol)).not.toContain("600036");
    expect(combined.items.every((i) => i.market === "sh" && i.type === "other")).toBe(true);
  });
});

describe("list_instruments：服务端分页与 anchor 定位", () => {
  it("page / page_size 服务端切片，total 恒为过滤全集", async () => {
    const all = await listInstruments(null);
    const symbols = all.items.map((i) => i.symbol);
    const pageSize = 2;

    await expect(symbolsOf({ page: 1, page_size: pageSize })).resolves.toEqual(
      symbols.slice(0, pageSize),
    );
    await expect(symbolsOf({ page: 2, page_size: pageSize })).resolves.toEqual(
      symbols.slice(pageSize, pageSize * 2),
    );
    await expect(
      symbolsOf({ page: Math.ceil(symbols.length / pageSize) + 1, page_size: pageSize }),
    ).resolves.toEqual([]);

    const result = await listInstruments({ page: 2, page_size: pageSize });
    expect(result.total).toBe(all.total);
  });

  it("anchor_id 命中时返回 anchor_page 且行必在返回页（issue #1907 定位接缝）", async () => {
    const all = await listInstruments(null);
    const pageSize = 2;
    const anchorIndex = 2;
    const anchorId = all.items[anchorIndex].id;

    const result = await listInstruments({
      page: 1,
      page_size: pageSize,
      anchor_id: anchorId,
    });
    expect(result.anchor_page).toBe(Math.floor(anchorIndex / pageSize) + 1);
    expect(result.items.map((i) => i.symbol)).toEqual(
      all.items
        .slice(
          anchorIndex - (anchorIndex % pageSize),
          anchorIndex - (anchorIndex % pageSize) + pageSize,
        )
        .map((i) => i.symbol),
    );
    expect(result.items.map((i) => i.id)).toContain(anchorId);
  });

  it("anchor_id 不在结果集（被筛掉 / 不存在）时不带 anchor_page，按普通页码查询", async () => {
    const manualId = await createManual("TESTUNK", "未知市场测试标的");

    const filtered = await listInstruments({ market: "sh", anchor_id: manualId });
    expect(filtered.anchor_page).toBeUndefined();
    expect(filtered.items.map((i) => i.id)).not.toContain(manualId);
    expect(filtered.items.every((i) => i.market === "sh")).toBe(true);

    const beforeTotal = (await listInstruments(null)).total;
    const missing = await listInstruments({ anchor_id: "no-such-id" });
    expect(missing.anchor_page).toBeUndefined();
    expect(missing.total).toBe(beforeTotal);
  });
});

describe("create_instrument：自建标的写闭环", () => {
  it("自建标的落内存，列表出现，发恰一次 ledger:changed", async () => {
    const changed = captureLedgerChanged();

    const id = await createManual("SILVER", "家庭白银存折");
    expect(id).toMatch(/^mock-inst-/);
    expect(changed()).toBe(1);

    const symbols = await symbolsOf({ search: "SILVER" });
    expect(symbols).toEqual(["SILVER"]);
    const result = await listInstruments({ search: "SILVER" });
    expect(result.items[0]).toMatchObject({
      id,
      type: "other",
      name: "家庭白银存折",
      source: "manual",
      market: "unknown",
      price_cents: null,
      invested: false,
    });
  });

  it("同（symbol, type）自然键命中时复用既有行并只更新名称", async () => {
    const first = await createManual("SILVER", "家庭白银存折");
    const id = await createManual("SILVER", "家庭白银存折·改名");
    expect(id).toBe(first);

    const result = await listInstruments({ search: "SILVER" });
    expect(result.total).toBe(1);
    expect(result.items[0].name).toBe("家庭白银存折·改名");
  });

  it("类型白名单与必填守卫：股票/基金手动创建拒，名称/代码空拒（ADR-0036 决策 3）", async () => {
    await expect(
      invoke("create_instrument", {
        input: { symbol: "600000", type: "stock", name: "浦发银行", currency_code: "CNY" },
      }),
    ).rejects.toThrow(/股票/);
    await expect(
      invoke("create_instrument", {
        input: { symbol: "110022", type: "fund", name: "易方达消费", currency_code: "CNY" },
      }),
    ).rejects.toThrow(/基金/);
    await expect(
      invoke("create_instrument", {
        input: { symbol: "BOND2", type: "bond", name: "  ", currency_code: "CNY" },
      }),
    ).rejects.toThrow(/名称/);
    await expect(
      invoke("create_instrument", {
        input: { symbol: "  ", type: "bond", name: "新国债", currency_code: "CNY" },
      }),
    ).rejects.toThrow(/代码/);
  });
});

describe("delete_instrument：仅手动来源可删", () => {
  it("手动行删除后列表消失，发恰一次 ledger:changed，total 递减一", async () => {
    const id = await createManual("SILVER", "家庭白银存折");
    const beforeTotal = (await listInstruments(null)).total;
    const changed = captureLedgerChanged();

    await invoke<void>("delete_instrument", { id });
    expect(changed()).toBe(1);

    await expect(symbolsOf({ search: "SILVER" })).resolves.toEqual([]);
    const result = await listInstruments(null);
    expect(result.total).toBe(beforeTotal - 1);
  });

  it("同步来源行拒删（字典修正由按代码查询/创建承担，ADR-0081）", async () => {
    const all = await listInstruments(null);
    const synced = all.items.find((i) => i.source !== "manual");
    expect(synced).toBeDefined();

    await expect(invoke<void>("delete_instrument", { id: synced!.id })).rejects.toThrow(/同步来源/);
    await expect(symbolsOf({ search: synced!.symbol })).resolves.toContain(synced!.symbol);
  });

  it("不存在的 id 报错", async () => {
    await expect(invoke<void>("delete_instrument", { id: "no-such-id" })).rejects.toThrow(
      /不存在或已删除/,
    );
  });
});

describe("update_instrument_manual：仅手动来源可改名改市场", () => {
  it("手动行改名改市场后列表回显新值，代码不变", async () => {
    const id = await createManual("SILVER2", "家庭白银存折");
    await invoke<void>("update_instrument_manual", { id, name: "家庭白银", market: "sh" });
    const result = await listInstruments({ search: "SILVER2" });
    expect(result.items[0]).toMatchObject({ symbol: "SILVER2", name: "家庭白银", market: "sh" });
  });

  it("同步来源行拒改", async () => {
    const all = await listInstruments(null);
    const synced = all.items.find((i) => i.source !== "manual");
    expect(synced).toBeDefined();
    await expect(
      invoke<void>("update_instrument_manual", {
        id: synced!.id,
        name: "改名",
        market: "sh",
      }),
    ).rejects.toThrow(/同步来源/);
  });

  it("空名称与未知市场被拒，基金行非 unknown 市场被拒", async () => {
    const id = await createManual("SILVER3", "家庭白银存折");
    await expect(
      invoke<void>("update_instrument_manual", { id, name: "  ", market: "sh" }),
    ).rejects.toThrow(/名称/);
    await expect(
      invoke<void>("update_instrument_manual", { id, name: "新名", market: "moon" }),
    ).rejects.toThrow(/未知市场/);
    const fundId = await invoke<string>("add_fund_by_code", { code: "110022" }).then(
      (r) => r.instrument_id,
    );
    await expect(
      invoke<void>("update_instrument_manual", { id: fundId, name: "新名", market: "sh" }),
    ).rejects.toThrow(/基金/);
  });

  it("不存在的 id 报错", async () => {
    await expect(
      invoke<void>("update_instrument_manual", { id: "no-such-id", name: "新名", market: "sh" }),
    ).rejects.toThrow(/不存在或已删除/);
  });
});

describe("add_fund_by_code：按代码即拉场外基金（确定性回显，不联网）", () => {
  it("回显按代码推导的权威名称与净值占位，落库后列表可查，发恰一次 ledger:changed", async () => {
    const changed = captureLedgerChanged();

    const result = await invoke<AddFundResult>("add_fund_by_code", { code: "110022" });
    expect(result).toMatchObject({
      instrument_id: result.instrument_id,
      symbol: "110022",
      fund_class: "",
      nav_date: "2026-01-31",
      price_written: true,
    });
    expect(result.instrument_id).toMatch(/^mock-inst-/);
    expect(changed()).toBe(1);

    const list = await listInstruments({ search: "110022" });
    expect(list.items[0]).toMatchObject({
      id: result.instrument_id,
      type: "fund",
      market: "unknown",
      currency_code: "CNY",
      price_channel: "fund_nav",
      source: "manual",
    });
  });

  it("同代码重复拉取幂等：复用同一标的行 id", async () => {
    const first = await invoke<AddFundResult>("add_fund_by_code", { code: "110022" });
    const second = await invoke<AddFundResult>("add_fund_by_code", { code: "110022" });
    expect(second.instrument_id).toBe(first.instrument_id);

    const list = await listInstruments({ search: "110022" });
    expect(list.total).toBe(1);
    expect(list.items[0].type).toBe("fund");
  });

  it("非 6 位纯数字代码拒绝（格式校验即刻拒，不发网络请求）", async () => {
    await expect(invoke("add_fund_by_code", { code: "12345" })).rejects.toThrow(/6 位数字/);
    await expect(invoke("add_fund_by_code", { code: "abc123" })).rejects.toThrow(/6 位数字/);
  });
});

describe("add_instrument_by_code：场内通道按代码建档 + 类型自动识别回显", () => {
  it("sh 通道：普通 6 位代码识别为股票，回显名称/现价（确定性推导）", async () => {
    const result = await invoke<AddStockInstrumentResult>("add_instrument_by_code", {
      market: "sh",
      code: "600036",
    });
    expect(result).toMatchObject({
      symbol: "600036",
      type: "stock",
      market: "sh",
      currency_code: "CNY",
      price_date: "2026-01-30",
      price_written: true,
    });

    await expect(symbolsOf({ search: "600036" })).resolves.toEqual(["600036"]);
  });

  it("sh/sz 通道场内基金代码段（51/56/58、15 开头）自动识别为 etf", async () => {
    await expect(
      invoke<AddStockInstrumentResult>("add_instrument_by_code", { market: "sh", code: "510300" }),
    ).resolves.toMatchObject({ type: "etf", market: "sh" });
    await expect(
      invoke<AddStockInstrumentResult>("add_instrument_by_code", { market: "sz", code: "159949" }),
    ).resolves.toMatchObject({ type: "etf", market: "sz" });
  });

  it("hk 通道代码左补零至 5 位，重复建档复用同一行 id（幂等建档）", async () => {
    const first = await invoke<AddStockInstrumentResult>("add_instrument_by_code", {
      market: "hk",
      code: "700",
    });
    expect(first.symbol).toBe("00700");
    const second = await invoke<AddStockInstrumentResult>("add_instrument_by_code", {
      market: "hk",
      code: "700",
    });
    expect(second.instrument_id).toBe(first.instrument_id);
    const list = await listInstruments({ search: "00700" });
    expect(list.total).toBe(1);
  });

  it("us 通道代码归一大写，交易所归属确定性推导，币种 USD", async () => {
    const result = await invoke<AddStockInstrumentResult>("add_instrument_by_code", {
      market: "us",
      code: "aapl",
    });
    expect(result).toMatchObject({
      symbol: "AAPL",
      type: "stock",
      market: "nasdaq",
      currency_code: "USD",
    });
  });

  it("非场内通道（fund/custom）与形态不符的代码拒绝", async () => {
    await expect(
      invoke("add_instrument_by_code", { market: "fund", code: "110022" }),
    ).rejects.toThrow(/通道/);
    await expect(invoke("add_instrument_by_code", { market: "custom", code: "X" })).rejects.toThrow(
      /通道/,
    );
    await expect(invoke("add_instrument_by_code", { market: "sh", code: "700" })).rejects.toThrow(
      /6 位数字/,
    );
    await expect(invoke("add_instrument_by_code", { market: "hk", code: "AAPL" })).rejects.toThrow(
      /数字/,
    );
  });

  it("建档后发恰一次 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    await invoke<AddStockInstrumentResult>("add_instrument_by_code", {
      market: "sh",
      code: "600036",
    });
    expect(changed()).toBe(1);
  });
});
