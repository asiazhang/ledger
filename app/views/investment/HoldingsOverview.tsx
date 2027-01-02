import { cleanup, computed, fontScale, signal, Text, View, windowSize, type InputRef } from "nsh";
import { Button, Input, type DataTableColumn, type DataTableSort } from "nsh/base";
import { LedgerInvestment, LedgerSync } from "../../api";
import { t } from "nsh/i18n";
import { formatAmountFixed, formatPrice, formatQuantity, formatRate } from "../../money";
import {
  isMobileTier,
  isPhoneTier,
  showShortcutHints,
  touchControlHeight,
} from "../../state/responsive";
import { TX_PAGE_SIZE_OPTIONS } from "../../state/coreDomain";
import { bindViewShortcuts, SEARCH_SHORTCUT } from "../../state/shortcuts";
import { activeTheme, pnlSemanticColor } from "../../theme";
import type { Holding, InstrumentListResult, MoneyWeightedReturnSummary } from "../../types";
import { AppDialog, ModalCard, ScrollableDataTable, SingleSelect } from "../../components";
import { SlotAlert, SlotSkeleton } from "../dashboard/DashboardParts";
import { reportAppError } from "../../state/desktop";
import {
  INVESTMENT_LEDGER_SCOPES,
  accounts,
  baseCurrency,
  currencyByCode,
  subscribeLedgerChanged,
} from "../../state/referenceStore";
import { toastError, toastSuccess } from "../../state/toast";
import {
  INVESTED_INSTRUMENT_FETCH_LIMIT,
  drillToInstrumentLedger,
  filterHoldings,
  formatInstrumentSyncMessage,
  holdingUnitCostPrice,
  holdingUnrealizedPnlRate,
  holdingsAccountId,
  holdingsPage,
  holdingsPageSize,
  holdingsSearch,
  holdingsSorter,
  instrumentDisplayLabel,
  instrumentSyncBusy,
  instrumentSyncProgress,
  investmentsActiveTab,
  selectableInvestmentAccounts,
  sortHoldings,
  summarizeFilteredHoldings,
  toPortfolioRow,
  type HoldingsSortColumn,
  type PortfolioRow,
} from "./investmentHelpers";
import {
  currentInvestmentsCacheEpoch,
  readInvestmentsCache,
  writeInvestmentsCache,
} from "./investmentSnapshot";
import { InstrumentBrowser } from "./InstrumentBrowser";
import { ManualPriceModal, type PriceQuoteTarget } from "./ManualPriceModal";
import { InvestmentGuideButton } from "./InvestmentGuideModal";
import { MwrRateCell } from "./MwrRateCell";

export function HoldingsOverview() {
  const initial = readInvestmentsCache()?.holdings ?? null;
  const rows = signal<PortfolioRow[]>(initial?.rows ?? []);
  const loading = signal(false);
  const error = signal<string | null>(null);
  const truncated = signal(initial?.truncated ?? false);
  const mwr = signal<MoneyWeightedReturnSummary | null>(initial?.mwr ?? null);
  const mwrError = signal(false);
  const quoteTarget = signal<PriceQuoteTarget | null>(null);
  const instrumentsOpen = signal(false);
  const instrumentsTotal = signal<number | null>(null);
  const expandedHoldingId = signal<string | null>(null);
  let searchInputRef: InputRef | undefined;

  let mounted = true;
  let loadSeq = 0;

  const load = async () => {
    const seq = ++loadSeq;
    const epoch = currentInvestmentsCacheEpoch();
    loading.set(true);
    let nextRows: PortfolioRow[] | null = null;
    let nextTruncated: boolean | null = null;
    let nextMwr: MoneyWeightedReturnSummary | null = null;
    mwrError.set(false);
    const mwrPromise = (
      LedgerInvestment.moneyWeightedReturnSummary(null) as Promise<MoneyWeightedReturnSummary>
    )
      .then((mwrRes) => {
        if (!mounted || seq !== loadSeq || epoch !== currentInvestmentsCacheEpoch()) return;
        nextMwr = mwrRes;
        mwr.set(mwrRes);
        mwrError.set(false);
        writeInvestmentsCache(epoch, (cache) => {
          if (cache.holdings !== null) {
            cache.holdings.mwr = mwrRes;
          }
        });
      })
      .catch(() => {
        if (!mounted || seq !== loadSeq) return;
        mwrError.set(true);
      });
    try {
      const [holdingsRes, investedRes] = await Promise.allSettled([
        LedgerInvestment.listHoldings() as Promise<Holding[]>,
        LedgerInvestment.listInstruments({
          only_invested: true,
          page_size: INVESTED_INSTRUMENT_FETCH_LIMIT,
        }) as Promise<InstrumentListResult>,
      ]);
      if (!mounted || seq !== loadSeq) return;
      if (holdingsRes.status === "fulfilled" && investedRes.status === "fulfilled") {
        const instMap = new Map(investedRes.value.items.map((i) => [i.id, i]));
        const acctMap = new Map(accounts().map((a) => [a.id, a]));
        nextRows = holdingsRes.value.map((h) => toPortfolioRow(h, instMap, acctMap));
        nextTruncated = investedRes.value.total > investedRes.value.items.length;
        rows.set(nextRows);
        truncated.set(nextTruncated);
        error.set(null);
      } else {
        const reason =
          holdingsRes.status === "rejected"
            ? holdingsRes.reason
            : investedRes.status === "rejected"
              ? investedRes.reason
              : "加载失败";
        error.set(reportAppError(reason));
      }
      if (nextRows !== null) {
        writeInvestmentsCache(epoch, (cache) => {
          cache.holdings = {
            rows: nextRows!,
            truncated: nextTruncated ?? false,
            mwr: nextMwr ?? cache.holdings?.mwr ?? null,
          };
        });
      }
    } finally {
      if (mounted && seq === loadSeq) loading.set(false);
    }
    void mwrPromise;
  };

  void load();
  const ledgerSub = subscribeLedgerChanged(
    () => {
      void load();
    },
    {
      scopes: INVESTMENT_LEDGER_SCOPES,
      includePricesChanged: true,
    },
  );
  const reloadAfterWrite = () => {
    ledgerSub.markRefreshed();
    return load();
  };
  const stepPage = (dir: -1 | 1) => {
    const target = holdingsPage() + dir;
    if (target < 1 || target > pageCount()) return;
    holdingsPage.set(target);
  };
  const unbindShortcuts = bindViewShortcuts(
    {
      [SEARCH_SHORTCUT]: () => {
        searchInputRef?.focus();
      },
      i: () => instrumentsOpen.set(true),
      s: () => {
        void runSync();
      },
      "[": () => stepPage(-1),
      "]": () => stepPage(1),
      escape: () => {
        if (holdingsSearch() !== "" || holdingsAccountId() !== null) {
          holdingsSearch.set("");
          holdingsAccountId.set(null);
          holdingsPage.set(1);
        }
        searchInputRef?.blur();
      },
    },
    { when: () => investmentsActiveTab() === "holdings" },
  );
  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
    unbindShortcuts();
  });

  const runSync = async () => {
    if (instrumentSyncBusy()) return;
    instrumentSyncBusy.set(true);
    try {
      const result = await LedgerSync.syncInstrumentInfo();
      toastSuccess(formatInstrumentSyncMessage(result));
      await reloadAfterWrite();
    } catch (err) {
      toastError(t("investments.sync.failed", { message: reportAppError(err) }));
    } finally {
      instrumentSyncBusy.set(false);
      instrumentSyncProgress.set(null);
    }
  };

  const mwrMap = computed(() => {
    const map = new Map<
      string,
      { basis: MoneyWeightedReturnSummary["by_instrument"][number]["basis"]; rate: number | null }
    >();
    for (const r of mwr()?.by_instrument ?? []) {
      map.set(`${r.account_id}|${r.instrument_id}`, { basis: r.basis, rate: r.rate });
    }
    return map;
  });

  const filteredRows = computed(() =>
    sortHoldings(
      filterHoldings(rows(), {
        search: holdingsSearch(),
        accountId: holdingsAccountId(),
      }),
      holdingsSorter(),
      mwrMap(),
    ),
  );

  const filteredSummary = computed(() => summarizeFilteredHoldings(filteredRows()));

  const pageCount = computed(() =>
    Math.max(1, Math.ceil(filteredRows().length / holdingsPageSize())),
  );
  const currentPage = computed(() => Math.min(holdingsPage(), pageCount()));
  const pagedRows = computed(() => {
    const start = (currentPage() - 1) * holdingsPageSize();
    return filteredRows().slice(start, start + holdingsPageSize());
  });

  const filtersActive = () => holdingsSearch().trim() !== "" || holdingsAccountId() !== null;

  const accountOptions = () => [
    { value: "", title: t("investments.holdings.filterAccount") },
    ...selectableInvestmentAccounts(accounts()).map((a) => ({ value: a.id, title: a.name })),
  ];

  const SORT_COLUMN_BY_KEY: Record<string, HoldingsSortColumn> = {
    symbol: "symbol",
    name: "name",
    account: "account",
    quantity: "quantity",
    cost: "cost_basis",
    price: "price",
    navDate: "nav_date",
    marketValue: "market_value",
    unrealizedPnl: "unrealized_pnl",
    mwr: "mwr",
  };
  const KEY_BY_SORT_COLUMN: Record<HoldingsSortColumn, string> = {
    symbol: "symbol",
    name: "name",
    account: "account",
    quantity: "quantity",
    cost_basis: "cost",
    price: "price",
    nav_date: "navDate",
    market_value: "marketValue",
    unrealized_pnl: "unrealizedPnl",
    mwr: "mwr",
  };

  const tableSort = (): DataTableSort | null => {
    const cur = holdingsSorter();
    if (!cur) return null;
    return {
      key: KEY_BY_SORT_COLUMN[cur.columnKey],
      direction: cur.order === "ascend" ? "ascending" : "descending",
    };
  };

  const handleSortChange = (e: { sort: DataTableSort | null }) => {
    if (!e.sort) {
      holdingsSorter.set(null);
      holdingsPage.set(1);
      return;
    }
    const columnKey = SORT_COLUMN_BY_KEY[e.sort.key];
    if (!columnKey) {
      holdingsSorter.set(null);
    } else {
      holdingsSorter.set({
        columnKey,
        order: e.sort.direction === "ascending" ? "ascend" : "descend",
      });
    }
    holdingsPage.set(1);
  };

  const toggleSort = (col: HoldingsSortColumn) => {
    const cur = holdingsSorter();
    if (!cur || cur.columnKey !== col) {
      holdingsSorter.set({ columnKey: col, order: "descend" });
    } else if (cur.order === "descend") {
      holdingsSorter.set({ columnKey: col, order: "ascend" });
    } else {
      holdingsSorter.set(null);
    }
    holdingsPage.set(1);
  };

  const sortArrow = (col: HoldingsSortColumn) => {
    const cur = holdingsSorter();
    if (!cur || cur.columnKey !== col) return "";
    return cur.order === "descend" ? " ↓" : " ↑";
  };

  const instrumentMwr = (accountId: string, instrumentId: string) =>
    mwrMap().get(`${accountId}|${instrumentId}`);

  const scale = () => Math.max(1, fontScale());
  const colW = (textWidth: number, pad = 16) => Math.round(pad + textWidth * scale());
  const tableRowHeight = () => Math.round(14 + 28 * scale());
  const tableHeaderHeight = () => Math.round(10 + 22 * scale());
  const cellTextClass = "text-[12px] leading-[16px]";

  const columns = (): DataTableColumn[] => [
    {
      key: "symbol",
      title: t("investments.holdings.columns.symbol"),
      width: colW(66, 20),
      sortable: true,
      renderCell: (cell) => {
        const row = pagedRows()[cell.row];
        if (!row) return <View />;
        return (
          <View class="flex-1 flex-row items-center">
            <Button
              testID={`holding-link-${row.instrumentId}`}
              class="px-1 py-0.5 rounded-[4px] hover:bg-accent"
              onPress={() =>
                drillToInstrumentLedger(
                  row.instrumentId,
                  row.accountId,
                  instrumentDisplayLabel(row.symbol, row.instrumentName),
                )
              }
            >
              <Text class={`${cellTextClass} font-medium text-primary whitespace-nowrap`}>
                {row.symbol ?? "-"}
              </Text>
            </Button>
          </View>
        );
      },
    },
    {
      key: "name",
      title: t("investments.holdings.columns.name"),
      width: colW(140),
      grow: 1,
      sortable: true,
      renderCell: (cell) => (
        <View class="flex-1 flex-row items-center min-w-0">
          <Text class={`flex-1 min-w-0 ${cellTextClass} text-foreground truncate`}>
            {cell.text}
          </Text>
        </View>
      ),
    },
    {
      key: "account",
      title: t("investments.holdings.columns.account"),
      width: colW(72),
      sortable: true,
      renderCell: (cell) => (
        <View class="flex-1 flex-row items-center min-w-0">
          <Text class={`flex-1 min-w-0 ${cellTextClass} text-foreground truncate`}>
            {cell.text}
          </Text>
        </View>
      ),
    },
    {
      key: "quantity",
      title: t("investments.holdings.columns.quantity"),
      width: colW(62),
      align: "end",
      sortable: true,
      renderCell: (cell) => (
        <View class="flex-1 flex-row items-center justify-end">
          <Text class={`${cellTextClass} tabular-nums text-foreground whitespace-nowrap`}>
            {cell.text}
          </Text>
        </View>
      ),
    },
    {
      key: "cost",
      title: t("investments.holdings.columns.cost"),
      width: colW(84),
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const row = pagedRows()[cell.row];
        if (!row) return <View />;
        const unitCost = holdingUnitCostPrice(row.costBasisCents, row.quantity);
        const cur = currencyByCode(row.costCurrencyCode);
        return (
          <View class="flex-1 justify-center items-end gap-0.5">
            <Text class={`${cellTextClass} tabular-nums text-foreground whitespace-nowrap`}>
              {cell.text}
            </Text>
            <If when={unitCost !== null}>
              <Text class="text-[10px] leading-[12px] tabular-nums text-muted-foreground whitespace-nowrap">
                {t("investments.holdings.unitCost", { price: formatPrice(unitCost ?? 0, cur) })}
              </Text>
            </If>
          </View>
        );
      },
    },
    {
      key: "price",
      title: t("investments.holdings.columns.price"),
      width: colW(92),
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const row = pagedRows()[cell.row];
        if (!row) return <View />;
        if (row.latestPriceCents !== null) {
          return (
            <View class="flex-1 justify-center items-end gap-0.5">
              <View class="flex-row items-center gap-1">
                <If when={row.priceStale}>
                  <View class="px-1.5 h-4 rounded-full bg-warning/15 border border-warning/35 items-center justify-center shrink-0">
                    <Text class="text-[9px] leading-[12px] text-warning whitespace-nowrap">
                      {t("investments.browser.staleTag")}
                    </Text>
                  </View>
                </If>
                <Text
                  class={`${cellTextClass} tabular-nums whitespace-nowrap ${
                    row.priceStale ? "text-warning" : "text-foreground"
                  }`}
                >
                  {formatPrice(
                    row.latestPriceCents,
                    currencyByCode(row.latestPriceCurrencyCode ?? ""),
                  )}
                </Text>
              </View>
              <If when={row.priceChannel === "manual"}>
                <Button
                  testID={`quote-holding-${row.accountId}-${row.instrumentId}`}
                  class="min-h-4 px-1.5 rounded-[4px] hover:bg-accent items-center justify-center"
                  onPress={() => {
                    quoteTarget.set({
                      id: row.instrumentId,
                      symbol: row.symbol ?? row.instrumentName ?? "",
                      currency_code: row.latestPriceCurrencyCode ?? row.costCurrencyCode,
                    });
                  }}
                >
                  <Text class="text-[10px] leading-[12px] text-primary whitespace-nowrap">
                    {t("investments.holdings.missingPrice.quote")}
                  </Text>
                </Button>
              </If>
            </View>
          );
        }
        return (
          <View class="flex-1 flex-row items-center justify-end gap-1">
            <Text class={`${cellTextClass} text-muted-foreground`}>-</Text>
            <If when={row.priceChannel === "manual"}>
              <Button
                testID={`missing-price-quote-${row.accountId}-${row.instrumentId}`}
                class="min-h-5 py-0.5 px-1.5 rounded-[4px] hover:bg-accent items-center justify-center"
                onPress={() => {
                  quoteTarget.set({
                    id: row.instrumentId,
                    symbol: row.symbol ?? row.instrumentName ?? "",
                    currency_code: row.latestPriceCurrencyCode ?? row.costCurrencyCode,
                  });
                }}
              >
                <Text class="text-[11px] text-primary whitespace-nowrap">
                  {t("investments.holdings.missingPrice.quote")}
                </Text>
              </Button>
            </If>
            <If when={row.priceChannel === "quote" || row.priceChannel === "fund_nav"}>
              <Button
                testID={`missing-price-sync-${row.accountId}-${row.instrumentId}`}
                disabled={instrumentSyncBusy()}
                class="min-h-5 py-0.5 px-1.5 rounded-[4px] hover:bg-accent disabled:opacity-50 items-center justify-center"
                onPress={() => {
                  void runSync();
                }}
              >
                <Text class="text-[11px] text-primary whitespace-nowrap">
                  {t("investments.holdings.missingPrice.sync")}
                </Text>
              </Button>
            </If>
          </View>
        );
      },
    },
    {
      key: "navDate",
      title: t("investments.holdings.columns.navDate"),
      width: colW(76),
      align: "end",
      sortable: true,
      renderCell: (cell) => (
        <View class="flex-1 flex-row items-center justify-end">
          <Text class={`${cellTextClass} tabular-nums text-foreground whitespace-nowrap`}>
            {cell.text}
          </Text>
        </View>
      ),
    },
    {
      key: "marketValue",
      title: t("investments.holdings.columns.marketValue"),
      width: colW(84),
      align: "end",
      sortable: true,
      renderCell: (cell) => (
        <View class="flex-1 flex-row items-center justify-end">
          <Text class={`${cellTextClass} tabular-nums text-foreground whitespace-nowrap`}>
            {cell.text}
          </Text>
        </View>
      ),
    },
    {
      key: "unrealizedPnl",
      title: t("investments.holdings.columns.unrealizedPnl"),
      width: colW(88),
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const row = pagedRows()[cell.row];
        if (!row || row.unrealizedPnlCents === null) {
          return (
            <View class="flex-1 flex-row items-center justify-end">
              <Text class={`${cellTextClass} text-muted-foreground`}>-</Text>
            </View>
          );
        }
        const rate = holdingUnrealizedPnlRate(row);
        const color = pnlSemanticColor(row.unrealizedPnlCents, activeTheme());
        return (
          <View class="flex-1 justify-center items-end gap-0.5">
            <Text
              class={`${cellTextClass} font-medium tabular-nums whitespace-nowrap`}
              style={{ color }}
            >
              {formatAmountFixed(row.unrealizedPnlCents, currencyByCode(row.valueCurrencyCode))}
            </Text>
            <If when={rate !== null}>
              <Text
                class="text-[10px] leading-[12px] tabular-nums whitespace-nowrap"
                style={{ color }}
              >
                {formatRate(rate ?? 0)}
              </Text>
            </If>
          </View>
        );
      },
    },
    {
      key: "mwr",
      title: t("investments.holdings.columns.mwrShort"),
      width: colW(66, 24),
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const row = pagedRows()[cell.row];
        if (!row) return <View />;
        return (
          <View class="flex-1 flex-row items-center justify-end">
            {() => {
              const entry = instrumentMwr(row.accountId, row.instrumentId);
              return (
                <MwrRateCell
                  name={`holding-mwr-${row.holdingId}`}
                  rate={entry?.rate}
                  basis={entry?.basis}
                />
              );
            }}
          </View>
        );
      },
    },
  ];

  const tableData = () =>
    pagedRows().map((r) => {
      const entry = instrumentMwr(r.accountId, r.instrumentId);
      return {
        id: r.holdingId,
        symbol: r.symbol ?? "-",
        name: r.instrumentName ?? "-",
        account: r.accountName ?? "-",
        quantity: formatQuantity(r.quantity),
        cost: formatAmountFixed(r.costBasisCents, currencyByCode(r.costCurrencyCode)),
        price:
          r.latestPriceCents === null
            ? "-"
            : formatPrice(r.latestPriceCents, currencyByCode(r.latestPriceCurrencyCode ?? "")),
        navDate:
          r.latestNavDate ??
          (r.instrumentType === "fund"
            ? t("investments.holdings.columns.navDateUndisclosed")
            : t("investments.holdings.columns.navDateNotApplicable")),
        marketValue:
          r.marketValueCents === null
            ? "-"
            : formatAmountFixed(r.marketValueCents, currencyByCode(r.valueCurrencyCode)),
        unrealizedPnl:
          r.unrealizedPnlCents === null
            ? "-"
            : formatAmountFixed(r.unrealizedPnlCents, currencyByCode(r.valueCurrencyCode)),
        mwr: entry ? `${entry.basis}:${entry.rate ?? "null"}` : "",
      };
    });

  const renderMobileMissingPriceAction = (row: PortfolioRow) => (
    <View class="flex-row items-center gap-1.5">
      <If when={row.priceChannel === "manual"}>
        <Button
          testID={`missing-price-quote-${row.accountId}-${row.instrumentId}`}
          class="min-h-7 py-1 px-2.5 rounded-[6px] border border-primary/40 bg-primary/10 items-center justify-center"
          onPress={() => {
            quoteTarget.set({
              id: row.instrumentId,
              symbol: row.symbol ?? row.instrumentName ?? "",
              currency_code: row.latestPriceCurrencyCode ?? row.costCurrencyCode,
            });
          }}
        >
          <Text class="text-[11px] font-medium text-primary">
            {t("investments.holdings.missingPrice.quote")}
          </Text>
        </Button>
      </If>
      <If when={row.priceChannel === "quote" || row.priceChannel === "fund_nav"}>
        <Button
          testID={`missing-price-sync-${row.accountId}-${row.instrumentId}`}
          disabled={instrumentSyncBusy()}
          class="min-h-7 py-1 px-2.5 rounded-[6px] border border-primary/40 bg-primary/10 disabled:opacity-50 items-center justify-center"
          onPress={() => {
            void runSync();
          }}
        >
          <Text class="text-[11px] font-medium text-primary">
            {t("investments.holdings.missingPrice.sync")}
          </Text>
        </Button>
      </If>
      <If
        when={
          row.priceChannel !== "manual" &&
          row.priceChannel !== "quote" &&
          row.priceChannel !== "fund_nav"
        }
      >
        <Text class="text-[13px] text-muted-foreground">-</Text>
      </If>
    </View>
  );

  const renderMobileHoldingsList = () => (
    <View testID="holdings-mobile-list" class="border-t border-border/60">
      <Each of={pagedRows()} key={(row) => row.holdingId}>
        {(rowGetter) => {
          const row = rowGetter();
          const entry = () => instrumentMwr(row.accountId, row.instrumentId);
          const expanded = () => expandedHoldingId() === row.holdingId;
          const showNavDate = row.latestNavDate !== null || row.instrumentType === "fund";
          const navDateText =
            row.latestNavDate ?? t("investments.holdings.columns.navDateUndisclosed");
          const unitCost = holdingUnitCostPrice(row.costBasisCents, row.quantity);
          const pnlRate = holdingUnrealizedPnlRate(row);

          return (
            <View class="border-b border-border/50">
              <Button
                testID={`holding-row-${row.holdingId}`}
                class="w-full min-h-12 py-3 px-1 flex-row items-center justify-between gap-3 active:bg-accent/40"
                onPress={() => {
                  expandedHoldingId.set(expanded() ? null : row.holdingId);
                }}
              >
                <View class="flex-1 min-w-0 gap-1">
                  <View class="flex-row items-center gap-1.5 min-w-0">
                    <Text class="text-[14px] font-medium text-foreground truncate flex-1 min-w-0">
                      {row.instrumentName ?? row.symbol ?? "-"}
                    </Text>
                    <If when={row.priceStale}>
                      <View class="px-1.5 h-[18px] rounded-full bg-warning/15 border border-warning/35 items-center justify-center shrink-0">
                        <Text class="text-[10px] leading-[12px] text-warning whitespace-nowrap">
                          {t("investments.browser.staleTag")}
                        </Text>
                      </View>
                    </If>
                  </View>
                  <View class="flex-row items-center gap-1.5 min-w-0">
                    <Text class="text-[11px] font-medium text-primary shrink-0">
                      {row.symbol ?? "-"}
                    </Text>
                    <Text class="text-[11px] text-muted-foreground shrink-0">·</Text>
                    <Text class="text-[11px] text-muted-foreground truncate flex-1 min-w-0">
                      {row.accountName ?? "-"}
                    </Text>
                  </View>
                </View>

                <View class="items-end gap-1 shrink-0">
                  <If
                    when={row.marketValueCents !== null}
                    else={renderMobileMissingPriceAction(row)}
                  >
                    <Text class="text-[14px] font-semibold tabular-nums text-foreground whitespace-nowrap">
                      {formatAmountFixed(
                        row.marketValueCents ?? 0,
                        currencyByCode(row.valueCurrencyCode),
                      )}
                    </Text>
                  </If>
                  <View class="flex-row items-center gap-2">
                    <If
                      when={row.unrealizedPnlCents !== null}
                      else={<Text class="text-[11px] text-muted-foreground">-</Text>}
                    >
                      <Text
                        class="text-[11px] font-medium tabular-nums whitespace-nowrap"
                        style={{
                          color: pnlSemanticColor(row.unrealizedPnlCents ?? 0, activeTheme()),
                        }}
                      >
                        {formatAmountFixed(
                          row.unrealizedPnlCents ?? 0,
                          currencyByCode(row.valueCurrencyCode),
                        )}
                      </Text>
                    </If>
                    <If when={entry()?.rate !== undefined}>
                      <MwrRateCell
                        name={`holding-mwr-mobile-${row.holdingId}`}
                        rate={entry()?.rate}
                        basis={entry()?.basis}
                      />
                    </If>
                  </View>
                </View>
              </Button>

              <If when={expanded()}>
                <View
                  testID={`holding-detail-${row.holdingId}`}
                  class="px-2 pb-3 pt-2 rounded-[8px] bg-muted/35 mb-2 gap-2.5"
                >
                  <View class="flex-row gap-3">
                    <View class="flex-1 min-w-0 gap-0.5">
                      <Text class="text-[11px] text-muted-foreground">
                        {t("investments.holdings.columns.quantity")}
                      </Text>
                      <Text class="text-[12px] font-medium tabular-nums text-foreground">
                        {formatQuantity(row.quantity)}
                      </Text>
                    </View>
                    <View class="flex-1 min-w-0 gap-0.5">
                      <Text class="text-[11px] text-muted-foreground">
                        {t("investments.holdings.columns.cost")}
                      </Text>
                      <Text class="text-[12px] font-medium tabular-nums text-foreground">
                        {formatAmountFixed(
                          row.costBasisCents,
                          currencyByCode(row.costCurrencyCode),
                        )}
                      </Text>
                    </View>
                  </View>

                  <View class="flex-row gap-3">
                    <View class="flex-1 min-w-0 gap-0.5">
                      <Text class="text-[11px] text-muted-foreground">
                        {t("investments.holdings.unitCostLabel")}
                      </Text>
                      <Text class="text-[12px] font-medium tabular-nums text-foreground">
                        {unitCost !== null
                          ? formatPrice(unitCost, currencyByCode(row.costCurrencyCode))
                          : "-"}
                      </Text>
                    </View>
                    <View class="flex-1 min-w-0 gap-0.5">
                      <Text class="text-[11px] text-muted-foreground">
                        {t("investments.holdings.pnlRateLabel")}
                      </Text>
                      <Text
                        class={`text-[12px] font-medium tabular-nums ${
                          pnlRate !== null ? "" : "text-muted-foreground"
                        }`}
                        style={
                          pnlRate !== null
                            ? {
                                color: pnlSemanticColor(row.unrealizedPnlCents ?? 0, activeTheme()),
                              }
                            : undefined
                        }
                      >
                        {pnlRate !== null ? formatRate(pnlRate) : "-"}
                      </Text>
                    </View>
                  </View>

                  <View class="flex-row gap-3">
                    <View class="flex-1 min-w-0 gap-0.5">
                      <Text class="text-[11px] text-muted-foreground">
                        {t("investments.holdings.columns.price")}
                      </Text>
                      <Text
                        class={`text-[12px] font-medium tabular-nums ${
                          row.priceStale ? "text-warning" : "text-foreground"
                        }`}
                      >
                        {row.latestPriceCents !== null
                          ? formatPrice(
                              row.latestPriceCents,
                              currencyByCode(row.latestPriceCurrencyCode ?? ""),
                            )
                          : "-"}
                      </Text>
                    </View>
                    <If when={showNavDate}>
                      <View class="flex-1 min-w-0 gap-0.5">
                        <Text class="text-[11px] text-muted-foreground">
                          {t("investments.holdings.columns.navDate")}
                        </Text>
                        <Text class="text-[12px] font-medium tabular-nums text-foreground">
                          {navDateText}
                        </Text>
                      </View>
                    </If>
                  </View>

                  <View class="flex-row flex-wrap justify-end gap-2">
                    <If when={row.priceChannel === "manual"}>
                      <Button
                        testID={`quote-holding-${row.accountId}-${row.instrumentId}`}
                        class="min-h-10 py-1 px-3 rounded-[6px] border border-primary/40 bg-primary/10 active:bg-primary/20 items-center justify-center"
                        onPress={() => {
                          quoteTarget.set({
                            id: row.instrumentId,
                            symbol: row.symbol ?? row.instrumentName ?? "",
                            currency_code: row.latestPriceCurrencyCode ?? row.costCurrencyCode,
                          });
                        }}
                      >
                        <Text class="text-[12px] font-medium text-primary">
                          {t("investments.holdings.missingPrice.quote")}
                        </Text>
                      </Button>
                    </If>
                    <Button
                      testID={`holding-detail-ledger-${row.holdingId}`}
                      class="min-h-10 py-1 px-3 rounded-[6px] border border-border bg-card active:bg-accent items-center justify-center"
                      onPress={() =>
                        drillToInstrumentLedger(
                          row.instrumentId,
                          row.accountId,
                          instrumentDisplayLabel(row.symbol, row.instrumentName),
                        )
                      }
                    >
                      <Text class="text-[12px] font-medium text-primary">
                        {t("investments.holdings.viewLedger")}
                      </Text>
                    </Button>
                  </View>
                </View>
              </If>
            </View>
          );
        }}
      </Each>
    </View>
  );

  const renderSortButtons = (btnHeightClass: string) => (
    <View class="flex-row items-center gap-1.5 flex-wrap">
      <Text class="text-[11px] text-muted-foreground">{t("investments.holdings.sortLabel")}</Text>
      {(
        [
          ["market_value", t("investments.holdings.columns.marketValue")],
          ["unrealized_pnl", t("investments.holdings.columns.unrealizedPnl")],
          ["mwr", t("investments.holdings.columns.mwrShort")],
          ["quantity", t("investments.holdings.columns.quantity")],
        ] as [HoldingsSortColumn, string][]
      ).map(([key, label]) => {
        const active = () => holdingsSorter()?.columnKey === key;
        return (
          <Button
            testID={`holdings-sort-${key}`}
            class={`${btnHeightClass} px-2.5 rounded-[6px] border items-center justify-center ${
              active()
                ? "border-primary bg-primary/10"
                : "border-border bg-background hover:bg-accent"
            }`}
            onPress={() => toggleSort(key)}
          >
            <Text
              class={`text-[11px] whitespace-nowrap ${
                active() ? "text-primary font-medium" : "text-foreground"
              }`}
            >
              {label}
              {sortArrow(key)}
            </Text>
          </Button>
        );
      })}
    </View>
  );

  const renderPagination = () => (
    <If
      when={isPhoneTier()}
      else={
        <View
          testID="holdings-pagination"
          class="px-3 py-2 border-t border-border/70 bg-background/50 flex-row flex-wrap items-center justify-between gap-2"
        >
          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              testID="holdings-prev-page"
              disabled={currentPage() <= 1}
              class={`px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 hover:bg-accent items-center justify-center ${
                isMobileTier() ? "min-h-9 py-1" : "min-h-7 py-1"
              }`}
              onPress={() => holdingsPage.set(Math.max(1, currentPage() - 1))}
            >
              <Text class="text-[11px] text-foreground whitespace-nowrap">
                {showShortcutHints() ? `${t("common.prev")} [` : t("common.prev")}
              </Text>
            </Button>
            <Text
              testID="holdings-page-indicator"
              class="text-[11px] text-foreground min-w-[76px] text-center tabular-nums whitespace-nowrap"
            >
              {t("investments.holdings.pageIndicator", {
                page: currentPage(),
                total: pageCount(),
              })}
            </Text>
            <Button
              testID="holdings-next-page"
              disabled={currentPage() >= pageCount()}
              class={`px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 hover:bg-accent items-center justify-center ${
                isMobileTier() ? "min-h-9 py-1" : "min-h-7 py-1"
              }`}
              onPress={() => holdingsPage.set(Math.min(pageCount(), currentPage() + 1))}
            >
              <Text class="text-[11px] text-foreground whitespace-nowrap">
                {showShortcutHints() ? `${t("common.next")} ]` : t("common.next")}
              </Text>
            </Button>
            <Text
              testID="holdings-total"
              class="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap"
            >
              {t("investments.ledger.total", { n: filteredRows().length })}
            </Text>
          </View>

          <If when={!isMobileTier()}>
            <View class="flex-row items-center gap-1.5">
              {TX_PAGE_SIZE_OPTIONS.map((sz) => (
                <Button
                  testID={`holdings-page-size-${sz}`}
                  class={`min-h-6 py-0.5 px-2 rounded-[5px] border items-center justify-center ${
                    holdingsPageSize() === sz
                      ? "border-primary/50 bg-primary/12"
                      : "border-border bg-card hover:bg-accent"
                  }`}
                  onPress={() => {
                    holdingsPageSize.set(sz);
                    holdingsPage.set(1);
                  }}
                >
                  <Text
                    class={`text-[11px] whitespace-nowrap ${
                      holdingsPageSize() === sz
                        ? "text-primary font-medium"
                        : "text-muted-foreground"
                    }`}
                  >
                    {t("investments.holdings.pageSize", { size: sz })}
                  </Text>
                </Button>
              ))}
            </View>
          </If>
        </View>
      }
    >
      <View
        testID="holdings-pagination"
        class="px-3 py-2 border-t border-border/60 bg-background/50 flex-row items-center justify-between gap-2"
      >
        <Button
          testID="holdings-prev-page"
          disabled={currentPage() <= 1}
          class="min-h-9 py-1 px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 active:bg-accent items-center justify-center shrink-0"
          onPress={() => holdingsPage.set(Math.max(1, currentPage() - 1))}
        >
          <Text class="text-[12px] text-foreground whitespace-nowrap">‹ {t("common.prev")}</Text>
        </Button>
        <View class="flex-1 min-w-0 items-center gap-0.5">
          <Text
            testID="holdings-page-indicator"
            class="text-[11px] font-medium text-foreground tabular-nums"
          >
            {t("investments.holdings.pageIndicator", {
              page: currentPage(),
              total: pageCount(),
            })}
          </Text>
          <Text testID="holdings-total" class="text-[10px] text-muted-foreground tabular-nums">
            {t("investments.ledger.total", { n: filteredRows().length })}
          </Text>
        </View>
        <Button
          testID="holdings-next-page"
          disabled={currentPage() >= pageCount()}
          class="min-h-9 py-1 px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 active:bg-accent items-center justify-center shrink-0"
          onPress={() => holdingsPage.set(Math.min(pageCount(), currentPage() + 1))}
        >
          <Text class="text-[12px] text-foreground whitespace-nowrap">{t("common.next")} ›</Text>
        </Button>
      </View>
    </If>
  );

  const renderEmptyNoMatch = () => (
    <View testID="holdings-no-match" class="py-8 items-center gap-2">
      <Text class="text-[12px] text-muted-foreground">
        {t("investments.holdings.filterNoMatch")}
      </Text>
      <Button
        testID="holdings-empty-clear"
        class="min-h-7 py-1 px-2.5 rounded-[6px] border border-border bg-secondary items-center justify-center"
        onPress={() => {
          holdingsSearch.set("");
          holdingsAccountId.set(null);
          holdingsPage.set(1);
        }}
      >
        <Text class="text-[11px] text-primary">{t("transactions.filter.clear")}</Text>
      </Button>
    </View>
  );

  const renderBody = () => (
    <>
      <If when={error() !== null}>
        <SlotAlert
          testID="holdings-error"
          message={error() ?? ""}
          onRetry={() => {
            void load();
          }}
          retryTestID="holdings-retry"
        />
      </If>

      <If when={loading() && rows().length === 0}>
        <SlotSkeleton testID="holdings-skeleton" rows={4} height={180} />
      </If>

      <If when={!loading() && error() === null && rows().length === 0}>
        <View testID="holdings-empty" class="py-10 items-center gap-3">
          <Text class="text-[12px] text-muted-foreground">{t("investments.holdings.empty")}</Text>
          <Button
            testID="holdings-empty-manage-instruments"
            class="min-h-8 px-3 rounded-[6px] border border-border bg-secondary hover:bg-accent items-center justify-center"
            onPress={() => instrumentsOpen.set(true)}
          >
            <Text class="text-[12px] text-secondary-foreground whitespace-nowrap">
              {t("investments.holdings.manageInstruments")}
            </Text>
          </Button>
        </View>
      </If>

      <If when={rows().length > 0}>
        <View class={isPhoneTier() ? "gap-3" : "flex-1 min-h-0 gap-2.5"}>
          <If
            when={isPhoneTier()}
            else={
              <View
                testID="holdings-top-bar"
                class="rounded-[12px] border border-border bg-card px-4 py-3 gap-2.5"
              >
                <View class="flex-row flex-wrap items-center justify-between gap-2">
                  <View class="flex-row flex-wrap items-center gap-2">
                    <Input
                      ref={(el) => {
                        searchInputRef = el;
                      }}
                      testID="holdings-search"
                      value={holdingsSearch()}
                      placeholder={t("investments.holdings.searchPlaceholder")}
                      class="min-h-8 py-1 rounded-[6px] border border-border/80 bg-background px-2.5 text-[12px] text-foreground placeholder:text-muted-foreground"
                      style={{ width: Math.round(220 * scale()) }}
                      onChange={(e: { value?: string; text?: string }) => {
                        holdingsSearch.set(String(e.value ?? e.text ?? ""));
                        holdingsPage.set(1);
                      }}
                    />
                    <View class="w-[180px]">
                      <SingleSelect
                        name="holdings-account-filter"
                        triggerTestID="holdings-account-filter"
                        items={accountOptions()}
                        value={() => holdingsAccountId() ?? ""}
                        onChange={(v) => {
                          holdingsAccountId.set(v || null);
                          holdingsPage.set(1);
                        }}
                      />
                    </View>
                    <Button
                      testID="holdings-clear-filters"
                      disabled={!filtersActive()}
                      class="min-h-8 py-1 px-2.5 rounded-[6px] hover:bg-accent disabled:opacity-40 items-center justify-center"
                      onPress={() => {
                        holdingsSearch.set("");
                        holdingsAccountId.set(null);
                        holdingsPage.set(1);
                      }}
                    >
                      <Text class="text-[12px] text-primary whitespace-nowrap">
                        {t("transactions.filter.clear")}
                      </Text>
                    </Button>
                  </View>

                  <View class="flex-row flex-wrap items-center gap-2">{syncButton()}</View>
                </View>

                <If when={filteredSummary().count > 0 || mwrError()}>
                  <View
                    testID="holdings-summary-bar"
                    class="flex-row flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/50"
                  >
                    <View class="flex-row flex-wrap items-center gap-4">
                      <View class="flex-row items-baseline gap-1.5">
                        <Text class="text-[11px] text-muted-foreground whitespace-nowrap">
                          {t("investments.holdings.summary.marketValue")}
                        </Text>
                        <Text class="text-[12px] font-semibold tabular-nums text-foreground whitespace-nowrap">
                          {filteredSummary().marketValueNativeCents !== null
                            ? formatAmountFixed(
                                filteredSummary().marketValueNativeCents ?? 0,
                                currencyByCode(baseCurrency()),
                              )
                            : "-"}
                        </Text>
                      </View>
                      <View class="flex-row items-baseline gap-1.5">
                        <Text class="text-[11px] text-muted-foreground whitespace-nowrap">
                          {t("investments.holdings.summary.unrealizedPnl")}
                        </Text>
                        <Text
                          class={`text-[12px] font-semibold tabular-nums whitespace-nowrap ${
                            filteredSummary().unrealizedPnlNativeCents !== null
                              ? ""
                              : "text-muted-foreground"
                          }`}
                          style={
                            filteredSummary().unrealizedPnlNativeCents !== null
                              ? {
                                  color: pnlSemanticColor(
                                    filteredSummary().unrealizedPnlNativeCents ?? 0,
                                    activeTheme(),
                                  ),
                                }
                              : undefined
                          }
                        >
                          {filteredSummary().unrealizedPnlNativeCents !== null
                            ? formatAmountFixed(
                                filteredSummary().unrealizedPnlNativeCents ?? 0,
                                currencyByCode(baseCurrency()),
                              )
                            : "-"}
                        </Text>
                      </View>
                      <If when={filteredSummary().missingPriceCount > 0}>
                        <Text class="text-[11px] text-warning whitespace-nowrap">
                          {t("investments.holdings.summary.missingPrice", {
                            count: filteredSummary().missingPriceCount,
                          })}
                        </Text>
                      </If>
                      <If when={filteredSummary().missingRateCount > 0}>
                        <Text class="text-[11px] text-warning whitespace-nowrap">
                          {t("investments.holdings.summary.missingRate", {
                            count: filteredSummary().missingRateCount,
                          })}
                        </Text>
                      </If>
                      <If when={filteredSummary().staleCount > 0}>
                        <Text class="text-[11px] text-warning whitespace-nowrap">
                          {t("investments.holdings.summary.stale", {
                            count: filteredSummary().staleCount,
                          })}
                        </Text>
                      </If>
                    </View>
                    <If when={mwrError()}>
                      <View testID="holdings-mwr-error" class="flex-row items-center gap-1.5">
                        <Text class="text-[11px] text-warning whitespace-nowrap">
                          {t("investments.holdings.mwrLoadFailed")}
                        </Text>
                        <Button
                          testID="holdings-mwr-retry"
                          class="min-h-6 px-2 rounded-[5px] border border-warning/40 bg-warning/10 hover:bg-warning/20 items-center justify-center"
                          onPress={() => {
                            void load();
                          }}
                        >
                          <Text class="text-[11px] text-warning whitespace-nowrap">
                            {t("investments.overview.retry")}
                          </Text>
                        </Button>
                      </View>
                    </If>
                  </View>
                </If>
              </View>
            }
          >
            <View class="gap-2">
              <Input
                testID="holdings-search"
                value={holdingsSearch()}
                placeholder={t("investments.holdings.searchPlaceholder")}
                class="min-h-9 py-1 w-full rounded-[8px] border border-border/80 bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground"
                onChange={(e: { value?: string; text?: string }) => {
                  holdingsSearch.set(String(e.value ?? e.text ?? ""));
                  holdingsPage.set(1);
                }}
              />
              <View class="flex-row items-center gap-2 min-w-0">
                <View class="flex-1 min-w-0">
                  <SingleSelect
                    name="holdings-account-filter"
                    triggerTestID="holdings-account-filter"
                    items={accountOptions()}
                    value={() => holdingsAccountId() ?? ""}
                    onChange={(v) => {
                      holdingsAccountId.set(v || null);
                      holdingsPage.set(1);
                    }}
                  />
                </View>
                <Button
                  testID="holdings-clear-filters"
                  disabled={!filtersActive()}
                  class="min-h-8 py-1 px-2.5 rounded-[6px] border border-border/70 bg-background active:bg-accent disabled:opacity-40 items-center justify-center shrink-0"
                  onPress={() => {
                    holdingsSearch.set("");
                    holdingsAccountId.set(null);
                    holdingsPage.set(1);
                  }}
                >
                  <Text class="text-[12px] text-primary whitespace-nowrap">
                    {t("transactions.filter.clear")}
                  </Text>
                </Button>
              </View>
              {renderSortButtons("min-h-8 py-1")}
            </View>
          </If>

          <If when={truncated()}>
            <Text testID="holdings-mapping-truncated" class="text-[12px] text-muted-foreground">
              {t("dashboard.investment.mappingTruncated")}
            </Text>
          </If>

          <If
            when={isPhoneTier()}
            else={
              <View class="flex-1 min-h-[260px] rounded-[12px] border border-border bg-card overflow-hidden">
                <ScrollableDataTable
                  testID="holdings-data-table"
                  columns={columns()}
                  data={tableData()}
                  sort={tableSort()}
                  onSortChange={handleSortChange}
                  rowHeight={tableRowHeight()}
                  headerHeight={tableHeaderHeight()}
                  fontSize={12}
                  stripe
                  loading={loading() && rows().length === 0}
                  class="flex-1 min-h-0 h-full w-full"
                  classes={{
                    header: "bg-muted/60 border-b border-border/80",
                    headerCell: "text-[11px] font-medium text-muted-foreground px-2",
                    row: "border-b border-border/40",
                    rowOdd: "bg-muted/25",
                    rowHover: "bg-accent/50",
                    cell: "text-[12px] text-foreground px-2",
                  }}
                  empty={renderEmptyNoMatch()}
                />
                {renderPagination()}
              </View>
            }
          >
            <If when={filteredRows().length === 0} else={renderMobileHoldingsList()}>
              {renderEmptyNoMatch()}
            </If>
            {renderPagination()}
          </If>
        </View>
      </If>
    </>
  );

  const syncButton = () => (
    <View class="flex-row flex-wrap items-center gap-1.5 shrink-0">
      <InvestmentGuideButton tab="holdings" testID="holdings-guide-btn" compact={isPhoneTier()} />
      <Button
        testID="holdings-manage-instruments"
        class="min-h-8 py-1 px-2.5 rounded-[6px] border border-border bg-background hover:bg-accent items-center justify-center"
        onPress={() => instrumentsOpen.set(true)}
      >
        <View class="flex-row items-baseline gap-1.5">
          <Text class="text-[12px] text-foreground whitespace-nowrap">
            {t("investments.holdings.manageInstruments")}
          </Text>
          <If when={showShortcutHints()}>
            <Text class="text-[10px] text-muted-foreground whitespace-nowrap">i</Text>
          </If>
        </View>
      </Button>
      <Button
        testID="holdings-sync-instrument-info"
        disabled={instrumentSyncBusy()}
        class="min-h-8 py-1 px-2.5 rounded-[6px] border border-border bg-secondary hover:bg-accent items-center justify-center disabled:opacity-50"
        onPress={() => {
          void runSync();
        }}
      >
        <View class="flex-row items-baseline gap-1.5">
          <Text class="text-[12px] font-medium text-secondary-foreground whitespace-nowrap">
            {instrumentSyncBusy()
              ? instrumentSyncProgress()
                ? t("investments.sync.progress", {
                    done: instrumentSyncProgress()!.done,
                    total: instrumentSyncProgress()!.total,
                  })
                : t("investments.browser.syncing")
              : t("investments.holdings.sync")}
          </Text>
          <If when={showShortcutHints() && !instrumentSyncBusy()}>
            <Text class="text-[10px] text-muted-foreground whitespace-nowrap">s</Text>
          </If>
        </View>
      </Button>
    </View>
  );

  return (
    <View
      testID="holdings-overview-panel"
      class={isPhoneTier() ? "gap-3 pb-4" : "flex-1 min-h-0 gap-2.5 pb-3"}
    >
      <If
        when={isPhoneTier()}
        else={
          <>
            <If when={rows().length === 0}>
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[14px] font-semibold text-card-foreground">
                  {t("investments.holdings.title")}
                </Text>
                {syncButton()}
              </View>
            </If>
            {renderBody()}
          </>
        }
      >
        <View class="rounded-[12px] bg-card px-3 py-3 gap-3 min-w-0">
          <View class="gap-2 min-w-0">
            <Text class="text-[15px] font-semibold text-card-foreground">
              {t("investments.holdings.title")}
            </Text>
            {syncButton()}
          </View>
          <View class="gap-2.5 min-w-0">{renderBody()}</View>
        </View>
      </If>

      <AppDialog
        name="instruments-manager"
        testID="instruments-manager-modal"
        open={instrumentsOpen}
        onOpenChange={(next) => {
          if (!next) instrumentsOpen.set(false);
        }}
      >
        <ModalCard
          testID="instruments-manager-modal-card"
          width={1040}
          maxHeight={Math.max(540, Math.min(820, windowSize().height - 64))}
        >
          <View class="shrink-0 px-5 py-3 border-b border-border flex-row items-center justify-between gap-2">
            <View class="flex-row items-baseline gap-2 min-w-0">
              <Text class="text-[15px] font-semibold text-card-foreground whitespace-nowrap">
                {t("investments.browser.title")}
              </Text>
              <If when={instrumentsTotal() !== null}>
                <Text
                  testID="instruments-manager-count"
                  class="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap"
                >
                  {t("investments.ledger.total", { n: instrumentsTotal() ?? 0 })}
                </Text>
              </If>
            </View>
            <Button
              testID="instruments-manager-close-btn"
              accessibilityLabel={t("common.close")}
              class={`${touchControlHeight("h-7")} w-7 rounded-[6px] items-center justify-center hover:bg-accent shrink-0`}
              onPress={() => instrumentsOpen.set(false)}
            >
              <Text class="text-[15px] text-muted-foreground">×</Text>
            </Button>
          </View>
          <View
            class={isPhoneTier() ? "flex-1 min-h-0" : "min-h-0"}
            style={
              isPhoneTier()
                ? undefined
                : { height: Math.max(480, Math.min(760, windowSize().height - 120)) }
            }
          >
            <InstrumentBrowser
              embedded
              onTotalChange={(n) => instrumentsTotal.set(n)}
              onDrillToLedger={() => instrumentsOpen.set(false)}
            />
          </View>
        </ModalCard>
      </AppDialog>

      <ManualPriceModal
        open={() => quoteTarget() !== null}
        instrument={quoteTarget}
        onOpenChange={(next) => {
          if (!next) quoteTarget.set(null);
        }}
        onQuoted={(msg) => {
          toastSuccess(msg);
          void reloadAfterWrite();
        }}
      />
    </View>
  );
}
