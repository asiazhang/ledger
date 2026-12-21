import { formatAmount } from "@ledger/money";
import { t } from "@ledger/i18n";
import type { AccountBalance, AccountType, Currency } from "@ledger/types";

export interface AccountListFilter {
  search: string;
  type: AccountType | null;
  currencyCode: string | null;
}

export function filterAccountBalances(
  rows: readonly AccountBalance[],
  filter: AccountListFilter,
): AccountBalance[] {
  const keyword = filter.search.trim().toLowerCase();
  return rows.filter((row) => {
    if (keyword && !row.account.name.toLowerCase().includes(keyword)) return false;
    if (filter.type !== null && row.account.type !== filter.type) return false;
    if (filter.currencyCode !== null && row.account.currency_code !== filter.currencyCode) {
      return false;
    }
    return true;
  });
}

export interface CurrencySummary {
  code: string;
  count: number;
  totalCents: number;
}

export function summarizeByCurrency(rows: readonly AccountBalance[]): CurrencySummary[] {
  const groups = new Map<string, CurrencySummary>();
  for (const row of rows) {
    const group = groups.get(row.account.currency_code) ?? {
      code: row.account.currency_code,
      count: 0,
      totalCents: 0,
    };
    group.count += 1;
    group.totalCents += row.balance_cents;
    groups.set(row.account.currency_code, group);
  }
  return [...groups.values()];
}

export function formatPerCurrencySummary(
  rows: readonly AccountBalance[],
  getCurrency: (code: string) => Currency | undefined,
): string {
  return summarizeByCurrency(rows)
    .map(({ code, count, totalCents }) =>
      t("accounts.archived.summary", {
        count,
        total: formatAmount(totalCents, getCurrency(code)),
      }),
    )
    .join(t("accounts.archived.summarySeparator"));
}

export function compareBalanceRows(a: AccountBalance, b: AccountBalance): number {
  const byCurrency = a.account.currency_code.localeCompare(b.account.currency_code);
  if (byCurrency !== 0) return byCurrency;
  return a.balance_cents - b.balance_cents;
}
