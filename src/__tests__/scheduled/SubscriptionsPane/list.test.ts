import { describe, it, expect, beforeEach } from "vitest";
import { NDataTable, NTag } from "naive-ui";
import { flushPromises } from "@vue/test-utils";
import { formatAmount } from "@ledger/money";
import { refCurrencies } from "@ledger/test-support/reference-stubs";
import { H_OVERFLOW_HOST_CLASS } from "@/components/h-scroll-hint.css.ts";
import {
  makeInstallmentPlan,
  makeOccurrence,
  makeSubscriptionPlan,
  makeTransferPlan,
} from "../../factories";
import { mockDetails, makeDetail, mountView, setMockPlans, setup } from "./common";
import { dayOffsetStr, todayStr } from "@ledger/utils/date";

const cny = refCurrencies[0];

beforeEach(setup);

describe("SubscriptionsPane 订阅清单渲染冒烟（编排用例见 useScheduledPlanList.test.ts）", () => {
  it("默认只显示进行中（active）的订阅（默认过滤归模块，此处验渲染）", async () => {
    setMockPlans([
      makeSubscriptionPlan({ id: "a1", note: "进行中订阅" }),
      makeSubscriptionPlan({ id: "p1", note: "已暂停订阅", status: "paused" }),
      makeSubscriptionPlan({ id: "c1", note: "已取消订阅", status: "cancelled" }),
    ]);
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("进行中订阅");
    expect(wrapper.text()).not.toContain("已暂停订阅");
    expect(wrapper.text()).not.toContain("已取消订阅");
  });

  it("切换过滤查看已暂停 / 已取消", async () => {
    setMockPlans([
      makeSubscriptionPlan({ id: "a1", note: "进行中订阅" }),
      makeSubscriptionPlan({ id: "p1", note: "已暂停订阅", status: "paused" }),
      makeSubscriptionPlan({ id: "c1", note: "已取消订阅", status: "cancelled" }),
    ]);
    const wrapper = await mountView();
    await wrapper.find('[data-testid="filter-paused"]').trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("已暂停订阅");
    expect(wrapper.text()).not.toContain("进行中订阅");

    await wrapper.find('[data-testid="filter-cancelled"]').trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("已取消订阅");
    expect(wrapper.text()).not.toContain("已暂停订阅");
  });

  it("只展示订阅计划，分期 / 定时转账不出现（按形态过滤归模块，此处验渲染）", async () => {
    const plans = [
      makeSubscriptionPlan({ id: "a1", note: "视频会员" }),
      makeInstallmentPlan({ id: "i1", note: "某分期" }, 30000, 3),
      makeTransferPlan({ id: "t1", note: "某定时转账" }, null),
    ];
    setMockPlans(plans);
    mockDetails.set("a1", makeDetail(plans[0], []));
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("视频会员");
    expect(wrapper.text()).not.toContain("某分期");
    expect(wrapper.text()).not.toContain("某定时转账");
  });

  it("每行显示下期扣款日与金额（expandDetail 接线：取最早 pending 期次，选取逻辑归模块）", async () => {
    const plan = makeSubscriptionPlan({ id: "a1", amount_cents: 1500 });
    setMockPlans([plan]);
    mockDetails.set(
      "a1",
      makeDetail(plan, [
        makeOccurrence({ id: "o2", scheduled_date: "2026-04-01" }),
        makeOccurrence({ id: "o1", scheduled_date: "2026-03-01" }),
      ]),
    );
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("2026-03-01");
    expect(wrapper.text()).toContain(formatAmount(1500, cny));
    expect(wrapper.text()).not.toContain("2026-04-01");
  });

  it("无 pending 期次（窗口外/已取消）时下期扣款显示 — 占位，不推算日期", async () => {
    const plan = makeSubscriptionPlan({ id: "a1" });
    setMockPlans([plan]);
    mockDetails.set("a1", makeDetail(plan, []));
    const wrapper = await mountView();
    const cell = wrapper.find('[data-testid="next-charge-a1"]');
    expect(cell.text()).toBe("—");
    expect(cell.text()).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("详情命令失败时显示加载失败，不与「无 pending」混淆", async () => {
    const plan = makeSubscriptionPlan({ id: "a1" });
    setMockPlans([plan]);
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="next-charge-a1"]').text()).toBe("加载失败");
  });

  it("金额与周期按原始币种与规则展示", async () => {
    const plan = makeSubscriptionPlan({ id: "a1", amount_cents: 9900, recurrence_interval: 3 });
    setMockPlans([plan]);
    mockDetails.set("a1", makeDetail(plan, []));
    const wrapper = await mountView();
    expect(wrapper.text()).toContain(formatAmount(9900, cny));
    expect(wrapper.text()).toContain("每3月");
  });
});

describe("SubscriptionsPane 商户列（issue #190）", () => {
  it("列表显示计划商户（merchantMap 派生，改名即时生效）", async () => {
    const plan = makeSubscriptionPlan({ id: "a1", note: "视频会员" }, "mer-1");
    setMockPlans([plan]);
    mockDetails.set("a1", makeDetail(plan, []));
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("视频平台");
  });

  it("无商户计划显示 — 占位", async () => {
    const plan = makeSubscriptionPlan({ id: "a1", note: "视频会员" });
    setMockPlans([plan]);
    mockDetails.set("a1", makeDetail(plan, []));
    const wrapper = await mountView();
    expect(wrapper.text()).toContain("视频会员");
    expect(wrapper.text()).not.toContain("视频平台");
  });
});

describe("SubscriptionsPane 列表细节打磨（#2303）", () => {
  function firstRowText(wrapper: Awaited<ReturnType<typeof mountView>>): string {
    return wrapper.findAll("tbody tr")[0]!.text();
  }

  it("状态筛选钮缀条数；已暂停行状态为警告语义标签", async () => {
    setMockPlans([
      makeSubscriptionPlan({ id: "a1", note: "进行中订阅" }),
      makeSubscriptionPlan({ id: "p1", note: "已暂停订阅", status: "paused" }),
      makeSubscriptionPlan({ id: "p2", note: "已暂停订阅二", status: "paused" }),
    ]);
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="filter-active"]').text()).toContain("进行中 (1)");
    expect(wrapper.find('[data-testid="filter-paused"]').text()).toContain("已暂停 (2)");
    expect(wrapper.find('[data-testid="filter-cancelled"]').text()).toContain("已取消 (0)");

    await wrapper.find('[data-testid="filter-paused"]').trigger("click");
    await flushPromises();
    const statusTag = wrapper.findAllComponents(NTag).find((tag) => tag.text() === "已暂停");
    expect(statusTag).toBeDefined();
    expect(statusTag!.props("type")).toBe("warning");
  });

  it("金额列头可排序（首次点击降序、再次点击升序）", async () => {
    const expensive = makeSubscriptionPlan({ id: "a1", note: "贵订阅", amount_cents: 9900 });
    const cheap = makeSubscriptionPlan({ id: "a2", note: "便宜订阅", amount_cents: 100 });
    setMockPlans([expensive, cheap]);
    mockDetails.set("a1", makeDetail(expensive, []));
    mockDetails.set("a2", makeDetail(cheap, []));
    const wrapper = await mountView();
    const amountTh = wrapper.findAll("th").find((th) => th.text().includes("金额"))!;
    await amountTh.trigger("click");
    await flushPromises();
    expect(firstRowText(wrapper)).toContain("贵订阅");
    await amountTh.trigger("click");
    await flushPromises();
    expect(firstRowText(wrapper)).toContain("便宜订阅");
  });

  it("下期日期缀相对描述：未来「N 天后」、逾期「已逾期 N 天」且相对文本红字", async () => {
    const futureDate = dayOffsetStr(todayStr(), 3)!;
    const overdueDate = dayOffsetStr(todayStr(), -2)!;
    const future = makeSubscriptionPlan({ id: "f1", note: "未来订阅" });
    const overdue = makeSubscriptionPlan({ id: "o1", note: "逾期订阅" });
    setMockPlans([future, overdue]);
    mockDetails.set(
      "f1",
      makeDetail(future, [makeOccurrence({ id: "of", scheduled_date: futureDate })]),
    );
    mockDetails.set(
      "o1",
      makeDetail(overdue, [makeOccurrence({ id: "oo", scheduled_date: overdueDate })]),
    );
    const wrapper = await mountView();
    const futureCell = wrapper.find('[data-testid="next-charge-f1"]');
    expect(futureCell.text()).toContain("3 天后");
    const overdueCell = wrapper.find('[data-testid="next-charge-o1"]');
    expect(overdueCell.text()).toContain("已逾期 2 天");
    expect((overdueCell.element as HTMLElement).getAttribute("style") ?? "").toMatch(/color:/);
    expect((futureCell.element as HTMLElement).getAttribute("style") ?? "").not.toMatch(/color:/);
  });

  it("桌面表接入横滚渐隐宿主与固定操作列；failed 期次计数红标透出（#2569）", async () => {
    const failedPlan = {
      ...makeSubscriptionPlan({ id: "fail-1", note: "失败订阅" }),
      failed_occurrences: 2,
    };
    const okPlan = makeSubscriptionPlan({ id: "ok-1", note: "正常订阅" });
    setMockPlans([failedPlan, okPlan]);
    mockDetails.set("fail-1", makeDetail(failedPlan, []));
    mockDetails.set("ok-1", makeDetail(okPlan, []));
    const wrapper = await mountView();
    const table = wrapper.findComponent(NDataTable);
    expect(table.classes()).toContain(H_OVERFLOW_HOST_CLASS);
    const columns = table.props("columns") as Array<{ key?: string; fixed?: string }>;
    expect(columns.find((c) => c.key === "actions")?.fixed).toBe("right");

    expect(wrapper.find('[data-testid="failed-badge-fail-1"]').text()).toBe("失败 2 期");
    expect(wrapper.find('[data-testid="failed-badge-ok-1"]').exists()).toBe(false);
  });
});
