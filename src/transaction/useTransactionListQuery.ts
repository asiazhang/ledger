import { onMounted, onUnmounted, ref, shallowRef } from "vue";
import { api } from "@ledger/api";
import { createLatestWins } from "@ledger/latest-wins";
import { errorMessage } from "@ledger/utils/errors";
import { SEARCH_DEBOUNCE_MS } from "@/composables/search-debounce";
import type { Transaction, TransactionListFilter, TransactionSearchSummary } from "@ledger/types";

export interface UseTransactionListQueryOptions {
  buildFilter: () => TransactionListFilter;
  currentPage: () => number;
  onClampEmptyPage: () => void;
  onLoadError: (message: string) => void;
  debounceMs?: number;
}

export function useTransactionListQuery(options: UseTransactionListQueryOptions) {
  const data = shallowRef<Transaction[]>([]);
  const total = ref(0);
  const summary = ref<TransactionSearchSummary | null>(null);
  const loading = ref(false);

  const wins = createLatestWins();
  let inFlight = 0;
  let focusRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  const debounceMs = options.debounceMs ?? SEARCH_DEBOUNCE_MS;

  async function load(loadOptions?: { silent?: boolean }): Promise<void> {
    const silent = loadOptions?.silent ?? false;
    if (silent && inFlight > 0) return;
    const token = wins.begin();
    inFlight += 1;
    if (!silent) loading.value = true;
    try {
      const res = await api.listTransactions(options.buildFilter());
      if (token.isStale()) return;
      if (res.items.length === 0 && res.total > 0 && options.currentPage() > 1) {
        options.onClampEmptyPage();
        return;
      }
      data.value = res.items;
      total.value = res.total;
      summary.value = res.summary ?? null;
    } catch (e) {
      if (token.isStale()) return;
      if (!silent) options.onLoadError(errorMessage(e));
    } finally {
      inFlight -= 1;
      if (!silent && !token.isStale()) loading.value = false;
    }
  }

  function scheduleSilentRefresh(): void {
    clearTimeout(focusRefreshTimer);
    focusRefreshTimer = setTimeout(() => {
      if (inFlight > 0) return;
      void load({ silent: true });
    }, debounceMs);
  }

  function onWindowFocus(): void {
    scheduleSilentRefresh();
  }

  function onVisibilityChange(): void {
    if (document.visibilityState === "visible") scheduleSilentRefresh();
  }

  onMounted(() => {
    window.addEventListener("focus", onWindowFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
  });

  onUnmounted(() => {
    window.removeEventListener("focus", onWindowFocus);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    clearTimeout(focusRefreshTimer);
  });

  return {
    data,
    total,
    summary,
    loading,
    load,
  };
}
