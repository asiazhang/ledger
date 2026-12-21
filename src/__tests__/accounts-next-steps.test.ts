import { describe, it, expect, vi, beforeEach } from "vitest";
import { lastInvokeArgs, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { fireProp } from "@ledger/test-support/component-vm";
import { mount, flushPromises } from "@vue/test-utils";
import { NDialogProvider, NDropdown, NForm, NInput, NInputNumber, NModal } from "naive-ui";
import { h } from "vue";
import AccountsView from "@/views/AccountsView.vue";
import type { AccountBalance } from "@ledger/types";
import { makeAccount } from "./factories";

const pushMock = vi.fn();
vi.mock("vue-router", () => ({
  useRouter: () => ({ push: pushMock }),
}));

const existing: AccountBalance[] = [
  { account: makeAccount({ name: "现金", type: "cash" }), balance_cents: 1000 },
];

beforeEach(async () => {
  pushMock.mockReset();
  await wireInvokeSeam({
    defaults: {
      list_account_balances: existing,
      create_account: null,
      adjust_account_balance: null,
    },
    overrides: { list_accounts: existing.map((r) => r.account) },
    refreshReferenceStores: true,
  }).ready;
});

function mountView() {
  return mount(NDialogProvider, { slots: { default: () => h(AccountsView) } });
}

async function createAccountNamed(wrapper: ReturnType<typeof mount>, name: string) {
  const createForm = wrapper.findAllComponents(NForm)[0];
  createForm.findComponent(NInput).vm.$emit("update:value", name);
  const add = createForm.findAll("button").find((b) => b.text().trim() === "添加")!;
  await add.trigger("click");
  await flushPromises();
}

describe("AccountsView 首个账户下一步引导（#2553）", () => {
  it("空账本建首个账户后出现可关闭引导，点「去记一笔」直达交易页", async () => {
    let balances: AccountBalance[] = [];
    await wireInvokeSeam({
      defaults: { create_account: null },
      overrides: {
        list_account_balances: () => balances,
        list_accounts: () => balances.map((r) => r.account),
        create_account: () => {
          balances = [
            { account: makeAccount({ name: "第一张卡", type: "cash" }), balance_cents: 0 },
          ];
          return Promise.resolve(null);
        },
      },
      refreshReferenceStores: true,
    }).ready;
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.find('[data-testid="accounts-first-guide"]').exists()).toBe(false);

    await createAccountNamed(wrapper, "第一张卡");
    expect(lastInvokeArgs("create_account")).toBeTruthy();

    const guide = wrapper.find('[data-testid="accounts-first-guide"]');
    expect(guide.exists()).toBe(true);
    expect(guide.text()).toContain("去记一笔");

    await wrapper.find('[data-testid="accounts-first-guide-transactions"]').trigger("click");
    expect(pushMock).toHaveBeenCalledWith({ name: "transactions" });

    await wrapper.find('[data-testid="accounts-first-guide"] .n-alert__close').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="accounts-first-guide"]').exists()).toBe(false);
  });

  it("已有账户时再建账户不出现首个账户引导（不误伤）", async () => {
    const wrapper = mountView();
    await flushPromises();
    await createAccountNamed(wrapper, "第二张卡");
    expect(wrapper.find('[data-testid="accounts-first-guide"]').exists()).toBe(false);
  });
});

describe("AccountsView 调整余额后快捷回看（#2553）", () => {
  function rowMenu(wrapper: ReturnType<typeof mount>) {
    return wrapper
      .findAllComponents(NDropdown)
      .find((d) => (d.props("options") as Array<{ key?: string }>).some((o) => o.key === "edit"))!;
  }

  it("调整成功后出现快捷回看入口，直达该账户流水；可关闭", async () => {
    const wrapper = mountView();
    await flushPromises();
    await wrapper.findAll('button[aria-label="更多操作"]')[0].trigger("click");
    await flushPromises();
    fireProp(rowMenu(wrapper), "onSelect", "adjust-balance");
    await flushPromises();

    const adjustModal = wrapper
      .findAllComponents(NModal)
      .find((m) => m.props("title") === "调整余额")!;
    expect(adjustModal.props("show")).toBe(true);
    const adjustForm = wrapper.findAllComponents(NForm).find((f) => f.text().includes("目标余额"))!;
    adjustForm.findComponent(NInputNumber).vm.$emit("update:value", 20);
    await flushPromises();
    const confirm = adjustForm.findAll("button").find((b) => b.text() === "确认调整")!;
    expect((confirm.element as HTMLButtonElement).disabled).toBe(false);
    await confirm.trigger("click");
    await flushPromises();
    expect(lastInvokeArgs("adjust_account_balance")).toMatchObject({
      id: "acc-1",
      input: { target_balance_cents: 2000 },
    });

    const guide = wrapper.find('[data-testid="accounts-adjusted-guide"]');
    expect(guide.exists()).toBe(true);
    expect(guide.text()).toContain("现金");

    await wrapper.find('[data-testid="accounts-adjusted-view"]').trigger("click");
    expect(pushMock).toHaveBeenCalledWith({
      name: "transactions",
      query: { account: "acc-1" },
    });
    expect(wrapper.find('[data-testid="accounts-adjusted-guide"]').text()).not.toContain(
      "与「无」",
    );

    await wrapper.find('[data-testid="accounts-adjusted-guide"] .n-alert__close').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="accounts-adjusted-guide"]').exists()).toBe(false);
  });

  it("投资账户调整后快捷入口走投资明细分流而非流水页（#2529 S6）", async () => {
    const invBalances: AccountBalance[] = [
      {
        account: makeAccount({ id: "acc-inv", name: "证券户", type: "investment" }),
        balance_cents: 1000,
      },
    ];
    await wireInvokeSeam({
      defaults: { create_account: null, adjust_account_balance: null },
      overrides: {
        list_account_balances: invBalances,
        list_accounts: invBalances.map((r) => r.account),
      },
      refreshReferenceStores: true,
    }).ready;
    const wrapper = mountView();
    await flushPromises();
    await wrapper.findAll('button[aria-label="更多操作"]')[0].trigger("click");
    await flushPromises();
    fireProp(rowMenu(wrapper), "onSelect", "adjust-balance");
    await flushPromises();
    const adjustForm = wrapper.findAllComponents(NForm).find((f) => f.text().includes("目标余额"))!;
    adjustForm.findComponent(NInputNumber).vm.$emit("update:value", 20);
    await flushPromises();
    await adjustForm
      .findAll("button")
      .find((b) => b.text() === "确认调整")!
      .trigger("click");
    await flushPromises();
    await wrapper.find('[data-testid="accounts-adjusted-view"]').trigger("click");
    expect(pushMock).toHaveBeenCalledWith({
      name: "investments",
      query: { tab: "detail", account: "acc-inv" },
    });
  });
});
