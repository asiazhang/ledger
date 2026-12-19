import { describe, it, expect, beforeEach } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { NDataTable, NForm } from "naive-ui";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { mockInvoke } from "@ledger/test-support/invoke-mock";
import { formatAmount } from "@ledger/money";
import { refCurrencies } from "@ledger/test-support/reference-stubs";
import { makeOccurrence, makeSubscriptionPlan } from "../../factories";
import type { VueWrapper } from "@vue/test-utils";
import { mockDetails, makeDetail, mountView, setMockPlans, setup } from "./common";

const cny = refCurrencies[0];

beforeEach(setup);

function tableOf(wrapper: VueWrapper) {
  return wrapper.findComponent(NDataTable);
}

async function openRowMenu(wrapper: Awaited<ReturnType<typeof mountView>>, rowId: string) {
  await wrapper.find(`[data-testid="row-menu-${rowId}"]`).trigger("click");
  await flushPromises();
}

function clickMenuOption(key: string, rowId: string) {
  const el = document.body.querySelector(`[data-testid="op-${key}-${rowId}"]`);
  expect(el, `菜单应含 ${key} 项`).not.toBeNull();
  ((el!.querySelector(".n-dropdown-option-body") ?? el!) as HTMLElement).click();
}

function expectScrollX(wrapper: Awaited<ReturnType<typeof mountView>>, minSum: number) {
  const table = wrapper.findComponent(NDataTable);
  const columns = table.props("columns") as Array<{ width?: number; minWidth?: number }>;
  for (const c of columns) {
    expect(typeof c.width === "number" || typeof c.minWidth === "number").toBe(true);
  }
  const fixedSum = columns.reduce((sum, c) => sum + Math.max(c.width ?? 0, c.minWidth ?? 0), 0);
  expect(fixedSum).toBeGreaterThanOrEqual(minSum);
  expect(table.props("scrollX")).toBe(fixedSum);
}

function wireActivePlan() {
  const plan = makeSubscriptionPlan({ id: "a1", note: "视频会员", amount_cents: 1500 }, "mer-1");
  setMockPlans([plan]);
  mockDetails.set(
    "a1",
    makeDetail(plan, [makeOccurrence({ id: "o1", scheduled_date: "2026-03-01" })]),
  );
  return plan;
}

describe("SubscriptionsPane 移动档（issue #848 / ADR-0088 决策 11 票⑧）", () => {
  it("移动档列结构三分（备注/金额/操作），桌面档十列一字不动", async () => {
    wireActivePlan();
    const desktop = await mountView();
    expect((tableOf(desktop).props("columns") as unknown[]).length).toBe(10);
    expectScrollX(desktop, 1300);
    desktop.unmount();

    setFakeMedia({ width: 600 });
    const mobile = await mountView();
    const columns = tableOf(mobile).props("columns") as Array<{ key?: string }>;
    expect(columns.map((c) => c.key)).toEqual(["note", "amount", "actions"]);
    expectScrollX(mobile, 320);
  });

  it("移动档信息并入副行不丢失：状态/周期/开始日/商户/分类/账户/金额/下期扣款全部可读", async () => {
    setFakeMedia({ width: 600 });
    wireActivePlan();
    const wrapper = await mountView();
    const row = wrapper.find(".n-data-table-tbody .n-data-table-tr");
    const text = row.text();
    expect(text).toContain("视频会员");
    expect(text).toContain("进行中");
    expect(text).toContain("每月");
    expect(text).toContain("2026-01-01");
    expect(text).toContain("视频平台");
    expect(text).toContain("订阅服务");
    expect(text).toContain("招商银行");
    expect(text).toContain(formatAmount(1500, cny));
    const next = wrapper.find('[data-testid="next-charge-a1"]');
    expect(next.exists()).toBe(true);
    expect(next.text()).toContain("2026-03-01");
    expect(next.text()).toContain(formatAmount(1500, cny));
  });

  it("移动档生命周期操作经 ⋯ 菜单可达：触发钮 ≥48px，暂停选中后确认走同一状态命令", async () => {
    setFakeMedia({ width: 600 });
    wireActivePlan();
    const wrapper = await mountView();
    const trigger = wrapper.find('[data-testid="row-menu-a1"]');
    expect(trigger.exists(), "应存在 ⋯ 菜单触发钮").toBe(true);
    const el = trigger.element as HTMLElement;
    expect(el.style.minWidth).toBe("48px");
    expect(el.style.minHeight).toBe("48px");
    await openRowMenu(wrapper, "a1");
    clickMenuOption("pause", "a1");
    await flushPromises();
    expect(
      mockInvoke.mock.calls.some(([cmd]) => cmd === "update_scheduled_transaction_status"),
    ).toBe(false);
    (
      document.body.querySelector(".n-popconfirm .n-button--primary-type") as HTMLButtonElement
    ).click();
    await flushPromises();
    expect(
      mockInvoke.mock.calls.some(
        ([cmd, args]) =>
          cmd === "update_scheduled_transaction_status" &&
          (args as { input: { new_status: string } }).input.new_status === "paused",
      ),
    ).toBe(true);
  });

  it("移动档暂停/恢复两侧可达：paused 行经 ⋯ 菜单恢复走同一状态命令", async () => {
    setFakeMedia({ width: 600 });
    const paused = makeSubscriptionPlan({ id: "p1", note: "已暂停订阅", status: "paused" });
    setMockPlans([paused]);
    mockDetails.set("p1", makeDetail(paused, []));
    const wrapper = await mountView();
    await wrapper.find('[data-testid="filter-paused"]').trigger("click");
    await flushPromises();
    const trigger = wrapper.find('[data-testid="row-menu-p1"]');
    expect(trigger.exists()).toBe(true);
    const el = trigger.element as HTMLElement;
    expect(el.style.minWidth).toBe("48px");
    expect(el.style.minHeight).toBe("48px");
    await openRowMenu(wrapper, "p1");
    clickMenuOption("resume", "p1");
    await flushPromises();
    expect(
      mockInvoke.mock.calls.some(
        ([cmd, args]) =>
          cmd === "update_scheduled_transaction_status" &&
          (args as { input: { new_status: string } }).input.new_status === "active",
      ),
    ).toBe(true);
  });

  it("移动档状态过滤不回归：过滤芯片照常切捧行集", async () => {
    setFakeMedia({ width: 600 });
    wireActivePlan();
    const paused = makeSubscriptionPlan({ id: "p1", note: "已暂停订阅", status: "paused" });
    setMockPlans([makeSubscriptionPlan({ id: "a1", note: "进行中订阅" }), paused]);
    mockDetails.set("a1", makeDetail(makeSubscriptionPlan({ id: "a1" }), []));
    mockDetails.set("p1", makeDetail(paused, []));
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("进行中订阅");
    expect(wrapper.text()).not.toContain("已暂停订阅");
    await wrapper.find('[data-testid="filter-paused"]').trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("已暂停订阅");
    expect(wrapper.text()).not.toContain("进行中订阅");
  });

  it("移动档编辑入口照常（订阅真差异描述符在移动档同样在详情动作之后）", async () => {
    setFakeMedia({ width: 600 });
    wireActivePlan();
    const wrapper = await mountView();
    await openRowMenu(wrapper, "a1");
    const detail = document.body.querySelector('[data-testid="op-detail-a1"]');
    const edit = document.body.querySelector('[data-testid="op-edit-a1"]');
    expect(detail).not.toBeNull();
    expect(edit).not.toBeNull();
    expect(
      detail!.compareDocumentPosition(edit!) &
        (globalThis.Node.DOCUMENT_POSITION_FOLLOWING as number),
    ).toBeTruthy();
  });

  it("360px 新建表单顶标签且控件满宽，桌面仍左标签固定宽（issue #2301）", async () => {
    setFakeMedia({ width: 360 });
    wireActivePlan();
    const mobile = await mountView();
    await mobile.find('[data-testid="sub-create-open"]').trigger("click");
    await flushPromises();
    const mobileForm = mobile
      .findAllComponents(NForm)
      .find((f) => f.props("labelPlacement") === "top");
    expect(mobileForm).toBeTruthy();
    const note = mobile.findComponent('[data-testid="sub-note"]');
    expect(note.exists()).toBe(true);
    expect(note.attributes("style") ?? "").toContain("width: 100%");
    mobile.unmount();

    setFakeMedia({ width: 1280 });
    const desktop = await mountView();
    await desktop.find('[data-testid="sub-create-open"]').trigger("click");
    await flushPromises();
    const desktopForm = desktop
      .findAllComponents(NForm)
      .find((f) => f.props("labelPlacement") === "left");
    expect(desktopForm).toBeTruthy();
  });

  it("跨断点缩窗实时换列（十列 ⇄ 三列）", async () => {
    wireActivePlan();
    const wrapper = await mountView();
    expect((tableOf(wrapper).props("columns") as unknown[]).length).toBe(10);
    setFakeMedia({ width: 600 });
    await flushPromises();
    expect((tableOf(wrapper).props("columns") as unknown[]).length).toBe(3);
    setFakeMedia({ width: 1280 });
    await flushPromises();
    expect((tableOf(wrapper).props("columns") as unknown[]).length).toBe(10);
  });
});
