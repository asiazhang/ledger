import { beforeEach, describe, expect, it } from "vitest";
import {
  mockInvoke,
  wireInvokeSeam,
  type InvokeSeamOverride,
} from "@ledger/test-support/invoke-mock";
import { messageCalls } from "@ledger/test-support/message-mock";
import { makeFakeSink, resetToastSink } from "@ledger/test-support/toast-sink";
import { registerToastSink } from "@ledger/loadable";
import {
  makeInstallmentPlan,
  makeOccurrence,
  makeSubscriptionPlan,
  makeTransferPlan,
} from "@ledger/test-support/plan-factories";
import { defineComponent, type PropType } from "vue";
import { flushPromises, mount } from "@vue/test-utils";
import {
  earliestPendingOccurrence,
  isUnfinishedStatus,
  scheduledRecurrenceLabel,
  scheduledRecurrenceOptions,
  useScheduledPlanList,
  type ScheduledPlanRow,
  type UseScheduledPlanListReturn,
} from "../useScheduledPlanList";
import type {
  ScheduledKind,
  ScheduledTransactionDetail,
  ScheduledTransactionOccurrence,
  ScheduledTransactionWithExt,
} from "@ledger/types";

function makeDetail(
  plan: ScheduledTransactionWithExt,
  pending_occurrences: ScheduledTransactionOccurrence[],
): ScheduledTransactionDetail {
  return {
    core: plan.core,
    extension: {
      scheduled_transaction_id: plan.core.id,
      to_account_id: plan.to_account_id ?? "",
      total_occurrences: plan.total_occurrences,
    },
    pending_occurrences,
    completed_occurrences: 0,
    completed_amount_cents: 0,
    occurrences: pending_occurrences,
  };
}

let mockPlans: ScheduledTransactionWithExt[] = [];
const mockDetails = new Map<string, ScheduledTransactionDetail>();
let failList = false;

const PLAN_INVOKE: Record<string, InvokeSeamOverride> = {
  list_scheduled_transactions: () =>
    failList ? Promise.reject(new Error("数据库不可用")) : mockPlans,
  get_scheduled_transaction_detail: (args) => {
    const detail = mockDetails.get(String(args?.id));
    return detail ? Promise.resolve(detail) : Promise.reject(new Error("无此计划详情"));
  },
  update_scheduled_transaction_status: (args) => {
    const { id, new_status } = args!.input as { id: string; new_status: string };
    mockPlans = mockPlans.map((p) =>
      p.core.id === id ? { ...p, core: { ...p.core, status: new_status as never } } : p,
    );
  },
};

interface TransferExt {
  next: ScheduledTransactionOccurrence | null;
}

let harness: {
  list: UseScheduledPlanListReturn<TransferExt>;
  detailOpened: string[];
  duplicateOpened: string[];
  counters: { statusChanged: number };
} | null = null;

const Harness = defineComponent({
  props: {
    kind: { type: String as PropType<ScheduledKind>, default: "scheduled_transfer" },
  },
  setup(props) {
    const detailOpened: string[] = [];
    const duplicateOpened: string[] = [];
    const counters = { statusChanged: 0 };
    const list = useScheduledPlanList<TransferExt>({
      kind: props.kind,
      expandDetail: (_plan, detail) => ({
        next: detail ? earliestPendingOccurrence(detail) : null,
      }),
      cancelConfirmText: () => "取消后不再自动转账，已生成的交易与历史期次保留。确认取消？",
      onStatusChanged: () => {
        counters.statusChanged += 1;
      },
      onOpenDetail: (row) => {
        detailOpened.push(row.plan.core.id);
      },
      onDuplicate: (row) => {
        duplicateOpened.push(row.plan.core.id);
      },
    });
    harness = { list, detailOpened, duplicateOpened, counters };
    return () => null;
  },
});

function mountHarness(kind: ScheduledKind = "scheduled_transfer") {
  mount(Harness, { props: { kind } });
  return harness!;
}

function lastMessage(method: string): string {
  const found = [...messageCalls()].reverse().find((c) => c.method === method);
  expect(found, `应有一次 ${method} 提示`).toBeDefined();
  return found!.text;
}

function listCalls(): number {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_scheduled_transactions").length;
}

beforeEach(() => {
  mockPlans = [];
  mockDetails.clear();
  failList = false;
  resetToastSink(registerToastSink);
  wireInvokeSeam({ overrides: PLAN_INVOKE });
});

describe("useScheduledPlanList 初始状态", () => {
  it("空行、不在加载、默认过滤「进行中」、error 为空", () => {
    const { list } = mountHarness();
    expect(list.rows.value).toEqual([]);
    expect(list.loading.value).toBe(false);
    expect(list.error.value).toBeNull();
    expect(list.statusFilter.value).toBe("active");
    expect(list.filteredRows.value).toEqual([]);
  });

  it("状态过滤选项集按形态：转账含「已完成」（能力有无，不重定义状态语义）", () => {
    const { list } = mountHarness();
    expect(list.statusFilterOptions.value).toEqual([
      { key: "active", label: "进行中 (0)", count: 0 },
      { key: "paused", label: "已暂停 (0)", count: 0 },
      { key: "cancelled", label: "已取消 (0)", count: 0 },
      { key: "completed", label: "已完成 (0)", count: 0 },
    ]);
  });

  it("状态过滤选项集按形态：订阅无「已完成」（迁移步 2：本页签过滤项零变化）", () => {
    const { list } = mountHarness("subscription");
    expect(list.statusFilterOptions.value).toEqual([
      { key: "active", label: "进行中 (0)", count: 0 },
      { key: "paused", label: "已暂停 (0)", count: 0 },
      { key: "cancelled", label: "已取消 (0)", count: 0 },
    ]);
  });

  it("状态过滤选项集按形态：分期含「已完成」（#309 显式可见变化之二，迁移步 3 落地：完成的分期计划恢复可见可查）", () => {
    const { list } = mountHarness("installment");
    expect(list.statusFilterOptions.value).toEqual([
      { key: "active", label: "进行中 (0)", count: 0 },
      { key: "paused", label: "已暂停 (0)", count: 0 },
      { key: "cancelled", label: "已取消 (0)", count: 0 },
      { key: "completed", label: "已完成 (0)", count: 0 },
    ]);
  });
});

describe("useScheduledPlanList 清单加载", () => {
  it("按形态过滤清单：只加载本形态计划，其他形态不进行", async () => {
    mockPlans = [
      makeTransferPlan({ id: "t1", note: "月度储蓄" }, null),
      makeSubscriptionPlan({ id: "s1", note: "某订阅" }),
      makeInstallmentPlan({ id: "i1", note: "某分期" }, 30000, 3),
    ];
    mockDetails.set("t1", makeDetail(mockPlans[0], []));
    const { list } = mountHarness();
    await list.load();
    await flushPromises();
    expect(list.rows.value.map((r) => r.plan.core.id)).toEqual(["t1"]);
    expect(list.error.value).toBeNull();
    expect(listCalls()).toBe(1);
  });

  it("详情扩展：下期取最早 pending 期次（乱序输入取日期最早，不现场推算）；无 pending 为 null", async () => {
    const plan = makeTransferPlan({ id: "t1", note: "月度储蓄" }, null);
    mockPlans = [plan];
    mockDetails.set(
      "t1",
      makeDetail(plan, [
        makeOccurrence({ id: "o2", scheduled_date: "2026-04-01" }),
        makeOccurrence({ id: "o1", scheduled_date: "2026-03-01" }),
      ]),
    );
    const plan2 = makeTransferPlan({ id: "t2", note: "已完成一次性" }, null);
    mockPlans.push(plan2);
    mockDetails.set("t2", makeDetail(plan2, []));
    const { list } = mountHarness();
    await list.load();
    await flushPromises();
    const rows = list.rows.value;
    expect(rows.find((r) => r.plan.core.id === "t1")!.ext.next!.scheduled_date).toBe("2026-03-01");
    expect(rows.find((r) => r.plan.core.id === "t2")!.ext.next).toBeNull();
    expect(rows.every((r) => !r.detailFailed)).toBe(true);
  });

  it("详情命令失败的行标记 detailFailed（与「无数据」区分，不静默），其余行照常", async () => {
    const ok = makeTransferPlan({ id: "ok1", note: "正常行" }, null);
    const bad = makeTransferPlan({ id: "bad1", note: "详情失败行" }, null);
    mockPlans = [ok, bad];
    mockDetails.set("ok1", makeDetail(ok, []));
    const { list } = mountHarness();
    await list.load();
    await flushPromises();
    expect(list.rows.value.find((r) => r.plan.core.id === "bad1")!.detailFailed).toBe(true);
    expect(list.rows.value.find((r) => r.plan.core.id === "bad1")!.ext.next).toBeNull();
    expect(list.rows.value.find((r) => r.plan.core.id === "ok1")!.detailFailed).toBe(false);
    expect(list.rows.value).toHaveLength(2);
  });

  it("清单命令失败：error 置位 + 裸 toast、loading 收尾、行保持旧值、不重拉", async () => {
    const plan = makeTransferPlan({ id: "t1" }, null);
    mockPlans = [plan];
    mockDetails.set("t1", makeDetail(plan, []));
    const sink = makeFakeSink();
    registerToastSink(sink);
    const { list } = mountHarness();
    await list.load();
    await flushPromises();
    expect(list.rows.value).toHaveLength(1);
    failList = true;
    await list.load();
    await flushPromises();
    expect(sink.error).toHaveBeenCalledWith("数据库不可用");
    expect(list.error.value).toBe("数据库不可用");
    expect(list.loading.value).toBe(false);
    expect(listCalls()).toBe(2);
    expect(list.rows.value).toHaveLength(1);
  });
});

describe("useScheduledPlanList 状态过滤", () => {
  it("前端过滤即时生效：completed 行经「已完成」过滤可见；切换过滤不发请求", async () => {
    const done = makeTransferPlan({ id: "d1", note: "一次性转账", status: "completed" }, null);
    const active = makeTransferPlan({ id: "a1", note: "循环转账" }, null);
    mockPlans = [done, active];
    mockDetails.set("d1", makeDetail(done, []));
    mockDetails.set("a1", makeDetail(active, []));
    const { list } = mountHarness();
    await list.load();
    await flushPromises();
    expect(list.filteredRows.value.map((r) => r.plan.core.id)).toEqual(["a1"]);
    list.setStatusFilter("completed");
    await flushPromises();
    expect(list.statusFilter.value).toBe("completed");
    expect(list.filteredRows.value.map((r) => r.plan.core.id)).toEqual(["d1"]);
    expect(listCalls()).toBe(1);
  });

  it("状态筛选钮计数随清单行数派生（全量计数，不随当前过滤收窄）", async () => {
    const plans = [
      makeTransferPlan({ id: "a1" }, null),
      makeTransferPlan({ id: "a2" }, null),
      makeTransferPlan({ id: "p1", status: "paused" }, null),
      makeTransferPlan({ id: "d1", status: "completed" }, null),
    ];
    mockPlans = plans;
    plans.forEach((p) => mockDetails.set(p.core.id, makeDetail(p, [])));
    const { list } = mountHarness();
    await list.load();
    await flushPromises();
    expect(list.statusFilterOptions.value).toEqual([
      { key: "active", label: "进行中 (2)", count: 2 },
      { key: "paused", label: "已暂停 (1)", count: 1 },
      { key: "cancelled", label: "已取消 (0)", count: 0 },
      { key: "completed", label: "已完成 (1)", count: 1 },
    ]);
    list.setStatusFilter("paused");
    expect(list.statusFilterOptions.value[0]).toEqual({
      key: "active",
      label: "进行中 (2)",
      count: 2,
    });
  });

  it("已暂停与已取消行经对应过滤可见（迁自原组件测试，承接覆盖）", async () => {
    const paused = makeTransferPlan({ id: "p1", note: "已暂停转账", status: "paused" }, null);
    const cancelled = makeTransferPlan({ id: "c1", note: "已取消转账", status: "cancelled" }, null);
    mockPlans = [paused, cancelled];
    mockDetails.set("p1", makeDetail(paused, []));
    mockDetails.set("c1", makeDetail(cancelled, []));
    const { list } = mountHarness();
    await list.load();
    await flushPromises();
    list.setStatusFilter("paused");
    await flushPromises();
    expect(list.filteredRows.value.map((r) => r.plan.core.id)).toEqual(["p1"]);
    list.setStatusFilter("cancelled");
    await flushPromises();
    expect(list.filteredRows.value.map((r) => r.plan.core.id)).toEqual(["c1"]);
  });
});

describe("useScheduledPlanList Plan Lifecycle 操作", () => {
  it("暂停：走既有状态命令（参数正确）、成功提示、重拉一次反映状态终态、回调被通知", async () => {
    const plan = makeTransferPlan({ id: "a1" }, null);
    mockPlans = [plan];
    mockDetails.set("a1", makeDetail(plan, []));
    const { list, counters } = mountHarness();
    await list.load();
    await flushPromises();
    await list.changeStatus("a1", "paused");
    await flushPromises();
    expect(
      mockInvoke.mock.calls.some(
        ([cmd, args]) =>
          cmd === "update_scheduled_transaction_status" &&
          (args as { input: { id: string; new_status: string } }).input.id === "a1" &&
          (args as { input: { new_status: string } }).input.new_status === "paused",
      ),
    ).toBe(true);
    expect(lastMessage("success")).toBe("已暂停");
    expect(listCalls()).toBe(2);
    expect(list.rows.value[0]!.plan.core.status).toBe("paused");
    expect(counters.statusChanged).toBe(1);
  });

  it("恢复：paused → active，成功提示「已恢复」", async () => {
    const plan = makeTransferPlan({ id: "p1", status: "paused" }, null);
    mockPlans = [plan];
    mockDetails.set("p1", makeDetail(plan, []));
    const { list } = mountHarness();
    await list.load();
    await flushPromises();
    await list.changeStatus("p1", "active");
    await flushPromises();
    expect(lastMessage("success")).toBe("已恢复");
    expect(list.rows.value[0]!.plan.core.status).toBe("active");
  });

  it("取消：→ cancelled，成功提示「已取消」", async () => {
    const plan = makeTransferPlan({ id: "c1" }, null);
    mockPlans = [plan];
    mockDetails.set("c1", makeDetail(plan, []));
    const { list } = mountHarness();
    await list.load();
    await flushPromises();
    await list.changeStatus("c1", "cancelled");
    await flushPromises();
    expect(lastMessage("success")).toBe("已取消");
    expect(list.rows.value[0]!.plan.core.status).toBe("cancelled");
  });

  it("状态命令失败：「操作失败」错误提示、不重拉", async () => {
    const plan = makeTransferPlan({ id: "a1" }, null);
    mockPlans = [plan];
    mockDetails.set("a1", makeDetail(plan, []));
    const { list } = mountHarness();
    await list.load();
    await flushPromises();
    wireInvokeSeam({
      overrides: {
        update_scheduled_transaction_status: () => Promise.reject(new Error("状态不允许变更")),
        list_scheduled_transactions: () => mockPlans,
      },
    });
    await list.changeStatus("a1", "paused");
    await flushPromises();
    expect(lastMessage("error")).toBe("操作失败: 状态不允许变更");
    expect(listCalls()).toBe(1);
  });
});

describe("isUnfinishedStatus（Plan Lifecycle「未结束」判据）", () => {
  it("active 与 paused 未结束；cancelled 与 completed 已结束", () => {
    expect(isUnfinishedStatus("active")).toBe(true);
    expect(isUnfinishedStatus("paused")).toBe(true);
    expect(isUnfinishedStatus("cancelled")).toBe(false);
    expect(isUnfinishedStatus("completed")).toBe(false);
  });
});

describe("useScheduledPlanList 行操作描述符", () => {
  it("可用性矩阵：再建一份任意状态可用；active = 期次/再建/暂停/取消；paused = 期次/再建/恢复/取消；completed 与 cancelled = 期次/再建（#2348）", async () => {
    const plans = [
      makeTransferPlan({ id: "a1", status: "active" }, null),
      makeTransferPlan({ id: "p1", status: "paused" }, null),
      makeTransferPlan({ id: "d1", status: "completed" }, null),
      makeTransferPlan({ id: "c1", status: "cancelled" }, null),
    ];
    mockPlans = plans;
    plans.forEach((p) => mockDetails.set(p.core.id, makeDetail(p, [])));
    const { list } = mountHarness();
    await list.load();
    await flushPromises();
    const availableKeys = (row: ScheduledPlanRow<TransferExt>) =>
      list
        .rowActions(row)
        .filter((a) => a.available)
        .map((a) => a.key);
    const row = (id: string) => list.rows.value.find((r) => r.plan.core.id === id)!;
    expect(availableKeys(row("a1"))).toEqual(["detail", "duplicate", "pause", "cancel"]);
    expect(availableKeys(row("p1"))).toEqual(["detail", "duplicate", "resume", "cancel"]);
    expect(availableKeys(row("d1"))).toEqual(["detail", "duplicate"]);
    expect(availableKeys(row("c1"))).toEqual(["detail", "duplicate"]);
  });

  it("描述符自带标签、确认文案（确认弹层留适配器）与 run 动作；run 接通详情回调与状态命令", async () => {
    const plan = makeTransferPlan({ id: "a1" }, null);
    mockPlans = [plan];
    mockDetails.set("a1", makeDetail(plan, []));
    const { list, detailOpened, duplicateOpened } = mountHarness();
    await list.load();
    await flushPromises();
    const row = list.rows.value[0]!;
    const actions = Object.fromEntries(list.rowActions(row).map((a) => [a.key, a]));
    expect(actions.detail!.label).toBe("期次");
    expect(actions.duplicate!.label).toBe("再建一份");
    expect(actions.duplicate!.confirm).toBeNull();
    actions.duplicate!.run();
    expect(duplicateOpened).toEqual(["a1"]);
    expect(actions.pause!.label).toBe("暂停");
    expect(actions.resume!.label).toBe("恢复");
    expect(actions.cancel!.label).toBe("取消");
    expect(actions.cancel!.confirm).toBe(
      "取消后不再自动转账，已生成的交易与历史期次保留。确认取消？",
    );
    expect(actions.pause!.confirm).toBe("暂停后不再执行，记录保留，可随时恢复。确认暂停？");

    actions.detail!.run();
    expect(detailOpened).toEqual(["a1"]);
    actions.cancel!.run();
    await flushPromises();
    expect(
      mockInvoke.mock.calls.some(
        ([cmd, args]) =>
          cmd === "update_scheduled_transaction_status" &&
          (args as { input: { new_status: string } }).input.new_status === "cancelled",
      ),
    ).toBe(true);
  });
});

describe("useScheduledPlanList 工厂形态", () => {
  it("每次调用返回独立实例：状态互不串扰", async () => {
    mockPlans = [makeTransferPlan({ id: "t1" }, null)];
    mockDetails.set("t1", makeDetail(mockPlans[0], []));
    const first = mountHarness();
    await first.list.load();
    await flushPromises();
    const second = mountHarness();
    expect(first.list.rows.value.map((r) => r.plan.core.id)).toEqual(["t1"]);
    expect(second.list.rows.value).toEqual([]);
    second.list.setStatusFilter("paused");
    await flushPromises();
    expect(second.list.statusFilter.value).toBe("paused");
    expect(first.list.statusFilter.value).toBe("active");
  });
});

describe("周期选项与周期标签单源（#309 显式可见变化：转账下拉统一为「每天/每周/每月/每年」）", () => {
  it("周期选项表单源：四项与 RecurrenceType 一一对应", () => {
    expect(scheduledRecurrenceOptions()).toEqual([
      { label: "每天", value: "daily" },
      { label: "每周", value: "weekly" },
      { label: "每月", value: "monthly" },
      { label: "每年", value: "yearly" },
    ]);
  });

  it("周期标签：interval=1「每X」、interval>1「每N X」、未知类型兜底显示原值", () => {
    expect(scheduledRecurrenceLabel("monthly", 1)).toBe("每月");
    expect(scheduledRecurrenceLabel("monthly", 2)).toBe("每2月");
    expect(scheduledRecurrenceLabel("weekly", 1)).toBe("每周");
    expect(scheduledRecurrenceLabel("daily", 3)).toBe("每3天");
    expect(scheduledRecurrenceLabel("yearly", 1)).toBe("每年");
    expect(scheduledRecurrenceLabel("unknown", 1)).toBe("每unknown");
  });
});

describe("#2571 行操作危险语义与行级忙碌锁", () => {
  it("取消动作 danger=true，暂停/恢复非 danger", async () => {
    const plan = makeTransferPlan({ id: "t1", note: "月度储蓄" }, null);
    mockPlans = [plan];
    mockDetails.set("t1", makeDetail(plan, []));
    const { list } = mountHarness();
    await list.load();
    await flushPromises();
    const row = list.rows.value[0];
    const actions = list.rowActions(row);
    expect(actions.find((a) => a.key === "cancel")!.danger).toBe(true);
    expect(actions.find((a) => a.key === "pause")!.danger).toBeFalsy();
    expect(actions.find((a) => a.key === "resume")!.danger).toBeFalsy();
  });

  it("changeStatus 行级忙碌锁：并发重复调用只发一次状态命令（删除锁即红）", async () => {
    const plan = makeTransferPlan({ id: "t1", note: "月度储蓄", status: "paused" as never }, null);
    mockPlans = [plan];
    mockDetails.set("t1", makeDetail(plan, []));
    let release: ((v: unknown) => void) | null = null;
    const gate = new Promise<unknown>((resolve) => {
      release = resolve;
    });
    wireInvokeSeam({
      overrides: {
        ...PLAN_INVOKE,
        update_scheduled_transaction_status: () => gate,
      },
    });
    const { list } = mountHarness();
    await list.load();
    await flushPromises();
    const first = list.changeStatus("t1", "active");
    const second = list.changeStatus("t1", "active");
    await flushPromises();
    const calls = () =>
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "update_scheduled_transaction_status").length;
    expect(calls()).toBe(1);
    const row = list.rows.value[0];
    expect(list.rowActions(row).find((a) => a.key === "resume")!.busy).toBe(true);
    release!(undefined);
    await Promise.all([first, second]);
    await flushPromises();
    expect(calls()).toBe(1);
    expect(list.rowActions(list.rows.value[0]).find((a) => a.key === "resume")!.busy).toBe(false);
  });

  it("周期单位选项使用单位词条（天/周/月/年）", async () => {
    const { scheduledRecurrenceUnitOptions } = await import("../useScheduledPlanList");
    expect(scheduledRecurrenceUnitOptions()).toEqual([
      { label: "天", value: "daily" },
      { label: "周", value: "weekly" },
      { label: "月", value: "monthly" },
      { label: "年", value: "yearly" },
    ]);
    expect(scheduledRecurrenceLabel("monthly", 1)).toBe("每月");
    expect(scheduledRecurrenceLabel("monthly", 2)).toBe("每2月");
  });
});
