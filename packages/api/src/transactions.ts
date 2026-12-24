import type {
  CreateTransactionResult,
  Transaction,
  TransactionInput,
  TransactionListFilter,
  TransactionListResult,
  TransactionOrderSummary,
  TransactionSearchFilter,
  TransactionSearchResult,
  UpdateTransactionInput,
} from "@ledger/types";
import { invoke } from "./invoke";

export const transactionsApi = {
  listTransactions: (filter?: TransactionListFilter | null) =>
    invoke<TransactionListResult>("list_transactions", { filter: filter ?? null }),
  getTransaction: (id: string) => invoke<Transaction>("get_transaction", { id }),
  getTransactionOrderSummary: (sourceOrderNo: string) =>
    invoke<TransactionOrderSummary>("get_transaction_order_summary", { sourceOrderNo }),
  createTransaction: (input: TransactionInput) => invoke<string>("create_transaction", { input }),
  createTransactions: (inputs: TransactionInput[]) =>
    invoke<CreateTransactionResult[]>("create_transactions", { inputs }),
  updateTransaction: (id: string, input: UpdateTransactionInput) =>
    invoke<void>("update_transaction", { id, input }),
  deleteTransaction: (id: string) => invoke<void>("delete_transaction", { id }),
  deleteTransactions: (ids: string[]) => invoke<void>("delete_transactions", { ids }),

  searchTransactions: (
    query: string,
    page = 1,
    pageSize = 20,
    filter?: TransactionSearchFilter | null,
  ) =>
    invoke<TransactionSearchResult>("search_transactions", {
      query,
      page,
      pageSize,
      amountMinCents: filter?.amountMinCents ?? null,
      amountMaxCents: filter?.amountMaxCents ?? null,
      dateFrom: filter?.dateFrom ?? null,
      dateTo: filter?.dateTo ?? null,
    }),
};
