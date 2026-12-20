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

interface ProgressRow {
  goal: {
    id: string;
    name: string;
    status: string;
    account_ids: string[];
    planned_monthly_cents: number | null;
    archived_saved_cents: number | null;
  };
  saved_cents: number;
  remaining_cents: number;
  achieved: boolean;
  currency_code: string;
  pace_monthly_cents: number | null;
  pace_source: string | null;
  eta_months: number | null;
  eta_month: string | null;
  required_monthly_cents: number | null;
  pace_delta_cents: number | null;
  unpriced_holdings_count: number;
  excluded_account_ids: string[];
}

async function progressOf(goalId: string): Promise<ProgressRow> {
  const rows = await invoke<ProgressRow[]>("savings_goal_progress");
  const row = rows.find((r) => r.goal.id === goalId);
  if (!row) throw new Error(`测试辅助：进度行缺席 ${goalId}`);
  return row;
}

async function createAccount(name: string, type = "cash"): Promise<string> {
  return invoke<string>("create_account", {
    input: { name, type, currency_code: "CNY", initial_balance_cents: 0 },
  });
}

async function createGoal(
  name: string,
  targetAmountCents: number,
  input: {
    deadline?: string | null;
    plannedMonthlyCents?: number | null;
    accountIds?: string[];
  } = {},
): Promise<string> {
  return invoke<string>("create_savings_goal", {
    input: {
      name,
      target_amount_cents: targetAmountCents,
      deadline: input.deadline ?? null,
      planned_monthly_cents: input.plannedMonthlyCents ?? null,
      account_ids: input.accountIds ?? [],
    },
  });
}

async function transferIn(toAccountId: string, amountCents: number): Promise<void> {
  await invoke<string>("create_transaction", {
    input: {
      kind: "transfer",
      amount_cents: amountCents,
      currency_code: "CNY",
      account_id: "mock-acc-bank",
      to_account_id: toAccountId,
      date: "2026-12-01",
    },
  });
}

function addMonthsToYearMonth(yearMonth: string, months: number): string {
  const [year, month] = yearMonth.split("-").map(Number);
  const total = year * 12 + (month - 1) + months;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
}

describe("蓄水进度读：自建目标与双向推算", () => {
  it("读命令不发 ledger:changed", async () => {
    const changed = captureLedgerChanged();
    await invoke("savings_goal_progress");
    expect(changed()).toBe(0);
  });

  it("ETA 上取整：剩余 1_000_000、节奏 300_000 → ceil = 4 个月", async () => {
    const id = await createGoal("推算目标", 1_000_000, { plannedMonthlyCents: 300_000 });
    const row = await progressOf(id);
    expect(row.saved_cents).toBe(0);
    expect(row.remaining_cents).toBe(1_000_000);
    expect(row.pace_monthly_cents).toBe(300_000);
    expect(row.pace_source).toBe("manual");
    expect(row.eta_months).toBe(4);
    expect(row.eta_month).toBe(addMonthsToYearMonth("2026-12", 4));
    expect(row.required_monthly_cents).toBeNull();
    expect(row.pace_delta_cents).toBeNull();
  });

  it("有截止反推：所需月存上取整 + 落后差值；有截止不给 ETA", async () => {
    const id = await createGoal("截止目标", 1_000_000, {
      deadline: "2027-04-10",
      plannedMonthlyCents: 100_000,
    });
    const row = await progressOf(id);
    expect(row.eta_months).toBeNull();
    expect(row.required_monthly_cents).toBe(250_000);
    expect(row.pace_delta_cents).toBe(-150_000);
  });

  it("截止落在当月：按 1 个整月计", async () => {
    const id = await createGoal("当月截止目标", 1_000_000, {
      deadline: "2026-12-31",
      plannedMonthlyCents: 100_000,
    });
    const row = await progressOf(id);
    expect(row.required_monthly_cents).toBe(1_000_000);
    expect(row.pace_delta_cents).toBe(-900_000);
  });

  it("截止日已过：不虚构月存，反推字段缺席", async () => {
    const id = await createGoal("过期截止目标", 1_000_000, {
      deadline: "2026-11-30",
      plannedMonthlyCents: 100_000,
    });
    const row = await progressOf(id);
    expect(row.required_monthly_cents).toBeNull();
    expect(row.pace_delta_cents).toBeNull();
  });

  it("节奏为零（未手填）：推算字段整体缺席，不虚构时点", async () => {
    const id = await createGoal("无节奏目标", 1_000_000, { plannedMonthlyCents: null });
    const row = await progressOf(id);
    expect(row.pace_monthly_cents).toBeNull();
    expect(row.pace_source).toBeNull();
    expect(row.eta_months).toBeNull();
    expect(row.eta_month).toBeNull();
  });

  it("达成态：还差 ≤ 0、达成为真；节奏仍随行携带、时点推算缺席", async () => {
    const acc = await createAccount("速成卡");
    const id = await createGoal("速成目标", 1_000_000, {
      plannedMonthlyCents: 100_000,
      accountIds: [acc],
    });
    await transferIn(acc, 1_000_000);
    const row = await progressOf(id);
    expect(row.saved_cents).toBe(1_000_000);
    expect(row.remaining_cents).toBe(0);
    expect(row.achieved).toBe(true);
    expect(row.pace_monthly_cents).toBe(100_000);
    expect(row.pace_source).toBe("manual");
    expect(row.eta_months).toBeNull();
    expect(row.required_monthly_cents).toBeNull();
  });

  it("创建传入 planned_monthly_cents 一次请求立即可读", async () => {
    const id = await createGoal("原子月存目标", 600_000, { plannedMonthlyCents: 42_000 });
    const row = await progressOf(id);
    expect(row.goal.planned_monthly_cents).toBe(42_000);
    expect(row.pace_monthly_cents).toBe(42_000);
    expect(row.pace_source).toBe("manual");
  });
});

describe("目标写闭环：建目标 → 关联账户 → 蓄水 → 进度变化", () => {
  it("create 不新建账户，关联真实账户恰发一次信号", async () => {
    const acc = await createAccount("换车卡");
    const changed = captureLedgerChanged();
    const id = await invoke<string>("create_savings_goal", {
      input: {
        name: "换车基金",
        target_amount_cents: 600_000,
        deadline: "2027-06-30",
        planned_monthly_cents: null,
        account_ids: [acc],
      },
    });
    expect(id).toBeTruthy();
    expect(changed()).toBe(1);

    const accounts = await invoke<Array<{ id: string; name: string }>>("list_accounts");
    expect(accounts.find((a) => a.name === "换车基金")).toBeUndefined();
    expect(accounts.find((a) => a.id === acc)?.name).toBe("换车卡");

    const row = await progressOf(id);
    expect(row.goal.account_ids).toEqual([acc]);
    expect(row.saved_cents).toBe(0);
    expect(row.remaining_cents).toBe(600_000);
    expect(row.required_monthly_cents).toBe(100_000);
    expect(row.currency_code).toBe("CNY");
    expect(row.unpriced_holdings_count).toBe(0);
    expect(row.excluded_account_ids).toEqual([]);
  });

  it("蓄水（往关联账户转账）→ 进度变化；目标额改小即时达成", async () => {
    const acc = await createAccount("旅行卡");
    const id = await createGoal("旅行基金", 500_000, { accountIds: [acc] });
    await transferIn(acc, 250_000);
    const after = await progressOf(id);
    expect(after.saved_cents).toBe(250_000);
    expect(after.remaining_cents).toBe(250_000);

    await invoke<void>("update_savings_goal", {
      id,
      input: {
        name: "旅行基金",
        target_amount_cents: 250_000,
        deadline: null,
        planned_monthly_cents: null,
        account_ids: [acc],
      },
    });
    const achievedRow = await progressOf(id);
    expect(achievedRow.achieved).toBe(true);
    expect(achievedRow.remaining_cents).toBe(0);
  });

  it("update 改名不联动账户名；account_ids 全量替换", async () => {
    const other = await createAccount("备用卡");
    await invoke<void>("update_savings_goal", {
      id: "mock-goal-emergency",
      input: {
        name: "安全垫",
        target_amount_cents: 800_000,
        deadline: "2027-06-30",
        planned_monthly_cents: 150_000,
        account_ids: [other],
      },
    });
    const accounts = await invoke<Array<{ id: string; name: string }>>("list_accounts");
    expect(accounts.find((a) => a.id === "mock-acc-goal-emergency")?.name).toBe("应急基金");

    const row = await progressOf("mock-goal-emergency");
    expect(row.goal).toMatchObject({ name: "安全垫", target_amount_cents: 800_000 });
    expect(row.goal.account_ids).toEqual([other]);
    expect(row.pace_monthly_cents).toBe(150_000);
    expect(row.remaining_cents).toBe(800_000 - row.saved_cents);
  });

  it("create 校验：空名称、不可关联类型、账户不存在、已被占用均拒绝且不落行", async () => {
    const changed = captureLedgerChanged();
    await expect(
      invoke("create_savings_goal", {
        input: { name: "  ", target_amount_cents: 1000, deadline: null },
      }),
    ).rejects.toThrow(/name-required/);
    await expect(
      invoke("create_savings_goal", {
        input: {
          name: "类型违规",
          target_amount_cents: 1000,
          deadline: null,
          account_ids: ["mock-acc-credit"],
        },
      }),
    ).rejects.toThrow(/account-type-not-allowed/);
    await expect(
      invoke("create_savings_goal", {
        input: {
          name: "无此账户",
          target_amount_cents: 1000,
          deadline: null,
          account_ids: ["nope"],
        },
      }),
    ).rejects.toThrow(/account-not-found/);
    await expect(
      invoke("create_savings_goal", {
        input: {
          name: "抢占目标",
          target_amount_cents: 1000,
          deadline: null,
          account_ids: ["mock-acc-goal-emergency"],
        },
      }),
    ).rejects.toThrow(/account-already-bound/);
    expect(changed()).toBe(0);
    const rows = await invoke<ProgressRow[]>("savings_goal_progress");
    expect(rows).toHaveLength(1);
  });

  it("外部定时转账计入 pace（plan）；手填覆盖优先；目标内互转不计", async () => {
    const planGoal = await createGoal("定投目标", 12_000_000, {
      accountIds: ["mock-acc-invest"],
    });
    const planRow = await progressOf(planGoal);
    expect(planRow.pace_source).toBe("plan");
    expect(planRow.pace_monthly_cents).toBe(250_000);
    expect(planRow.unpriced_holdings_count).toBe(0);

    const manualGoal = await createGoal("手填优先目标", 12_000_000, {
      accountIds: ["mock-acc-bank"],
      plannedMonthlyCents: 100_000,
    });
    const manualRow = await progressOf(manualGoal);
    expect(manualRow.pace_source).toBe("manual");
    expect(manualRow.pace_monthly_cents).toBe(100_000);

    await invoke<void>("delete_savings_goal", { id: planGoal });
    await invoke<void>("delete_savings_goal", { id: manualGoal });
    const internalGoal = await createGoal("内转剔除目标", 12_000_000, {
      accountIds: ["mock-acc-bank", "mock-acc-invest"],
    });
    const internalRow = await progressOf(internalGoal);
    expect(internalRow.pace_source).toBeNull();
    expect(internalRow.pace_monthly_cents).toBeNull();
  });

  it("绑定账户归档/删除不拦截，进度自动剔除并提示 excluded", async () => {
    const acc = await createAccount("装修卡");
    const id = await createGoal("装修基金", 500_000, { accountIds: [acc] });
    await transferIn(acc, 80_000);
    expect((await progressOf(id)).saved_cents).toBe(80_000);

    await invoke<void>("archive_account", { id: acc });
    let row = await progressOf(id);
    expect(row.saved_cents).toBe(0);
    expect(row.excluded_account_ids).toEqual([acc]);

    await invoke<void>("unarchive_account", { id: acc });
    row = await progressOf(id);
    expect(row.saved_cents).toBe(80_000);
    expect(row.excluded_account_ids).toEqual([]);

    await invoke<void>("delete_account", { id: acc });
    row = await progressOf(id);
    expect(row.saved_cents).toBe(0);
    expect(row.excluded_account_ids).toEqual([acc]);
  });

  it("archive 记录快照且释放占用；unarchive 冲突拒绝并列冲突账户", async () => {
    const acc = await createAccount("快照卡");
    const id = await createGoal("快照基金", 500_000, { accountIds: [acc] });
    await transferIn(acc, 60_000);

    await invoke<void>("archive_savings_goal", { id });
    await transferIn(acc, 10_000);
    let row = await progressOf(id);
    expect(row.goal.archived_saved_cents).toBe(60_000);
    expect(row.saved_cents).toBe(60_000, "归档后以快照为准");

    const taker = await createGoal("接管基金", 100_000, { accountIds: [acc] });
    await expect(invoke("unarchive_savings_goal", { id })).rejects.toThrow(
      /unarchive-account-conflict/,
    );
    row = await progressOf(id);
    expect(row.goal.status).toBe("archived");

    await invoke<void>("delete_savings_goal", { id: taker });
    await invoke<void>("unarchive_savings_goal", { id });
    row = await progressOf(id);
    expect(row.goal.status).toBe("active");
    expect(row.goal.archived_saved_cents).toBeNull();
    expect(row.saved_cents).toBe(70_000);
  });

  it("重复归档拒绝且快照不被改写；二次删除报错", async () => {
    const acc = await createAccount("重复卡");
    const id = await createGoal("重复基金", 500_000, { accountIds: [acc] });
    await transferIn(acc, 40_000);
    await invoke<void>("archive_savings_goal", { id });
    await transferIn(acc, 5_000);
    await expect(invoke("archive_savings_goal", { id })).rejects.toThrow(/already-archived/);
    const row = await progressOf(id);
    expect(row.goal.archived_saved_cents).toBe(40_000);
    expect(row.saved_cents).toBe(40_000);

    const active = await createGoal("进行中基金", 100_000);
    await expect(invoke("unarchive_savings_goal", { id: active })).rejects.toThrow(
      /already-active/,
    );
    await invoke<void>("delete_savings_goal", { id: active });
    await expect(invoke("delete_savings_goal", { id: active })).rejects.toThrow();
  });

  it("delete 有余额亦放行：仅删目标，真实账户保留", async () => {
    const acc = await createAccount("保留卡");
    const changed = captureLedgerChanged();
    const id = await createGoal("保留基金", 100_000, { accountIds: [acc] });
    await transferIn(acc, 30_000);
    const signalsBeforeDelete = changed();

    await invoke<void>("delete_savings_goal", { id });
    expect(changed()).toBe(signalsBeforeDelete + 1);

    const rows = await invoke<ProgressRow[]>("savings_goal_progress");
    expect(rows.find((r) => r.goal.id === id)).toBeUndefined();
    const accounts = await invoke<Array<{ id: string }>>("list_accounts");
    expect(accounts.find((a) => a.id === acc)).toBeTruthy();
  });

  it("create 缺目标额报错、不落行不发信号", async () => {
    const changed = captureLedgerChanged();
    await expect(invoke("create_savings_goal", { input: { name: "无额目标" } })).rejects.toThrow(
      /target_amount_cents/,
    );
    expect(changed()).toBe(0);
  });
});
