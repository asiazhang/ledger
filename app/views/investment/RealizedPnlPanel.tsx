import { cleanup, computed, signal, Text, View } from "nsh";
import { Button, type DataTableColumn, type DataTableSort } from "nsh/base";
import { LedgerInvestment } from "../../api";
import { t } from "nsh/i18n";
import { formatAmount } from "../../money";
import { activeTheme, kindSemanticColor, pnlSemanticColor } from "../../theme";
import type {
  AccountPnl,
  MoneyWeightedReturnSummary,
  MwrBasis,
  RealizedPnlSummary,
  YearPnl,
} from "../../types";
import {
  ScrollableDataTable,
  SingleSelect,
  compareNullableNumber,
  compareNullableText,
  scaledDataTableHeight,
  sortRows,
} from "../../components";
import { DashboardCard, InfoTip, SlotAlert, SlotSkeleton } from "../dashboard/DashboardParts";
import { reportAppError } from "../../state/desktop";
import {
  INVESTMENT_LEDGER_SCOPES,
  accounts,
  currencyByCode,
  subscribeLedgerChanged,
} from "../../state/referenceStore";
import { isMobileTier, isPhoneTier } from "../../state/responsive";
import {
  PNL_PAGE_SIZE,
  investmentsActiveTab,
  pnlAccountPage,
  pnlYearPage,
  selectableInvestmentAccounts,
} from "./investmentHelpers";
import {
  currentInvestmentsCacheEpoch,
  readInvestmentsCache,
  writeInvestmentsCache,
} from "./investmentSnapshot";
import { MwrRateCell } from "./MwrRateCell";
import { InvestmentGuideButton } from "./InvestmentGuideModal";

interface MwrRow {
  scope: string;
  currency_code: string;
  basis: MwrBasis;
  rate: number | null;
  testid: string;
}

export function RealizedPnlPanel() {
  const initialCache = readInvestmentsCache();
  const summary = signal<RealizedPnlSummary | null>(initialCache?.pnlByFilter.get("") ?? null);
  const loading = signal(false);
  const error = signal<string | null>(null);

  const mwr = signal<MoneyWeightedReturnSummary | null>(initialCache?.pnlMwr ?? null);
  const mwrLoading = signal(false);
  const mwrError = signal<string | null>(null);

  const selectedAccountId = signal<string | null>(null);
  const yearSort = signal<DataTableSort | null>({ key: "year", direction: "descending" });
  const accountSort = signal<DataTableSort | null>(null);
  const mwrSort = signal<DataTableSort | null>(null);

  let mounted = true;
  let pnlSeq = 0;
  let mwrSeq = 0;

  const loadPnl = async () => {
    const seq = ++pnlSeq;
    const epoch = currentInvestmentsCacheEpoch();
    const acct = selectedAccountId();
    const filterKey = acct ?? "";
    const cachedSummary = readInvestmentsCache()?.pnlByFilter.get(filterKey) ?? null;
    if (cachedSummary !== null) {
      summary.set(cachedSummary);
    }
    loading.set(true);
    try {
      const filter: { account_id?: string | null } = {};
      if (acct) filter.account_id = acct;
      const res = (await LedgerInvestment.realizedPnlSummary(filter)) as RealizedPnlSummary;
      if (!mounted || seq !== pnlSeq) return;
      summary.set(res);
      error.set(null);
      writeInvestmentsCache(epoch, (cache) => {
        cache.pnlByFilter.set(filterKey, res);
      });
    } catch (err) {
      if (!mounted || seq !== pnlSeq) return;
      error.set(reportAppError(err));
    } finally {
      if (mounted && seq === pnlSeq) loading.set(false);
    }
  };

  const loadMwr = async () => {
    const seq = ++mwrSeq;
    const epoch = currentInvestmentsCacheEpoch();
    mwrLoading.set(true);
    try {
      const res = (await LedgerInvestment.moneyWeightedReturnSummary(
        null,
      )) as MoneyWeightedReturnSummary;
      if (!mounted || seq !== mwrSeq) return;
      mwr.set(res);
      mwrError.set(null);
      writeInvestmentsCache(epoch, (cache) => {
        cache.pnlMwr = res;
      });
    } catch (err) {
      if (!mounted || seq !== mwrSeq) return;
      mwrError.set(reportAppError(err));
    } finally {
      if (mounted && seq === mwrSeq) mwrLoading.set(false);
    }
  };

  void loadPnl();
  void loadMwr();

  const ledgerSub = subscribeLedgerChanged(
    () => {
      void loadPnl();
      void loadMwr();
    },
    {
      scopes: INVESTMENT_LEDGER_SCOPES,
      includePricesChanged: true,
      when: () => investmentsActiveTab() === "pnl",
    },
  );
  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
  });

  const accountOptions = () => [
    { value: "", title: t("investments.pnl.filterAccount") },
    ...selectableInvestmentAccounts(accounts()).map((a) => ({ value: a.id, title: a.name })),
  ];

  const yearRows = computed(() => {
    const base = [...(summary()?.by_year ?? [])];
    const sort = yearSort();
    if (!sort) return base.sort((a, b) => Number(b.year) - Number(a.year));
    return sortRows(base, sort, {
      year: (a, b, dir) => compareNullableNumber(Number(a.year), Number(b.year), dir),
      gain: (a, b, dir) => compareNullableNumber(a.realized_gain_cents, b.realized_gain_cents, dir),
    });
  });
  const accountRows = computed(() =>
    sortRows(summary()?.by_account ?? [], accountSort(), {
      account_name: (a, b, dir) => compareNullableText(a.account_name, b.account_name, dir),
      gain: (a, b, dir) => compareNullableNumber(a.realized_gain_cents, b.realized_gain_cents, dir),
    }),
  );

  const pagedYearRows = computed(() => {
    const all = yearRows();
    const pages = Math.max(1, Math.ceil(all.length / PNL_PAGE_SIZE));
    const p = Math.min(pnlYearPage(), pages);
    const start = (p - 1) * PNL_PAGE_SIZE;
    return all.slice(start, start + PNL_PAGE_SIZE);
  });

  const pagedAccountRows = computed(() => {
    const all = accountRows();
    const pages = Math.max(1, Math.ceil(all.length / PNL_PAGE_SIZE));
    const p = Math.min(pnlAccountPage(), pages);
    const start = (p - 1) * PNL_PAGE_SIZE;
    return all.slice(start, start + PNL_PAGE_SIZE);
  });

  const mwrRows = computed<MwrRow[]>(() => {
    const data = mwr();
    if (!data) return [];
    const filterAcct = selectedAccountId();
    const byAcct: MwrRow[] = sortRows(
      data.by_account
        .filter((a) => !filterAcct || a.account_id === filterAcct)
        .map((a) => ({
          scope: a.account_name,
          currency_code: a.currency_code,
          basis: a.basis,
          rate: a.rate,
          testid: `mwr-account-${a.account_id}`,
        })),
      mwrSort(),
      {
        scope: (a, b, dir) => compareNullableText(a.scope, b.scope, dir),
        currency_code: (a, b, dir) => compareNullableText(a.currency_code, b.currency_code, dir),
        rate: (a, b, dir) => compareNullableNumber(a.rate, b.rate, dir),
      },
    );
    const totals: MwrRow[] = data.total.map((g) => ({
      scope: t("investments.pnl.total"),
      currency_code: g.currency_code,
      basis: g.basis,
      rate: g.rate,
      testid: `mwr-total-${g.currency_code}`,
    }));
    return [...byAcct, ...totals];
  });

  const renderPnlValueCell = (row: YearPnl | AccountPnl) => {
    if (
      row.realized_gain_cents === null ||
      row.realized_pnl_cents === null ||
      row.dividend_cents === null
    ) {
      return (
        <View class="flex-1 items-end justify-center">
          <Text class="text-[12px] text-muted-foreground">
            {t("investments.pnl.notComputable")}
          </Text>
        </View>
      );
    }
    const cur = currencyByCode(row.native_currency);
    const theme = activeTheme();
    return (
      <View class="flex-1 items-end justify-center gap-0.5 py-1">
        <Text
          class="text-[12px] leading-[18px] font-semibold tabular-nums whitespace-nowrap"
          style={{ color: pnlSemanticColor(row.realized_gain_cents, theme) }}
        >
          {formatAmount(row.realized_gain_cents, cur)}
        </Text>
        <View class="flex-row items-center gap-1">
          <Text class="text-[10px] text-muted-foreground">
            {t("investments.pnl.columns.realizedPnl")}
          </Text>
          <Text
            class="text-[10px] tabular-nums"
            style={{ color: pnlSemanticColor(row.realized_pnl_cents, theme) }}
          >
            {formatAmount(row.realized_pnl_cents, cur)}
          </Text>
          <Text class="text-[10px] text-muted-foreground">
            · {t("investments.pnl.columns.dividend")}
          </Text>
          <Text
            class="text-[10px] tabular-nums"
            style={{ color: kindSemanticColor("dividend", theme) }}
          >
            {formatAmount(row.dividend_cents, cur)}
          </Text>
        </View>
      </View>
    );
  };

  const yearColumns: DataTableColumn[] = [
    { key: "year", title: t("investments.pnl.columns.year"), width: 100, sortable: true },
    {
      key: "gain",
      title: t("investments.pnl.columns.realizedGain"),
      width: 240,
      grow: 1,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const row = pagedYearRows()[cell.row];
        return row ? renderPnlValueCell(row) : <View />;
      },
    },
  ];

  const accountColumns: DataTableColumn[] = [
    {
      key: "account_name",
      title: t("investments.pnl.columns.account"),
      width: 160,
      grow: 1,
      sortable: true,
    },
    {
      key: "gain",
      title: t("investments.pnl.columns.realizedGain"),
      width: 240,
      grow: 1,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const row = pagedAccountRows()[cell.row];
        return row ? renderPnlValueCell(row) : <View />;
      },
    },
  ];

  const mwrColumns: DataTableColumn[] = [
    {
      key: "scope",
      title: t("investments.pnl.columns.account"),
      width: 180,
      grow: 1,
      sortable: true,
    },
    {
      key: "currency_code",
      title: t("investments.pnl.columns.currency"),
      width: 100,
      sortable: true,
    },
    {
      key: "rate",
      title: t("investments.pnl.columns.mwr"),
      width: 140,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const row = mwrRows()[cell.row];
        if (!row) return <View />;
        return (
          <View class="flex-1 flex-row items-center justify-end">
            <MwrRateCell name={row.testid} testID={row.testid} rate={row.rate} basis={row.basis} />
          </View>
        );
      },
    },
  ];

  const renderMobilePnlRows = (
    rows: (YearPnl | AccountPnl)[],
    labelOf: (r: any) => string,
    keyOf: (r: any) => string,
  ) => {
    const theme = activeTheme();
    if (rows.length === 0) {
      return (
        <View class="py-6 items-center">
          <Text class="text-[12px] text-muted-foreground">{t("investments.pnl.emptyTable")}</Text>
        </View>
      );
    }
    return (
      <View class="border-t border-border/60">
        <Each of={rows} key={keyOf}>
          {(row) => {
            const computable = () =>
              row().realized_gain_cents !== null &&
              row().realized_pnl_cents !== null &&
              row().dividend_cents !== null;
            const cur = () => currencyByCode(row().native_currency);
            return (
              <View class="py-2.5 border-b border-border/50 gap-1 min-w-0">
                <View class="flex-row items-center justify-between gap-2 min-w-0">
                  <Text class="text-[13px] font-medium text-foreground truncate flex-1 min-w-0">
                    {labelOf(row())}
                  </Text>
                  <If
                    when={computable()}
                    else={
                      <Text class="text-[12px] text-muted-foreground shrink-0">
                        {t("investments.pnl.notComputable")}
                      </Text>
                    }
                  >
                    <Text
                      class="text-[13px] font-semibold tabular-nums shrink-0"
                      style={{
                        color: pnlSemanticColor(row().realized_gain_cents as number, theme),
                      }}
                    >
                      {formatAmount(row().realized_gain_cents as number, cur())}
                    </Text>
                  </If>
                </View>
                <If when={computable()}>
                  <View class="flex-row flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5 min-w-0">
                    <Text class="text-[11px] text-muted-foreground">
                      {t("investments.pnl.columns.realizedPnl")}
                    </Text>
                    <Text
                      class="text-[11px] tabular-nums"
                      style={{
                        color: pnlSemanticColor(row().realized_pnl_cents as number, theme),
                      }}
                    >
                      {formatAmount(row().realized_pnl_cents as number, cur())}
                    </Text>
                    <Text class="text-[11px] text-muted-foreground">
                      · {t("investments.pnl.columns.dividend")}
                    </Text>
                    <Text
                      class="text-[11px] tabular-nums"
                      style={{ color: kindSemanticColor("dividend", theme) }}
                    >
                      {formatAmount(row().dividend_cents as number, cur())}
                    </Text>
                  </View>
                </If>
              </View>
            );
          }}
        </Each>
      </View>
    );
  };

  return (
    <View testID="realized-pnl-panel" class="gap-4 pb-4">
      <View
        testID="pnl-top-bar"
        class={
          isMobileTier()
            ? "flex-col gap-2"
            : "rounded-[12px] border border-border bg-card px-4 py-3 gap-2.5"
        }
      >
        <View
          class={
            isMobileTier()
              ? "flex-row items-center justify-between gap-2"
              : "flex-row flex-wrap items-center justify-between gap-2"
          }
        >
          <View class={isMobileTier() ? "flex-1 min-w-0" : "w-[180px]"}>
            <SingleSelect
              name="pnl-account-filter"
              triggerTestID="pnl-account-filter"
              items={accountOptions()}
              value={() => selectedAccountId() ?? ""}
              onChange={(v) => {
                selectedAccountId.set(v || null);
                pnlYearPage.set(1);
                pnlAccountPage.set(1);
                void loadPnl();
              }}
            />
          </View>
          <InvestmentGuideButton tab="pnl" testID="pnl-guide-btn" />
        </View>
        <If when={!isMobileTier() && summary() !== null}>
          <View class="border-t border-border/50 pt-2">
            <Text testID="pnl-calibration-note" class="text-[12px] text-muted-foreground">
              {t("investments.pnl.calibrationNote")}
            </Text>
          </View>
        </If>
      </View>

      <If when={error() !== null}>
        <SlotAlert
          testID="realized-pnl-error"
          message={error() ?? ""}
          onRetry={() => {
            void loadPnl();
          }}
          retryTestID="realized-pnl-retry"
        />
      </If>

      <If when={loading() && summary() === null}>
        <SlotSkeleton testID="pnl-loading-skeleton" rows={4} height={180} />
      </If>

      <If when={summary() !== null}>
        <View class={isPhoneTier() ? "flex-col gap-4" : "flex-row flex-wrap gap-4"}>
          <View class={isPhoneTier() ? "w-full min-w-0" : "flex-1 min-w-[320px]"}>
            <DashboardCard
              testID="pnl-by-year-card"
              title={
                <View class="flex-row items-center gap-1.5">
                  <Text class="text-[14px] font-semibold text-card-foreground">
                    {t("investments.pnl.byYear")}
                  </Text>
                  <InfoTip
                    name="pnl-realized-gain-year"
                    lines={
                      isMobileTier()
                        ? [
                            t("investments.concepts.tipTemplate", {
                              body: t("investments.concepts.realizedGainTip"),
                              scope: t("investments.concepts.scopeWholeLedger"),
                            }),
                            t("investments.pnl.calibrationNote"),
                          ]
                        : undefined
                    }
                    text={t("investments.concepts.tipTemplate", {
                      body: t("investments.concepts.realizedGainTip"),
                      scope: t("investments.concepts.scopeWholeLedger"),
                    })}
                    ariaLabel={t("investments.concepts.tipAria", {
                      concept: t("investments.pnl.columns.realizedGain"),
                    })}
                    testID="pnl-realized-gain-info"
                  />
                </View>
              }
            >
              <If
                when={isMobileTier()}
                else={
                  <ScrollableDataTable
                    testID="pnl-year-table"
                    columns={yearColumns}
                    data={pagedYearRows().map((r) => ({ id: r.year, year: r.year, gain: "" }))}
                    sort={yearSort()}
                    onSortChange={(e) => {
                      yearSort.set(e.sort);
                      pnlYearPage.set(1);
                    }}
                    rowHeight={46}
                    headerHeight={32}
                    class="w-full"
                    style={{
                      height: scaledDataTableHeight({
                        rowCount: pagedYearRows().length,
                        rowHeight: 46,
                        headerHeight: 32,
                        minHeight: 120,
                      }),
                    }}
                    classes={{
                      header: "bg-muted/60 border-b border-border/80",
                      headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                      row: "border-b border-border/40",
                      cell: "text-[12px] text-foreground px-2.5",
                    }}
                    empty={
                      <View class="py-8 items-center">
                        <Text class="text-[12px] text-muted-foreground">
                          {t("investments.pnl.emptyTable")}
                        </Text>
                      </View>
                    }
                  />
                }
              >
                {renderMobilePnlRows(
                  pagedYearRows(),
                  (r: YearPnl) => r.year,
                  (r: YearPnl) => r.year,
                )}
              </If>
              <If when={yearRows().length > PNL_PAGE_SIZE}>
                <View class="flex-row items-center justify-end gap-2 pt-1">
                  <Button
                    class="h-7 px-2 rounded-[6px] border border-border bg-background hover:bg-accent disabled:opacity-40 items-center justify-center"
                    disabled={pnlYearPage() <= 1}
                    onPress={() => pnlYearPage.set(Math.max(1, pnlYearPage() - 1))}
                  >
                    <Text class="text-[11px] text-foreground">‹</Text>
                  </Button>
                  <Text class="text-[11px] text-muted-foreground tabular-nums">
                    {pnlYearPage()} / {Math.max(1, Math.ceil(yearRows().length / PNL_PAGE_SIZE))}
                  </Text>
                  <Button
                    class="h-7 px-2 rounded-[6px] border border-border bg-background hover:bg-accent disabled:opacity-40 items-center justify-center"
                    disabled={pnlYearPage() >= Math.ceil(yearRows().length / PNL_PAGE_SIZE)}
                    onPress={() => pnlYearPage.set(pnlYearPage() + 1)}
                  >
                    <Text class="text-[11px] text-foreground">›</Text>
                  </Button>
                </View>
              </If>
            </DashboardCard>
          </View>

          <View class={isPhoneTier() ? "w-full min-w-0" : "flex-1 min-w-[320px]"}>
            <DashboardCard
              testID="pnl-by-account-card"
              title={
                <Text class="text-[14px] font-semibold text-card-foreground">
                  {t("investments.pnl.byAccount")}
                </Text>
              }
            >
              <If
                when={isMobileTier()}
                else={
                  <ScrollableDataTable
                    testID="pnl-account-table"
                    columns={accountColumns}
                    data={pagedAccountRows().map((r) => ({
                      id: r.account_id,
                      account_name: r.account_name,
                      gain: "",
                    }))}
                    sort={accountSort()}
                    onSortChange={(e) => {
                      accountSort.set(e.sort);
                      pnlAccountPage.set(1);
                    }}
                    rowHeight={46}
                    headerHeight={32}
                    class="w-full"
                    style={{
                      height: scaledDataTableHeight({
                        rowCount: pagedAccountRows().length,
                        rowHeight: 46,
                        headerHeight: 32,
                        minHeight: 120,
                      }),
                    }}
                    classes={{
                      header: "bg-muted/60 border-b border-border/80",
                      headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                      row: "border-b border-border/40",
                      cell: "text-[12px] text-foreground px-2.5",
                    }}
                    empty={
                      <View class="py-8 items-center">
                        <Text class="text-[12px] text-muted-foreground">
                          {t("investments.pnl.emptyTable")}
                        </Text>
                      </View>
                    }
                  />
                }
              >
                {renderMobilePnlRows(
                  pagedAccountRows(),
                  (r: AccountPnl) => r.account_name,
                  (r: AccountPnl) => r.account_id,
                )}
              </If>
              <If when={accountRows().length > PNL_PAGE_SIZE}>
                <View class="flex-row items-center justify-end gap-2 pt-1">
                  <Button
                    testID="pnl-account-prev"
                    class="h-7 px-2 rounded-[6px] border border-border bg-background hover:bg-accent disabled:opacity-40 items-center justify-center"
                    disabled={pnlAccountPage() <= 1}
                    onPress={() => pnlAccountPage.set(Math.max(1, pnlAccountPage() - 1))}
                  >
                    <Text class="text-[11px] text-foreground">‹</Text>
                  </Button>
                  <Text class="text-[11px] text-muted-foreground tabular-nums">
                    {pnlAccountPage()} /{" "}
                    {Math.max(1, Math.ceil(accountRows().length / PNL_PAGE_SIZE))}
                  </Text>
                  <Button
                    testID="pnl-account-next"
                    class="h-7 px-2 rounded-[6px] border border-border bg-background hover:bg-accent disabled:opacity-40 items-center justify-center"
                    disabled={pnlAccountPage() >= Math.ceil(accountRows().length / PNL_PAGE_SIZE)}
                    onPress={() => pnlAccountPage.set(pnlAccountPage() + 1)}
                  >
                    <Text class="text-[11px] text-foreground">›</Text>
                  </Button>
                </View>
              </If>
            </DashboardCard>
          </View>
        </View>

        <DashboardCard
          testID="pnl-mwr-card"
          title={
            <View class="flex-row items-center gap-1.5">
              <Text class="text-[14px] font-semibold text-card-foreground">
                {t("investments.pnl.byMwr")}
              </Text>
              <InfoTip
                name="pnl-mwr-concept"
                text={t("investments.concepts.tipTemplate", {
                  body: t("investments.concepts.mwrTip"),
                  scope: t("investments.concepts.scopeWholeLedger"),
                })}
                ariaLabel={t("investments.concepts.tipAria", {
                  concept: t("investments.pnl.columns.mwr"),
                })}
                testID="pnl-mwr-info"
              />
            </View>
          }
        >
          <If when={mwrError() !== null}>
            <SlotAlert
              testID="mwr-error"
              message={mwrError() ?? ""}
              onRetry={() => {
                void loadMwr();
              }}
              retryTestID="mwr-retry"
            />
          </If>
          <If when={mwrLoading() && mwr() === null}>
            <SlotSkeleton testID="mwr-skeleton" rows={3} height={110} />
          </If>
          <If when={mwrError() === null && mwr() !== null}>
            <If
              when={mwrRows().length === 0}
              else={
                <If
                  when={isMobileTier()}
                  else={
                    <ScrollableDataTable
                      testID="mwr-table"
                      columns={mwrColumns}
                      data={mwrRows().map((r) => ({
                        id: r.testid,
                        scope: r.scope,
                        currency_code: r.currency_code,
                        rate: "",
                      }))}
                      sort={mwrSort()}
                      onSortChange={(e) => mwrSort.set(e.sort)}
                      rowHeight={36}
                      headerHeight={32}
                      class="w-full"
                      style={{
                        height: scaledDataTableHeight({
                          rowCount: mwrRows().length,
                          rowHeight: 36,
                          headerHeight: 32,
                          minHeight: 120,
                        }),
                      }}
                      classes={{
                        header: "bg-muted/60 border-b border-border/80",
                        headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                        row: "border-b border-border/40",
                        cell: "text-[12px] text-foreground px-2.5",
                      }}
                    />
                  }
                >
                  <View testID="mwr-mobile-list" class="border-t border-border/60">
                    <Each of={mwrRows()} key={(r) => r.testid}>
                      {(r) => (
                        <View class="py-2.5 border-b border-border/50 flex-row items-center justify-between gap-2 min-w-0">
                          <View class="flex-row items-center gap-1.5 min-w-0 flex-1">
                            <Text class="text-[13px] font-medium text-foreground truncate">
                              {r().scope}
                            </Text>
                            <Text class="text-[11px] text-muted-foreground shrink-0">
                              {r().currency_code}
                            </Text>
                          </View>
                          <View class="shrink-0">
                            <MwrRateCell
                              name={r().testid}
                              testID={r().testid}
                              rate={r().rate}
                              basis={r().basis}
                            />
                          </View>
                        </View>
                      )}
                    </Each>
                  </View>
                </If>
              }
            >
              <View testID="mwr-empty" class="py-8 items-center">
                <Text class="text-[12px] text-muted-foreground">
                  {t("investments.pnl.emptyTable")}
                </Text>
              </View>
            </If>
          </If>
        </DashboardCard>
      </If>
    </View>
  );
}
