import { registerMockCommand } from "./tauri/core";
import type {
  SavingsGoal,
  SavingsGoalInput,
  SavingsGoalProgress,
  SavingsGoalPaceSource,
  SavingsGoalUpdateInput,
} from "@ledger/types";
import { accountBalanceCents } from "./ledger";
import {
  DEVICE_ID,
  MOCK_TODAY,
  cmpCodepoint,
  db,
  emitLedgerChanged,
  findActive,
  nextId,
  nowIso,
  obj,
  softDelete,
  str,
  touch,
} from "./state";

interface Projection {
  eta_months: number | null;
  eta_month: string | null;
  required_monthly_cents: number | null;
  pace_delta_cents: number | null;
}

const ALLOWED_ACCOUNT_TYPES = ["cash", "bank", "ewallet", "investment", "other"];

function divCeil(a: number, b: number): number {
  return Math.ceil(a / b);
}

function monthIndex(date: string): number {
  const [year, month] = date.split("-");
  return Number(year) * 12 + Number(month);
}

function addMonths(yyyyMm: string, months: number): string {
  const [year, month] = yyyyMm.split("-").map(Number);
  const total = year * 12 + (month - 1) + months;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
}

function project(deadline: string | null, remainingCents: number, pace: number | null): Projection {
  const projection: Projection = {
    eta_months: null,
    eta_month: null,
    required_monthly_cents: null,
    pace_delta_cents: null,
  };
  if (remainingCents <= 0) return projection;
  if (deadline === null && pace !== null && pace > 0) {
    const months = divCeil(remainingCents, pace);
    projection.eta_months = months;
    projection.eta_month = addMonths(MOCK_TODAY.slice(0, 7), months);
    return projection;
  }
  if (deadline !== null && deadline >= MOCK_TODAY) {
    const monthsLeft = Math.max(monthIndex(deadline) - monthIndex(MOCK_TODAY), 1);
    const required = divCeil(remainingCents, monthsLeft);
    projection.required_monthly_cents = required;
    if (pace !== null) projection.pace_delta_cents = pace - required;
  }
  return projection;
}

function convertToBase(amountCents: number, currencyCode: string): number {
  const base = db().settings.base_currency;
  if (currencyCode === base) return amountCents;
  const direct = db().exchangeRates.find(
    (r) => r.base_code === currencyCode && r.quote_code === base,
  );
  if (direct) {
    if (direct.rate <= 0) throw new Error(`替身后端：汇率 ${currencyCode}->${base} 非正`);
    return Math.round(amountCents * direct.rate);
  }
  const reverse = db().exchangeRates.find(
    (r) => r.base_code === base && r.quote_code === currencyCode,
  );
  if (reverse) {
    if (reverse.rate <= 0) throw new Error(`替身后端：反向汇率 ${base}->${currencyCode} 非正`);
    return Math.round(amountCents / reverse.rate);
  }
  throw new Error(`替身后端：未找到 ${currencyCode} -> ${base} 的汇率（fx.rate-missing）`);
}

function dedupIds(ids: string[]): string[] {
  const out: string[] = [];
  for (const raw of ids) {
    const trimmed = raw.trim();
    if (trimmed !== "" && !out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

function conflictingIds(accountIds: string[], excludeGoalId: string | null): string[] {
  return accountIds.filter((accountId) =>
    db().savings_goals.some(
      (g) =>
        !g.is_deleted &&
        g.status === "active" &&
        g.id !== excludeGoalId &&
        g.account_ids.includes(accountId),
    ),
  );
}

function validateGoalAccounts(accountIds: string[], excludeGoalId: string | null): void {
  for (const accountId of accountIds) {
    const account = db().accounts.find((a) => a.id === accountId);
    if (!account) {
      throw new Error(`savings-goal.account-not-found: 关联账户不存在: ${accountId}`);
    }
    if (
      !ALLOWED_ACCOUNT_TYPES.includes(account.type) ||
      account.is_deleted ||
      account.is_archived ||
      account.is_hidden
    ) {
      throw new Error(
        `savings-goal.account-type-not-allowed: 账户不可关联储蓄目标（类型或状态不允许）: ${accountId}`,
      );
    }
  }
  const conflicts = conflictingIds(accountIds, excludeGoalId);
  if (conflicts.length > 0) {
    throw new Error(
      `savings-goal.account-already-bound: 账户已被其他进行中目标关联: ${conflicts.join("、")}`,
    );
  }
}

function validateName(name: string): void {
  if (name.trim() === "") {
    throw new Error("savings-goal.name-required: 目标名称不能为空");
  }
}

function validateAmount(amountCents: number): void {
  if (typeof amountCents !== "number") {
    throw new Error("替身后端：命令参数 target_amount_cents 缺失");
  }
  if (amountCents <= 0) {
    throw new Error("savings-goal.target-amount-positive: 目标金额必须为正数");
  }
}

function validatePlannedMonthly(planned: number | null): void {
  if (planned !== null && planned <= 0) {
    throw new Error("savings-goal.planned-monthly-positive: 计划月存必须为正数");
  }
}

interface Aggregation {
  saved_cents: number;
  unpriced_holdings_count: number;
  excluded_account_ids: string[];
}

function aggregate(accountIds: string[]): Aggregation {
  let saved = 0;
  let unpriced = 0;
  const excluded: string[] = [];
  for (const accountId of accountIds) {
    const account = db().accounts.find((a) => a.id === accountId);
    if (!account || account.is_deleted || account.is_archived) {
      excluded.push(accountId);
      continue;
    }
    let total = accountBalanceCents(accountId);
    if (account.type === "investment") {
      for (const holding of db().holdings.filter((h) => h.account_id === accountId)) {
        if (holding.market_value_cents === null) unpriced += 1;
        else total += holding.market_value_cents;
      }
    }
    saved += convertToBase(total, account.currency_code);
  }
  return { saved_cents: saved, unpriced_holdings_count: unpriced, excluded_account_ids: excluded };
}

function monthlyCoefficient(recurrenceType: string, interval: number): number {
  const perCycle =
    recurrenceType === "monthly"
      ? 1
      : recurrenceType === "yearly"
        ? 1 / 12
        : recurrenceType === "weekly"
          ? 52 / 12
          : 30;
  return perCycle / (interval > 0 ? interval : 1);
}

function linkedPlanPace(accountIds: string[]): number | null {
  if (accountIds.length === 0) return null;
  let monthly = 0;
  let found = false;
  for (const plan of db().scheduledPlans.filter(
    (p) => p.kind === "scheduled_transfer" && p.status === "active" && !p.is_deleted,
  )) {
    const ext = db().scheduledTransferPlans.find((e) => e.scheduled_transaction_id === plan.id);
    if (!ext || !accountIds.includes(ext.to_account_id)) continue;
    if (accountIds.includes(plan.account_id)) continue;
    found = true;
    const native = convertToBase(plan.amount_cents, plan.currency_code);
    monthly += Math.round(
      native * monthlyCoefficient(plan.recurrence_type, plan.recurrence_interval),
    );
  }
  return found ? monthly : null;
}

export function savingsGoalProgress(): SavingsGoalProgress[] {
  const goals = db()
    .savings_goals.filter((g) => !g.is_deleted)
    .sort((a, b) => cmpCodepoint(a.created_at, b.created_at));
  return goals.map((goal) => {
    let aggregation: Aggregation;
    if (goal.status === "archived") {
      aggregation = {
        saved_cents: 0,
        unpriced_holdings_count: 0,
        excluded_account_ids: goal.account_ids.filter((accountId) => {
          const account = db().accounts.find((a) => a.id === accountId);
          return !account || account.is_deleted || account.is_archived;
        }),
      };
    } else {
      aggregation = aggregate(goal.account_ids);
    }
    const saved =
      goal.status === "archived" ? (goal.archived_saved_cents ?? 0) : aggregation.saved_cents;
    const remaining = goal.target_amount_cents - saved;
    let pace: number | null = null;
    let paceSource: SavingsGoalPaceSource | null = null;
    if (goal.planned_monthly_cents !== null) {
      pace = goal.planned_monthly_cents;
      paceSource = "manual";
    } else {
      const planPace = linkedPlanPace(goal.account_ids);
      if (planPace !== null) {
        pace = planPace;
        paceSource = "plan";
      }
    }
    const projection = project(goal.deadline, remaining, pace);
    return {
      goal: { ...goal, account_ids: [...goal.account_ids] },
      saved_cents: saved,
      remaining_cents: remaining,
      achieved: saved >= goal.target_amount_cents,
      currency_code: db().settings.base_currency,
      pace_monthly_cents: pace,
      pace_source: paceSource,
      ...projection,
      unpriced_holdings_count: aggregation.unpriced_holdings_count,
      excluded_account_ids: aggregation.excluded_account_ids,
    };
  });
}

export function updateSavingsGoal(args: Record<string, unknown>): void {
  const row = activeGoal(str(args, "id"));
  const input = obj<SavingsGoalUpdateInput>(args, "input");
  const name = str(input as unknown as Record<string, unknown>, "name");
  validateName(name);
  validateAmount(input.target_amount_cents);
  const planned = input.planned_monthly_cents ?? null;
  validatePlannedMonthly(planned);
  const accountIds = dedupIds(input.account_ids ?? []);
  validateGoalAccounts(accountIds, row.id);
  row.name = name.trim();
  row.target_amount_cents = input.target_amount_cents;
  row.deadline = input.deadline ?? null;
  row.planned_monthly_cents = planned;
  row.account_ids = accountIds;
  touch(row);
  emitLedgerChanged();
}

export function createSavingsGoal(args: Record<string, unknown>): string {
  const input = obj<SavingsGoalInput>(args, "input");
  const name = str(input as unknown as Record<string, unknown>, "name");
  validateName(name);
  validateAmount(input.target_amount_cents);
  const planned = input.planned_monthly_cents ?? null;
  validatePlannedMonthly(planned);
  const accountIds = dedupIds(input.account_ids ?? []);
  validateGoalAccounts(accountIds, null);
  const row: SavingsGoal = {
    id: nextId("mock-goal"),
    name: name.trim(),
    target_amount_cents: input.target_amount_cents,
    deadline: input.deadline ?? null,
    status: "active",
    planned_monthly_cents: planned,
    archived_saved_cents: null,
    account_ids: accountIds,
    created_at: nowIso(),
    updated_at: nowIso(),
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
  };
  db().savings_goals.push(row);
  emitLedgerChanged();
  return row.id;
}

export function archiveSavingsGoal(args: Record<string, unknown>): void {
  const row = activeGoal(str(args, "id"));
  if (row.status === "archived") {
    throw new Error(`savings-goal.already-archived: 目标已归档: ${row.id}`);
  }
  row.archived_saved_cents = aggregate(row.account_ids).saved_cents;
  row.status = "archived";
  touch(row);
  emitLedgerChanged();
}

export function unarchiveSavingsGoal(args: Record<string, unknown>): void {
  const row = activeGoal(str(args, "id"));
  if (row.status === "active") {
    throw new Error(`savings-goal.already-active: 目标已是进行中状态: ${row.id}`);
  }
  const conflicts = conflictingIds(row.account_ids, row.id);
  if (conflicts.length > 0) {
    throw new Error(
      `savings-goal.unarchive-account-conflict: 原关联账户已被其他进行中目标占用: ${conflicts.join("、")}`,
    );
  }
  row.status = "active";
  row.archived_saved_cents = null;
  touch(row);
  emitLedgerChanged();
}

export function deleteSavingsGoal(args: Record<string, unknown>): void {
  const row = activeGoal(str(args, "id"));
  softDelete(db().savings_goals, row.id, "储蓄目标");
  emitLedgerChanged();
}

function activeGoal(id: string): SavingsGoal {
  return findActive(db().savings_goals, id, "储蓄目标");
}

export function registerSavingsGoalHandlers(): void {
  registerMockCommand("savings_goal_progress", () => savingsGoalProgress());
  registerMockCommand("create_savings_goal", (args) => createSavingsGoal(args));
  registerMockCommand("update_savings_goal", (args) => updateSavingsGoal(args));
  registerMockCommand("archive_savings_goal", (args) => archiveSavingsGoal(args));
  registerMockCommand("unarchive_savings_goal", (args) => unarchiveSavingsGoal(args));
  registerMockCommand("delete_savings_goal", (args) => deleteSavingsGoal(args));
}
