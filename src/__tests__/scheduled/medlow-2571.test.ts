import { describe, it, expect, beforeEach } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { NInput, NModal } from "naive-ui";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { mockInvoke } from "@ledger/test-support/invoke-mock";
import { useReferenceStore } from "@/stores/reference";
import { makeSubscriptionPlan } from "../factories";
import {
  mockAccounts,
  mockDetails,
  makeDetail,
  findInput,
  mountView,
  setFailScheduledList,
  setMockAccounts,
  setMockPlans,
  setup,
} from "./SubscriptionsPane/common";
import type { Account } from "@ledger/types";

beforeEach(setup);

function createCalls(): number {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_scheduled_transaction").length;
}

describe("定时计划页签错误态重试（#2571 中1）", () => {
  it("列表加载失败显示警告条与重试钮，恢复后可加载出计划（删除接线即红）", async () => {
    const plan = makeSubscriptionPlan({ id: "a1", note: "视频会员" });
    setMockPlans([plan]);
    mockDetails.set("a1", makeDetail(plan, []));
    setFailScheduledList(true);
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="sub-list-error"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="sub-list-error"]').text()).toContain("数据库不可用");
    setFailScheduledList(false);
    await wrapper.find('[data-testid="sub-list-retry"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="sub-list-error"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("视频会员");
  });
});

describe("新建订阅字段错误与防重（#2571 中3）", () => {
  async function openCreate(wrapper: Awaited<ReturnType<typeof mountView>>) {
    await wrapper.find('[data-testid="sub-create-open"]').trigger("click");
    await flushPromises();
  }

  it("超精度金额 12.345 被字段错误拦下、不建单（删除守卫即红）", async () => {
    const wrapper = await mountView();
    await openCreate(wrapper);
    const input = findInput(wrapper, "sub-amount");
    await input.setValue("12.345");
    await input.trigger("input");
    await flushPromises();
    const amountInput = wrapper
      .findAllComponents(NInput)
      .find((w) => w.attributes("data-testid") === "sub-amount");
    expect(amountInput?.props("status")).toBe("error");
    await wrapper.findComponent('[data-testid="sub-create"]').trigger("click");
    await flushPromises();
    expect(createCalls()).toBe(0);
  });

  it("未选账户点创建：账户字段红显且不建单", async () => {
    const wrapper = await mountView();
    await openCreate(wrapper);
    await findInput(wrapper, "sub-amount").setValue("10");
    await flushPromises();
    await wrapper.findComponent('[data-testid="sub-create"]').trigger("click");
    await flushPromises();
    expect(createCalls()).toBe(0);
    expect(document.body.textContent ?? "").toContain("请选择扣款账户");
  });
});

describe("触控轴热区（#2571 中4）", () => {
  it("触控轴：筛选钮与新建钮挂 touch-hit-area；指针轴不挂", async () => {
    setFakeMedia({ width: 1280, hover: "none", pointer: "coarse" });
    const touchWrapper = await mountView();
    expect(touchWrapper.find('[data-testid="filter-active"]').classes()).toContain(
      "touch-hit-area",
    );
    expect(touchWrapper.find('[data-testid="sub-create-open"]').classes()).toContain(
      "touch-hit-area",
    );
    touchWrapper.unmount();

    setFakeMedia({ width: 1280, hover: "hover", pointer: "fine" });
    const pointerWrapper = await mountView();
    expect(pointerWrapper.find('[data-testid="filter-active"]').classes()).not.toContain(
      "touch-hit-area",
    );
    expect(pointerWrapper.find('[data-testid="sub-create-open"]').classes()).not.toContain(
      "touch-hit-area",
    );
  });
});

describe("订阅编辑币种过滤与提示（#2571 低8）", () => {
  it("编辑弹窗提示金额/周期不可改；账户选项按原计划币种过滤", async () => {
    const usd: Account = {
      id: "acc-usd",
      name: "美元户",
      type: "cash",
      currency_code: "USD",
      initial_balance_cents: 0,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "test",
      is_deleted: false,
      is_hidden: false,
      is_archived: false,
    };
    const plan = makeSubscriptionPlan({ id: "a1", account_id: "acc-1", currency_code: "CNY" });
    setMockPlans([plan]);
    mockDetails.set("a1", makeDetail(plan, []));
    setMockAccounts([...mockAccounts, usd]);
    await useReferenceStore().refresh();
    const wrapper = await mountView();
    await wrapper.find('[data-testid="op-edit-a1"]').trigger("click");
    await flushPromises();
    const modal = wrapper.findAllComponents(NModal).find((m) => m.props("title") === "编辑订阅")!;
    expect(
      document.body.querySelector('[data-testid="sub-edit-immutable-hint"]')?.textContent ?? "",
    ).toContain("金额与周期不可修改");
    const { NSelect } = await import("naive-ui");
    const accountSelect = modal.findComponent(NSelect);
    const values = (accountSelect.props("options") as { value: string }[]).map((o) => o.value);
    expect(values).toContain("acc-1");
    expect(values).not.toContain("acc-usd");
  });
});
