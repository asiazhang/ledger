import { colorScheme, mount, setColorScheme, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import {
  periodToDateRange,
  type AccountRecord,
  type CategoryRecord,
  type LedgerApiClient,
  type TransactionRecord,
} from "./ledgerApi";
import { TransactionsStakeView } from "./TransactionsStakeView";

const TEST_CATEGORIES: CategoryRecord[] = [
  {
    id: "cat-food",
    name: "餐饮美食",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 1,
    is_deleted: false,
  },
  {
    id: "cat-coffee",
    name: "咖啡茶饮",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 2,
    is_deleted: false,
  },
  {
    id: "cat-transit",
    name: "地铁公交",
    kind: "expense",
    parent_id: null,
    icon: null,
    sort_order: 3,
    is_deleted: false,
  },
  {
    id: "cat-salary",
    name: "工资收入",
    kind: "income",
    parent_id: null,
    icon: null,
    sort_order: 4,
    is_deleted: false,
  },
];

const TEST_ACCOUNTS: AccountRecord[] = [
  { id: "acc-cmb", name: "招行信用卡", type: "credit", currency_code: "CNY" },
  { id: "acc-wx", name: "微信零钱", type: "cash", currency_code: "CNY" },
  { id: "acc-ali", name: "支付宝余额", type: "bank", currency_code: "CNY" },
];

function makeSeedTransactions(): TransactionRecord[] {
  const items: TransactionRecord[] = [];
  for (let i = 0; i < 250; i++) {
    const isIncome = i % 15 === 0;
    const isCoffee = !isIncome && i % 5 === 1;
    const month = i < 220 ? "12" : "11";
    const day = String(30 - (i % 28)).padStart(2, "0");
    items.push({
      id: `tx-${String(i + 1).padStart(4, "0")}`,
      kind: isIncome ? "income" : "expense",
      amount_cents: isIncome ? 1850000 : isCoffee ? 3800 : 1200 + (i % 40) * 100,
      currency_code: "CNY",
      amount_native_cents: isIncome ? 1850000 : isCoffee ? 3800 : 1200 + (i % 40) * 100,
      account_id: isIncome ? "acc-ali" : isCoffee ? "acc-wx" : "acc-cmb",
      to_account_id: null,
      funding_account_id: null,
      category_id: isIncome ? "cat-salary" : isCoffee ? "cat-coffee" : "cat-food",
      merchant_id: null,
      policy_id: null,
      loan_id: null,
      refund_of_transaction_id: null,
      note: isIncome
        ? `十二月工资 #${i + 1}`
        : isCoffee
          ? `手冲咖啡 #${i + 1}`
          : `工作餐 #${i + 1}`,
      source_order_no: i % 3 === 0 ? `ORD-${1000 + i}` : null,
      date: `2025-${month}-${day}`,
      created_at: "2025-12-01T00:00:00Z",
      updated_at: "2025-12-01T00:00:00Z",
      version: 1,
      device_id: "test-device",
      is_deleted: false,
      source: null,
    });
  }
  return items;
}

function summarize(list: TransactionRecord[]) {
  let income = 0;
  let expense = 0;
  let transfer = 0;
  for (const r of list) {
    if (r.kind === "income" || r.kind === "dividend") income += r.amount_native_cents;
    else if (r.kind === "expense") expense += r.amount_native_cents;
    else if (r.kind === "refund") expense -= r.amount_native_cents;
    else if (r.kind === "transfer") transfer += r.amount_native_cents;
  }
  return {
    income_net_cents: income,
    expense_net_cents: expense,
    transfer_cents: transfer,
    buy_cents: 0,
    sell_cents: 0,
  };
}

function createStubClient(shouldFailPut: () => boolean): LedgerApiClient {
  let store = makeSeedTransactions();

  const filterByRange = (list: TransactionRecord[], from?: string | null, to?: string | null) =>
    list.filter((r) => {
      if (r.is_deleted) return false;
      if (from && r.date < from) return false;
      if (to && r.date > to) return false;
      return true;
    });

  return {
    baseUrl: "http://stub.local",
    async listTransactions(params) {
      const matched = filterByRange(store, params.from, params.to);
      const start = (params.page - 1) * params.pageSize;
      return {
        data: {
          items: matched.slice(start, start + params.pageSize),
          total: matched.length,
          summary: summarize(matched),
        },
        metrics: { endpoint: "GET /api/v1/transactions", totalMs: 2.1, parseMs: 0.4, bytes: 24576 },
      };
    },
    async searchTransactions(params) {
      const q = params.query.trim().toLowerCase();
      const matched = filterByRange(store, params.dateFrom, params.dateTo).filter(
        (r) => !q || (r.note ?? "").toLowerCase().includes(q),
      );
      const start = (params.page - 1) * params.pageSize;
      return {
        data: {
          items: matched.slice(start, start + params.pageSize),
          total: matched.length,
          summary: summarize(matched),
        },
        metrics: {
          endpoint: "GET /api/v1/transactions/search",
          totalMs: 4.5,
          parseMs: 0.3,
          bytes: 8192,
        },
      };
    },
    async getTransaction(id) {
      const found = store.find((r) => r.id === id && !r.is_deleted);
      if (!found) throw new Error(`交易不存在: ${id}`);
      return {
        data: { ...found },
        metrics: {
          endpoint: "GET /api/v1/transactions/{id}",
          totalMs: 1.0,
          parseMs: 0.1,
          bytes: 420,
        },
      };
    },
    async updateTransaction(id, payload) {
      if (shouldFailPut()) {
        throw new Error("模拟服务端校验拒绝（api.test-reject）");
      }
      const idx = store.findIndex((r) => r.id === id && !r.is_deleted);
      if (idx < 0) throw new Error(`交易不存在: ${id}`);
      const updated: TransactionRecord = {
        ...store[idx],
        ...payload,
        amount_native_cents: payload.amount_cents,
        version: store[idx].version + 1,
      };
      store = store.map((r, i) => (i === idx ? updated : r));
      return {
        data: { ...updated },
        metrics: {
          endpoint: "PUT /api/v1/transactions/{id}",
          totalMs: 2.3,
          parseMs: 0.1,
          bytes: 450,
        },
      };
    },
    async deleteTransaction(id) {
      store = store.map((r) => (r.id === id ? { ...r, is_deleted: true } : r));
      return {
        data: { id },
        metrics: {
          endpoint: "DELETE /api/v1/transactions/{id}",
          totalMs: 1.8,
          parseMs: 0.1,
          bytes: 32,
        },
      };
    },
    async listCategories() {
      return {
        data: TEST_CATEGORIES,
        metrics: { endpoint: "GET /api/v1/categories", totalMs: 0.8, parseMs: 0.1, bytes: 600 },
      };
    },
    async listAccounts() {
      return {
        data: TEST_ACCOUNTS,
        metrics: { endpoint: "GET /api/v1/accounts", totalMs: 0.7, parseMs: 0.1, bytes: 480 },
      };
    },
  };
}

function TransactionsTestApp() {
  const dark = signal(colorScheme() === "dark");
  const failPut = signal(false);
  const client = createStubClient(() => failPut());
  const sampleRange = periodToDateRange("month", "2025-12");

  return (
    <View class="flex-1 bg-background px-4 py-3 gap-2.5">
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-[14px] font-semibold text-foreground">
          交易列表立桩测试（{sampleRange.from} ~ {sampleRange.to}）
        </Text>
        <View class="flex-row items-center gap-2">
          <Button
            testID="toggle-fail-put"
            class="h-7 rounded-[6px] border border-border bg-card px-2.5 items-center justify-center"
            onPress={() => failPut.set(!failPut())}
          >
            <Text class="text-[11px] text-foreground">
              {failPut() ? "PUT 失败模式：开" : "PUT 失败模式：关"}
            </Text>
          </Button>
          <Button
            testID="theme-toggle-btn"
            class="h-7 rounded-[6px] border border-border bg-card px-2.5 items-center justify-center"
            onPress={() => {
              const next = dark() ? "light" : "dark";
              dark.set(next === "dark");
              setColorScheme(next);
            }}
          >
            <Text class="text-[11px] text-foreground">{dark() ? "☀ 浅色" : "☾ 深色"}</Text>
          </Button>
        </View>
      </View>

      <TransactionsStakeView
        apiClient={client}
        initialPeriodUnit="month"
        initialPeriodValue="2025-12"
        searchDebounceMs={0}
      />
    </View>
  );
}

mount(TransactionsTestApp);
