import { describe, it, expect, vi, beforeEach } from "vitest";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { NCard, NDialogProvider } from "naive-ui";
import { h } from "vue";
import AccountsView from "@/views/AccountsView.vue";
import { useReportsSessionStore } from "@/reports/reports-session";
import type { Account, AccountBalance, Currency } from "@ledger/types";

const pushMock = vi.fn();
vi.mock("vue-router", () => ({
  useRouter: () => ({ push: pushMock }),
}));

function makeAccount(overrides: Partial<Account>): Account {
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

const CNY: Currency = { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 };
const USD: Currency = { code: "USD", name: "美元", symbol: "$", decimal_places: 2 };

const rows: AccountBalance[] = [
  {
    account: makeAccount({ id: "a1", name: "招行卡", type: "bank", currency_code: "CNY" }),
    balance_cents: 1000,
  },
  {
    account: makeAccount({ id: "a2", name: "美元钱包", type: "ewallet", currency_code: "USD" }),
    balance_cents: 2000,
  },
  {
    account: makeAccount({ id: "a3", name: "Cash USD", type: "cash", currency_code: "USD" }),
    balance_cents: 300,
  },
];

beforeEach(async () => {
  pushMock.mockReset();
  useReportsSessionStore().resetToDefault();
  await wireInvokeSeam({
    defaults: { list_account_balances: rows, list_currencies: [CNY, USD] },
    overrides: { list_accounts: rows.map((r) => r.account) },
    refreshReferenceStores: true,
  }).ready;
});

function mountView() {
  return mount(NDialogProvider, { slots: { default: () => h(AccountsView) } });
}

function listCard(wrapper: ReturnType<typeof mount>) {
  return wrapper.findAllComponents(NCard).find((c) => c.props("title") === "账户列表")!;
}

describe("AccountsView 主表筛选与按币种汇总（#2546 删除即变红）", () => {
  it("头部按币种汇总与全部在用行求和一致，且不跨币种相加", async () => {
    const wrapper = mountView();
    await flushPromises();
    const summary = wrapper.find('[data-testid="accounts-main-summary"]').text();
    expect(summary).toContain("1 个账户 · 合计 ¥10");
    expect(summary).toContain("2 个账户 · 合计 $23");
    expect(summary).not.toContain("¥33");
  });

  it("名称搜索定位目标账户，其余行消失；汇总随筛选同步变化", async () => {
    const wrapper = mountView();
    await flushPromises();
    wrapper.findComponent('[data-testid="accounts-search"]').vm.$emit("update:value", "美元");
    await flushPromises();
    const card = listCard(wrapper);
    expect(card.findAll("tbody tr")).toHaveLength(1);
    expect(card.text()).toContain("美元钱包");
    expect(card.text()).not.toContain("招行卡");
    const summary = wrapper.find('[data-testid="accounts-main-summary"]').text();
    expect(summary).toContain("1 个账户 · 合计 $20");
    expect(summary).not.toContain("¥10");
  });

  it("类型筛选与币种筛选定位目标账户", async () => {
    const wrapper = mountView();
    await flushPromises();
    wrapper.findComponent('[data-testid="accounts-filter-type"]').vm.$emit("update:value", "cash");
    await flushPromises();
    let card = listCard(wrapper);
    expect(card.findAll("tbody tr")).toHaveLength(1);
    expect(card.text()).toContain("Cash USD");

    wrapper.findComponent('[data-testid="accounts-filter-type"]').vm.$emit("update:value", "");
    wrapper
      .findComponent('[data-testid="accounts-filter-currency"]')
      .vm.$emit("update:value", "CNY");
    await flushPromises();
    card = listCard(wrapper);
    expect(card.findAll("tbody tr")).toHaveLength(1);
    expect(card.text()).toContain("招行卡");
  });

  it("无匹配时主表显示无匹配引导而非空白", async () => {
    const wrapper = mountView();
    await flushPromises();
    wrapper
      .findComponent('[data-testid="accounts-search"]')
      .vm.$emit("update:value", "不存在的账户");
    await flushPromises();
    const guide = wrapper.find('[data-testid="accounts-no-match-guide"]');
    expect(guide.exists()).toBe(true);
    expect(guide.text()).toContain("没有符合筛选条件");
  });

  it("报表入口直达资产负债表页签", async () => {
    const wrapper = mountView();
    await flushPromises();
    await wrapper.find('[data-testid="accounts-balance-sheet-link"]').trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "reports" });
    expect(useReportsSessionStore().activeTab).toBe("balanceSheet");
  });

  it("混币种时显示排序口径提示", async () => {
    const wrapper = mountView();
    await flushPromises();
    const hint = wrapper.find('[data-testid="accounts-mixed-currency-sort-hint"]');
    expect(hint.exists()).toBe(true);
    expect(hint.text()).toContain("不跨币种比较面值");
  });
});
