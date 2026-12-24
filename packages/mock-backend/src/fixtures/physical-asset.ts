import type { MockAssetValuation, MockPhysicalAsset } from "../state";
import { refRow } from "./shared";

export const fixturePhysicalAssets: MockPhysicalAsset[] = [
  {
    id: "mock-pa-gold",
    name: "黄金首饰",
    purchase_date: "2025-06-15",
    purchase_price_cents: 120_000,
    purchase_currency_code: "CNY",
    status: "holding",
    disposal_date: null,
    disposal_price_cents: null,
    disposal_currency_code: null,
    created_at: "2025-06-15T10:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-pa-laptop",
    name: "笔记本电脑",
    purchase_date: "2024-03-01",
    purchase_price_cents: 549_900,
    purchase_currency_code: "CNY",
    status: "holding",
    disposal_date: null,
    disposal_price_cents: null,
    disposal_currency_code: null,
    created_at: "2024-03-01T10:00:00Z",
    ...refRow(),
  },
  {
    id: "mock-pa-bike",
    name: "通勤自行车",
    purchase_date: "2024-04-10",
    purchase_price_cents: 320_000,
    purchase_currency_code: "CNY",
    status: "disposed",
    disposal_date: "2026-09-15",
    disposal_price_cents: 160_000,
    disposal_currency_code: "CNY",
    created_at: "2024-04-10T10:00:00Z",
    ...refRow(),
  },
];

export const fixtureAssetValuations: MockAssetValuation[] = [
  {
    id: "mock-pav-gold-1",
    asset_id: "mock-pa-gold",
    valuation_date: "2025-12-31",
    amount_cents: 138_000,
    currency_code: "CNY",
  },
  {
    id: "mock-pav-gold-2",
    asset_id: "mock-pa-gold",
    valuation_date: "2026-11-08",
    amount_cents: 146_500,
    currency_code: "CNY",
  },
  {
    id: "mock-pav-laptop-1",
    asset_id: "mock-pa-laptop",
    valuation_date: "2025-12-31",
    amount_cents: 390_000,
    currency_code: "CNY",
  },
  {
    id: "mock-pav-bike-1",
    asset_id: "mock-pa-bike",
    valuation_date: "2025-12-31",
    amount_cents: 280_000,
    currency_code: "CNY",
  },
  {
    id: "mock-pav-bike-2",
    asset_id: "mock-pa-bike",
    valuation_date: "2026-06-01",
    amount_cents: 250_000,
    currency_code: "CNY",
  },
];
