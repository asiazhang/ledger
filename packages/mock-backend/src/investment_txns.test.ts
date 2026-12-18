import { beforeEach, describe, expect, it } from "vitest";
import type {
  InstrumentListResult,
  InvestmentTransactionListResult,
  InvestmentTransactionRow,
  TransactionConvert,
  TransactionKind,
  TransactionSplit,
  TransactionTrade,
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

async function listTxns(filter: unknown): Promise<InvestmentTransactionListResult> {
  return invoke<InvestmentTransactionListResult>("list_investment_transactions", { filter });
}

async function idsOf(filter: unknown): Promise<string[]> {
  const result = await listTxns(filter);
  return result.items.map((r) => r.id);
}

async function allRows(): Promise<InvestmentTransactionRow[]> {
  return (await listTxns(null)).items;
}

async function createSplit(deltaQuantity = 5): Promise<string> {
  const id = await invoke<string>("create_transaction", {
    input: {
      kind: "split",
      amount_cents: 0,
      currency_code: "CNY",
      account_id: "mock-acc-invest",
      date: "2026-12-01",
      note: "测试份额调整",
    },
  });
  db().securityTransactions.push({
    transaction_id: id,
    instrument_id: "mock-inst-etf",
    action: "split",
    quantity: deltaQuantity,
    price_cents: null,
    fee_cents: 0,
    to_instrument_id: null,
    to_quantity: null,
    out_amount_cents: null,
    in_amount_cents: null,
  });
  return id;
}

function expectedIds(
  rows: InvestmentTransactionRow[],
  pred: (r: InvestmentTransactionRow) => boolean,
): string[] {
  return rows.filter(pred).map((r) => r.id);
}

describe("list_investment_transactions：投影形态与四维筛选", () => {
  it("无过滤返回投资 kind 行，date 倒序，total 与行数一致，kind 专属载荷按形态携带", async () => {
    const result = await listTxns(null);
    expect(result.total).toBe(result.items.length);
    expect(result.items.length).toBeGreaterThan(0);

    const dates = result.items.map((r) => r.date);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(new Set(result.items.map((r) => r.id)).size).toBe(result.items.length);

    for (const row of result.items) {
      expect(row.symbol).not.toBe("");
      if (row.kind === "buy" || row.kind === "sell") {
        expect(row.trade).not.toBeNull();
        expect(row.convert).toBeNull();
        expect(row.split).toBeNull();
      } else if (row.kind === "convert") {
        expect(row.convert).not.toBeNull();
        expect(row.trade).toBeNull();
        expect(row.split).toBeNull();
      } else if (row.kind === "split") {
        expect(row.split).not.toBeNull();
        expect(row.trade).toBeNull();
        expect(row.convert).toBeNull();
      } else {
        expect(row.trade).toBeNull();
        expect(row.convert).toBeNull();
        expect(row.split).toBeNull();
      }
    }
  });

  it("行投影与 get_transaction_trade 及标的列表三方一致", async () => {
    const rows = await allRows();
    const buy = rows.find((r) => r.kind === "buy");
    expect(buy).toBeDefined();

    const trade = await invoke<TransactionTrade>("get_transaction_trade", { id: buy!.id });
    expect(trade).toEqual({
      instrument_id: buy!.instrument_id,
      symbol: buy!.symbol,
      instrument_name: buy!.instrument_name,
      instrument_type: buy!.instrument_type,
      quantity: buy!.trade!.quantity,
      price_cents: buy!.trade!.price_cents,
      fee_cents: buy!.trade!.fee_cents,
    });

    const instruments = await invoke<InstrumentListResult>("list_instruments", { filter: null });
    const instrument = instruments.items.find((i) => i.id === buy!.instrument_id);
    expect(instrument).toBeDefined();
    expect(trade.symbol).toBe(instrument!.symbol);
    expect(trade.instrument_name).toBe(instrument!.name);
    expect(trade.instrument_type).toBe(instrument!.type);
  });

  it("convert 两腿载荷与 get_transaction_convert 一致，转入腿标的展示字段可查", async () => {
    const rows = await allRows();
    const convertRow = rows.find((r) => r.kind === "convert");
    expect(convertRow).toBeDefined();

    const convert = await invoke<TransactionConvert>("get_transaction_convert", {
      id: convertRow!.id,
    });
    expect(convert.out_instrument_id).toBe(convertRow!.instrument_id);
    expect(convert.out_quantity).toBe(convertRow!.convert!.quantity);
    expect(convert.out_amount_cents).toBe(convertRow!.convert!.out_amount_cents);
    expect(convert.in_instrument_id).toBe(convertRow!.convert!.to_instrument_id);
    expect(convert.in_symbol).toBe(convertRow!.convert!.to_symbol);
    expect(convert.in_quantity).toBe(convertRow!.convert!.to_quantity);
    expect(convert.in_amount_cents).toBe(convertRow!.convert!.in_amount_cents);
    expect(convert.carried_cost_cents).toBe(convertRow!.amount_cents);
    expect(convert.currency_code).toBe(convertRow!.currency_code);

    const instruments = await invoke<InstrumentListResult>("list_instruments", { filter: null });
    const target = instruments.items.find((i) => i.id === convertRow!.convert!.to_instrument_id);
    expect(target).toBeDefined();
    expect(convert.in_symbol).toBe(target!.symbol);
    expect(convert.in_instrument_name).toBe(target!.name);
  });

  it("自建 split 交易行：列表投影带符号 Δ，详情回填标的与份额增量", async () => {
    const splitId = await createSplit(5);

    const rows = await allRows();
    const splitRow = rows.find((r) => r.id === splitId);
    expect(splitRow?.kind).toBe("split");
    expect(splitRow?.split).toEqual({ delta_quantity: 5 });
    expect(splitRow?.amount_cents).toBe(0);

    const split = await invoke<TransactionSplit>("get_transaction_split", { id: splitId });
    expect(split).toEqual({
      instrument_id: splitRow!.instrument_id,
      symbol: splitRow!.symbol,
      instrument_name: splitRow!.instrument_name,
      quantity: 5,
    });
  });

  it("账户筛选：涉及账户 ∪ 出资账户", async () => {
    const rows = await allRows();
    const funded = rows.find(
      (r) => r.funding_account_id !== null && r.funding_account_id !== r.account_id,
    );
    expect(funded).toBeDefined();

    const byFunding = await idsOf({ account_id: funded!.funding_account_id });
    expect(byFunding).toContain(funded!.id);
    expect(byFunding).toEqual(
      expectedIds(
        rows,
        (r) =>
          r.account_id === funded!.funding_account_id ||
          r.funding_account_id === funded!.funding_account_id,
      ),
    );

    const byAccount = await idsOf({ account_id: rows[0].account_id });
    expect(byAccount).toEqual(
      expectedIds(
        rows,
        (r) => r.account_id === rows[0].account_id || r.funding_account_id === rows[0].account_id,
      ),
    );
    await expect(idsOf({ account_id: "no-such-account" })).resolves.toEqual([]);
  });

  it("标的筛选：convert 两腿任一命中（转出腿与转入腿都算）", async () => {
    const rows = await allRows();
    const convertRow = rows.find((r) => r.kind === "convert");
    expect(convertRow).toBeDefined();

    const outIds = await idsOf({ instrument_id: convertRow!.instrument_id });
    expect(outIds).toContain(convertRow!.id);
    expect(outIds).toEqual(
      expectedIds(
        rows,
        (r) =>
          r.instrument_id === convertRow!.instrument_id ||
          r.convert?.to_instrument_id === convertRow!.instrument_id,
      ),
    );

    const inIds = await idsOf({ instrument_id: convertRow!.convert!.to_instrument_id });
    expect(inIds).toContain(convertRow!.id);
    expect(inIds).toEqual(
      expectedIds(
        rows,
        (r) =>
          r.instrument_id === convertRow!.convert!.to_instrument_id ||
          r.convert?.to_instrument_id === convertRow!.convert!.to_instrument_id,
      ),
    );
  });

  it("kinds 子集维度内取或；通用 kind 恒空集不报错；空 kinds 等同无过滤", async () => {
    const rows = await allRows();
    const buyIds = expectedIds(rows, (r) => r.kind === "buy");
    expect(buyIds.length).toBeGreaterThan(0);
    await expect(idsOf({ kinds: ["buy"] })).resolves.toEqual(buyIds);

    const kinds: TransactionKind[] = ["buy", "dividend"];
    await expect(idsOf({ kinds })).resolves.toEqual(
      expectedIds(rows, (r) => kinds.includes(r.kind)),
    );
    await expect(idsOf({ kinds: ["expense", "income"] })).resolves.toEqual([]);
    await expect(idsOf({ kinds: [] })).resolves.toEqual(rows.map((r) => r.id));
  });

  it("日期筛选：from / to 含端点，可叠加", async () => {
    const rows = await allRows();
    const middle = rows[Math.floor(rows.length / 2)];

    await expect(idsOf({ from: middle.date })).resolves.toEqual(
      expectedIds(rows, (r) => r.date >= middle.date),
    );
    await expect(idsOf({ to: middle.date })).resolves.toEqual(
      expectedIds(rows, (r) => r.date <= middle.date),
    );
    await expect(idsOf({ from: middle.date, to: middle.date })).resolves.toEqual(
      expectedIds(rows, (r) => r.date === middle.date),
    );
  });

  it("多维 AND 组合：账户 ∩ 标的 ∩ kinds ∩ 日期", async () => {
    const rows = await allRows();
    const convertRow = rows.find((r) => r.kind === "convert");
    expect(convertRow).toBeDefined();

    const filter = {
      account_id: convertRow!.account_id,
      instrument_id: convertRow!.convert!.to_instrument_id,
      kinds: [convertRow!.kind] as TransactionKind[],
      from: convertRow!.date,
      to: convertRow!.date,
    };
    const result = await idsOf(filter);
    expect(result).toContain(convertRow!.id);
    expect(result).toEqual(
      expectedIds(
        rows,
        (r) =>
          (r.account_id === filter.account_id || r.funding_account_id === filter.account_id) &&
          (r.instrument_id === filter.instrument_id ||
            r.convert?.to_instrument_id === filter.instrument_id) &&
          filter.kinds.includes(r.kind) &&
          r.date >= filter.from &&
          r.date <= filter.to,
      ),
    );
  });
});

describe("list_investment_transactions：服务端 offset 分页", () => {
  it("page / page_size 服务端切片，total 恒为过滤全集", async () => {
    const rows = await allRows();
    const ids = rows.map((r) => r.id);
    const pageSize = 2;

    await expect(idsOf({ page: 1, page_size: pageSize })).resolves.toEqual(ids.slice(0, pageSize));
    await expect(idsOf({ page: 2, page_size: pageSize })).resolves.toEqual(
      ids.slice(pageSize, pageSize * 2),
    );
    await expect(
      idsOf({ page: Math.ceil(ids.length / pageSize) + 1, page_size: pageSize }),
    ).resolves.toEqual([]);

    const result = await listTxns({ page: 2, page_size: pageSize });
    expect(result.total).toBe(rows.length);
  });

  it("page_size 缺省返回全部（total 恒返回）", async () => {
    const rows = await allRows();
    const result = await listTxns({ page: 2 });
    expect(result.items.map((r) => r.id)).toEqual(rows.map((r) => r.id));
    expect(result.total).toBe(rows.length);
  });
});

describe("get_transaction_trade / convert / split：编辑回填三投影", () => {
  it("buy / sell 行回填标的展示字段与数量单价费用", async () => {
    const rows = await allRows();
    for (const kind of ["buy", "sell"] as const) {
      const row = rows.find((r) => r.kind === kind);
      expect(row).toBeDefined();
      const trade = await invoke<TransactionTrade>("get_transaction_trade", { id: row!.id });
      expect(trade.instrument_id).toBe(row!.instrument_id);
      expect(trade.symbol).toBe(row!.symbol);
      expect(trade.instrument_name).toBe(row!.instrument_name);
      expect(trade.instrument_type).toBe(row!.instrument_type);
      expect(trade.quantity).toBe(row!.trade!.quantity);
      expect(trade.price_cents).toBe(row!.trade!.price_cents);
      expect(trade.fee_cents).toBe(row!.trade!.fee_cents);
    }
  });

  it("非对应 kind 查投影被拒绝（存在性校验形态）", async () => {
    const rows = await allRows();
    const byKind = (kind: string) => rows.find((r) => r.kind === kind)!;
    const splitId = await createSplit();
    const expenseId = await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 1_000,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        date: "2026-12-02",
      },
    });

    for (const id of [
      byKind("convert").id,
      byKind("dividend").id,
      splitId,
      expenseId,
      "mock-txn-none",
    ]) {
      await expect(invoke("get_transaction_trade", { id })).rejects.toThrow(/明细|不存在/);
    }
    for (const id of [
      byKind("buy").id,
      byKind("sell").id,
      byKind("dividend").id,
      "mock-txn-none",
    ]) {
      await expect(invoke("get_transaction_convert", { id })).rejects.toThrow(/明细|不存在/);
    }
    for (const id of [
      byKind("buy").id,
      byKind("convert").id,
      byKind("dividend").id,
      "mock-txn-none",
    ]) {
      await expect(invoke("get_transaction_split", { id })).rejects.toThrow(/明细|不存在/);
    }
  });

  it("纯读命令不发失效信号（ledger:changed 恒 0）", async () => {
    const rows = await allRows();
    const buyId = rows.find((r) => r.kind === "buy")!.id;
    const convertId = rows.find((r) => r.kind === "convert")!.id;
    const splitId = await createSplit();

    const changed = captureLedgerChanged();
    await listTxns(null);
    await invoke("get_transaction_trade", { id: buyId });
    await invoke("get_transaction_convert", { id: convertId });
    await invoke("get_transaction_split", { id: splitId });
    expect(changed()).toBe(0);
  });
});
