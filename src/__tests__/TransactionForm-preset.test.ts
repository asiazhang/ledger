import { describe, it, expect, beforeEach } from "vitest";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { NSelect } from "naive-ui";
import TransactionForm from "@/transaction/TransactionForm.vue";
import CategoryForm from "@/categories/CategoryForm.vue";
import TransferForm from "@/transaction/TransferForm.vue";
import { useReferenceStore } from "@/stores/reference";
import type { Account } from "@ledger/types";

const mockAccounts: Account[] = [
  {
    id: "acc-1",
    name: "现金",
    type: "cash",
    currency_code: "CNY",
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    is_hidden: false,
    is_archived: false,
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
  {
    id: "acc-2",
    name: "银行",
    type: "bank",
    currency_code: "CNY",
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    is_hidden: false,
    is_archived: false,
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
  {
    id: "acc-card",
    name: "信用卡",
    type: "credit",
    currency_code: "CNY",
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    is_hidden: false,
    is_archived: false,
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  },
];

describe("TransactionForm preset 账户预填（#2565）", () => {
  beforeEach(async () => {
    wireInvokeSeam({ overrides: { list_accounts: mockAccounts } });
    await useReferenceStore().refresh();
  });

  async function clickSegment(wrapper: ReturnType<typeof mount>, label: string) {
    const switcher = wrapper.get('[data-testid="create-kind-switcher"]');
    const btn = switcher.findAll("button").find((b) => b.text().trim() === label)!;
    expect(btn, `切换器应有「${label}」段`).toBeDefined();
    await btn.trigger("click");
    await flushPromises();
  }

  function categoryAccountValue(wrapper: ReturnType<typeof mount>): unknown {
    return wrapper.findComponent(CategoryForm).findAllComponents(NSelect)[1].props("value");
  }

  function transferAccountValues(wrapper: ReturnType<typeof mount>): unknown[] {
    return wrapper
      .findComponent(TransferForm)
      .findAllComponents(NSelect)
      .map((s) => s.props("value"));
  }

  it("expense preset：账户预填 preset；切收入保账户；切转账转出不保；切回支出按 preset 重新初始化", async () => {
    const wrapper = mount(TransactionForm, {
      props: { kind: "expense", preset: { accountId: "acc-1" } },
    });
    expect(categoryAccountValue(wrapper)).toBe("acc-1");

    await clickSegment(wrapper, "收入");
    expect(wrapper.findComponent(CategoryForm).props("kind")).toBe("income");
    expect(categoryAccountValue(wrapper)).toBe("acc-1");

    await clickSegment(wrapper, "转账");
    expect(wrapper.findComponent(TransferForm).exists()).toBe(true);
    const [currency, from, to] = transferAccountValues(wrapper);
    expect(from).toBeNull();
    expect(to).toBeNull();
    expect(currency).toBeTypeOf("string");

    await clickSegment(wrapper, "支出");
    expect(wrapper.findComponent(CategoryForm).props("kind")).toBe("expense");
    expect(categoryAccountValue(wrapper)).toBe("acc-1");
  });

  it("transfer 还款 preset：转入取 preset、转出为空；切支出不带账户；切回转账按 preset 重新初始化转入", async () => {
    const wrapper = mount(TransactionForm, {
      props: { kind: "transfer", preset: { toAccountId: "acc-card" } },
    });
    const [, from, to] = transferAccountValues(wrapper);
    expect(from).toBeNull();
    expect(to).toBe("acc-card");

    await clickSegment(wrapper, "支出");
    expect(categoryAccountValue(wrapper)).toBeNull();

    await clickSegment(wrapper, "转账");
    const [, fromAgain, toAgain] = transferAccountValues(wrapper);
    expect(fromAgain).toBeNull();
    expect(toAgain).toBe("acc-card");
  });

  it("无 preset：支出账户为空（缺省行为不变）", async () => {
    const wrapper = mount(TransactionForm, { props: { kind: "expense" } });
    expect(categoryAccountValue(wrapper)).toBeNull();
  });
});
