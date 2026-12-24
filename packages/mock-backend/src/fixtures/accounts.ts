import type { Account } from "@ledger/types";
import { ACC, refRow } from "./shared";
import { fixtureTransactions as builtTxns } from "./transactions";

function netFlowCents(accountId: string): number {
  let sum = 0;
  for (const t of builtTxns) {
    switch (t.kind) {
      case "expense":
        if (t.account_id === accountId) sum -= t.amount_cents;
        break;
      case "income":
        if (t.account_id === accountId) sum += t.amount_cents;
        break;
      case "transfer":
        if (t.account_id === accountId) sum -= t.amount_cents;
        if (t.to_account_id === accountId) sum += t.amount_cents;
        break;
      case "refund":
        if (t.account_id === accountId) sum += t.amount_cents;
        break;
      case "buy":
        if ((t.funding_account_id ?? t.account_id) === accountId) sum -= t.amount_cents;
        break;
      case "sell":
      case "dividend":
        if ((t.funding_account_id ?? t.account_id) === accountId) sum += t.amount_cents;
        break;
      case "convert":
      case "split":
        break;
    }
  }
  return sum;
}

function accountRow(
  fields: {
    id: string;
    name: string;
    type: Account["type"];
    currency_code: string;
    credit_limit_cents?: number;
    statement_day?: number;
    due_day?: number;
    created_at?: string;
    is_archived?: boolean;
  },
  targetDec15Cents: number,
): Account {
  const initial = targetDec15Cents - netFlowCents(fields.id);
  return {
    id: fields.id,
    name: fields.name,
    type: fields.type,
    currency_code: fields.currency_code,
    credit_limit_cents: fields.credit_limit_cents,
    statement_day: fields.statement_day,
    due_day: fields.due_day,
    initial_balance_cents: fields.id === ACC.credit ? 0 : initial,
    created_at: fields.created_at ?? "2026-06-01T09:00:00Z",
    is_hidden: false,
    is_archived: fields.is_archived ?? false,
    ...refRow(),
  };
}

export const fixtureAccounts: Account[] = [
  accountRow({ id: ACC.cash, name: "现金钱包", type: "cash", currency_code: "CNY" }, 38_640),
  accountRow({ id: ACC.bank, name: "工资卡", type: "bank", currency_code: "CNY" }, 2_641_837),
  accountRow(
    { id: ACC.bankWife, name: "妻子工资卡", type: "bank", currency_code: "CNY" },
    4_120_863,
  ),
  accountRow({ id: "mock-acc-usd", name: "美元活期", type: "bank", currency_code: "USD" }, 200_000),
  accountRow(
    {
      id: "mock-acc-bank-old",
      name: "旧储蓄卡",
      type: "bank",
      currency_code: "CNY",
      is_archived: true,
    },
    150_000,
  ),
  accountRow({ id: ACC.ewallet, name: "支付钱包", type: "ewallet", currency_code: "CNY" }, 324_863),
  accountRow(
    {
      id: ACC.credit,
      name: "信用卡",
      type: "credit",
      currency_code: "CNY",
      credit_limit_cents: 3_000_000,
      statement_day: 5,
      due_day: 25,
    },
    0,
  ),
  accountRow(
    { id: ACC.invest, name: "券商账户", type: "investment", currency_code: "CNY" },
    374_219,
  ),
  accountRow(
    { id: "mock-acc-receivable", name: "借给朋友", type: "receivable", currency_code: "CNY" },
    300_000,
  ),
  accountRow(
    { id: ACC.emergency, name: "应急基金", type: "other", currency_code: "CNY" },
    5_120_746,
  ),
  accountRow(
    {
      id: ACC.mortgage,
      name: "房贷",
      type: "debt",
      currency_code: "CNY",
      created_at: "2026-05-31T09:00:00Z",
    },
    -102_000_000,
  ),
  accountRow(
    {
      id: ACC.loanPaidOffDebt,
      name: "旧车贷债务",
      type: "debt",
      currency_code: "CNY",
      created_at: "2026-05-31T09:00:00Z",
    },
    0,
  ),
];
