import { describe, it, expect, beforeEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { NModal, NSelect, NTreeSelect, NDatePicker } from "naive-ui";
import { findInput, makeDetail, mountView, setMockPlans, setup, mockDetails } from "./common";
import { makeSubscriptionPlan } from "../../factories";
import { todayStr } from "@ledger/utils/date";
import { mockInvoke } from "@ledger/test-support/invoke-mock";
import { componentVm } from "@ledger/test-support/component-vm";

beforeEach(setup);

describe("SubscriptionsPane 新建订阅模态对话框（issue #158）", () => {
  async function openCreateModal(wrapper: ReturnType<typeof mount>) {
    await wrapper.find('[data-testid="sub-create-open"]').trigger("click");
    await flushPromises();
  }

  it("初始无弹窗，点击「新建订阅」打开模态对话框", async () => {
    const wrapper = await mountView();
    const modal = wrapper.findComponent(NModal);
    expect(modal.props("show")).toBe(false);
    await openCreateModal(wrapper);
    expect(modal.props("show")).toBe(true);
    expect(modal.props("title")).toBe("新建订阅");
  });

  it("创建成功后重置表单，重新打开为全新表单", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    const noteInput = findInput(wrapper, "sub-note");
    await noteInput.setValue("音乐订阅");
    await noteInput.trigger("input");
    wrapper.findComponent(NSelect).vm.$emit("update:value", "acc-1");
    await flushPromises();
    const amountInput = findInput(wrapper, "sub-amount");
    await amountInput.setValue("25");
    await amountInput.trigger("input");
    await wrapper.findComponent('[data-testid="sub-create"]').trigger("click");
    await flushPromises();
    await openCreateModal(wrapper);
    expect(findInput(wrapper, "sub-note").element.value).toBe("");
  });

  it("行「再建一份」：两步内打开已预填新建弹窗（#2348），改名后提交走既有创建路径", async () => {
    const plan = makeSubscriptionPlan(
      {
        id: "s1",
        note: "视频会员",
        amount_cents: 2500,
        recurrence_type: "weekly",
        recurrence_interval: 2,
        start_date: "2026-01-01",
      },
      "mer-1",
    );
    setMockPlans([plan]);
    mockDetails.set("s1", makeDetail(plan, []));
    const wrapper = await mountView();
    await wrapper.find('[data-testid="op-duplicate-s1"]').trigger("click");
    await flushPromises();
    const modal = wrapper.findComponent(NModal);
    expect(modal.props("show")).toBe(true);
    expect(modal.props("title")).toBe("新建订阅");
    expect(findInput(wrapper, "sub-note").element.value).toBe("视频会员");
    expect(findInput(wrapper, "sub-amount").element.value).toBe("25");
    expect(
      document.body.querySelector('[data-testid="sub-duplicate-hint"]')?.textContent ?? "",
    ).toContain("请改名");
    const noteInput = findInput(wrapper, "sub-note");
    await noteInput.setValue("云存储会员");
    await noteInput.trigger("input");
    await wrapper.findComponent('[data-testid="sub-create"]').trigger("click");
    await flushPromises();
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
    expect(call).toBeDefined();
    expect(call![1]).toMatchObject({
      input: {
        kind: "subscription",
        account_id: "acc-1",
        category_id: "cat-1",
        merchant_id: "mer-1",
        amount_cents: 2500,
        note: "云存储会员",
        recurrence_type: "weekly",
        recurrence_interval: 2,
        start_date: todayStr(),
      },
    });
  });

  it("取消「再建一份」后再点「新建订阅」表单应完全空白且不带旧草稿（#2569）", async () => {
    const plan = makeSubscriptionPlan(
      {
        id: "s-dup",
        note: "原订阅",
        amount_cents: 2500,
        recurrence_type: "weekly",
        recurrence_interval: 2,
        recurrence_day: 5,
      },
      "mer-1",
    );
    setMockPlans([plan]);
    mockDetails.set("s-dup", makeDetail(plan, []));
    const wrapper = await mountView();
    await wrapper.find('[data-testid="op-duplicate-s-dup"]').trigger("click");
    await flushPromises();
    expect(findInput(wrapper, "sub-note").element.value).toBe("原订阅");
    expect(findInput(wrapper, "sub-amount").element.value).toBe("25");
    await wrapper.findComponent('[data-testid="sub-create-cancel"]').trigger("click");
    await flushPromises();

    await openCreateModal(wrapper);
    expect(findInput(wrapper, "sub-note").element.value).toBe("");
    expect(findInput(wrapper, "sub-amount").element.value).toBe("");
    expect(wrapper.findComponent(NSelect).props("value")).toBeNull();
    expect(wrapper.findComponent(NTreeSelect).props("value")).toBeNull();
    expect(document.body.querySelector('[data-testid="sub-duplicate-hint"]')).toBeNull();
  });

  it("仅关闭弹窗（不提交）不触发创建", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    wrapper.findComponent(NModal).vm.$emit("update:show", false);
    await flushPromises();
    expect(wrapper.findComponent(NModal).props("show")).toBe(false);
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_scheduled_transaction")).toBe(
      false,
    );
  });

  it("弹窗内填表创建走创建命令，金额转分、kind=subscription（公共字段与商户解析断言留给接缝直测）", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    const noteInput = findInput(wrapper, "sub-note");
    await noteInput.setValue("音乐订阅");
    await noteInput.trigger("input");
    const amountInput = findInput(wrapper, "sub-amount");
    await amountInput.setValue("25");
    await amountInput.trigger("input");
    wrapper.findComponent(NSelect).vm.$emit("update:value", "acc-1");
    wrapper.findComponent(NTreeSelect).vm.$emit("update:value", "cat-1");
    wrapper.findComponent(NDatePicker).vm.$emit("update:formatted-value", "2026-02-15");
    await flushPromises();

    const createBtn = wrapper.findComponent('[data-testid="sub-create"]');
    await createBtn.trigger("click");
    await flushPromises();

    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
    expect(call).toBeDefined();
    expect(call![1]).toMatchObject({
      input: {
        kind: "subscription",
        account_id: "acc-1",
        category_id: "cat-1",
        amount_cents: 2500,
        note: "音乐订阅",
      },
    });
  });

  it("未选账户时不提交创建", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    const amountInput = findInput(wrapper, "sub-amount");
    await amountInput.setValue("25");
    await amountInput.trigger("input");
    await wrapper.findComponent('[data-testid="sub-create"]').trigger("click");
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "create_scheduled_transaction")).toBe(
      false,
    );
  });

  it("创建成功后关闭弹窗并刷新清单，新订阅出现在列表", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    const noteInput = findInput(wrapper, "sub-note");
    await noteInput.setValue("云存储");
    await noteInput.trigger("input");
    const amountInput = findInput(wrapper, "sub-amount");
    await amountInput.setValue("6");
    await amountInput.trigger("input");
    wrapper.findComponent(NSelect).vm.$emit("update:value", "acc-1");
    await flushPromises();
    await wrapper.findComponent('[data-testid="sub-create"]').trigger("click");
    await flushPromises();
    expect(wrapper.findComponent(NModal).props("show")).toBe(false);
    expect(wrapper.text()).toContain("云存储");
  });

  it("商户下拉补全在用商户：选中后创建携带 merchant_id（issue #190）", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    const merchantSelect = wrapper
      .findComponent('[data-testid="sub-merchant"]')
      .findComponent(NSelect);
    expect(merchantSelect.exists()).toBe(true);
    const options = merchantSelect.props("options") as { label: string; value: string }[];
    expect(options.map((o) => o.label)).toEqual(["视频平台"]);
    merchantSelect.vm.$emit("update:value", "mer-1");
    const amountInput = findInput(wrapper, "sub-amount");
    await amountInput.setValue("25");
    await amountInput.trigger("input");
    wrapper.findComponent(NSelect).vm.$emit("update:value", "acc-1");
    await flushPromises();
    await wrapper.findComponent('[data-testid="sub-create"]').trigger("click");
    await flushPromises();
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_scheduled_transaction");
    expect(call![1]).toMatchObject({ input: { merchant_id: "mer-1" } });
    expect(wrapper.text()).toContain("视频平台");
  });

  it("输入不存在的商户名保存即建：解析全仓单点走表单接缝，此处仅验接线（选中/即建矩阵见 useScheduledPlanForm.test.ts）", async () => {
    const wrapper = await mountView();
    await openCreateModal(wrapper);
    componentVm(wrapper.findComponent('[data-testid="sub-merchant"]')).$emit(
      "update:value",
      "新商户",
    );
    const amountInput = findInput(wrapper, "sub-amount");
    await amountInput.setValue("25");
    await amountInput.trigger("input");
    wrapper.findComponent(NSelect).vm.$emit("update:value", "acc-1");
    await flushPromises();
    await wrapper.findComponent('[data-testid="sub-create"]').trigger("click");
    await flushPromises();
    const createCall = mockInvoke.mock.calls.find(
      ([cmd]) => cmd === "create_scheduled_transaction",
    );
    expect(createCall![1]).toMatchObject({ input: { merchant_id: "mer-new-新商户" } });
  });
});
