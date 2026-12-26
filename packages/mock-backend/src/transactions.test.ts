import { beforeEach, describe, expect, it } from "vitest";
import { installMockBackend } from "./index";
import { cmpCodepoint } from "./state";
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

interface SearchResult {
  items: Array<{ id: string }>;
  total: number;
  summary: {
    income_net_cents: number;
    expense_net_cents: number;
    transfer_cents: number;
    buy_cents: number;
    sell_cents: number;
  };
}

async function search(args: Record<string, unknown>): Promise<SearchResult> {
  return invoke<SearchResult>("search_transactions", {
    query: "",
    page: 1,
    pageSize: 20,
    amountMinCents: null,
    amountMaxCents: null,
    dateFrom: null,
    dateTo: null,
    ...args,
  });
}

async function createTxn(input: Record<string, unknown>): Promise<string> {
  return invoke<string>("create_transaction", {
    input: {
      kind: "expense",
      currency_code: "CNY",
      account_id: "mock-acc-cash",
      ...input,
    },
  });
}

describe("交易搜索：search_transactions（关键字 + 筛选 AND 组合，服务端分页）", () => {
  it("商户名关键字命中该商户的自建交易（date 倒序）", async () => {
    const first = await createTxn({
      amount_cents: 1_100,
      date: "2026-02-03",
      merchant_name: "自建搜商户甲",
      note: "自建备注一",
    });
    const second = await createTxn({
      amount_cents: 2_200,
      date: "2026-02-04",
      merchant_name: "自建搜商户甲",
      note: "自建备注二",
    });
    await createTxn({
      amount_cents: 3_300,
      date: "2026-02-05",
      merchant_name: "自建搜商户乙",
      note: "自建备注一",
    });

    const result = await search({ query: "自建搜商户甲" });
    expect(result.items.map((t) => t.id)).toEqual([second, first]);
    expect(result.total).toBe(2);
  });

  it("备注子串关键字命中、商户名与备注多词 AND 组合只留同带两词的行", async () => {
    const both = await createTxn({
      amount_cents: 1_100,
      date: "2026-02-03",
      merchant_name: "自建搜商户甲",
      note: "自建午餐甲",
    });
    await createTxn({
      amount_cents: 2_200,
      date: "2026-02-04",
      merchant_name: "自建搜商户甲",
      note: "自建晚餐",
    });
    const noteOnly = await createTxn({
      amount_cents: 3_300,
      date: "2026-02-05",
      merchant_name: "自建搜商户乙",
      note: "自建午餐乙",
    });

    const byNote = await search({ query: "自建午餐" });
    expect(byNote.items.map((t) => t.id)).toEqual([noteOnly, both]);

    const bothWords = await search({ query: "自建搜商户甲 自建午餐" });
    expect(bothWords.items.map((t) => t.id)).toEqual([both]);
    expect(bothWords.total).toBe(1);
  });

  it("空关键字 + 无筛选维持空结果（既有语义）", async () => {
    await expect(search({ query: "" })).resolves.toEqual({
      items: [],
      total: 0,
      summary: {
        income_net_cents: 0,
        expense_net_cents: 0,
        transfer_cents: 0,
        buy_cents: 0,
        sell_cents: 0,
      },
    });
  });

  it("金额区间仅筛选路径（无关键字）：日期窗内只命中区间内自建行", async () => {
    await createTxn({ amount_cents: 1_000, date: "2026-02-03", note: "金额探针小" });
    const mid = await createTxn({
      amount_cents: 5_000,
      date: "2026-02-04",
      note: "金额探针中",
    });
    await createTxn({ amount_cents: 20_000, date: "2026-02-05", note: "金额探针大" });

    const result = await search({
      query: "",
      amountMinCents: 2_000,
      amountMaxCents: 10_000,
      dateFrom: "2026-02-01",
      dateTo: "2026-02-28",
    });
    expect(result.items.map((t) => t.id)).toEqual([mid]);
    expect(result.total).toBe(1);
  });

  it("关键字与日期区间 AND：含边界命中、收到前一日即空", async () => {
    const id = await createTxn({
      amount_cents: 1_100,
      date: "2026-02-08",
      merchant_name: "自建日期商户",
      note: "日期探针",
    });

    const hit = await search({
      query: "自建日期商户",
      dateFrom: "2026-02-01",
      dateTo: "2026-02-08",
    });
    expect(hit.items.map((t) => t.id)).toEqual([id]);

    const miss = await search({
      query: "自建日期商户",
      dateFrom: "2026-02-01",
      dateTo: "2026-02-07",
    });
    expect(miss.total).toBe(0);
  });

  it("服务端分页：自建五笔 pageSize=2 翻页 total 恒为全集且三页不重", async () => {
    const ids: string[] = [];
    for (let day = 1; day <= 5; day += 1) {
      ids.push(
        await createTxn({
          amount_cents: 1_000 + day,
          date: `2026-02-0${day}`,
          note: "分页探针词",
        }),
      );
    }

    const page1 = await search({ query: "分页探针词", page: 1, pageSize: 2 });
    expect(page1.total).toBe(5);
    expect(page1.items).toHaveLength(2);

    const page2 = await search({ query: "分页探针词", page: 2, pageSize: 2 });
    expect(page2.total).toBe(5);
    expect(page2.items).toHaveLength(2);

    const page3 = await search({ query: "分页探针词", page: 3, pageSize: 2 });
    expect(page3.total).toBe(5);
    expect(page3.items).toHaveLength(1);

    const union = [...page1.items, ...page2.items, ...page3.items].map((t) => t.id);
    expect(new Set(union)).toEqual(new Set(ids));
    expect(page1.items[0]?.id).toBe(ids[4]);
    const expectedExpenseNet = 1001 + 1002 + 1003 + 1004 + 1005;
    expect(page1.summary.expense_net_cents).toBe(expectedExpenseNet);
    expect(page2.summary.expense_net_cents).toBe(expectedExpenseNet);
    expect(page3.summary.expense_net_cents).toBe(expectedExpenseNet);
  });

  it("分类名、转入账户名与汇总口径同步（issue #2323）", async () => {
    const parentId = await invoke<string>("create_category", {
      input: { name: "搜索父分类", kind: "expense" },
    });
    const childId = await invoke<string>("create_category", {
      input: { name: "搜索子分类", kind: "expense", parent_id: parentId },
    });
    const txCat = await createTxn({
      amount_cents: 2_500,
      date: "2026-02-10",
      category_id: childId,
      note: "子分类消费",
    });
    const txTr = await invoke<string>("create_transaction", {
      input: {
        kind: "transfer",
        amount_cents: 4_000,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        to_account_id: "mock-acc-bank",
        date: "2026-02-11",
        note: "搜索转入探针",
      },
    });
    const byRoot = await search({ query: "搜索父分类" });
    expect(byRoot.items.map((t) => t.id)).toEqual([txCat]);
    expect(byRoot.summary.expense_net_cents).toBe(2_500);

    const byToAcc = await search({ query: "搜索转入探针 工资卡" });
    expect(byToAcc.items.map((t) => t.id)).toEqual([txTr]);
    expect(byToAcc.summary.transfer_cents).toBe(4_000);
    expect(byToAcc.summary.expense_net_cents).toBe(0);
  });

  it("软删商户名仍可搜（自建商户软删后历史交易仍命中）", async () => {
    const merchantId = await invoke<string>("create_merchant", {
      input: { name: "待删搜商户" },
    });
    const id = await createTxn({
      amount_cents: 3_300,
      date: "2026-02-20",
      merchant_id: merchantId,
    });
    await invoke<void>("delete_merchant", { id: merchantId });

    const result = await search({ query: "待删搜商户" });
    expect(result.total).toBe(1);
    expect(result.items.map((t) => t.id)).toEqual([id]);
  });

  it("读命令不发 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    await search({ query: "自建搜商户甲" });
    expect(changed()).toBe(0);
  });
});

describe("批量创建：create_transactions（逐笔记内存，ledger:changed 只发一次）", () => {
  it("两笔批量落内存：逐条结果带回 id，list_transactions total +2，恰发一次 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    const before = await invoke<{ total: number }>("list_transactions");

    const results = await invoke<
      Array<{ success: boolean; duplicate: boolean; id: string | null; error: string | null }>
    >("create_transactions", {
      inputs: [
        {
          kind: "expense",
          amount_cents: 5_600,
          currency_code: "CNY",
          account_id: "mock-acc-cash",
          category_id: "mock-cat-transport",
          date: "2026-03-01",
        },
        {
          kind: "income",
          amount_cents: 8_800,
          currency_code: "CNY",
          account_id: "mock-acc-bank",
          date: "2026-03-02",
        },
      ],
    });

    expect(results).toHaveLength(2);
    for (const r of results) {
      expect(r.success).toBe(true);
      expect(r.duplicate).toBe(false);
      expect(r.id).toBeTruthy();
      expect(r.error).toBeNull();
    }

    const list = await invoke<{ total: number }>("list_transactions");
    expect(list.total).toBe(before.total + 2);
    expect(changed()).toBe(1);
  });

  it("批量内商户即建随批一次信号：merchant_name 未命中即建、不重复建", async () => {
    const changed = captureLedgerChanged();
    await invoke("create_transactions", {
      inputs: [
        {
          kind: "expense",
          amount_cents: 1_000,
          currency_code: "CNY",
          account_id: "mock-acc-cash",
          date: "2026-03-03",
          merchant_name: "批发商户",
        },
        {
          kind: "expense",
          amount_cents: 2_000,
          currency_code: "CNY",
          account_id: "mock-acc-cash",
          date: "2026-03-04",
          merchant_name: "批发商户",
        },
      ],
    });
    const merchants = await invoke<Array<{ name: string }>>("list_merchants");
    expect(merchants.filter((m) => m.name === "批发商户")).toHaveLength(1);
    expect(changed()).toBe(1);
  });
});

describe("订单汇总：get_transaction_order_summary（同单行集只读投影）", () => {
  it("自建同单两行：直和 / 唯一币种 / 逐账户出资构成 / 明细日期升序", async () => {
    const first = await createTxn({
      amount_cents: 8_800,
      account_id: "mock-acc-ewallet",
      date: "2026-01-09",
      source_order_no: "SO-SELF-1",
    });
    const second = await createTxn({
      amount_cents: 1_200,
      account_id: "mock-acc-cash",
      date: "2026-01-10",
      source_order_no: "SO-SELF-1",
    });

    const summary = await invoke<{
      source_order_no: string;
      row_count: number;
      total_amount_cents: number;
      currency_code: string | null;
      accounts: Array<{ account_id: string; amount_cents: number }>;
      items: Array<{ id: string }>;
    }>("get_transaction_order_summary", { sourceOrderNo: "SO-SELF-1" });
    expect(summary.source_order_no).toBe("SO-SELF-1");
    expect(summary.row_count).toBe(2);
    expect(summary.total_amount_cents).toBe(10_000);
    expect(summary.currency_code).toBe("CNY");
    expect([...summary.accounts].sort((a, b) => cmpCodepoint(a.account_id, b.account_id))).toEqual([
      { account_id: "mock-acc-cash", amount_cents: 1_200 },
      { account_id: "mock-acc-ewallet", amount_cents: 8_800 },
    ]);
    expect(summary.items.map((t) => t.id)).toEqual([first, second]);
  });

  it("不存在订单号：零行汇总不报错（空态渲染契约）", async () => {
    await expect(
      invoke("get_transaction_order_summary", { sourceOrderNo: "SO-NONE" }),
    ).resolves.toEqual({
      source_order_no: "SO-NONE",
      row_count: 0,
      total_amount_cents: 0,
      currency_code: null,
      accounts: [],
      items: [],
    });
  });

  it("混合币种订单 currency_code 为 null（不静默混算）", async () => {
    await createTxn({
      amount_cents: 1_000,
      account_id: "mock-acc-cash",
      date: "2026-01-09",
      source_order_no: "SO-SELF-MIX",
    });
    await createTxn({
      amount_cents: 500,
      currency_code: "USD",
      date: "2026-01-10",
      source_order_no: "SO-SELF-MIX",
    });
    const summary = await invoke<{
      currency_code: string | null;
      total_amount_cents: number;
      row_count: number;
    }>("get_transaction_order_summary", { sourceOrderNo: "SO-SELF-MIX" });
    expect(summary.currency_code).toBeNull();
    expect(summary.row_count).toBe(2);
    expect(summary.total_amount_cents).toBe(1_500);
  });

  it("分解行逐出资项计入、同账户合并（ADR-0138 出资构成口径）", async () => {
    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 900,
        currency_code: "CNY",
        date: "2026-01-10",
        source_order_no: "SO-99",
        funding: [
          { account_id: "mock-acc-cash", amount_cents: 500, label: "定金" },
          { account_id: "mock-acc-bank", amount_cents: 400 },
        ],
      },
    });
    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 200,
        currency_code: "CNY",
        account_id: "mock-acc-bank",
        date: "2026-01-11",
        source_order_no: "SO-99",
      },
    });
    const summary = await invoke<{
      accounts: Array<{ account_id: string; amount_cents: number }>;
      total_amount_cents: number;
    }>("get_transaction_order_summary", { sourceOrderNo: "SO-99" });
    expect(summary.accounts).toEqual([
      { account_id: "mock-acc-cash", amount_cents: 500 },
      { account_id: "mock-acc-bank", amount_cents: 600 },
    ]);
    expect(summary.total_amount_cents).toBe(1_100);
  });

  it("软删行不进订单汇总（行集与聚合同口径）", async () => {
    await createTxn({
      amount_cents: 8_800,
      account_id: "mock-acc-ewallet",
      date: "2026-01-09",
      source_order_no: "SO-SELF-DEL",
    });
    const second = await createTxn({
      amount_cents: 1_200,
      account_id: "mock-acc-cash",
      date: "2026-01-10",
      source_order_no: "SO-SELF-DEL",
    });
    await invoke<void>("delete_transaction", { id: second });

    const summary = await invoke<{
      row_count: number;
      total_amount_cents: number;
      accounts: unknown[];
    }>("get_transaction_order_summary", { sourceOrderNo: "SO-SELF-DEL" });
    expect(summary.row_count).toBe(1);
    expect(summary.total_amount_cents).toBe(8_800);
    expect(summary.accounts).toEqual([{ account_id: "mock-acc-ewallet", amount_cents: 8_800 }]);
  });

  it("读命令不发 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    await invoke("get_transaction_order_summary", { sourceOrderNo: "SO-NONE" });
    expect(changed()).toBe(0);
  });
});

describe("按 id 取单条交易：get_transaction（#2574 深链取数）", () => {
  it("合法 id 返回整行（含 fundings/purchases 原样），不存在 id 抛错，读命令不发信号", async () => {
    const id = await createTxn({
      amount_cents: 6_600,
      date: "2026-02-11",
      note: "深链取数交易",
      merchant_name: "深链商户",
    });
    const changed = captureLedgerChanged();
    const row = await invoke<{
      id: string;
      kind: string;
      amount_cents: number;
      note: string | null;
      fundings: unknown[];
      purchases: unknown[];
    }>("get_transaction", { id });
    expect(row).toMatchObject({
      id,
      kind: "expense",
      amount_cents: 6_600,
      note: "深链取数交易",
    });
    expect(Array.isArray(row.fundings)).toBe(true);
    expect(Array.isArray(row.purchases)).toBe(true);
    expect(changed()).toBe(0);

    await expect(invoke("get_transaction", { id: "mock-txn-none" })).rejects.toThrow(/交易不存在/);
    expect(changed()).toBe(0);
  });
});

describe("列表过滤：refund_of_transaction_id", () => {
  it("按原支出 ID 精确过滤关联退款，忽略软删行，与其他维度 AND 组合", async () => {
    const expA = await createTxn({ amount_cents: 10_000, date: "2026-06-01" });
    const expB = await createTxn({ amount_cents: 5_000, date: "2026-06-02" });
    const refA1 = await invoke<string>("create_transaction", {
      input: {
        kind: "refund",
        amount_cents: 2_000,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        refund_of_transaction_id: expA,
        date: "2026-06-03",
      },
    });
    const refA2 = await invoke<string>("create_transaction", {
      input: {
        kind: "refund",
        amount_cents: 1_500,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        refund_of_transaction_id: expA,
        date: "2026-06-04",
      },
    });
    const refDel = await invoke<string>("create_transaction", {
      input: {
        kind: "refund",
        amount_cents: 500,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        refund_of_transaction_id: expA,
        date: "2026-06-05",
      },
    });
    await invoke("delete_transaction", { id: refDel });
    await invoke<string>("create_transaction", {
      input: {
        kind: "refund",
        amount_cents: 1_000,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        refund_of_transaction_id: expB,
        date: "2026-06-06",
      },
    });

    const res = await invoke<{ items: Array<{ id: string }>; total: number }>("list_transactions", {
      filter: { refund_of_transaction_id: expA, kinds: ["refund"] },
    });
    expect(res.total).toBe(2);
    expect(res.items.map((t) => t.id)).toEqual([refA2, refA1]);
  });
});
