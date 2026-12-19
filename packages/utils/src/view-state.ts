import { loadLocal, saveLocal, removeLocal } from "@ledger/storage";

export const VIEW_STATE_KEYS = {
  route: "view_state:route",
  sidebarCollapsed: "view_state:sidebar_collapsed",
  sidebarOrder: "view_state:sidebar_order",
  sidebarContainment: "view_state:sidebar_containment",
  closedFeatures: "view_state:closed_features",
  hideInvestmentRelated: "view_state:hide_investment_related",
  txEntryMemoryExpenseCategory: "view_state:tx_entry_memory_expense_category",
  txEntryMemoryIncomeCategory: "view_state:tx_entry_memory_income_category",
  txEntryMemoryExpenseMerchant: "view_state:tx_entry_memory_expense_merchant",
  txEntryMemoryIncomeMerchant: "view_state:tx_entry_memory_income_merchant",
  hideUninvestedInstruments: "view_state:instrument_browser_hide_uninvested",
  transactionHiddenColumns: "view_state:transaction_hidden_columns",
  lastCategoryFormSelection: "view_state:last_category_form_selection",
} as const;

export type TxEntryKind = "expense" | "income";

const TX_ENTRY_MEMORY_KEYS: Record<TxEntryKind, { category: string; merchant: string }> = {
  expense: {
    category: VIEW_STATE_KEYS.txEntryMemoryExpenseCategory,
    merchant: VIEW_STATE_KEYS.txEntryMemoryExpenseMerchant,
  },
  income: {
    category: VIEW_STATE_KEYS.txEntryMemoryIncomeCategory,
    merchant: VIEW_STATE_KEYS.txEntryMemoryIncomeMerchant,
  },
};

function loadTxEntryMemoryId(key: string): string | null {
  const v = loadLocal<unknown>(key, null);
  return typeof v === "string" && v ? v : null;
}

export function loadTxEntryMemoryCategory(kind: TxEntryKind): string | null {
  return loadTxEntryMemoryId(TX_ENTRY_MEMORY_KEYS[kind].category);
}

export function saveTxEntryMemoryCategory(kind: TxEntryKind, id: string | null): void {
  const key = TX_ENTRY_MEMORY_KEYS[kind].category;
  if (id) saveLocal(key, id);
  else removeLocal(key);
}

export function loadTxEntryMemoryMerchant(kind: TxEntryKind): string | null {
  return loadTxEntryMemoryId(TX_ENTRY_MEMORY_KEYS[kind].merchant);
}

export function saveTxEntryMemoryMerchant(kind: TxEntryKind, id: string | null): void {
  const key = TX_ENTRY_MEMORY_KEYS[kind].merchant;
  if (id) saveLocal(key, id);
  else removeLocal(key);
}

export function getSavedRouteName(): string | null {
  const v = loadLocal<unknown>(VIEW_STATE_KEYS.route, null);
  return typeof v === "string" ? v : null;
}

export function saveRouteName(name: string) {
  saveLocal(VIEW_STATE_KEYS.route, name);
}

export function loadSidebarCollapsed(): boolean {
  return loadLocal<boolean>(VIEW_STATE_KEYS.sidebarCollapsed, false);
}

export function saveSidebarCollapsed(collapsed: boolean) {
  saveLocal(VIEW_STATE_KEYS.sidebarCollapsed, collapsed);
}

export function getSavedSidebarOrder(): unknown {
  return loadLocal<unknown>(VIEW_STATE_KEYS.sidebarOrder, null);
}

export function saveSidebarOrders(orders: unknown) {
  saveLocal(VIEW_STATE_KEYS.sidebarOrder, orders);
}

export function clearSidebarOrder() {
  removeLocal(VIEW_STATE_KEYS.sidebarOrder);
}

export function getSavedContainment(): unknown {
  return loadLocal<unknown>(VIEW_STATE_KEYS.sidebarContainment, null);
}

export function saveContainmentLists(lists: unknown) {
  saveLocal(VIEW_STATE_KEYS.sidebarContainment, lists);
}

export function clearContainment() {
  removeLocal(VIEW_STATE_KEYS.sidebarContainment);
}

export function getSavedClosedFeatures(): unknown {
  return loadLocal<unknown>(VIEW_STATE_KEYS.closedFeatures, null);
}

export function saveClosedFeatures(list: unknown) {
  saveLocal(VIEW_STATE_KEYS.closedFeatures, list);
}

export function clearClosedFeatures() {
  removeLocal(VIEW_STATE_KEYS.closedFeatures);
}

export function getSavedHideInvestmentRelated(): unknown {
  return loadLocal<unknown>(VIEW_STATE_KEYS.hideInvestmentRelated, null);
}

export function saveHideInvestmentRelated(value: unknown) {
  saveLocal(VIEW_STATE_KEYS.hideInvestmentRelated, value);
}

export function clearHideInvestmentRelated() {
  removeLocal(VIEW_STATE_KEYS.hideInvestmentRelated);
}

export function getSavedHideUninvestedInstruments(): unknown {
  return loadLocal<unknown>(VIEW_STATE_KEYS.hideUninvestedInstruments, null);
}

export function saveHideUninvestedInstruments(value: unknown) {
  saveLocal(VIEW_STATE_KEYS.hideUninvestedInstruments, value);
}

export function clearHideUninvestedInstruments() {
  removeLocal(VIEW_STATE_KEYS.hideUninvestedInstruments);
}

export function getSavedTransactionHiddenColumns(): unknown {
  return loadLocal<unknown>(VIEW_STATE_KEYS.transactionHiddenColumns, null);
}

export function saveTransactionHiddenColumns(value: unknown) {
  saveLocal(VIEW_STATE_KEYS.transactionHiddenColumns, value);
}

export function clearTransactionHiddenColumns() {
  removeLocal(VIEW_STATE_KEYS.transactionHiddenColumns);
}

export function getSavedLastCategoryFormSelection(): unknown {
  return loadLocal<unknown>(VIEW_STATE_KEYS.lastCategoryFormSelection, null);
}

export function saveLastCategoryFormSelection(value: unknown) {
  saveLocal(VIEW_STATE_KEYS.lastCategoryFormSelection, value);
}
