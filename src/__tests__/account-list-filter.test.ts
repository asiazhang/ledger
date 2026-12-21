import { describe, expect, it } from "vitest";
import {
  compareBalanceRows,
  filterAccountBalances,
  formatPerCurrencySummary,
  summarizeByCurrency,
} from "@/accounts/account-list-filter";
import { buildAccountColumns } from "@/accounts/account-columns";
import type { Account, AccountBalance, Currency } from "@ledger/types";

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: "acc-1",
    name: "现金",
    type: "cash",
    currency_code: "CNY",
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    is_hidden: false,
    is_archived: false,
    ...overrides,
  };
}

function makeRow(overrides: Partial<Account>, balanceCents: number): AccountBalance {
  return { account: makeAccount(overrides), balance_cents: balanceCents };
}

const rows: AccountBalance[] = [
  makeRow({ id: "a1", name: "招行卡", type: "bank", currency_code: "CNY" }, 1000),
  makeRow({ id: "a2", name: "美元钱包", type: "ewallet", currency_code: "USD" }, 2000),
  makeRow({ id: "a3", name: "Cash USD", type: "cash", currency_code: "USD" }, 300),
  makeRow({ id: "a4", name: "卡里现金", type: "credit", currency_code: "CNY" }, -500),
];

describe("filterAccountBalances（#2546 主表搜索/类型/币种筛选）", () => {
  it("名称搜索大小写不敏感、空搜索不过滤", () => {
    expect(
      filterAccountBalances(rows, { search: "cash", type: null, currencyCode: null }).map(
        (r) => r.account.id,
      ),
    ).toEqual(["a3"]);
    expect(
      filterAccountBalances(rows, { search: "  ", type: null, currencyCode: null }),
    ).toHaveLength(4);
    expect(
      filterAccountBalances(rows, { search: "卡", type: null, currencyCode: null }).map(
        (r) => r.account.id,
      ),
    ).toEqual(["a1", "a4"]);
  });

  it("类型与币种条件同时生效（AND）", () => {
    expect(
      filterAccountBalances(rows, { search: "", type: "ewallet", currencyCode: "USD" }).map(
        (r) => r.account.id,
      ),
    ).toEqual(["a2"]);
    expect(
      filterAccountBalances(rows, { search: "", type: "ewallet", currencyCode: "CNY" }),
    ).toEqual([]);
    expect(
      filterAccountBalances(rows, { search: "", type: null, currencyCode: "CNY" }).map(
        (r) => r.account.id,
      ),
    ).toEqual(["a1", "a4"]);
  });
});

describe("summarizeByCurrency / formatPerCurrencySummary（#2546 按币种汇总，绝不跨币种相加）", () => {
  it("按币种分组计数与求和，跨币种不相加", () => {
    expect(summarizeByCurrency(rows)).toEqual([
      { code: "CNY", count: 2, totalCents: 500 },
      { code: "USD", count: 2, totalCents: 2300 },
    ]);
    expect(summarizeByCurrency([])).toEqual([]);
  });

  it("格式化文案含各币种合计且不出现跨币种假合计", () => {
    const getCurrency = (code: string): Currency | undefined =>
      code === "USD"
        ? { code, name: "美元", symbol: "$", decimal_places: 2 }
        : { code, name: "人民币", symbol: "¥", decimal_places: 2 };
    const text = formatPerCurrencySummary(rows, getCurrency);
    expect(text).toContain("2 个账户 · 合计 ¥5");
    expect(text).toContain("2 个账户 · 合计 $23");
    expect(text).not.toContain("¥28");
  });
});

describe("compareBalanceRows（#2546 混币种排序口径：先币种分组、组内才比面值）", () => {
  it("$2000 与 ¥2000 不再并列：按币种代码分组后组内按余额排序", () => {
    const usd2000 = makeRow({ id: "u", currency_code: "USD" }, 200_000);
    const cny2000 = makeRow({ id: "c", currency_code: "CNY" }, 200_000);
    const cny100 = makeRow({ id: "c1", currency_code: "CNY" }, 10_000);
    const sorted = [usd2000, cny2000, cny100].sort(compareBalanceRows).map((r) => r.account.id);
    expect(sorted).toEqual(["c1", "c", "u"]);
    expect(compareBalanceRows(usd2000, cny2000)).not.toBe(0);
  });

  it("余额列 sorter 使用该口径（桌面/移动两档）", () => {
    for (const isMobile of [false, true]) {
      const columns = buildAccountColumns({
        isMobile,
        warningColor: "#f0a020",
        subTextColor: "#767c82",
        surfaceColor: "#ffffff",
        getCurrency: () => undefined,
        accountTypeLabel: () => "现金",
        onOpenMenu: () => {},
      }) as Array<{ key?: string; sorter?: (a: AccountBalance, b: AccountBalance) => number }>;
      const sorter = columns.find((c) => c.key === "balance_cents")?.sorter;
      expect(sorter).toBeTypeOf("function");
      const usd = makeRow({ currency_code: "USD" }, 100);
      const cny = makeRow({ currency_code: "CNY" }, 999_999);
      expect(sorter!(usd, cny)).toBeGreaterThan(0);
      expect(sorter!(cny, usd)).toBeLessThan(0);
    }
  });
});
