import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { listen } from "@tauri-apps/api/event";
import { storeToRefs } from "pinia";
import { api } from "@ledger/api";
import { useInvestmentsSessionStore } from "@/investment/investments-session";
import { useLoadable } from "@ledger/loadable";
import { useReferenceStore } from "@/stores/reference";
import { useInstrumentOptions } from "@/investment/useInstrumentOptions";
import { usePinnedAccountOptions } from "@/composables/useFormShared";
import type { RealizedPnlSummary } from "@ledger/types";

export function useRealizedPnl() {
  const { selectableInvestmentAccountOptions } = storeToRefs(useReferenceStore());
  const session = useInvestmentsSessionStore();

  const summary = ref<RealizedPnlSummary | null>(null);
  const selectedAccountId = computed<string | null>({
    get: () => session.pnlAccountId,
    set: (value) => session.setPnlAccount(value),
  });
  const selectedInstrumentId = computed<string | null>({
    get: () => session.pnlInstrumentId,
    set: (value) => session.setPnlInstrument(value),
  });
  const accountOptions = usePinnedAccountOptions(
    selectedAccountId,
    selectableInvestmentAccountOptions,
  );

  const {
    options: pnlInstrumentOptions,
    searching: searchingInstruments,
    search: searchInstruments,
    pin: pinInstrumentOption,
    findInstrument,
  } = useInstrumentOptions("tail");

  const { loading, error, run } = useLoadable(async () => {
    const filter: Record<string, string | null> = {};
    if (selectedAccountId.value) filter.account_id = selectedAccountId.value;
    if (selectedInstrumentId.value) filter.instrument_id = selectedInstrumentId.value;
    return api.realizedPnlSummary(Object.keys(filter).length > 0 ? filter : undefined);
  });

  async function refresh() {
    const result = await run();
    if (result !== null) summary.value = result;
  }

  function onSelectInstrument(value: string | null) {
    selectedInstrumentId.value = value;
    pinInstrumentOption(value === null ? null : (findInstrument(value) ?? null));
    void refresh();
  }

  let unlistenLedgerChanged: (() => void) | null = null;
  let ledgerListenerDisposed = false;

  onMounted(() => {
    void refresh();
    void listen("ledger:changed", () => {
      void refresh();
    })
      .then((fn) => {
        if (ledgerListenerDisposed) {
          fn();
          return;
        }
        unlistenLedgerChanged = fn;
      })
      .catch(() => {});
  });

  onBeforeUnmount(() => {
    ledgerListenerDisposed = true;
    unlistenLedgerChanged?.();
    unlistenLedgerChanged = null;
  });

  return {
    loading,
    summary,
    error,
    selectedAccountId,
    selectedInstrumentId,
    accountOptions,
    pnlInstrumentOptions,
    searchingInstruments,
    refresh,
    searchInstruments,
    onSelectInstrument,
  };
}
