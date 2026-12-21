import { describe, it, expect, beforeEach } from "vitest";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { NSelect } from "naive-ui";
import { useReferenceStore } from "@/stores/reference";
import LendingForm from "@/transaction/LendingForm.vue";
import type { Account } from "@ledger/types";

function acc(id: string, name: string, type: Account["type"], currency_code = "CNY"): Account {
  return {
    id,
    name,
    type,
    currency_code,
    initial_balance_cents: 0,
    created_at: "2026-01-01T00:00:00Z",
    is_hidden: false,
    is_archived: false,
    updated_at: "2026-01-01T00:00:00Z",
    version: 1,
    device_id: "test",
    is_deleted: false,
  };
}

const mockAccounts: Account[] = [
  acc("acc-cash", "现金", "cash"),
  acc("acc-recv-usd", "借出·美元户", "receivable", "USD"),
];

describe("LendingForm.vue 底部按钮组与币种一致性（issue #2492）", () => {
  beforeEach(async () => {
    wireInvokeSeam({
      overrides: {
        list_accounts: mockAccounts,
      },
    });
    const store = useReferenceStore();
    await store.refresh();
  });

  it("主按钮与保存并再记一笔同属节奏容器末块按钮组", () => {
    const wrapper = mount(LendingForm);
    const actions = wrapper.get('[data-testid="lending-form-actions"]');
    const buttons = actions.findAll("button");
    expect(buttons).toHaveLength(2);
    expect(actions.text()).toContain("保存并再记一笔");
    const slot = actions.element.parentElement;
    const space = slot?.parentElement;
    expect(space).not.toBeNull();
    expect(space!.classList.contains("n-space")).toBe(true);
    expect(space!.lastElementChild).toBe(slot);
  });
  it("方向与币种说明挂入对应表单项 feedback 区并左对齐输入列（#2500）", () => {
    const wrapper = mount(LendingForm);
    const directionHint = wrapper.get('[data-testid="lending-direction-hint"]');
    expect(directionHint.element.closest(".n-form-item-feedback")).not.toBeNull();
    expect(directionHint.element.closest(".n-form-item")!.textContent).toContain("借出");
    const currencyHint = wrapper.get('[data-testid="lending-currency-hint"]');
    expect(currencyHint.text()).toContain("随转出账户推导");
    expect(currencyHint.element.closest(".n-form-item-feedback")).not.toBeNull();
    expect(
      currencyHint.element.closest(".n-form-item")!.querySelector('input[placeholder="金额"]'),
    ).not.toBeNull();
  });

  it("主要输入控件统一 280px 节奏，金额与币种同行合计 280px（#2500）", () => {
    const wrapper = mount(LendingForm);
    const widths = wrapper
      .findAll(".n-input, .n-select, .n-tree-select")
      .map((el) => /width:\s*(\d+)px/.exec(el.attributes("style") ?? "")?.[1])
      .filter((w): w is string => w !== undefined);
    expect(new Set(widths)).toEqual(new Set(["160", "112", "280"]));
  });

  it("两端币种不一致时两颗提交按钮均禁用", async () => {
    const wrapper = mount(LendingForm);
    wrapper.findAllComponents(NSelect)[1].vm.$emit("update:value", "acc-cash");
    wrapper.findAllComponents(NSelect)[2].vm.$emit("update:value", "acc-recv-usd");
    await flushPromises();
    const actions = wrapper.get('[data-testid="lending-form-actions"]');
    for (const button of actions.findAll("button")) {
      expect(button.attributes("disabled")).toBeDefined();
    }
  });
});
