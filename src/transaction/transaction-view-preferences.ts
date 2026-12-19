import { computed, ref } from "vue";
import { defineStore } from "pinia";
import {
  clearHideInvestmentRelated,
  clearTransactionHiddenColumns,
  getSavedHideInvestmentRelated,
  getSavedTransactionHiddenColumns,
  saveHideInvestmentRelated,
  saveTransactionHiddenColumns,
} from "@ledger/utils/view-state";

export function parseHideInvestmentRelated(raw: unknown): boolean {
  return raw === true;
}

export const HIDEABLE_TRANSACTION_COLUMN_KEYS = ["merchant_id", "source"] as const;

export type HideableTransactionColumnKey = (typeof HIDEABLE_TRANSACTION_COLUMN_KEYS)[number];

const HIDEABLE_SET: ReadonlySet<string> = new Set(HIDEABLE_TRANSACTION_COLUMN_KEYS);

export function parseHiddenColumns(raw: unknown): HideableTransactionColumnKey[] {
  if (!Array.isArray(raw)) return [];
  const hit = new Set<string>();
  for (const item of raw) {
    if (typeof item === "string" && HIDEABLE_SET.has(item)) hit.add(item);
  }
  return HIDEABLE_TRANSACTION_COLUMN_KEYS.filter((key) => hit.has(key));
}

export const useTransactionViewPreferencesStore = defineStore(
  "transaction-view-preferences",
  () => {
    const hideInvestmentRelated = ref(parseHideInvestmentRelated(getSavedHideInvestmentRelated()));
    const hiddenColumnsState = ref<HideableTransactionColumnKey[]>(
      parseHiddenColumns(getSavedTransactionHiddenColumns()),
    );

    function setHideInvestmentRelated(value: boolean) {
      if (value === hideInvestmentRelated.value) return;
      hideInvestmentRelated.value = value;
      if (value) saveHideInvestmentRelated(true);
      else clearHideInvestmentRelated();
    }

    function setColumnHidden(key: string, hidden: boolean) {
      if (!HIDEABLE_SET.has(key)) return;
      const columnKey = key as HideableTransactionColumnKey;
      const isHidden = hiddenColumnsState.value.includes(columnKey);
      if (hidden === isHidden) return;
      const next = hidden
        ? [...hiddenColumnsState.value, columnKey]
        : hiddenColumnsState.value.filter((k) => k !== columnKey);
      const ordered = HIDEABLE_TRANSACTION_COLUMN_KEYS.filter((k) => next.includes(k));
      hiddenColumnsState.value = ordered;
      if (ordered.length === 0) clearTransactionHiddenColumns();
      else saveTransactionHiddenColumns([...ordered]);
    }

    return {
      hideInvestmentRelated: computed(() => hideInvestmentRelated.value),
      setHideInvestmentRelated,
      hiddenColumns: computed(() => [...hiddenColumnsState.value]),
      setColumnHidden,
    };
  },
);
