<script setup lang="ts">
import { errorMessage } from "@ledger/utils/errors";
import { h, computed, nextTick, onMounted, ref, watch } from "vue";
import { useRouter, useRoute } from "vue-router";
import {
  NCard,
  NButton,
  NDataTable,
  NForm,
  NFormItem,
  NInput,
  NAlert,
  NSpace,
  NDescriptions,
  NDescriptionsItem,
  NRadioButton,
  NRadioGroup,
  NSpin,
  NTag,
  NText,
  useMessage,
  type DataTableColumns,
} from "naive-ui";
import { formatAmount, formatCount, centsToYuan, yuanToCents } from "@ledger/money";
import { matchLabel, pinyinFilter } from "@ledger/utils/pinyin-filter";
import { toLocalDateISO, todayStr } from "@ledger/utils/date";
import type {
  ItemDailyCost,
  ItemDisposeInput,
  ItemInput,
  ItemWithDailyCost,
  Transaction,
} from "@ledger/types";
import { api } from "@ledger/api";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import AppPopconfirm from "@ledger/ui-kit/AppPopconfirm.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import MobileRowActions, { type MobileRowAction } from "@/components/MobileRowActions.vue";
import InfoTip from "@/components/InfoTip.vue";
import { useModalIntent } from "@ledger/modal-intent";
import { createLatestWins } from "@ledger/latest-wins";
import { useFieldErrors } from "@ledger/field-errors";
import { amountExpressionBackfill, judgeAmountText } from "@ledger/utils/field-error";
import { useAppDialog } from "@/composables/useAppDialog";
import { useHOverflowFade } from "@/composables/useHOverflowFade";
import { H_OVERFLOW_HOST_CLASS } from "@/components/h-scroll-hint.css.ts";
import { useFocusParam } from "@/composables/useFocusParam";
import { useWindowTier } from "@ledger/window-tier";
import { useInputMode } from "@/composables/useInputMode";
import { withInfoTipTitle } from "@/components/info-tip-title";
import { sumFixedColumnWidths } from "@ledger/utils/table";
import { useAppStore } from "@/stores/app";
import { useReferenceStore } from "@/stores/reference";
import { useItemsStore } from "@/item/items";
import { t } from "@ledger/i18n";

const app = useAppStore();
const reference = useReferenceStore();

const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");
const inputMode = useInputMode();
const useCompactActions = computed(() => inputMode.value === "touch" || isMobileTier.value);
const itemsStore = useItemsStore();
const message = useMessage();
const router = useRouter();
const route = useRoute();

const baseCurrencyCode = ref<string>(app.defaultCurrency);
const hasItems = computed(() => itemsStore.items.length > 0);
const createHintText = computed(() =>
  inputMode.value === "touch" ? t("items.createHintTouch") : t("items.createHint"),
);

function goTransactions() {
  router.push({ name: "transactions" });
}

function goLinkedTx(txId: string) {
  void router.push({ name: "transactions", query: { focus: txId } });
}

const itemSearchTerm = ref("");
const itemStatusFilter = ref<"all" | "in_use" | "disposed">("all");
const statusCounts = computed(() => {
  let inUse = 0;
  let disposed = 0;
  for (const item of itemsStore.items) {
    if (item.status === "in_use") inUse += 1;
    else disposed += 1;
  }
  return { all: itemsStore.items.length, in_use: inUse, disposed };
});

const displayedItems = computed(() => {
  const term = itemSearchTerm.value.trim();
  return itemsStore.items.filter((it) => {
    if (itemStatusFilter.value === "in_use" && it.status !== "in_use") return false;
    if (itemStatusFilter.value === "disposed" && it.status !== "disposed") return false;
    return !term || matchLabel(term, it.name);
  });
});

const EXPENSE_TX_FETCH_SIZE = 100;
const EXPENSE_TX_SEARCH_SIZE = 50;
const LINK_TX_SEARCH_DEBOUNCE_MS = 250;
const expenseTxs = ref<Transaction[]>([]);
const linkTxSearchLoading = ref(false);
const linkTxSearchResults = ref<Transaction[] | null>(null);
const linkTxSearchWins = createLatestWins();
let linkTxSearchTimer: ReturnType<typeof setTimeout> | null = null;
const editLinkTxId = ref<string | null>(null);
const editOrigLink = ref<string | null>(null);

function txLabel(t: Transaction): string {
  return `${t.date} · ${formatAmount(t.amount_cents, reference.getCurrency(t.currency_code))}${t.note ? ` · ${t.note}` : ""}`;
}

const editingItemId = ref<string | null>(null);
const linkedTxLoading = ref(false);
const linkedLoadWins = createLatestWins();

function mergeExpenseTxs(incoming: Transaction[]) {
  if (!incoming.length) return;
  const byId = new Map(expenseTxs.value.map((t) => [t.id, t]));
  for (const tx of incoming) {
    if (tx.kind === "expense" && !tx.is_deleted) {
      byId.set(tx.id, tx);
    }
  }
  expenseTxs.value = Array.from(byId.values());
}

const linkTxOptions = computed(() => {
  const boundByOther = new Set(
    itemsStore.items
      .filter((it) => it.id !== editingItemId.value && it.purchase_transaction_id)
      .map((it) => it.purchase_transaction_id as string),
  );
  const pool = linkTxSearchResults.value ?? expenseTxs.value;
  const seen = new Set<string>();
  const ordered: Transaction[] = [];
  const selected = findLinkedTx(editLinkTxId.value);
  if (selected) {
    ordered.push(selected);
    seen.add(selected.id);
  }
  for (const tx of pool) {
    if (seen.has(tx.id) || boundByOther.has(tx.id)) continue;
    ordered.push(tx);
    seen.add(tx.id);
  }
  return ordered.map((t) => ({
    label: txLabel(t),
    value: t.id,
  }));
});

function clearLinkTxSearch() {
  if (linkTxSearchTimer !== null) {
    clearTimeout(linkTxSearchTimer);
    linkTxSearchTimer = null;
  }
  linkTxSearchWins.invalidate();
  linkTxSearchResults.value = null;
  linkTxSearchLoading.value = false;
}

function onLinkTxSearch(query: string) {
  if (linkTxSearchTimer !== null) {
    clearTimeout(linkTxSearchTimer);
    linkTxSearchTimer = null;
  }
  const trimmed = query.trim();
  if (!trimmed) {
    linkTxSearchWins.invalidate();
    linkTxSearchResults.value = null;
    linkTxSearchLoading.value = false;
    return;
  }
  const myToken = linkTxSearchWins.begin();
  linkTxSearchLoading.value = true;
  linkTxSearchTimer = setTimeout(async () => {
    linkTxSearchTimer = null;
    const localHits = expenseTxs.value.filter((tx) =>
      pinyinFilter(trimmed, { label: txLabel(tx), value: tx.id }),
    );
    try {
      const res = await api.searchTransactions(trimmed, 1, EXPENSE_TX_SEARCH_SIZE);
      if (myToken.isStale()) return;
      const remoteExpense = res.items.filter((tx) => tx.kind === "expense" && !tx.is_deleted);
      mergeExpenseTxs(remoteExpense);
      const merged = new Map<string, Transaction>();
      for (const tx of remoteExpense) merged.set(tx.id, tx);
      for (const tx of localHits) merged.set(tx.id, tx);
      linkTxSearchResults.value = Array.from(merged.values());
    } catch {
      if (myToken.isStale()) return;
      linkTxSearchResults.value = localHits;
    } finally {
      if (!myToken.isStale()) linkTxSearchLoading.value = false;
    }
  }, LINK_TX_SEARCH_DEBOUNCE_MS);
}

function findLinkedTx(txId: string | null): Transaction | undefined {
  return expenseTxs.value.find((t) => t.id === txId);
}

async function ensureLinkedTxLoaded(txId: string | null) {
  if (!txId || findLinkedTx(txId)) return;
  try {
    const found = await api.getTransaction(txId);
    if (found.kind === "expense" && !found.is_deleted) {
      expenseTxs.value = [found, ...expenseTxs.value.filter((t) => t.id !== txId)];
    }
  } catch {
    return;
  }
}

function applyLinkedTxToEdit(txId: string | null) {
  const tx = findLinkedTx(txId);
  if (!tx) return;
  editPurchaseDate.value = tx.date;
  editCostYuan.value = String(
    centsToYuan(tx.amount_cents, reference.getCurrency(tx.currency_code)),
  );
}

const editRelinking = computed(() => editLinkTxId.value !== editOrigLink.value);

const editDisplayCurrencyCode = computed(() => {
  if (editRelinking.value) {
    const tx = findLinkedTx(editLinkTxId.value);
    if (tx) return tx.currency_code;
  }
  return editIntent.value?.row.currency_code ?? baseCurrencyCode.value;
});

interface ItemEditIntent {
  row: ItemWithDailyCost;
}

const {
  intent: editIntent,
  seq: editSeq,
  open: openEditIntent,
  close: closeEdit,
} = useModalIntent<ItemEditIntent>();

const editName = ref("");
const editPurchaseDate = ref("");
const editCostYuan = ref("");
const editNote = ref("");

const editCostErrors = useFieldErrors({
  cost: { text: editCostYuan, judge: judgeAmountText },
});

function markEditCostBlurred() {
  const backfilled = amountExpressionBackfill(editCostYuan.value);
  if (backfilled !== null) editCostYuan.value = backfilled;
  editCostErrors.fields.cost.markBlurred();
}

async function loadLinkedTxInBackground(txId: string | null) {
  if (!txId) return;
  const token = linkedLoadWins.begin();
  linkedTxLoading.value = true;
  try {
    await ensureLinkedTxLoaded(txId);
  } finally {
    if (!token.isStale()) linkedTxLoading.value = false;
  }
}

const editCurrencyChanged = computed(
  () =>
    editIntent.value !== null &&
    editDisplayCurrencyCode.value !== editIntent.value.row.currency_code,
);

function openEdit(row: ItemWithDailyCost) {
  clearLinkTxSearch();
  editName.value = row.name;
  editPurchaseDate.value = row.purchase_date;
  editCostYuan.value = String(
    centsToYuan(row.total_cost_cents, reference.getCurrency(row.currency_code)),
  );
  editNote.value = row.note ?? "";
  editLinkTxId.value = row.purchase_transaction_id;
  editOrigLink.value = row.purchase_transaction_id;
  editingItemId.value = row.id;
  editCostErrors.reset();
  editSnapshot.value = editFieldsSnapshot();
  openEditIntent({ row });
  void loadLinkedTxInBackground(row.purchase_transaction_id);
}

const savingEdit = ref(false);

async function saveEdit() {
  if (savingEdit.value) return;
  if (!editIntent.value) return;
  if (!editName.value.trim()) {
    message.warning(t("items.msg.nameRequired"));
    return;
  }
  if (!editPurchaseDate.value) {
    message.warning(t("items.msg.dateRequired"));
    return;
  }
  markEditCostBlurred();
  editCostErrors.markSaveAttempted();
  const costAmount = editCostErrors.fields.cost.value.value;
  if (editCostErrors.fields.cost.error.value || costAmount === null) return;
  const costCents = yuanToCents(costAmount, reference.getCurrency(editDisplayCurrencyCode.value));
  if (costCents === null || costCents <= 0) {
    message.warning(t("items.msg.costInvalid"));
    return;
  }
  const input: ItemInput = {
    name: editName.value.trim(),
    purchase_date: editPurchaseDate.value,
    total_cost_cents: costCents,
    currency_code: editDisplayCurrencyCode.value,
    note: editNote.value.trim() || null,
    purchase_transaction_id: editLinkTxId.value,
  };
  savingEdit.value = true;
  try {
    await itemsStore.update(editIntent.value.row.id, input);
    message.success(t("items.msg.saved"));
    closeEdit();
    clearLinkTxSearch();
  } catch (e) {
    message.error(t("items.msg.saveFailed", { msg: errorMessage(e) }));
  } finally {
    savingEdit.value = false;
  }
}

const detailId = ref<string | null>(null);
const detail = computed<ItemWithDailyCost | null>(() => {
  if (detailId.value === null) return null;
  return itemsStore.items.find((item) => item.id === detailId.value) ?? null;
});

const detailRefDate = ref<string | null>(null);
const detailCost = ref<ItemDailyCost | null>(null);

const detailCostView = computed(() => ({
  days: detailCost.value?.used_days ?? detail.value?.used_days ?? 0,
  numeratorCents: detailCost.value?.numerator_cents ?? detail.value?.numerator_cents ?? 0,
  perDayCents: detailCost.value?.per_day_cents ?? detail.value?.per_day_cents ?? 0,
}));

const detailWins = createLatestWins();
const detailRecalcLoading = ref(false);

async function recalcDetail(date: string | null) {
  if (!detail.value) return;
  const previous = detailRefDate.value;
  detailRefDate.value = date;
  const token = detailWins.begin();
  detailRecalcLoading.value = true;
  try {
    const result = await api.calculateItemCost(detail.value.id, date);
    if (token.isStale()) return;
    detailCost.value = result;
  } catch (e) {
    if (token.isStale()) return;
    detailRefDate.value = previous;
    message.error(t("items.msg.recalcFailed", { msg: errorMessage(e) }));
  } finally {
    if (!token.isStale()) detailRecalcLoading.value = false;
  }
}

function openDetail(row: ItemWithDailyCost) {
  detailWins.invalidate();
  detailRecalcLoading.value = false;
  detailId.value = row.id;
  detailRefDate.value = null;
  detailCost.value = null;
  void loadLinkedTxInBackground(row.purchase_transaction_id);
}

function closeDetail() {
  detailWins.invalidate();
  detailRecalcLoading.value = false;
  detailId.value = null;
}

watch(detail, (current) => {
  if (detailId.value !== null && current === null) {
    closeDetail();
  }
});

function isDetailRefDateDisabled(timestamp: number): boolean {
  const purchaseDate = detail.value?.purchase_date;
  if (!purchaseDate) return false;
  return toLocalDateISO(timestamp) < purchaseDate;
}

const detailLinkedTx = computed(() => {
  const txId = detail.value?.purchase_transaction_id ?? null;
  return txId ? findLinkedTx(txId) : undefined;
});

const detailLinkedTxLabel = computed(() => {
  const txId = detail.value?.purchase_transaction_id ?? null;
  if (!txId) return "—";
  const tx = findLinkedTx(txId);
  return tx ? txLabel(tx) : t("items.detail.linkedYes");
});

function detailAmount(cents: number): string {
  return detail.value ? formatAmount(cents, reference.getCurrency(detail.value.currency_code)) : "";
}

const disposing = ref<ItemWithDailyCost | null>(null);
const disposeDate = ref("");
const disposeResidualYuan = ref("");

const disposeResidualErrors = useFieldErrors({
  residual: {
    text: disposeResidualYuan,
    judge: (text) => (text.trim() === "" ? { kind: "ok", yuan: 0 } : judgeAmountText(text)),
  },
});

function markDisposeResidualBlurred() {
  const backfilled = amountExpressionBackfill(disposeResidualYuan.value);
  if (backfilled !== null) disposeResidualYuan.value = backfilled;
  disposeResidualErrors.fields.residual.markBlurred();
}

const dialog = useAppDialog();
const editSnapshot = ref("");

function editFieldsSnapshot(): string {
  return JSON.stringify([
    editName.value,
    editPurchaseDate.value,
    editCostYuan.value,
    editLinkTxId.value,
    editNote.value,
  ]);
}

const editIsDirty = computed(
  () =>
    editIntent.value !== null &&
    !savingEdit.value &&
    Boolean(editSnapshot.value) &&
    editFieldsSnapshot() !== editSnapshot.value,
);

function confirmDiscardEdit(): Promise<boolean> {
  return new Promise((resolve) => {
    dialog.warning({
      title: t("common.systemBack.dirtyTitle"),
      content: t("common.systemBack.dirtyContent"),
      positiveText: t("common.systemBack.dirtyConfirm"),
      negativeText: t("common.systemBack.dirtyCancel"),
      maskClosable: false,
      onPositiveClick: () => resolve(true),
      onNegativeClick: () => resolve(false),
      onClose: () => resolve(false),
    });
  });
}

async function cancelEdit() {
  if (editIsDirty.value && !(await confirmDiscardEdit())) return;
  closeEdit();
}

const disposeSnapshot = ref("");

function disposeFieldsSnapshot(): string {
  return JSON.stringify([disposeDate.value, disposeResidualYuan.value]);
}

const disposeIsDirty = computed(
  () =>
    disposing.value !== null &&
    Boolean(disposeSnapshot.value) &&
    disposeFieldsSnapshot() !== disposeSnapshot.value,
);

function confirmDiscardDispose(): Promise<boolean> {
  return new Promise((resolve) => {
    dialog.warning({
      title: t("common.systemBack.dirtyTitle"),
      content: t("common.systemBack.dirtyContent"),
      positiveText: t("common.systemBack.dirtyConfirm"),
      negativeText: t("common.systemBack.dirtyCancel"),
      maskClosable: false,
      onPositiveClick: () => resolve(true),
      onNegativeClick: () => resolve(false),
      onClose: () => resolve(false),
    });
  });
}

async function cancelDispose() {
  if (disposeIsDirty.value && !(await confirmDiscardDispose())) return;
  closeDispose();
}

function isDisposeDateDisabled(timestamp: number): boolean {
  const picked = toLocalDateISO(timestamp);
  if (picked > todayStr()) return true;
  const purchaseDate = disposing.value?.purchase_date;
  return Boolean(purchaseDate && picked < purchaseDate);
}

function openDispose(row: ItemWithDailyCost) {
  disposing.value = row;
  disposeDate.value = row.disposal_date ?? todayStr();
  disposeResidualYuan.value =
    row.residual_value_cents != null
      ? String(centsToYuan(row.residual_value_cents, reference.getCurrency(row.currency_code)))
      : "";
  disposeResidualErrors.reset();
  disposeSnapshot.value = disposeFieldsSnapshot();
}

function closeDispose() {
  disposing.value = null;
}

const disposeSaving = ref(false);

async function confirmDispose() {
  if (disposeSaving.value) return;
  if (!disposing.value) return;
  if (!disposeDate.value) {
    message.warning(t("items.msg.disposeDateRequired"));
    return;
  }
  markDisposeResidualBlurred();
  disposeResidualErrors.markSaveAttempted();
  let residualCents: number | null = null;
  if (disposeResidualYuan.value.trim()) {
    if (disposeResidualErrors.fields.residual.error.value) return;
    const amount = disposeResidualErrors.fields.residual.value.value;
    if (amount === null || amount < 0) {
      message.warning(t("items.msg.residualInvalid"));
      return;
    }
    const cents = yuanToCents(amount, reference.getCurrency(disposing.value.currency_code));
    if (cents === null || cents < 0) {
      message.warning(t("items.msg.residualInvalid"));
      return;
    }
    residualCents = cents;
  }
  const input: ItemDisposeInput = {
    disposal_date: disposeDate.value,
    residual_value_cents: residualCents,
  };
  disposeSaving.value = true;
  try {
    await itemsStore.dispose(disposing.value.id, input);
    message.success(
      disposing.value.status === "in_use" ? t("items.msg.disposed") : t("items.msg.disposeUpdated"),
    );
    closeDispose();
  } catch (e) {
    message.error(t("items.msg.disposeFailed", { msg: errorMessage(e) }));
  } finally {
    disposeSaving.value = false;
  }
}

const deletingId = ref<string | null>(null);
const deleteWins = createLatestWins();

async function removeItem(id: string) {
  if (deletingId.value === id) return;
  const myToken = deleteWins.begin();
  deletingId.value = id;
  try {
    await itemsStore.remove(id);
    if (!myToken.isStale()) message.success(t("items.msg.deleted"));
  } catch (e) {
    if (!myToken.isStale()) {
      message.error(t("items.msg.deleteFailed", { msg: errorMessage(e) }));
    }
  } finally {
    if (!myToken.isStale()) {
      deletingId.value = null;
    }
  }
}

const highlightedItemId = ref<string | null>(null);

const tableRef = ref<{ $el?: HTMLElement } | null>(null);
const { setHost: tableFadeTarget, fadeClass: tableFadeClass } = useHOverflowFade();

function setTableRef(el: unknown) {
  tableRef.value = el as { $el?: HTMLElement } | null;
  tableFadeTarget(el);
}

const focusParam = useFocusParam({
  query: () => route.query,
  onFocus: (itemId) => {
    highlightedItemId.value = itemId;
  },
});

function rowProps(row: ItemWithDailyCost): Record<string, unknown> {
  return {
    "data-item-id": row.id,
    class: row.id === highlightedItemId.value ? "item-row-focus" : undefined,
  };
}

async function scrollToHighlighted(): Promise<void> {
  if (!highlightedItemId.value) return;
  for (let hop = 0; hop < 5; hop += 1) {
    await nextTick();
    const root = tableRef.value?.$el as HTMLElement | undefined;
    const anchor = root
      ? Array.from(root.querySelectorAll<HTMLElement>("[data-item-id]")).find(
          (el) => el.dataset.itemId === highlightedItemId.value,
        )
      : undefined;
    if (anchor) {
      anchor.scrollIntoView({ block: "center" });
      return;
    }
  }
}

function rowActions(row: ItemWithDailyCost): MobileRowAction[] {
  return [
    {
      key: "detail",
      label: t("items.rowActions.detail"),
      run: () => openDetail(row),
    },
    {
      key: "edit",
      label: t("items.rowActions.edit"),
      run: () => openEdit(row),
    },
    {
      key: "dispose",
      label:
        row.status === "in_use" ? t("items.rowActions.dispose") : t("items.rowActions.disposeInfo"),
      run: () => openDispose(row),
    },
    {
      key: "delete",
      label: t("items.rowActions.delete"),
      danger: true,
      disabled: deletingId.value === row.id,
      confirm: t("items.deleteConfirm"),
      run: () => {
        void removeItem(row.id);
      },
    },
  ];
}

const columns = computed<DataTableColumns<ItemWithDailyCost>>(() => [
  { title: () => t("items.columns.name"), key: "name", minWidth: 160, ellipsis: { tooltip: true } },
  {
    title: () => t("items.columns.purchaseDate"),
    key: "purchase_date",
    width: 110,
    sorter: (a, b) => a.purchase_date.localeCompare(b.purchase_date),
  },
  {
    title: () => t("items.columns.status"),
    key: "status",
    width: 130,
    render: (row) =>
      h(
        NTag,
        { size: "small", type: row.status === "in_use" ? "success" : "default", bordered: false },
        () =>
          row.status === "in_use"
            ? t("items.status.inUse")
            : t("items.status.disposedOn", { date: row.disposal_date ?? "" }),
      ),
  },
  {
    title: () => t("items.columns.totalCost"),
    key: "total_cost_cents",
    width: 120,
    align: "right",
    className: "tabular-nums",
    sorter: (a, b) => a.total_cost_cents - b.total_cost_cents,
    render: (row) => formatAmount(row.total_cost_cents, reference.getCurrency(row.currency_code)),
  },
  {
    title: () => t("items.columns.usedDays"),
    key: "used_days",
    width: 90,
    align: "right",
    className: "tabular-nums",
    sorter: (a, b) => a.used_days - b.used_days,
    render: (row) => formatCount(row.used_days),
  },
  {
    title: () =>
      withInfoTipTitle(t("items.columns.perDayCost"), {
        text: t("items.columns.perDayCostTip"),
        ariaLabel: t("items.columns.perDayCostTipAria"),
        testId: "item-per-day-cost",
      }),
    key: "per_day_cents",
    width: 120,
    align: "right",
    className: "tabular-nums",
    sorter: (a, b) => a.per_day_cents - b.per_day_cents,
    render: (row) => formatAmount(row.per_day_cents, reference.getCurrency(row.currency_code)),
  },
  useCompactActions.value
    ? {
        title: () => t("items.columns.actions"),
        key: "actions",
        width: 64,
        fixed: "right",
        render: (row) =>
          h(MobileRowActions, {
            actions: rowActions(row),
            rowId: row.id,
            ariaLabel: t("items.columns.actions"),
          }),
      }
    : {
        title: () => t("items.columns.actions"),
        key: "actions",
        width: 220,
        render: (row) =>
          h(NSpace, { size: 4, wrap: false }, () => [
            h(NButton, { size: "tiny", onClick: () => openDetail(row) }, () =>
              t("items.rowActions.detail"),
            ),
            h(NButton, { size: "tiny", onClick: () => openEdit(row) }, () =>
              t("items.rowActions.edit"),
            ),
            h(NButton, { size: "tiny", onClick: () => openDispose(row) }, () =>
              row.status === "in_use"
                ? t("items.rowActions.dispose")
                : t("items.rowActions.disposeInfo"),
            ),
            h(
              AppPopconfirm,
              { onPositiveClick: () => removeItem(row.id) },
              {
                default: () => t("items.deleteConfirm"),
                trigger: () =>
                  h(
                    NButton,
                    {
                      size: "tiny",
                      type: "error",
                      quaternary: true,
                      loading: deletingId.value === row.id,
                      disabled: deletingId.value === row.id,
                    },
                    () => t("items.rowActions.delete"),
                  ),
              },
            ),
          ]),
      },
]);

const tableScrollX = computed(() => sumFixedColumnWidths(columns.value));

const auxError = ref<string | null>(null);

const errorMessages = computed(() => {
  const list: string[] = [];
  if (itemsStore.status === "error" && itemsStore.error) {
    list.push(t("items.error.listPrefix", { msg: itemsStore.error }));
  }
  if (auxError.value) {
    list.push(t("items.error.auxPrefix", { msg: auxError.value }));
  }
  return list;
});

async function reloadList() {
  try {
    await itemsStore.refresh();
  } catch {
    return;
  }
  await scrollToHighlighted();
}

async function loadAux() {
  const [txResult, currencyResult] = await Promise.allSettled([
    api.listTransactions({ kinds: ["expense"], limit: EXPENSE_TX_FETCH_SIZE }),
    api.getBaseCurrency(),
  ]);
  if (txResult.status === "fulfilled") expenseTxs.value = txResult.value.items;
  if (currencyResult.status === "fulfilled") baseCurrencyCode.value = currencyResult.value.code;
  const failures = [txResult, currencyResult]
    .filter((r) => r.status === "rejected")
    .map((r) => errorMessage((r as PromiseRejectedResult).reason));
  auxError.value = failures.length > 0 ? failures.join("；") : null;
}

async function reloadAll() {
  await reloadList();
  await loadAux();
}

onMounted(() => {
  focusParam.consume();
  void reloadList();
  void loadAux();
});
</script>

<template>
  <div class="viewport-table-view viewport-gap-16">
    <!-- 创建唯一入口提示（issue #207）：本页不提供手动新增，物品只能经交易右键「加入物品」创建 -->
    <NAlert
      v-if="itemsStore.status === 'ready' && !hasItems"
      type="info"
      :show-icon="true"
      data-testid="item-create-hint"
    >
      <div class="create-hint-body">
        <span>{{ createHintText }}</span>
        <NButton
          size="tiny"
          type="primary"
          secondary
          data-testid="item-go-transactions"
          @click="goTransactions"
        >
          {{ t("items.goTransactions") }}
        </NButton>
      </div>
    </NAlert>

    <NCard :title="t('items.listTitle')" size="small" class="viewport-table-card">
      <NSpace align="center" :size="12" style="margin-bottom: 12px">
        <NInput
          v-model:value="itemSearchTerm"
          clearable
          :placeholder="t('items.searchPlaceholder')"
          style="width: 240px"
          data-testid="item-search"
        />
        <NRadioGroup
          v-model:value="itemStatusFilter"
          size="small"
          name="item-status-filter"
          :aria-label="t('items.statusFilterAria')"
          data-testid="item-status-filter"
        >
          <NRadioButton value="all"
            >{{ t("items.statusFilter.all") }} {{ statusCounts.all }}</NRadioButton
          >
          <NRadioButton value="in_use"
            >{{ t("items.statusFilter.inUse") }} {{ statusCounts.in_use }}</NRadioButton
          >
          <NRadioButton value="disposed"
            >{{ t("items.statusFilter.disposed") }} {{ statusCounts.disposed }}</NRadioButton
          >
        </NRadioGroup>
        <NSpace v-if="hasItems" align="center" :size="4" :wrap="false">
          <NButton
            size="small"
            type="primary"
            secondary
            data-testid="item-go-transactions"
            @click="goTransactions"
          >
            {{ t("items.goTransactions") }}
          </NButton>
          <InfoTip
            :text="createHintText"
            :aria-label="t('items.createHintTipAria')"
            test-id="item-create-hint-tip"
          />
        </NSpace>
      </NSpace>
      <NAlert
        v-if="errorMessages.length > 0"
        type="warning"
        data-testid="items-error-alert"
        :bordered="false"
        style="margin-bottom: 12px"
      >
        <NSpace align="center" :size="8">
          <span v-for="(msg, idx) in errorMessages" :key="idx">{{ msg }}</span>
          <NButton
            size="tiny"
            quaternary
            type="warning"
            data-testid="items-retry"
            @click="reloadAll"
          >
            {{ t("common.retry") }}
          </NButton>
        </NSpace>
      </NAlert>
      <NDataTable
        :ref="setTableRef"
        :class="[H_OVERFLOW_HOST_CLASS, tableFadeClass]"
        :columns="columns"
        :data="displayedItems"
        :loading="itemsStore.status === 'loading'"
        :row-props="rowProps"
        :bordered="false"
        size="small"
        :flex-height="!isMobileTier"
        :scroll-x="tableScrollX"
      >
        <template #empty>
          <span
            v-if="itemsStore.status === 'ready' && itemsStore.items.length === 0"
            data-testid="item-empty-guide"
          >
            {{ inputMode === "touch" ? t("items.emptyGuideTouch") : t("items.emptyGuide") }}
          </span>
        </template>
      </NDataTable>
    </NCard>

    <!-- 编辑弹窗（issue #117）：未换关币种沿用行内币种不可改，换关后跟随新交易币种。
         显示由「意图非空」派生（无独立 show 布尔），关闭（✕ / ESC / 取消 / 提交成功）
         统一经工厂清回 null 终态；序号作表单 key 强制重建（ADR-0072）。 -->
    <AppModal
      :show="editIntent !== null"
      preset="card"
      :title="t('items.edit.title')"
      card-size="sm"
      data-testid="item-edit-modal"
      :is-dirty="editIsDirty"
      :on-confirm-discard="confirmDiscardEdit"
      @update:show="(v: boolean) => (v || savingEdit ? undefined : closeEdit())"
    >
      <NForm
        v-if="editIntent"
        :key="editSeq"
        label-placement="left"
        :label-width="isMobileTier ? undefined : 'auto'"
        :show-feedback="false"
        size="small"
      >
        <!-- 行距节奏容器：NFormItem 默认零行距，表单项与按钮行同包（ADR-0079 决策 4 / issue #804） -->
        <NSpace vertical :size="12">
          <NFormItem :label="t('items.edit.label.name')">
            <NInput
              v-model:value="editName"
              :placeholder="t('items.edit.placeholder.name')"
              autofocus
              @keyup.enter="saveEdit"
            />
          </NFormItem>
          <NFormItem :label="t('items.edit.label.purchaseDate')">
            <AppDatePicker
              v-model:formatted-value="editPurchaseDate"
              :disabled="editRelinking"
              type="date"
              value-format="yyyy-MM-dd"
              style="width: 160px"
            />
          </NFormItem>
          <NFormItem :label="t('items.edit.label.totalCost')">
            <NInput
              v-model:value="editCostYuan"
              :status="editCostErrors.fields.cost.error.value ? 'error' : undefined"
              :input-props="{ inputmode: 'decimal' }"
              :disabled="editRelinking"
              :placeholder="t('items.edit.placeholder.totalCost')"
              style="width: 160px"
              @blur="markEditCostBlurred"
              @keyup.enter="saveEdit"
            />
          </NFormItem>
          <NFormItem :label="t('items.edit.label.linkedTx')">
            <PinyinSelect
              v-model:value="editLinkTxId"
              remote
              :loading="linkedTxLoading || linkTxSearchLoading"
              :options="linkTxOptions"
              :placeholder="t('items.edit.placeholder.linkedTx')"
              @search="onLinkTxSearch"
              @update:value="applyLinkedTxToEdit"
            />
          </NFormItem>
          <NText v-if="editRelinking" depth="3" class="form-hint">
            {{ t("items.edit.relinkHint") }}
          </NText>
          <NFormItem :label="t('items.edit.label.currency')">
            <span data-testid="item-edit-currency">
              {{ editDisplayCurrencyCode
              }}<template v-if="editCurrencyChanged">{{
                t("items.edit.currencyFollowRelink", {
                  code: editDisplayCurrencyCode,
                  from: editIntent?.row.currency_code ?? editDisplayCurrencyCode,
                })
              }}</template
              ><template v-else-if="!editRelinking">{{ t("items.edit.currencyFixed") }}</template>
            </span>
          </NFormItem>
          <NFormItem :label="t('items.edit.label.note')">
            <NInput
              v-model:value="editNote"
              :placeholder="t('items.edit.placeholder.note')"
              @keyup.enter="saveEdit"
            />
          </NFormItem>
          <NSpace justify="end">
            <NButton :disabled="savingEdit" @click="cancelEdit">{{
              t("items.rowActions.cancel")
            }}</NButton>
            <NButton type="primary" :loading="savingEdit" :disabled="savingEdit" @click="saveEdit">
              {{ t("items.rowActions.save") }}
            </NButton>
          </NSpace>
        </NSpace>
      </NForm>
    </AppModal>

    <!-- 处置弹窗（issue #120）：处置日期必填，残值可选；已处置物品可修正处置信息 -->
    <AppModal
      :show="disposing !== null"
      preset="card"
      :title="
        disposing?.status === 'in_use'
          ? t('items.dispose.titleInUse')
          : t('items.dispose.titleInfo')
      "
      card-size="sm"
      data-testid="item-dispose-modal"
      :is-dirty="disposeIsDirty"
      :on-confirm-discard="confirmDiscardDispose"
      @update:show="(v: boolean) => (v ? undefined : closeDispose())"
    >
      <NForm
        v-if="disposing"
        label-placement="left"
        :label-width="isMobileTier ? undefined : 'auto'"
        :show-feedback="false"
        size="small"
      >
        <!-- 行距节奏容器：NFormItem 默认零行距，表单项与按钮行同包（ADR-0079 决策 4 / issue #804） -->
        <NSpace vertical :size="12">
          <NFormItem :label="t('items.dispose.label.item')">
            <span>{{ disposing.name }}</span>
          </NFormItem>
          <NFormItem :label="t('items.dispose.label.date')">
            <AppDatePicker
              v-model:formatted-value="disposeDate"
              :is-date-disabled="isDisposeDateDisabled"
              type="date"
              value-format="yyyy-MM-dd"
              style="width: 160px"
            />
          </NFormItem>
          <NFormItem :label="t('items.dispose.label.residual')">
            <NInput
              v-model:value="disposeResidualYuan"
              :status="disposeResidualErrors.fields.residual.error.value ? 'error' : undefined"
              :input-props="{ inputmode: 'decimal' }"
              :placeholder="t('items.dispose.residualPlaceholder')"
              style="width: 160px"
              autofocus
              @blur="markDisposeResidualBlurred"
              @keyup.enter="confirmDispose"
            />
          </NFormItem>
          <NSpace justify="end">
            <NButton :disabled="disposeSaving" @click="cancelDispose">{{
              t("items.rowActions.cancel")
            }}</NButton>
            <NButton
              type="primary"
              :loading="disposeSaving"
              :disabled="disposeSaving"
              data-testid="item-dispose-confirm"
              @click="confirmDispose"
            >
              {{
                disposing.status === "in_use"
                  ? t("items.dispose.confirm")
                  : t("items.rowActions.save")
              }}
            </NButton>
          </NSpace>
        </NSpace>
      </NForm>
    </AppModal>

    <!-- 详情弹窗（issue #117）：展示成本分解 = 分子 ÷ 已用天数 = 每天成本 -->
    <AppModal
      :show="detail !== null"
      preset="card"
      :title="t('items.detail.title')"
      card-size="md"
      data-testid="item-detail-modal"
      @update:show="(v: boolean) => (v ? undefined : closeDetail())"
    >
      <NDescriptions v-if="detail" :column="1" size="small" label-placement="left" bordered>
        <NDescriptionsItem :label="t('items.detail.label.name')">{{
          detail.name
        }}</NDescriptionsItem>
        <NDescriptionsItem :label="t('items.detail.label.status')">
          {{ detail.status === "in_use" ? t("items.status.inUse") : t("items.status.disposed") }}
        </NDescriptionsItem>
        <NDescriptionsItem :label="t('items.detail.label.purchaseDate')">{{
          detail.purchase_date
        }}</NDescriptionsItem>
        <NDescriptionsItem
          v-if="detail.status === 'disposed'"
          :label="t('items.detail.label.disposalDate')"
        >
          {{ detail.disposal_date }}
        </NDescriptionsItem>
        <NDescriptionsItem
          v-if="detail.status === 'disposed'"
          :label="t('items.detail.label.residual')"
        >
          {{
            detail.residual_value_cents != null ? detailAmount(detail.residual_value_cents) : "—"
          }}
        </NDescriptionsItem>
        <NDescriptionsItem :label="t('items.detail.label.totalCost')">
          {{ detailAmount(detail.total_cost_cents)
          }}{{ t("items.currencySuffix", { code: detail.currency_code }) }}
        </NDescriptionsItem>
        <NDescriptionsItem
          v-if="detail.currency_code !== baseCurrencyCode"
          :label="t('items.detail.label.native')"
        >
          {{ formatAmount(detail.cost_native_cents, reference.getCurrency(baseCurrencyCode))
          }}{{ t("items.currencySuffix", { code: baseCurrencyCode }) }}
        </NDescriptionsItem>
        <NDescriptionsItem :label="t('items.detail.label.note')">{{
          detail.note ?? "—"
        }}</NDescriptionsItem>
        <NDescriptionsItem :label="t('items.detail.label.linkedTx')">
          <button
            v-if="detailLinkedTx"
            type="button"
            class="underline-link"
            data-testid="item-detail-linked-tx-link"
            @click="goLinkedTx(detailLinkedTx.id)"
          >
            {{ txLabel(detailLinkedTx) }}
          </button>
          <template v-else>{{ detailLinkedTxLabel }}</template>
          <NSpin
            v-if="linkedTxLoading"
            size="small"
            data-testid="item-detail-linked-loading"
            style="margin-left: 8px"
          />
        </NDescriptionsItem>
        <NDescriptionsItem :label="t('items.detail.label.refDate')">
          <AppDatePicker
            :formatted-value="detailRefDate"
            :disabled="detailRecalcLoading"
            :is-date-disabled="isDetailRefDateDisabled"
            clearable
            type="date"
            value-format="yyyy-MM-dd"
            :placeholder="t('items.detail.refDatePlaceholder')"
            style="width: 160px"
            @update:formatted-value="recalcDetail"
          />
          <NSpin
            v-if="detailRecalcLoading"
            :size="14"
            data-testid="item-detail-recalc-loading"
            style="margin-left: 8px"
          />
        </NDescriptionsItem>
        <NDescriptionsItem :label="t('items.detail.label.usedDays')">
          {{ t("items.detail.usedDays", { n: detailCostView.days }) }}
        </NDescriptionsItem>
        <NDescriptionsItem :label="t('items.detail.label.perDayBreakdown')">
          {{
            t("items.detail.breakdown", {
              cost: detailAmount(detailCostView.numeratorCents),
              days: detailCostView.days,
              perDay: detailAmount(detailCostView.perDayCents),
            })
          }}
        </NDescriptionsItem>
      </NDescriptions>
    </AppModal>
  </div>
</template>

<style>
tr.item-row-focus > td {
  background-color: rgba(245, 158, 11, 0.16);
}
.create-hint-body {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.form-hint {
  display: block;
  font-size: 12px;
  margin: 0;
}
</style>
