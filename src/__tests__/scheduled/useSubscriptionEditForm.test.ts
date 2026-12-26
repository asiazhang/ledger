import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { messageCalls } from "@ledger/test-support/message-mock";
import { useReferenceStore } from "@/stores/reference";
import { useSubscriptionEditForm } from "@/scheduled/useSubscriptionEditForm";
import { makeSubscriptionPlan } from "../factories";
import type { Account, Merchant } from "@ledger/types";

const cnyAccount: Account = {
  id: "acc-cny",
  name: "招行人民币",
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

const usdAccount: Account = {
  ...cnyAccount,
  id: "acc-usd",
  name: "美元户",
  currency_code: "USD",
};

const deletedMerchant: Merchant = {
  id: "mer-del",
  name: "旧商家",
  updated_at: "2026-01-01T00:00:00Z",
  version: 1,
  device_id: "test",
  is_deleted: true,
};

beforeEach(async () => {
  wireInvokeSeam({
    overrides: {
      list_accounts: [cnyAccount, usdAccount],
      list_categories: [],
      list_merchants: [deletedMerchant],
      update_scheduled_subscription: undefined,
    },
    refreshReferenceStores: true,
  });
  await useReferenceStore().refresh();
});

describe("useSubscriptionEditForm 非金额编辑草稿（#2606）", () => {
  it("接口不含任何金额/周期/起始日字段（对齐订阅期内金额不可编辑规则）", () => {
    const form = useSubscriptionEditForm();
    const keys = Object.keys(form);
    for (const forbidden of [
      "amountText",
      "amountCents",
      "recurrenceType",
      "recurrenceInterval",
      "startDate",
    ]) {
      expect(keys).not.toContain(forbidden);
    }
  });

  it("open 预填字段，按原币种过滤账户选项并补回已删商户兜底", () => {
    const form = useSubscriptionEditForm();
    const plan = makeSubscriptionPlan(
      { id: "sub-1", account_id: "acc-cny", currency_code: "CNY", note: "视频会员" },
      "mer-del",
    );
    form.open({ plan, detailFailed: false, ext: { next: null } });

    expect(form.note.value).toBe("视频会员");
    expect(form.accountOptions.value.map((o) => o.value)).toEqual(["acc-cny"]);
    expect(form.merchantOptions.value).toContainEqual({
      label: "旧商家（已删除商户）",
      value: "mer-del",
    });
  });

  it("save 仅提交非金额字段，成功后关闭弹窗并触发 onSaved", async () => {
    const onSaved = vi.fn();
    const form = useSubscriptionEditForm({ onSaved });
    const plan = makeSubscriptionPlan(
      { id: "sub-1", account_id: "acc-cny", currency_code: "CNY", note: "旧备注" },
      "mer-del",
    );
    form.open({ plan, detailFailed: false, ext: { next: null } });
    form.note.value = "  新备注  ";

    await form.save();

    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "update_scheduled_subscription");
    expect(call).toEqual([
      "update_scheduled_subscription",
      {
        input: {
          id: "sub-1",
          account_id: "acc-cny",
          category_id: "cat-1",
          merchant_id: "mer-del",
          note: "新备注",
        },
      },
    ]);
    expect(form.intent.value).toBeNull();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(messageCalls().some((m) => m.method === "success")).toBe(true);
  });
});
