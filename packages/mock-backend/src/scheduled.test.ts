import { beforeEach, describe, expect, it } from "vitest";
import { installMockBackend } from "./index";
import { invoke } from "./tauri/core";
import { listen } from "./tauri/event";

beforeEach(() => {
  installMockBackend();
});

function captureLedgerChanged(): () => number {
  let count = 0;
  void listen("ledger:changed", () => {
    count++;
  });
  return () => count;
}

interface WithExtRow {
  core: {
    id: string;
    kind: string;
    status: string;
    account_id: string;
    category_id: string | null;
    amount_cents: number;
    note: string | null;
  };
  merchant_id: string | null;
  policy_id: string | null;
  total_amount_cents: number | null;
  total_occurrences: number | null;
  to_account_id: string | null;
  failed_occurrences: number;
  next_pending_occurrence: {
    scheduled_date: string;
    amount_cents: number;
  } | null;
}

interface OccRow {
  id: string;
  scheduled_date: string;
  status: string;
  transaction_id: string | null;
  amount_cents: number;
}

async function listPlans(): Promise<WithExtRow[]> {
  return invoke<WithExtRow[]>("list_scheduled_transactions");
}

async function detailOf(id: string): Promise<{
  core: { id: string; status: string; amount_cents: number };
  extension: Record<string, unknown>;
  pending_occurrences: OccRow[];
  completed_occurrences: number;
  completed_amount_cents: number;
  occurrences: OccRow[];
}> {
  return invoke("get_scheduled_transaction_detail", { id });
}

async function createSubscription(input: Record<string, unknown> = {}): Promise<string> {
  return invoke<string>("create_scheduled_transaction", {
    input: {
      kind: "subscription",
      account_id: "mock-acc-ewallet",
      amount_cents: 3_000,
      currency_code: "CNY",
      recurrence_type: "monthly",
      recurrence_interval: 1,
      recurrence_day: 10,
      start_date: "2026-02-10",
      note: "云存储",
      merchant_id: "mock-mch-jd",
      ...input,
    },
  });
}

describe("定时计划读：列表与详情投影", () => {
  it("list/detail：自建订阅与转账的形态扩展投影，期次全 pending", async () => {
    const subId = await createSubscription();
    const transferId = await invoke<string>("create_scheduled_transaction", {
      input: {
        kind: "scheduled_transfer",
        account_id: "mock-acc-bank",
        amount_cents: 123_400,
        currency_code: "CNY",
        recurrence_type: "monthly",
        recurrence_interval: 1,
        recurrence_day: 5,
        start_date: "2026-02-05",
        note: "自建定投",
        to_account_id: "mock-acc-invest",
      },
    });

    const rows = await listPlans();
    expect(rows.find((r) => r.core.id === subId)).toMatchObject({
      merchant_id: "mock-mch-jd",
      policy_id: null,
      total_amount_cents: null,
      total_occurrences: null,
      to_account_id: null,
    });
    expect(rows.find((r) => r.core.id === transferId)).toMatchObject({
      merchant_id: null,
      policy_id: null,
      to_account_id: "mock-acc-invest",
      total_occurrences: null,
    });

    const detail = await detailOf(subId);
    expect(detail.extension).toEqual({
      scheduled_transaction_id: subId,
      merchant_id: "mock-mch-jd",
      policy_id: null,
    });
    expect(detail.completed_occurrences).toBe(0);
    expect(detail.completed_amount_cents).toBe(0);
    expect(detail.occurrences).toHaveLength(12);
    expect(detail.pending_occurrences).toHaveLength(detail.occurrences.length);
    expect(detail.occurrences.every((o) => o.status === "pending")).toBe(true);
  });

  it("读命令不发 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    await listPlans();
    await invoke("get_scheduled_transaction_detail", { id: "mock-sch-transfer" });
    await invoke("subscription_spend_overview");
    expect(changed()).toBe(0);
  });
});

describe("订阅花费总览：响应内恒等式与自建执行增量", () => {
  it("月份窗口/本月本年自洽；自建订阅十二月执行后本月本年与该行同步增自建额", async () => {
    const before = await invoke<{
      native_currency: string;
      this_month_native_cents: number;
      this_year_native_cents: number;
      months: { month: string; native_cents: number }[];
      rows: Array<{
        plan_id: string;
        amount_cents: number;
        this_month_native_cents: number;
        this_year_native_cents: number;
      }>;
      projected_month_native_cents: number;
      projected_year_native_cents: number;
    }>("subscription_spend_overview");

    expect(before.months).toHaveLength(12);
    expect(before.this_month_native_cents).toBe(before.months[11]?.native_cents);
    const thisYear = before.months[11]?.month.slice(0, 4);
    expect(before.this_year_native_cents).toBe(
      before.months
        .filter((m) => m.month.startsWith(String(thisYear)))
        .reduce((sum, m) => sum + m.native_cents, 0),
    );
    expect(before.projected_year_native_cents).toBe(before.projected_month_native_cents * 12);

    const planId = await createSubscription({
      recurrence_day: 5,
      start_date: "2026-12-05",
      note: "十二月自建订阅",
    });
    const detail = await detailOf(planId);
    const firstOcc = detail.occurrences[0];
    if (!firstOcc) throw new Error("测试辅助：首期缺席");
    await invoke("execute_scheduled_occurrence", { input: { occurrence_id: firstOcc.id } });

    const after = await invoke<typeof before>("subscription_spend_overview");
    expect(after.this_month_native_cents).toBe(before.this_month_native_cents + 3_000);
    expect(after.this_year_native_cents).toBe(before.this_year_native_cents + 3_000);
    expect(after.rows.find((r) => r.plan_id === planId)).toMatchObject({
      amount_cents: 3_000,
      this_month_native_cents: 3_000,
      this_year_native_cents: 3_000,
    });
  });
});

describe("建计划 → 期次出现 → 手动执行 → 流水出现（主闭环）", () => {
  it("create 展开首段期次、execute 真落交易并回填（恰发一次信号）", async () => {
    const changed = captureLedgerChanged();

    const planId = await invoke<string>("create_scheduled_transaction", {
      input: {
        kind: "subscription",
        account_id: "mock-acc-ewallet",
        amount_cents: 3_000,
        currency_code: "CNY",
        recurrence_type: "monthly",
        recurrence_interval: 1,
        recurrence_day: 10,
        start_date: "2026-02-10",
        note: "云存储",
        merchant_id: "mock-mch-jd",
      },
    });
    expect(changed()).toBe(1);

    const created = await detailOf(planId);
    expect(created.occurrences.map((o) => o.scheduled_date)).toEqual([
      "2026-02-10",
      "2026-03-10",
      "2026-04-10",
      "2026-05-10",
      "2026-06-10",
      "2026-07-10",
      "2026-08-10",
      "2026-09-10",
      "2026-10-10",
      "2026-11-10",
      "2026-12-10",
      "2027-01-10",
    ]);
    expect(created.occurrences.every((o) => o.status === "pending")).toBe(true);

    const occId = created.occurrences[0]?.id;
    if (!occId) throw new Error("测试辅助：首期缺席");
    const txnId = await invoke<string>("execute_scheduled_occurrence", {
      input: { occurrence_id: occId },
    });
    expect(changed()).toBe(2);

    const txns = await invoke<{ items: { id: string }[] }>("list_transactions");
    const landed = txns.items.find((t) => t.id === txnId);
    expect(landed).toMatchObject({
      kind: "expense",
      amount_cents: 3_000,
      account_id: "mock-acc-ewallet",
      merchant_id: "mock-mch-jd",
      note: "云存储",
      date: "2026-02-10",
    });

    const after = await detailOf(planId);
    const executed = after.occurrences.find((o) => o.id === occId);
    expect(executed).toMatchObject({ status: "completed", transaction_id: txnId });
    expect(after.completed_occurrences).toBe(1);
    expect(after.completed_amount_cents).toBe(3_000);
  });

  it("自建定时转账期次执行落 transfer 流水（两账户、无商户）", async () => {
    const planId = await invoke<string>("create_scheduled_transaction", {
      input: {
        kind: "scheduled_transfer",
        account_id: "mock-acc-bank",
        amount_cents: 123_400,
        currency_code: "CNY",
        recurrence_type: "monthly",
        recurrence_interval: 1,
        recurrence_day: 5,
        start_date: "2026-02-05",
        note: "自建定投转账",
        to_account_id: "mock-acc-invest",
      },
    });
    const occId = (await detailOf(planId)).occurrences[0]?.id;
    if (!occId) throw new Error("测试辅助：首期缺席");
    const txnId = await invoke<string>("execute_scheduled_occurrence", {
      input: { occurrence_id: occId },
    });
    const txns = await invoke<{ items: { id: string }[] }>("list_transactions");
    expect(txns.items.find((t) => t.id === txnId)).toMatchObject({
      kind: "transfer",
      amount_cents: 123_400,
      account_id: "mock-acc-bank",
      to_account_id: "mock-acc-invest",
      merchant_id: null,
      date: "2026-02-05",
    });
  });

  it("分期建计划金额分配：整除基准 + 末期尾差（自建入参人算）", async () => {
    const planId = await invoke<string>("create_scheduled_transaction", {
      input: {
        kind: "installment",
        account_id: "mock-acc-credit",
        amount_cents: 1_041,
        currency_code: "CNY",
        recurrence_type: "monthly",
        recurrence_interval: 1,
        recurrence_day: 20,
        start_date: "2026-02-20",
        note: "相机分期",
        merchant_id: "mock-mch-jd",
        total_amount_cents: 12_500,
        total_occurrences: 12,
      },
    });
    const detail = await detailOf(planId);
    expect(detail.occurrences.map((o) => o.amount_cents)).toEqual([
      1_041, 1_041, 1_041, 1_041, 1_041, 1_041, 1_041, 1_041, 1_041, 1_041, 1_041, 1_049,
    ]);
    expect(detail.extension).toEqual({
      scheduled_transaction_id: planId,
      merchant_id: "mock-mch-jd",
      total_amount_cents: 12_500,
      total_occurrences: 12,
    });
  });

  it("月度 recurrence_day 锚定与月末钳制（31 号在 2 月钳到 28）", async () => {
    const planId = await invoke<string>("create_scheduled_transaction", {
      input: {
        kind: "subscription",
        account_id: "mock-acc-cash",
        amount_cents: 1_000,
        currency_code: "CNY",
        recurrence_type: "monthly",
        recurrence_interval: 1,
        recurrence_day: 31,
        start_date: "2026-01-31",
      },
    });
    const detail = await detailOf(planId);
    expect(detail.occurrences.slice(0, 6).map((o) => o.scheduled_date)).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
      "2026-05-31",
      "2026-06-30",
    ]);
  });

  it("自建分期全部期次执行完 → 计划自动置 completed", async () => {
    const planId = await invoke<string>("create_scheduled_transaction", {
      input: {
        kind: "installment",
        account_id: "mock-acc-credit",
        amount_cents: 1_000,
        currency_code: "CNY",
        recurrence_type: "monthly",
        recurrence_interval: 1,
        recurrence_day: 20,
        start_date: "2026-02-20",
        note: "自建小分期",
        merchant_id: "mock-mch-jd",
        total_amount_cents: 2_000,
        total_occurrences: 2,
      },
    });
    const before = await detailOf(planId);
    for (const occ of before.occurrences.filter((o) => o.status === "pending")) {
      await invoke("execute_scheduled_occurrence", { input: { occurrence_id: occ.id } });
    }
    const rows = await listPlans();
    expect(rows.find((r) => r.core.id === planId)?.core.status).toBe("completed");
    const after = await detailOf(planId);
    expect(after.completed_occurrences).toBe(2);
    expect(after.completed_amount_cents).toBe(2_000);
  });

  it("非 pending 期次与暂停计划的期次执行被拒（不发信号）", async () => {
    const planId = await createSubscription();
    const detail = await detailOf(planId);
    const first = detail.occurrences[0];
    const second = detail.occurrences[1];
    if (!first || !second) throw new Error("测试辅助：期次缺席");
    await invoke("execute_scheduled_occurrence", { input: { occurrence_id: first.id } });

    const changed = captureLedgerChanged();
    await expect(
      invoke("execute_scheduled_occurrence", { input: { occurrence_id: first.id } }),
    ).rejects.toThrow(/期次状态/);
    expect(changed()).toBe(0);

    await invoke("update_scheduled_transaction_status", {
      input: { id: planId, new_status: "paused" },
    });
    const before = changed();
    await expect(
      invoke("execute_scheduled_occurrence", { input: { occurrence_id: second.id } }),
    ).rejects.toThrow(/活跃/);
    expect(changed()).toBe(before);
  });
});

describe("计划状态与订阅编辑", () => {
  it("取消自建订阅：pending 期次级联 cancelled、恰发一次信号", async () => {
    const planId = await createSubscription();
    const first = (await detailOf(planId)).occurrences[0];
    if (!first) throw new Error("测试辅助：首期缺席");
    await invoke("execute_scheduled_occurrence", { input: { occurrence_id: first.id } });
    const pendingBefore = (await detailOf(planId)).pending_occurrences.length;

    const changed = captureLedgerChanged();
    await invoke("update_scheduled_transaction_status", {
      input: { id: planId, new_status: "cancelled" },
    });
    expect(changed()).toBe(1);

    const detail = await detailOf(planId);
    expect(detail.core.status).toBe("cancelled");
    expect(detail.occurrences.filter((o) => o.status === "cancelled")).toHaveLength(pendingBefore);
    expect(detail.occurrences.filter((o) => o.status === "completed")).toHaveLength(1);
    expect(detail.pending_occurrences).toHaveLength(0);
  });

  it("闭集外状态值被拒", async () => {
    await expect(
      invoke("update_scheduled_transaction_status", {
        input: { id: "mock-sch-transfer", new_status: "bogus" },
      }),
    ).rejects.toThrow(/状态/);
  });

  it("订阅编辑非金额字段全量替换，恰发一次信号；金额不变", async () => {
    const planId = await createSubscription({ note: "原订阅备注" });
    const changed = captureLedgerChanged();
    await invoke("update_scheduled_subscription", {
      input: {
        id: planId,
        account_id: "mock-acc-cash",
        category_id: "mock-cat-food",
        note: "云存储改道",
        merchant_id: "mock-mch-meituan",
      },
    });
    expect(changed()).toBe(1);

    const rows = await listPlans();
    const row = rows.find((r) => r.core.id === planId);
    expect(row?.core.account_id).toBe("mock-acc-cash");
    expect(row?.core.category_id).toBe("mock-cat-food");
    expect(row?.core.note).toBe("云存储改道");
    expect(row?.merchant_id).toBe("mock-mch-meituan");
    expect(row?.core.amount_cents).toBe(3_000);
  });

  it("携带 amount_cents / total_amount_cents 哨兵被拒（含显式 null，不发信号）", async () => {
    const planId = await createSubscription({ note: "哨兵订阅" });
    const changed = captureLedgerChanged();
    await expect(
      invoke("update_scheduled_subscription", {
        input: {
          id: planId,
          account_id: "mock-acc-ewallet",
          amount_cents: 9_999,
        },
      }),
    ).rejects.toThrow(/订阅金额不可编辑/);

    await expect(
      invoke("update_scheduled_subscription", {
        input: {
          id: planId,
          account_id: "mock-acc-ewallet",
          total_amount_cents: null,
        },
      }),
    ).rejects.toThrow(/订阅金额不可编辑/);

    expect(changed()).toBe(0);
    const rows = await listPlans();
    expect(rows.find((r) => r.core.id === planId)?.core.note).toBe("哨兵订阅");
  });

  it("异币种账户更新被拒且计划不变、不发信号；同币种放行（#2573）", async () => {
    const planId = await createSubscription({ note: "币种守卫订阅" });
    const changed = captureLedgerChanged();
    await expect(
      invoke("update_scheduled_subscription", {
        input: {
          id: planId,
          account_id: "mock-acc-usd",
          category_id: "mock-cat-food",
          note: "改道美元账户",
          merchant_id: "mock-mch-meituan",
        },
      }),
    ).rejects.toThrow(/与计划币种.*不一致/);
    expect(changed()).toBe(0);
    const before = (await listPlans()).find((r) => r.core.id === planId);
    expect(before?.core.account_id).toBe("mock-acc-ewallet");
    expect(before?.core.note).toBe("币种守卫订阅");
    expect(before?.merchant_id).toBe("mock-mch-jd");

    await invoke("update_scheduled_subscription", {
      input: {
        id: planId,
        account_id: "mock-acc-cash",
        category_id: "mock-cat-food",
        note: "改道同币种账户",
        merchant_id: "mock-mch-meituan",
      },
    });
    expect(changed()).toBe(1);
    const after = (await listPlans()).find((r) => r.core.id === planId);
    expect(after?.core.account_id).toBe("mock-acc-cash");
    expect(after?.core.note).toBe("改道同币种账户");
  });
});

describe("期次展开：按计划推进后续序列", () => {
  it("自建订阅从最后一期下一期起补 12 期（月度 day 10 锚定）", async () => {
    const planId = await createSubscription();
    const beforeLast = (await detailOf(planId)).occurrences.at(-1)?.scheduled_date ?? "";

    const changed = captureLedgerChanged();
    const ids = await invoke<string[]>("expand_scheduled_occurrences", {
      id: planId,
    });
    expect(ids).toHaveLength(12);
    expect(changed()).toBe(1);

    const detail = await detailOf(planId);
    const added = detail.occurrences.slice(-12);
    expect(added.every((o) => o.status === "pending")).toBe(true);
    expect(added.every((o) => o.scheduled_date > beforeLast)).toBe(true);
    expect(added.every((o) => o.scheduled_date.slice(8, 10) === "10")).toBe(true);
    const dates = added.map((o) => o.scheduled_date);
    expect([...dates].sort()).toEqual(dates);
  });

  it("分期已展开满额 → 空结果零信号；非 active 计划 → 空", async () => {
    const installmentId = await invoke<string>("create_scheduled_transaction", {
      input: {
        kind: "installment",
        account_id: "mock-acc-credit",
        amount_cents: 1_000,
        currency_code: "CNY",
        recurrence_type: "monthly",
        recurrence_interval: 1,
        recurrence_day: 20,
        start_date: "2026-02-20",
        note: "满额分期",
        merchant_id: "mock-mch-jd",
        total_amount_cents: 12_000,
        total_occurrences: 12,
      },
    });
    const changed = captureLedgerChanged();
    const none = await invoke<string[]>("expand_scheduled_occurrences", {
      id: installmentId,
    });
    expect(none).toEqual([]);
    expect(changed()).toBe(0);

    const subId = await createSubscription();
    await invoke("update_scheduled_transaction_status", {
      input: { id: subId, new_status: "paused" },
    });
    const afterPause = changed();
    const paused = await invoke<string[]>("expand_scheduled_occurrences", {
      id: subId,
    });
    expect(paused).toEqual([]);
    expect(changed()).toBe(afterPause);
  });
});

describe("failed_occurrences 计数聚合（#2569）", () => {
  it("list_scheduled_transactions 正确统计未删除的 failed 期次并忽略其他状态", async () => {
    const planId = await createSubscription({ note: "含失败期次订阅" });
    const detail = await detailOf(planId);
    const { db } = await import("./state");
    const occ0 = detail.occurrences[0]!;
    const occ1 = detail.occurrences[1]!;
    const occ2 = detail.occurrences[2]!;
    const row0 = db().scheduledOccurrences.find((o) => o.id === occ0.id)!;
    const row1 = db().scheduledOccurrences.find((o) => o.id === occ1.id)!;
    const row2 = db().scheduledOccurrences.find((o) => o.id === occ2.id)!;
    row0.status = "failed";
    row1.status = "failed";
    row2.status = "failed";
    row2.is_deleted = true;

    const rows = await listPlans();
    expect(rows.find((r) => r.core.id === planId)?.failed_occurrences).toBe(2);

    await invoke("execute_scheduled_occurrence", { input: { occurrence_id: occ0.id } });
    const afterRetry = await listPlans();
    expect(afterRetry.find((r) => r.core.id === planId)?.failed_occurrences).toBe(1);
  });
});

describe("next_pending_occurrence 聚合（#2618）", () => {
  it("list_scheduled_transactions 返回最早未删除 pending 期次，同日按 id 升序且执行后推进", async () => {
    const planId = await createSubscription({ note: "含待执行期次订阅" });
    const detail = await detailOf(planId);
    const { db } = await import("./state");
    const occ0 = detail.pending_occurrences[0]!;
    const occ1 = detail.pending_occurrences[1]!;
    const row0 = db().scheduledOccurrences.find((o) => o.id === occ0.id)!;
    const row1 = db().scheduledOccurrences.find((o) => o.id === occ1.id)!;
    row0.is_deleted = true;
    row1.amount_cents = 4567;

    const rows = await listPlans();
    expect(rows.find((r) => r.core.id === planId)?.next_pending_occurrence).toEqual({
      scheduled_date: occ1.scheduled_date,
      amount_cents: 4567,
    });

    await invoke("execute_scheduled_occurrence", { input: { occurrence_id: occ1.id } });
    const afterExec = await listPlans();
    const occ2 = detail.pending_occurrences[2]!;
    expect(afterExec.find((r) => r.core.id === planId)?.next_pending_occurrence).toEqual({
      scheduled_date: occ2.scheduled_date,
      amount_cents: occ2.amount_cents,
    });
  });
});
