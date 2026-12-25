<script setup lang="ts">
import { t } from "@ledger/i18n";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { useRouter } from "vue-router";
import { storeToRefs } from "pinia";
import {
  NAlert,
  NButton,
  NDataTable,
  NEmpty,
  NIcon,
  NInput,
  NPagination,
  NSpace,
  NSpin,
  NText,
  useMessage,
  useThemeVars,
} from "naive-ui";
import { SearchOutline } from "@vicons/ionicons5";
import type { DataTableColumn } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import { hasOpenOverlay } from "@ledger/ui-kit/overlayRegistry";
import QuickTimeRange from "@/components/QuickTimeRange.vue";
import TransactionCardList from "@/transaction/TransactionCardList.vue";
import DetailBasics from "@/transaction/DetailBasics.vue";
import FundingDetail from "@/transaction/FundingDetail.vue";
import PurchaseDetail from "@/transaction/PurchaseDetail.vue";
import OrderDetail from "@/transaction/OrderDetail.vue";
import ConvertDetail from "@/investment/ConvertDetail.vue";
import SplitDetail from "@/investment/SplitDetail.vue";
import DividendDetail from "@/investment/DividendDetail.vue";
import { useTransactionTableCellActions } from "@/transaction/table-cell-actions";
import { supportsRowDetail } from "@/transaction/transaction-row-menu";
import { useTransactionModalState } from "@ledger/transaction-modal-state";
import { useInputMode } from "@/composables/useInputMode";
import { registerViewReset } from "@/composables/viewResetRegistry";
import { usePaginationShortcuts } from "@/composables/usePaginationShortcuts";
import { useTimePeriodShortcuts, PERIOD_STEP_KEYS } from "@/composables/useTimePeriodShortcuts";
import { useWindowTier } from "@ledger/window-tier";
import { useLoadable } from "@ledger/loadable";
import { api } from "@ledger/api";
import { useAppStore } from "@/stores/app";
import { useReferenceStore } from "@/stores/reference";
import { kindSemanticColor } from "@ledger/theme/semantic-colors";
import {
  buildTransactionColumns,
  displayRowKey,
  precomputeTransactionDisplayRows,
  purchaseRowClass,
} from "@/transaction/transaction-columns";
import { sumFixedColumnWidths } from "@ledger/utils/table";
import {
  type Transaction,
  type TransactionModalRow,
  type TransactionPurchase,
  type TransactionSearchFilter,
  type TransactionSearchSummary,
} from "@ledger/types";
import type { NullableDateRange } from "@ledger/utils/time-period";
import { yuanToCents, formatAmount } from "@ledger/money";
import { judgeAmountText } from "@ledger/utils/field-error";
import { matchLabel } from "@ledger/utils/pinyin-filter";
import { SEARCH_DEBOUNCE_MS } from "@/composables/search-debounce";
import { useSearchSessionStore } from "@/search/search-session";
import { PAGE_SIZE_OPTIONS } from "@ledger/utils/pagination";
import {
  summaryItem,
  summaryLabel,
  summaryStrip,
  summaryValue,
} from "@/transaction/transaction-summary-strip.css.ts";
import {
  searchAmountInputDesktop,
  searchAmountInputMobile,
  searchAmountRange,
  searchAmountRangeMobile,
  searchAmountSep,
  searchControls,
  searchDetailFooter,
  searchEmptyCenter,
  searchLoadingPlaceholder,
  searchPaginationHint,
  searchPaginationMobile,
  searchPaginationRow,
} from "./SearchView.css";

const store = useAppStore();
const reference = useReferenceStore();
const router = useRouter();
const inputMode = useInputMode();
const themeVars = useThemeVars();
const isTouch = computed(() => inputMode.value === "touch");
const touchHitStyle = computed(() =>
  isTouch.value ? { "--touch-hit-inset": "-13px -14px" } : undefined,
);
const message = useMessage();
const tier = useWindowTier();
const isMobile = computed(() => tier.value === "mobile");

const viewRootRef = ref<HTMLElement | null>(null);
const tableSlotRef = ref<HTMLElement | null>(null);
const keywordInputRef = ref<InstanceType<typeof NInput> | null>(null);

const defaultCurrency = computed(() => reference.getCurrency(store.defaultCurrency));
const defaultCurrencySymbol = computed(
  () => defaultCurrency.value?.symbol ?? store.defaultCurrency,
);

interface PeriodStepperHandle {
  stepPrev: () => void;
  stepNext: () => void;
}
const periodStepper = ref<PeriodStepperHandle | null>(null);

const session = useSearchSessionStore();
const { keyword, amountMinYuan, amountMaxYuan, dateFrom, dateTo, page, pageSize } =
  storeToRefs(session);
function emptySearchSummary(): TransactionSearchSummary {
  return {
    income_net_cents: 0,
    expense_net_cents: 0,
    transfer_cents: 0,
    buy_cents: 0,
    sell_cents: 0,
  };
}

const results = shallowRef<Transaction[]>([]);
const total = ref(0);
const summary = ref<TransactionSearchSummary>(emptySearchSummary());
const appliedKeyword = ref("");
const searched = ref(false);
const waitingDebounce = ref(false);

let debounceTimer: ReturnType<typeof setTimeout> | undefined;

const {
  loading,
  error: searchError,
  run: runSearchTask,
  invalidate,
} = useLoadable(() =>
  api.searchTransactions(keyword.value.trim(), page.value, pageSize.value, buildFilter()),
);

const isSearching = computed(() => loading.value || waitingDebounce.value);

type ParsedAmountFilter = { kind: "empty" } | { kind: "ok"; cents: number } | { kind: "invalid" };

function parseAmountFilter(text: string): ParsedAmountFilter {
  const judgment = judgeAmountText(text);
  if (judgment.kind === "empty") return { kind: "empty" };
  if (judgment.kind !== "ok") return { kind: "invalid" };
  const cents = yuanToCents(judgment.yuan, defaultCurrency.value);
  if (cents === null || cents < 0) return { kind: "invalid" };
  return { kind: "ok", cents };
}

const parsedAmountMin = computed(() => parseAmountFilter(amountMinYuan.value));
const parsedAmountMax = computed(() => parseAmountFilter(amountMaxYuan.value));

const amountMinInvalid = computed(() => parsedAmountMin.value.kind === "invalid");
const amountMaxFormatInvalid = computed(() => parsedAmountMax.value.kind === "invalid");
const amountRangeInverted = computed(
  () =>
    parsedAmountMin.value.kind === "ok" &&
    parsedAmountMax.value.kind === "ok" &&
    parsedAmountMin.value.cents > parsedAmountMax.value.cents,
);
const amountMaxInvalid = computed(() => amountMaxFormatInvalid.value || amountRangeInverted.value);
const amountFilterError = computed(
  () => amountMinInvalid.value || amountMaxFormatInvalid.value || amountRangeInverted.value,
);

const amountMinCents = computed(() =>
  !amountRangeInverted.value && parsedAmountMin.value.kind === "ok"
    ? parsedAmountMin.value.cents
    : null,
);
const amountMaxCents = computed(() =>
  !amountRangeInverted.value && parsedAmountMax.value.kind === "ok"
    ? parsedAmountMax.value.cents
    : null,
);

const quickRange = computed<NullableDateRange>({
  get: () => ({ from: dateFrom.value, to: dateTo.value }),
  set: (range) => {
    dateFrom.value = range.from;
    dateTo.value = range.to;
  },
});

const filtersActive = computed(
  () =>
    amountMinCents.value !== null ||
    amountMaxCents.value !== null ||
    !!dateFrom.value ||
    !!dateTo.value,
);

const hasQuery = computed(() => keyword.value.trim() !== "" || filtersActive.value);

const activeFilterDescriptions = computed(() => {
  const parts: string[] = [];
  const currency = defaultCurrency.value;
  const min = amountMinCents.value;
  const max = amountMaxCents.value;
  if (min !== null && max !== null) {
    parts.push(
      t("search.filter.amountRange", {
        min: formatAmount(min, currency),
        max: formatAmount(max, currency),
      }),
    );
  } else if (min !== null) {
    parts.push(t("search.filter.amountMin", { amount: formatAmount(min, currency) }));
  } else if (max !== null) {
    parts.push(t("search.filter.amountMax", { amount: formatAmount(max, currency) }));
  }
  if (dateFrom.value) parts.push(t("search.filter.dateFrom", { date: dateFrom.value }));
  if (dateTo.value) parts.push(t("search.filter.dateTo", { date: dateTo.value }));
  return parts;
});

function buildFilter(): TransactionSearchFilter {
  return {
    amountMinCents: amountMinCents.value,
    amountMaxCents: amountMaxCents.value,
    dateFrom: dateFrom.value || null,
    dateTo: dateTo.value || null,
  };
}

async function runSearch(): Promise<void> {
  if (amountFilterError.value) return;
  const queryText = keyword.value.trim();
  const res = await runSearchTask();
  if (res === null) return;
  if (res.items.length === 0 && res.total > 0 && page.value > 1) {
    const clampedPage = Math.max(1, Math.ceil(res.total / pageSize.value));
    if (clampedPage < page.value) {
      session.setPage(clampedPage);
      return runSearch();
    }
  }
  results.value = res.items;
  total.value = res.total;
  summary.value = res.summary;
  appliedKeyword.value = queryText;
  searched.value = true;
}

function scheduleSearch() {
  clearTimeout(debounceTimer);
  waitingDebounce.value = true;
  debounceTimer = setTimeout(() => {
    waitingDebounce.value = false;
    page.value = 1;
    void runSearch();
  }, SEARCH_DEBOUNCE_MS);
}

function resetResults() {
  clearTimeout(debounceTimer);
  waitingDebounce.value = false;
  invalidate();
  searchError.value = null;
  results.value = [];
  total.value = 0;
  summary.value = emptySearchSummary();
  appliedKeyword.value = "";
  session.resetPage();
  searched.value = false;
}

watch([keyword, amountMinYuan, amountMaxYuan, dateFrom, dateTo], () => {
  if (amountFilterError.value) {
    clearTimeout(debounceTimer);
    waitingDebounce.value = false;
    return;
  }
  if (!hasQuery.value) {
    resetResults();
    return;
  }
  scheduleSearch();
});

function onEnter() {
  if (amountFilterError.value || !hasQuery.value) return;
  clearTimeout(debounceTimer);
  waitingDebounce.value = false;
  page.value = 1;
  void runSearch();
}

function clearFilters() {
  amountMinYuan.value = "";
  amountMaxYuan.value = "";
  dateFrom.value = null;
  dateTo.value = null;
}

function clearSearch() {
  session.resetAll();
  resetResults();
}

registerViewReset(clearSearch);

const appliedTerms = computed(() => appliedKeyword.value.split(/\s+/).filter(Boolean));

function textMatchesQuery(text: string): boolean {
  const terms = appliedTerms.value;
  if (terms.length === 0 || !text) return false;
  const lower = text.toLowerCase();
  return terms.some((term) => lower.includes(term.toLowerCase()) || matchLabel(term, text));
}

function purchaseMatchesQuery(item: TransactionPurchase): boolean {
  const terms = appliedTerms.value;
  if (terms.length === 0) return false;
  const nameLower = item.name.toLowerCase();
  const category = item.category_id ? reference.categoryMap.get(item.category_id) : undefined;
  const ownName = category?.name ?? "";
  const categoryPath = item.category_id ? reference.categoryPath(item.category_id) : "";
  return terms.some((term) => {
    const termLower = term.toLowerCase();
    if (nameLower.includes(termLower)) return true;
    if (ownName && matchLabel(term, ownName)) return true;
    if (categoryPath && matchLabel(term, categoryPath)) return true;
    return false;
  });
}

interface SummaryMetric {
  key: string;
  label: string;
  amount: string;
  color?: string;
}

const summaryMetrics = computed<SummaryMetric[]>(() => {
  if (total.value === 0) return [];
  const currency = defaultCurrency.value;
  const s = summary.value;
  const incomeColor = kindSemanticColor("income", store.theme);
  const expenseColor = kindSemanticColor("expense", store.theme);
  const items: SummaryMetric[] = [];
  if (s.income_net_cents !== 0) {
    items.push({
      key: "income",
      label: t("search.summaryLabel.incomeNet"),
      amount: formatAmount(s.income_net_cents, currency),
      color: incomeColor,
    });
  }
  if (s.expense_net_cents !== 0) {
    items.push({
      key: "expense",
      label: t("search.summaryLabel.expenseNet"),
      amount: formatAmount(s.expense_net_cents, currency),
      color: expenseColor,
    });
  }
  if (s.income_net_cents !== 0 && s.expense_net_cents !== 0) {
    const netCents = s.income_net_cents - s.expense_net_cents;
    items.push({
      key: "net",
      label: t("search.summaryLabel.net"),
      amount: formatAmount(netCents, currency),
      color: netCents > 0 ? incomeColor : netCents < 0 ? expenseColor : undefined,
    });
  }
  if (s.transfer_cents !== 0) {
    items.push({
      key: "transfer",
      label: t("search.summaryLabel.transfer"),
      amount: formatAmount(s.transfer_cents, currency),
      color: kindSemanticColor("transfer", store.theme),
    });
  }
  if (s.buy_cents !== 0) {
    items.push({
      key: "buy",
      label: t("search.summaryLabel.buy"),
      amount: formatAmount(s.buy_cents, currency),
      color: kindSemanticColor("buy", store.theme),
    });
  }
  if (s.sell_cents !== 0) {
    items.push({
      key: "sell",
      label: t("search.summaryLabel.sell"),
      amount: formatAmount(s.sell_cents, currency),
      color: kindSemanticColor("sell", store.theme),
    });
  }
  return items;
});

const columns = computed<DataTableColumn<Transaction>[]>(() =>
  buildTransactionColumns(reference, { expandPurchases: true, inputMode }),
);

const displayRows = computed(() =>
  precomputeTransactionDisplayRows(reference, results.value, {
    expandPurchases: true,
    isPurchaseMatched: purchaseMatchesQuery,
    isTextMatched: textMatchesQuery,
  }),
);

const scrollX = computed(() => sumFixedColumnWidths(columns.value));

const {
  intent: detailModalIntent,
  seq: detailModalSeq,
  open: openDetailModal,
  close: closeDetailModal,
} = useTransactionModalState();
const detailIntent = computed(() =>
  detailModalIntent.value?.type === "detail" ? detailModalIntent.value : null,
);
const basicDetailRow = ref<TransactionModalRow | null>(null);
const activeDetailRow = computed<TransactionModalRow | null>(
  () => detailIntent.value?.row ?? basicDetailRow.value,
);

function openDetail(row: TransactionModalRow): void {
  if (supportsRowDetail(row)) {
    basicDetailRow.value = null;
    void openDetailModal({ type: "detail", row });
  } else {
    closeDetailModal();
    basicDetailRow.value = row;
  }
}

function onDetailModalShowUpdate(show: boolean): void {
  if (!show) {
    closeDetailModal();
    basicDetailRow.value = null;
  }
}

function locateInTransactions(): void {
  const row = activeDetailRow.value;
  if (!row) return;
  onDetailModalShowUpdate(false);
  void router.push({ name: "transactions", query: { focus: row.id } });
}

const rowProps = (row: Transaction) => ({
  class: purchaseRowClass(row),
  onClick: (e: MouseEvent) => {
    if ((e.target as HTMLElement | null)?.closest?.("[data-tx-action]")) return;
    openDetail(row);
  },
});

function scrollResultsToTop(): void {
  if (isMobile.value) {
    const mobileScroll = viewRootRef.value?.closest?.(".mobile-content") as HTMLElement | null;
    if (mobileScroll) {
      if (typeof mobileScroll.scrollTo === "function") mobileScroll.scrollTo({ top: 0 });
      else mobileScroll.scrollTop = 0;
    }
    return;
  }
  const tableScroll = tableSlotRef.value?.querySelector<HTMLElement>(
    ".n-scrollbar-container, .n-data-table-base-table-body",
  );
  if (tableScroll) {
    if (typeof tableScroll.scrollTo === "function") tableScroll.scrollTo({ top: 0 });
    else tableScroll.scrollTop = 0;
  }
}

async function onPageChange(p: number): Promise<void> {
  session.setPage(p);
  await runSearch();
  await nextTick();
  scrollResultsToTop();
}

async function onPageSizeChange(size: number): Promise<void> {
  session.setPageSize(size);
  await runSearch();
  await nextTick();
  scrollResultsToTop();
}

const shortcutPageCount = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)));
usePaginationShortcuts((dir) => {
  const target = dir === "prev" ? page.value - 1 : page.value + 1;
  if (target < 1 || target > shortcutPageCount.value) return;
  void onPageChange(target);
});

useTimePeriodShortcuts((dir) => {
  const stepper = periodStepper.value;
  if (!stepper) return;
  if (dir === "prev") stepper.stepPrev();
  else stepper.stepNext();
});

onMounted(() => {
  if (inputMode.value === "pointer" && !hasOpenOverlay()) {
    keywordInputRef.value?.focus();
  }
  if (hasQuery.value && !amountFilterError.value) {
    void runSearch();
  }
});

onBeforeUnmount(() => {
  clearTimeout(debounceTimer);
  waitingDebounce.value = false;
  invalidate();
});

const onTableCellClick = useTransactionTableCellActions({
  message,
  dateRange: () => ({ dateFrom: dateFrom.value, dateTo: dateTo.value }),
});
</script>

<template>
  <div ref="viewRootRef" class="viewport-table-view viewport-gap-12">
    <div role="search" :aria-label="t('search.searchRegionLabel')" :class="searchControls">
      <NInput
        ref="keywordInputRef"
        v-model:value="keyword"
        :placeholder="
          isMobile ? t('search.keywordPlaceholderShort') : t('search.keywordPlaceholder')
        "
        :input-props="{
          type: 'search',
          enterkeyhint: 'search',
          'aria-label': t('search.keywordAriaLabel'),
        }"
        clearable
        @keyup.enter="onEnter"
      >
        <template #prefix>
          <NIcon :component="SearchOutline" data-testid="search-keyword-icon" />
        </template>
      </NInput>
      <!-- 时间范围快捷选择行（issue #526 / ADR-0070）：搜索页唯一时间控件——
           芯片「全部 | 当月 | 当季 | 当年 | 去年」＋期间步进器＋期间直达面板整行由
           QuickTimeRange 渲染；快照区间 v-model 进出（唯一事实源是本地日期条件），
           防抖自动搜索与清除筛选回「全部」由既有链路继承（交易页时间维度行同构）。 -->
      <QuickTimeRange
        ref="periodStepper"
        v-model="quickRange"
        :step-shortcut-keys="PERIOD_STEP_KEYS"
      />
      <NSpace :size="8" align="center" :wrap="true">
        <div
          :class="isMobile ? searchAmountRangeMobile : searchAmountRange"
          data-testid="search-amount-range"
        >
          <NInput
            v-model:value="amountMinYuan"
            :class="isMobile ? searchAmountInputMobile : searchAmountInputDesktop"
            :placeholder="t('search.amountMinPlaceholder')"
            :status="amountMinInvalid ? 'error' : undefined"
            :input-props="{
              inputmode: 'decimal',
              'aria-label': t('search.amountMinPlaceholder'),
              'aria-invalid': amountMinInvalid ? 'true' : undefined,
              'aria-describedby': amountMinInvalid ? 'search-amount-min-error' : undefined,
            }"
            clearable
            @keyup.enter="onEnter"
          >
            <template #prefix>{{ defaultCurrencySymbol }}</template>
          </NInput>
          <span :class="searchAmountSep" aria-hidden="true" data-testid="search-amount-sep">~</span>
          <NInput
            v-model:value="amountMaxYuan"
            :class="isMobile ? searchAmountInputMobile : searchAmountInputDesktop"
            :placeholder="t('search.amountMaxPlaceholder')"
            :status="amountMaxInvalid ? 'error' : undefined"
            :input-props="{
              inputmode: 'decimal',
              'aria-label': t('search.amountMaxPlaceholder'),
              'aria-invalid': amountMaxInvalid ? 'true' : undefined,
              'aria-describedby': amountRangeInverted
                ? 'search-amount-range-error'
                : amountMaxFormatInvalid
                  ? 'search-amount-max-error'
                  : undefined,
            }"
            clearable
            @keyup.enter="onEnter"
          >
            <template #prefix>{{ defaultCurrencySymbol }}</template>
          </NInput>
        </div>
        <NText
          v-if="amountMinInvalid"
          id="search-amount-min-error"
          role="alert"
          type="error"
          data-testid="search-amount-min-error"
        >
          {{ t("search.amountInvalid") }}
        </NText>
        <NText
          v-else-if="amountRangeInverted"
          id="search-amount-range-error"
          role="alert"
          type="error"
          data-testid="search-amount-range-error"
        >
          {{ t("search.amountRangeInverted") }}
        </NText>
        <NText
          v-else-if="amountMaxInvalid"
          id="search-amount-max-error"
          role="alert"
          type="error"
          data-testid="search-amount-max-error"
        >
          {{ t("search.amountInvalid") }}
        </NText>
        <template v-if="filtersActive">
          <NText depth="3">{{
            t("search.appliedFilters", {
              filters: activeFilterDescriptions.join(t("search.filterSeparator")),
            })
          }}</NText>
          <NButton
            size="tiny"
            quaternary
            type="primary"
            :class="isTouch ? 'touch-hit-area' : undefined"
            :style="touchHitStyle"
            data-testid="search-clear-filters"
            @click="clearFilters"
          >
            {{ t("search.clearFilters") }}
          </NButton>
        </template>
        <NButton
          v-if="hasQuery"
          size="tiny"
          quaternary
          type="primary"
          :class="isTouch ? 'touch-hit-area' : undefined"
          :style="touchHitStyle"
          data-testid="search-reset-search"
          @click="clearSearch"
        >
          {{ t("search.resetSearch") }}
        </NButton>
      </NSpace>
    </div>
    <NAlert v-if="searchError && !isSearching" type="error" data-testid="search-error">
      <NSpace align="center" justify="space-between" :wrap="true" :size="8">
        <NText>{{ searchError }}</NText>
        <NButton
          size="small"
          :class="isTouch ? 'touch-hit-area' : undefined"
          :style="touchHitStyle"
          data-testid="search-retry"
          @click="runSearch"
        >
          {{ t("common.retry") }}
        </NButton>
      </NSpace>
    </NAlert>
    <NSpin
      v-else-if="isSearching && (!searched || total === 0)"
      :show="true"
      data-testid="search-loading"
    >
      <div :class="searchLoadingPlaceholder">
        <NText depth="3">{{ t("search.searching") }}</NText>
      </div>
    </NSpin>
    <template v-else-if="searched">
      <div
        v-if="total > 0"
        :class="summaryStrip"
        role="status"
        aria-live="polite"
        data-testid="search-hit-summary"
      >
        <span :class="summaryItem" data-testid="search-hit-count">
          <span :class="summaryValue">{{ t("search.hitCount", { n: total }) }}</span>
        </span>
        <span
          v-for="item in summaryMetrics"
          :key="item.key"
          :class="summaryItem"
          :data-testid="`search-summary-${item.key}`"
        >
          <span :class="summaryLabel">{{ item.label }}</span>
          <span :class="summaryValue" :style="item.color ? { color: item.color } : undefined">{{
            item.amount
          }}</span>
        </span>
      </div>
      <div v-if="total === 0" :class="searchEmptyCenter" data-testid="search-empty-center">
        <NEmpty :description="t('search.noResults')" data-testid="search-no-results">
          <template #extra>
            <NSpace :size="8" justify="center" :wrap="true">
              <NButton
                v-if="filtersActive"
                size="tiny"
                quaternary
                type="primary"
                :class="isTouch ? 'touch-hit-area' : undefined"
                :style="touchHitStyle"
                data-testid="search-empty-clear-filters"
                @click="clearFilters"
              >
                {{ t("search.clearFilters") }}
              </NButton>
              <NButton
                size="tiny"
                quaternary
                type="primary"
                :class="isTouch ? 'touch-hit-area' : undefined"
                :style="touchHitStyle"
                data-testid="search-empty-reset-search"
                @click="clearSearch"
              >
                {{ t("search.resetSearch") }}
              </NButton>
            </NSpace>
          </template>
        </NEmpty>
      </div>
      <!-- 移动档（issue #846）：同构复用交易卡片列表（只读：不传行菜单，点击仅开只读详情），
           分页语义不变（翻页重新搜索） -->
      <template v-else-if="isMobile">
        <NSpin :show="isSearching">
          <TransactionCardList
            :rows="results"
            :activate-row="openDetail"
            :highlight-purchase="purchaseMatchesQuery"
            :is-text-matched="textMatchesQuery"
          />
        </NSpin>
        <NPagination
          :page="page"
          :page-size="pageSize"
          :item-count="total"
          show-size-picker
          :page-sizes="PAGE_SIZE_OPTIONS"
          simple
          :class="searchPaginationMobile"
          @update:page="onPageChange"
          @update:page-size="onPageSizeChange"
        >
          <template #suffix>
            <span
              v-if="inputMode === 'pointer'"
              :class="searchPaginationHint"
              :style="{ color: themeVars.textColor3 }"
            >
              {{ t("transactions.list.paginationHint") }}
            </span>
          </template>
        </NPagination>
      </template>
      <!-- 备注列为弹性列，表格铺满容器；窄窗口时备注先收缩，scroll-x（固定列宽总和）作为横向滚动下限。
           表格容器承载单元格动作的表级事件委托（issue #2189，见 onTableCellClick） -->
      <template v-else>
        <div ref="tableSlotRef" class="viewport-table-slot" @click="onTableCellClick">
          <NDataTable
            :columns="columns"
            :data="displayRows"
            :row-key="displayRowKey"
            :row-props="rowProps"
            :loading="isSearching"
            :bordered="false"
            size="small"
            remote
            :flex-height="!isMobile"
            :scroll-x="scrollX"
            :pagination="false"
          />
        </div>
        <div :class="searchPaginationRow">
          <NPagination
            :page="page"
            :page-size="pageSize"
            :item-count="total"
            show-size-picker
            show-quick-jumper
            :page-sizes="PAGE_SIZE_OPTIONS"
            @update:page="onPageChange"
            @update:page-size="onPageSizeChange"
          >
            <template #suffix>
              <span
                v-if="inputMode === 'pointer'"
                :class="searchPaginationHint"
                :style="{ color: themeVars.textColor3 }"
              >
                {{ t("transactions.list.paginationHint") }}
              </span>
            </template>
          </NPagination>
        </div>
      </template>
    </template>
    <div v-else :class="searchEmptyCenter" data-testid="search-empty-center">
      <NEmpty :description="t('search.emptyPlaceholder')" data-testid="search-initial-empty" />
    </div>
    <AppModal
      :show="activeDetailRow !== null"
      :title="t('transactions.detail.title')"
      preset="card"
      display-directive="if"
      card-size="md"
      @update:show="onDetailModalShowUpdate"
    >
      <ConvertDetail
        :key="detailModalSeq"
        v-if="detailIntent?.detail.kind === 'convert'"
        :transaction="detailIntent.row"
        :convert="detailIntent.detail.convert"
        @select="openDetail"
      />
      <SplitDetail
        :key="detailModalSeq"
        v-else-if="detailIntent?.detail.kind === 'split'"
        :transaction="detailIntent.row"
        :split="detailIntent.detail.split"
        @select="openDetail"
      />
      <DividendDetail
        :key="detailModalSeq"
        v-else-if="detailIntent?.detail.kind === 'dividend'"
        :transaction="detailIntent.row"
        @select="openDetail"
      />
      <FundingDetail
        :key="detailModalSeq"
        v-else-if="detailIntent?.detail.kind === 'funding'"
        :row="detailIntent.row"
        @select="openDetail"
      />
      <PurchaseDetail
        :key="detailModalSeq"
        v-else-if="detailIntent?.detail.kind === 'purchases'"
        :row="detailIntent.row"
        @select="openDetail"
      />
      <OrderDetail
        :key="detailModalSeq"
        v-else-if="detailIntent?.detail.kind === 'order'"
        :row="detailIntent.row"
        @select="openDetail"
      />
      <DetailBasics v-else-if="basicDetailRow" :row="basicDetailRow" />
      <template #footer>
        <div :class="searchDetailFooter">
          <NButton size="small" data-testid="search-detail-locate" @click="locateInTransactions">
            {{ t("search.locateInTransactions") }}
          </NButton>
        </div>
      </template>
    </AppModal>
  </div>
</template>
