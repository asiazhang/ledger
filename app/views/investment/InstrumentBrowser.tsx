import {
  cleanup,
  fontScale,
  keymap,
  platform,
  Scroll,
  signal,
  Text,
  View,
  type InputRef,
} from "nsh";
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
  type InstrumentType,
  type MarketType,
} from "../../types";
import { AppDialog, ModalCard, ScrollableDataTable, SingleSelect } from "../../components";
import { SlotAlert } from "../dashboard/DashboardParts";
import { openOverlayNames } from "../../overlayRegistry";
import { reportAppError } from "../../state/desktop";
import { currencyByCode, subscribeLedgerChanged } from "../../state/referenceStore";
import {
  isMobileTier,
  isPhoneTier,
  showShortcutHints,
  touchControlHeight,
} from "../../state/responsive";
import { bindViewShortcuts, GUIDE_SHORTCUT, SEARCH_SHORTCUT } from "../../state/shortcuts";
import { toastError, toastSuccess } from "../../state/toast";
import { AddInstrumentModal } from "./AddInstrumentModal";
import { EditInstrumentModal } from "./EditInstrumentModal";
import {
  drillToInstrumentLedger,
  formatInstrumentSyncMessage,
  instrumentDisplayLabel,
  instrumentSyncBusy,
  instrumentSyncProgress,
  instrumentsMarket,
  instrumentsPage,
  instrumentsSearch,
  instrumentsSort,
  instrumentsType,
  loadOnlyInvestedPref,
  saveOnlyInvestedPref,
} from "./investmentHelpers";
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

function isInstrumentSortKey(key: string): key is InstrumentSortBy {
  return key === "symbol" || key === "name" || key === "price" || key === "market";
}

export function InstrumentBrowser(
  props: {
    embedded?: boolean;
    onDrillToLedger?: () => void;
    onTotalChange?: (total: number) => void;
  } = {},
) {
  const instruments = signal<Instrument[]>([]);
  const total = signal(0);
  const composing = signal(false);
  const onlyInvested = signal(loadOnlyInvestedPref());
  const loading = signal(false);
  const error = signal<string | null>(null);

  const addOpen = signal(false);
  const guideOpen = signal(false);
  const editTarget = signal<Instrument | null>(null);
  const quoteTarget = signal<PriceQuoteTarget | null>(null);
  const deleteTarget = signal<Instrument | null>(null);
  const deleting = signal(false);
  const expandedId = signal<string | null>(null);
  let searchInputRef: InputRef | undefined;

  const latestLoad = createLatestWins();
  let mounted = true;
  let requestSeq = 0;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let lastCommittedSearch = instrumentsSearch().trim();

  const scale = () => fontScale();
  const tableRowHeight = () => Math.round(14 + 26 * scale());
  const tableHeaderHeight = () => Math.round(10 + 22 * scale());

  const clearSearchTimer = () => {
    if (searchTimer !== undefined) {
      clearTimeout(searchTimer);
      searchTimer = undefined;
    }
  };

  const load = async () => {
    const seq = ++requestSeq;
    const committedSearch = instrumentsSearch().trim();
    lastCommittedSearch = committedSearch;
    loading.set(true);
    try {
      const sort = instrumentsSort();
      const sortBy = sort ? sort.key : null;
      const sortDir = sortBy ? (sort?.direction === "ascending" ? "asc" : "desc") : null;
      const outcome = await latestLoad.run(
        () =>
          LedgerInvestment.listInstruments({
            search: committedSearch || null,
            market: (instrumentsMarket() || null) as MarketType | null,
            type: (instrumentsType() || null) as InstrumentType | null,
            only_invested: onlyInvested() ? true : null,
            page: instrumentsPage(),
            page_size: PAGE_SIZE,
            sort_by: sortBy,
            sort_dir: sortDir,
          }) as Promise<InstrumentListResult>,
      );
      if (!mounted || outcome.stale || seq !== requestSeq) return;
      instruments.set(outcome.value.items);
      total.set(outcome.value.total);
      props.onTotalChange?.(outcome.value.total);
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
    if (immediate) {
      instrumentsPage.set(1);
      void load();
      return;
    }
    searchTimer = setTimeout(() => {
      searchTimer = undefined;
      if (!mounted || composing()) return;
      instrumentsPage.set(1);
      void load();
    }, SEARCH_DEBOUNCE_MS);
  };

  const handleSearchComposition = (e: { composing: boolean; text: string }) => {
    composing.set(Boolean(e.composing));
    if (e.composing) {
      clearSearchTimer();
      return;
    }
    if (instrumentsSearch().trim() === lastCommittedSearch) return;
    scheduleSearch(true);
  };

  const handleSearchChange = (e: { value?: string; text?: string }) => {
    instrumentsSearch.set(String(e.value ?? e.text ?? ""));
    if (!composing()) scheduleSearch(false);
  };

  const handleSearchSubmit = () => {
    if (!composing()) scheduleSearch(true);
  };

  const pageCount = () => Math.max(1, Math.ceil(total() / PAGE_SIZE));

  const stepPage = (dir: -1 | 1) => {
    const target = instrumentsPage() + dir;
    if (target < 1 || target > pageCount()) return;
    instrumentsPage.set(target);
    void load();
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
  const toggleOnlyInvested = () => {
    clearSearchTimer();
    const next = !onlyInvested();
    onlyInvested.set(next);
    saveOnlyInvestedPref(next);
    instrumentsPage.set(1);
    void load();
  };
  const isInstrumentsModalTop = () => {
    const names = openOverlayNames();
    return names[names.length - 1] === "dialog:instruments-manager";
  };
  const unbindShortcuts = props.embedded
    ? platform.desktop
      ? keymap.bind(
          {
            [SEARCH_SHORTCUT]: () => {
              if (!isInstrumentsModalTop()) return;
              searchInputRef?.focus();
            },
            a: () => {
              if (!isInstrumentsModalTop()) return;
              addOpen.set(true);
            },
            s: () => {
              if (!isInstrumentsModalTop()) return;
              void runSync();
            },
            h: () => {
              if (!isInstrumentsModalTop()) return;
              toggleOnlyInvested();
            },
            [GUIDE_SHORTCUT]: () => {
              if (!isInstrumentsModalTop()) return;
              guideOpen.set(true);
            },
            "[": () => {
              if (!isInstrumentsModalTop()) return;
              stepPage(-1);
            },
            "]": () => {
              if (!isInstrumentsModalTop()) return;
              stepPage(1);
            },
          },
          { when: "notEditing" },
        )
      : () => {}
    : bindViewShortcuts(
        {
          [SEARCH_SHORTCUT]: () => {
            searchInputRef?.focus();
          },
          a: () => addOpen.set(true),
          s: () => {
            void runSync();
          },
          h: () => toggleOnlyInvested(),
          [GUIDE_SHORTCUT]: () => guideOpen.set(true),
          "[": () => stepPage(-1),
          "]": () => stepPage(1),
        },
        { when: () => true },
      );
  cleanup(() => {
    mounted = false;
    clearSearchTimer();
    latestLoad.cancel();
    ledgerSub.unsubscribe();
    unbindShortcuts();
  });

  const runSync = async () => {
    if (instrumentSyncBusy()) return;
    instrumentSyncBusy.set(true);
    try {
      const result = await LedgerSync.syncInstrumentInfo();
      toastSuccess(formatInstrumentSyncMessage(result));
      await reloadManual();
    } catch (err) {
      toastError(t("investments.sync.failed", { message: reportAppError(err) }));
    } finally {
      instrumentSyncBusy.set(false);
      instrumentSyncProgress.set(null);
    }
  };

  const syncButtonLabel = () => {
    if (!instrumentSyncBusy()) return t("investments.browser.syncInstrumentInfo");
    const progress = instrumentSyncProgress();
    if (progress) {
      return t("investments.sync.progress", {
        done: progress.done,
        total: progress.total,
      });
    }
    return t("investments.browser.syncing");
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
      if (mounted && instruments().length === 0 && instrumentsPage() > 1) {
        instrumentsPage.set(instrumentsPage() - 1);
        await reloadManual();
      }
    } catch (err) {
      toastError(t("investments.browser.deleteFailed", { message: reportAppError(err) }));
    } finally {
      deleting.set(false);
    }
  };

  const hasActiveFilter = () =>
    instrumentsSearch().trim() !== "" ||
    instrumentsMarket() !== "" ||
    instrumentsType() !== "" ||
    onlyInvested();

  const clearFilters = () => {
    clearSearchTimer();
    instrumentsSearch.set("");
    instrumentsMarket.set("");
    instrumentsType.set("");
    onlyInvested.set(false);
    saveOnlyInvestedPref(false);
    instrumentsPage.set(1);
    void load();
  };

  const marketOptions = () => [
    { value: "", title: t("investments.browser.allMarkets") },
    ...MARKET_FILTER_TYPES.map((v) => ({ value: v, title: t(`investments.market.${v}`) })),
  ];

  const typeOptions = () => [
    { value: "", title: t("investments.browser.allTypes") },
    ...INSTRUMENT_TYPES.map((v) => ({ value: v, title: t(`investments.type.${v}`) })),
  ];

  const priceStatusTag = (row: Instrument) => {
    if (!row.price_stale) return null;
    return row.price_cents === null || row.price_cents === undefined
      ? t("investments.browser.missingPriceTag")
      : t("investments.browser.staleTag");
  };

  const tableSort = (): DataTableSort | null => {
    const current = instrumentsSort();
    return current ? { key: current.key, direction: current.direction } : null;
  };

  const columns: DataTableColumn[] = [
    { key: "symbol", title: t("investments.browser.columns.symbol"), width: 88, sortable: true },
    {
      key: "name",
      title: t("investments.browser.columns.name"),
      width: 140,
      grow: 1,
      sortable: true,
    },
    { key: "priceChannel", title: t("investments.browser.columns.priceSource"), width: 78 },
    {
      key: "price",
      title: t("investments.browser.columns.price"),
      width: 118,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const row = instruments()[cell.row];
        if (!row) {
          return (
            <View class="flex-1 flex-row items-center justify-end">
              <Text class="text-[12px] tabular-nums text-foreground">{cell.text}</Text>
            </View>
          );
        }
        const staleTag = priceStatusTag(row);
        return (
          <View class="flex-1 justify-center items-end gap-0.5">
            <View class="flex-row items-center gap-1">
              <If when={staleTag !== null}>
                <View class="px-1.5 h-4 rounded-full bg-warning/15 border border-warning/35 justify-center shrink-0">
                  <Text class="text-[9px] leading-[12px] text-warning whitespace-nowrap">
                    {staleTag ?? ""}
                  </Text>
                </View>
              </If>
              <Text
                class={`text-[12px] tabular-nums ${
                  row.price_stale ? "text-warning" : "text-foreground"
                }`}
              >
                {cell.text}
              </Text>
            </View>
            <If when={Boolean(row.price_date)}>
              <Text class="text-[10px] leading-[12px] tabular-nums text-muted-foreground">
                {row.price_date ?? ""}
              </Text>
            </If>
          </View>
        );
      },
    },
    { key: "market", title: t("investments.browser.columns.market"), width: 102, sortable: true },
    { key: "type", title: t("investments.browser.columns.type"), width: 62 },
    { key: "currency", title: t("investments.browser.columns.currency"), width: 54 },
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
            <Button
              testID={`instrument-drill-ledger-${row.symbol}`}
              accessibilityLabel={t("investments.browser.viewLedger")}
              class="px-2 h-5 rounded-full bg-success/15 border border-success/30 hover:bg-success/25 items-center justify-center"
              onPress={() => {
                props.onDrillToLedger?.();
                drillToInstrumentLedger(row.id, null, instrumentDisplayLabel(row.symbol, row.name));
              }}
            >
              <Text class="text-[11px] text-success whitespace-nowrap">
                {t("investments.browser.investedTag")}
              </Text>
            </Button>
          </View>
        );
      },
    },
    {
      key: "actions",
      title: t("investments.browser.columns.actions"),
      width: 156,
      renderCell: (cell) => {
        const row = instruments()[cell.row];
        if (!row) return null;
        const canQuote = row.price_channel === "manual";
        const canManage = row.source === "manual";
        if (!canQuote && !canManage) {
          return (
            <View class="flex-1 justify-center">
              <Text class="text-[11px] text-muted-foreground whitespace-nowrap">
                {t("investments.browser.syncSourceTag")}
              </Text>
            </View>
          );
        }
        return (
          <View class="flex-1 flex-row items-center gap-1">
            <If when={canQuote}>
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
                <Text class="text-[11px] text-secondary-foreground whitespace-nowrap">
                  {t("investments.browser.quoteAction")}
                </Text>
              </Button>
            </If>
            <If when={canManage}>
              <Button
                testID={`edit-instrument-${row.symbol}`}
                class="h-6 px-2 rounded-[5px] hover:bg-accent items-center justify-center"
                onPress={() => editTarget.set(row)}
              >
                <Text class="text-[11px] text-foreground whitespace-nowrap">
                  {t("investments.browser.editAction")}
                </Text>
              </Button>
              <Button
                testID={`delete-instrument-${row.symbol}`}
                class="h-6 px-2 rounded-[5px] hover:bg-destructive/12 items-center justify-center"
                onPress={() => deleteTarget.set(row)}
              >
                <Text class="text-[11px] text-destructive whitespace-nowrap">
                  {t("investments.browser.deleteAction")}
                </Text>
              </Button>
            </If>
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
      invested: "",
      actions: "",
    }));

  const renderEmpty = () => (
    <View
      testID={hasActiveFilter() ? "instruments-no-match" : "instruments-empty"}
      class="py-10 items-center gap-3"
    >
      <Text class="text-[12px] text-muted-foreground">
        {hasActiveFilter()
          ? t("investments.browser.filterNoMatch")
          : t("investments.browser.empty")}
      </Text>
      <If
        when={hasActiveFilter()}
        else={
          <Button
            class="min-h-8 px-3 rounded-[6px] border border-border bg-secondary hover:bg-accent items-center justify-center"
            onPress={() => addOpen.set(true)}
          >
            <Text class="text-[12px] text-secondary-foreground whitespace-nowrap">
              {t("investments.browser.addInstrument")}
            </Text>
          </Button>
        }
      >
        <Button
          class="min-h-8 px-3 rounded-[6px] border border-border bg-secondary hover:bg-accent items-center justify-center"
          onPress={clearFilters}
        >
          <Text class="text-[12px] text-primary whitespace-nowrap">
            {t("transactions.filter.clear")}
          </Text>
        </Button>
      </If>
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
              const staleTag = priceStatusTag(row);
              const hasActions =
                row.price_channel === "manual" || row.source === "manual" || row.invested;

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
                        <If when={staleTag !== null}>
                          <View class="px-1.5 h-[18px] rounded-full bg-warning/15 border border-warning/35 flex-row items-center shrink-0">
                            <Text class="text-[10px] leading-[12px] text-warning whitespace-nowrap">
                              {staleTag ?? ""}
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
                      <Text
                        class={`text-[14px] font-semibold tabular-nums whitespace-nowrap ${
                          row.price_stale ? "text-warning" : "text-foreground"
                        }`}
                      >
                        {priceText}
                      </Text>
                      <Text class="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                        {row.price_date ?? row.currency_code}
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
                      <If when={Boolean(row.price_date)}>
                        <Text class="text-[11px] text-muted-foreground tabular-nums">
                          {t("investments.browser.priceDate", { date: row.price_date ?? "" })}
                        </Text>
                      </If>

                      <If when={hasActions}>
                        <View class="flex-row flex-wrap items-center justify-end gap-2">
                          <If when={row.invested}>
                            <Button
                              testID={`instrument-drill-ledger-${row.symbol}`}
                              class="min-h-12 py-1 px-3 rounded-[6px] border border-success/35 bg-success/10 active:bg-success/20 items-center justify-center"
                              onPress={() => {
                                props.onDrillToLedger?.();
                                drillToInstrumentLedger(
                                  row.id,
                                  null,
                                  instrumentDisplayLabel(row.symbol, row.name),
                                );
                              }}
                            >
                              <Text class="text-[12px] font-medium text-success">
                                {t("investments.browser.viewLedger")}
                              </Text>
                            </Button>
                          </If>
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
    <View
      testID="instrument-browser-panel"
      class={
        isPhoneTier()
          ? props.embedded
            ? "flex-1 min-h-0 px-3 py-3 gap-3"
            : "gap-3 pb-4"
          : props.embedded
            ? "flex-1 min-h-0 px-4 py-3 gap-2.5"
            : "flex-1 min-h-0 gap-2.5 pb-3"
      }
    >
      <If
        when={isPhoneTier()}
        else={
          <View
            testID="instruments-top-bar"
            class={
              props.embedded
                ? "flex-row flex-wrap items-center justify-between gap-2"
                : "rounded-[12px] border border-border bg-card px-4 py-3 flex-row flex-wrap items-center justify-between gap-2"
            }
          >
            <View class="flex-row flex-wrap items-center gap-2">
              <Input
                ref={(el) => {
                  searchInputRef = el;
                }}
                testID="instruments-search"
                value={instrumentsSearch()}
                placeholder={t("investments.browser.searchPlaceholder")}
                class="min-h-8 py-1 rounded-[6px] border border-border/80 bg-background px-2.5 text-[12px] text-foreground placeholder:text-muted-foreground"
                style={{ width: Math.round(210 * scale()) }}
                onCompositionChange={handleSearchComposition}
                onChange={handleSearchChange}
                onSubmit={handleSearchSubmit}
              />
              <View style={{ width: Math.round(156 * scale()) }}>
                <SingleSelect
                  name="instruments-market-filter"
                  triggerTestID="instruments-market-filter"
                  items={marketOptions()}
                  value={instrumentsMarket}
                  onChange={(v) => {
                    clearSearchTimer();
                    instrumentsMarket.set(v);
                    instrumentsPage.set(1);
                    void load();
                  }}
                />
              </View>
              <View style={{ width: Math.round(118 * scale()) }}>
                <SingleSelect
                  name="instruments-type-filter"
                  triggerTestID="instruments-type-filter"
                  items={typeOptions()}
                  value={instrumentsType}
                  onChange={(v) => {
                    clearSearchTimer();
                    instrumentsType.set(v);
                    instrumentsPage.set(1);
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
                onPress={toggleOnlyInvested}
              >
                <View class="flex-row items-baseline gap-1.5">
                  <Text
                    class={`text-[12px] whitespace-nowrap ${
                      onlyInvested() ? "text-primary font-medium" : "text-muted-foreground"
                    }`}
                  >
                    {onlyInvested() ? "✓ " : ""}
                    {t("investments.browser.onlyInvested")}
                  </Text>
                  <If when={showShortcutHints()}>
                    <Text class="text-[10px] text-muted-foreground whitespace-nowrap">h</Text>
                  </If>
                </View>
              </Button>
              <Button
                testID="instruments-clear-filters"
                disabled={!hasActiveFilter()}
                class="min-h-8 py-1 px-2.5 rounded-[6px] hover:bg-accent disabled:opacity-40 items-center justify-center"
                onPress={clearFilters}
              >
                <Text class="text-[12px] text-primary whitespace-nowrap">
                  {t("transactions.filter.clear")}
                </Text>
              </Button>
            </View>

            <View class="flex-row flex-wrap items-center gap-2">
              <InvestmentGuideButton
                tab="instruments"
                testID="instruments-guide-btn"
                open={guideOpen}
                onOpenChange={(next) => guideOpen.set(next)}
              />
              <Button
                testID="add-instrument"
                class="min-h-8 py-1 px-3 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent"
                onPress={() => addOpen.set(true)}
              >
                <View class="flex-row items-baseline gap-1.5">
                  <Text class="text-[12px] text-secondary-foreground whitespace-nowrap">
                    {t("investments.browser.addInstrument")}
                  </Text>
                  <If when={showShortcutHints()}>
                    <Text class="text-[10px] text-muted-foreground whitespace-nowrap">a</Text>
                  </If>
                </View>
              </Button>
              <Button
                testID="sync-instrument-info"
                disabled={instrumentSyncBusy()}
                class="min-h-8 py-1 px-3 rounded-[6px] bg-primary items-center justify-center disabled:opacity-50"
                onPress={() => {
                  void runSync();
                }}
              >
                <View class="flex-row items-baseline gap-1.5">
                  <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                    {syncButtonLabel()}
                  </Text>
                  <If when={showShortcutHints() && !instrumentSyncBusy()}>
                    <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">s</Text>
                  </If>
                </View>
              </Button>
            </View>
          </View>
        }
      >
        <View class="gap-2">
          <Input
            testID="instruments-search"
            value={instrumentsSearch()}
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
                value={instrumentsMarket}
                onChange={(v) => {
                  clearSearchTimer();
                  instrumentsMarket.set(v);
                  instrumentsPage.set(1);
                  void load();
                }}
              />
            </View>
            <View class="flex-1 min-w-0">
              <SingleSelect
                name="instruments-type-filter"
                triggerTestID="instruments-type-filter"
                items={typeOptions()}
                value={instrumentsType}
                onChange={(v) => {
                  clearSearchTimer();
                  instrumentsType.set(v);
                  instrumentsPage.set(1);
                  void load();
                }}
              />
            </View>
          </View>

          <View class="flex-row items-center gap-2 min-w-0">
            <Button
              testID="only-invested-switch"
              class={`flex-1 h-8 px-3 rounded-[6px] border items-center justify-center ${
                onlyInvested()
                  ? "border-primary bg-primary/12"
                  : "border-border bg-background active:bg-accent"
              }`}
              onPress={() => {
                clearSearchTimer();
                const next = !onlyInvested();
                onlyInvested.set(next);
                saveOnlyInvestedPref(next);
                instrumentsPage.set(1);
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
            <Button
              testID="instruments-clear-filters"
              disabled={!hasActiveFilter()}
              class="h-8 px-2.5 rounded-[6px] border border-border/70 bg-background active:bg-accent disabled:opacity-40 items-center justify-center shrink-0"
              onPress={clearFilters}
            >
              <Text class="text-[12px] text-primary whitespace-nowrap">
                {t("transactions.filter.clear")}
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
              disabled={instrumentSyncBusy()}
              class="flex-1 h-9 px-3 rounded-[6px] bg-primary items-center justify-center disabled:opacity-50"
              onPress={() => {
                void runSync();
              }}
            >
              <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                {syncButtonLabel()}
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
        class={
          isPhoneTier()
            ? props.embedded
              ? "flex-1 min-h-0 rounded-[12px] bg-card overflow-hidden"
              : "rounded-[12px] bg-card overflow-hidden"
            : "flex-1 min-h-[260px] rounded-[12px] border border-border bg-card overflow-hidden"
        }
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
                const next = e.sort;
                instrumentsSort.set(
                  next && isInstrumentSortKey(next.key) && next.direction
                    ? { key: next.key, direction: next.direction }
                    : null,
                );
                instrumentsPage.set(1);
                void load();
              }}
              rowHeight={tableRowHeight()}
              headerHeight={tableHeaderHeight()}
              fontSize={12}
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
              empty={renderEmpty()}
            />
          }
        >
          <If when={Boolean(props.embedded)} else={renderMobileInstrumentList()}>
            <Scroll class="flex-1 min-h-0">{renderMobileInstrumentList()}</Scroll>
          </If>
        </If>

        <If
          when={isPhoneTier()}
          else={
            <View
              testID="instruments-pagination"
              class="px-3 py-2 border-t border-border/70 bg-background/50 flex-row flex-wrap items-center justify-between gap-2"
            >
              <View class="flex-row flex-wrap items-center gap-2">
                <Button
                  testID="instruments-prev-page"
                  accessibilityLabel={t("common.prev")}
                  class={`px-3 rounded-[6px] border border-border bg-card hover:bg-accent disabled:opacity-40 items-center justify-center ${
                    isMobileTier() ? "min-h-9 py-1" : "min-h-7 py-1"
                  }`}
                  disabled={instrumentsPage() <= 1}
                  onPress={() => stepPage(-1)}
                >
                  <Text class="text-[11px] text-foreground whitespace-nowrap">
                    {showShortcutHints() ? `${t("common.prev")} [` : t("common.prev")}
                  </Text>
                </Button>
                <Text
                  testID="instruments-page-indicator"
                  class="text-[11px] text-foreground min-w-[76px] text-center tabular-nums whitespace-nowrap"
                >
                  {instrumentsPage()} / {pageCount()}
                </Text>
                <Button
                  testID="instruments-next-page"
                  accessibilityLabel={t("common.next")}
                  class={`px-3 rounded-[6px] border border-border bg-card hover:bg-accent disabled:opacity-40 items-center justify-center ${
                    isMobileTier() ? "min-h-9 py-1" : "min-h-7 py-1"
                  }`}
                  disabled={instrumentsPage() >= pageCount()}
                  onPress={() => stepPage(1)}
                >
                  <Text class="text-[11px] text-foreground whitespace-nowrap">
                    {showShortcutHints() ? `${t("common.next")} ]` : t("common.next")}
                  </Text>
                </Button>
                <Text
                  testID="instruments-total"
                  class="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap"
                >
                  {t("investments.ledger.total", { n: total() })}
                </Text>
              </View>
            </View>
          }
        >
          <If when={pageCount() > 1}>
            <View class="px-3 py-2 border-t border-border/60 bg-background/50 flex-row items-center justify-between gap-2">
              <Button
                class="h-9 px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 active:bg-accent items-center justify-center"
                disabled={instrumentsPage() <= 1}
                onPress={() => stepPage(-1)}
              >
                <Text class="text-[12px] text-foreground whitespace-nowrap">
                  ‹ {t("common.prev")}
                </Text>
              </Button>
              <Text class="text-[11px] font-medium text-foreground tabular-nums">
                {instrumentsPage()} / {pageCount()}
              </Text>
              <Button
                class="h-9 px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 active:bg-accent items-center justify-center"
                disabled={instrumentsPage() >= pageCount()}
                onPress={() => stepPage(1)}
              >
                <Text class="text-[12px] text-foreground whitespace-nowrap">
                  {t("common.next")} ›
                </Text>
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
          instrumentsPage.set(1);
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
            <View class="gap-1.5">
              <Text class="text-[12px] text-muted-foreground leading-[18px]">
                {t("investments.browser.deleteContent", {
                  name: deleteTarget()!.name || deleteTarget()!.symbol,
                })}
              </Text>
              <Text
                testID="delete-instrument-traded-hint"
                class={`text-[11px] leading-[16px] ${
                  deleteTarget()!.invested ? "text-warning" : "text-muted-foreground"
                }`}
              >
                {t("investments.browser.deleteTradedHint")}
              </Text>
            </View>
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
