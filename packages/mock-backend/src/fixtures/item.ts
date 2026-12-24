import type { Item } from "@ledger/types";
import { refRow } from "./shared";

export const fixtureItems: Item[] = [
  {
    id: "mock-item-stroller",
    name: "儿童推车",
    purchase_date: "2020-09-12",
    total_cost_cents: 180_000,
    currency_code: "CNY",
    cost_native_cents: 180_000,
    status: "disposed",
    disposal_date: "2025-06-20",
    residual_value_cents: 65_000,
    purchase_transaction_id: null,
    note: "孩子不坐了，出闲置",
    created_at: "2020-09-12T10:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-item-phone",
    name: "智能手机",
    purchase_date: "2025-11-08",
    total_cost_cents: 599_900,
    currency_code: "CNY",
    cost_native_cents: 599_900,
    status: "in_use",
    disposal_date: null,
    residual_value_cents: null,
    purchase_transaction_id: null,
    note: "128G",
    created_at: "2025-11-08T12:00:00Z",
    ...refRow(),
  },
];
