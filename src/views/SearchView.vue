<script setup lang="ts">
import { t } from "@ledger/i18n";
import { computed, onMounted, ref, shallowRef, watch } from "vue";
import { storeToRefs } from "pinia";
import {
  NButton,
  NDataTable,
  NEmpty,
  NInput,
  NPagination,
  NSpace,
  NSpin,
  NText,
  useMessage,
} from "naive-ui";
import type { DataTableColumn } from "naive-ui";
import QuickTimeRange from "@/components/QuickTimeRange.vue";
import TransactionCardList from "@/transaction/TransactionCardList.vue";
import { useTransactionTableCellActions } from "@/transaction/table-cell-actions";
import { useInputMode } from "@/composables/useInputMode";
import { useWindowTier } from "@ledger/window-tier";
import { useLoadable } from "@ledger/loadable";
import { api } from "@ledger/api";
import { useAppStore } from "@/stores/app";
import { useReferenceStore } from "@/stores/reference";
import {
  buildTransactionColumns,
  precomputeTransactionDisplayRows,
} from "@/transaction/transaction-columns";
import { sumFixedColumnWidths } from "@ledger/utils/table";
import {
  type Transaction,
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

const store = useAppStore();
const reference = useReferenceStore();
const inputMode = useInputMode();
const message = useMessage();
const tier = useWindowTier();
const isMobile = computed(() => tier.value === "mobile");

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

let debounceTimer: ReturnType<typeof setTimeout> | undefined;

const {
  loading,
  run: runSearchTask,
  invalidate,
} = useLoadable(() =>
  api.searchTransactions(keyword.value.trim(), page.value, pageSize.value, buildFilter()),
);

const amountMinCents = computed(() =>
  yuanToCents(amountMinYuan.value, reference.getCurrency(store.defaultCurrency)),
);
const amountMaxCents = computed(() =>
  yuanToCents(amountMaxYuan.value, reference.getCurrency(store.defaultCurrency)),
);

function amountFieldInvalid(text: string): boolean {
  if (text.trim() === "") return false;
  const judgment = judgeAmountText(text);
  return judgment.kind !== "ok" || judgment.yuan < 0;
}

const amountMinInvalid = computed(() => amountFieldInvalid(amountMinYuan.value));
const amountMaxInvalid = computed(() => {
  if (amountFieldInvalid(amountMaxYuan.value)) return true;
  return (
    !amountMinInvalid.value &&
    amountMinCents.value !== null &&
    amountMaxCents.value !== null &&
    amountMinCents.value > amountMaxCents.value
  );
});
const amountRangeInverted = computed(
  () =>
    !amountMinInvalid.value &&
    !amountFieldInvalid(amountMaxYuan.value) &&
    amountMinCents.value !== null &&
    amountMaxCents.value !== null &&
    amountMinCents.value > amountMaxCents.value,
);
const amountFilterError = computed(() => amountMinInvalid.value || amountMaxInvalid.value);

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
  const currency = reference.getCurrency(store.defaultCurrency);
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

async function runSearch() {
  if (amountFilterError.value) return;
  const queryText = keyword.value.trim();
  const res = await runSearchTask();
  if (res === null) return;
  results.value = res.items;
  total.value = res.total;
  summary.value = res.summary;
  appliedKeyword.value = queryText;
  searched.value = true;
}

function scheduleSearch() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    page.value = 1;
    runSearch();
  }, SEARCH_DEBOUNCE_MS);
}

function resetResults() {
  clearTimeout(debounceTimer);
  invalidate();
  results.value = [];
  total.value = 0;
  summary.value = emptySearchSummary();
  appliedKeyword.value = "";
  page.value = 1;
  searched.value = false;
}

watch([keyword, amountMinYuan, amountMaxYuan, dateFrom, dateTo], () => {
  if (amountFilterError.value || !hasQuery.value) {
    resetResults();
    return;
  }
  scheduleSearch();
});

function onEnter() {
  if (amountFilterError.value || !hasQuery.value) return;
  clearTimeout(debounceTimer);
  page.value = 1;
  runSearch();
}

function clearFilters() {
  amountMinYuan.value = "";
  amountMaxYuan.value = "";
  dateFrom.value = null;
  dateTo.value = null;
}

function clearSearch() {
  keyword.value = "";
  clearFilters();
  resetResults();
}

const appliedTerms = computed(() => appliedKeyword.value.split(/\s+/).filter(Boolean));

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

const hitSummaryText = computed(() => {
  if (total.value === 0) return t("search.hitCount", { n: 0 });
  const currency = reference.getCurrency(store.defaultCurrency);
  const s = summary.value;
  const parts: string[] = [];
  if (s.income_net_cents !== 0) {
    parts.push(
      t("search.summary.incomeNet", { amount: formatAmount(s.income_net_cents, currency) }),
    );
  }
  if (s.expense_net_cents !== 0) {
    parts.push(
      t("search.summary.expenseNet", { amount: formatAmount(s.expense_net_cents, currency) }),
    );
  }
  if (s.income_net_cents !== 0 && s.expense_net_cents !== 0) {
    parts.push(
      t("search.summary.net", {
        amount: formatAmount(s.income_net_cents - s.expense_net_cents, currency),
      }),
    );
  }
  if (s.transfer_cents !== 0) {
    parts.push(t("search.summary.transfer", { amount: formatAmount(s.transfer_cents, currency) }));
  }
  if (s.buy_cents !== 0) {
    parts.push(t("search.summary.buy", { amount: formatAmount(s.buy_cents, currency) }));
  }
  if (s.sell_cents !== 0) {
    parts.push(t("search.summary.sell", { amount: formatAmount(s.sell_cents, currency) }));
  }
  if (parts.length === 0) return t("search.hitCount", { n: total.value });
  return t("search.hitSummary", {
    n: total.value,
    summary: parts.join(t("search.summarySeparator")),
  });
});

const columns = computed<DataTableColumn<Transaction>[]>(() =>
  buildTransactionColumns(reference, { expandPurchases: true, inputMode }),
);

const displayRows = computed(() =>
  precomputeTransactionDisplayRows(reference, results.value, {
    expandPurchases: true,
    isPurchaseMatched: purchaseMatchesQuery,
  }),
);

const scrollX = computed(() => sumFixedColumnWidths(columns.value));

function onPageChange(p: number): void {
  session.setPage(p);
  void runSearch();
}

function onPageSizeChange(size: number): void {
  session.setPageSize(size);
  void runSearch();
}

onMounted(() => {
  if (hasQuery.value && !amountFilterError.value) {
    void runSearch();
  }
});

const onTableCellClick = useTransactionTableCellActions({ message });
</script>

<template>
  <div class="viewport-table-view viewport-gap-12">
    <NInput
      v-model:value="keyword"
      :placeholder="isMobile ? t('search.keywordPlaceholderShort') : t('search.keywordPlaceholder')"
      clearable
      @keyup.enter="onEnter"
    />
    <!-- 时间范围快捷选择行（issue #526 / ADR-0070）：搜索页唯一时间控件——
         芯片「全部 | 当月 | 当季 | 当年 | 去年」＋期间步进器＋期间直达面板整行由
         QuickTimeRange 渲染；快照区间 v-model 进出（唯一事实源是本地日期条件），
         防抖自动搜索与清除筛选回「全部」由既有链路继承（交易页时间维度行同构）。 -->
    <QuickTimeRange v-model="quickRange" />
    <NSpace :size="8" align="center" :wrap="true">
      <NInput
        v-model:value="amountMinYuan"
        :placeholder="t('search.amountMinPlaceholder')"
        :status="amountMinInvalid ? 'error' : undefined"
        :input-props="{ inputmode: 'decimal' }"
        clearable
        style="width: 150px"
        @keyup.enter="onEnter"
      />
      <NInput
        v-model:value="amountMaxYuan"
        :placeholder="t('search.amountMaxPlaceholder')"
        :status="amountMaxInvalid ? 'error' : undefined"
        :input-props="{ inputmode: 'decimal' }"
        clearable
        style="width: 150px"
        @keyup.enter="onEnter"
      />
      <NText v-if="amountMinInvalid" type="error" data-testid="search-amount-min-error">
        {{ t("search.amountInvalid") }}
      </NText>
      <NText v-else-if="amountRangeInverted" type="error" data-testid="search-amount-range-error">
        {{ t("search.amountRangeInverted") }}
      </NText>
      <NText v-else-if="amountMaxInvalid" type="error" data-testid="search-amount-max-error">
        {{ t("search.amountInvalid") }}
      </NText>
      <template v-if="filtersActive">
        <NText depth="3">{{
          t("search.appliedFilters", {
            filters: activeFilterDescriptions.join(t("search.filterSeparator")),
          })
        }}</NText>
        <NButton size="tiny" quaternary type="primary" @click="clearFilters">
          {{ t("search.clearFilters") }}
        </NButton>
      </template>
    </NSpace>
    <template v-if="searched">
      <NText depth="3" data-testid="search-hit-summary">{{ hitSummaryText }}</NText>
      <NEmpty v-if="total === 0" :description="t('search.noResults')">
        <template #extra>
          <NButton
            size="tiny"
            quaternary
            type="primary"
            data-testid="search-empty-clear-filters"
            @click="clearSearch"
          >
            {{ t("search.clearFilters") }}
          </NButton>
        </template>
      </NEmpty>
      <!-- 移动档（issue #846）：同构复用交易卡片列表（只读：不传行菜单/整卡回调），
           分页语义不变（翻页重新搜索） -->
      <template v-else-if="isMobile">
        <NSpin :show="loading">
          <TransactionCardList :rows="results" :highlight-purchase="purchaseMatchesQuery" />
        </NSpin>
        <NPagination
          :page="page"
          :page-size="pageSize"
          :item-count="total"
          show-size-picker
          :page-sizes="PAGE_SIZE_OPTIONS"
          @update:page="onPageChange"
          @update:page-size="onPageSizeChange"
        />
      </template>
      <!-- 备注列为弹性列，表格铺满容器；窄窗口时备注先收缩，scroll-x（固定列宽总和）作为横向滚动下限。
           表格容器承载单元格动作的表级事件委托（issue #2189，见 onTableCellClick） -->
      <template v-else>
        <div class="viewport-table-slot" @click="onTableCellClick">
          <NDataTable
            :columns="columns"
            :data="displayRows"
            :loading="loading"
            :bordered="false"
            size="small"
            remote
            :flex-height="!isMobile"
            :scroll-x="scrollX"
            :pagination="false"
          />
        </div>
        <NPagination
          :page="page"
          :page-size="pageSize"
          :item-count="total"
          show-size-picker
          :page-sizes="PAGE_SIZE_OPTIONS"
          @update:page="onPageChange"
          @update:page-size="onPageSizeChange"
        />
      </template>
    </template>
    <NEmpty v-else :description="t('search.emptyPlaceholder')" />
  </div>
</template>
