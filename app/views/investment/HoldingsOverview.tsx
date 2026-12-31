import { cleanup, signal, Text, View } from "nsh";
import { Button, Input, type DataTableColumn } from "nsh/base";
import { LedgerInvestment, LedgerSync } from "../../api";
import { t } from "nsh/i18n";
import { formatAmountFixed, formatPrice, formatQuantity } from "../../money";
import { isPhoneTier } from "../../state/responsive";
import { activeTheme, pnlSemanticColor } from "../../theme";
import type {
  CumulativePnlNativeTotal,
  Holding,
  InstrumentListResult,
  MoneyWeightedReturnSummary,
} from "../../types";
import { ScrollableDataTable, SingleSelect } from "../../components";
import { DashboardCard, SlotAlert, SlotSkeleton } from "../dashboard/DashboardParts";
import { PortfolioStatsCards } from "../dashboard/PortfolioStatsCards";
import { reportAppError } from "../../state/desktop";
import { accounts, currencyByCode, onLedgerEvent } from "../../state/referenceStore";
import { toastError, toastSuccess } from "../../state/toast";
import {
  HOLDINGS_PAGE_SIZE,
  INVESTED_INSTRUMENT_FETCH_LIMIT,
  drillToInstrumentLedger,
  filterHoldings,
  holdingsAccountId,
  holdingsPage,
  holdingsSearch,
  holdingsSorter,
  instrumentDisplayLabel,
  rowStatCardValues,
  selectableInvestmentAccounts,
  sortHoldings,
  toPortfolioRow,
  type HoldingsSortColumn,
  type PortfolioRow,
} from "./investmentHelpers";
import { ManualPriceModal, type PriceQuoteTarget } from "./ManualPriceModal";
import { MwrRateCell } from "./MwrRateCell";

export function HoldingsOverview() {
  const rows = signal<PortfolioRow[]>([]);
  const loading = signal(false);
  const error = signal<string | null>(null);
  const cumulative = signal<{ cents: number; currencyCode: string } | null>(null);
  const cumulativeError = signal<string | null>(null);
  const truncated = signal(false);
  const mwr = signal<MoneyWeightedReturnSummary | null>(null);
  const syncing = signal(false);
  const quoteTarget = signal<PriceQuoteTarget | null>(null);
  const expandedHoldingId = signal<string | null>(null);

  const load = async () => {
    loading.set(true);
    try {
      const [holdingsRes, investedRes, cumRes, mwrRes] = await Promise.allSettled([
        LedgerInvestment.listHoldings() as Promise<Holding[]>,
        LedgerInvestment.listInstruments({
          only_invested: true,
          page_size: INVESTED_INSTRUMENT_FETCH_LIMIT,
        }) as Promise<InstrumentListResult>,
        LedgerInvestment.cumulativePnlNativeTotal() as Promise<CumulativePnlNativeTotal>,
        LedgerInvestment.moneyWeightedReturnSummary(null) as Promise<MoneyWeightedReturnSummary>,
      ]);
      if (holdingsRes.status === "fulfilled" && investedRes.status === "fulfilled") {
        const instMap = new Map(investedRes.value.items.map((i) => [i.id, i]));
        const acctMap = new Map(accounts().map((a) => [a.id, a]));
        rows.set(holdingsRes.value.map((h) => toPortfolioRow(h, instMap, acctMap)));
        truncated.set(investedRes.value.total > investedRes.value.items.length);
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
      if (cumRes.status === "fulfilled") {
        cumulative.set({
          cents: cumRes.value.total_cents,
          currencyCode: cumRes.value.native_currency,
        });
        cumulativeError.set(null);
      } else {
        cumulativeError.set(reportAppError(cumRes.reason));
      }
      if (mwrRes.status === "fulfilled") {
        mwr.set(mwrRes.value);
      }
    } finally {
      loading.set(false);
    }
  };

  void load();
  const offLedger = onLedgerEvent((ev) => {
    if (ev.event === "ledger:changed" || ev.event === "ledger:prices-changed") {
      void load();
    }
  });
  cleanup(() => offLedger());

  const runSync = async () => {
    if (syncing()) return;
    syncing.set(true);
    try {
      await LedgerSync.syncInstrumentInfo();
      toastSuccess(t("investments.holdings.sync"));
      await load();
    } catch (err) {
      toastError(reportAppError(err));
    } finally {
      syncing.set(false);
    }
  };

  const filteredRows = () =>
    sortHoldings(
      filterHoldings(rows(), {
        search: holdingsSearch(),
        accountId: holdingsAccountId(),
      }),
      holdingsSorter(),
    );

  const pageCount = () => Math.max(1, Math.ceil(filteredRows().length / HOLDINGS_PAGE_SIZE));
  const pagedRows = () => {
    const p = Math.min(holdingsPage(), pageCount());
    const start = (p - 1) * HOLDINGS_PAGE_SIZE;
    return filteredRows().slice(start, start + HOLDINGS_PAGE_SIZE);
  };

  const statCards = () => rowStatCardValues(filteredRows());
  const cumulativeStat = () => ({
    cents: cumulative()?.cents ?? null,
    missingPriceCount: 0,
    rateMissingCount: 0,
    error: cumulativeError(),
  });

  const filtersActive = () => holdingsSearch().trim() !== "" || holdingsAccountId() !== null;

  const accountOptions = () => [
    { value: "", title: t("investments.holdings.filterAccount") },
    ...selectableInvestmentAccounts(accounts()).map((a) => ({ value: a.id, title: a.name })),
  ];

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

  const instrumentMwr = (accountId: string, instrumentId: string) => {
    const found = mwr()?.by_instrument.find(
      (r) => r.account_id === accountId && r.instrument_id === instrumentId,
    );
    return found ? { basis: found.basis, rate: found.rate } : undefined;
  };

  const columns = (): DataTableColumn[] => [
    {
      key: "symbol",
      title: t("investments.holdings.columns.symbol"),
      width: 84,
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
              <Text class="text-[12px] font-medium text-primary whitespace-nowrap">
                {row.symbol ?? "-"}
              </Text>
            </Button>
          </View>
        );
      },
    },
    { key: "name", title: t("investments.holdings.columns.name"), width: 120, grow: 1 },
    { key: "account", title: t("investments.holdings.columns.account"), width: 82 },
    {
      key: "quantity",
      title: `${t("investments.holdings.columns.quantity")}${sortArrow("quantity")}`,
      width: 78,
      align: "end",
      renderCell: (cell) => (
        <View class="flex-1 flex-row items-center justify-end">
          <Text class="text-[12px] tabular-nums text-foreground">{cell.text}</Text>
        </View>
      ),
    },
    {
      key: "cost",
      title: `${t("investments.holdings.columns.cost")}${sortArrow("cost_basis")}`,
      width: 94,
      align: "end",
      renderCell: (cell) => (
        <View class="flex-1 flex-row items-center justify-end">
          <Text class="text-[12px] tabular-nums text-foreground">{cell.text}</Text>
        </View>
      ),
    },
    {
      key: "price",
      title: t("investments.holdings.columns.price"),
      width: 102,
      align: "end",
      renderCell: (cell) => {
        const row = pagedRows()[cell.row];
        if (!row) return <View />;
        if (row.latestPriceCents !== null) {
          return (
            <View class="flex-1 flex-row items-center justify-end">
              <Text class="text-[12px] tabular-nums text-foreground">
                {formatPrice(
                  row.latestPriceCents,
                  currencyByCode(row.latestPriceCurrencyCode ?? ""),
                )}
              </Text>
            </View>
          );
        }
        return (
          <View class="flex-1 flex-row items-center justify-end gap-1">
            <Text class="text-[12px] text-muted-foreground">-</Text>
            <If when={row.priceChannel === "manual"}>
              <Button
                testID={`missing-price-quote-${row.accountId}-${row.instrumentId}`}
                class="h-5 px-1.5 rounded-[4px] hover:bg-accent items-center justify-center"
                onPress={() => {
                  quoteTarget.set({
                    id: row.instrumentId,
                    symbol: row.symbol ?? row.instrumentName ?? "",
                    currency_code: row.latestPriceCurrencyCode ?? row.costCurrencyCode,
                  });
                }}
              >
                <Text class="text-[11px] text-primary">
                  {t("investments.holdings.missingPrice.quote")}
                </Text>
              </Button>
            </If>
            <If when={row.priceChannel === "quote" || row.priceChannel === "fund_nav"}>
              <Button
                testID={`missing-price-sync-${row.accountId}-${row.instrumentId}`}
                class="h-5 px-1.5 rounded-[4px] hover:bg-accent items-center justify-center"
                onPress={() => {
                  void runSync();
                }}
              >
                <Text class="text-[11px] text-primary">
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
      title: `${t("investments.holdings.columns.navDate")}${sortArrow("nav_date")}`,
      width: 90,
      align: "end",
    },
    {
      key: "marketValue",
      title: `${t("investments.holdings.columns.marketValue")}${sortArrow("market_value")}`,
      width: 96,
      align: "end",
      renderCell: (cell) => (
        <View class="flex-1 flex-row items-center justify-end">
          <Text class="text-[12px] tabular-nums text-foreground">{cell.text}</Text>
        </View>
      ),
    },
    {
      key: "unrealizedPnl",
      title: `${t("investments.holdings.columns.unrealizedPnl")}${sortArrow("unrealized_pnl")}`,
      width: 98,
      align: "end",
      renderCell: (cell) => {
        const row = pagedRows()[cell.row];
        if (!row || row.unrealizedPnlCents === null) {
          return (
            <View class="flex-1 flex-row items-center justify-end">
              <Text class="text-[12px] text-muted-foreground">-</Text>
            </View>
          );
        }
        return (
          <View class="flex-1 flex-row items-center justify-end">
            <Text
              class="text-[12px] font-medium tabular-nums"
              style={{ color: pnlSemanticColor(row.unrealizedPnlCents, activeTheme()) }}
            >
              {formatAmountFixed(row.unrealizedPnlCents, currencyByCode(row.valueCurrencyCode))}
            </Text>
          </View>
        );
      },
    },
    {
      key: "mwr",
      title: t("investments.holdings.columns.mwrShort"),
      width: 88,
      align: "end",
      renderCell: (cell) => {
        const row = pagedRows()[cell.row];
        if (!row) return <View />;
        const entry = instrumentMwr(row.accountId, row.instrumentId);
        return (
          <View class="flex-1 flex-row items-center justify-end">
            <MwrRateCell
              name={`holding-mwr-${row.holdingId}`}
              rate={entry?.rate}
              basis={entry?.basis}
            />
          </View>
        );
      },
    },
  ];

  const tableData = () =>
    pagedRows().map((r) => ({
      id: r.holdingId,
      symbol: r.symbol ?? "-",
      name: r.instrumentName ?? "-",
      account: r.accountName ?? "-",
      quantity: formatQuantity(r.quantity),
      cost: formatAmountFixed(r.costBasisCents, currencyByCode(r.costCurrencyCode)),
      price: "",
      navDate:
        r.latestNavDate ??
        (r.instrumentType === "fund"
          ? t("investments.holdings.columns.navDateUndisclosed")
          : t("investments.holdings.columns.navDateNotApplicable")),
      marketValue:
        r.marketValueCents === null
          ? "-"
          : formatAmountFixed(r.marketValueCents, currencyByCode(r.valueCurrencyCode)),
      unrealizedPnl: "",
      mwr: "",
    }));

  const renderMobileMissingPriceAction = (row: PortfolioRow) => (
    <View class="flex-row items-center gap-1.5">
      <If when={row.priceChannel === "manual"}>
        <Button
          testID={`missing-price-quote-${row.accountId}-${row.instrumentId}`}
          class="h-7 px-2.5 rounded-[6px] border border-primary/40 bg-primary/10 items-center justify-center"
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
          class="h-7 px-2.5 rounded-[6px] border border-primary/40 bg-primary/10 items-center justify-center"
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

          return (
            <View class="border-b border-border/50">
              <Button
                testID={`holding-row-${row.holdingId}`}
                class="w-full py-3 px-1 flex-row items-center justify-between gap-3 active:bg-accent/40"
                onPress={() => {
                  expandedHoldingId.set(expanded() ? null : row.holdingId);
                }}
              >
                <View class="flex-1 min-w-0 gap-1">
                  <Text class="text-[14px] font-medium text-foreground truncate">
                    {row.instrumentName ?? row.symbol ?? "-"}
                  </Text>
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
                        {t("investments.holdings.columns.price")}
                      </Text>
                      <Text class="text-[12px] font-medium tabular-nums text-foreground">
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

                  <View class="flex-row justify-end">
                    <Button
                      testID={`holding-detail-ledger-${row.holdingId}`}
                      class="h-8 px-3 rounded-[6px] border border-border bg-card active:bg-accent items-center justify-center"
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
        <View testID="holdings-empty" class="py-10 items-center">
          <Text class="text-[12px] text-muted-foreground">{t("investments.holdings.empty")}</Text>
        </View>
      </If>

      <If when={rows().length > 0}>
        <View class="gap-3">
          <If
            when={isPhoneTier()}
            else={
              <View class="flex-row flex-wrap items-center justify-between gap-2">
                <View class="flex-row flex-wrap items-center gap-2">
                  <Input
                    testID="holdings-search"
                    value={holdingsSearch()}
                    placeholder={t("investments.holdings.searchPlaceholder")}
                    class="h-8 w-[220px] rounded-[6px] border border-border/80 bg-background px-2.5 text-[12px] text-foreground placeholder:text-muted-foreground"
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
                    class="h-8 px-2.5 rounded-[6px] hover:bg-accent disabled:opacity-40 items-center justify-center"
                    onPress={() => {
                      holdingsSearch.set("");
                      holdingsAccountId.set(null);
                      holdingsPage.set(1);
                    }}
                  >
                    <Text class="text-[12px] text-primary">{t("transactions.filter.clear")}</Text>
                  </Button>
                </View>

                {renderSortButtons("h-6")}
              </View>
            }
          >
            <View class="gap-2">
              <Input
                testID="holdings-search"
                value={holdingsSearch()}
                placeholder={t("investments.holdings.searchPlaceholder")}
                class="h-9 w-full rounded-[8px] border border-border/80 bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground"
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
                  class="h-8 px-2.5 rounded-[6px] border border-border/70 bg-background active:bg-accent disabled:opacity-40 items-center justify-center shrink-0"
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
              {renderSortButtons("h-8")}
            </View>
          </If>

          <If when={truncated()}>
            <Text testID="holdings-mapping-truncated" class="text-[12px] text-muted-foreground">
              {t("dashboard.investment.mappingTruncated")}
            </Text>
          </If>

          <PortfolioStatsCards
            testIdPrefix="total-"
            marketValue={() => statCards().marketValue}
            unrealizedPnl={() => statCards().unrealizedPnl}
            cumulativePnl={cumulativeStat}
            nativeCurrency={() => cumulative()?.currencyCode ?? null}
            fixedDecimals
            onRetry={() => {
              void load();
            }}
          />

          <If
            when={filteredRows().length === 0}
            else={
              <View class="gap-2">
                <If
                  when={isPhoneTier()}
                  else={
                    <ScrollableDataTable
                      testID="holdings-data-table"
                      columns={columns()}
                      data={tableData()}
                      rowHeight={36}
                      headerHeight={32}
                      stripe
                      class="w-full"
                      style={{ height: Math.max(180, Math.min(520, pagedRows().length * 38 + 38)) }}
                      classes={{
                        header: "bg-muted/60 border-b border-border/80",
                        headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                        row: "border-b border-border/40",
                        rowOdd: "bg-muted/25",
                        rowHover: "bg-accent/50",
                        cell: "text-[12px] text-foreground px-2.5",
                      }}
                    />
                  }
                >
                  {renderMobileHoldingsList()}
                </If>
                <If when={pageCount() > 1}>
                  <View class="flex-row items-center justify-end gap-2">
                    <Button
                      class="h-8 px-2.5 rounded-[6px] border border-border bg-background hover:bg-accent disabled:opacity-40 items-center justify-center"
                      disabled={holdingsPage() <= 1}
                      onPress={() => holdingsPage.set(Math.max(1, holdingsPage() - 1))}
                    >
                      <Text class="text-[11px] text-foreground">‹</Text>
                    </Button>
                    <Text class="text-[11px] text-muted-foreground tabular-nums">
                      {holdingsPage()} / {pageCount()}
                    </Text>
                    <Button
                      class="h-8 px-2.5 rounded-[6px] border border-border bg-background hover:bg-accent disabled:opacity-40 items-center justify-center"
                      disabled={holdingsPage() >= pageCount()}
                      onPress={() => holdingsPage.set(Math.min(pageCount(), holdingsPage() + 1))}
                    >
                      <Text class="text-[11px] text-foreground">›</Text>
                    </Button>
                  </View>
                </If>
              </View>
            }
          >
            <View testID="holdings-no-match" class="py-8 items-center gap-2">
              <Text class="text-[12px] text-muted-foreground">
                {t("investments.holdings.filterNoMatch")}
              </Text>
              <Button
                testID="holdings-empty-clear"
                class="h-7 px-2.5 rounded-[6px] border border-border bg-secondary items-center justify-center"
                onPress={() => {
                  holdingsSearch.set("");
                  holdingsAccountId.set(null);
                  holdingsPage.set(1);
                }}
              >
                <Text class="text-[11px] text-primary">{t("transactions.filter.clear")}</Text>
              </Button>
            </View>
          </If>
        </View>
      </If>
    </>
  );

  const syncButton = () => (
    <Button
      testID="holdings-sync-instrument-info"
      disabled={syncing()}
      class="h-8 px-2.5 rounded-[6px] border border-border bg-secondary hover:bg-accent items-center justify-center disabled:opacity-50"
      onPress={() => {
        void runSync();
      }}
    >
      <Text class="text-[12px] font-medium text-secondary-foreground">
        {t("investments.holdings.sync")}
      </Text>
    </Button>
  );

  return (
    <View testID="holdings-overview-panel" class="gap-3 pb-4">
      <If
        when={isPhoneTier()}
        else={
          <DashboardCard
            title={
              <Text class="text-[14px] font-semibold text-card-foreground">
                {t("investments.holdings.title")}
              </Text>
            }
            extra={syncButton()}
          >
            {renderBody()}
          </DashboardCard>
        }
      >
        <View class="rounded-[12px] bg-card px-3 py-3 gap-3 min-w-0">
          <View class="flex-row items-center justify-between gap-2 min-w-0">
            <Text class="text-[15px] font-semibold text-card-foreground">
              {t("investments.holdings.title")}
            </Text>
            {syncButton()}
          </View>
          <View class="gap-2.5 min-w-0">{renderBody()}</View>
        </View>
      </If>

      <ManualPriceModal
        open={() => quoteTarget() !== null}
        instrument={quoteTarget}
        onOpenChange={(next) => {
          if (!next) quoteTarget.set(null);
        }}
        onQuoted={(msg) => {
          toastSuccess(msg);
          void load();
        }}
      />
    </View>
  );
}
