import { describe, it, expect, vi, beforeEach } from "vitest";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { fireProp } from "@ledger/test-support/component-vm";
import { mount, flushPromises } from "@vue/test-utils";
import { NDialogProvider, NDropdown, NForm, NModal } from "naive-ui";
import { h } from "vue";
import AccountsView from "@/views/AccountsView.vue";
import { formatAmount } from "@ledger/money";
import type { Account, AccountBalance } from "@ledger/types";

const pushMock = vi.fn();
vi.mock("vue-router", () => ({
  useRouter: () => ({ push: pushMock }),
}));

function makeAccount(overrides: Partial<Account>): Account {
  return {
    id: "acc-credit",
    name: "招行信用卡",
    type: "credit",
    currency_code: "CNY",
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
    is_hidden: false,
    is_archived: false,
    credit_limit_cents: 5_000_000,
    statement_day: 5,
    due_day: 25,
    ...overrides,
  };
}

const rows: AccountBalance[] = [
  { account: makeAccount({}), balance_cents: -320_000 },
  {
    account: makeAccount({ id: "acc-archived", name: "旧信用卡", is_archived: true }),
    balance_cents: -100_000,
  },
  {
    account: makeAccount({
      id: "acc-cash",
      name: "现金",
      type: "cash",
      credit_limit_cents: undefined,
      statement_day: undefined,
      due_day: undefined,
    }),
    balance_cents: 1000,
  },
];

beforeEach(async () => {
  pushMock.mockReset();
  await wireInvokeSeam({
    defaults: { list_account_balances: rows },
    overrides: { list_accounts: rows.map((r) => r.account) },
    refreshReferenceStores: true,
  }).ready;
});

function mountView() {
  return mount(NDialogProvider, { slots: { default: () => h(AccountsView) } });
}

function rowMenu(wrapper: ReturnType<typeof mount>) {
  return wrapper
    .findAllComponents(NDropdown)
    .find((d) =>
      (d.props("options") as Array<{ key?: string }>).some(
        (o) => o.key === "edit" || o.key === "restore" || o.key === "view-profile",
      ),
    )!;
}

function menuKeys(wrapper: ReturnType<typeof mount>) {
  return (rowMenu(wrapper).props("options") as Array<{ key: string }>).map((o) => o.key);
}

function profileModal(wrapper: ReturnType<typeof mount>) {
  return wrapper.findAllComponents(NModal).find((m) => m.props("title") === "信用卡档案")!;
}

function profileForm(wrapper: ReturnType<typeof mount>) {
  const form = wrapper
    .findAllComponents(NForm)
    .find((f) => f.text().includes("额度使用") || f.text().includes("招行信用卡"));
  if (!form) throw new Error("profile form not found");
  return form;
}

describe("AccountsView 信用卡只读档案入口（#2548）", () => {
  it("未归档信用卡行菜单含「查看档案」，非信用卡行不含", async () => {
    const wrapper = mountView();
    await flushPromises();
    await wrapper.findAll('button[aria-label="更多操作"]')[0].trigger("click");
    await flushPromises();
    expect(menuKeys(wrapper)).toContain("view-profile");
    const label = (rowMenu(wrapper).props("options") as Array<{ key: string; label: string }>).find(
      (o) => o.key === "view-profile",
    );
    expect(label?.label).toBe("查看档案");

    await wrapper.findAll('button[aria-label="更多操作"]')[1].trigger("click");
    await flushPromises();
    expect(menuKeys(wrapper), "现金行无档案入口").not.toContain("view-profile");
  });

  it("已归档信用卡亦可查看档案（菜单不止恢复/删除）", async () => {
    const wrapper = mountView();
    await flushPromises();
    await wrapper.find('[data-testid="accounts-archived-toggle"]').trigger("click");
    await flushPromises();
    const archivedCard = wrapper.find('[data-testid="accounts-archived-card"]');
    await archivedCard.find('button[aria-label="更多操作"]').trigger("click");
    await flushPromises();
    expect(menuKeys(wrapper)).toEqual([
      "view",
      "view-profile",
      "restore",
      "menu-divider",
      "delete",
    ]);
  });

  it("点「查看档案」打开只读档案：额度/已用/可用/下次节点齐全且无写控件", async () => {
    const wrapper = mountView();
    await flushPromises();
    await wrapper.findAll('button[aria-label="更多操作"]')[0].trigger("click");
    await flushPromises();
    fireProp(rowMenu(wrapper), "onSelect", "view-profile");
    await flushPromises();

    const modal = profileModal(wrapper);
    expect(modal.props("show")).toBe(true);
    const text = profileForm(wrapper).text();
    expect(text).toContain("招行信用卡");
    expect(text).toContain("信用额度");
    const CNY = { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 };
    expect(text).toContain(formatAmount(5_000_000, CNY));
    expect(text).toContain(formatAmount(320_000, CNY));
    expect(text).toContain(formatAmount(4_680_000, CNY));
    expect(text).toContain("使用率 6%");
    expect(text).toContain("下次账单节点");
    const dates = text.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
    expect(dates.length).toBeGreaterThanOrEqual(2);
    expect(profileForm(wrapper).findAll("input")).toHaveLength(0);
    expect(text).not.toContain("保存");
  });

  it("未设额度/双日的信用卡档案显示未设置口径，不编造数字", async () => {
    await wireInvokeSeam({
      defaults: {
        list_account_balances: [
          {
            account: makeAccount({
              credit_limit_cents: undefined,
              statement_day: undefined,
              due_day: undefined,
            }),
            balance_cents: -500,
          },
        ],
      },
      overrides: {
        list_accounts: [
          makeAccount({
            credit_limit_cents: undefined,
            statement_day: undefined,
            due_day: undefined,
          }),
        ],
      },
      refreshReferenceStores: true,
    }).ready;
    const wrapper = mountView();
    await flushPromises();
    await wrapper.findAll('button[aria-label="更多操作"]')[0].trigger("click");
    await flushPromises();
    fireProp(rowMenu(wrapper), "onSelect", "view-profile");
    await flushPromises();
    const text = profileForm(wrapper).text();
    expect(text).toContain("尚未填写信用额度");
    expect(text).toContain("尚未填写账单日与还款日");
  });
});
