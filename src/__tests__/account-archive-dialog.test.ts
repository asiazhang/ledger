import { describe, it, expect, beforeEach, vi } from "vitest";
import { defineComponent, type VNode } from "vue";
import { mount, flushPromises } from "@vue/test-utils";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { useAccountArchiveDelete } from "@/accounts/useAccountArchiveDelete";
import { useReferenceStore } from "@/stores/reference";
import { makeSubscriptionPlan } from "./factories";
import type { Account, AccountBalance } from "@ledger/types";

const account: Account = {
  id: "acc-1",
  name: "招商银行",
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
};

interface CapturedDialogOptions {
  content: () => string | VNode;
  onPositiveClick?: () => void;
}

let captured: CapturedDialogOptions | null = null;

describe("账户归档对话框计划省略计数与跳转钮焦点环（#2571 低12）", () => {
  beforeEach(async () => {
    const plans = Array.from({ length: 7 }, (_, i) =>
      makeSubscriptionPlan({ id: `p${i}`, note: `计划${i}`, account_id: "acc-1" }),
    );
    wireInvokeSeam({
      overrides: {
        list_accounts: [account],
        list_scheduled_transactions: plans,
        archive_account: () => Promise.resolve(),
      },
    });
    await useReferenceStore().refresh();
  });

  it("计划超过 5 条显示「等 2 个」省略计数，跳转钮复用 underline-link（删除接线即红）", async () => {
    const row: AccountBalance = { account, balance_cents: 0 };
    const Host = defineComponent({
      setup() {
        const reference = useReferenceStore();
        const api = useAccountArchiveDelete({
          dialog: {
            warning: (opts: CapturedDialogOptions) => {
              captured = opts;
              return { destroy: vi.fn() };
            },
          } as never,
          message: { success: vi.fn(), error: vi.fn() } as never,
          reference,
          savingsGoalsStore: { activeGoalByAccountId: new Map() } as never,
          router: { push: vi.fn() } as never,
          refresh: async () => {},
        });
        void api.confirmArchive(row);
        return () => null;
      },
    });
    mount(Host);
    await flushPromises();
    expect(captured).not.toBeNull();
    const vnode = (captured!.content as () => VNode)();
    const contentWrapper = mount(defineComponent({ setup: () => () => vnode }));
    const text = contentWrapper.text();
    expect(text).toContain("等 2 个");
    const link = contentWrapper.find("button.underline-link");
    expect(link.exists()).toBe(true);
    expect(link.text()).toContain("前往定时计划查看");
  });
});
