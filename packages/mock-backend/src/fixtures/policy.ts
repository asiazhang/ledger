import type { Policy } from "@ledger/types";
import { refRow } from "./shared";

export const fixturePolicies: Policy[] = [
  {
    id: "mock-policy-active",
    insurer_id: "mock-ins-picc",
    policy_number: "PICC-2025-0066",
    product_name: "重大疾病保险",
    start_date: "2025-01-15",
    end_date: "2046-01-14",
    coverage_amount_cents: 30_000_000,
    coverage_currency_code: "CNY",
    note: "缴费期 20 年",
    created_at: "2025-01-15T09:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-policy-medical",
    insurer_id: "mock-ins-pingan",
    policy_number: "PA-2025-1188",
    product_name: "百万医疗险",
    start_date: "2025-07-01",
    end_date: "2027-06-30",
    coverage_amount_cents: 60_000_000_00,
    coverage_currency_code: "CNY",
    note: "保证续保 20 年",
    created_at: "2025-07-01T09:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-policy-car",
    insurer_id: "mock-ins-picc",
    policy_number: "PICC-2026-3310",
    product_name: "机动车综合商业保险",
    start_date: "2026-03-01",
    end_date: "2027-02-28",
    coverage_amount_cents: 30_000_000_00,
    coverage_currency_code: "CNY",
    note: "三者险 300 万",
    created_at: "2026-03-01T09:00:00Z",
    ...refRow(),
  },
];

export const fixturePolicyPendingCharges: Record<string, string[]> = {
  "mock-policy-active": ["2027-01-15"],
  "mock-policy-medical": ["2027-07-01"],
  "mock-policy-car": ["2027-03-01"],
};
