import type { SavingsGoal } from "@ledger/types";
import { ACC, refRow } from "./shared";

export const fixtureSavingsGoals: SavingsGoal[] = [
  {
    id: "mock-goal-emergency",
    name: "应急基金",
    target_amount_cents: 7_200_000,
    deadline: null,
    status: "active",
    planned_monthly_cents: 150_000,
    archived_saved_cents: null,
    account_ids: [ACC.emergency],
    created_at: "2025-12-01T09:00:00Z",
    ...refRow(),
  },
];
