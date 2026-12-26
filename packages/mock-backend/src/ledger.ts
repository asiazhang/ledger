import { registerMockCommand } from "./tauri/core";
import type {
  Account,
  AccountBalance,
  AccountBalanceAdjustInput,
  AccountInput,
  AccountUpdateInput,
  BalanceCacheAudit,
  Category,
  CategoryInput,
  CategoryUpdateInput,
  Currency,
  Insurer,
  InsurerInput,
  InsurerUpdateInput,
  Merchant,
  MerchantInput,
  MerchantTransactionCount,
  MerchantUpdateInput,
  ReorderItem,
  Transaction,
  TransactionFunding,
  TransactionInput,
  TransactionKind,
  TransactionListFilter,
  TransactionListResult,
  TransactionPurchase,
  TransactionSearchSummary,
  UpdateTransactionInput,
} from "@ledger/types";
import {
  DEVICE_ID,
  argsOf,
  arr,
  bool,
  cmpCodepoint,
  db,
  emitLedgerChanged,
  findActive,
  nextId,
  nowIso,
  obj,
  optObj,
  softDelete,
  str,
  touch,
} from "./state";

export function getBootStatus(): { phase: "ready"; error_code: null } {
  return { phase: "ready", error_code: null };
}

export function listCurrencies(): Currency[] {
  return [...db().currencies];
}

export function listAccounts(): Account[] {
  return db().accounts.filter((a) => !a.is_deleted && !a.is_hidden);
}

function listSoftDeletable<T extends { is_deleted: boolean }>(
  rows: T[],
  includeDeleted: boolean,
): T[] {
  return rows.filter((r) => includeDeleted || !r.is_deleted);
}

export function listCategories(args?: Record<string, unknown>): Category[] {
  return listSoftDeletable(db().categories, bool(argsOf(args), "includeDeleted"));
}

export function listMerchants(args?: Record<string, unknown>): Merchant[] {
  return listSoftDeletable(db().merchants, bool(argsOf(args), "includeDeleted"));
}

export function listInsurers(args?: Record<string, unknown>): Insurer[] {
  return listSoftDeletable(db().insurers, bool(argsOf(args), "includeDeleted"));
}

export function createCategory(args: Record<string, unknown>): string {
  const input = obj<CategoryInput>(args, "input");
  const row: Category = {
    id: nextId("mock-cat"),
    name: input.name,
    kind: input.kind,
    parent_id: input.parent_id ?? null,
    icon: input.icon ?? null,
    sort_order: db().categories.length,
    created_at: nowIso(),
    updated_at: nowIso(),
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
  };
  db().categories.push(row);
  emitLedgerChanged();
  return row.id;
}

export function updateCategory(args: Record<string, unknown>): void {
  const row = findActive(db().categories, str(args, "id"), "分类");
  const input = obj<CategoryUpdateInput>(args, "input");
  if (input.name !== undefined) row.name = input.name;
  if (input.icon !== undefined) row.icon = input.icon;
  if (input.parent_id !== undefined) row.parent_id = input.parent_id;
  touch(row);
  emitLedgerChanged();
}

export function reorderCategories(args: Record<string, unknown>): void {
  const items = arr<ReorderItem>(args, "items");
  for (const item of items) {
    const row = db().categories.find((c) => c.id === item.id);
    if (row) row.sort_order = item.sort_order;
  }
  emitLedgerChanged();
}

export function deleteCategory(args: Record<string, unknown>): void {
  softDelete(db().categories, str(args, "id"), "分类");
  emitLedgerChanged();
}

export function createMerchant(args: Record<string, unknown>): string {
  const input = obj<MerchantInput>(args, "input");
  const row = newMerchant(input.name);
  db().merchants.push(row);
  emitLedgerChanged();
  return row.id;
}

export function updateMerchant(args: Record<string, unknown>): void {
  const row = findActive(db().merchants, str(args, "id"), "商户");
  const input = obj<MerchantUpdateInput>(args, "input");
  if (input.name !== undefined) row.name = input.name;
  touch(row);
  emitLedgerChanged();
}

export function deleteMerchant(args: Record<string, unknown>): void {
  softDelete(db().merchants, str(args, "id"), "商户");
  emitLedgerChanged();
}

export function createInsurer(args: Record<string, unknown>): string {
  const input = obj<InsurerInput>(args, "input");
  const row: Insurer = {
    id: nextId("mock-ins"),
    name: input.name,
    updated_at: nowIso(),
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
  };
  db().insurers.push(row);
  emitLedgerChanged();
  return row.id;
}

export function updateInsurer(args: Record<string, unknown>): void {
  const row = findActive(db().insurers, str(args, "id"), "保司");
  const input = obj<InsurerUpdateInput>(args, "input");
  if (input.name !== undefined) row.name = input.name;
  touch(row);
  emitLedgerChanged();
}

export function deleteInsurer(args: Record<string, unknown>): void {
  softDelete(db().insurers, str(args, "id"), "保司");
  emitLedgerChanged();
}

export function createAccount(args: Record<string, unknown>): string {
  const input = obj<AccountInput>(args, "input");
  const row: Account = {
    id: nextId("mock-acc"),
    name: input.name,
    type: input.type,
    currency_code: input.currency_code,
    initial_balance_cents: input.initial_balance_cents ?? 0,
    credit_limit_cents: input.credit_limit_cents ?? null,
    statement_day: input.statement_day ?? null,
    due_day: input.due_day ?? null,
    created_at: nowIso(),
    is_hidden: false,
    is_archived: false,
    updated_at: nowIso(),
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
  };
  db().accounts.push(row);
  emitLedgerChanged();
  return row.id;
}

export function updateAccount(args: Record<string, unknown>): void {
  const row = findActive(db().accounts, str(args, "id"), "账户");
  const input = obj<AccountUpdateInput>(args, "input");
  if (input.name !== undefined) row.name = input.name;
  if (input.currency_code !== undefined) row.currency_code = input.currency_code;
  if (input.credit_limit_cents !== undefined) row.credit_limit_cents = input.credit_limit_cents;
  if (input.statement_day !== undefined) row.statement_day = input.statement_day;
  if (input.due_day !== undefined) row.due_day = input.due_day;
  if (input.is_archived !== undefined && input.is_archived !== null) {
    row.is_archived = input.is_archived;
  }
  touch(row);
  emitLedgerChanged();
}

export function archiveAccount(args: Record<string, unknown>): void {
  const row = findActive(db().accounts, str(args, "id"), "账户");
  row.is_archived = true;
  touch(row);
  emitLedgerChanged();
}

export function unarchiveAccount(args: Record<string, unknown>): void {
  const row = findActive(db().accounts, str(args, "id"), "账户");
  row.is_archived = false;
  touch(row);
  emitLedgerChanged();
}

export function deleteAccount(args: Record<string, unknown>): void {
  softDelete(db().accounts, str(args, "id"), "账户");
  emitLedgerChanged();
}

export function listAccountBalances(): AccountBalance[] {
  return db()
    .accounts.filter((a) => !a.is_deleted && !a.is_hidden)
    .map((account) => ({ account, balance_cents: accountBalanceCents(account.id) }));
}

export function accountBalanceCents(accountId: string): number {
  const account = db().accounts.find((a) => a.id === accountId);
  let sum = account?.initial_balance_cents ?? 0;
  for (const t of db().transactions) {
    if (t.is_deleted) continue;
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

export function ensureBlackHoleAccount(currencyCode: string): string {
  const hit = db().accounts.find(
    (a) => !a.is_deleted && a.is_hidden && a.currency_code === currencyCode,
  );
  if (hit) return hit.id;
  const row: Account = {
    id: nextId("mock-acc"),
    name: `无(${currencyCode})`,
    type: "other",
    currency_code: currencyCode,
    initial_balance_cents: 0,
    created_at: nowIso(),
    is_hidden: true,
    is_archived: false,
    updated_at: nowIso(),
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
  };
  db().accounts.push(row);
  return row.id;
}

export function adjustAccountBalance(args: Record<string, unknown>): string {
  const account = findActive(db().accounts, str(args, "id"), "账户");
  if (account.is_hidden) throw new Error("替身后端：黑洞账户不支持余额调整");
  const input = obj<AccountBalanceAdjustInput>(args, "input");
  const delta = input.target_balance_cents - accountBalanceCents(account.id);
  if (delta === 0) throw new Error("替身后端：余额已等于目标值，无需调整");
  const blackHoleId = ensureBlackHoleAccount(account.currency_code);
  const id = insertTransaction({
    kind: "transfer",
    amount_cents: Math.abs(delta),
    currency_code: account.currency_code,
    account_id: delta > 0 ? blackHoleId : account.id,
    to_account_id: delta > 0 ? account.id : blackHoleId,
    note: input.note ?? "余额调整",
    date: input.date,
  });
  emitLedgerChanged();
  return id;
}

export function auditBalanceCache(): BalanceCacheAudit {
  return {
    accounts_checked: db().accounts.filter((a) => !a.is_deleted).length,
    drifts: [],
    repaired: false,
  };
}

export function listMerchantTransactionCounts(): MerchantTransactionCount[] {
  const txns = db().transactions;
  return [...db().merchants]
    .sort((a, b) => cmpCodepoint(a.name, b.name) || cmpCodepoint(a.updated_at, b.updated_at))
    .map((m) => ({
      merchant_id: m.id,
      transaction_count: txns.filter((t) => !t.is_deleted && t.merchant_id === m.id).length,
    }));
}

export function emptySearchSummary(): TransactionSearchSummary {
  return {
    income_net_cents: 0,
    expense_net_cents: 0,
    transfer_cents: 0,
    buy_cents: 0,
    sell_cents: 0,
  };
}

export function accumulateSearchSummary(summary: TransactionSearchSummary, t: Transaction): void {
  const amt = t.amount_native_cents;
  if (t.kind === "income" || t.kind === "dividend") summary.income_net_cents += amt;
  else if (t.kind === "expense") summary.expense_net_cents += amt;
  else if (t.kind === "refund") summary.expense_net_cents -= amt;
  else if (t.kind === "transfer") summary.transfer_cents += amt;
  else if (t.kind === "buy") summary.buy_cents += amt;
  else if (t.kind === "sell") summary.sell_cents += amt;
}

export function listTransactions(args?: Record<string, unknown>): TransactionListResult {
  const filter = optObj<TransactionListFilter>(argsOf(args), "filter") ?? {};
  let rows = db().transactions.filter((t) => !t.is_deleted);

  if (filter.from) rows = rows.filter((t) => t.date >= filter.from!);
  if (filter.to) rows = rows.filter((t) => t.date <= filter.to!);
  if (filter.account_id) rows = rows.filter((t) => t.account_id === filter.account_id);
  if (filter.involving_account_id) {
    const id = filter.involving_account_id;
    rows = rows.filter(
      (t) => t.account_id === id || t.to_account_id === id || t.funding_account_id === id,
    );
  }
  if (filter.merchant_id) rows = rows.filter((t) => t.merchant_id === filter.merchant_id);
  if (filter.category_id) rows = rows.filter((t) => t.category_id === filter.category_id);
  if (filter.uncategorized_only) rows = rows.filter((t) => t.category_id === null);
  if (filter.instrument_id) {
    const instId = filter.instrument_id;
    rows = rows.filter((t) =>
      db().securityTransactions.some(
        (s) =>
          s.transaction_id === t.id &&
          (s.instrument_id === instId || s.to_instrument_id === instId),
      ),
    );
  }
  if (filter.refund_of_transaction_id) {
    rows = rows.filter((t) => t.refund_of_transaction_id === filter.refund_of_transaction_id);
  }
  if (filter.kinds && filter.kinds.length > 0) {
    const kinds = new Set<TransactionKind>(filter.kinds);
    rows = rows.filter((t) => kinds.has(t.kind));
  }
  if (filter.hide_investment_related) {
    const investmentIds = new Set(
      db()
        .accounts.filter((a) => a.type === "investment")
        .map((a) => a.id),
    );
    rows = rows.filter(
      (t) =>
        !investmentIds.has(t.account_id ?? "") &&
        !investmentIds.has(t.to_account_id ?? "") &&
        !investmentIds.has(t.funding_account_id ?? ""),
    );
  }

  rows = [...rows].sort(
    (a, b) =>
      cmpCodepoint(b.date, a.date) ||
      cmpCodepoint(b.created_at, a.created_at) ||
      cmpCodepoint(b.id, a.id),
  );

  const total = rows.length;
  const summary = emptySearchSummary();
  for (const row of rows) accumulateSearchSummary(summary, row);
  if (filter.limit != null) {
    return { items: rows.slice(0, filter.limit), total, summary };
  }
  const page = filter.page ?? 1;
  if (filter.page_size != null) {
    const start = (page - 1) * filter.page_size;
    return { items: rows.slice(start, start + filter.page_size), total, summary };
  }
  return { items: rows, total, summary };
}

export function createTransaction(args: Record<string, unknown>): string {
  const input = obj<TransactionInput>(args, "input");
  const id = insertTransaction(input);
  emitLedgerChanged();
  return id;
}

export function insertTransaction(input: TransactionInput): string {
  const id = nextId("mock-txn");
  const { merchantId } = resolveMerchant(input);
  db().transactions.push(mapInputToTxn(input, id, merchantId));
  return id;
}

export function updateTransaction(args: Record<string, unknown>): void {
  const id = str(args, "id");
  const row = db().transactions.find((t) => t.id === id && !t.is_deleted);
  if (!row) throw new Error(`替身后端：交易不存在 ${id}`);
  const input = obj<UpdateTransactionInput>(args, "input");
  const { merchantId } = resolveMerchant(input);
  const replaced = mapInputToTxn(input, id, merchantId);
  Object.assign(row, replaced, { created_at: row.created_at });
  touch(row);
  emitLedgerChanged();
}

export function deleteTransaction(args: Record<string, unknown>): void {
  softDelete(db().transactions, str(args, "id"), "交易");
  emitLedgerChanged();
}

export function deleteTransactions(args: Record<string, unknown>): void {
  const ids = arr<string>(args, "ids");
  if (!Array.isArray(ids)) throw new Error("替身后端：命令参数 ids 缺失");
  const unique = [...new Set(ids)];
  if (unique.length === 0) throw new Error("替身后端：批量删除至少选择一笔交易");
  for (const id of unique) findActive(db().transactions, id, "交易");
  for (const id of unique) softDelete(db().transactions, id, "交易");
  emitLedgerChanged();
}

function newMerchant(name: string): Merchant {
  return {
    id: nextId("mock-mch"),
    name,
    updated_at: nowIso(),
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
  };
}

function resolveMerchant(input: TransactionInput): { merchantId: string | null } {
  if (input.merchant_name) {
    const hit = db().merchants.find((m) => !m.is_deleted && m.name === input.merchant_name);
    if (hit) return { merchantId: hit.id };
    const row = newMerchant(input.merchant_name);
    db().merchants.push(row);
    return { merchantId: row.id };
  }
  return { merchantId: input.merchant_id ?? null };
}

function mapInputToTxn(
  input: TransactionInput,
  id: string,
  merchantId: string | null,
): Transaction {
  const now = nowIso();
  const fundings: TransactionFunding[] = (input.funding ?? []).map((f) => ({
    account_id: f.account_id,
    amount_cents: f.amount_cents,
    label: f.label ?? null,
    derived: false,
  }));
  const purchases: TransactionPurchase[] = (input.purchases ?? []).map((p) => ({
    name: p.name,
    quantity: p.quantity,
    category_id: p.category_id ?? null,
    unit_price_cents: p.unit_price_cents ?? null,
  }));
  return {
    id,
    kind: input.kind,
    amount_cents: input.amount_cents,
    currency_code: input.currency_code,
    amount_native_cents: input.amount_cents,
    fx_rate_used: null,
    fx_rate_source: null,
    account_id: fundings.length > 0 ? null : (input.account_id ?? null),
    to_account_id: input.to_account_id ?? null,
    funding_account_id: input.funding_account_id ?? null,
    category_id: input.category_id ?? null,
    merchant_id: merchantId,
    policy_id: input.policy_id ?? null,
    loan_id: input.loan_id ?? null,
    source: null,
    convert: null,
    refund_of_transaction_id: input.refund_of_transaction_id ?? null,
    fundings,
    purchases,
    source_order_no: input.source_order_no ?? null,
    note: input.note ?? null,
    date: input.date,
    created_at: now,
    updated_at: now,
    version: 1,
    device_id: DEVICE_ID,
    is_deleted: false,
  };
}

export function registerLedgerHandlers(): void {
  registerMockCommand("get_boot_status", () => getBootStatus());
  registerMockCommand("list_currencies", () => listCurrencies());
  registerMockCommand("list_accounts", () => listAccounts());
  registerMockCommand("list_categories", (args) => listCategories(args));
  registerMockCommand("list_merchants", (args) => listMerchants(args));
  registerMockCommand("list_insurers", (args) => listInsurers(args));
  registerMockCommand("list_account_balances", () => listAccountBalances());
  registerMockCommand("create_category", (args) => createCategory(args));
  registerMockCommand("update_category", (args) => updateCategory(args));
  registerMockCommand("reorder_categories", (args) => reorderCategories(args));
  registerMockCommand("delete_category", (args) => deleteCategory(args));
  registerMockCommand("create_merchant", (args) => createMerchant(args));
  registerMockCommand("update_merchant", (args) => updateMerchant(args));
  registerMockCommand("delete_merchant", (args) => deleteMerchant(args));
  registerMockCommand("create_insurer", (args) => createInsurer(args));
  registerMockCommand("update_insurer", (args) => updateInsurer(args));
  registerMockCommand("delete_insurer", (args) => deleteInsurer(args));
  registerMockCommand("create_account", (args) => createAccount(args));
  registerMockCommand("update_account", (args) => updateAccount(args));
  registerMockCommand("archive_account", (args) => archiveAccount(args));
  registerMockCommand("unarchive_account", (args) => unarchiveAccount(args));
  registerMockCommand("delete_account", (args) => deleteAccount(args));
  registerMockCommand("list_transactions", (args) => listTransactions(args));
  registerMockCommand("create_transaction", (args) => createTransaction(args));
  registerMockCommand("update_transaction", (args) => updateTransaction(args));
  registerMockCommand("delete_transaction", (args) => deleteTransaction(args));
  registerMockCommand("delete_transactions", (args) => deleteTransactions(args));
  registerMockCommand("adjust_account_balance", (args) => adjustAccountBalance(args));
  registerMockCommand("audit_balance_cache", () => auditBalanceCache());
  registerMockCommand("list_merchant_transaction_counts", () => listMerchantTransactionCounts());
}
