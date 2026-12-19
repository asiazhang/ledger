import type { MerchantShare } from "@ledger/types";
import { paletteColor } from "./category-chart";

export interface MerchantTableRow {
  merchant_id: string;
  name: string;
  amount_cents: number;
  barPct: number;
  sharePct: number;
  transactionCount: number;
  color: string;
}

function sharePctOf(amountCents: number, totalCents: number): number {
  if (totalCents === 0) return 0;
  const raw = (amountCents / totalCents) * 100;
  return Math.abs(raw) < 10 ? Math.round(raw * 10) / 10 : Math.round(raw);
}

export function formatMerchantShare(sharePct: number): string {
  return Math.abs(sharePct) < 10 ? `${sharePct.toFixed(1)}%` : `${Math.round(sharePct)}%`;
}

export function merchantTableRows(rows: MerchantShare[], totalCents: number): MerchantTableRow[] {
  const maxPositive = rows.reduce((m, r) => Math.max(m, r.amount_cents), 0);
  return rows.map((r, i) => ({
    merchant_id: r.merchant_id,
    name: r.merchant_name,
    amount_cents: r.amount_cents,
    barPct:
      maxPositive > 0 ? Math.round((Math.max(r.amount_cents, 0) / maxPositive) * 10000) / 100 : 0,
    sharePct: sharePctOf(r.amount_cents, totalCents),
    transactionCount: r.transaction_count,
    color: paletteColor(i),
  }));
}
