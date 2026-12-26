<script setup lang="ts">
import { t } from "@ledger/i18n";
import { toastError } from "@ledger/loadable";
import { errorMessage } from "@ledger/utils/errors";
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  NAlert,
  NDataTable,
  NButton,
  NButtonGroup,
  NCheckbox,
  NIcon,
  NEmpty,
  NSpace,
  NSpin,
  NTooltip,
  useMessage,
  useThemeVars,
  type DataTableColumn,
  type DropdownOption,
} from "naive-ui";
import { ChevronDown, SearchOutline } from "@vicons/ionicons5";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppDangerConfirmModal from "@ledger/ui-kit/AppDangerConfirmModal.vue";
import AppDropdown from "@ledger/ui-kit/AppDropdown.vue";
import AppPopover from "@ledger/ui-kit/AppPopover.vue";
import TransactionCardList from "@/transaction/TransactionCardList.vue";
import TransactionFilterBar from "@/transaction/TransactionFilterBar.vue";
import TransactionPagination from "@/transaction/TransactionPagination.vue";
import TransactionSummaryStrip from "@/transaction/TransactionSummaryStrip.vue";
import CreateFab from "@/components/CreateFab.vue";
import InfoTip from "@/components/InfoTip.vue";
import { useAppDialog } from "@/composables/useAppDialog";
import { useWindowTier } from "@ledger/window-tier";
import TransactionForm from "@/transaction/TransactionForm.vue";
import QuickTimeRange from "@/components/QuickTimeRange.vue";
import RefundForm from "@/transaction/RefundForm.vue";
import AddItemForm from "@/item/AddItemForm.vue";
import ConvertDetail from "@/investment/ConvertDetail.vue";
import SplitDetail from "@/investment/SplitDetail.vue";
import DividendDetail from "@/investment/DividendDetail.vue";
import FundingDetail from "@/transaction/FundingDetail.vue";
import PurchaseDetail from "@/transaction/PurchaseDetail.vue";
import OrderDetail from "@/transaction/OrderDetail.vue";
import DetailBasics from "@/transaction/DetailBasics.vue";
import { useFocusParam } from "@/composables/useFocusParam";
import {
  buildRowMenuOptions,
  supportsRowDetail,
  supportsRowDuplicate,
  supportsRowEdit,
} from "@/transaction/transaction-row-menu";
import { useCreateShortcuts, CREATE_KIND_KEYS } from "@/composables/useCreateShortcuts";
import { useInputMode } from "@/composables/useInputMode";
import { usePaginationShortcuts } from "@/composables/usePaginationShortcuts";
import { useTimePeriodShortcuts, PERIOD_STEP_KEYS } from "@/composables/useTimePeriodShortcuts";
import { useRowContextMenu } from "@ledger/row-context-menu";
import { useTransactionTableCellActions } from "@/transaction/table-cell-actions";
import { accountDrilldownRoute, isInvestmentAccount } from "@/accounts/account-drilldown";
import {
  checkedRowKeysForSelection,
  useBatchDeleteSelection,
} from "@/transaction/useBatchDeleteSelection";
import { fabSafeSpacer } from "./TransactionsView.css.ts";
import { touchTarget } from "@/transaction/transaction-list-chrome.css.ts";
import {
  useTransactionFilter,
  UNCATEGORIZED_ONLY,
  MAIN_LIST_KINDS,
  resolveRequestKinds,
  normalizeKindSelection,
} from "@/transaction/useTransactionFilter";
import { useTransactionListQuery } from "@/transaction/useTransactionListQuery";
import { registerViewReset } from "@/composables/viewResetRegistry";
import { useTransactionModalState } from "@ledger/transaction-modal-state";
import { api } from "@ledger/api";
import { useAppStore } from "@/stores/app";
import { useReferenceStore } from "@/stores/reference";
import { usePinnedAccountOptions } from "@/composables/useFormShared";
import { useItemsStore } from "@/item/items";
import { useTransactionViewPreferencesStore } from "@/transaction/transaction-view-preferences";
import {
  buildTransactionColumns,
  displayAmountText,
  displayRowKey,
  precomputeTransactionDisplayRows,
  purchaseIndexOf,
  purchaseRowClass,
  type PrecomputedTransactionRow,
} from "@/transaction/transaction-columns";
import { sumFixedColumnWidths } from "@ledger/utils/table";
import { availableCreateKinds, isCreateKindAvailable } from "@ledger/utils/create-entry-kinds";
import { isLendingEntryKind } from "@/transaction/lending";
import { type NullableDateRange } from "@ledger/utils/time-period";
import {
  LENDING_CREATE_DIRECTIONS,
  type CreateFormKind,
  type Transaction,
  type TransactionKind,
  type TransactionListFilter,
  type TransactionModalRow,
} from "@ledger/types";

const app = useAppStore();
const reference = useReferenceStore();
const tier = useWindowTier();
const isMobile = computed(() => tier.value === "mobile");
const itemsStore = useItemsStore();
const viewPreferences = useTransactionViewPreferencesStore();
const message = useMessage();
const dialog = useAppDialog();
const route = useRoute();
const router = useRouter();

const {
  filters,
  page,
  pageSize,
  refreshVersion,
  setFilter,
  resetFilters,
  refresh,
  afterRowDelete,
  syncUrlQuery,
} = useTransactionFilter();

registerViewReset(resetFilters);

const {
  intent,
  seq,
  open: openModal,
  close: closeModal,
  updateCreateKind,
} = useTransactionModalState();

const filtersActive = computed(() => Object.values(filters).some((v) => v !== null));

const activeFilterCount = computed(
  () =>
    [
      filters.involvingAccountId !== null,
      filters.merchantId !== null,
      filters.categoryId !== null,
      (filters.kinds?.length ?? 0) > 0,
    ].filter(Boolean).length,
);

const detailIntent = computed(() => (intent.value?.type === "detail" ? intent.value : null));

const createDuplicateRow = computed(() =>
  intent.value?.type === "create" ? (intent.value.duplicateRow ?? null) : null,
);

const createPreset = computed(() =>
  intent.value?.type === "create" ? (intent.value.preset ?? null) : null,
);

const quickRange = computed<NullableDateRange>({
  get: () => ({ from: filters.dateFrom, to: filters.dateTo }),
  set: (range) => setFilter({ dateFrom: range.from, dateTo: range.to }),
});

const accountOptions = usePinnedAccountOptions(
  computed(() => filters.involvingAccountId),
  computed(() => reference.selectableAccountOptions),
);

const merchantOptions = computed(() =>
  [...reference.merchantMap.values()]
    .sort((a, b) => a.name.localeCompare(b.name, "zh"))
    .map((m) => ({ label: m.name, value: m.id })),
);

const kindOptions = computed<Array<{ label: string; value: TransactionKind }>>(() =>
  MAIN_LIST_KINDS.map((value) => ({
    label: t(`transactions.kind.${value}`),
    value,
  })),
);

const kindValue = computed<TransactionKind[] | null>(() => {
  if (!filters.kinds?.length) return null;
  const rank = new Map<TransactionKind, number>(MAIN_LIST_KINDS.map((k, i) => [k, i]));
  return [...filters.kinds].sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
});

const { data, total, summary, loading, load } = useTransactionListQuery({
  buildFilter: () => {
    const filter: TransactionListFilter = {
      page: page.value,
      page_size: pageSize.value,
    };
    if (filters.dateFrom) filter.from = filters.dateFrom;
    if (filters.dateTo) filter.to = filters.dateTo;
    if (filters.involvingAccountId) filter.involving_account_id = filters.involvingAccountId;
    if (filters.merchantId) filter.merchant_id = filters.merchantId;
    if (filters.categoryId === UNCATEGORIZED_ONLY) filter.uncategorized_only = true;
    else if (filters.categoryId) filter.category_id = filters.categoryId;
    filter.kinds = resolveRequestKinds(filters.kinds);
    if (viewPreferences.hideInvestmentRelated) filter.hide_investment_related = true;
    return filter;
  },
  currentPage: () => page.value,
  onClampEmptyPage: () => afterRowDelete(0),
  onLoadError: (msg) => {
    message.error(t("transactions.list.loadFailed", { msg }));
  },
});

watch(
  () => route.query,
  (query) => syncUrlQuery(query),
  { immediate: true },
);

watch(
  refreshVersion,
  () => {
    void load();
  },
  { immediate: true },
);

function createKindLabel(kind: CreateFormKind): string {
  return isLendingEntryKind(kind)
    ? t(`transactions.lending.${kind}`)
    : t(`transactions.kind.${kind}`);
}

const inputMode = useInputMode();

const createKinds = computed(() => availableCreateKinds());
const fabKinds = computed<CreateFormKind[]>(() => [
  ...createKinds.value,
  ...LENDING_CREATE_DIRECTIONS,
]);
const createKindOptions = computed<DropdownOption[]>(() => [
  ...createKinds.value.map((k) => ({
    label:
      inputMode.value === "pointer"
        ? t("transactions.create.kindWithKey", {
            kind: t(`transactions.kind.${k}`),
            key: CREATE_KIND_KEYS[k],
          })
        : t(`transactions.kind.${k}`),
    key: k,
  })),
  { type: "divider", key: "create-lending-divider" },
  ...LENDING_CREATE_DIRECTIONS.map((d) => ({
    label: t(`transactions.lending.${d}`),
    key: d,
  })),
]);

const createTitle = computed(() => {
  const current = intent.value;
  return current?.type === "create"
    ? t("transactions.create.titleWithKind", { kind: createKindLabel(current.kind) })
    : t("transactions.create.title");
});

function openCreate(k: CreateFormKind) {
  void openModal({ type: "create", kind: k });
}

function goSearch() {
  void router.push({ name: "search" });
}

function onCreateKindChange(kind: CreateFormKind) {
  updateCreateKind(kind);
}

useCreateShortcuts(openCreate, isCreateKindAvailable);
function onFormCreated() {
  closeModal();
  refresh();
}

function onAccountFilterChange(id: string | null) {
  setFilter({ involvingAccountId: id });
}

function onMerchantFilterChange(id: string | null) {
  setFilter({ merchantId: id });
}

function onKindFilterChange(values: TransactionKind[] | null) {
  setFilter({ kinds: normalizeKindSelection(values) });
}

const categoryFilterLabel = computed(() => {
  if (filters.categoryId === null) return null;
  if (filters.categoryId === UNCATEGORIZED_ONLY) return t("transactions.filter.uncategorized");
  return reference.categoryPath(filters.categoryId) || filters.categoryId;
});

function clearCategoryFilter() {
  setFilter({ categoryId: null });
}

const investmentDrilldownAccount = computed(() => {
  if (!viewPreferences.hideInvestmentRelated || !filters.involvingAccountId) return null;
  const account = reference.accountMap.get(filters.involvingAccountId);
  return account !== undefined && isInvestmentAccount(account) ? account : null;
});

function goInvestmentDetail() {
  if (!investmentDrilldownAccount.value) return;
  void router.push(accountDrilldownRoute(investmentDrilldownAccount.value));
}

function onHideInvestmentChange(value: boolean) {
  viewPreferences.setHideInvestmentRelated(value);
  refresh();
}

function onColumnVisibleChange(key: string, visible: boolean) {
  viewPreferences.setColumnHidden(key, !visible);
}

function deleteRowInfo(row: Transaction) {
  return {
    date: row.date,
    amount: displayAmountText(reference, row),
    category: row.category_id ? reference.categoryPath(row.category_id) || "-" : "-",
  };
}

async function remove(row: Transaction) {
  try {
    await api.deleteTransaction(row.id);
    message.success(t("transactions.list.deletedWithInfo", deleteRowInfo(row)));
    afterRowDelete(data.value.length - 1);
  } catch (e) {
    message.error(t("transactions.list.deleteFailed", { msg: errorMessage(e) }));
  }
}

function confirmDelete(row: Transaction) {
  dialog.warning({
    title: t("transactions.deleteDialog.title"),
    content: t("transactions.deleteDialog.contentWithInfo", deleteRowInfo(row)),
    positiveText: t("transactions.deleteDialog.confirm"),
    negativeText: t("transactions.deleteDialog.cancel"),
    maskClosable: false,
    onPositiveClick: () => remove(row),
  });
}

const batch = useBatchDeleteSelection({
  deleteTransactions: (ids) => api.deleteTransactions(ids),
  onSuccess: (ids) => {
    message.success(t("transactions.batchDelete.deleted", { n: ids.length }));
    const deleted = new Set(ids);
    const remaining = data.value.filter((row) => !deleted.has(row.id)).length;
    afterRowDelete(remaining);
  },
  onError: (e) => {
    toastError(t("transactions.batchDelete.deleteFailed", { msg: errorMessage(e) }));
  },
});
const batchMode = batch.selectMode;
const batchSelectedCount = batch.selectedCount;
const batchConfirmOpen = batch.confirmOpen;
const batchSubmitting = batch.submitting;

function openRefundFromRow(row: Transaction) {
  void openModal({ type: "refund", row });
}

function onRefundCreated() {
  closeModal();
  refresh();
}

function openEditFromRow(row: Transaction) {
  void openModal({ type: "edit", row });
}

function openDuplicateFromRow(row: Transaction) {
  if (!supportsRowDuplicate(row)) return;
  void openModal({
    type: "create",
    kind: row.kind as CreateFormKind,
    duplicateRow: row,
  });
}

function openDetailFromRow(row: Transaction) {
  void openModal({ type: "detail", row });
}

function openOrderRowDetail(row: TransactionModalRow) {
  void openModal({ type: "detail", row });
}

async function openDeepLinkTransaction(transactionId: string) {
  let row: Transaction;
  try {
    row = await api.getTransaction(transactionId);
  } catch {
    return;
  }
  void openModal({ type: "detail", row });
}

const focusParam = useFocusParam({
  query: () => route.query,
  onFocus: (transactionId) => {
    void openDeepLinkTransaction(transactionId);
  },
});
focusParam.consume();

function onEditSaved() {
  closeModal();
  void load();
}

function openAddItemFromRow(row: Transaction) {
  void openModal({ type: "add-item", row });
}

function closeAddItem() {
  closeModal();
}

function onItemCreated() {
  closeModal();
  void load();
}

function onModalShowUpdate(show: boolean) {
  if (!show) closeModal();
}

const rowMenu = useRowContextMenu<Transaction>((key, row) => {
  if (key === "detail") openDetailFromRow(row);
  else if (key === "edit") openEditFromRow(row);
  else if (key === "duplicate") openDuplicateFromRow(row);
  else if (key === "refund") openRefundFromRow(row);
  else if (key === "add-item") openAddItemFromRow(row);
  else if (key === "delete") confirmDelete(row);
});

const menuShow = computed(() => rowMenu.state.value !== null);
const menuX = computed(() => rowMenu.position.value.x);
const menuY = computed(() => rowMenu.position.value.y);

const linkedTxIds = computed(
  () =>
    new Set(
      itemsStore.items
        .map((i) => i.purchase_transaction_id)
        .filter((id): id is string => id !== null),
    ),
);

const themeVars = useThemeVars();

const menuOptions = computed(() => {
  const row = rowMenu.state.value?.row;
  return row
    ? buildRowMenuOptions(row, {
        hasItem: linkedTxIds.value.has(row.id),
        errorColor: themeVars.value.errorColor,
      })
    : [];
});

const rowProps = (row: PrecomputedTransactionRow) => ({
  class: purchaseRowClass(row),
  onClick: (e: MouseEvent) => {
    if ((e.target as HTMLElement | null)?.closest?.("[data-tx-action]")) return;
    activateCard(row);
  },
  onContextmenu: (e: MouseEvent) => {
    rowMenu.open(e, row);
  },
});

function onPageChange(p: number): void {
  page.value = p;
  void load();
}

const shortcutPageCount = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)));
usePaginationShortcuts((dir) => {
  const target = dir === "prev" ? page.value - 1 : page.value + 1;
  if (target < 1 || target > shortcutPageCount.value) return;
  onPageChange(target);
});

interface PeriodStepperHandle {
  stepPrev: () => void;
  stepNext: () => void;
}

const periodStepper = ref<PeriodStepperHandle | null>(null);
useTimePeriodShortcuts((dir) => {
  const stepper = periodStepper.value;
  if (!stepper) return;
  if (dir === "prev") stepper.stepPrev();
  else stepper.stepNext();
});

function onPageSizeChange(size: number): void {
  pageSize.value = size;
  refresh();
}

const columns = computed<DataTableColumn<PrecomputedTransactionRow>[]>(() => {
  const base = buildTransactionColumns({
    theme: app.theme,
    rowActions: true,
    inputMode,
    expandPurchases: true,
    hiddenColumns: viewPreferences.hiddenColumns,
  });
  if (!batchMode.value) return base;
  return [
    {
      type: "selection",
      multiple: true,
      width: 36,
      disabled: (row: PrecomputedTransactionRow) => purchaseIndexOf(row) > 0,
    },
    ...base,
  ];
});

const displayRows = computed(() =>
  precomputeTransactionDisplayRows(reference, data.value, {
    theme: app.theme,
    expandPurchases: true,
  }),
);

const batchCheckedRowKeys = computed(() =>
  checkedRowKeysForSelection(displayRows.value, batch.selectedIds.value),
);

function onBatchCheckedRowKeys(keys: Array<string | number>) {
  batch.onCheckedRowKeys(keys, displayRows.value);
}

const scrollX = computed(() => sumFixedColumnWidths(columns.value));

const rowByKey = computed(() => new Map(displayRows.value.map((row) => [displayRowKey(row), row])));
const onTableCellClick = useTransactionTableCellActions({
  message,
  dateRange: () => ({ dateFrom: filters.dateFrom, dateTo: filters.dateTo }),
  onRowMenu: (event, key) => {
    const row = rowByKey.value.get(key);
    if (row) rowMenu.open(event, row);
  },
});

const emptyDescription = computed(() =>
  filtersActive.value ? t("transactions.list.emptyFiltered") : t("transactions.list.empty"),
);

function activateCard(row: Transaction): void {
  if (supportsRowDetail(row)) openDetailFromRow(row);
  else if (supportsRowEdit(row)) openEditFromRow(row);
}
</script>

<template>
  <div class="viewport-table-view viewport-gap-12">
    <NAlert
      v-if="investmentDrilldownAccount"
      type="warning"
      :show-icon="true"
      data-testid="tx-investment-drilldown-hint"
    >
      {{ t("transactions.filter.investmentDrilldownHint") }}
      <NButton
        size="tiny"
        type="primary"
        secondary
        style="margin-left: 8px"
        data-testid="tx-investment-detail-link"
        @click="goInvestmentDetail"
      >
        {{ t("transactions.filter.investmentDrilldownAction") }}
      </NButton>
    </NAlert>
    <TransactionFilterBar
      :is-mobile="isMobile"
      :involving-account-id="filters.involvingAccountId"
      :merchant-id="filters.merchantId"
      :kinds="kindValue"
      :account-options="accountOptions"
      :merchant-options="merchantOptions"
      :kind-options="kindOptions"
      :category-filter-label="categoryFilterLabel"
      :filters-active="filtersActive"
      :active-filter-count="activeFilterCount"
      :hide-investment-related="viewPreferences.hideInvestmentRelated"
      @update:involving-account-id="onAccountFilterChange"
      @update:merchant-id="onMerchantFilterChange"
      @update:kinds="onKindFilterChange"
      @update:hide-investment-related="onHideInvestmentChange"
      @clear-category="clearCategoryFilter"
      @reset="resetFilters"
    >
      <template #desktop-actions>
        <AppPopover trigger="click" placement="bottom-start">
          <template #trigger>
            <NButton
              size="tiny"
              quaternary
              style="order: 4"
              data-testid="column-visibility-toggle"
              :aria-label="t('transactions.filter.columns')"
            >
              {{ t("transactions.filter.columns") }}
            </NButton>
          </template>
          <div
            data-testid="column-visibility-menu"
            style="display: flex; flex-direction: column; gap: 8px; min-width: 120px"
          >
            <NCheckbox
              :checked="!viewPreferences.hiddenColumns.includes('merchant_id')"
              @update:checked="(value: boolean) => onColumnVisibleChange('merchant_id', value)"
            >
              {{ t("transactions.columns.merchant") }}
            </NCheckbox>
            <NCheckbox
              :checked="!viewPreferences.hiddenColumns.includes('source')"
              @update:checked="(value: boolean) => onColumnVisibleChange('source', value)"
            >
              {{ t("transactions.columns.source") }}
            </NCheckbox>
          </div>
        </AppPopover>
        <NButton
          size="tiny"
          quaternary
          style="order: 4"
          :type="batchMode ? 'warning' : 'default'"
          data-testid="tx-batch-mode-toggle"
          @click="batch.toggleMode()"
        >
          {{ t("transactions.batchDelete.mode") }}
        </NButton>
        <NButtonGroup style="order: 6">
          <NTooltip v-if="inputMode === 'pointer'" placement="top">
            <template #trigger>
              <NButton
                type="primary"
                data-testid="tx-create-button"
                @click="openCreate('expense')"
                >{{ t("transactions.create.button") }}</NButton
              >
            </template>
            {{
              t("transactions.create.buttonWithShortcut", {
                key: CREATE_KIND_KEYS.expense,
              })
            }}
          </NTooltip>
          <NButton
            v-else
            type="primary"
            data-testid="tx-create-button"
            @click="openCreate('expense')"
            >{{ t("transactions.create.button") }}</NButton
          >
          <AppDropdown
            trigger="click"
            :options="createKindOptions"
            @select="(k: string | number) => openCreate(k as CreateFormKind)"
          >
            <NButton type="primary" :aria-label="t('transactions.create.moreTypes')">
              <NIcon><ChevronDown /></NIcon>
            </NButton>
          </AppDropdown>
        </NButtonGroup>
      </template>
      <template #trailing>
        <InfoTip
          :text="isMobile ? t('transactions.list.rowHintTouch') : t('transactions.list.rowHint')"
          :aria-label="t('transactions.list.rowHintHelp')"
          test-id="transactions-row-hint"
        />
        <NButton
          size="small"
          quaternary
          circle
          :class="isMobile ? touchTarget : undefined"
          data-testid="tx-search-button"
          :aria-label="t('transactions.filter.search')"
          :title="t('transactions.filter.search')"
          @click="goSearch"
        >
          <template #icon>
            <NIcon><SearchOutline /></NIcon>
          </template>
        </NButton>
      </template>
    </TransactionFilterBar>
    <QuickTimeRange
      ref="periodStepper"
      v-model="quickRange"
      :step-shortcut-keys="PERIOD_STEP_KEYS"
    />
    <AppModal
      :show="intent?.type === 'create'"
      :title="createTitle"
      preset="card"
      display-directive="if"
      card-size="md"
      snapshot-dirty-guard
      @update:show="
        (show: boolean) => {
          if (!show) closeModal();
        }
      "
    >
      <TransactionForm
        v-if="intent?.type === 'create'"
        :key="seq"
        :kind="intent.kind"
        :prefill="createDuplicateRow"
        :preset="createPreset"
        @created="onFormCreated"
        @kind-change="onCreateKindChange"
      />
    </AppModal>
    <AppModal
      :show="intent?.type === 'refund'"
      :title="t('transactions.refund.title')"
      preset="card"
      display-directive="if"
      card-size="md"
      snapshot-dirty-guard
      @update:show="onModalShowUpdate"
    >
      <RefundForm
        :key="seq"
        v-if="intent?.type === 'refund'"
        :fixed-target="intent.row"
        @created="onRefundCreated"
      />
    </AppModal>
    <AppModal
      :show="intent?.type === 'add-item'"
      :title="t('transactions.addItem.title')"
      preset="card"
      display-directive="if"
      card-size="sm"
      @update:show="onModalShowUpdate"
    >
      <AddItemForm
        :key="seq"
        v-if="intent?.type === 'add-item'"
        :transaction="intent.row"
        @created="onItemCreated"
        @cancel="closeAddItem"
      />
    </AppModal>
    <AppModal
      :show="intent?.type === 'edit'"
      :title="t('transactions.edit.title')"
      preset="card"
      display-directive="if"
      card-size="md"
      snapshot-dirty-guard
      @update:show="onModalShowUpdate"
    >
      <TransactionForm
        :key="seq"
        v-if="intent?.type === 'edit'"
        :editing="intent.row"
        :trade="intent.trade"
        @saved="onEditSaved"
      />
    </AppModal>
    <AppModal
      :show="intent?.type === 'detail'"
      :title="t('transactions.detail.title')"
      preset="card"
      display-directive="if"
      card-size="md"
      @update:show="onModalShowUpdate"
    >
      <ConvertDetail
        :key="seq"
        v-if="detailIntent?.detail.kind === 'convert'"
        :transaction="detailIntent.row"
        :convert="detailIntent.detail.convert"
        @select="openOrderRowDetail"
      />
      <SplitDetail
        :key="seq"
        v-else-if="detailIntent?.detail.kind === 'split'"
        :transaction="detailIntent.row"
        :split="detailIntent.detail.split"
        @select="openOrderRowDetail"
      />
      <DividendDetail
        :key="seq"
        v-else-if="detailIntent?.detail.kind === 'dividend'"
        :transaction="detailIntent.row"
        @select="openOrderRowDetail"
      />
      <FundingDetail
        :key="seq"
        v-else-if="detailIntent?.detail.kind === 'funding'"
        :row="detailIntent.row"
        @select="openOrderRowDetail"
      />
      <PurchaseDetail
        :key="seq"
        v-else-if="detailIntent?.detail.kind === 'purchases'"
        :row="detailIntent.row"
        @select="openOrderRowDetail"
      />
      <OrderDetail
        :key="seq"
        v-else-if="detailIntent?.detail.kind === 'order'"
        :row="detailIntent.row"
        @select="openOrderRowDetail"
      />
      <DetailBasics
        :key="seq"
        v-else-if="detailIntent?.detail.kind === 'basic'"
        :row="detailIntent.row"
      />
    </AppModal>
    <AppDropdown
      trigger="manual"
      placement="bottom-start"
      :show="menuShow"
      :x="menuX"
      :y="menuY"
      :options="menuOptions"
      style="max-width: 140px"
      @select="rowMenu.select"
      @clickoutside="rowMenu.close"
    />
    <TransactionSummaryStrip v-if="summary !== null" :summary="summary" />
    <template v-if="isMobile">
      <NSpin :show="loading">
        <TransactionCardList
          v-if="data.length > 0"
          :rows="data"
          :open-row-menu="rowMenu.open"
          :activate-row="activateCard"
        />
        <NEmpty v-else-if="!loading" :description="emptyDescription" size="small">
          <template #extra>
            <NButton
              v-if="filtersActive"
              size="tiny"
              quaternary
              type="primary"
              :class="touchTarget"
              @click="resetFilters"
            >
              {{ t("transactions.filter.clear") }}
            </NButton>
            <NButton
              v-else
              size="tiny"
              type="primary"
              data-testid="transactions-empty-create"
              @click="openCreate('expense')"
            >
              {{ t("transactions.create.button") }}
            </NButton>
          </template>
        </NEmpty>
      </NSpin>
      <TransactionPagination
        :page="page"
        :page-size="pageSize"
        :total="total"
        :is-mobile="true"
        :input-mode="inputMode"
        @update:page="onPageChange"
        @update:page-size="onPageSizeChange"
      />
      <div data-testid="mobile-fab-safe-spacer" :class="fabSafeSpacer" />
    </template>
    <NSpace
      v-if="!isMobile && batchMode"
      :size="8"
      align="center"
      style="margin-bottom: 8px"
      data-testid="tx-batch-bar"
    >
      <span data-testid="tx-batch-selected-count">{{
        t("transactions.batchDelete.selected", { n: batchSelectedCount })
      }}</span>
      <NButton
        type="error"
        size="small"
        :disabled="batchSelectedCount === 0"
        data-testid="tx-batch-delete-button"
        @click="batch.requestDelete()"
      >
        {{ t("transactions.batchDelete.deleteButton") }}
      </NButton>
      <NButton
        size="small"
        quaternary
        :disabled="batchSelectedCount === 0"
        data-testid="tx-batch-clear-button"
        @click="batch.clearSelection()"
      >
        {{ t("transactions.batchDelete.clear") }}
      </NButton>
      <NButton size="small" quaternary data-testid="tx-batch-exit-button" @click="batch.exitMode()">
        {{ t("transactions.batchDelete.exit") }}
      </NButton>
    </NSpace>
    <div v-if="!isMobile" class="viewport-table-slot" @click="onTableCellClick">
      <NDataTable
        :columns="columns"
        :data="displayRows"
        :row-key="displayRowKey"
        :loading="loading"
        :bordered="false"
        size="small"
        remote
        :flex-height="!isMobile"
        :row-props="rowProps"
        :scroll-x="scrollX"
        :pagination="false"
        :checked-row-keys="batchMode ? batchCheckedRowKeys : undefined"
        @update:checked-row-keys="onBatchCheckedRowKeys"
      >
        <template #empty>
          <NEmpty :description="emptyDescription" size="small">
            <template #extra>
              <NButton
                v-if="filtersActive"
                size="tiny"
                quaternary
                type="primary"
                @click="resetFilters"
              >
                {{ t("transactions.filter.clear") }}
              </NButton>
              <NButton
                v-else
                size="tiny"
                type="primary"
                data-testid="transactions-empty-create"
                @click="openCreate('expense')"
              >
                {{ t("transactions.create.button") }}
              </NButton>
            </template>
          </NEmpty>
        </template>
      </NDataTable>
    </div>
    <TransactionPagination
      v-if="!isMobile"
      :page="page"
      :page-size="pageSize"
      :total="total"
      :is-mobile="false"
      :input-mode="inputMode"
      @update:page="onPageChange"
      @update:page-size="onPageSizeChange"
    />
  </div>
  <AppDangerConfirmModal
    level="error"
    :show="batchConfirmOpen"
    :title="t('transactions.batchDelete.title')"
    :strong-warning="t('transactions.batchDelete.strongWarning', { n: batchSelectedCount })"
    :confirm-text="t('transactions.deleteDialog.confirm')"
    :cancel-text="t('transactions.deleteDialog.cancel')"
    :submitting="batchSubmitting"
    :on-confirm="batch.confirmDelete"
    :on-cancel="batch.cancelDelete"
    @update:show="
      (v: boolean) => {
        if (!v) batch.cancelDelete();
      }
    "
  />
  <CreateFab v-if="isMobile" :kinds="fabKinds" @select="openCreate" />
</template>
