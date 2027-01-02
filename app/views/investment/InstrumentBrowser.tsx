import { cleanup, signal, Text, View } from "nsh";
import { Button, Input, type DataTableColumn, type DataTableSort } from "nsh/base";
import { LedgerInvestment, LedgerSync, createLatestWins } from "../../api";
import { t, type TranslationKey } from "nsh/i18n";
import { formatPrice } from "../../money";
import {
  INSTRUMENT_PRICE_CHANNELS,
  INSTRUMENT_TYPES,
  MARKET_FILTER_TYPES,
  MARKET_TYPES,
  type Instrument,
  type InstrumentListResult,
  type InstrumentSortBy,
  type MarketType,
} from "../../types";
import { AppDialog, ModalCard, ScrollableDataTable, SingleSelect } from "../../components";
import { SlotAlert } from "../dashboard/DashboardParts";
import { reportAppError } from "../../state/desktop";
import { currencyByCode, subscribeLedgerChanged } from "../../state/referenceStore";
import { isPhoneTier, touchControlHeight } from "../../state/responsive";
import { toastError, toastSuccess } from "../../state/toast";
import { AddInstrumentModal } from "./AddInstrumentModal";
import { EditInstrumentModal } from "./EditInstrumentModal";
import { loadOnlyInvestedPref, saveOnlyInvestedPref } from "./investmentHelpers";
import { ManualPriceModal, type PriceQuoteTarget } from "./ManualPriceModal";
import { InvestmentGuideButton } from "./InvestmentGuideModal";

const PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 200;

function enumLabel(
  domain: "priceChannel" | "market" | "type",
  allowed: readonly string[],
  value: string,
): string {
  return allowed.includes(value) ? t(`investments.${domain}.${value}` as TranslationKey) : value;
}

export function InstrumentBrowser() {
  const instruments = signal<Instrument[]>([]);
  const total = signal(0);
  const page = signal(1);
  const search = signal("");
  const composing = signal(false);
  const market = signal<string>("");
  const onlyInvested = signal(loadOnlyInvestedPref());
  const tableSort = signal<DataTableSort | null>({ key: "symbol", direction: "ascending" });
  const loading = signal(false);
  const error = signal<string | null>(null);
  const syncing = signal(false);

  const addOpen = signal(false);
  const editTarget = signal<Instrument | null>(null);
  const quoteTarget = signal<PriceQuoteTarget | null>(null);
  const deleteTarget = signal<Instrument | null>(null);
  const deleting = signal(false);
  const expandedId = signal<string | null>(null);

  const latestLoad = createLatestWins();
  let mounted = true;
  let requestSeq = 0;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let lastCommittedSearch = "";

  const clearSearchTimer = () => {
    if (searchTimer !== undefined) {
      clearTimeout(searchTimer);
      searchTimer = undefined;
    }
  };

  const load = async () => {
    const seq = ++requestSeq;
    loading.set(true);
    try {
      const sort = tableSort();
      const sortBy =
        sort &&
        (sort.key === "symbol" ||
          sort.key === "name" ||
          sort.key === "price" ||
          sort.key === "market")
          ? (sort.key as InstrumentSortBy)
          : null;
      const sortDir = sortBy ? (sort?.direction === "ascending" ? "asc" : "desc") : null;
      const outcome = await latestLoad.run(
        () =>
          LedgerInvestment.listInstruments({
            search: search().trim() || null,
            market: (market() || null) as MarketType | null,
            only_invested: onlyInvested() ? true : null,
            page: page(),
            page_size: PAGE_SIZE,
            sort_by: sortBy,
            sort_dir: sortDir,
          }) as Promise<InstrumentListResult>,
      );
      if (!mounted || outcome.stale || seq !== requestSeq) return;
      instruments.set(outcome.value.items);
      total.set(outcome.value.total);
      error.set(null);
    } catch (err) {
      if (!mounted || seq !== requestSeq) return;
      error.set(reportAppError(err));
    } finally {
      if (mounted && seq === requestSeq) loading.set(false);
    }
  };

  const scheduleSearch = (immediate = false) => {
    clearSearchTimer();
    if (composing()) return;
    const delay = SEARCH_DEBOUNCE_MS;
    if (immediate || delay <= 0) {
      lastCommittedSearch = search().trim();
      page.set(1);
      void load();
      return;
    }
    searchTimer = setTimeout(() => {
      searchTimer = undefined;
      if (!mounted || composing()) return;
      lastCommittedSearch = search().trim();
      page.set(1);
      void load();
    }, delay);
  };

  const handleSearchComposition = (e: { composing: boolean; text: string }) => {
    composing.set(Boolean(e.composing));
    if (e.composing) {
      clearSearchTimer();
      return;
    }
    if (search().trim() === lastCommittedSearch) return;
    scheduleSearch(true);
  };

  const handleSearchChange = (e: { value?: string; text?: string }) => {
    search.set(String(e.value ?? e.text ?? ""));
    if (!composing()) scheduleSearch(false);
  };

  const handleSearchSubmit = () => {
    if (!composing()) scheduleSearch(true);
  };

  void load();
  const ledgerSub = subscribeLedgerChanged(
    () => {
      void load();
    },
    {
      scopes: ["instruments", "holdings", "transactions", "prices", "currencies"],
      includePricesChanged: true,
    },
  );
  const reloadManual = () => {
    clearSearchTimer();
    ledgerSub.markRefreshed();
    return load();
  };
  cleanup(() => {
    mounted = false;
    clearSearchTimer();
    latestLoad.cancel();
    ledgerSub.unsubscribe();
  });

  const runSync = async () => {
    if (syncing()) return;
    syncing.set(true);
    try {
      await LedgerSync.syncInstrumentInfo();
      toastSuccess(t("investments.browser.syncInstrumentInfo"));
      await reloadManual();
    } catch (err) {
      toastError(reportAppError(err));
    } finally {
      syncing.set(false);
    }
  };

  const confirmDelete = async () => {
    const row = deleteTarget();
    if (!row || deleting()) return;
    deleting.set(true);
    const label = row.name || row.symbol;
    try {
      await LedgerInvestment.deleteInstrument(row.id);
      deleteTarget.set(null);
      toastSuccess(t("investments.browser.deleteSuccess", { name: label }));
      await reloadManual();
      if (mounted && instruments().length === 0 && page() > 1) {
        page.set(page() - 1);
        await reloadManual();
      }
    } catch (err) {
      toastError(t("investments.browser.deleteFailed", { message: reportAppError(err) }));
    } finally {
      deleting.set(false);
    }
  };

  const hasActiveFilter = () => search().trim() !== "" || market() !== "" || onlyInvested();
  const pageCount = () => Math.max(1, Math.ceil(total() / PAGE_SIZE));

  const marketOptions = () => [
    { value: "", title: t("investments.browser.allMarkets") },
    ...MARKET_FILTER_TYPES.map((v) => ({ value: v, title: t(`investments.market.${v}`) })),
  ];

  const columns: DataTableColumn[] = [
    { key: "symbol", title: t("investments.browser.columns.symbol"), width: 88, sortable: true },
    {
      key: "name",
      title: t("investments.browser.columns.name"),
      width: 140,
      grow: 1,
      sortable: true,
    },
    { key: "priceChannel", title: t("investments.browser.columns.priceSource"), width: 76 },
    {
      key: "price",
      title: t("investments.browser.columns.price"),
      width: 90,
      align: "end",
      sortable: true,
      renderCell: (cell) => (
        <View class="flex-1 flex-row items-center justify-end">
          <Text class="text-[12px] tabular-nums text-foreground">{cell.text}</Text>
        </View>
      ),
    },
    { key: "market", title: t("investments.browser.columns.market"), width: 64, sortable: true },
    { key: "type", title: t("investments.browser.columns.type"), width: 62 },
    { key: "currency", title: t("investments.browser.columns.currency"), width: 56 },
    {
      key: "quote",
      title: t("investments.browser.columns.quote"),
      width: 64,
      renderCell: (cell) => {
        const row = instruments()[cell.row];
        if (!row || row.price_channel !== "manual") {
          return (
            <View class="flex-1 justify-center">
              <Text class="text-[12px] text-muted-foreground">-</Text>
            </View>
          );
        }
        return (
          <View class="flex-1 flex-row items-center">
            <Button
              testID={`quote-${row.symbol}`}
              class="h-6 px-2 rounded-[5px] border border-border bg-secondary hover:bg-accent items-center justify-center"
              onPress={() =>
                quoteTarget.set({
                  id: row.id,
                  symbol: row.symbol,
                  currency_code: row.currency_code,
                })
              }
            >
              <Text class="text-[11px] text-secondary-foreground">
                {t("investments.browser.quoteAction")}
              </Text>
            </Button>
          </View>
        );
      },
    },
    {
      key: "invested",
      title: t("investments.browser.columns.invested"),
      width: 64,
      renderCell: (cell) => {
        const row = instruments()[cell.row];
        if (!row || !row.invested) {
          return (
            <View class="flex-1 justify-center">
              <Text class="text-[12px] text-muted-foreground">-</Text>
            </View>
          );
        }
        return (
          <View class="flex-1 flex-row items-center">
            <View class="px-2 h-5 rounded-full bg-success/15 border border-success/30 justify-center">
              <Text class="text-[11px] text-success">{t("investments.browser.investedTag")}</Text>
            </View>
          </View>
        );
      },
    },
    {
      key: "actions",
      title: t("investments.browser.columns.actions"),
      width: 108,
      renderCell: (cell) => {
        const row = instruments()[cell.row];
        if (!row || row.source !== "manual") {
          return (
            <View class="flex-1 justify-center">
              <Text class="text-[12px] text-muted-foreground">-</Text>
            </View>
          );
        }
        return (
          <View class="flex-1 flex-row items-center gap-1">
            <Button
              testID={`edit-instrument-${row.symbol}`}
              class="h-6 px-2 rounded-[5px] hover:bg-accent items-center justify-center"
              onPress={() => editTarget.set(row)}
            >
              <Text class="text-[11px] text-foreground">{t("investments.browser.editAction")}</Text>
            </Button>
            <Button
              testID={`delete-instrument-${row.symbol}`}
              class="h-6 px-2 rounded-[5px] hover:bg-destructive/12 items-center justify-center"
              onPress={() => deleteTarget.set(row)}
            >
              <Text class="text-[11px] text-destructive">
                {t("investments.browser.deleteAction")}
              </Text>
            </Button>
          </View>
        );
      },
    },
  ];

  const tableData = () =>
    instruments().map((row) => ({
      id: row.id,
      symbol: row.symbol,
      name: row.name ?? "-",
      priceChannel: enumLabel("priceChannel", INSTRUMENT_PRICE_CHANNELS, row.price_channel),
      price:
        row.price_cents === null || row.price_cents === undefined
          ? "-"
          : formatPrice(row.price_cents, currencyByCode(row.currency_code)),
      market: enumLabel("market", MARKET_TYPES, row.market),
      type: enumLabel("type", INSTRUMENT_TYPES, row.type),
      currency: row.currency_code,
      quote: "",
      invested: "",
      actions: "",
    }));

  const renderEmpty = () => (
    <View
      testID={hasActiveFilter() ? "instruments-no-match" : "instruments-empty"}
      class="py-10 items-center"
    >
      <Text class="text-[12px] text-muted-foreground">
        {hasActiveFilter()
          ? t("investments.browser.filterNoMatch")
          : t("investments.browser.empty")}
      </Text>
    </View>
  );

  const renderMobileInstrumentList = () => (
    <If
      when={instruments().length === 0}
      else={
        <View testID="instruments-mobile-list" class="px-3">
          <Each of={instruments()} key={(item) => item.id}>
            {(itemGetter) => {
              const row = itemGetter();
              const expanded = () => expandedId() === row.id;
              const marketLabel = enumLabel("market", MARKET_TYPES, row.market);
              const typeLabel = enumLabel("type", INSTRUMENT_TYPES, row.type);
              const channelLabel = enumLabel(
                "priceChannel",
                INSTRUMENT_PRICE_CHANNELS,
                row.price_channel,
              );
              const priceText =
                row.price_cents === null || row.price_cents === undefined
                  ? "-"
                  : formatPrice(row.price_cents, currencyByCode(row.currency_code));
              const hasActions = row.price_channel === "manual" || row.source === "manual";

              return (
                <View class="border-b border-border/50">
                  <Button
                    testID={`instrument-row-${row.symbol}`}
                    class="w-full min-h-12 py-3 px-0.5 flex-row items-center justify-between gap-3 active:bg-accent/40"
                    onPress={() => {
                      expandedId.set(expanded() ? null : row.id);
                    }}
                  >
                    <View class="flex-1 min-w-0 gap-1">
                      <View class="flex-row items-center gap-1.5 min-w-0">
                        <Text class="text-[14px] font-medium text-foreground truncate flex-1 min-w-0">
                          {row.name ?? row.symbol}
                        </Text>
                        <If when={row.invested}>
                          <View class="px-1.5 h-[18px] rounded-full bg-success/15 border border-success/30 flex-row items-center shrink-0">
                            <Text class="text-[10px] leading-[12px] text-success whitespace-nowrap">
                              {t("investments.browser.investedTag")}
                            </Text>
                          </View>
                        </If>
                      </View>
                      <View class="flex-row items-center gap-1.5 min-w-0">
                        <Text class="text-[11px] font-medium text-primary shrink-0">
                          {row.symbol}
                        </Text>
                        <Text class="text-[11px] text-muted-foreground shrink-0">·</Text>
                        <Text class="text-[11px] text-muted-foreground shrink-0">{typeLabel}</Text>
                        <Text class="text-[11px] text-muted-foreground shrink-0">·</Text>
                        <Text class="text-[11px] text-muted-foreground truncate flex-1 min-w-0">
                          {channelLabel}
                        </Text>
                      </View>
                    </View>

                    <View class="items-end gap-1 shrink-0">
                      <Text class="text-[14px] font-semibold tabular-nums text-foreground whitespace-nowrap">
                        {priceText}
                      </Text>
                      <Text class="text-[11px] text-muted-foreground whitespace-nowrap">
                        {row.currency_code}
                      </Text>
                    </View>
                  </Button>

                  <If when={expanded()}>
                    <View
                      testID={`instrument-detail-${row.symbol}`}
                      class="px-2.5 pb-3 pt-2.5 rounded-[8px] bg-muted/35 mb-2 gap-2.5"
                    >
                      <View class="flex-row gap-3">
                        <View class="flex-1 min-w-0 gap-0.5">
                          <Text class="text-[11px] text-muted-foreground">
                            {t("investments.browser.columns.market")}
                          </Text>
                          <Text class="text-[12px] font-medium text-foreground">{marketLabel}</Text>
                        </View>
                        <View class="flex-1 min-w-0 gap-0.5">
                          <Text class="text-[11px] text-muted-foreground">
                            {t("investments.browser.columns.priceSource")}
                          </Text>
                          <Text class="text-[12px] font-medium text-foreground">
                            {channelLabel}
                          </Text>
                        </View>
                      </View>
                      <View class="flex-row gap-3">
                        <View class="flex-1 min-w-0 gap-0.5">
                          <Text class="text-[11px] text-muted-foreground">
                            {t("investments.browser.columns.type")}
                          </Text>
                          <Text class="text-[12px] font-medium text-foreground">{typeLabel}</Text>
                        </View>
                        <View class="flex-1 min-w-0 gap-0.5">
                          <Text class="text-[11px] text-muted-foreground">
                            {t("investments.browser.columns.currency")}
                          </Text>
                          <Text class="text-[12px] font-medium text-foreground">
                            {row.currency_code}
                          </Text>
                        </View>
                      </View>

                      <If when={hasActions}>
                        <View class="flex-row items-center justify-end gap-2">
                          <If when={row.price_channel === "manual"}>
                            <Button
                              testID={`quote-${row.symbol}`}
                              class="min-h-12 py-1 px-3 rounded-[6px] border border-primary/40 bg-primary/10 active:bg-primary/20 items-center justify-center"
                              onPress={() =>
                                quoteTarget.set({
                                  id: row.id,
                                  symbol: row.symbol,
                                  currency_code: row.currency_code,
                                })
                              }
                            >
                              <Text class="text-[12px] font-medium text-primary">
                                {t("investments.browser.quoteAction")}
                              </Text>
                            </Button>
                          </If>
                          <If when={row.source === "manual"}>
                            <Button
                              testID={`edit-instrument-${row.symbol}`}
                              class="min-h-12 py-1 px-3 rounded-[6px] border border-border bg-card active:bg-accent items-center justify-center"
                              onPress={() => editTarget.set(row)}
                            >
                              <Text class="text-[12px] font-medium text-foreground">
                                {t("investments.browser.editAction")}
                              </Text>
                            </Button>
                            <Button
                              testID={`delete-instrument-${row.symbol}`}
                              class="min-h-12 py-1 px-3 rounded-[6px] border border-destructive/30 bg-destructive/10 active:bg-destructive/20 items-center justify-center"
                              onPress={() => deleteTarget.set(row)}
                            >
                              <Text class="text-[12px] font-medium text-destructive">
                                {t("investments.browser.deleteAction")}
                              </Text>
                            </Button>
                          </If>
                        </View>
                      </If>
                    </View>
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
      }
    >
      {renderEmpty()}
    </If>
  );

  return (
    <View testID="instrument-browser-panel" class="gap-3 pb-4">
      <If
        when={isPhoneTier()}
        else={
          <View
            testID="instruments-top-bar"
            class="rounded-[12px] border border-border bg-card px-4 py-3 flex-row flex-wrap items-center justify-between gap-2"
          >
            <View class="flex-row flex-wrap items-center gap-2">
              <Input
                testID="instruments-search"
                value={search()}
                placeholder={t("investments.browser.searchPlaceholder")}
                class="min-h-8 py-1 w-[220px] rounded-[6px] border border-border/80 bg-background px-2.5 text-[12px] text-foreground placeholder:text-muted-foreground"
                onCompositionChange={handleSearchComposition}
                onChange={handleSearchChange}
                onSubmit={handleSearchSubmit}
              />
              <View class="w-[140px]">
                <SingleSelect
                  name="instruments-market-filter"
                  triggerTestID="instruments-market-filter"
                  items={marketOptions()}
                  value={market}
                  onChange={(v) => {
                    clearSearchTimer();
                    market.set(v);
                    page.set(1);
                    void load();
                  }}
                />
              </View>
              <Button
                testID="only-invested-switch"
                class={`min-h-8 py-1 px-2.5 rounded-[6px] border items-center justify-center ${
                  onlyInvested()
                    ? "border-primary bg-primary/12"
                    : "border-border bg-background hover:bg-accent"
                }`}
                onPress={() => {
                  clearSearchTimer();
                  const next = !onlyInvested();
                  onlyInvested.set(next);
                  saveOnlyInvestedPref(next);
                  page.set(1);
                  void load();
                }}
              >
                <Text
                  class={`text-[12px] whitespace-nowrap ${
                    onlyInvested() ? "text-primary font-medium" : "text-muted-foreground"
                  }`}
                >
                  {onlyInvested() ? "✓ " : ""}
                  {t("investments.browser.onlyInvested")}
                </Text>
              </Button>
            </View>

            <View class="flex-row flex-wrap items-center gap-2">
              <InvestmentGuideButton tab="instruments" testID="instruments-guide-btn" />
              <Button
                testID="add-instrument"
                class="min-h-8 py-1 px-3 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent"
                onPress={() => addOpen.set(true)}
              >
                <Text class="text-[12px] text-secondary-foreground whitespace-nowrap">
                  {t("investments.browser.addInstrument")}
                </Text>
              </Button>
              <Button
                testID="sync-instrument-info"
                disabled={syncing()}
                class="min-h-8 py-1 px-3 rounded-[6px] bg-primary items-center justify-center disabled:opacity-50"
                onPress={() => {
                  void runSync();
                }}
              >
                <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                  {t("investments.browser.syncInstrumentInfo")}
                </Text>
              </Button>
            </View>
          </View>
        }
      >
        <View class="gap-2">
          <Input
            testID="instruments-search"
            value={search()}
            placeholder={t("investments.browser.searchPlaceholder")}
            class="h-9 w-full rounded-[8px] border border-border/80 bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground"
            onCompositionChange={handleSearchComposition}
            onChange={handleSearchChange}
            onSubmit={handleSearchSubmit}
          />

          <View class="flex-row items-center gap-2 min-w-0">
            <View class="flex-1 min-w-0">
              <SingleSelect
                name="instruments-market-filter"
                triggerTestID="instruments-market-filter"
                items={marketOptions()}
                value={market}
                onChange={(v) => {
                  clearSearchTimer();
                  market.set(v);
                  page.set(1);
                  void load();
                }}
              />
            </View>
            <Button
              testID="only-invested-switch"
              class={`h-8 px-3 rounded-[6px] border items-center justify-center shrink-0 ${
                onlyInvested()
                  ? "border-primary bg-primary/12"
                  : "border-border bg-background active:bg-accent"
              }`}
              onPress={() => {
                clearSearchTimer();
                const next = !onlyInvested();
                onlyInvested.set(next);
                saveOnlyInvestedPref(next);
                page.set(1);
                void load();
              }}
            >
              <Text
                class={`text-[12px] whitespace-nowrap ${
                  onlyInvested() ? "text-primary font-medium" : "text-muted-foreground"
                }`}
              >
                {onlyInvested() ? "✓ " : ""}
                {t("investments.browser.onlyInvested")}
              </Text>
            </Button>
          </View>

          <View class="flex-row items-center gap-2 min-w-0">
            <InvestmentGuideButton tab="instruments" testID="instruments-guide-btn" compact />
            <Button
              testID="add-instrument"
              class="flex-1 h-9 px-3 rounded-[6px] border border-border bg-secondary items-center justify-center active:bg-accent"
              onPress={() => addOpen.set(true)}
            >
              <Text class="text-[12px] font-medium text-secondary-foreground whitespace-nowrap">
                {t("investments.browser.addInstrument")}
              </Text>
            </Button>
            <Button
              testID="sync-instrument-info"
              disabled={syncing()}
              class="flex-1 h-9 px-3 rounded-[6px] bg-primary items-center justify-center disabled:opacity-50"
              onPress={() => {
                void runSync();
              }}
            >
              <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                {t("investments.browser.syncInstrumentInfo")}
              </Text>
            </Button>
          </View>
        </View>
      </If>

      <If when={error() !== null}>
        <SlotAlert
          testID="instruments-error"
          message={error() ?? ""}
          onRetry={() => {
            void load();
          }}
          retryTestID="instruments-retry"
        />
      </If>

      <View
        class={`rounded-[12px] bg-card overflow-hidden ${
          isPhoneTier() ? "" : "border border-border"
        }`}
      >
        <If
          when={isPhoneTier()}
          else={
            <ScrollableDataTable
              testID="instruments-data-table"
              columns={columns}
              data={tableData()}
              sort={tableSort()}
              onSortChange={(e) => {
                tableSort.set(e.sort);
                page.set(1);
                void load();
              }}
              rowHeight={36}
              headerHeight={32}
              stripe
              loading={loading()}
              class="w-full"
              style={{ height: Math.max(220, Math.min(540, instruments().length * 36 + 38)) }}
              classes={{
                header: "bg-muted/60 border-b border-border/80",
                headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                row: "border-b border-border/40",
                rowOdd: "bg-muted/25",
                rowHover: "bg-accent/50",
                cell: "text-[12px] text-foreground px-2.5",
              }}
              empty={renderEmpty()}
            />
          }
        >
          {renderMobileInstrumentList()}
        </If>

        <If when={pageCount() > 1}>
          <If
            when={isPhoneTier()}
            else={
              <View class="px-3.5 py-2 border-t border-border/70 flex-row items-center justify-end gap-2">
                <Button
                  class="h-7 px-2 rounded-[6px] border border-border bg-background hover:bg-accent disabled:opacity-40 items-center justify-center"
                  disabled={page() <= 1}
                  onPress={() => {
                    page.set(Math.max(1, page() - 1));
                    void load();
                  }}
                >
                  <Text class="text-[11px] text-foreground">‹</Text>
                </Button>
                <Text class="text-[11px] text-muted-foreground tabular-nums">
                  {page()} / {pageCount()}
                </Text>
                <Button
                  class="h-7 px-2 rounded-[6px] border border-border bg-background hover:bg-accent disabled:opacity-40 items-center justify-center"
                  disabled={page() >= pageCount()}
                  onPress={() => {
                    page.set(Math.min(pageCount(), page() + 1));
                    void load();
                  }}
                >
                  <Text class="text-[11px] text-foreground">›</Text>
                </Button>
              </View>
            }
          >
            <View class="px-3 py-2 border-t border-border/60 bg-background/50 flex-row items-center justify-between gap-2">
              <Button
                class="h-9 px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 active:bg-accent items-center justify-center"
                disabled={page() <= 1}
                onPress={() => {
                  page.set(Math.max(1, page() - 1));
                  void load();
                }}
              >
                <Text class="text-[12px] text-foreground whitespace-nowrap">‹ 上一页</Text>
              </Button>
              <Text class="text-[11px] font-medium text-foreground tabular-nums">
                {page()} / {pageCount()}
              </Text>
              <Button
                class="h-9 px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 active:bg-accent items-center justify-center"
                disabled={page() >= pageCount()}
                onPress={() => {
                  page.set(Math.min(pageCount(), page() + 1));
                  void load();
                }}
              >
                <Text class="text-[12px] text-foreground whitespace-nowrap">下一页 ›</Text>
              </Button>
            </View>
          </If>
        </If>
      </View>

      <AddInstrumentModal
        open={addOpen}
        onOpenChange={(next) => addOpen.set(next)}
        onAdded={(msg) => {
          toastSuccess(msg);
          page.set(1);
          void reloadManual();
        }}
      />

      <EditInstrumentModal
        open={() => editTarget() !== null}
        instrument={editTarget}
        onOpenChange={(next) => {
          if (!next) editTarget.set(null);
        }}
        onUpdated={(msg) => {
          toastSuccess(msg);
          void reloadManual();
        }}
      />

      <ManualPriceModal
        open={() => quoteTarget() !== null}
        instrument={quoteTarget}
        onOpenChange={(next) => {
          if (!next) quoteTarget.set(null);
        }}
        onQuoted={(msg) => {
          toastSuccess(msg);
          void reloadManual();
        }}
      />

      <AppDialog
        name="delete-instrument"
        testID="delete-instrument-dialog"
        open={() => deleteTarget() !== null}
        onOpenChange={(next) => {
          if (!next && !deleting()) deleteTarget.set(null);
        }}
      >
        <ModalCard testID="delete-instrument-dialog-card" width={400} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("investments.browser.deleteTitle")}
          </Text>
          <If when={deleteTarget() !== null}>
            <Text class="text-[12px] text-muted-foreground leading-[18px]">
              {t("investments.browser.deleteContent", {
                name: deleteTarget()!.name || deleteTarget()!.symbol,
              })}
            </Text>
          </If>
          <View class="flex-row items-center justify-end gap-2 pt-1">
            <Button
              disabled={deleting()}
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center`}
              onPress={() => deleteTarget.set(null)}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {t("investments.browser.deleteCancel")}
              </Text>
            </Button>
            <Button
              testID="confirm-delete-instrument"
              disabled={deleting()}
              class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-destructive items-center justify-center`}
              onPress={() => {
                void confirmDelete();
              }}
            >
              <Text class="text-[12px] font-medium text-destructive-foreground">
                {t("investments.browser.deleteConfirm")}
              </Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>
    </View>
  );
}
