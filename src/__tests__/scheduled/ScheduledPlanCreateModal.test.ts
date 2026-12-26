import { beforeEach, describe, expect, it } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { NSelect } from "naive-ui";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { findInputByTestId } from "@ledger/test-support/dom";
import { mountFlushed } from "@ledger/test-support/mount";
import { useReferenceStore } from "@/stores/reference";
import ScheduledPlanCreateModal from "@/scheduled/ScheduledPlanCreateModal.vue";
import type { Account } from "@ledger/types";

const mockAccounts: Account[] = [
  {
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
  },
];

beforeEach(async () => {
  wireInvokeSeam({
    overrides: {
      list_accounts: mockAccounts,
      list_categories: [],
      list_merchants: [],
      create_scheduled_transaction: "plan-new",
    },
    refreshReferenceStores: true,
  });
  await useReferenceStore().refresh();
});

describe("ScheduledPlanCreateModal 共享创建弹窗（#2606）", () => {
  it("金额输入 10+5 失焦后即时回填为 15 并按 1500 分提交", async () => {
    const wrapper = await mountFlushed(ScheduledPlanCreateModal, {
      props: {
        kind: "subscription",
        title: "新建订阅",
        submitLabel: "创建",
        testIdPrefix: "sub",
        notePlaceholder: "请输入备注",
      },
    });
    (wrapper.vm as unknown as { openCreate: () => void }).openCreate();
    await flushPromises();

    const noteInput = findInputByTestId(wrapper, "sub-note");
    await noteInput.setValue("云盘会员");
    await noteInput.trigger("input");

    wrapper
      .findComponent('[data-testid="sub-account"]')
      .findComponent(NSelect)
      .vm.$emit("update:value", "acc-1");

    const amountInput = findInputByTestId(wrapper, "sub-amount");
    await amountInput.setValue("10+5");
    await amountInput.trigger("input");
    await amountInput.trigger("blur");
    await flushPromises();

    expect(findInputByTestId(wrapper, "sub-amount").element.value).toBe("15");

    await wrapper.findComponent('[data-testid="sub-create"]').trigger("click");
    await flushPromises();

    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
    expect(call).toBeDefined();
    expect(call![1]).toMatchObject({
      input: {
        kind: "subscription",
        account_id: "acc-1",
        amount_cents: 1500,
        note: "云盘会员",
      },
    });
    expect(wrapper.emitted("created")?.length).toBe(1);
  });

  it("customAmount 模式隐藏默认金额输入框；showCategoryAndMerchant=false 隐藏分类与商户", async () => {
    const wrapper = await mountFlushed(ScheduledPlanCreateModal, {
      props: {
        kind: "installment",
        title: "新建分期",
        submitLabel: "创建",
        testIdPrefix: "inst",
        notePlaceholder: "备注",
        customAmount: true,
        showCategoryAndMerchant: false,
      },
    });
    (wrapper.vm as unknown as { openCreate: () => void }).openCreate();
    await flushPromises();

    expect(wrapper.findComponent('[data-testid="inst-amount"]').exists()).toBe(false);
    expect(wrapper.findComponent('[data-testid="inst-merchant"]').exists()).toBe(false);
    expect(wrapper.findComponent('[data-testid="inst-account"]').exists()).toBe(true);
  });
});
