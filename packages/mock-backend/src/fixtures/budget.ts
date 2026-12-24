import type { Budget } from "@ledger/types";
import { CAT, T0, refRow } from "./shared";

export const fixtureBudgets: Budget[] = [
  {
    id: "mock-bud-food-monthly",
    category_id: CAT.food,
    period: "monthly",
    amount_cents: 500_000,
    start_date: "2026-06-01",
    created_at: T0,
    ...refRow(),
  },
  {
    id: "mock-bud-edu-yearly",
    category_id: CAT.education,
    period: "yearly",
    amount_cents: 4_200_000,
    start_date: "2026-01-01",
    created_at: T0,
    ...refRow(),
  },
];
