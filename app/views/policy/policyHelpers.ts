import { formatAmount } from "../../money";
import { todayIsoDate } from "../../state/coreDomain";
import { currencyByCode } from "../../state/referenceStore";
import type { Policy, PolicyStats } from "../../types";

export function dayDiffIso(later: string, earlier: string): number | null {
  const a = Date.parse(`${later}T00:00:00Z`);
  const b = Date.parse(`${earlier}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((a - b) / 86_400_000);
}

export function isPolicyExpired(policy: Policy, stats?: PolicyStats): boolean {
  if (stats) return stats.is_expired;
  return policy.end_date !== null && policy.end_date < todayIsoDate();
}

export function daysUntilPolicyExpiry(policy: Policy): number | null {
  if (!policy.end_date) return null;
  return dayDiffIso(policy.end_date, todayIsoDate());
}

export function policyStatAmountText(
  stats: PolicyStats | undefined,
  pick: (s: PolicyStats) => number,
): string {
  if (!stats) return "—";
  return formatAmount(pick(stats), currencyByCode(stats.native_currency));
}

export interface PolicyPeriodProgress {
  ratio: number;
  expired: boolean;
  expiringSoon: boolean;
}

export function policyPeriodProgress(
  policy: Policy,
  stats?: PolicyStats,
  today = todayIsoDate(),
): PolicyPeriodProgress | null {
  if (!policy.end_date) return null;
  const total = dayDiffIso(policy.end_date, policy.start_date);
  if (total === null || total < 0) return null;
  const expired = stats ? stats.is_expired : policy.end_date < today;
  const daysLeft = dayDiffIso(policy.end_date, today);
  const expiringSoon = !expired && daysLeft !== null && daysLeft >= 0 && daysLeft <= 30;
  if (expired) {
    return { ratio: 1, expired: true, expiringSoon: false };
  }
  if (total === 0) {
    return { ratio: 1, expired: false, expiringSoon };
  }
  const elapsed = dayDiffIso(today, policy.start_date);
  if (elapsed === null) return null;
  const ratio = Math.max(0, Math.min(1, elapsed / total));
  return { ratio, expired: false, expiringSoon };
}
