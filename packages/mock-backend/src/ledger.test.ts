import { beforeEach, describe, expect, it, vi } from "vitest";
import { installMockBackend } from "./index";
import { invoke } from "./tauri/core";
import { emitMockEvent, listen } from "./tauri/event";
import type { Transaction, TransactionListResult } from "@ledger/types";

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

async function allTransactions(): Promise<Transaction[]> {
  const result = await invoke<TransactionListResult>("list_transactions");
  return result.items;
}

async function balanceOf(accountId: string): Promise<number> {
  const balances =
    await invoke<Array<{ account: { id: string }; balance_cents: number }>>(
      "list_account_balances",
    );
  return balances.find((b) => b.account.id === accountId)?.balance_cents ?? 0;
}

describe("启动门替身（ADR-0143 决策 6）", () => {
  it("get_boot_status 答「已解锁」，主界面直接挂载", async () => {
    await expect(invoke("get_boot_status")).resolves.toEqual({
      phase: "ready",
      error_code: null,
    });
  });
});

describe("参考数据读：五字典夹具投影", () => {
  it("list_currencies / list_accounts 返回夹具种子", async () => {
    const currencies = await invoke<Array<{ code: string }>>("list_currencies");
    expect(currencies.map((c) => c.code)).toContain("CNY");

    const accounts = await invoke<Array<{ id: string; type: string }>>("list_accounts");
    expect(accounts.map((a) => a.id)).toContain("mock-acc-cash");
  });

  it("includeDeleted 缺省过滤软删行，true 返回含删全量（历史引用口径）", async () => {
    const id = await invoke<string>("create_category", {
      input: { name: "待删分类投影", kind: "expense" },
    });
    await invoke<void>("delete_category", { id });

    const active = await invoke<Array<{ id: string }>>("list_categories");
    expect(active.map((c) => c.id)).not.toContain(id);

    const all = await invoke<Array<{ id: string; is_deleted: boolean }>>("list_categories", {
      includeDeleted: true,
    });
    expect(all.filter((c) => c.id === id).map((c) => c.is_deleted)).toEqual([true]);
  });
});

describe("参考数据写：改内存 + ledger:changed 必发", () => {
  it("create_category 落内存，list 反映；写后恰发一次失效信号", async () => {
    const changed = captureLedgerChanged();

    const id = await invoke<string>("create_category", {
      input: { name: "测试分类", kind: "expense" },
    });

    const all = await invoke<Array<{ id: string; name: string }>>("list_categories", {
      includeDeleted: true,
    });
    expect(all.find((c) => c.id === id)?.name).toBe("测试分类");
    expect(changed()).toBe(1);
  });

  it("delete_category 软删：在用列表不可见，含删全量 is_deleted 翻转", async () => {
    const id = await invoke<string>("create_category", {
      input: { name: "待删分类", kind: "income" },
    });
    await invoke<void>("delete_category", { id });

    const active = await invoke<Array<{ id: string }>>("list_categories");
    expect(active.map((c) => c.id)).not.toContain(id);
    const all = await invoke<Array<{ id: string; is_deleted: boolean }>>("list_categories", {
      includeDeleted: true,
    });
    expect(all.find((c) => c.id === id)?.is_deleted).toBe(true);
  });

  it("update_merchant 改名后 list 反映", async () => {
    const id = await invoke<string>("create_merchant", { input: { name: "旧名" } });
    await invoke<void>("update_merchant", { id, input: { name: "新名" } });

    const all = await invoke<Array<{ id: string; name: string }>>("list_merchants");
    expect(all.find((m) => m.id === id)?.name).toBe("新名");
  });

  it("create_account 落内存并投影余额（期初口径）", async () => {
    const changed = captureLedgerChanged();

    const id = await invoke<string>("create_account", {
      input: { name: "新钱包", type: "cash", currency_code: "CNY", initial_balance_cents: 9_900 },
    });

    const balances =
      await invoke<Array<{ account: { id: string }; balance_cents: number }>>(
        "list_account_balances",
      );
    expect(balances.find((b) => b.account.id === id)?.balance_cents).toBe(9_900);
    expect(changed()).toBe(1);
  });

  it("archive_account / unarchive_account 翻转归档标志", async () => {
    await invoke<void>("archive_account", { id: "mock-acc-cash" });
    let row = (await invoke<Array<{ id: string; is_archived: boolean }>>("list_accounts")).find(
      (a) => a.id === "mock-acc-cash",
    );
    expect(row?.is_archived).toBe(true);

    await invoke<void>("unarchive_account", { id: "mock-acc-cash" });
    row = (await invoke<Array<{ id: string; is_archived: boolean }>>("list_accounts")).find(
      (a) => a.id === "mock-acc-cash",
    );
    expect(row?.is_archived).toBe(false);
  });
});

describe("交易读写闭环（ADR-0143 决策 2）", () => {
  it("create_transaction 落内存，list_transactions 反映（date 倒序置顶）", async () => {
    const changed = captureLedgerChanged();

    const id = await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 3_300,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        category_id: "mock-cat-food",
        date: "2027-01-01",
        note: "晚餐",
      },
    });

    const items = await allTransactions();
    expect(items[0]?.id).toBe(id);
    expect(items[0]?.amount_cents).toBe(3_300);
    expect(changed()).toBe(1);
  });

  it("create_transaction 携 merchant_name 未命中即建商户，下次按名命中复用", async () => {
    const id = await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 1_000,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        date: "2026-02-02",
        merchant_name: "全新商户",
      },
    });

    const merchants = await invoke<Array<{ id: string; name: string }>>("list_merchants");
    const created = merchants.find((m) => m.name === "全新商户");
    expect(created).toBeDefined();
    expect((await allTransactions()).find((t) => t.id === id)?.merchant_id).toBe(created?.id);

    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 2_000,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        date: "2026-02-03",
        merchant_name: "全新商户",
      },
    });
    const again = await invoke<Array<{ id: string; name: string }>>("list_merchants");
    expect(again.filter((m) => m.name === "全新商户")).toHaveLength(1);
  });

  it("update_transaction 全字段替换，id 与 created_at 保持", async () => {
    const id = await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 1_000,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        date: "2026-02-01",
        note: "原备注",
      },
    });
    const before = (await allTransactions()).find((t) => t.id === id);
    await invoke<void>("update_transaction", {
      id,
      input: {
        kind: "expense",
        amount_cents: 9_999,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        date: "2026-01-05",
        note: "改过",
      },
    });

    const after = (await allTransactions()).find((t) => t.id === id);
    expect(after?.amount_cents).toBe(9_999);
    expect(after?.note).toBe("改过");
    expect(after?.created_at).toBe(before?.created_at);
  });

  it("delete_transaction 软删后列表不再返回，total 同步收窄", async () => {
    const id = await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 1_000,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        date: "2026-02-01",
      },
    });
    const before = await invoke<TransactionListResult>("list_transactions");
    await invoke<void>("delete_transaction", { id });

    const after = await invoke<TransactionListResult>("list_transactions");
    expect(after.items.map((t) => t.id)).not.toContain(id);
    expect(after.total).toBe(before.total - 1);
  });

  it("delete_transactions 批量软删，含任一缺失 id 时全成全败", async () => {
    const first = await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 1_000,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        date: "2026-02-02",
      },
    });
    const second = await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 2_000,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        date: "2026-02-03",
      },
    });

    await expect(
      invoke<void>("delete_transactions", { ids: [first, "不存在的id"] }),
    ).rejects.toThrow();
    const afterFail = await invoke<TransactionListResult>("list_transactions");
    expect(afterFail.items.map((t) => t.id)).toContain(first);

    await invoke<void>("delete_transactions", { ids: [first, second, first] });
    const after = await invoke<TransactionListResult>("list_transactions");
    expect(after.items.map((t) => t.id)).not.toContain(first);
    expect(after.items.map((t) => t.id)).not.toContain(second);
  });

  it("list_transactions 过滤：kinds 集合、日期区间、涉及账户、未分类仅选", async () => {
    const transferId = await invoke<string>("create_transaction", {
      input: {
        kind: "transfer",
        amount_cents: 7_700,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        to_account_id: "mock-acc-bank",
        date: "2026-02-06",
      },
    });
    const expenseId = await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 1_100,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        date: "2026-02-07",
      },
    });

    const onlyTransfer = await invoke<TransactionListResult>("list_transactions", {
      filter: { kinds: ["transfer"], from: "2026-02-01", to: "2026-02-28" },
    });
    expect(onlyTransfer.items.map((t) => t.id)).toContain(transferId);
    expect(onlyTransfer.items.every((t) => t.kind === "transfer")).toBe(true);

    const dateHit = await invoke<TransactionListResult>("list_transactions", {
      filter: { from: "2026-02-06", to: "2026-02-06" },
    });
    expect(dateHit.items.map((t) => t.id)).toEqual([transferId]);

    const involvingBank = await invoke<TransactionListResult>("list_transactions", {
      filter: { involving_account_id: "mock-acc-bank", from: "2026-02-01", to: "2026-02-28" },
    });
    expect(involvingBank.items.map((t) => t.id)).toContain(transferId);
    expect(
      involvingBank.items.every(
        (t) =>
          t.account_id === "mock-acc-bank" ||
          t.to_account_id === "mock-acc-bank" ||
          t.funding_account_id === "mock-acc-bank",
      ),
    ).toBe(true);

    const uncategorized = await invoke<TransactionListResult>("list_transactions", {
      filter: { uncategorized_only: true, from: "2026-02-01", to: "2026-02-28" },
    });
    expect(uncategorized.items.map((t) => t.id)).toContain(expenseId);
    expect(uncategorized.items.every((t) => t.category_id === null)).toBe(true);
  });

  it("list_transactions 分页：items 切片 + total 恒为过滤全集", async () => {
    const full = await invoke<TransactionListResult>("list_transactions");
    const page1 = await invoke<TransactionListResult>("list_transactions", {
      filter: { page: 1, page_size: 2 },
    });
    expect(page1.items).toHaveLength(2);
    expect(page1.total).toBe(full.total);
    expect(page1.summary).toEqual(full.summary);
    expect(page1.items[0]?.id).toBe(full.items[0]?.id);

    const page2 = await invoke<TransactionListResult>("list_transactions", {
      filter: { page: 2, page_size: 2 },
    });
    expect(page2.items).toHaveLength(2);
    expect(page2.total).toBe(full.total);
    expect(page2.summary).toEqual(full.summary);
    expect(page2.items.map((t) => t.id)).not.toContain(page1.items[0]?.id);
    expect(page2.items.map((t) => t.id)).not.toContain(page1.items[1]?.id);
  });

  it("hide_investment_related 排除任一端为投资账户的行", async () => {
    const before = await invoke<TransactionListResult>("list_transactions", {
      filter: { hide_investment_related: true },
    });
    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 5_000,
        currency_code: "CNY",
        account_id: "mock-acc-invest",
        date: "2026-02-04",
      },
    });

    const hidden = await invoke<TransactionListResult>("list_transactions", {
      filter: { hide_investment_related: true },
    });
    expect(
      hidden.items.every(
        (t) =>
          t.account_id !== "mock-acc-invest" &&
          t.to_account_id !== "mock-acc-invest" &&
          t.funding_account_id !== "mock-acc-invest",
      ),
    ).toBe(true);
    expect(hidden.total).toBe(before.total);
    expect(hidden.summary).toEqual(before.summary);
  });

  it("list_account_balances = 期初 + 流水直和（记一笔后余额反映）", async () => {
    const cashBefore = await balanceOf("mock-acc-cash");

    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 1_234,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        date: "2026-02-05",
      },
    });

    expect(await balanceOf("mock-acc-cash")).toBe(cashBefore - 1_234);
  });
});

describe("余额校准：adjust_account_balance（黑洞转账，ADR-0026）", () => {
  it("调高：落黑洞→账户转账，余额到目标，恰发一次 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    const before = await balanceOf("mock-acc-cash");
    const target = before + 11_200;

    const txId = await invoke<string>("adjust_account_balance", {
      id: "mock-acc-cash",
      input: { target_balance_cents: target, date: "2026-01-30" },
    });

    expect(txId).toBeTruthy();
    expect(await balanceOf("mock-acc-cash")).toBe(target);

    const list = await invoke<TransactionListResult>("list_transactions");
    const row = list.items.find((t) => t.id === txId);
    expect(row).toMatchObject({
      kind: "transfer",
      amount_cents: 11_200,
      account_id: expect.any(String),
      to_account_id: "mock-acc-cash",
      note: "余额调整",
      date: "2026-01-30",
    });
    expect(changed()).toBe(1);
  });

  it("调低：账户→黑洞方向，差额绝对值入账", async () => {
    const before = await balanceOf("mock-acc-bank");
    const target = before - 100_000;
    const txId = await invoke<string>("adjust_account_balance", {
      id: "mock-acc-bank",
      input: { target_balance_cents: target, date: "2026-01-30" },
    });

    const list = await invoke<TransactionListResult>("list_transactions");
    expect(list.items.find((t) => t.id === txId)).toMatchObject({
      kind: "transfer",
      amount_cents: 100_000,
      account_id: "mock-acc-bank",
      to_account_id: expect.any(String),
    });
    expect(await balanceOf("mock-acc-bank")).toBe(target);
  });

  it("黑洞账户按币种即建且复用：两次校准的转账行引用同一黑洞账户", async () => {
    const first = await invoke<string>("adjust_account_balance", {
      id: "mock-acc-cash",
      input: {
        target_balance_cents: (await balanceOf("mock-acc-cash")) + 1_000,
        date: "2026-01-30",
      },
    });
    const second = await invoke<string>("adjust_account_balance", {
      id: "mock-acc-bank",
      input: {
        target_balance_cents: (await balanceOf("mock-acc-bank")) - 1_000,
        date: "2026-01-30",
      },
    });

    const list =
      await invoke<Array<{ id: string; account_id: string | null; to_account_id: string | null }>>(
        "list_transactions",
      );
    const firstRow = list.items.find((t) => t.id === first);
    const secondRow = list.items.find((t) => t.id === second);
    const firstHole = firstRow?.account_id;
    const secondHole = secondRow?.to_account_id;
    expect(firstHole).toBeTruthy();
    expect(secondHole).toBe(firstHole);
  });

  it("隐藏账户不进账户面：校准即建黑洞后 list_accounts / list_account_balances 均不含它", async () => {
    await invoke<string>("adjust_account_balance", {
      id: "mock-acc-cash",
      input: {
        target_balance_cents: (await balanceOf("mock-acc-cash")) + 1_000,
        date: "2026-01-30",
      },
    });

    const accounts = await invoke<Array<{ id: string; name: string }>>("list_accounts");
    expect(accounts.filter((a) => a.name === "无(CNY)")).toHaveLength(0);

    const balances = await invoke<Array<{ account: { name: string } }>>("list_account_balances");
    expect(balances.filter((b) => b.account.name === "无(CNY)")).toHaveLength(0);
  });

  it("目标等于当前余额报错（不落零额转账）", async () => {
    await expect(
      invoke<string>("adjust_account_balance", {
        id: "mock-acc-cash",
        input: { target_balance_cents: await balanceOf("mock-acc-cash"), date: "2026-01-30" },
      }),
    ).rejects.toThrow(/无需调整/);
  });

  it("不存在的账户以存在性校验拒绝", async () => {
    await expect(
      invoke<string>("adjust_account_balance", {
        id: "mock-acc-none",
        input: { target_balance_cents: 1, date: "2026-01-30" },
      }),
    ).rejects.toThrow(/mock-acc-none/);
  });
});

describe("余额缓存审计：audit_balance_cache（mock 余额口径即唯一口径，答无漂移）", () => {
  it("夹具种子态：可见账户全检、无漂移、不修复", async () => {
    const accounts = await invoke<Array<{ id: string }>>("list_accounts");
    await expect(invoke("audit_balance_cache")).resolves.toEqual({
      accounts_checked: accounts.length,
      drifts: [],
      repaired: false,
    });
  });

  it("检查面含隐藏账户：校准即建黑洞后 checked +1", async () => {
    const before = await invoke<{ accounts_checked: number }>("audit_balance_cache");
    await invoke<string>("adjust_account_balance", {
      id: "mock-acc-cash",
      input: {
        target_balance_cents: (await balanceOf("mock-acc-cash")) + 1_000,
        date: "2026-01-30",
      },
    });
    await expect(invoke("audit_balance_cache")).resolves.toMatchObject({
      accounts_checked: before.accounts_checked + 1,
      drifts: [],
      repaired: false,
    });
  });
});

describe("商户关联交易计数：list_merchant_transaction_counts（毛笔数口径）", () => {
  it("含软删商户全字典行：自建商户软删后计数行仍在且为 0", async () => {
    const id = await invoke<string>("create_merchant", { input: { name: "待删计数商户" } });
    await invoke<void>("delete_merchant", { id });
    const counts = await invoke<Array<{ merchant_id: string; transaction_count: number }>>(
      "list_merchant_transaction_counts",
    );
    expect(counts.find((c) => c.merchant_id === id)).toEqual({
      merchant_id: id,
      transaction_count: 0,
    });
  });

  it("计数随写入实时推导：记一笔美团支出后计数 +1", async () => {
    const before = await invoke<Array<{ merchant_id: string; transaction_count: number }>>(
      "list_merchant_transaction_counts",
    );
    const beforeCount =
      before.find((c) => c.merchant_id === "mock-mch-meituan")?.transaction_count ?? 0;
    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 1_000,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        merchant_id: "mock-mch-meituan",
        date: "2026-02-10",
      },
    });
    const counts = await invoke<Array<{ merchant_id: string; transaction_count: number }>>(
      "list_merchant_transaction_counts",
    );
    expect(counts.find((c) => c.merchant_id === "mock-mch-meituan")?.transaction_count).toBe(
      beforeCount + 1,
    );
  });
});

describe("会话状态：重装即重播种（刷新重置语义，ADR-0143 决策 6）", () => {
  it("installMockBackend 重装后写入丢弃、状态回夹具种子", async () => {
    const seededTotal = (await invoke<TransactionListResult>("list_transactions")).total;
    await invoke<string>("create_transaction", {
      input: {
        kind: "expense",
        amount_cents: 7_777,
        currency_code: "CNY",
        account_id: "mock-acc-cash",
        date: "2026-02-06",
      },
    });
    expect((await invoke<TransactionListResult>("list_transactions")).total).toBe(seededTotal + 1);

    installMockBackend();

    expect((await invoke<TransactionListResult>("list_transactions")).total).toBe(seededTotal);
  });
});

describe("未实现命令：含命令名报错（console + toast 双出口）", () => {
  it("invoke 未登记命令以含命令名的错误拒绝，console.error 与 toastError 双出口", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const toast = vi.fn();
    const { registerToastSink } = await import("@ledger/loadable");
    registerToastSink({ error: toast });

    await expect(invoke("no_such_cmd")).rejects.toThrow(/no_such_cmd/);
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining("no_such_cmd"));
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("no_such_cmd"));

    errSpy.mockRestore();
  });
});

describe("事件面：listen / emitMockEvent（tauri/event 替身）", () => {
  it("同名监听全部收到分发，unlisten 后自身不再收到", async () => {
    const seen: string[] = [];
    const unlisten = await listen("mock:event", (evt) => {
      seen.push(`a:${String(evt.payload)}`);
    });
    const second: string[] = [];
    await listen("mock:event", (evt) => {
      second.push(`b:${String(evt.payload)}`);
    });
    const other: number[] = [];
    await listen("mock:other", (evt) => {
      other.push(Number(evt.payload));
    });

    emitMockEvent("mock:event", "ping");
    expect(seen).toEqual(["a:ping"]);
    expect(second).toEqual(["b:ping"]);
    expect(other).toEqual([]);

    unlisten();
    emitMockEvent("mock:event", "pong");
    expect(seen).toEqual(["a:ping"]);
    expect(second).toEqual(["b:ping", "b:pong"]);
  });

  it("Event 形状投影：event 名与 payload 按 tauri 契约携带", async () => {
    let received: { event: string; payload: unknown } | null = null;
    await listen("ledger:changed", (evt) => {
      received = { event: evt.event, payload: evt.payload };
    });
    emitMockEvent("ledger:changed");
    expect(received).toEqual({ event: "ledger:changed", payload: undefined });
  });
});
