import { expect, open, test } from "nsh/test";
import { setLocale } from "nsh/i18n";
import { AMOUNT_PRIVACY_MASK } from "../money";
import { resetOverlays } from "../overlayRegistry";
import type { Account, AccountBalance, Category, Merchant, Transaction } from "../types";
import { resetAppStore } from "../state/appStore";
import { resetBookStore } from "../state/bookStore";
import {
  buildCategoryTreeNodes,
  creditProfile,
  filterAccountBalances,
  findDuplicateSiblingCategory,
  periodToDateRange,
  resetCoreDomainState,
  resolveRequestKinds,
  summarizeByCurrency,
  supportsRowDetail,
  supportsRowDuplicate,
  supportsRowEdit,
  todayIsoDate,
  toggleKindInSelection,
} from "../state/coreDomain";
import { resetDesktopState } from "../state/desktop";
import { resetEncryptionGateState } from "../state/encryptionGate";
import { resetFeatureToggles } from "../state/featureToggles";
import { resetReferenceStore } from "../state/referenceStore";
import { resetRouter } from "../state/router";
import { resetSidebarOrder } from "../state/sidebarOrder";
import { resetStorageCache } from "../state/storage";
import { clearAllToasts } from "../state/toast";

function resetAllState() {
  resetOverlays();
  resetStorageCache();
  resetAppStore();
  resetFeatureToggles();
  resetSidebarOrder();
  resetRouter();
  resetReferenceStore();
  resetBookStore();
  resetEncryptionGateState();
  resetDesktopState();
  resetCoreDomainState();
  clearAllToasts();
  setLocale("zh-Hans");
}

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: overrides.id ?? "a1",
    name: overrides.name ?? "招商银行",
    type: overrides.type ?? "bank",
    currency_code: overrides.currency_code ?? "CNY",
    initial_balance_cents: overrides.initial_balance_cents ?? 0,
    created_at: overrides.created_at ?? "2026-01-01T00:00:00Z",
    is_hidden: overrides.is_hidden ?? false,
    is_archived: overrides.is_archived ?? false,
    credit_limit_cents: overrides.credit_limit_cents ?? null,
    statement_day: overrides.statement_day ?? null,
    due_day: overrides.due_day ?? null,
    version: overrides.version ?? 1,
    device_id: overrides.device_id ?? "dev1",
    updated_at: overrides.updated_at ?? "2026-01-01T00:00:00Z",
    is_deleted: overrides.is_deleted ?? false,
  };
}

function makeCategory(overrides: Partial<Category> = {}): Category {
  return {
    id: overrides.id ?? "c1",
    name: overrides.name ?? "餐饮",
    kind: overrides.kind ?? "expense",
    parent_id: overrides.parent_id ?? null,
    icon: overrides.icon ?? null,
    sort_order: overrides.sort_order ?? 0,
    created_at: overrides.created_at ?? "2026-01-01T00:00:00Z",
    version: overrides.version ?? 1,
    device_id: overrides.device_id ?? "dev1",
    updated_at: overrides.updated_at ?? "2026-01-01T00:00:00Z",
    is_deleted: overrides.is_deleted ?? false,
  };
}

function makeTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: overrides.id ?? "tx1",
    kind: overrides.kind ?? "expense",
    amount_cents: overrides.amount_cents ?? 3500,
    currency_code: overrides.currency_code ?? "CNY",
    amount_native_cents: overrides.amount_native_cents ?? 3500,
    fx_rate_used: null,
    fx_rate_source: null,
    account_id: overrides.account_id ?? "a1",
    to_account_id: overrides.to_account_id ?? null,
    funding_account_id: overrides.funding_account_id ?? null,
    category_id: overrides.category_id ?? "c1",
    merchant_id: overrides.merchant_id ?? null,
    policy_id: overrides.policy_id ?? null,
    loan_id: null,
    source: null,
    convert: null,
    refund_of_transaction_id: overrides.refund_of_transaction_id ?? null,
    fundings: overrides.fundings ?? [],
    purchases: overrides.purchases ?? [],
    source_order_no: overrides.source_order_no ?? null,
    note: overrides.note ?? "咖啡",
    date: overrides.date ?? "2026-12-15",
    created_at: "2026-12-15T10:00:00Z",
    version: 1,
    device_id: "dev1",
    updated_at: "2026-12-15T10:00:00Z",
    is_deleted: false,
  };
}

function createCoreBackendMock(opts?: { rejectUpdate?: boolean }) {
  let idSeq = 100;
  const accounts: AccountBalance[] = [
    {
      account: makeAccount({
        id: "a1",
        name: "招商储蓄",
        type: "bank",
        initial_balance_cents: 500000,
      }),
      balance_cents: 500000,
    },
    {
      account: makeAccount({
        id: "a2",
        name: "支付宝",
        type: "ewallet",
        initial_balance_cents: 120000,
      }),
      balance_cents: 120000,
    },
    {
      account: makeAccount({
        id: "a3",
        name: "招商信用卡",
        type: "credit",
        credit_limit_cents: 2000000,
        statement_day: 5,
        due_day: 23,
      }),
      balance_cents: -180000,
    },
    {
      account: makeAccount({ id: "a4", name: "旧账户", type: "cash", is_archived: true }),
      balance_cents: 0,
    },
  ];
  const categories: Category[] = [
    makeCategory({ id: "c1", name: "餐饮", kind: "expense", sort_order: 0 }),
    makeCategory({ id: "c2", name: "午餐", kind: "expense", parent_id: "c1", sort_order: 0 }),
    makeCategory({ id: "c3", name: "工资", kind: "income", sort_order: 0 }),
  ];
  const merchants: Merchant[] = [
    {
      id: "m1",
      name: "星巴克",
      is_deleted: false,
      version: 1,
      device_id: "dev1",
      updated_at: "2026-01-01T00:00:00Z",
    },
    {
      id: "m2",
      name: "麦当劳",
      is_deleted: false,
      version: 1,
      device_id: "dev1",
      updated_at: "2026-01-01T00:00:00Z",
    },
    {
      id: "m3",
      name: "历史商户",
      is_deleted: true,
      version: 1,
      device_id: "dev1",
      updated_at: "2026-01-01T00:00:00Z",
    },
  ];
  const txs: Transaction[] = [
    makeTx({
      id: "tx1",
      date: "2026-12-15",
      kind: "expense",
      amount_cents: 3500,
      account_id: "a1",
      category_id: "c2",
      merchant_id: "m1",
      note: "拿铁咖啡",
    }),
    makeTx({
      id: "tx2",
      date: "2026-12-14",
      kind: "income",
      amount_cents: 800000,
      account_id: "a1",
      category_id: "c3",
      merchant_id: null,
      note: "十二月工资",
    }),
    makeTx({
      id: "tx3",
      date: "2026-12-13",
      kind: "transfer",
      amount_cents: 10000,
      account_id: "a1",
      to_account_id: "a2",
      category_id: null,
      merchant_id: null,
      note: "充值余额",
    }),
    makeTx({
      id: "tx4",
      date: "2026-12-12",
      kind: "expense",
      amount_cents: 10000,
      account_id: "a1",
      category_id: "c1",
      merchant_id: "m2",
      note: "组合支付晚餐",
      fundings: [
        { account_id: "a1", amount_cents: 6000, label: "银行卡", derived: false },
        { account_id: "a2", amount_cents: 4000, label: "红包", derived: false },
      ],
    }),
    makeTx({
      id: "tx5",
      date: "2026-12-10",
      kind: "buy",
      amount_cents: 200000,
      account_id: "a1",
      category_id: null,
      merchant_id: null,
      note: "基金定投",
    }),
  ];

  const computeSummary = (list: Transaction[]) => {
    let income = 0;
    let expense = 0;
    let transfer = 0;
    let buy = 0;
    let sell = 0;
    for (const tx of list) {
      if (tx.kind === "income") income += tx.amount_cents;
      else if (tx.kind === "expense") expense += tx.amount_cents;
      else if (tx.kind === "refund") expense -= tx.amount_cents;
      else if (tx.kind === "transfer") transfer += tx.amount_cents;
      else if (tx.kind === "buy") buy += tx.amount_cents;
      else if (tx.kind === "sell") sell += tx.amount_cents;
    }
    return {
      income_net_cents: income,
      expense_net_cents: expense,
      transfer_cents: transfer,
      buy_cents: buy,
      sell_cents: sell,
    };
  };

  const modules = {
    "ledger-native": {
      "LedgerRuntime.bootstrap": async () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.getBootStatus": () => ({ phase: "ready", error_code: null }),
      "LedgerRuntime.latestEventSeq": () => 0,
      "LedgerRuntime.waitEvents": () => new Promise(() => {}),
      "LedgerRuntime.prepareExit": async () => {},
      "LedgerRuntime.logFrontendError": () => {},
      "LedgerRuntime.setAutoUpdateEnabled": () => {},
      "LedgerScheduled.setAutoExecutionEnabled": () => {},
      "LedgerBook.listBooks": async () => ({
        books: [{ id: "b1", name: "测试账本", dir: "/tmp/b1" }],
        active_id: "b1",
        mutable: true,
        fallback_reason: null,
      }),
      "LedgerCurrencies.listCurrencies": async () => [
        { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
        { code: "USD", name: "美元", symbol: "$", decimal_places: 2 },
      ],
      "LedgerSettings.getBaseCurrency": async () => ({ code: "CNY" }),
      "LedgerSettings.getLogLevel": async () => ({ level: "info" }),
      "LedgerInsurer.listInsurers": async () => [],
      "LedgerAccounts.listAccounts": async () => accounts.map((r) => r.account),
      "LedgerAccounts.listAccountBalances": async () => [...accounts],
      "LedgerAccounts.createAccount": async (input: Record<string, unknown>) => {
        const id = `a${++idSeq}`;
        const acc = makeAccount({
          id,
          name: String(input.name),
          type: input.type as Account["type"],
          currency_code: String(input.currency_code ?? "CNY"),
          initial_balance_cents: Number(input.initial_balance_cents ?? 0),
          credit_limit_cents: (input.credit_limit_cents as number | undefined) ?? null,
          statement_day: (input.statement_day as number | undefined) ?? null,
          due_day: (input.due_day as number | undefined) ?? null,
        });
        accounts.push({ account: acc, balance_cents: acc.initial_balance_cents });
        return id;
      },
      "LedgerAccounts.updateAccount": async (id: string, input: Record<string, unknown>) => {
        const row = accounts.find((r) => r.account.id === id);
        if (!row) throw new Error("account not found");
        if (typeof input.name === "string") row.account.name = input.name;
        if (typeof input.credit_limit_cents !== "undefined") {
          row.account.credit_limit_cents = input.credit_limit_cents as number | null;
        }
      },
      "LedgerAccounts.adjustAccountBalance": async (id: string, input: Record<string, unknown>) => {
        const row = accounts.find((r) => r.account.id === id);
        if (!row) throw new Error("account not found");
        row.balance_cents = Number(input.target_balance_cents);
        return `adj-${++idSeq}`;
      },
      "LedgerAccounts.archiveAccount": async (id: string) => {
        const row = accounts.find((r) => r.account.id === id);
        if (row) row.account.is_archived = true;
      },
      "LedgerAccounts.unarchiveAccount": async (id: string) => {
        const row = accounts.find((r) => r.account.id === id);
        if (row) row.account.is_archived = false;
      },
      "LedgerAccounts.deleteAccount": async (id: string) => {
        const idx = accounts.findIndex((r) => r.account.id === id);
        if (idx >= 0) accounts.splice(idx, 1);
      },
      "LedgerCategories.listCategories": async (includeDeleted?: boolean) =>
        includeDeleted ? [...categories] : categories.filter((c) => !c.is_deleted),
      "LedgerCategories.createCategory": async (input: Record<string, unknown>) => {
        const id = `c${++idSeq}`;
        categories.push(
          makeCategory({
            id,
            name: String(input.name),
            kind: input.kind as Category["kind"],
            parent_id: (input.parent_id as string | null) ?? null,
            sort_order: categories.length,
          }),
        );
        return id;
      },
      "LedgerCategories.updateCategory": async (id: string, input: Record<string, unknown>) => {
        const cat = categories.find((c) => c.id === id);
        if (!cat) throw new Error("category not found");
        if (typeof input.name === "string") cat.name = input.name;
        if ("parent_id" in input) cat.parent_id = (input.parent_id as string | null) ?? null;
      },
      "LedgerCategories.reorderCategories": async (items: { id: string; sort_order: number }[]) => {
        for (const item of items) {
          const cat = categories.find((c) => c.id === item.id);
          if (cat) cat.sort_order = item.sort_order;
        }
      },
      "LedgerCategories.deleteCategory": async (id: string) => {
        const cat = categories.find((c) => c.id === id);
        if (cat) cat.is_deleted = true;
      },
      "LedgerMerchants.listMerchants": async (includeDeleted?: boolean) =>
        includeDeleted ? [...merchants] : merchants.filter((m) => !m.is_deleted),
      "LedgerMerchants.listMerchantTransactionCounts": async () =>
        merchants.map((m) => ({
          merchant_id: m.id,
          transaction_count: txs.filter((tx) => tx.merchant_id === m.id).length,
        })),
      "LedgerMerchants.createMerchant": async (input: Record<string, unknown>) => {
        const name = String(input.name ?? "").trim();
        if (merchants.some((m) => !m.is_deleted && m.name === name)) {
          const err = new Error("商户已存在") as Error & { code?: string };
          err.code = "merchant.already-exists";
          throw err;
        }
        const id = `m${++idSeq}`;
        merchants.push({
          id,
          name,
          is_deleted: false,
          version: 1,
          device_id: "dev1",
          updated_at: "2026-12-15T00:00:00Z",
        });
        return id;
      },
      "LedgerMerchants.updateMerchant": async (id: string, input: Record<string, unknown>) => {
        const name = String(input.name ?? "").trim();
        if (merchants.some((m) => !m.is_deleted && m.id !== id && m.name === name)) {
          const err = new Error("商户已存在") as Error & { code?: string };
          err.code = "merchant.already-exists";
          throw err;
        }
        const m = merchants.find((x) => x.id === id);
        if (m) m.name = name;
      },
      "LedgerMerchants.deleteMerchant": async (id: string) => {
        const m = merchants.find((x) => x.id === id);
        if (m) m.is_deleted = true;
      },
      "LedgerTransactions.listTransactions": async (filter?: Record<string, unknown>) => {
        const f = filter ?? {};
        let list = txs.filter((tx) => !tx.is_deleted);
        if (typeof f.from === "string") list = list.filter((tx) => tx.date >= f.from!);
        if (typeof f.to === "string") list = list.filter((tx) => tx.date <= f.to!);
        if (typeof f.involving_account_id === "string") {
          list = list.filter(
            (tx) =>
              tx.account_id === f.involving_account_id ||
              tx.to_account_id === f.involving_account_id ||
              tx.fundings.some((fd) => fd.account_id === f.involving_account_id),
          );
        }
        if (typeof f.merchant_id === "string") {
          list = list.filter((tx) => tx.merchant_id === f.merchant_id);
        }
        if (typeof f.refund_of_transaction_id === "string") {
          list = list.filter((tx) => tx.refund_of_transaction_id === f.refund_of_transaction_id);
        }
        if (Array.isArray(f.kinds) && f.kinds.length > 0) {
          list = list.filter((tx) => (f.kinds as string[]).includes(tx.kind));
        }
        if (f.hide_investment_related === true) {
          list = list.filter((tx) => tx.kind !== "buy" && tx.kind !== "sell");
        }
        const page = Number(f.page ?? 1);
        const pageSize = Number(f.page_size ?? 100);
        const start = (page - 1) * pageSize;
        return {
          items: list.slice(start, start + pageSize),
          total: list.length,
          summary: computeSummary(list),
        };
      },
      "LedgerTransactions.getTransaction": async (id: string) => {
        const found = txs.find((t) => t.id === id && !t.is_deleted);
        if (!found) throw new Error("transaction not found");
        return found;
      },
      "LedgerTransactions.getTransactionOrderSummary": async (orderNo: string) => ({
        source_order_no: orderNo,
        row_count: 1,
        total_amount_cents: 1000,
        currency_code: "CNY",
        accounts: [],
        items: [],
      }),
      "LedgerTransactions.createTransaction": async (input: Record<string, unknown>) => {
        const id = `tx${++idSeq}`;
        const fundings = Array.isArray(input.funding)
          ? (
              input.funding as { account_id: string; amount_cents: number; label?: string | null }[]
            ).map((f) => ({
              account_id: f.account_id,
              amount_cents: f.amount_cents,
              label: f.label ?? null,
              derived: false,
            }))
          : [];
        txs.unshift(
          makeTx({
            id,
            kind: input.kind as Transaction["kind"],
            amount_cents: Number(input.amount_cents),
            currency_code: String(input.currency_code ?? "CNY"),
            account_id: (input.account_id as string | null) ?? null,
            to_account_id: (input.to_account_id as string | null) ?? null,
            category_id: (input.category_id as string | null) ?? null,
            merchant_id: (input.merchant_id as string | null) ?? null,
            policy_id: (input.policy_id as string | null) ?? null,
            refund_of_transaction_id: (input.refund_of_transaction_id as string | null) ?? null,
            fundings,
            note: (input.note as string | null) ?? null,
            date: String(input.date),
          }),
        );
        return id;
      },
      "LedgerTransactions.updateTransaction": async (
        id: string,
        input: Record<string, unknown>,
      ) => {
        if (opts?.rejectUpdate) throw new Error("后端拒绝更新");
        const found = txs.find((t) => t.id === id);
        if (!found) throw new Error("not found");
        if (typeof input.amount_cents === "number") found.amount_cents = input.amount_cents;
        if (typeof input.note !== "undefined") found.note = (input.note as string | null) ?? null;
        if (typeof input.date === "string") found.date = input.date;
        if (typeof input.policy_id !== "undefined") {
          found.policy_id = (input.policy_id as string | null) ?? null;
        }
        if (typeof input.merchant_id !== "undefined") {
          found.merchant_id = (input.merchant_id as string | null) ?? null;
        }
      },
      "LedgerTransactions.deleteTransaction": async (id: string) => {
        const found = txs.find((t) => t.id === id);
        if (found) found.is_deleted = true;
      },
      "LedgerTransactions.deleteTransactions": async (ids: string[]) => {
        const set = new Set(ids);
        for (const tx of txs) {
          if (set.has(tx.id)) tx.is_deleted = true;
        }
      },
      "LedgerTransactions.searchTransactions": async (
        query: string,
        page?: number,
        pageSize?: number,
        amountMinCents?: number | null,
        amountMaxCents?: number | null,
        dateFrom?: string | null,
        dateTo?: string | null,
      ) => {
        const q = query.trim().toLowerCase();
        let list = txs.filter((tx) => !tx.is_deleted);
        if (q) {
          list = list.filter((tx) => (tx.note ?? "").toLowerCase().includes(q));
        }
        if (typeof amountMinCents === "number") {
          list = list.filter((tx) => tx.amount_cents >= amountMinCents);
        }
        if (typeof amountMaxCents === "number") {
          list = list.filter((tx) => tx.amount_cents <= amountMaxCents);
        }
        if (dateFrom) list = list.filter((tx) => tx.date >= dateFrom);
        if (dateTo) list = list.filter((tx) => tx.date <= dateTo);
        const p = page ?? 1;
        const ps = pageSize ?? 100;
        const start = (p - 1) * ps;
        return {
          items: list.slice(start, start + ps),
          total: list.length,
          summary: computeSummary(list),
        };
      },
    },
  };

  return { modules, txs, accounts, categories, merchants };
}

test("domain helpers handle period ranges, kinds, row capabilities, credit profile, and category tree", () => {
  expect(periodToDateRange("month", "2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  expect(periodToDateRange("quarter", "2026-Q4")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
  expect(periodToDateRange("year", "2026")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  expect(periodToDateRange("month", null)).toEqual({ from: null, to: null });

  expect(resolveRequestKinds(null)).toEqual(["income", "expense", "transfer", "refund"]);
  expect(toggleKindInSelection(null, "expense")).toEqual(["expense"]);
  expect(toggleKindInSelection(["expense"], "expense")).toBe(null);

  const fundedTx = makeTx({
    fundings: [
      { account_id: "a1", amount_cents: 1000, label: null, derived: false },
      { account_id: "a2", amount_cents: 2500, label: null, derived: false },
    ],
  });
  expect(supportsRowEdit(fundedTx)).toBe(true);
  expect(supportsRowDuplicate(fundedTx)).toBe(false);
  expect(supportsRowDetail(fundedTx)).toBe(true);
  expect(supportsRowEdit(makeTx({ kind: "convert" }))).toBe(false);
  expect(supportsRowDetail(makeTx({ kind: "convert" }))).toBe(true);

  const cp = creditProfile(
    makeAccount({ type: "credit", credit_limit_cents: 1000000, statement_day: 5, due_day: 23 }),
    -250000,
    new Date(2026, 11, 10),
  );
  expect(cp?.usedCents).toBe(250000);
  expect(cp?.availableCents).toBe(750000);
  expect(cp?.utilizationPercent).toBe(25);
  expect(cp?.nextStatementDate).toBe("2027-01-05");
  expect(cp?.nextDueDate).toBe("2026-12-23");

  const balRows: AccountBalance[] = [
    {
      account: makeAccount({ id: "1", name: "现金A", type: "cash", currency_code: "CNY" }),
      balance_cents: 100,
    },
    {
      account: makeAccount({ id: "2", name: "美元卡", type: "bank", currency_code: "USD" }),
      balance_cents: 500,
    },
  ];
  expect(
    filterAccountBalances(balRows, { search: "美元", type: null, currencyCode: null }).length,
  ).toBe(1);
  expect(summarizeByCurrency(balRows).length).toBe(2);

  const tree = buildCategoryTreeNodes(
    [
      makeCategory({ id: "r1", name: "餐饮", sort_order: 0 }),
      makeCategory({ id: "ch1", name: "早餐", parent_id: "r1", sort_order: 1 }),
      makeCategory({ id: "ch2", name: "午餐", parent_id: "r1", sort_order: 0 }),
    ],
    "expense",
  );
  expect(tree.length).toBe(1);
  expect(tree[0]?.children.map((c) => c.name)).toEqual(["午餐", "早餐"]);
  expect(
    findDuplicateSiblingCategory(
      [makeCategory({ id: "r1", name: "餐饮" })],
      "expense",
      null,
      "餐饮",
    )?.id,
  ).toBe("r1");
});

test("transactions view supports create, funding split validation, edit, refund, batch delete, and category manager", async () => {
  resetAllState();
  const mock = createCoreBackendMock();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-transactions");
  await app.waitFor("id:view-transactions");
  expect(app.value("id:tx-period-input")).toBe("");
  expect(app.shows("id:tx-period-clear")).toBe(false);
  expect(app.shows("id:tx-filters-reset")).toBe(false);
  await app.waitUntil(() => app.texts("id:tx-total-indicator")[0]?.includes("4") ?? false);

  await app.press("id:tx-create-btn");
  await app.waitFor("id:tx-form-dialog");
  await app.type("id:tx-form-amount", "100.00");
  await app.press("id:tx-form-funding-toggle");
  await app.waitFor("id:tx-funding-row-0");
  await app.clear("id:tx-funding-amount-0");
  await app.type("id:tx-funding-amount-0", "40.00");
  await app.clear("id:tx-funding-amount-1");
  await app.type("id:tx-funding-amount-1", "40.00");
  await app.press("id:tx-form-submit");
  await app.waitFor("id:tx-form-error");
  expect(app.texts("id:tx-form-error")[0]).toContain("不一致");

  await app.clear("id:tx-funding-amount-1");
  await app.type("id:tx-funding-amount-1", "60.00");
  await app.type("id:tx-form-note", "拆账测试");
  await app.press("id:tx-form-submit");
  await app.waitUntil(() => !app.shows("id:tx-form-dialog"));
  expect(mock.txs.some((t) => t.note === "拆账测试" && t.fundings.length === 2)).toBe(true);

  await app.press("id:tx-batch-mode-toggle");
  await app.waitFor("id:tx-batch-bar");
  await app.press("id:tx-batch-select-all");
  expect(app.texts("id:tx-batch-selected-count")[0]).toContain("5");
  await app.press("id:tx-batch-delete-btn");
  await app.waitFor("id:tx-batch-delete-dialog");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:tx-batch-delete-dialog"));

  await app.press("id:tx-categories-open-btn");
  await app.waitFor("id:category-manager-dialog");
  await app.waitFor("id:category-row-c1");
  await app.keyboard.press("alt+2");
  await app.waitFor("id:category-row-c3");
  expect(app.shows("id:category-row-c1")).toBe(false);
  await app.keyboard.press("alt+1");
  await app.waitFor("id:category-row-c1");
  await app.type("id:category-add-name", "交通");
  await app.keyboard.press("alt+2");
  await app.waitFor("id:category-row-c3");
  await app.keyboard.press("alt+1");
  await app.waitFor("id:category-row-c1");
  await app.press("id:category-edit-btn-c1");
  await app.waitFor("id:category-edit-dialog");
  await app.keyboard.press("alt+2");
  expect(app.shows("id:category-row-c1")).toBe(true);
  expect(app.shows("id:category-row-c3")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:category-edit-dialog"));
  await app.press("id:category-add-submit");
  await app.waitUntil(() => mock.categories.some((c) => c.name === "交通"));
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:category-manager-dialog"));

  await app.press("id:privacy-toggle-btn");
  await app.waitUntil(() => app.texts("id:tx-summary-expense")[0] === AMOUNT_PRIVACY_MASK);
  await app.press("id:privacy-toggle-btn");
});

test("search view guards IME composition, validates amount range, and locates transaction", async () => {
  resetAllState();
  const mock = createCoreBackendMock();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-search");
  await app.waitFor("id:view-search");

  await app.type("id:search-amount-min", "500");
  await app.type("id:search-amount-max", "100");
  await app.waitFor("id:search-filter-error");
  expect(app.texts("id:search-filter-error")[0]).toContain("不能大于");

  await app.press("id:search-reset-btn");
  await app.type("id:search-keyword-input", "咖啡");
  await app.press("id:search-submit-btn");
  await app.waitUntil(() => app.texts("id:search-total-indicator")[0]?.includes("1") ?? false);

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:search-keyword-clear"));
  expect(app.texts("id:search-total-indicator")[0]).toContain("0");
  expect(app.shows("text:输入关键词或筛选条件开始搜索")).toBe(true);

  await app.press("id:search-guide-btn");
  await app.waitFor("id:search-guide-modal");
  await app.waitFor("id:search-guide-syntax");
  await app.waitFor("id:search-guide-fields");
  await app.waitFor("id:search-guide-filters");
  await app.waitFor("id:search-guide-shortcuts");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:search-guide-modal"));

  await app.type("id:search-keyword-input", "咖啡");
  await app.press("id:search-submit-btn");
  await app.waitUntil(() => app.texts("id:search-total-indicator")[0]?.includes("1") ?? false);

  await app.press("text:拿铁咖啡");
  await app.press("text:拿铁咖啡");
  await app.waitFor("id:tx-detail-dialog");
  await app.press("id:tx-detail-locate");
  await app.waitFor("id:view-transactions");
  await app.waitFor("id:tx-detail-dialog");
  await app.press("id:tx-detail-refund");
  await app.waitFor("id:tx-refund-dialog");
  await app.press("id:refund-fill-remaining");
  await app.press("id:refund-submit-btn");
  await app.waitUntil(() => !app.shows("id:tx-refund-dialog"));
  expect(mock.txs.some((t) => t.kind === "refund" && t.refund_of_transaction_id === "tx1")).toBe(
    true,
  );
});

test("accounts and merchants views support create, adjust, archive, credit profile, and duplicate error", async () => {
  resetAllState();
  const mock = createCoreBackendMock();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-accounts");
  await app.waitFor("id:view-accounts");
  await app.waitUntil(() => app.shows("id:accounts-main-summary"));

  await app.keyboard.press("3");
  await app.waitUntil(() => !app.shows("id:account-view-a1") && app.shows("id:account-view-a3"));
  await app.keyboard.press("2");
  await app.waitUntil(() => app.shows("id:account-view-a1") && !app.shows("id:account-view-a3"));
  await app.keyboard.press("escape");
  await app.waitUntil(() => app.shows("id:account-view-a1") && app.shows("id:account-view-a3"));

  await app.keyboard.press("n");
  await app.waitFor("id:account-create-dialog");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:account-create-dialog"));

  await app.press("id:account-create-open");
  await app.waitFor("id:account-create-dialog");
  await app.type("id:account-create-name", "零钱包");
  await app.clear("id:account-create-initial");
  await app.type("id:account-create-initial", "250.00");
  await app.press("id:account-create-submit");
  await app.waitUntil(() => !app.shows("id:account-create-dialog"));
  await app.waitUntil(() => mock.accounts.some((r) => r.account.name === "零钱包"));

  await app.press("id:account-profile-a3");
  await app.waitFor("id:account-profile-dialog");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:account-profile-dialog"));

  await app.press("id:account-adjust-a1");
  await app.waitFor("id:account-adjust-dialog");
  await app.clear("id:account-adjust-target");
  await app.type("id:account-adjust-target", "5100.00");
  await app.waitFor("id:account-adjust-delta");
  await app.press("id:account-adjust-submit");
  await app.waitUntil(() => !app.shows("id:account-adjust-dialog"));
  expect(mock.accounts.find((r) => r.account.id === "a1")?.balance_cents).toBe(510000);

  await app.press("id:accounts-data-table >> text:余额");
  await app.waitUntil(() => {
    const a1 = app.layout("id:account-view-a1")?.y;
    const a3 = app.layout("id:account-view-a3")?.y;
    return a1 !== undefined && a3 !== undefined && a1 !== a3;
  });

  await app.press("id:accounts-archived-toggle");
  await app.waitFor("id:accounts-archived-table");

  await app.press("id:group-more-bookkeeping");
  await app.waitFor("id:group-more-view-bookkeeping");
  await app.press("id:more-tab-merchants");
  await app.waitFor("id:view-merchants");
  await app.press("id:merchant-add-open");
  await app.waitFor("id:merchant-add-dialog");
  await app.type("id:merchant-add-name", "肯德基");
  await app.press("id:merchant-add-submit");
  await app.waitUntil(() => !app.shows("id:merchant-add-dialog"));
  await app.waitUntil(() => mock.merchants.some((m) => m.name === "肯德基"));

  await app.press("id:merchant-show-deleted");
  await app.waitUntil(() => app.texts("id:merchant-total")[0]?.includes("4") ?? false);

  await app.press("id:merchant-edit-btn-m2");
  await app.waitFor("id:merchant-edit-dialog");
  await app.clear("id:merchant-edit-name");
  await app.type("id:merchant-edit-name", "星巴克");
  await app.waitFor("id:merchant-edit-duplicate-hint");
  await app.press("id:merchant-edit-save");
  await app.waitUntil(() => app.shows("id:merchant-edit-dialog"));
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:merchant-edit-dialog"));

  await app.keyboard.press("n");
  await app.waitFor("id:merchant-add-dialog");
  await app.type("id:merchant-add-name", "星巴克");
  await app.waitFor("id:merchant-add-duplicate-hint");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:merchant-add-dialog"));
  await app.keyboard.press("n");
  await app.waitFor("id:merchant-add-dialog");
  expect(app.value("id:merchant-add-name")).toBe("");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:merchant-add-dialog"));

  expect(app.shows("id:merchant-sort-toggle")).toBe(false);
  await app.press("id:merchant-data-table >> text:关联交易");
  await app.waitUntil(() => {
    const first = app.layout("id:merchant-count-link-m1")?.y ?? 0;
    const second = app.layout("id:merchant-count-link-m2")?.y ?? 0;
    return first !== second;
  });
  await app.keyboard.press("s");

  await app.type("id:merchant-search-input", "不存在的商户XYZ");
  await app.waitFor("id:merchant-search-clear");
  expect(app.shows("text:没有匹配的商户")).toBe(true);
  await app.press("id:merchant-search-clear");
  await app.waitUntil(() => !app.shows("id:merchant-search-clear"));
});

test("transactions view covers transfer, edit failure draft preservation, single delete, and shortcut suppression", async () => {
  resetAllState();
  const mock = createCoreBackendMock({ rejectUpdate: true });
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-transactions");
  await app.waitFor("id:view-transactions");
  expect(app.value("id:tx-period-input")).toBe("");
  expect(app.shows("id:tx-period-clear")).toBe(false);
  expect(app.shows("id:tx-filters-reset")).toBe(false);
  await app.waitUntil(() => app.texts("id:tx-total-indicator")[0]?.includes("4") ?? false);

  await app.press("id:tx-create-btn");
  await app.waitFor("id:tx-form-dialog");
  const expenseDialogLayout = app.layout("id:tx-form-dialog");
  expect(expenseDialogLayout).not.toBe(null);
  await app.type("id:tx-form-amount", "50.00");
  await app.keyboard.press("alt+3");
  await app.waitFor("id:tx-form-to-account");
  const transferDialogLayout = app.layout("id:tx-form-dialog");
  expect(transferDialogLayout?.height).toBe(expenseDialogLayout?.height);
  expect(transferDialogLayout?.y).toBe(expenseDialogLayout?.y);
  await app.keyboard.press("alt+2");
  await app.waitUntil(() => !app.shows("id:tx-form-to-account"));
  expect(app.shows("id:tx-form-funding-toggle")).toBe(false);
  const incomeDialogLayout = app.layout("id:tx-form-dialog");
  expect(incomeDialogLayout?.height).toBe(expenseDialogLayout?.height);
  expect(incomeDialogLayout?.y).toBe(expenseDialogLayout?.y);
  await app.keyboard.press("alt+1");
  await app.waitFor("id:tx-form-funding-toggle");
  await app.press("id:tx-form-kind-transfer");
  await app.press("id:tx-form-to-account");
  await app.keyboard.press("down");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.type("id:tx-form-note", "零花转账");
  await app.keyboard.press("ctrl+enter");
  await app.waitUntil(() => !app.shows("id:tx-form-dialog"));
  expect(mock.txs.some((t) => t.kind === "transfer" && t.note === "零花转账")).toBe(true);

  await app.press("id:tx-kind-chip-expense");
  await app.waitUntil(() => app.texts("id:tx-total-indicator")[0]?.includes("2") ?? false);
  await app.press("id:tx-kind-chip-expense");
  await app.waitUntil(() => app.texts("id:tx-total-indicator")[0]?.includes("5") ?? false);

  expect(app.shows("id:tx-columns-toggle")).toBe(false);

  expect(app.texts("id:tx-hide-investment-toggle")[0]).toBe("隐藏投资");
  await app.press("id:tx-hide-investment-toggle");
  await app.waitUntil(() => app.texts("id:tx-hide-investment-toggle")[0] === "已隐藏投资流水");
  await app.press("id:tx-hide-investment-toggle");
  await app.waitUntil(() => app.texts("id:tx-hide-investment-toggle")[0] === "隐藏投资");

  await app.press("text:拿铁咖啡");
  await app.press("text:拿铁咖啡");
  await app.waitFor("id:tx-form-dialog");
  await app.clear("id:tx-form-note");
  await app.type("id:tx-form-note", "草稿保留测试");
  await app.press("id:tx-form-submit");
  await app.waitFor("id:tx-form-error");
  expect(app.texts("id:tx-form-error")[0]).toContain("后端拒绝更新");
  expect(app.shows("id:tx-form-dialog")).toBe(true);

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:tx-form-dialog"));

  await app.press("id:tx-batch-mode-toggle");
  await app.waitFor("id:tx-select-row-0");
  await app.press("id:tx-select-row-0");
  await app.press("id:tx-batch-delete-btn");
  await app.waitFor("id:tx-batch-delete-dialog");
  await app.press("id:tx-batch-delete-confirm-btn");
  await app.waitUntil(() => !app.shows("id:tx-batch-delete-dialog"));
  await app.waitUntil(() => app.texts("id:tx-total-indicator")[0]?.includes("4") ?? false);
});

test("transactions view ESC resets filters after table or combobox focus", async () => {
  resetAllState();
  const mock = createCoreBackendMock();
  const latte = mock.txs.find((t) => t.id === "tx1");
  if (latte) latte.date = todayIsoDate();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    modules: mock.modules,
  });

  await app.waitFor("id:nav-item-transactions");
  await app.press("id:nav-item-transactions");
  await app.waitFor("id:view-transactions");
  await app.waitFor("text:拿铁咖啡");

  await app.press("id:tx-unit-year");
  await app.waitUntil(() => app.value("id:tx-period-input")?.length === 4);
  expect(app.texts("id:tx-period-clear")[0]).toBe("全部Esc");
  expect(app.texts("id:tx-filters-reset")[0]).toContain("Esc");
  await app.press("id:tx-kind-chip-expense");
  await app.press("text:拿铁咖啡");
  await app.keyboard.press("escape");
  expect(app.value("id:tx-period-input")).toBe("");
  expect(app.shows("id:tx-filters-reset")).toBe(false);

  await app.press("id:tx-filter-account");
  await app.waitFor("text:招商储蓄");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.waitUntil(() => (app.value("id:tx-filter-account") ?? "").includes("招商储蓄"));
  await app.keyboard.press("escape");
  expect(app.value("id:tx-filter-account") ?? "").toBe("");
  expect(app.value("id:tx-period-input")).toBe("");
  expect(app.shows("id:tx-filters-reset")).toBe(false);

  await app.press("id:tx-batch-mode-toggle");
  await app.waitFor("id:tx-batch-bar");
  await app.press("text:拿铁咖啡");
  await app.keyboard.press("escape");
  expect(app.shows("id:tx-batch-bar")).toBe(false);
});

test("black-hole transfer resolves name without leaking hidden account into filters", async () => {
  resetAllState();
  const mock = createCoreBackendMock();
  const blackHoleId = "6f5f0000-0000-0000-0000-000000000000";
  const blackHole = makeAccount({
    id: blackHoleId,
    name: "无(CNY)",
    type: "other",
    is_hidden: true,
  });
  const baseListAccounts = mock.modules["ledger-native"]["LedgerAccounts.listAccounts"];
  mock.modules["ledger-native"]["LedgerAccounts.listAccounts"] = (async (
    includeHidden?: boolean,
  ) => {
    const visible = await baseListAccounts();
    return includeHidden ? [...visible, blackHole] : visible;
  }) as typeof baseListAccounts;
  mock.txs.unshift(
    makeTx({
      id: "tx-bh-1",
      date: "2026-12-20",
      kind: "transfer",
      amount_cents: 5000,
      account_id: "a1",
      to_account_id: blackHoleId,
      category_id: null,
      merchant_id: null,
      note: "余额调整测试",
    }),
  );

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:nav-item-transactions");
  await app.press("id:nav-item-transactions");
  await app.waitFor("id:view-transactions");
  await app.waitFor("text:余额调整测试");
  await app.waitFor("id:tx-to-account-drill-0");
  expect(app.texts("id:tx-to-account-drill-0")[0]).toBe("无");
  expect(app.texts("id:tx-to-account-drill-0")[0]).not.toBe("6f5");
  expect(app.texts("id:tx-to-account-drill-0")[0]).not.toBe("无(C");

  await app.press("id:tx-filter-account");
  await app.waitFor("text:招商储蓄");
  expect(app.shows("text:无(CNY)")).toBe(false);
  await app.keyboard.press("escape");

  await app.press("id:nav-item-search");
  await app.waitFor("id:view-search");
  await app.type("id:search-keyword-input", "余额调整测试");
  await app.press("id:search-submit-btn");
  await app.waitFor("text:招商储蓄 → 无(CNY)");

  await app.press("text:余额调整测试");
  await app.press("text:余额调整测试");
  await app.waitFor("id:tx-detail-dialog");
  await app.waitFor("text:招商储蓄 → 无(CNY)");
});

test("ModalCard adapts CategoryManager (680px) and account dialogs across 360px / 600px / 1200px viewports", async () => {
  resetAllState();
  const mock = createCoreBackendMock();
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1200,
    height: 760,
    safeArea: { top: 48, bottom: 34, left: 0, right: 0 },
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-transactions");
  await app.waitFor("id:view-transactions");
  await app.waitFor("id:tx-categories-open-btn");

  await app.press("id:tx-categories-open-btn");
  await app.waitFor("id:category-manager-dialog-card");
  await app.waitFor("id:category-search-input");
  const desktopCard = app.layout("id:category-manager-dialog-card");
  expect(desktopCard!.width).toBe(680);
  expect(desktopCard!.height).toBeGreaterThan(200);
  expect(desktopCard!.height).toBeLessThan(760);

  await app.setViewport(360, 780);
  await app.waitUntil(() => app.layout("id:category-manager-dialog-card")?.width === 360);
  const phoneCard = app.layout("id:category-manager-dialog-card");
  expect(phoneCard).not.toBe(null);
  expect(phoneCard!.x).toBe(0);
  expect(phoneCard!.y).toBe(0);
  expect(phoneCard!.width).toBe(360);
  expect(phoneCard!.height).toBe(780);
  const phoneSearch = app.layout("id:category-search-input");
  expect(phoneSearch).not.toBe(null);
  expect(phoneSearch!.x + phoneSearch!.width).toBeLessThanOrEqual(360);
  expect(phoneSearch!.y).toBeGreaterThanOrEqual(68);

  await app.waitFor("id:category-edit-btn-c1");
  await app.press("id:category-edit-btn-c1");
  await app.waitFor("id:category-edit-dialog-card");
  const phoneEditCard = app.layout("id:category-edit-dialog-card");
  expect(phoneEditCard!.width).toBe(360);
  expect(phoneEditCard!.height).toBe(780);
  expect(phoneEditCard!.x).toBe(0);

  await app.setViewport(600, 900);
  await app.waitUntil(() => app.layout("id:category-edit-dialog-card")?.width === 400);
  const tabletEditCard = app.layout("id:category-edit-dialog-card");
  expect(Math.abs(tabletEditCard!.x - (600 - 400) / 2)).toBeLessThanOrEqual(1);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:category-edit-dialog"));

  await app.waitFor("id:category-delete-btn-c1");
  await app.press("id:category-delete-btn-c1");
  await app.waitFor("id:category-delete-dialog-card");
  const tabletConfirmCard = app.layout("id:category-delete-dialog-card");
  expect(tabletConfirmCard!.width).toBe(380);
  expect(tabletConfirmCard!.height).toBeGreaterThan(100);
  expect(tabletConfirmCard!.height).toBeLessThan(900);
  expect(Math.abs(tabletConfirmCard!.x - (600 - 380) / 2)).toBeLessThanOrEqual(1);

  await app.setViewport(360, 780);
  await app.waitUntil(() => app.layout("id:category-delete-dialog-card")?.width === 360);
  const phoneConfirmCard = app.layout("id:category-delete-dialog-card");
  expect(phoneConfirmCard!.width).toBe(360);
  expect(phoneConfirmCard!.height).toBe(780);
  expect(phoneConfirmCard!.x).toBe(0);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:category-delete-dialog"));

  await app.setViewport(600, 900);
  await app.waitUntil(() => app.layout("id:category-manager-dialog-card")?.width === 568);
  const tabletCard = app.layout("id:category-manager-dialog-card");
  expect(tabletCard!.width).toBeLessThanOrEqual(600 - 32);
  expect(tabletCard!.width).toBe(568);
  expect(Math.abs(tabletCard!.x - (600 - tabletCard!.width) / 2)).toBeLessThanOrEqual(1);
  expect(tabletCard!.height).toBeLessThan(900);

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:category-manager-dialog"));

  await app.setViewport(1200, 760);
  await app.waitFor("id:desktop-shell");
  await app.press("id:nav-item-accounts");
  await app.waitFor("id:view-accounts");
  await app.waitFor("id:account-more-a1");
  await app.press("id:account-more-a1");
  await app.waitFor("id:account-edit-a1");
  await app.press("id:account-edit-a1");
  await app.waitFor("id:account-edit-dialog-card");
  expect(app.layout("id:account-edit-dialog-card")?.width).toBe(440);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:account-edit-dialog"));

  await app.waitFor("id:account-more-a1");
  await app.press("id:account-more-a1");
  await app.waitFor("id:account-delete-a1");
  await app.press("id:account-delete-a1");
  await app.waitFor("id:account-delete-dialog-card");
  const desktopConfirmCard = app.layout("id:account-delete-dialog-card");
  expect(desktopConfirmCard!.width).toBe(400);
  expect(desktopConfirmCard!.height).toBeGreaterThan(100);
  expect(desktopConfirmCard!.height).toBeLessThan(760);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:account-delete-dialog"));
});

test("TransactionsView shows account and merchant tooltips only when text is truncated or shortened", async () => {
  resetAllState();
  const mock = createCoreBackendMock();
  const longAccountName = "SuperLongAccountNameThatDefinitelyOverflowsColumnWidth";
  const longMerchantName = "SuperLongMerchantNameThatDefinitelyOverflowsColumnWidth";
  const blackHoleId = "6f5f0000-0000-0000-0000-000000000000";
  const shortAccount = makeAccount({ id: "a-short", name: "招行", type: "bank" });
  const longAccount = makeAccount({ id: "a-long", name: longAccountName, type: "bank" });
  const blackHole = makeAccount({
    id: blackHoleId,
    name: "无(CNY)",
    type: "other",
    is_hidden: true,
  });
  const longMerchant: Merchant = {
    id: "m-long",
    name: longMerchantName,
    is_deleted: false,
    version: 1,
    device_id: "dev1",
    updated_at: "2026-01-01T00:00:00Z",
  };
  const baseListAccounts = mock.modules["ledger-native"]["LedgerAccounts.listAccounts"];
  mock.modules["ledger-native"]["LedgerAccounts.listAccounts"] = (async (
    includeHidden?: boolean,
  ) => {
    const visible = [...(await baseListAccounts()), shortAccount, longAccount];
    return includeHidden ? [...visible, blackHole] : visible;
  }) as typeof baseListAccounts;
  const baseListMerchants = mock.modules["ledger-native"]["LedgerMerchants.listMerchants"];
  mock.modules["ledger-native"]["LedgerMerchants.listMerchants"] = (async () => [
    ...(await baseListMerchants()),
    longMerchant,
  ]) as typeof baseListMerchants;
  mock.txs.unshift(
    makeTx({
      id: "tx-tip-short",
      date: "2026-12-23",
      kind: "transfer",
      amount_cents: 1000,
      account_id: "a-short",
      to_account_id: "a-short",
      category_id: null,
      merchant_id: "m1",
      note: "短名称测试",
    }),
    makeTx({
      id: "tx-tip-shortened",
      date: "2026-12-22",
      kind: "transfer",
      amount_cents: 2000,
      account_id: "a1",
      to_account_id: blackHoleId,
      category_id: null,
      merchant_id: null,
      note: "截短转账测试",
    }),
    makeTx({
      id: "tx-tip-long",
      date: "2026-12-21",
      kind: "expense",
      amount_cents: 3000,
      account_id: "a-long",
      to_account_id: null,
      category_id: "c1",
      merchant_id: "m-long",
      note: "超长溢出测试",
    }),
  );

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock.modules,
  });

  await app.waitFor("id:nav-item-transactions");
  await app.press("id:nav-item-transactions");
  await app.waitFor("id:view-transactions");
  await app.waitFor("text:超长溢出测试");
  await app.waitFor("id:tx-account-drill-0");
  await app.waitFor("id:tx-account-drill-1");
  await app.waitFor("id:tx-account-drill-2");

  await app.hover("id:tx-merchant-drill-0");
  await new Promise((resolve) => setTimeout(resolve, 650));
  expect(app.shows("id:tx-merchant-tooltip-0")).toBe(false);

  await app.hover("id:tx-account-drill-0");
  await new Promise((resolve) => setTimeout(resolve, 650));
  expect(app.shows("id:tx-account-tooltip-0")).toBe(false);

  await app.hover("id:tx-to-account-drill-0");
  await new Promise((resolve) => setTimeout(resolve, 650));
  expect(app.shows("id:tx-to-account-tooltip-0")).toBe(false);

  await app.hover("id:tx-account-drill-1");
  await app.waitFor("id:tx-account-tooltip-1");
  expect(app.texts("id:tx-account-tooltip-1")[0]).toBe("招商储蓄");

  await app.hover("id:tx-to-account-drill-1");
  await app.waitFor("id:tx-to-account-tooltip-1");
  expect(app.texts("id:tx-to-account-tooltip-1")[0]).toBe("无(CNY)");

  await app.hover("id:tx-account-drill-2");
  await app.waitFor("id:tx-account-tooltip-2");
  expect(app.texts("id:tx-account-tooltip-2")[0]).toBe(longAccountName);

  await app.hover("id:tx-merchant-drill-2");
  await app.waitFor("id:tx-merchant-tooltip-2");
  expect(app.texts("id:tx-merchant-tooltip-2")[0]).toBe(longMerchantName);
});

test("route date range empty state reset clears route dates across desktop, mobile, filter bar, and escape", async () => {
  resetAllState();
  const mock = createCoreBackendMock();
  for (const tx of mock.txs) {
    tx.date = "2020-01-15";
  }
  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    modules: mock.modules,
  });

  const openEmptyRouteDateRange = async (fromDashboard = true) => {
    if (fromDashboard) {
      await app.press("id:nav-item-dashboard");
      await app.waitFor("id:monthly-view-transactions");
    }
    await app.press("id:monthly-view-transactions");
    await app.waitFor("id:view-transactions");
    await app.waitUntil(() => app.texts("id:tx-total-indicator")[0]?.includes("0") ?? false);
  };

  await app.waitFor("id:desktop-shell");
  await app.waitFor("id:monthly-view-transactions");

  await openEmptyRouteDateRange(false);
  await app.waitFor("text:没有符合条件的交易");
  expect(app.shows("id:tx-filters-reset")).toBe(true);
  expect(app.texts("id:tx-empty-action")).toEqual(["清除筛选"]);
  await app.press("id:tx-empty-action");
  await app.waitUntil(() => app.texts("id:tx-total-indicator")[0]?.includes("4") ?? false);
  expect(app.shows("id:tx-filters-reset")).toBe(false);

  await openEmptyRouteDateRange();
  await app.waitFor("id:tx-filters-reset");
  await app.press("id:tx-filters-reset");
  await app.waitUntil(() => app.texts("id:tx-total-indicator")[0]?.includes("4") ?? false);
  expect(app.shows("id:tx-filters-reset")).toBe(false);

  await openEmptyRouteDateRange();
  await app.keyboard.press("escape");
  await app.waitUntil(() => app.texts("id:tx-total-indicator")[0]?.includes("4") ?? false);
  expect(app.shows("id:tx-filters-reset")).toBe(false);

  await openEmptyRouteDateRange();
  await app.setViewport(390, 844);
  await app.waitFor("id:tx-mobile-list");
  await app.waitFor("text:没有符合条件的交易");
  expect(app.texts("id:tx-mobile-empty-action")).toEqual(["清除筛选"]);
  await app.press("id:tx-mobile-empty-action");
  await app.waitUntil(() => app.texts("id:tx-total-indicator")[0]?.includes("4") ?? false);
  await app.waitFor("id:tx-mobile-card-0");
});

test("TransactionsView adds an expense transaction to items via row menu and prevents duplicates", async () => {
  resetAllState();
  const mock = createCoreBackendMock();
  const createdInputs: Array<Record<string, unknown>> = [];
  const expenseTx = mock.txs.find((t) => t.kind === "expense")!;
  const incomeTx = mock.txs.find((t) => t.kind === "income")!;
  expenseTx.note = "咖啡机";
  const native = mock.modules["ledger-native"] as Record<string, unknown>;
  native["LedgerItem.createItem"] = async (input: Record<string, unknown>) => {
    createdInputs.push(input);
    expenseTx.source = {
      kind: "item",
      entity_id: "item-1",
      display_name: String(input.name ?? ""),
      status: null,
    };
    return "item-1";
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("transactions") },
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.waitFor("id:view-transactions");
  await app.waitFor("text:咖啡机");

  const expenseIdx = mock.txs.findIndex((t) => t.id === expenseTx.id);
  const incomeIdx = mock.txs.findIndex((t) => t.id === incomeTx.id);

  await app.press(`id:tx-row-more-${incomeIdx}`);
  await app.waitFor("id:tx-context-menu");
  expect(app.shows("id:tx-menu-add-item")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:tx-context-menu"));

  await app.press(`id:tx-row-more-${expenseIdx}`);
  await app.waitFor("id:tx-context-menu");
  await app.waitFor("id:tx-menu-add-item");
  expect(app.texts("id:tx-menu-add-item")[0]).toBe("加入物品");
  await app.press("id:tx-menu-add-item");
  await app.waitFor("id:add-item-modal");
  expect(app.value("id:add-item-name-input")).toBe("咖啡机");

  await app.press("id:add-item-submit-btn");
  await app.waitUntil(() => !app.shows("id:add-item-modal"));
  expect(createdInputs).toHaveLength(1);
  expect(createdInputs[0]).toMatchObject({
    name: "咖啡机",
    purchase_date: expenseTx.date,
    total_cost_cents: expenseTx.amount_cents,
    currency_code: expenseTx.currency_code,
    purchase_transaction_id: expenseTx.id,
  });

  await app.press(`id:tx-row-more-${expenseIdx}`);
  await app.waitFor("id:tx-context-menu");
  expect(app.texts("id:tx-menu-add-item")[0]).toBe("已加入物品");
  expect(app.enabled("id:tx-menu-add-item")).toBe(false);
  expect(app.shows("id:add-item-modal")).toBe(false);
});

test("TransactionsView memoized tableRows and merchantItems react to reference updates", async () => {
  resetAllState();
  const mock = createCoreBackendMock();
  const latte = mock.txs.find((t) => t.id === "tx1");
  if (latte) latte.date = todayIsoDate();
  const native = mock.modules["ledger-native"] as Record<string, unknown>;
  const origListMerchants = native["LedgerMerchants.listMerchants"] as () => Promise<Merchant[]>;
  let merchantName = "星巴克";
  let eventSeq = 1;
  let emitEvents:
    | ((batch: {
        seq: number;
        events: Array<{ seq: number; event: string; payload?: unknown }>;
      }) => void)
    | null = null;
  native["LedgerRuntime.latestEventSeq"] = () => eventSeq;
  native["LedgerRuntime.waitEvents"] = () =>
    new Promise((resolve) => {
      emitEvents = resolve as typeof emitEvents;
    });
  native["LedgerMerchants.listMerchants"] = async () => {
    const list = await origListMerchants();
    return list.map((m) => (m.id === "m1" ? { ...m, name: merchantName } : m));
  };

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("transactions") },
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.waitFor("id:view-transactions");
  await app.waitFor("text:星巴克");
  await app.waitUntil(() => emitEvents !== null);

  merchantName = "星巴克臻选";
  eventSeq += 1;
  const resolveRefEvent = emitEvents!;
  emitEvents = null;
  resolveRefEvent({
    seq: eventSeq,
    events: [{ seq: eventSeq, event: "ledger:changed", payload: { kinds: ["merchants"] } }],
  });
  await app.waitFor("text:星巴克臻选");

  await app.press("id:tx-filter-merchant");
  await app.waitFor("role:option");
  expect(app.texts("role:option").some((txt) => txt.includes("星巴克臻选"))).toBe(true);
});

test("TransactionsView memoized columns, rows, and filter items render English locale", async () => {
  resetAllState();
  const mock = createCoreBackendMock();
  const latte = mock.txs.find((t) => t.id === "tx1");
  if (latte) latte.date = todayIsoDate();

  const enApp = await open("../App.tsx", {
    locale: "en",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    storage: {
      last_route_name: JSON.stringify("transactions"),
      locale_setting: JSON.stringify("en"),
    },
    modules: mock.modules,
  });

  await enApp.waitFor("id:desktop-shell");
  await enApp.waitFor("id:view-transactions");
  await enApp.waitFor("text:Merchant");
  await enApp.waitFor("text:Expense");

  await enApp.press("id:tx-filter-category");
  await enApp.waitFor("text:Uncategorized");
});

test("TransactionModal sidebar splits premium and claim and removes policy field from daily tabs", async () => {
  resetAllState();
  const mock = createCoreBackendMock();
  const native = mock.modules["ledger-native"] as Record<string, unknown>;
  native["LedgerPolicy.listPolicies"] = async () => [
    {
      id: "pol-1",
      insurer_id: "ins-1",
      policy_number: "P-2026-01",
      product_name: "重疾险",
      start_date: "2026-01-01",
      end_date: "2036-01-01",
      coverage_amount_cents: 50000000,
      coverage_currency_code: "CNY",
      note: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "dev1",
      is_deleted: false,
    },
  ];
  mock.txs.push(
    makeTx({
      id: "tx-inflow",
      date: "2026-12-16",
      kind: "income",
      amount_cents: 200000,
      account_id: "a1",
      category_id: "c3",
      merchant_id: null,
      policy_id: "pol-1",
      note: "保单理赔款",
    }),
  );

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("transactions") },
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.waitFor("id:view-transactions");

  await app.press("id:tx-create-btn");
  await app.waitFor("id:tx-form-dialog");
  await app.waitFor("id:tx-form-kind-sidebar");
  expect(app.shows("id:tx-form-kind-strip")).toBe(false);
  expect(app.shows("text:日常")).toBe(true);
  expect(app.shows("text:专项")).toBe(true);
  await app.waitFor("id:tx-form-kind-premium");
  await app.waitFor("id:tx-form-kind-claim");
  const expenseLayout = app.layout("id:tx-form-dialog");

  expect(app.shows("id:tx-form-policy")).toBe(false);
  expect(app.shows("id:tx-form-merchant")).toBe(true);

  await app.keyboard.press("alt+2");
  await app.waitUntil(() => app.texts("id:tx-form-title")[0]?.includes("收入") ?? false);
  expect(app.shows("id:tx-form-policy")).toBe(false);
  expect(app.shows("id:tx-form-merchant")).toBe(true);

  await app.keyboard.press("alt+3");
  await app.waitFor("id:tx-form-to-account");
  expect(app.shows("id:tx-form-policy")).toBe(false);

  await app.keyboard.press("alt+4");
  await app.waitFor("id:tx-form-policy");
  expect(app.texts("id:tx-form-title")[0]).toBe("记一笔 · 保费");
  expect(app.shows("id:tx-form-merchant")).toBe(false);
  expect(app.shows("id:tx-form-funding-toggle")).toBe(false);
  const premiumLayout = app.layout("id:tx-form-dialog");
  expect(premiumLayout?.height).toBe(expenseLayout?.height);
  expect(premiumLayout?.y).toBe(expenseLayout?.y);

  await app.type("id:tx-form-amount", "3000.00");
  await app.press("id:tx-form-submit");
  await app.waitFor("id:tx-form-error");
  expect(app.texts("id:tx-form-error")[0]).toContain("请选择保单");

  await app.press("id:tx-form-policy");
  await app.waitFor("text:重疾险 (P-2026-01)");
  await app.press("text:重疾险 (P-2026-01)");
  await app.type("id:tx-form-note", "年度重疾保费");
  await app.press("id:tx-form-submit");
  await app.waitUntil(() => !app.shows("id:tx-form-dialog"));

  const created = mock.txs.find((t) => t.note === "年度重疾保费");
  expect(created).toBeDefined();
  expect(created?.kind).toBe("expense");
  expect(created?.policy_id).toBe("pol-1");
  expect(created?.merchant_id).toBeNull();

  await app.press("id:tx-create-btn");
  await app.waitFor("id:tx-form-dialog");
  await app.keyboard.press("alt+5");
  await app.waitUntil(() => app.texts("id:tx-form-title")[0] === "记一笔 · 理赔");
  expect(app.shows("id:tx-form-merchant")).toBe(false);
  expect(app.shows("id:tx-form-funding-toggle")).toBe(false);
  await app.type("id:tx-form-amount", "500.00");
  await app.press("id:tx-form-policy");
  await app.waitFor("text:重疾险 (P-2026-01)");
  await app.press("text:重疾险 (P-2026-01)");
  await app.type("id:tx-form-note", "门诊理赔");
  await app.press("id:tx-form-submit");
  await app.waitUntil(() => !app.shows("id:tx-form-dialog"));

  const createdInflow = mock.txs.find((t) => t.note === "门诊理赔");
  expect(createdInflow).toBeDefined();
  expect(createdInflow?.kind).toBe("income");
  expect(createdInflow?.policy_id).toBe("pol-1");
  expect(createdInflow?.merchant_id).toBeNull();

  await app.waitFor("text:年度重疾保费");
  await app.press("text:年度重疾保费");
  await app.press("text:年度重疾保费");
  await app.waitFor("id:tx-form-dialog");
  await app.waitFor("id:tx-form-policy");
  expect(app.shows("id:tx-form-merchant")).toBe(false);
  await app.clear("id:tx-form-note");
  await app.type("id:tx-form-note", "年度重疾保费-已改");
  await app.press("id:tx-form-submit");
  await app.waitUntil(() => !app.shows("id:tx-form-dialog"));
  expect(created?.note).toBe("年度重疾保费-已改");
  expect(created?.policy_id).toBe("pol-1");
  expect(created?.merchant_id).toBeNull();

  await app.waitFor("text:保单理赔款");
  await app.press("text:保单理赔款");
  await app.press("text:保单理赔款");
  await app.waitFor("id:tx-form-dialog");
  await app.waitFor("id:tx-form-policy");
  expect(app.shows("id:tx-form-merchant")).toBe(false);
  await app.clear("id:tx-form-note");
  await app.type("id:tx-form-note", "保单理赔款-已改");
  await app.press("id:tx-form-submit");
  await app.waitUntil(() => !app.shows("id:tx-form-dialog"));
  const inflow = mock.txs.find((t) => t.id === "tx-inflow");
  expect(inflow?.note).toBe("保单理赔款-已改");
  expect(inflow?.policy_id).toBe("pol-1");
  expect(inflow?.merchant_id).toBeNull();
});

test("TransactionModal premium mode shows empty policy hint when no policies exist", async () => {
  resetAllState();
  const mock = createCoreBackendMock();
  const native = mock.modules["ledger-native"] as Record<string, unknown>;
  native["LedgerPolicy.listPolicies"] = async () => [];

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("transactions") },
    modules: mock.modules,
  });

  await app.waitFor("id:desktop-shell");
  await app.waitFor("id:view-transactions");
  await app.press("id:tx-create-btn");
  await app.waitFor("id:tx-form-dialog");
  await app.press("id:tx-form-kind-premium");
  await app.waitFor("id:tx-form-policy");
  expect(app.shows("text:暂无可用保单，请先在保单页新建")).toBe(true);
});

test("TransactionModal uses horizontal pill strip instead of sidebar on phone tier", async () => {
  resetAllState();
  const mock = createCoreBackendMock();

  const app = await open("../App.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 360,
    height: 780,
    colorScheme: "light",
    storage: { last_route_name: JSON.stringify("transactions") },
    modules: mock.modules,
  });

  await app.waitFor("id:view-transactions");
  await app.press("id:tx-mobile-fab");
  await app.waitFor("id:tx-fab-create-expense");
  await app.press("id:tx-fab-create-expense");
  await app.waitFor("id:tx-form-dialog");
  await app.waitFor("id:tx-form-kind-strip");
  expect(app.shows("id:tx-form-kind-sidebar")).toBe(false);
  await app.press("id:tx-form-kind-claim");
  await app.waitFor("id:tx-form-policy");
  expect(app.shows("id:tx-form-merchant")).toBe(false);
});
