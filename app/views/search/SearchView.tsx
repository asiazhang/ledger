import { cleanup, signal, Text, View } from "nsh";
import { Button, Input, type DataTableColumn } from "nsh/base";
import { LedgerTransactions } from "../../api";
import { ScrollableDataTable, UnifiedPeriodPicker } from "../../components";
import { t, type TranslationKey } from "nsh/i18n";
import { formatAmount, formatCount, parseYuanToCents } from "../../money";
import type { Transaction, TransactionSearchResult, TransactionSearchSummary } from "../../types";
import {
  KIND_META,
  resetSearchSession,
  searchAmountMaxYuan,
  searchAmountMinYuan,
  searchDateFrom,
  searchDateTo,
  searchKeyword,
  searchPage,
  searchPageSize,
} from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import {
  accountById,
  baseCurrency,
  categoryPath,
  currencyByCode,
  merchantById,
  referenceVersion,
} from "../../state/referenceStore";
import { showShortcutHints } from "../../state/responsive";
import { currentRoute, navigate } from "../../state/router";
import { onPaginationShortcut } from "../../state/shortcuts";
import { TransactionDetailModal } from "../transaction/TransactionDetailModal";

const SEARCH_DEBOUNCE_MS = 200;

const EMPTY_SUMMARY: TransactionSearchSummary = {
  income_net_cents: 0,
  expense_net_cents: 0,
  transfer_cents: 0,
  buy_cents: 0,
  sell_cents: 0,
};

interface SearchTableRow {
  id: string;
  date: string;
  kind: string;
  amount: string;
  account: string;
  category: string;
  merchant: string;
  note: string;
}

export function SearchView(props: { debounceMs?: number }) {
  const results = signal<Transaction[]>([]);
  const total = signal(0);
  const summary = signal<TransactionSearchSummary>(EMPTY_SUMMARY);
  const loading = signal(false);
  const searched = signal(false);
  const errorText = signal<string | null>(null);
  const composing = signal(false);
  const detailTarget = signal<Transaction | null>(null);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let loadSeq = 0;
  let lastQuerySignature = "";
  let lastCommittedKeyword = searchKeyword().trim();

  const minParsed = () => parseYuanToCents(searchAmountMinYuan(), { minCents: 0 });
  const maxParsed = () => parseYuanToCents(searchAmountMaxYuan(), { minCents: 0 });
  const rangeInverted = () => {
    const mn = minParsed();
    const mx = maxParsed();
    return mn.ok && mx.ok && mn.cents !== null && mx.cents !== null && mn.cents > mx.cents;
  };
  const hasFilterError = () => !minParsed().ok || !maxParsed().ok || rangeInverted();

  const hasAnyQuery = () =>
    searchKeyword().trim().length > 0 ||
    (minParsed().ok && minParsed().cents !== null) ||
    (maxParsed().ok && maxParsed().cents !== null) ||
    searchDateFrom() !== null ||
    searchDateTo() !== null;

  const totalPages = () => Math.max(1, Math.ceil(total() / searchPageSize()));

  const querySignature = () =>
    JSON.stringify({
      q: searchKeyword().trim(),
      p: searchPage(),
      ps: searchPageSize(),
      mn: minParsed().ok ? minParsed().cents : null,
      mx: maxParsed().ok ? maxParsed().cents : null,
      df: searchDateFrom(),
      dt: searchDateTo(),
    });

  const executeSearch = async (force = false) => {
    if (hasFilterError()) return;
    if (!hasAnyQuery()) {
      results.set([]);
      total.set(0);
      summary.set(EMPTY_SUMMARY);
      searched.set(false);
      errorText.set(null);
      lastQuerySignature = "";
      lastCommittedKeyword = "";
      return;
    }
    const sig = querySignature();
    if (!force && sig === lastQuerySignature) return;
    lastQuerySignature = sig;
    lastCommittedKeyword = searchKeyword().trim();

    const seq = ++loadSeq;
    loading.set(true);
    errorText.set(null);
    try {
      const res = (await LedgerTransactions.searchTransactions(
        searchKeyword().trim(),
        searchPage(),
        searchPageSize(),
        minParsed().cents,
        maxParsed().cents,
        searchDateFrom(),
        searchDateTo(),
      )) as TransactionSearchResult;
      if (seq !== loadSeq) return;
      results.set(res.items);
      total.set(res.total);
      summary.set(res.summary ?? EMPTY_SUMMARY);
      searched.set(true);
    } catch (err) {
      if (seq !== loadSeq) return;
      errorText.set(reportAppError(err));
      results.set([]);
      total.set(0);
    } finally {
      if (seq === loadSeq) loading.set(false);
    }
  };

  const scheduleSearch = (immediate = false) => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (composing()) return;
    const delay = props.debounceMs ?? SEARCH_DEBOUNCE_MS;
    if (immediate || delay <= 0) {
      void executeSearch(immediate);
      return;
    }
    timer = setTimeout(() => {
      timer = undefined;
      void executeSearch(false);
    }, delay);
  };

  const offPage = onPaginationShortcut((dir) => {
    if (currentRoute().name !== "search") return;
    const next = dir === "next" ? searchPage() + 1 : searchPage() - 1;
    if (next < 1 || next > totalPages()) return;
    searchPage.set(next);
    void executeSearch(true);
  });

  cleanup(() => {
    if (timer !== undefined) clearTimeout(timer);
    offPage();
  });

  if (hasAnyQuery() && !composing()) {
    void executeSearch(false);
  }

  const baseCur = () => currencyByCode(baseCurrency());

  const tableRows = (): SearchTableRow[] => {
    referenceVersion();
    return results().map((tx) => {
      const meta = KIND_META[tx.kind];
      const cur = currencyByCode(tx.currency_code);
      const fromName = tx.account_id
        ? (accountById(tx.account_id)?.name ?? tx.account_id)
        : "多账户拆账";
      return {
        id: tx.id,
        date: tx.date,
        kind: t((meta?.labelKey ?? "transactions.kind.expense") as TranslationKey),
        amount: `${meta?.sign ?? ""}${formatAmount(tx.amount_cents, cur)}`,
        account:
          tx.kind === "transfer" && tx.to_account_id
            ? `${fromName} → ${accountById(tx.to_account_id)?.name ?? tx.to_account_id}`
            : fromName,
        category: tx.category_id ? categoryPath(tx.category_id) || "—" : "—",
        merchant: tx.merchant_id ? (merchantById(tx.merchant_id)?.name ?? "—") : "—",
        note: tx.note ?? "—",
      };
    });
  };

  const columns: DataTableColumn[] = [
    { key: "date", title: "日期", width: 96, fixed: "left" },
    {
      key: "kind",
      title: "类型",
      width: 84,
      renderCell: (cell) => {
        const tx = results()[cell.row];
        const meta = tx ? KIND_META[tx.kind] : undefined;
        return (
          <View class="flex-1 flex-row items-center justify-start">
            <View
              class={`rounded-full border px-2 h-5 flex-row items-center justify-center shrink-0 ${
                meta?.badgeClass ?? "bg-muted border-border"
              }`}
            >
              <Text
                class={`text-[11px] font-medium whitespace-nowrap ${
                  meta?.textClass ?? "text-foreground"
                }`}
              >
                {cell.text}
              </Text>
            </View>
          </View>
        );
      },
    },
    {
      key: "amount",
      title: "金额",
      width: 108,
      align: "end",
      renderCell: (cell) => {
        const tx = results()[cell.row];
        const meta = tx ? KIND_META[tx.kind] : undefined;
        return (
          <View class="flex-1 flex-row items-center justify-end">
            <Text
              class={`text-[12px] font-medium tabular-nums whitespace-nowrap ${
                meta?.textClass ?? "text-foreground"
              }`}
            >
              {cell.text}
            </Text>
          </View>
        );
      },
    },
    { key: "account", title: "账户", width: 132 },
    { key: "category", title: "分类", width: 120 },
    { key: "merchant", title: "商户", width: 104 },
    { key: "note", title: "备注", width: 190, grow: 1 },
  ];

  const locateInTransactions = (tx: Transaction) => {
    detailTarget.set(null);
    navigate("transactions", { focus: tx.id });
  };

  return (
    <View testID="view-search" class="flex-1 min-h-0 gap-2.5 pb-3">
      <View class="rounded-[12px] border border-border bg-card p-3.5 gap-2.5">
        <View class="flex-row flex-wrap items-center gap-2">
          <View class="flex-1 min-w-[180px] flex-row items-center h-9 rounded-[6px] border border-border/80 bg-background px-2.5 gap-1.5 focus-within:border-primary/70">
            <Input
              testID="search-keyword-input"
              value={searchKeyword()}
              placeholder="搜索备注、商户、分类（支持拼音与中文 IME）"
              class="flex-1 h-7 text-[13px] text-foreground bg-transparent"
              onCompositionChange={(e: { composing: boolean; text: string }) => {
                composing.set(Boolean(e.composing));
                if (!e.composing) {
                  const currentKeyword = searchKeyword().trim();
                  if (currentKeyword === lastCommittedKeyword) return;
                  searchPage.set(1);
                  scheduleSearch(true);
                }
              }}
              onChange={(e: { value?: string; text?: string }) => {
                const nextText = String(e.value ?? e.text ?? "");
                searchKeyword.set(nextText);
                if (!composing()) {
                  searchPage.set(1);
                  scheduleSearch(false);
                }
              }}
              onSubmit={() => {
                if (!composing()) {
                  searchPage.set(1);
                  scheduleSearch(true);
                }
              }}
            />
            <If when={searchKeyword().length > 0}>
              <Button
                testID="search-keyword-clear"
                class="w-5 h-5 rounded items-center justify-center hover:bg-accent"
                onPress={() => {
                  searchKeyword.set("");
                  searchPage.set(1);
                  lastQuerySignature = "";
                  lastCommittedKeyword = "";
                  scheduleSearch(true);
                }}
              >
                <Text class="text-[12px] text-muted-foreground">×</Text>
              </Button>
            </If>
          </View>

          <Button
            testID="search-submit-btn"
            class="h-9 px-4 rounded-[6px] bg-primary items-center justify-center"
            onPress={() => {
              searchPage.set(1);
              scheduleSearch(true);
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
              搜索
            </Text>
          </Button>

          <Button
            testID="search-reset-btn"
            class="h-9 px-3 rounded-[6px] border border-border bg-secondary hover:bg-accent items-center justify-center"
            onPress={() => {
              resetSearchSession();
              results.set([]);
              total.set(0);
              summary.set(EMPTY_SUMMARY);
              searched.set(false);
              lastQuerySignature = "";
              lastCommittedKeyword = "";
            }}
          >
            <Text class="text-[12px] text-secondary-foreground whitespace-nowrap">清空</Text>
          </Button>
        </View>

        <View class="flex-row flex-wrap items-center gap-2">
          <View class="flex-row items-center gap-1.5">
            <Text class="text-[12px] text-muted-foreground whitespace-nowrap">金额</Text>
            <Input
              testID="search-amount-min"
              value={searchAmountMinYuan()}
              placeholder="最低元"
              class={`h-8 w-[96px] rounded-[6px] border px-2 text-[12px] tabular-nums bg-background text-foreground ${
                !minParsed().ok ? "border-destructive/80" : "border-border/80"
              }`}
              onChange={(e: { value?: string; text?: string }) => {
                searchAmountMinYuan.set(String(e.value ?? e.text ?? ""));
                searchPage.set(1);
                scheduleSearch(false);
              }}
            />
            <Text class="text-[12px] text-muted-foreground">–</Text>
            <Input
              testID="search-amount-max"
              value={searchAmountMaxYuan()}
              placeholder="最高元"
              class={`h-8 w-[96px] rounded-[6px] border px-2 text-[12px] tabular-nums bg-background text-foreground ${
                !maxParsed().ok || rangeInverted() ? "border-destructive/80" : "border-border/80"
              }`}
              onChange={(e: { value?: string; text?: string }) => {
                searchAmountMaxYuan.set(String(e.value ?? e.text ?? ""));
                searchPage.set(1);
                scheduleSearch(false);
              }}
            />
          </View>

          <View class="w-[152px]">
            <UnifiedPeriodPicker
              mode="date"
              name="search-date-from"
              inputTestID="search-date-from"
              value={searchDateFrom}
              placeholder="开始日期"
              onChange={(v) => {
                searchDateFrom.set(v);
                searchPage.set(1);
                scheduleSearch(true);
              }}
            />
          </View>
          <View class="w-[152px]">
            <UnifiedPeriodPicker
              mode="date"
              name="search-date-to"
              inputTestID="search-date-to"
              value={searchDateTo}
              placeholder="结束日期"
              onChange={(v) => {
                searchDateTo.set(v);
                searchPage.set(1);
                scheduleSearch(true);
              }}
            />
          </View>

          <If when={composing()}>
            <Text testID="search-ime-badge" class="text-[11px] text-muted-foreground">
              IME 组词中
            </Text>
          </If>
        </View>

        <If when={hasFilterError()}>
          <Text testID="search-filter-error" class="text-[12px] text-destructive">
            {rangeInverted()
              ? "最低金额不能大于最高金额"
              : (minParsed().error ?? maxParsed().error ?? "金额格式无效")}
          </Text>
        </If>

        <If when={total() > 0}>
          <View class="flex-row flex-wrap items-center gap-4 pt-2 border-t border-border/60">
            <Text class="text-[11px] text-muted-foreground">
              净收入{" "}
              <Text class="text-[12px] font-semibold text-success tabular-nums">
                {formatAmount(summary().income_net_cents, baseCur())}
              </Text>
            </Text>
            <Text class="text-[11px] text-muted-foreground">
              净支出{" "}
              <Text class="text-[12px] font-semibold text-destructive tabular-nums">
                {formatAmount(summary().expense_net_cents, baseCur())}
              </Text>
            </Text>
            <Text class="text-[11px] text-muted-foreground">
              转账{" "}
              <Text class="text-[12px] font-medium text-info tabular-nums">
                {formatAmount(summary().transfer_cents, baseCur())}
              </Text>
            </Text>
          </View>
        </If>
      </View>

      <If when={errorText() !== null}>
        <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 py-2">
          <Text class="text-[12px] text-destructive">{errorText() ?? ""}</Text>
        </View>
      </If>

      <View class="flex-1 min-h-[260px] rounded-[12px] border border-border bg-card overflow-hidden">
        <ScrollableDataTable
          testID="search-data-table"
          columns={columns}
          data={tableRows()}
          rowHeight={34}
          headerHeight={32}
          stripe
          loading={loading()}
          class="flex-1 min-h-0 h-full w-full"
          classes={{
            header: "bg-muted/60 border-b border-border/80",
            headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
            row: "border-b border-border/40",
            rowOdd: "bg-muted/25",
            rowHover: "bg-accent/50",
            cell: "text-[12px] text-foreground px-2.5",
          }}
          onRowActivate={(e) => {
            const tx = results()[e.row];
            if (tx) detailTarget.set(tx);
          }}
          onDoublePress={(e) => {
            if (e.target.row === null || e.target.row === undefined) return;
            const tx = results()[e.target.row];
            if (tx) detailTarget.set(tx);
          }}
          empty={
            <View class="py-14 items-center justify-center gap-1">
              <Text class="text-[13px] text-muted-foreground">
                {searched() ? "未找到匹配的交易" : "输入关键词或筛选条件开始搜索"}
              </Text>
            </View>
          }
        />

        <View class="px-3.5 py-2 border-t border-border/70 bg-background/50 flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              testID="search-prev-page"
              disabled={searchPage() <= 1}
              class="h-7 px-2.5 rounded-[6px] border border-border bg-card disabled:opacity-40 hover:bg-accent items-center justify-center"
              onPress={() => {
                searchPage.set(Math.max(1, searchPage() - 1));
                void executeSearch(true);
              }}
            >
              <Text class="text-[11px] text-foreground whitespace-nowrap">
                {showShortcutHints() ? "上一页 [" : "上一页"}
              </Text>
            </Button>
            <Text
              testID="search-page-indicator"
              class="text-[11px] text-foreground min-w-[82px] text-center"
            >
              第 {searchPage()} / {totalPages()} 页
            </Text>
            <Button
              testID="search-next-page"
              disabled={searchPage() >= totalPages()}
              class="h-7 px-2.5 rounded-[6px] border border-border bg-card disabled:opacity-40 hover:bg-accent items-center justify-center"
              onPress={() => {
                searchPage.set(Math.min(totalPages(), searchPage() + 1));
                void executeSearch(true);
              }}
            >
              <Text class="text-[11px] text-foreground whitespace-nowrap">
                {showShortcutHints() ? "下一页 ]" : "下一页"}
              </Text>
            </Button>
          </View>
          <Text testID="search-total-indicator" class="text-[11px] text-muted-foreground">
            共 {formatCount(total())} 条结果
          </Text>
        </View>
      </View>

      <TransactionDetailModal
        open={() => detailTarget() !== null}
        transaction={detailTarget}
        onClose={() => {
          detailTarget.set(null);
        }}
        onLocate={(tx) => locateInTransactions(tx)}
      />
    </View>
  );
}
