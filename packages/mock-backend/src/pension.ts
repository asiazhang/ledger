import type {
  BoundEntityStatus,
  ParticipantCategory,
  PensionEstimate,
  PensionProfile,
  PensionProfileInput,
  PensionProfileSnapshot,
  ReplacementRateTier,
} from "@ledger/types";
import {
  investmentOverview,
  listHoldings,
  visibleUnpricedHoldingsCount,
} from "./investment_aggregates";
import { accountBalanceCents } from "./ledger";
import { savingsGoalProgress } from "./savings-goal";
import { DEVICE_ID, MOCK_TODAY, db, emitLedgerChanged, nowIso, obj } from "./state";

const DIVISOR_TABLE_40_TO_70 = [
  233, 230, 226, 223, 220, 216, 212, 208, 204, 199, 195, 190, 185, 180, 175, 170, 164, 158, 152,
  145, 139, 132, 125, 117, 109, 101, 93, 84, 75, 65, 56,
];

function parseYearMonth(ym: string): [number, number] {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m) throw new Error("替身后端：出生年月格式须为 YYYY-MM");
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12) {
    throw new Error("替身后端：出生年月超出有效范围");
  }
  return [year, month];
}

function validateRate(rate: number): void {
  if (!Number.isFinite(rate) || rate < -0.5 || rate > 0.5) {
    throw new Error("替身后端：假设利率或增长率须在 -50% 到 50% 之间");
  }
}

function validateInput(input: PensionProfileInput): [number, number] {
  const ym = parseYearMonth(input.birth_year_month);
  if (
    !Number.isInteger(input.contributed_months) ||
    input.contributed_months < 0 ||
    input.contributed_months > 720
  ) {
    throw new Error("替身后端：已累计缴费月数须在 0 到 720 个月之间");
  }
  if (input.personal_account_balance_cents < 0) {
    throw new Error("替身后端：个人账户当前余额不能为负数");
  }
  if (input.current_contribution_base_cents < 0) {
    throw new Error("替身后端：当前月缴费基数不能为负数");
  }
  if (input.local_avg_wage_cents <= 0) {
    throw new Error("替身后端：当地当前社平工资必须大于 0");
  }
  if (
    input.retirement_age_override !== null &&
    (input.retirement_age_override < 40 || input.retirement_age_override > 70)
  ) {
    throw new Error("替身后端：弹性退休年龄须在 40 到 70 岁之间");
  }
  validateRate(input.wage_growth_rate);
  validateRate(input.base_growth_rate);
  validateRate(input.account_interest_rate);
  validateRate(input.inflation_rate);
  if (
    input.historical_avg_index !== null &&
    (!Number.isFinite(input.historical_avg_index) ||
      input.historical_avg_index < 0.6 ||
      input.historical_avg_index > 3.0)
  ) {
    throw new Error("替身后端：历史平均缴费指数须在 0.6 到 3.0 之间");
  }
  if (
    input.flexible_contribution_index !== null &&
    (!Number.isFinite(input.flexible_contribution_index) ||
      input.flexible_contribution_index < 0.6 ||
      input.flexible_contribution_index > 3.0)
  ) {
    throw new Error("替身后端：灵活就业缴费指数须在 0.6 到 3.0 之间");
  }
  if (input.flexible_contribution_index !== null && input.employment_end_year_month === null) {
    throw new Error("替身后端：填写灵活就业缴费指数前须先填写停止就业年月");
  }
  if (input.employment_end_year_month !== null) {
    let endIdx: number;
    try {
      const [endYear, endMonth] = parseYearMonth(input.employment_end_year_month);
      endIdx = monthIndex(endYear, endMonth);
    } catch {
      throw new Error("替身后端：停止就业年月须为 YYYY-MM 格式");
    }
    const statMonths = statutoryMonths(ym[0], ym[1], input.category);
    const effMonths =
      input.retirement_age_override != null ? input.retirement_age_override * 12 : statMonths;
    const effRetIdx = monthIndex(ym[0], ym[1]) + effMonths;
    if (endIdx > effRetIdx) {
      throw new Error("替身后端：停止就业年月不能晚于预计退休年月");
    }
  }
  if (
    !Number.isInteger(input.life_expectancy_age) ||
    input.life_expectancy_age < 40 ||
    input.life_expectancy_age > 120
  ) {
    throw new Error("替身后端：预期寿命须在 40 到 120 岁之间");
  }
  validateRate(input.post_retirement_return_rate);
  if (input.personal_savings_manual_balance_cents < 0) {
    throw new Error("替身后端：已有个人养老储蓄不能为负数");
  }
  if (input.personal_savings_monthly_contribution_cents < 0) {
    throw new Error("替身后端：退休前每月持续存入不能为负数");
  }
  if (
    input.monthly_contribution_override_cents !== null &&
    input.monthly_contribution_override_cents < 0
  ) {
    throw new Error("替身后端：退休前每月持续存入不能为负数");
  }
  validateRate(input.personal_savings_pre_return_rate);
  if (
    input.pre_retirement_monthly_income_cents !== null &&
    input.pre_retirement_monthly_income_cents < 0
  ) {
    throw new Error("替身后端：当前月收入不能为负数");
  }
  if (input.target_monthly_expense_cents !== null && input.target_monthly_expense_cents < 0) {
    throw new Error("替身后端：目标退休月开支不能为负数");
  }
  return ym;
}

function dedupIds(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const id = raw.trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function validateBoundAccounts(accountIds: string[]): void {
  const goalAccountIds = new Set(
    db()
      .savings_goals.filter((g) => !g.is_deleted)
      .map((g) => g.account_id),
  );
  for (const id of dedupIds(accountIds)) {
    if (goalAccountIds.has(id)) {
      throw new Error("组合绑定不可选择攒钱目标专属账户，请改选普通账户或直接绑定对应攒钱目标");
    }
  }
}

function convertToCny(amountCents: number, currencyCode: string): number {
  if (currencyCode === "CNY") return amountCents;
  const direct = db().exchangeRates.find(
    (r) => r.base_code === currencyCode && r.quote_code === "CNY",
  );
  if (direct) {
    if (direct.rate <= 0) throw new Error(`汇率 ${currencyCode}->CNY 非正`);
    return Math.round(amountCents * direct.rate);
  }
  const reverse = db().exchangeRates.find(
    (r) => r.base_code === "CNY" && r.quote_code === currencyCode,
  );
  if (reverse) {
    if (reverse.rate <= 0) throw new Error(`反向汇率 CNY->${currencyCode} 非正`);
    return Math.round(amountCents / reverse.rate);
  }
  throw new Error(`未找到 ${currencyCode} -> CNY 的汇率（正反向均无）`);
}

function monthIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

function formatYearMonth(idx: number): string {
  const year = Math.floor(idx / 12);
  const month = (((idx % 12) + 12) % 12) + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

function statutoryMonths(year: number, month: number, category: ParticipantCategory): number {
  const idx = monthIndex(year, month);
  if (category === "male") {
    const start = monthIndex(1965, 1);
    return idx < start ? 720 : 720 + Math.min(Math.floor((idx - start) / 4) + 1, 36);
  }
  if (category === "female_55") {
    const start = monthIndex(1970, 1);
    return idx < start ? 660 : 660 + Math.min(Math.floor((idx - start) / 4) + 1, 36);
  }
  const start = monthIndex(1975, 1);
  return idx < start ? 600 : 600 + Math.min(Math.floor((idx - start) / 2) + 1, 60);
}

function minContributionMonths(retYear: number): number {
  if (retYear <= 2029) return 180;
  return Math.min(180 + (retYear - 2029) * 6, 240);
}

function divisorMonths(ageYears: number): number {
  const clamped = Math.min(Math.max(Math.trunc(ageYears), 40), 70);
  return DIVISOR_TABLE_40_TO_70[clamped - 40];
}

function pvCents(
  nominal: number,
  nominalCents: number,
  discount: number,
  alreadyRetired: boolean,
): number {
  return alreadyRetired ? nominalCents : Math.round(nominal / discount);
}

function monthlyPmt(principal: number, annualRate: number, months: number): number {
  if (months <= 0 || principal <= 0) return 0;
  const rM = Math.pow(1 + annualRate, 1 / 12) - 1;
  if (Math.abs(rM) < 1e-12) return principal / months;
  return (principal * rM) / (1 - Math.pow(1 + rM, -months));
}

function pvOfPmt(pmt: number, annualRate: number, months: number): number {
  if (months <= 0 || pmt <= 0) return 0;
  const rM = Math.pow(1 + annualRate, 1 / 12) - 1;
  if (Math.abs(rM) < 1e-12) return pmt * months;
  return (pmt * (1 - Math.pow(1 + rM, -months))) / rM;
}

function replacementRateTier(rate: number): ReplacementRateTier {
  if (rate < 0.55) return "tight";
  if (rate < 0.7) return "balanced";
  return "comfortable";
}

interface PersonalSavingsOutcome {
  payoutMonths: number;
  lifeExpectancyNotGreaterThanRetirement: boolean;
  currentCents: number;
  derivedBoundMonthlyCents: number;
  effectiveMonthlyCents: number;
  unpricedHoldingsCount: number;
  boundAccountStatuses: BoundEntityStatus[];
  boundGoalStatuses: BoundEntityStatus[];
  projectedCents: number;
  monthlyNominalCents: number;
  monthlyPvCents: number;
}

function resolvePersonalSavingsSource(input: PensionProfileInput): {
  currentCents: number;
  derivedBoundMonthlyCents: number;
  effectiveMonthlyCents: number;
  unpricedHoldingsCount: number;
  boundAccountStatuses: BoundEntityStatus[];
  boundGoalStatuses: BoundEntityStatus[];
} {
  if (!input.personal_savings_enabled) {
    return {
      currentCents: 0,
      derivedBoundMonthlyCents: 0,
      effectiveMonthlyCents: 0,
      unpricedHoldingsCount: 0,
      boundAccountStatuses: [],
      boundGoalStatuses: [],
    };
  }
  if (input.personal_savings_source === "manual") {
    return {
      currentCents: input.personal_savings_manual_balance_cents,
      derivedBoundMonthlyCents: 0,
      effectiveMonthlyCents: input.personal_savings_monthly_contribution_cents,
      unpricedHoldingsCount: 0,
      boundAccountStatuses: [],
      boundGoalStatuses: [],
    };
  }
  if (input.personal_savings_source === "investable_assets") {
    const overview = investmentOverview();
    const currentCents = convertToCny(
      overview.investable_assets_cents,
      db().settings.base_currency,
    );
    const unpricedHoldingsCount = visibleUnpricedHoldingsCount();
    return {
      currentCents,
      derivedBoundMonthlyCents: 0,
      effectiveMonthlyCents: input.personal_savings_monthly_contribution_cents,
      unpricedHoldingsCount,
      boundAccountStatuses: [],
      boundGoalStatuses: [],
    };
  }

  const accountIds = dedupIds(input.bound_account_ids);
  const goalIds = dedupIds(input.bound_goal_ids);
  validateBoundAccounts(accountIds);

  let currentCents = 0;
  let unpricedHoldingsCount = 0;
  const holdings = listHoldings();
  const boundAccountStatuses: BoundEntityStatus[] = [];

  for (const id of accountIds) {
    const acc = db().accounts.find((a) => a.id === id);
    if (!acc || acc.is_deleted) {
      boundAccountStatuses.push({
        id,
        name: acc ? acc.name : id,
        state: "deleted",
        contribution_cny_cents: 0,
      });
      continue;
    }
    const cashNative = accountBalanceCents(id);
    let totalNative = cashNative;
    if (acc.type === "investment") {
      const accHoldings = holdings.filter((h) => h.account_id === id);
      for (const h of accHoldings) {
        if (h.market_value_cents === null) {
          unpricedHoldingsCount += 1;
        } else {
          totalNative += h.market_value_cents;
        }
      }
    }
    const contributionCny = convertToCny(totalNative, acc.currency_code);
    currentCents += contributionCny;
    boundAccountStatuses.push({
      id,
      name: acc.name,
      state: acc.is_archived ? "archived" : "active",
      contribution_cny_cents: contributionCny,
    });
  }

  let derivedBoundMonthlyCents = 0;
  const boundGoalStatuses: BoundEntityStatus[] = [];
  const progressList = savingsGoalProgress();

  for (const id of goalIds) {
    const rawGoal = db().savings_goals.find((g) => g.id === id);
    const prog = progressList.find((p) => p.goal.id === id);
    if (!rawGoal || rawGoal.is_deleted || !prog) {
      boundGoalStatuses.push({
        id,
        name: rawGoal ? rawGoal.name : id,
        state: "deleted",
        contribution_cny_cents: 0,
      });
      continue;
    }
    const contributionCny = convertToCny(prog.saved_cents, prog.currency_code);
    currentCents += contributionCny;
    if (prog.pace_monthly_cents !== null) {
      const paceCur =
        prog.pace_source === "plan" ? db().settings.base_currency : prog.currency_code;
      derivedBoundMonthlyCents += convertToCny(prog.pace_monthly_cents, paceCur);
    }
    boundGoalStatuses.push({
      id,
      name: prog.goal.name,
      state: prog.goal.status === "archived" ? "archived" : "active",
      contribution_cny_cents: contributionCny,
    });
  }

  return {
    currentCents,
    derivedBoundMonthlyCents,
    effectiveMonthlyCents: input.monthly_contribution_override_cents ?? derivedBoundMonthlyCents,
    unpricedHoldingsCount,
    boundAccountStatuses,
    boundGoalStatuses,
  };
}

function computePersonalSavings(
  input: PensionProfileInput,
  monthsToRet: number,
  alreadyRetired: boolean,
  discount: number,
  payoutStartIdx: number,
  lifeExpectancyIdx: number,
): PersonalSavingsOutcome {
  const lifeExpectancyNotGreaterThanRetirement = payoutStartIdx >= lifeExpectancyIdx;
  const payoutMonths = Math.max(lifeExpectancyIdx - payoutStartIdx, 0);
  const resolved = resolvePersonalSavingsSource(input);
  if (!input.personal_savings_enabled) {
    return {
      payoutMonths,
      lifeExpectancyNotGreaterThanRetirement,
      currentCents: 0,
      derivedBoundMonthlyCents: 0,
      effectiveMonthlyCents: 0,
      unpricedHoldingsCount: 0,
      boundAccountStatuses: [],
      boundGoalStatuses: [],
      projectedCents: 0,
      monthlyNominalCents: 0,
      monthlyPvCents: 0,
    };
  }
  const currentCents = resolved.currentCents;
  const rPreM = Math.pow(1 + input.personal_savings_pre_return_rate, 1 / 12) - 1;
  let savings = currentCents;
  for (let i = 0; i < monthsToRet; i++) {
    savings = savings * (1 + rPreM) + resolved.effectiveMonthlyCents;
  }
  const projectedCents = Math.round(savings);
  const psNom = lifeExpectancyNotGreaterThanRetirement
    ? 0
    : monthlyPmt(savings, input.post_retirement_return_rate, payoutMonths);
  const monthlyNominalCents = Math.round(psNom);
  const monthlyPvCents = pvCents(psNom, monthlyNominalCents, discount, alreadyRetired);
  return {
    payoutMonths,
    lifeExpectancyNotGreaterThanRetirement,
    currentCents,
    derivedBoundMonthlyCents: resolved.derivedBoundMonthlyCents,
    effectiveMonthlyCents: resolved.effectiveMonthlyCents,
    unpricedHoldingsCount: resolved.unpricedHoldingsCount,
    boundAccountStatuses: resolved.boundAccountStatuses,
    boundGoalStatuses: resolved.boundGoalStatuses,
    projectedCents,
    monthlyNominalCents,
    monthlyPvCents,
  };
}

interface AccumulationState {
  acct: number;
  wage: number;
  base: number;
}

type ContributionMode =
  | { kind: "employed" }
  | { kind: "flexible"; index: number }
  | { kind: "stopped" };

function stepMonths(
  state: AccumulationState,
  months: number,
  mode: ContributionMode,
  rWageM: number,
  rBaseM: number,
  rAcctM: number,
): number {
  let indexSum = 0;
  for (let i = 0; i < months; i++) {
    if (mode.kind === "employed") {
      const idxK = Math.min(Math.max(state.base / state.wage, 0.6), 3.0);
      state.acct = state.acct * (1 + rAcctM) + idxK * state.wage * 0.08;
      indexSum += idxK;
    } else if (mode.kind === "flexible") {
      state.acct = state.acct * (1 + rAcctM) + mode.index * state.wage * 0.08;
      indexSum += mode.index;
    } else {
      state.acct = state.acct * (1 + rAcctM);
    }
    state.wage *= 1 + rWageM;
    state.base *= 1 + rBaseM;
  }
  return indexSum;
}

function safeNativeToCny(amountCents: number, nativeCurrency: string): number {
  if (amountCents <= 0) return 0;
  try {
    return convertToCny(amountCents, nativeCurrency);
  } catch {
    return 0;
  }
}

function trailingMonthlyAverage(byMonth: Map<string, number>): number {
  let sum = 0;
  let count = 0;
  for (const total of byMonth.values()) {
    if (total > 0) {
      sum += total;
      count += 1;
    }
  }
  return count === 0 ? 0 : Math.round(sum / count);
}

export function getPensionProfile(): PensionProfileSnapshot {
  const profile = db().pension_profile ? structuredClone(db().pension_profile) : null;
  const nativeCurrency = db().settings.base_currency;
  let annualTotalCents = 0;
  for (const b of db().budgets) {
    if (b.is_deleted) continue;
    annualTotalCents += b.period === "monthly" ? b.amount_cents * 12 : b.amount_cents;
  }
  const [todayYear, todayMonth] = parseYearMonth(MOCK_TODAY.slice(0, 7));
  const endIdx = monthIndex(todayYear, todayMonth);
  const startYm = formatYearMonth(endIdx - 11);
  const endYm = formatYearMonth(endIdx);
  const incomeByMonth = new Map<string, number>();
  const expenseByMonth = new Map<string, number>();
  for (const tx of db().transactions) {
    if (tx.is_deleted) continue;
    const ym = tx.date.slice(0, 7);
    if (ym < startYm || ym > endYm) continue;
    if (tx.kind === "income" || tx.kind === "dividend") {
      incomeByMonth.set(ym, (incomeByMonth.get(ym) ?? 0) + tx.amount_native_cents);
    } else if (tx.kind === "expense") {
      expenseByMonth.set(ym, (expenseByMonth.get(ym) ?? 0) + tx.amount_native_cents);
    } else if (tx.kind === "refund") {
      expenseByMonth.set(ym, (expenseByMonth.get(ym) ?? 0) - tx.amount_native_cents);
    }
  }
  return {
    profile,
    annual_budget_monthly_reference_cents: safeNativeToCny(
      Math.round(annualTotalCents / 12),
      nativeCurrency,
    ),
    recent_monthly_income_reference_cents: safeNativeToCny(
      trailingMonthlyAverage(incomeByMonth),
      nativeCurrency,
    ),
    recent_monthly_expense_reference_cents: safeNativeToCny(
      trailingMonthlyAverage(expenseByMonth),
      nativeCurrency,
    ),
  };
}

export function estimatePension(args: Record<string, unknown>): PensionEstimate {
  const input = obj<PensionProfileInput>(args, "input");
  const [birthYear, birthMonth] = validateInput(input);
  const birthIdx = monthIndex(birthYear, birthMonth);
  const statMonths = statutoryMonths(birthYear, birthMonth, input.category);
  const effMonths =
    input.retirement_age_override != null ? input.retirement_age_override * 12 : statMonths;
  const effRetIdx = birthIdx + effMonths;
  const effRetYear = Math.floor(effRetIdx / 12);
  const minYears = minContributionMonths(effRetYear) / 12;
  const divisor = divisorMonths(Math.floor(effMonths / 12));

  const [todayYear, todayMonth] = parseYearMonth(MOCK_TODAY.slice(0, 7));
  const todayIdx = monthIndex(todayYear, todayMonth);
  const rawMonths = effRetIdx - todayIdx;
  const alreadyRetired = rawMonths <= 0;
  const monthsToRet = Math.max(rawMonths, 0);

  const derivedIdx = Math.min(
    Math.max(input.current_contribution_base_cents / input.local_avg_wage_cents, 0.6),
    3.0,
  );
  const histIdx = input.historical_avg_index ?? derivedIdx;
  const rWageM = Math.pow(1 + input.wage_growth_rate, 1 / 12) - 1;
  const rBaseM = Math.pow(1 + input.base_growth_rate, 1 / 12) - 1;
  const rAcctM = Math.pow(1 + input.account_interest_rate, 1 / 12) - 1;

  const state: AccumulationState = {
    acct: input.personal_account_balance_cents,
    wage: input.local_avg_wage_cents,
    base: input.current_contribution_base_cents,
  };
  const employmentEndIdx =
    input.employment_end_year_month !== null
      ? monthIndex(...parseYearMonth(input.employment_end_year_month))
      : null;
  const employedMonths =
    employmentEndIdx === null
      ? monthsToRet
      : Math.min(Math.max(employmentEndIdx - todayIdx, 0), monthsToRet);
  const postEmploymentMonths = monthsToRet - employedMonths;
  const postEmploymentMode: ContributionMode =
    input.flexible_contribution_index !== null
      ? { kind: "flexible", index: input.flexible_contribution_index }
      : { kind: "stopped" };
  let futureIdxSum = stepMonths(
    state,
    employedMonths,
    { kind: "employed" },
    rWageM,
    rBaseM,
    rAcctM,
  );
  futureIdxSum += stepMonths(
    state,
    postEmploymentMonths,
    postEmploymentMode,
    rWageM,
    rBaseM,
    rAcctM,
  );

  const futureMonths =
    employedMonths + (input.flexible_contribution_index !== null ? postEmploymentMonths : 0);
  const totalMonths = input.contributed_months + futureMonths;
  const totalYears = totalMonths / 12;
  const currentYears = input.contributed_months / 12;
  const combinedIdx =
    totalYears <= 0 ? 0 : (currentYears * histIdx + futureIdxSum / 12) / totalYears;
  const flexibleEmploymentMonthlyCentsAtSwitch =
    employmentEndIdx !== null && input.flexible_contribution_index !== null
      ? Math.round(
          input.flexible_contribution_index *
            input.local_avg_wage_cents *
            Math.pow(1 + input.wage_growth_rate, Math.max(employmentEndIdx - todayIdx, 0) / 12) *
            0.2,
        )
      : null;
  const projWage =
    input.local_avg_wage_cents * Math.pow(1 + input.wage_growth_rate, monthsToRet / 12);
  const shortfallMonths = Math.max(minContributionMonths(effRetYear) - totalMonths, 0);
  const insufficient = shortfallMonths > 0;
  const discount = alreadyRetired ? 1 : Math.pow(1 + input.inflation_rate, monthsToRet / 12);

  const lifeExpectancyIdx = birthIdx + input.life_expectancy_age * 12;
  const payoutStartIdx = Math.max(effRetIdx, todayIdx);
  const savingsOutcome = computePersonalSavings(
    input,
    monthsToRet,
    alreadyRetired,
    discount,
    payoutStartIdx,
    lifeExpectancyIdx,
  );

  const schedule = {
    statutory_age_years: Math.floor(statMonths / 12),
    statutory_age_months: statMonths % 12,
    statutory_retirement_year_month: formatYearMonth(birthIdx + statMonths),
    effective_age_years: Math.floor(effMonths / 12),
    effective_age_months: effMonths % 12,
    effective_retirement_year_month: formatYearMonth(effRetIdx),
    is_overridden: input.retirement_age_override != null,
    min_contribution_years: minYears,
    divisor_months: divisor,
  };

  let projectedPersonalAccountCents = 0;
  let baseNomCents = 0;
  let personalNomCents = 0;
  let basicNomCents = 0;
  let basePvCents = 0;
  let personalPvCents = 0;
  let basicPvCents = 0;
  let outShortfallMonths = 0;
  let delayedFulfillment: PensionEstimate["delayed_fulfillment"] = null;

  if (!insufficient) {
    const baseNom = ((projWage * (1 + combinedIdx)) / 2) * totalYears * 0.01;
    const personalNom = state.acct / divisor;
    projectedPersonalAccountCents = Math.round(state.acct);
    baseNomCents = Math.round(baseNom);
    personalNomCents = Math.round(personalNom);
    basicNomCents = baseNomCents + personalNomCents;
    basePvCents = pvCents(baseNom, baseNomCents, discount, alreadyRetired);
    personalPvCents = pvCents(personalNom, personalNomCents, discount, alreadyRetired);
    basicPvCents = basePvCents + personalPvCents;
  } else {
    projectedPersonalAccountCents = Math.round(state.acct);
    let extraMonths = 1;
    while (true) {
      const candidateRetYear = Math.floor((payoutStartIdx + extraMonths) / 12);
      const requiredMonths = minContributionMonths(candidateRetYear);
      if (totalMonths + extraMonths >= requiredMonths) break;
      extraMonths += 1;
    }
    const delayedMode: ContributionMode =
      employmentEndIdx === null
        ? { kind: "employed" }
        : input.flexible_contribution_index !== null
          ? { kind: "flexible", index: input.flexible_contribution_index }
          : { kind: "flexible", index: 0.6 };
    const extraIdxSum = stepMonths(state, extraMonths, delayedMode, rWageM, rBaseM, rAcctM);
    const delayedTotalYears = totalYears + extraMonths / 12;
    const delayedCombinedIdx =
      totalYears <= 0
        ? extraIdxSum / 12 / delayedTotalYears
        : (totalYears * combinedIdx + extraIdxSum / 12) / delayedTotalYears;
    const delayedRetIdx = payoutStartIdx + extraMonths;
    const delayedAgeMonths = delayedRetIdx - birthIdx;
    const delayedAgeYears = Math.floor(delayedAgeMonths / 12);
    const delayedDivisor = divisorMonths(delayedAgeYears);
    const totalForwardMonths = monthsToRet + extraMonths;
    const delayedWage =
      input.local_avg_wage_cents * Math.pow(1 + input.wage_growth_rate, totalForwardMonths / 12);
    const delayedDiscount = Math.pow(1 + input.inflation_rate, totalForwardMonths / 12);
    const refBaseNom = ((delayedWage * (1 + delayedCombinedIdx)) / 2) * delayedTotalYears * 0.01;
    const refPersonalNom = state.acct / delayedDivisor;

    outShortfallMonths = shortfallMonths;
    delayedFulfillment = {
      shortfall_months: extraMonths,
      delayed_retirement_year_month: formatYearMonth(delayedRetIdx),
      delayed_retirement_age_years: delayedAgeYears,
      delayed_retirement_age_months: delayedAgeMonths % 12,
      divisor_months: delayedDivisor,
      basic_pension_nominal_cents: Math.round(refBaseNom) + Math.round(refPersonalNom),
      basic_pension_pv_cents:
        Math.round(refBaseNom / delayedDiscount) + Math.round(refPersonalNom / delayedDiscount),
    };
  }

  const totalMonthlyNominalCents = basicNomCents + savingsOutcome.monthlyNominalCents;
  const totalMonthlyPvCents = basicPvCents + savingsOutcome.monthlyPvCents;
  const baseShare = totalMonthlyNominalCents <= 0 ? 0 : baseNomCents / totalMonthlyNominalCents;
  const personalShare =
    totalMonthlyNominalCents <= 0 ? 0 : personalNomCents / totalMonthlyNominalCents;
  const savingsShare =
    totalMonthlyNominalCents <= 0
      ? 0
      : savingsOutcome.monthlyNominalCents / totalMonthlyNominalCents;

  let projectedPreIncomeNominalCents: number | null = null;
  let projectedPreIncomePvCents: number | null = null;
  let basicReplacementRate: number | null = null;
  let totalReplacementRate: number | null = null;
  let basicReplacementTier: ReplacementRateTier | null = null;
  let totalReplacementTier: ReplacementRateTier | null = null;

  if (
    input.pre_retirement_monthly_income_cents !== null &&
    input.pre_retirement_monthly_income_cents > 0
  ) {
    const nomF =
      input.pre_retirement_monthly_income_cents *
      Math.pow(1 + input.wage_growth_rate, monthsToRet / 12);
    const nomCents = Math.round(nomF);
    const pvC = pvCents(nomF, nomCents, discount, alreadyRetired);
    if (nomCents > 0) {
      projectedPreIncomeNominalCents = nomCents;
      projectedPreIncomePvCents = pvC;
      basicReplacementRate = basicNomCents / nomCents;
      totalReplacementRate = totalMonthlyNominalCents / nomCents;
      basicReplacementTier = replacementRateTier(basicReplacementRate);
      totalReplacementTier = replacementRateTier(totalReplacementRate);
    }
  }

  const targetMonthlyExpensePvCents = input.target_monthly_expense_cents;
  const monthlySurplusPvCents =
    targetMonthlyExpensePvCents !== null ? totalMonthlyPvCents - targetMonthlyExpensePvCents : null;
  let reserveGapPvCents: number | null = null;
  let reserveGapNominalCents: number | null = null;
  if (
    monthlySurplusPvCents !== null &&
    monthlySurplusPvCents < 0 &&
    savingsOutcome.payoutMonths > 0
  ) {
    const gapPv = -monthlySurplusPvCents;
    const gapNom = gapPv * discount;
    reserveGapPvCents = Math.round(
      pvOfPmt(gapPv, input.post_retirement_return_rate, savingsOutcome.payoutMonths),
    );
    reserveGapNominalCents = Math.round(
      pvOfPmt(gapNom, input.post_retirement_return_rate, savingsOutcome.payoutMonths),
    );
  }

  return {
    schedule,
    already_retired: alreadyRetired,
    months_to_retirement: monthsToRet,
    derived_current_index: derivedIdx,
    combined_avg_index: combinedIdx,
    total_contributed_months_at_retirement: totalMonths,
    projected_local_avg_wage_cents: Math.round(projWage),
    projected_personal_account_cents: projectedPersonalAccountCents,
    basic_pension_base_nominal_cents: baseNomCents,
    basic_pension_personal_nominal_cents: personalNomCents,
    basic_pension_nominal_cents: basicNomCents,
    basic_pension_base_pv_cents: basePvCents,
    basic_pension_personal_pv_cents: personalPvCents,
    basic_pension_pv_cents: basicPvCents,
    insufficient_contribution_years: insufficient,
    shortfall_months: outShortfallMonths,
    delayed_fulfillment: delayedFulfillment,
    current_contributed_months: input.contributed_months,
    current_personal_account_cents: input.personal_account_balance_cents,
    personal_savings_enabled: input.personal_savings_enabled,
    personal_savings_source: input.personal_savings_source,
    life_expectancy_age: input.life_expectancy_age,
    personal_savings_payout_months: savingsOutcome.payoutMonths,
    life_expectancy_not_greater_than_retirement:
      savingsOutcome.lifeExpectancyNotGreaterThanRetirement,
    current_personal_savings_cents: savingsOutcome.currentCents,
    derived_bound_monthly_contribution_cents: savingsOutcome.derivedBoundMonthlyCents,
    effective_personal_savings_monthly_contribution_cents: savingsOutcome.effectiveMonthlyCents,
    unpriced_holdings_count: savingsOutcome.unpricedHoldingsCount,
    bound_account_statuses: savingsOutcome.boundAccountStatuses,
    bound_goal_statuses: savingsOutcome.boundGoalStatuses,
    projected_personal_savings_cents: savingsOutcome.projectedCents,
    personal_savings_monthly_nominal_cents: savingsOutcome.monthlyNominalCents,
    personal_savings_monthly_pv_cents: savingsOutcome.monthlyPvCents,
    total_monthly_nominal_cents: totalMonthlyNominalCents,
    total_monthly_pv_cents: totalMonthlyPvCents,
    basic_pension_base_share: baseShare,
    basic_pension_personal_share: personalShare,
    personal_savings_share: savingsShare,
    projected_pre_retirement_monthly_income_nominal_cents: projectedPreIncomeNominalCents,
    projected_pre_retirement_monthly_income_pv_cents: projectedPreIncomePvCents,
    basic_replacement_rate: basicReplacementRate,
    total_replacement_rate: totalReplacementRate,
    basic_replacement_tier: basicReplacementTier,
    total_replacement_tier: totalReplacementTier,
    target_monthly_expense_pv_cents: targetMonthlyExpensePvCents,
    monthly_surplus_pv_cents: monthlySurplusPvCents,
    reserve_gap_pv_cents: reserveGapPvCents,
    reserve_gap_nominal_cents: reserveGapNominalCents,
    employment_end_year_month: input.employment_end_year_month,
    flexible_contribution_index: input.flexible_contribution_index,
    flexible_employment_monthly_cents_at_switch: flexibleEmploymentMonthlyCentsAtSwitch,
  };
}

export function savePensionProfile(args: Record<string, unknown>): PensionProfile {
  const input = obj<PensionProfileInput>(args, "input");
  validateInput(input);
  validateBoundAccounts(input.bound_account_ids);
  const existing = db().pension_profile;
  const now = nowIso();
  const saved: PensionProfile = {
    ...input,
    bound_account_ids: dedupIds(input.bound_account_ids),
    bound_goal_ids: dedupIds(input.bound_goal_ids),
    version: existing ? existing.version + 1 : 1,
    device_id: DEVICE_ID,
    created_at: existing ? existing.created_at : now,
    updated_at: now,
  };
  db().pension_profile = saved;
  emitLedgerChanged();
  return structuredClone(saved);
}
