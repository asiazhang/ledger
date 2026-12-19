import { computed, ref } from "vue";
import type { Transaction } from "@ledger/types";
import { displayRowKey, purchaseIndexOf } from "@/transaction/transaction-columns";

export function isBatchSelectableRow(row: Transaction): boolean {
  return purchaseIndexOf(row) <= 0;
}

export function checkedRowKeysForSelection(
  rows: Transaction[],
  selectedIds: ReadonlySet<string>,
): string[] {
  return rows
    .filter((row) => isBatchSelectableRow(row) && selectedIds.has(row.id))
    .map((row) => displayRowKey(row));
}

export function syncSelectionFromCheckedRowKeys(
  keys: Array<string | number>,
  rows: Transaction[],
  current: ReadonlySet<string>,
): Set<string> {
  const rowByKey = new Map(rows.map((row) => [displayRowKey(row), row]));
  const pageTxIds = new Set(rows.filter((row) => isBatchSelectableRow(row)).map((row) => row.id));
  const next = new Set([...current].filter((id) => !pageTxIds.has(id)));
  for (const key of keys) {
    const row = rowByKey.get(String(key));
    if (row && isBatchSelectableRow(row)) next.add(row.id);
  }
  return next;
}

export interface BatchDeleteCallbacks {
  deleteTransactions: (ids: string[]) => Promise<void>;
  onSuccess: (ids: string[]) => void;
  onError: (e: unknown) => void;
}

export function useBatchDeleteSelection(callbacks: BatchDeleteCallbacks) {
  const selectMode = ref(false);
  const selectedIds = ref<Set<string>>(new Set());
  const confirmOpen = ref(false);
  const submitting = ref(false);
  const selectedCount = computed(() => selectedIds.value.size);

  function exitMode() {
    selectMode.value = false;
    selectedIds.value = new Set();
    confirmOpen.value = false;
  }

  function toggleMode() {
    if (selectMode.value) exitMode();
    else selectMode.value = true;
  }

  function onCheckedRowKeys(keys: Array<string | number>, rows: Transaction[]) {
    selectedIds.value = syncSelectionFromCheckedRowKeys(keys, rows, selectedIds.value);
  }

  function clearSelection() {
    selectedIds.value = new Set();
  }

  function requestDelete() {
    if (selectedIds.value.size === 0) return;
    confirmOpen.value = true;
  }

  function cancelDelete() {
    if (submitting.value) return;
    confirmOpen.value = false;
  }

  async function confirmDelete() {
    if (submitting.value || selectedIds.value.size === 0) return;
    const ids = [...selectedIds.value];
    submitting.value = true;
    try {
      await callbacks.deleteTransactions(ids);
      exitMode();
      callbacks.onSuccess(ids);
    } catch (e) {
      confirmOpen.value = false;
      callbacks.onError(e);
    } finally {
      submitting.value = false;
    }
  }

  return {
    selectMode,
    selectedIds,
    confirmOpen,
    submitting,
    selectedCount,
    exitMode,
    toggleMode,
    onCheckedRowKeys,
    clearSelection,
    requestDelete,
    cancelDelete,
    confirmDelete,
  };
}
