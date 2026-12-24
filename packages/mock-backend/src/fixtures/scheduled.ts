import type {
  InstallmentPlan,
  ScheduledTransaction,
  ScheduledTransactionOccurrence,
  ScheduledTransferPlan,
  SubscriptionPlan,
} from "@ledger/types";
import { ACC, CAT, MCH, T0, dateOf, refRow } from "./shared";
import { occTxnIds } from "./transactions";

export const fixtureScheduledPlans: ScheduledTransaction[] = [
  {
    id: "mock-sch-transfer",
    kind: "scheduled_transfer",
    status: "active",
    account_id: ACC.bank,
    category_id: null,
    amount_cents: 250_000,
    currency_code: "CNY",
    recurrence_type: "monthly",
    recurrence_interval: 1,
    recurrence_day: 12,
    start_date: "2025-01-12",
    note: "每月定投",
    created_at: "2025-01-05T10:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-sch-mortgage",
    kind: "scheduled_transfer",
    status: "active",
    account_id: ACC.bank,
    category_id: null,
    amount_cents: 485_000,
    currency_code: "CNY",
    recurrence_type: "monthly",
    recurrence_interval: 1,
    recurrence_day: 20,
    start_date: "2021-08-20",
    note: "房贷月供",
    created_at: "2021-08-10T10:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-sch-subscription",
    kind: "subscription",
    status: "active",
    account_id: ACC.ewallet,
    category_id: CAT.entertainment,
    amount_cents: 2_290,
    currency_code: "CNY",
    recurrence_type: "monthly",
    recurrence_interval: 1,
    recurrence_day: 10,
    start_date: "2025-09-10",
    note: "腾讯视频会员",
    created_at: "2025-08-01T10:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-sch-policy-sub",
    kind: "subscription",
    status: "active",
    account_id: ACC.bank,
    category_id: CAT.insurance,
    amount_cents: 680_000,
    currency_code: "CNY",
    recurrence_type: "yearly",
    recurrence_interval: 1,
    recurrence_day: 15,
    start_date: "2026-01-15",
    note: "重疾险年缴",
    created_at: "2025-12-20T10:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-sch-installment",
    kind: "installment",
    status: "active",
    account_id: ACC.credit,
    category_id: CAT.shopping,
    amount_cents: 49_900,
    currency_code: "CNY",
    recurrence_type: "monthly",
    recurrence_interval: 1,
    recurrence_day: 8,
    start_date: "2026-06-08",
    note: "智能手机分期",
    created_at: "2026-06-01T10:00:00Z",
    ...refRow(),
  },
];

export const fixtureInstallmentPlans: InstallmentPlan[] = [
  {
    scheduled_transaction_id: "mock-sch-installment",
    merchant_id: MCH.jd,
    total_amount_cents: 598_800,
    total_occurrences: 12,
  },
];

export const fixtureSubscriptionPlans: SubscriptionPlan[] = [
  {
    scheduled_transaction_id: "mock-sch-subscription",
    merchant_id: MCH.tencentVideo,
    policy_id: null,
  },
  {
    scheduled_transaction_id: "mock-sch-policy-sub",
    merchant_id: null,
    policy_id: "mock-policy-active",
  },
];

export const fixtureScheduledTransferPlans: ScheduledTransferPlan[] = [
  {
    scheduled_transaction_id: "mock-sch-transfer",
    to_account_id: ACC.invest,
    total_occurrences: null,
  },
  {
    scheduled_transaction_id: "mock-sch-mortgage",
    to_account_id: ACC.mortgage,
    total_occurrences: null,
  },
];

function occRow(
  id: string,
  scheduled_transaction_id: string,
  scheduled_date: string,
  status: "pending" | "completed",
  transaction_id: string | null,
  amount_cents: number,
): ScheduledTransactionOccurrence {
  return {
    id,
    scheduled_transaction_id,
    scheduled_date,
    status,
    transaction_id,
    amount_cents,
    created_at: T0,
    ...refRow(),
  };
}

export const fixtureScheduledOccurrences: ScheduledTransactionOccurrence[] = [
  ...occTxnIds.transfer.map((txnId, i) =>
    occRow(
      `mock-sch-occ-trf-${i + 1}`,
      "mock-sch-transfer",
      dateOf(2026, 6 + i, 12),
      "completed",
      txnId,
      250_000,
    ),
  ),
  occRow("mock-sch-occ-trf-8", "mock-sch-transfer", "2027-01-12", "pending", null, 250_000),
  ...occTxnIds.mortgage.map((txnId, i) =>
    occRow(
      `mock-sch-occ-mtg-${i + 1}`,
      "mock-sch-mortgage",
      dateOf(2026, 6 + i, 20),
      "completed",
      txnId,
      485_000,
    ),
  ),
  occRow("mock-sch-occ-mtg-7", "mock-sch-mortgage", "2026-12-20", "pending", null, 485_000),
  occRow("mock-sch-occ-mtg-8", "mock-sch-mortgage", "2027-01-20", "pending", null, 485_000),
  ...occTxnIds.subscription.map((txnId, i) =>
    occRow(
      `mock-sch-occ-sub-${i + 1}`,
      "mock-sch-subscription",
      dateOf(2026, 6 + i, 10),
      "completed",
      txnId,
      2_290,
    ),
  ),
  occRow("mock-sch-occ-sub-8", "mock-sch-subscription", "2027-01-10", "pending", null, 2_290),
  occRow(
    "mock-sch-occ-pol-1",
    "mock-sch-policy-sub",
    "2026-01-15",
    "completed",
    occTxnIds.policySub,
    680_000,
  ),
  occRow("mock-sch-occ-pol-2", "mock-sch-policy-sub", "2027-01-15", "pending", null, 680_000),
  ...occTxnIds.installment.map((txnId, i) =>
    occRow(
      `mock-sch-occ-inst-${i + 1}`,
      "mock-sch-installment",
      dateOf(2026, 6 + i, 8),
      "completed",
      txnId,
      49_900,
    ),
  ),
  ...[1, 2, 3, 4, 5].map((m) =>
    occRow(
      `mock-sch-occ-inst-p-${m}`,
      "mock-sch-installment",
      dateOf(2027, m, 8),
      "pending",
      null,
      49_900,
    ),
  ),
];
