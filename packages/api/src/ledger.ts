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
} from "@ledger/types";
import { invoke } from "./invoke";

export const ledgerApi = {
  listCurrencies: () => invoke<Currency[]>("list_currencies"),

  listAccounts: () => invoke<Account[]>("list_accounts"),
  createAccount: (input: AccountInput) => invoke<string>("create_account", { input }),
  updateAccount: (id: string, input: AccountUpdateInput) =>
    invoke<void>("update_account", { id, input }),
  adjustAccountBalance: (id: string, input: AccountBalanceAdjustInput) =>
    invoke<string>("adjust_account_balance", { id, input }),
  deleteAccount: (id: string) => invoke<void>("delete_account", { id }),
  archiveAccount: (id: string) => invoke<void>("archive_account", { id }),
  unarchiveAccount: (id: string) => invoke<void>("unarchive_account", { id }),
  listAccountBalances: () => invoke<AccountBalance[]>("list_account_balances"),
  auditBalanceCache: () => invoke<BalanceCacheAudit>("audit_balance_cache"),

  listCategories: (opts?: { includeDeleted?: boolean }) =>
    invoke<Category[]>("list_categories", { includeDeleted: opts?.includeDeleted ?? false }),
  createCategory: (input: CategoryInput) => invoke<string>("create_category", { input }),
  updateCategory: (id: string, input: CategoryUpdateInput) =>
    invoke<void>("update_category", { id, input }),
  reorderCategories: (items: ReorderItem[]) => invoke<void>("reorder_categories", { items }),
  deleteCategory: (id: string) => invoke<void>("delete_category", { id }),

  listMerchants: (opts?: { includeDeleted?: boolean }) =>
    invoke<Merchant[]>("list_merchants", { includeDeleted: opts?.includeDeleted ?? false }),
  createMerchant: (input: MerchantInput) => invoke<string>("create_merchant", { input }),
  updateMerchant: (id: string, input: MerchantUpdateInput) =>
    invoke<void>("update_merchant", { id, input }),
  deleteMerchant: (id: string) => invoke<void>("delete_merchant", { id }),
  listMerchantTransactionCounts: () =>
    invoke<MerchantTransactionCount[]>("list_merchant_transaction_counts"),

  listInsurers: (opts?: { includeDeleted?: boolean }) =>
    invoke<Insurer[]>("list_insurers", { includeDeleted: opts?.includeDeleted ?? false }),
  createInsurer: (input: InsurerInput) => invoke<string>("create_insurer", { input }),
  updateInsurer: (id: string, input: InsurerUpdateInput) =>
    invoke<void>("update_insurer", { id, input }),
  deleteInsurer: (id: string) => invoke<void>("delete_insurer", { id }),
};
