import { describe, expect, it } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { flushPromises } from "@vue/test-utils";
import { messageCalls } from "@ledger/test-support/message-mock";
import { useTransactionModalState } from "../useTransactionModalState";
import type {
  Transaction,
  TransactionConvert,
  TransactionPurchase,
  TransactionSplit,
  TransactionTrade,
} from "@ledger/types";

function makeTransaction(partial: Partial<Transaction> & { id: string }): Transaction {
  return {
    kind: "expense",
    amount_cents: 10000,
    currency_code: "CNY",
    amount_native_cents: 10000,
    fx_rate_used: null,
    fx_rate_source: null,
    source_order_no: null,
    account_id: "acc-1",
    to_account_id: null,
    funding_account_id: null,
    fundings: [],
    purchases: [],
    category_id: null,
    merchant_id: null,
    policy_id: null,
    loan_id: null,
    refund_of_transaction_id: null,
    note: null,
    date: "2026-01-01",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    source: null,
    convert: null,
    ...partial,
  };
}

function makeTrade(overrides: Partial<TransactionTrade> = {}): TransactionTrade {
  return {
    instrument_id: "inst-1",
    symbol: "600000",
    instrument_name: "浦发银行",
    instrument_type: "stock",
    quantity: 100,
    price_cents: 1200,
    fee_cents: 500,
    ...overrides,
  };
}

describe("useTransactionModalState 初始状态", () => {
  it("意图为 null（= 关闭终态，显示开关由「意图非空」派生）、序号 0", () => {
    const modals = useTransactionModalState();
    expect(modals.intent.value).toBeNull();
    expect(modals.seq.value).toBe(0);
  });
});

describe("useTransactionModalState 同步意图（create / refund / add-item）", () => {
  it("open create：意图终态携子类型、序号递增；不经任何命令", async () => {
    const modals = useTransactionModalState();
    await modals.open({ type: "create", kind: "expense" });
    expect(modals.intent.value).toEqual({ type: "create", kind: "expense", duplicateRow: null });
    expect(modals.seq.value).toBe(1);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("再记同款（#2314）：create 意图携带 duplicateRow 原行", async () => {
    const modals = useTransactionModalState();
    const row = makeTransaction({ id: "txn-dup" });
    await modals.open({ type: "create", kind: "expense", duplicateRow: row });
    expect(modals.intent.value).toEqual({ type: "create", kind: "expense", duplicateRow: row });
  });

  it("换类型重开：kind 更新为最新意图、序号继续随 open 递增", async () => {
    const modals = useTransactionModalState();
    await modals.open({ type: "create", kind: "expense" });
    await modals.open({ type: "create", kind: "income" });
    expect(modals.intent.value).toEqual({ type: "create", kind: "income", duplicateRow: null });
    expect(modals.seq.value).toBe(2);
  });

  it("open refund：携目标行（开启时传入的引用），序号递增", async () => {
    const modals = useTransactionModalState();
    const row = makeTransaction({ id: "txn-1" });
    await modals.open({ type: "refund", row });
    expect(modals.intent.value).toEqual({ type: "refund", row });
    expect(modals.intent.value!.type).toBe("refund");
    expect(modals.seq.value).toBe(1);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("open add-item：携目标行，序号递增", async () => {
    const modals = useTransactionModalState();
    const row = makeTransaction({ id: "txn-2" });
    await modals.open({ type: "add-item", row });
    expect(modals.intent.value).toEqual({ type: "add-item", row });
    expect(modals.seq.value).toBe(1);
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});

describe("useTransactionModalState edit 意图（先取明细再开窗）", () => {
  it.each(["buy", "sell"] as const)(
    "%s 行：先取买卖明细再开窗，明细随意图终态携带",
    async (kind) => {
      const modals = useTransactionModalState();
      const row = makeTransaction({ id: "txn-b1", kind });
      const trade = makeTrade();
      wireInvokeSeam({
        overrides: {
          get_transaction_trade: (args) =>
            args?.id === "txn-b1"
              ? Promise.resolve(trade)
              : Promise.reject(new Error("unexpected invoke: get_transaction_trade")),
        },
      });
      await modals.open({ type: "edit", row });
      expect(mockInvoke).toHaveBeenCalledTimes(1);
      expect(mockInvoke.mock.calls[0]).toEqual(["get_transaction_trade", { id: "txn-b1" }]);
      expect(modals.intent.value).toEqual({ type: "edit", row, trade });
      expect(modals.seq.value).toBe(1);
    },
  );

  it("convert 行详情：先取转换两腿明细再开窗（get_transaction_convert），意图为 detail", async () => {
    const modals = useTransactionModalState();
    const row = makeTransaction({ id: "txn-cv", kind: "convert" });
    const convert: TransactionConvert = {
      out_instrument_id: "inst-out",
      out_symbol: "006793",
      out_instrument_name: "转出基金",
      out_quantity: 10,
      out_amount_cents: 1_100,
      in_instrument_id: "inst-in",
      in_symbol: "519700",
      in_instrument_name: "转入基金",
      in_quantity: 10,
      in_amount_cents: 900,
      fee_cents: 0,
      carried_cost_cents: 1_000,
      currency_code: "CNY",
    };
    wireInvokeSeam({
      overrides: {
        get_transaction_convert: (args) =>
          args?.id === "txn-cv"
            ? Promise.resolve(convert)
            : Promise.reject(new Error("unexpected invoke: get_transaction_convert")),
      },
    });
    await modals.open({ type: "detail", row });
    expect(mockInvoke.mock.calls[0]).toEqual(["get_transaction_convert", { id: "txn-cv" }]);
    expect(modals.intent.value).toEqual({
      type: "detail",
      row,
      detail: { kind: "convert", convert },
    });
    expect(modals.seq.value).toBe(1);
  });

  it("split 行详情：先取份额调整明细再开窗（get_transaction_split），意图为 detail", async () => {
    const modals = useTransactionModalState();
    const row = makeTransaction({ id: "txn-sp", kind: "split" });
    const split: TransactionSplit = {
      instrument_id: "inst-sp",
      symbol: "502010",
      instrument_name: "证券基金",
      quantity: 339.76,
    };
    wireInvokeSeam({
      overrides: {
        get_transaction_split: (args) =>
          args?.id === "txn-sp"
            ? Promise.resolve(split)
            : Promise.reject(new Error("unexpected invoke: get_transaction_split")),
      },
    });
    await modals.open({ type: "detail", row });
    expect(mockInvoke.mock.calls[0]).toEqual(["get_transaction_split", { id: "txn-sp" }]);
    expect(modals.intent.value).toEqual({ type: "detail", row, detail: { kind: "split", split } });
    expect(modals.seq.value).toBe(1);
  });

  it("非买卖行：开窗即开（trade 为 null），不取明细", async () => {
    const modals = useTransactionModalState();
    const row = makeTransaction({ id: "txn-1", kind: "expense" });
    await modals.open({ type: "edit", row });
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(modals.intent.value).toEqual({ type: "edit", row, trade: null });
    expect(modals.seq.value).toBe(1);
  });

  it("detail 普通行（无扩展详情）：统一落入 basic 详情意图，不调用后端命令", async () => {
    const modals = useTransactionModalState();
    const row = makeTransaction({ id: "txn-1", kind: "expense" });
    await modals.open({ type: "detail", row });
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(modals.intent.value).toEqual({ type: "detail", row, detail: { kind: "basic" } });
    expect(modals.seq.value).toBe(1);
  });

  it("取明细失败：错误提示、不开窗（意图保持 null）、序号不递增", async () => {
    const modals = useTransactionModalState();
    const row = makeTransaction({ id: "txn-bad", kind: "buy" });
    wireInvokeSeam({
      overrides: {
        get_transaction_trade: () => Promise.reject(new Error("数据库不可用")),
      },
    });
    await modals.open({ type: "edit", row });
    await flushPromises();
    expect(messageCalls()).toEqual([{ method: "error", text: "无法编辑: 数据库不可用" }]);
    expect(modals.intent.value).toBeNull();
    expect(modals.seq.value).toBe(0);
  });
});

function makePurchaseItem(partial: Partial<TransactionPurchase> = {}): TransactionPurchase {
  return { name: "商品", quantity: 1, category_id: null, unit_price_cents: null, ...partial };
}

describe("useTransactionModalState 购买项详情（issue #1884 / ADR-0138 决策 15）", () => {
  it("带购买项的 expense 行：同步落 purchases 详情意图（明细随行携带，无扩展读取、不经命令）", async () => {
    const modals = useTransactionModalState();
    const row = makeTransaction({ id: "txn-p1", purchases: [makePurchaseItem()] });
    await modals.open({ type: "detail", row });
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(modals.intent.value).toEqual({ type: "detail", row, detail: { kind: "purchases" } });
    expect(modals.seq.value).toBe(1);
  });

  it("带购买项且带订单号的行：购买项详情优先（清单面 + 订单区由详情面并陈，不落 order 面）", async () => {
    const modals = useTransactionModalState();
    const row = makeTransaction({
      id: "txn-p2",
      purchases: [makePurchaseItem()],
      source_order_no: "JD-9001",
    });
    await modals.open({ type: "detail", row });
    expect(modals.intent.value).toMatchObject({ type: "detail", detail: { kind: "purchases" } });
  });

  it("分解 + 购买项行：出资详情优先（购买项清单由出资详情面同层并陈，ADR-0138 决策 15 对称）", async () => {
    const modals = useTransactionModalState();
    const row = makeTransaction({
      id: "txn-p3",
      fundings: [{ account_id: "acc-1", amount_cents: 10000, label: null, derived: false }],
      purchases: [makePurchaseItem()],
    });
    await modals.open({ type: "detail", row });
    expect(modals.intent.value).toMatchObject({ type: "detail", detail: { kind: "funding" } });
  });
});

describe("useTransactionModalState 竞态守卫（last-open-wins）", () => {
  it("慢 A + 快 B：终态停在 B，A 的迟到明细被丢弃（不覆盖意图、不再递增序号）", async () => {
    const modals = useTransactionModalState();
    const rowA = makeTransaction({ id: "a1", kind: "buy" });
    const rowB = makeTransaction({ id: "b1", kind: "buy" });
    const tradeA = makeTrade({ symbol: "AAA" });
    const tradeB = makeTrade({ symbol: "BBB" });
    let resolveA!: (trade: TransactionTrade) => void;
    wireInvokeSeam({
      overrides: {
        get_transaction_trade: (args) => {
          if (args?.id === "a1") return new Promise<TransactionTrade>((r) => (resolveA = r));
          if (args?.id === "b1") return Promise.resolve(tradeB);
          return Promise.reject(new Error("unexpected invoke: get_transaction_trade"));
        },
      },
    });

    const openA = modals.open({ type: "edit", row: rowA });
    await modals.open({ type: "edit", row: rowB });
    expect(modals.intent.value).toEqual({ type: "edit", row: rowB, trade: tradeB });
    expect(modals.seq.value).toBe(1);

    resolveA(tradeA);
    await openA;
    await flushPromises();
    expect(modals.intent.value).toEqual({ type: "edit", row: rowB, trade: tradeB });
    expect(modals.seq.value).toBe(1);
  });

  it("慢 A 失败 + 快 B 成功：A 迟到的失败整体丢弃（不提示错误），终态仍是 B", async () => {
    const modals = useTransactionModalState();
    const rowA = makeTransaction({ id: "a1", kind: "buy" });
    const rowB = makeTransaction({ id: "b1", kind: "buy" });
    const tradeB = makeTrade();
    let rejectA!: (e: Error) => void;
    wireInvokeSeam({
      overrides: {
        get_transaction_trade: (args) => {
          if (args?.id === "a1")
            return new Promise<TransactionTrade>((_, reject) => (rejectA = reject));
          if (args?.id === "b1") return Promise.resolve(tradeB);
          return Promise.reject(new Error("unexpected invoke: get_transaction_trade"));
        },
      },
    });

    const openA = modals.open({ type: "edit", row: rowA });
    await modals.open({ type: "edit", row: rowB });
    rejectA(new Error("数据库不可用"));
    await openA;
    await flushPromises();
    expect(messageCalls()).toEqual([]);
    expect(modals.intent.value).toEqual({ type: "edit", row: rowB, trade: tradeB });
    expect(modals.seq.value).toBe(1);
  });

  it("先快后慢（慢 B 后完成）：仍以最后 open 的 B 胜出，非先到先得", async () => {
    const modals = useTransactionModalState();
    const rowA = makeTransaction({ id: "a1", kind: "buy" });
    const rowB = makeTransaction({ id: "b1", kind: "buy" });
    const tradeB = makeTrade({ symbol: "BBB" });
    let resolveB!: (trade: TransactionTrade) => void;
    wireInvokeSeam({
      overrides: {
        get_transaction_trade: (args) => {
          if (args?.id === "a1") return Promise.resolve(makeTrade({ symbol: "AAA" }));
          if (args?.id === "b1") return new Promise<TransactionTrade>((r) => (resolveB = r));
          return Promise.reject(new Error("unexpected invoke: get_transaction_trade"));
        },
      },
    });

    await modals.open({ type: "edit", row: rowA });
    expect(modals.intent.value).toMatchObject({ type: "edit", row: { id: "a1" } });
    const openB = modals.open({ type: "edit", row: rowB });
    expect(modals.intent.value).toEqual({
      type: "edit",
      row: rowA,
      trade: makeTrade({ symbol: "AAA" }),
    });

    resolveB(tradeB);
    await openB;
    await flushPromises();
    expect(modals.intent.value).toEqual({ type: "edit", row: rowB, trade: tradeB });
    expect(modals.seq.value).toBe(2);
  });

  it("取数在途时 close：迟到的成功不再重开弹窗（关闭是终态，清空后不被复活）", async () => {
    const modals = useTransactionModalState();
    const rowA = makeTransaction({ id: "a1", kind: "buy" });
    let resolveA!: (trade: TransactionTrade) => void;
    wireInvokeSeam({
      overrides: {
        get_transaction_trade: (args) =>
          args?.id === "a1"
            ? new Promise<TransactionTrade>((r) => (resolveA = r))
            : Promise.reject(new Error("unexpected invoke: get_transaction_trade")),
      },
    });

    const openA = modals.open({ type: "edit", row: rowA });
    modals.close();
    resolveA(makeTrade());
    await openA;
    await flushPromises();
    expect(modals.intent.value).toBeNull();
    expect(modals.seq.value).toBe(0);
  });

  it("同步意图不参与竞态：编辑取数在途时开同步意图即时生效，编辑迟到结果仍被丢弃", async () => {
    const modals = useTransactionModalState();
    const rowA = makeTransaction({ id: "a1", kind: "buy" });
    const rowR = makeTransaction({ id: "r1", kind: "expense" });
    let resolveA!: (trade: TransactionTrade) => void;
    wireInvokeSeam({
      overrides: {
        get_transaction_trade: (args) =>
          args?.id === "a1"
            ? new Promise<TransactionTrade>((r) => (resolveA = r))
            : Promise.reject(new Error("unexpected invoke: get_transaction_trade")),
      },
    });

    const openA = modals.open({ type: "edit", row: rowA });
    await modals.open({ type: "refund", row: rowR });
    expect(modals.intent.value!.type).toBe("refund");
    resolveA(makeTrade());
    await openA;
    await flushPromises();
    expect(modals.intent.value!.type).toBe("refund");
    expect(modals.seq.value).toBe(1);
  });
});

describe("useTransactionModalState create preset（#2565）", () => {
  it("open create 携 preset：落地意图携带 preset 原值，序号递增", async () => {
    const modals = useTransactionModalState();
    await modals.open({ type: "create", kind: "expense", preset: { accountId: "acc-9" } });
    expect(modals.intent.value).toEqual({
      type: "create",
      kind: "expense",
      duplicateRow: null,
      preset: { accountId: "acc-9" },
    });
    expect(modals.seq.value).toBe(1);
  });

  it("open create 还款形态 preset：kind=transfer 与 toAccountId 同落意图", async () => {
    const modals = useTransactionModalState();
    await modals.open({ type: "create", kind: "transfer", preset: { toAccountId: "card-1" } });
    expect(modals.intent.value).toEqual({
      type: "create",
      kind: "transfer",
      duplicateRow: null,
      preset: { toAccountId: "card-1" },
    });
  });

  it("无 preset 开窗：落地意图无 preset 字段（缺省与既有形态逐字一致）", async () => {
    const modals = useTransactionModalState();
    await modals.open({ type: "create", kind: "expense" });
    expect(modals.intent.value).toEqual({ type: "create", kind: "expense", duplicateRow: null });
    if (modals.intent.value?.type === "create") {
      expect(modals.intent.value.preset).toBeUndefined();
    }
  });

  it("updateCreateKind 清空 preset 与 duplicateRow，序号不变", async () => {
    const modals = useTransactionModalState();
    const row = makeTransaction({ id: "txn-dup" });
    await modals.open({
      type: "create",
      kind: "expense",
      duplicateRow: row,
      preset: { accountId: "acc-9" },
    });
    modals.updateCreateKind("transfer");
    expect(modals.intent.value).toEqual({ type: "create", kind: "transfer", duplicateRow: null });
    if (modals.intent.value?.type === "create") {
      expect(modals.intent.value.preset).toBeUndefined();
    }
    expect(modals.seq.value).toBe(1);
  });
});

describe("useTransactionModalState updateCreateKind（弹窗内切换类型，#2501）", () => {
  it("create 中切换 kind：意图 kind 同步更新、序号不变（表单不经 seq 重建）、duplicateRow 清除", async () => {
    const modals = useTransactionModalState();
    const row = makeTransaction({ id: "txn-dup" });
    await modals.open({ type: "create", kind: "expense", duplicateRow: row });
    modals.updateCreateKind("income");
    expect(modals.intent.value).toEqual({ type: "create", kind: "income", duplicateRow: null });
    expect(modals.seq.value).toBe(1);
  });

  it("同 kind 再切换：意图对象不变、序号不变", async () => {
    const modals = useTransactionModalState();
    await modals.open({ type: "create", kind: "expense" });
    const before = modals.intent.value;
    modals.updateCreateKind("expense");
    expect(modals.intent.value).toBe(before);
    expect(modals.seq.value).toBe(1);
  });

  it("非 create 意图或未开窗：updateCreateKind 为 no-op", async () => {
    const modals = useTransactionModalState();
    modals.updateCreateKind("income");
    expect(modals.intent.value).toBeNull();
    const row = makeTransaction({ id: "txn-1" });
    await modals.open({ type: "refund", row });
    modals.updateCreateKind("income");
    expect(modals.intent.value).toEqual({ type: "refund", row });
    expect(modals.seq.value).toBe(1);
  });
});

describe("useTransactionModalState 关闭", () => {
  it("close：意图清回 null 终态；序号保持（关闭不递增）", async () => {
    const modals = useTransactionModalState();
    await modals.open({ type: "create", kind: "expense" });
    modals.close();
    expect(modals.intent.value).toBeNull();
    expect(modals.seq.value).toBe(1);
  });

  it("关闭后可重开：意图流转正常、序号继续递增", async () => {
    const modals = useTransactionModalState();
    await modals.open({ type: "create", kind: "expense" });
    modals.close();
    const row = makeTransaction({ id: "txn-1" });
    await modals.open({ type: "refund", row });
    expect(modals.intent.value).toEqual({ type: "refund", row });
    expect(modals.seq.value).toBe(2);
  });

  it("未开启时 close 幂等：意图保持 null", () => {
    const modals = useTransactionModalState();
    modals.close();
    expect(modals.intent.value).toBeNull();
  });
});

describe("useTransactionModalState 工厂形态", () => {
  it("每次调用返回独立实例：意图与序号互不串扰", async () => {
    const first = useTransactionModalState();
    const second = useTransactionModalState();
    await first.open({ type: "create", kind: "expense" });
    expect(first.intent.value).toEqual({ type: "create", kind: "expense", duplicateRow: null });
    expect(first.seq.value).toBe(1);
    expect(second.intent.value).toBeNull();
    expect(second.seq.value).toBe(0);
    second.close();
    expect(first.intent.value).not.toBeNull();
  });
});
