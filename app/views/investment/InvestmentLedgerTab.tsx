import { cleanup, computed, effect, Scroll, signal, Text, View, windowSize } from "nsh";
import { Button, type DataTableColumn, type DataTableRef, type DataTableSort } from "nsh/base";
import { LedgerInvestment, LedgerTransactions } from "../../api";
import { t } from "nsh/i18n";
import { formatAmountFixed, formatPrice, formatQuantity } from "../../money";
import { activeTheme, kindSemanticColor } from "../../theme";
import type {
  InvestmentTransactionListFilter,
  InvestmentTransactionListResult,
  InvestmentTransactionRow,
  InvestmentTransactionSortBy,
  TransactionKind,
  TransactionTrade,
} from "../../types";
import {
  AppDialog,
  ModalCard,
  RowMoreMenu,
  ScrollableDataTable,
  SingleSelect,
  UnifiedPeriodPicker,
  type RowMoreMenuItem,
} from "../../components";
import { stepPeriodValue } from "../../components/UnifiedPeriodPicker";
import {
  KIND_META,
  TX_PAGE_SIZE_OPTIONS,
  currentPeriodValue,
  periodToDateRange,
  type PeriodUnit,
} from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { createOverlayToken } from "../../overlayRegistry";
import {
  accountById,
  accounts,
  currencyByCode,
  subscribeLedgerChanged,
} from "../../state/referenceStore";
import {
  isMobileTier,
  isPhoneTier,
  showShortcutHints,
  touchControlHeight,
} from "../../state/responsive";
import { bindViewShortcuts } from "../../state/shortcuts";
import { toastError, toastSuccess } from "../../state/toast";
import { SlotAlert } from "../dashboard/DashboardParts";
import {
  formatSignedQuantity,
  instrumentDisplayLabel,
  investmentsActiveTab,
  ledgerAccountId,
  ledgerFilterPeriod,
  ledgerFilterUnit,
  ledgerInstrumentId,
  ledgerInstrumentLabel,
  ledgerKinds,
  ledgerPage,
  ledgerPageSize,
  resetLedgerFilters,
  selectableInvestmentAccounts,
} from "./investmentHelpers";
import { InvestmentDetailModal } from "./InvestmentDetailModal";
import { InvestmentGuideButton } from "./InvestmentGuideModal";
import {
  LEDGER_SNAPSHOT_SCOPES,
  clearLedgerSnapshots,
  currentInvestmentsCacheEpoch,
  currentLedgerCacheVersion,
  readInvestmentsCache,
  writeInvestmentsCache,
} from "./investmentSnapshot";
import { InvestmentTradeModal } from "./InvestmentTradeModal";

const LEDGER_KINDS: TransactionKind[] = ["buy", "sell", "convert", "split", "dividend"];
const LEDGER_CACHE_MAX_ENTRIES = 20;

interface LedgerQuery {
  filter: InvestmentTransactionListFilter;
  key: string;
}

function writeLedgerSnapshot(
  epoch: number,
  ledgerVersion: number,
  key: string,
  res: InvestmentTransactionListResult,
): void {
  if (ledgerVersion !== currentLedgerCacheVersion()) return;
  writeInvestmentsCache(epoch, (cache) => {
    cache.ledgerByFilter.delete(key);
    cache.ledgerByFilter.set(key, res);
    while (cache.ledgerByFilter.size > LEDGER_CACHE_MAX_ENTRIES) {
      const oldest = cache.ledgerByFilter.keys().next().value;
      if (oldest === undefined) break;
      cache.ledgerByFilter.delete(oldest);
    }
  });
}

const LEDGER_KIND_SHORTCUTS: Record<string, string> = {
  buy: "b",
  sell: "x",
  convert: "c",
  split: "p",
  dividend: "f",
};

export function InvestmentLedgerTab() {
  const tableSort = signal<DataTableSort | null>({ key: "date", direction: "descending" });

  const buildLedgerQuery = (): LedgerQuery => {
    const filter: InvestmentTransactionListFilter = {
      page: ledgerPage(),
      page_size: ledgerPageSize(),
    };
    if (ledgerKinds().length > 0) filter.kinds = [...ledgerKinds()];
    if (ledgerAccountId()) filter.account_id = ledgerAccountId();
    if (ledgerInstrumentId()) filter.instrument_id = ledgerInstrumentId();
    const { from, to } = periodToDateRange(ledgerFilterUnit(), ledgerFilterPeriod());
    if (from) filter.from = from;
    if (to) filter.to = to;
    const sort = tableSort();
    if (
      sort &&
      (sort.key === "date" ||
        sort.key === "kind" ||
        sort.key === "quantity" ||
        sort.key === "amount" ||
        sort.key === "price" ||
        sort.key === "fee")
    ) {
      filter.sort_by = sort.key as InvestmentTransactionSortBy;
      filter.sort_dir = sort.direction === "ascending" ? "asc" : "desc";
    }
    const key = [
      filter.page,
      filter.page_size,
      filter.kinds?.join(",") ?? "",
      filter.account_id ?? "",
      filter.instrument_id ?? "",
      filter.from ?? "",
      filter.to ?? "",
      filter.sort_by ?? "",
      filter.sort_dir ?? "",
    ].join("|");
    return { filter, key };
  };

  const initialQuery = buildLedgerQuery();
  const initialSnapshot = readInvestmentsCache()?.ledgerByFilter.get(initialQuery.key) ?? null;

  const rows = signal<InvestmentTransactionRow[]>(initialSnapshot?.items ?? []);
  const total = signal(initialSnapshot?.total ?? 0);
  const loading = signal(false);
  const error = signal<string | null>(null);

  const createKind = signal<"buy" | "sell" | null>(null);
  const editingTrade = signal<{ row: InvestmentTransactionRow; trade: TransactionTrade } | null>(
    null,
  );
  const detailRow = signal<InvestmentTransactionRow | null>(null);
  const expandedRowId = signal<string | null>(null);
  const deleteTarget = signal<InvestmentTransactionRow | null>(null);
  const deleting = signal(false);
  const openMoreRowId = signal<string | null>(null);
  const menuState = signal<{
    open: boolean;
    row: InvestmentTransactionRow | null;
    x: number;
    y: number;
  }>({ open: false, row: null, x: 0, y: 0 });

  let tableRef: DataTableRef | null = null;
  let mounted = true;
  let loadSeq = 0;
  let lastEffectKey = initialQuery.key;
  let queryDirtyWhileHidden = false;

  const closeMenu = () => {
    if (openMoreRowId() !== null) openMoreRowId.set(null);
    if (!menuState().open) return;
    menuState.set({ open: false, row: null, x: 0, y: 0 });
    tableRef?.clearMenuTarget();
  };

  const openRowMenu = (row: InvestmentTransactionRow, rawX: number, rawY: number) => {
    const size = windowSize();
    const menuWidth = 148;
    const menuHeight = row.kind === "buy" || row.kind === "sell" ? 132 : 96;
    const x = Math.max(8, Math.min(Math.max(8, size.width - menuWidth - 8), rawX));
    const y = Math.max(8, Math.min(Math.max(8, size.height - menuHeight - 8), rawY));
    menuState.set({ open: true, row, x, y });
  };

  const menuOverlay = createOverlayToken("menu:ledger-row", () => {
    if (!menuState().open) return false;
    closeMenu();
    return true;
  });

  effect(() => {
    menuOverlay.set(menuState().open);
  });

  const load = async (target: LedgerQuery = buildLedgerQuery(), seq = ++loadSeq) => {
    const epoch = currentInvestmentsCacheEpoch();
    const ledgerVersion = currentLedgerCacheVersion();
    loading.set(true);
    try {
      const res = (await LedgerInvestment.listInvestmentTransactions(
        target.filter,
      )) as InvestmentTransactionListResult;
      if (!mounted || seq !== loadSeq) return;
      if (res.items.length === 0 && res.total > 0 && (target.filter.page ?? 1) > 1) {
        ledgerPage.set((target.filter.page ?? 1) - 1);
        return;
      }
      rows.set(res.items);
      total.set(res.total);
      error.set(null);
      writeLedgerSnapshot(epoch, ledgerVersion, target.key, res);
    } catch (err) {
      if (!mounted || seq !== loadSeq) return;
      error.set(reportAppError(err));
    } finally {
      if (mounted && seq === loadSeq) loading.set(false);
    }
  };

  void load(initialQuery);

  effect(() => {
    const active = investmentsActiveTab() === "ledger";
    if (!active) {
      queueMicrotask(() => {
        if (mounted) closeMenu();
      });
      return;
    }
    if (queryDirtyWhileHidden) {
      queryDirtyWhileHidden = false;
      const query = buildLedgerQuery();
      lastEffectKey = query.key;
      const cached = readInvestmentsCache()?.ledgerByFilter.get(query.key);
      const seq = ++loadSeq;
      queueMicrotask(() => {
        if (!mounted || seq !== loadSeq) return;
        if (cached) {
          rows.set(cached.items);
          total.set(cached.total);
        }
        void load(query, seq);
      });
    }
  });

  effect(() => {
    const query = buildLedgerQuery();
    if (investmentsActiveTab() !== "ledger") {
      if (query.key !== lastEffectKey) queryDirtyWhileHidden = true;
      return;
    }
    if (query.key === lastEffectKey) return;
    lastEffectKey = query.key;
    const cached = readInvestmentsCache()?.ledgerByFilter.get(query.key);
    const seq = ++loadSeq;
    queueMicrotask(() => {
      if (!mounted || seq !== loadSeq) return;
      if (cached) {
        rows.set(cached.items);
        total.set(cached.total);
      }
      void load(query, seq);
    });
  });

  const ledgerSub = subscribeLedgerChanged(
    () => {
      clearLedgerSnapshots();
      void load();
    },
    {
      scopes: LEDGER_SNAPSHOT_SCOPES,
      when: () => investmentsActiveTab() === "ledger",
    },
  );
  const reloadAfterWrite = () => {
    clearLedgerSnapshots();
    ledgerSub.markRefreshed();
    return load();
  };

  const setGranularity = (g: "month" | "quarter" | "year") => {
    ledgerFilterUnit.set(g);
    ledgerFilterPeriod.set(currentPeriodValue(g));
    ledgerPage.set(1);
  };
  const stepPeriod = (dir: -1 | 1) => {
    const unit = ledgerFilterUnit();
    const cur = ledgerFilterPeriod() ?? currentPeriodValue(unit);
    ledgerFilterPeriod.set(stepPeriodValue(unit, cur, dir));
    ledgerPage.set(1);
  };
  const stepPage = (dir: -1 | 1) => {
    const target = ledgerPage() + dir;
    if (target < 1 || target > pageCount()) return;
    ledgerPage.set(target);
  };
  const unbindShortcuts = bindViewShortcuts(
    {
      m: () => setGranularity("month"),
      q: () => setGranularity("quarter"),
      y: () => setGranularity("year"),
      ",": () => stepPeriod(-1),
      ".": () => stepPeriod(1),
      "[": () => stepPage(-1),
      "]": () => stepPage(1),
      a: () => createKind.set("buy"),
      "shift+a": () => createKind.set("sell"),
      b: () => toggleKind("buy"),
      x: () => toggleKind("sell"),
      c: () => toggleKind("convert"),
      p: () => toggleKind("split"),
      f: () => toggleKind("dividend"),
      escape: () => {
        if (!filtersActive()) return;
        resetLedgerFilters();
      },
    },
    { when: () => investmentsActiveTab() === "ledger" },
  );

  cleanup(() => {
    mounted = false;
    closeMenu();
    ledgerSub.unsubscribe();
    unbindShortcuts();
  });

  const filtersActive = () =>
    ledgerKinds().length > 0 ||
    ledgerAccountId() !== null ||
    ledgerInstrumentId() !== null ||
    ledgerFilterPeriod() !== null;

  const toggleKind = (kind: TransactionKind) => {
    const cur = new Set(ledgerKinds());
    if (cur.has(kind)) cur.delete(kind);
    else cur.add(kind);
    ledgerKinds.set(LEDGER_KINDS.filter((k) => cur.has(k)));
    ledgerPage.set(1);
  };

  const accountOptions = () => [
    { value: "", title: t("investments.ledger.filterAccount") },
    ...selectableInvestmentAccounts(accounts()).map((a) => ({ value: a.id, title: a.name })),
  ];

  const openEdit = async (row: InvestmentTransactionRow) => {
    try {
      const trade = (await LedgerInvestment.getTransactionTrade(row.id)) as TransactionTrade;
      editingTrade.set({ row, trade });
    } catch (err) {
      toastError(reportAppError(err));
    }
  };

  const confirmDelete = async () => {
    const target = deleteTarget();
    if (!target || deleting()) return;
    deleting.set(true);
    try {
      await LedgerTransactions.deleteTransaction(target.id);
      deleteTarget.set(null);
      toastSuccess(t("transactions.list.deleted"));
      await reloadAfterWrite();
    } catch (err) {
      toastError(reportAppError(err));
    } finally {
      deleting.set(false);
    }
  };

  const instCell = (r: InvestmentTransactionRow) =>
    r.convert
      ? `${r.symbol} → ${r.convert.to_symbol}`
      : instrumentDisplayLabel(r.symbol, r.instrument_name);

  const qtyCell = (r: InvestmentTransactionRow) => {
    if (r.trade) return formatQuantity(r.trade.quantity);
    if (r.convert)
      return `${formatQuantity(r.convert.quantity)} → ${formatQuantity(r.convert.to_quantity)}`;
    if (r.split) return formatSignedQuantity(r.split.delta_quantity, formatQuantity);
    return "-";
  };

  const amtCell = (r: InvestmentTransactionRow) => {
    if (r.split) return "-";
    const cur = currencyByCode(r.currency_code);
    return formatAmountFixed(r.convert ? r.convert.out_amount_cents : r.amount_cents, cur);
  };

  const buildRowMenuItems = (row: InvestmentTransactionRow): RowMoreMenuItem[] => {
    const items: RowMoreMenuItem[] = [
      {
        testID: "ledger-menu-detail",
        label: t("transactions.menu.detail"),
        onSelect: () => {
          closeMenu();
          detailRow.set(row);
        },
      },
    ];
    if (row.kind === "buy" || row.kind === "sell") {
      items.push({
        testID: "ledger-menu-edit",
        label: t("common.edit"),
        onSelect: () => {
          closeMenu();
          void openEdit(row);
        },
      });
    }
    items.push({
      testID: "ledger-menu-delete",
      label: t("common.delete"),
      danger: true,
      separatorBefore: true,
      onSelect: () => {
        closeMenu();
        deleteTarget.set(row);
      },
    });
    return items;
  };

  const pageCount = () => Math.max(1, Math.ceil(total() / ledgerPageSize()));

  const columns: DataTableColumn[] = [
    { key: "date", title: t("investments.ledger.columns.date"), width: 100, sortable: true },
    {
      key: "kind",
      title: t("investments.ledger.columns.kind"),
      width: 78,
      sortable: true,
      renderCell: (cell) => {
        const row = rows()[cell.row];
        if (!row) return <View />;
        const meta = KIND_META[row.kind];
        return (
          <View class="flex-1 flex-row items-center">
            <View
              class={`rounded-full border px-2 h-5 flex-row items-center shrink-0 ${
                meta?.badgeClass ?? "bg-muted border-border"
              }`}
            >
              <Text class={`text-[11px] whitespace-nowrap ${meta?.textClass ?? "text-foreground"}`}>
                {t(`transactions.kind.${row.kind}`)}
              </Text>
            </View>
          </View>
        );
      },
    },
    { key: "instrument", title: t("investments.ledger.columns.instrument"), width: 170, grow: 1 },
    {
      key: "quantity",
      title: t("investments.ledger.columns.quantity"),
      width: 120,
      align: "end",
      sortable: true,
    },
    {
      key: "amount",
      title: t("investments.ledger.columns.amount"),
      width: 115,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const row = rows()[cell.row];
        if (!row) return <View />;
        return (
          <View class="flex-1 flex-row items-center justify-end">
            <Text
              class="text-[12px] font-medium tabular-nums"
              style={{ color: kindSemanticColor(row.kind, activeTheme()) }}
            >
              {cell.text}
            </Text>
          </View>
        );
      },
    },
    {
      key: "price",
      title: t("investments.ledger.columns.price"),
      width: 100,
      align: "end",
      sortable: true,
    },
    {
      key: "fee",
      title: t("investments.ledger.columns.fee"),
      width: 85,
      align: "end",
      sortable: true,
    },
    { key: "account", title: t("investments.ledger.columns.account"), width: 105 },
    {
      key: "actions",
      title: "",
      width: 48,
      align: "center",
      fixed: "right",
      renderCell: (cell) => {
        const row = rows()[cell.row];
        if (!row) return <View />;
        return (
          <View class="flex-1 items-center justify-center">
            <RowMoreMenu
              open={() => openMoreRowId() === row.id}
              onOpenChange={(next) => {
                if (next) {
                  if (menuState().open) closeMenu();
                  openMoreRowId.set(row.id);
                } else if (openMoreRowId() === row.id) {
                  openMoreRowId.set(null);
                }
              }}
              triggerTestID={`ledger-row-more-${row.id}`}
              accessibilityLabel={t("transactions.menu.detail")}
              popupTestID="ledger-context-menu"
              popupClass="rounded-[10px] border border-border bg-popover shadow-2xl p-1 w-36"
              items={() => {
                const current = rows()[cell.row] ?? row;
                return buildRowMenuItems(current);
              }}
            />
          </View>
        );
      },
    },
  ];

  const tableData = computed(() =>
    rows().map((r) => ({
      id: r.id,
      date: r.date,
      kind: "",
      instrument: instCell(r),
      quantity: qtyCell(r),
      amount: amtCell(r),
      price: r.trade ? formatPrice(r.trade.price_cents, currencyByCode(r.currency_code)) : "-",
      fee: r.trade ? formatAmountFixed(r.trade.fee_cents, currencyByCode(r.currency_code)) : "-",
      account: accountById(r.account_id)?.name ?? "-",
      actions: "",
    })),
  );

  const renderUnitButtons = (btnHeightClass: string, containerHeightClass = "min-h-8") => (
    <View
      class={`flex-row items-center rounded-[6px] border border-border/80 bg-background p-0.5 shrink-0 ${containerHeightClass}`}
    >
      {(
        [
          { id: "month", label: "月", shortcut: "m" },
          { id: "quarter", label: "季", shortcut: "q" },
          { id: "year", label: "年", shortcut: "y" },
        ] as { id: PeriodUnit; label: string; shortcut: string }[]
      ).map((u) => (
        <Button
          testID={`ledger-unit-${u.id}`}
          class={`rounded-[4px] px-2.5 flex-row items-center justify-center gap-1 ${btnHeightClass} ${
            ledgerFilterUnit() === u.id ? "bg-primary" : "hover:bg-accent"
          }`}
          onPress={() => {
            ledgerFilterUnit.set(u.id);
            ledgerFilterPeriod.set(currentPeriodValue(u.id));
            ledgerPage.set(1);
          }}
        >
          <View class="flex-row items-baseline gap-1">
            <Text
              class={`text-[12px] whitespace-nowrap ${
                ledgerFilterUnit() === u.id
                  ? "text-primary-foreground font-medium"
                  : "text-foreground"
              }`}
            >
              {u.label}
            </Text>
            <If when={showShortcutHints()}>
              <Text
                class={`text-[10px] whitespace-nowrap ${
                  ledgerFilterUnit() === u.id
                    ? "text-primary-foreground/75"
                    : "text-muted-foreground"
                }`}
              >
                {u.shortcut}
              </Text>
            </If>
          </View>
        </Button>
      ))}
    </View>
  );

  const renderCreateButtons = (btnHeightClass: string) => (
    <View class="flex-row items-center gap-1.5 shrink-0">
      <Button
        testID="ledger-create-buy"
        class={`${btnHeightClass} px-2.5 rounded-[6px] bg-primary flex-row items-center justify-center gap-1`}
        onPress={() => createKind.set("buy")}
      >
        <View class="flex-row items-baseline gap-1">
          <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
            {t("investments.ledger.createBuy")}
          </Text>
          <If when={showShortcutHints()}>
            <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">a</Text>
          </If>
        </View>
      </Button>
      <Button
        testID="ledger-create-sell"
        class={`${btnHeightClass} px-2.5 rounded-[6px] border border-border bg-secondary flex-row items-center justify-center gap-1 hover:bg-accent`}
        onPress={() => createKind.set("sell")}
      >
        <View class="flex-row items-baseline gap-1">
          <Text class="text-[12px] text-secondary-foreground whitespace-nowrap">
            {t("investments.ledger.createSell")}
          </Text>
          <If when={showShortcutHints()}>
            <Text class="text-[10px] text-muted-foreground whitespace-nowrap">⇧A</Text>
          </If>
        </View>
      </Button>
    </View>
  );

  const renderKindChips = (btnHeightClass: string, wrap = false) => (
    <View class={`flex-row items-center gap-1 ${wrap ? "flex-wrap" : ""}`}>
      <Each of={LEDGER_KINDS} key={(k) => k}>
        {(k) => {
          const kind = k();
          const selected = () => ledgerKinds().includes(kind);
          const hintKey = LEDGER_KIND_SHORTCUTS[kind] ?? "";
          return (
            <Button
              testID={`ledger-kind-${kind}`}
              class={`${btnHeightClass} px-2 rounded-[6px] border flex-row items-center justify-center gap-1 shrink-0 ${
                selected()
                  ? "border-primary bg-primary/12"
                  : "border-border bg-background hover:bg-accent"
              }`}
              onPress={() => toggleKind(kind)}
            >
              <View class="flex-row items-baseline gap-1">
                <Text
                  class={`text-[12px] whitespace-nowrap ${
                    selected() ? "text-primary font-medium" : "text-muted-foreground"
                  }`}
                >
                  {t(`transactions.kind.${kind}`)}
                </Text>
                <If when={showShortcutHints() && hintKey.length > 0}>
                  <Text
                    class={`text-[10px] whitespace-nowrap ${
                      selected() ? "text-primary/75" : "text-muted-foreground"
                    }`}
                  >
                    {hintKey}
                  </Text>
                </If>
              </View>
            </Button>
          );
        }}
      </Each>
    </View>
  );

  const renderInstrumentChip = () => (
    <If when={ledgerInstrumentId() !== null}>
      <View
        testID="ledger-instrument-chip"
        class="min-h-8 py-1 px-2.5 rounded-full border border-primary/40 bg-primary/10 flex-row items-center gap-1 self-start"
      >
        <Text class="text-[11px] text-primary">
          {t("investments.ledger.instrumentFilter")}:{" "}
          {ledgerInstrumentLabel() ?? ledgerInstrumentId()}
        </Text>
        <Button
          class="w-4 h-4 items-center justify-center"
          onPress={() => {
            ledgerInstrumentId.set(null);
            ledgerInstrumentLabel.set(null);
            ledgerPage.set(1);
          }}
        >
          <Text class="text-[11px] text-primary">×</Text>
        </Button>
      </View>
    </If>
  );

  const renderEmpty = () => (
    <View testID="ledger-empty" class="py-10 items-center gap-2">
      <Text class="text-[12px] text-muted-foreground">
        {filtersActive() ? t("investments.ledger.emptyFiltered") : t("investments.ledger.empty")}
      </Text>
      <If when={filtersActive()}>
        <Button
          testID="ledger-empty-clear"
          class="h-8 px-3 rounded-[6px] border border-border bg-secondary items-center justify-center"
          onPress={() => resetLedgerFilters()}
        >
          <Text class="text-[12px] text-primary">{t("transactions.filter.clear")}</Text>
        </Button>
      </If>
    </View>
  );

  const renderMobileLedgerList = () => (
    <Scroll testID="ledger-mobile-list" class="flex-1 min-h-0">
      <If
        when={rows().length === 0}
        else={
          <View class="px-3">
            <Each of={rows()} key={(r) => r.id}>
              {(rowGetter) => {
                const row = rowGetter();
                const meta = KIND_META[row.kind];
                const expanded = () => expandedRowId() === row.id;
                const editable = row.kind === "buy" || row.kind === "sell";
                const titleText = row.convert
                  ? `${row.symbol} → ${row.convert.to_symbol}`
                  : (row.instrument_name ?? row.symbol ?? "-");
                const accountName = accountById(row.account_id)?.name ?? "-";
                const qtyText = qtyCell(row);
                const priceText = row.trade
                  ? formatPrice(row.trade.price_cents, currencyByCode(row.currency_code))
                  : "-";
                const feeText = row.trade
                  ? formatAmountFixed(row.trade.fee_cents, currencyByCode(row.currency_code))
                  : "-";

                return (
                  <View class="border-b border-border/50">
                    <Button
                      testID={`ledger-row-${row.id}`}
                      class="w-full min-h-12 py-3 px-0.5 flex-row items-center justify-between gap-3 active:bg-accent/40"
                      onPress={() => {
                        expandedRowId.set(expanded() ? null : row.id);
                      }}
                    >
                      <View class="flex-1 min-w-0 gap-1">
                        <Text class="text-[14px] font-medium text-foreground truncate">
                          {titleText}
                        </Text>
                        <View class="flex-row items-center gap-1.5 min-w-0">
                          <View
                            class={`rounded-full border px-1.5 h-[18px] flex-row items-center shrink-0 ${
                              meta?.badgeClass ?? "bg-muted border-border"
                            }`}
                          >
                            <Text
                              class={`text-[10px] leading-[12px] whitespace-nowrap ${
                                meta?.textClass ?? "text-foreground"
                              }`}
                            >
                              {t(`transactions.kind.${row.kind}`)}
                            </Text>
                          </View>
                          <Text class="text-[11px] text-muted-foreground tabular-nums shrink-0">
                            {row.date}
                          </Text>
                          <Text class="text-[11px] text-muted-foreground shrink-0">·</Text>
                          <Text class="text-[11px] text-muted-foreground truncate flex-1 min-w-0">
                            {accountName}
                          </Text>
                        </View>
                      </View>

                      <View class="items-end gap-1 shrink-0">
                        <Text
                          class="text-[14px] font-semibold tabular-nums whitespace-nowrap"
                          style={{ color: kindSemanticColor(row.kind, activeTheme()) }}
                        >
                          {amtCell(row)}
                        </Text>
                        <If when={qtyText !== "-"}>
                          <Text class="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                            {qtyText}
                          </Text>
                        </If>
                      </View>
                    </Button>

                    <If when={expanded()}>
                      <View
                        testID={`ledger-detail-panel-${row.id}`}
                        class="px-2.5 pb-3 pt-2.5 rounded-[8px] bg-muted/35 mb-2 gap-2.5"
                      >
                        <View class="flex-row gap-3">
                          <If when={row.trade !== null}>
                            <View class="flex-1 min-w-0 gap-0.5">
                              <Text class="text-[11px] text-muted-foreground">
                                {t("investments.ledger.columns.price")}
                              </Text>
                              <Text class="text-[12px] font-medium tabular-nums text-foreground">
                                {priceText}
                              </Text>
                            </View>
                            <View class="flex-1 min-w-0 gap-0.5">
                              <Text class="text-[11px] text-muted-foreground">
                                {t("investments.ledger.columns.fee")}
                              </Text>
                              <Text class="text-[12px] font-medium tabular-nums text-foreground">
                                {feeText}
                              </Text>
                            </View>
                          </If>
                          <If when={row.trade === null}>
                            <View class="flex-1 min-w-0 gap-0.5">
                              <Text class="text-[11px] text-muted-foreground">
                                {t("investments.ledger.columns.account")}
                              </Text>
                              <Text class="text-[12px] font-medium text-foreground truncate">
                                {accountName}
                              </Text>
                            </View>
                          </If>
                        </View>

                        <If when={!row.convert && row.symbol}>
                          <View class="flex-row gap-3">
                            <View class="flex-1 min-w-0 gap-0.5">
                              <Text class="text-[11px] text-muted-foreground">
                                {t("investments.ledger.columns.instrument")}
                              </Text>
                              <Text class="text-[12px] font-medium text-foreground">
                                {row.symbol}
                              </Text>
                            </View>
                            <If when={row.trade !== null}>
                              <View class="flex-1 min-w-0 gap-0.5">
                                <Text class="text-[11px] text-muted-foreground">
                                  {t("investments.ledger.columns.account")}
                                </Text>
                                <Text class="text-[12px] font-medium text-foreground truncate">
                                  {accountName}
                                </Text>
                              </View>
                            </If>
                          </View>
                        </If>

                        <View class="flex-row items-center justify-end gap-2">
                          <Button
                            testID={`ledger-detail-${row.id}`}
                            class="min-h-12 py-1 px-3 rounded-[6px] border border-border bg-card active:bg-accent items-center justify-center"
                            onPress={() => detailRow.set(row)}
                          >
                            <Text class="text-[12px] font-medium text-primary">
                              {t("transactions.menu.detail")}
                            </Text>
                          </Button>
                          <If when={editable}>
                            <Button
                              testID={`ledger-edit-${row.id}`}
                              class="min-h-12 py-1 px-3 rounded-[6px] border border-border bg-card active:bg-accent items-center justify-center"
                              onPress={() => {
                                void openEdit(row);
                              }}
                            >
                              <Text class="text-[12px] font-medium text-foreground">
                                {t("common.edit")}
                              </Text>
                            </Button>
                          </If>
                          <Button
                            testID={`ledger-delete-${row.id}`}
                            class="min-h-12 py-1 px-3 rounded-[6px] border border-destructive/30 bg-destructive/10 active:bg-destructive/20 items-center justify-center"
                            onPress={() => deleteTarget.set(row)}
                          >
                            <Text class="text-[12px] font-medium text-destructive">
                              {t("common.delete")}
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
        }
      >
        {renderEmpty()}
      </If>
    </Scroll>
  );

  return (
    <View testID="investment-ledger-tab" class="flex-1 min-h-0 gap-2.5 pb-3">
      <If
        when={isPhoneTier()}
        else={
          <View
            testID="ledger-top-bar"
            class="rounded-[12px] border border-border bg-card px-3 py-2.5 flex-row flex-wrap items-center justify-between gap-2"
          >
            <View class="flex-row flex-wrap items-center content-center gap-1.5 min-w-0 flex-1">
              {renderUnitButtons("min-h-[26px] py-0.5")}

              <View class={isMobileTier() ? "w-[168px]" : "w-[178px]"}>
                <UnifiedPeriodPicker
                  mode={ledgerFilterUnit()}
                  name="ledger-list-period"
                  value={ledgerFilterPeriod}
                  onChange={(v) => {
                    ledgerFilterPeriod.set(v);
                    ledgerPage.set(1);
                  }}
                  showStepper
                  stepShortcutHints={showShortcutHints() ? [",", "."] : undefined}
                  inputTestID="ledger-period-input"
                />
              </View>

              <If when={ledgerFilterPeriod() !== null}>
                <Button
                  testID="ledger-period-clear"
                  class={`px-2 rounded-[6px] border border-border bg-background hover:bg-accent flex-row items-center justify-center gap-1 ${
                    isMobileTier() ? "min-h-9 py-1" : "min-h-8 py-1"
                  }`}
                  onPress={() => {
                    ledgerFilterPeriod.set(null);
                    ledgerPage.set(1);
                  }}
                >
                  <View class="flex-row items-baseline gap-1">
                    <Text class="text-[12px] text-foreground whitespace-nowrap">全部</Text>
                    <If when={showShortcutHints()}>
                      <Text class="text-[10px] text-muted-foreground">Esc</Text>
                    </If>
                  </View>
                </Button>
              </If>

              {renderKindChips("min-h-8 py-1", true)}

              <View class="w-[132px]">
                <SingleSelect
                  name="ledger-account-filter"
                  triggerTestID="ledger-account-filter"
                  items={accountOptions()}
                  value={() => ledgerAccountId() ?? ""}
                  onChange={(v) => {
                    ledgerAccountId.set(v || null);
                    ledgerPage.set(1);
                  }}
                />
              </View>

              {renderInstrumentChip()}

              <Button
                testID="ledger-clear-filters"
                disabled={!filtersActive()}
                class="min-h-8 py-1 px-2 rounded-[6px] hover:bg-accent disabled:opacity-40 items-center justify-center shrink-0"
                onPress={() => resetLedgerFilters()}
              >
                <Text class="text-[12px] text-primary whitespace-nowrap">
                  {t("transactions.filter.clear")}
                </Text>
              </Button>
            </View>

            <View class="flex-row items-center gap-1.5 shrink-0">
              {renderCreateButtons("min-h-8 py-1")}
              <InvestmentGuideButton tab="ledger" testID="ledger-guide-btn" compact />
            </View>
          </View>
        }
      >
        <View class="gap-2">
          <View class="flex-row items-center justify-between gap-2 min-w-0">
            {renderUnitButtons("h-8", "h-[38px]")}
            <View class="flex-row items-center gap-1.5 shrink-0">
              {renderCreateButtons("h-9")}
              <InvestmentGuideButton tab="ledger" testID="ledger-guide-btn" compact />
            </View>
          </View>

          <View class="flex-row items-center gap-2 min-w-0">
            <View class="flex-1 min-w-0">
              <UnifiedPeriodPicker
                mode={ledgerFilterUnit()}
                name="ledger-list-period"
                value={ledgerFilterPeriod}
                onChange={(v) => {
                  ledgerFilterPeriod.set(v);
                  ledgerPage.set(1);
                }}
                showStepper
                inputTestID="ledger-period-input"
              />
            </View>

            <If when={ledgerFilterPeriod() !== null}>
              <Button
                testID="ledger-period-clear"
                class="h-9 px-2.5 rounded-[6px] border border-border bg-background active:bg-accent items-center justify-center shrink-0"
                onPress={() => {
                  ledgerFilterPeriod.set(null);
                  ledgerPage.set(1);
                }}
              >
                <Text class="text-[12px] text-foreground whitespace-nowrap">全部</Text>
              </Button>
            </If>
          </View>

          <Scroll horizontal class="w-full">
            {renderKindChips("h-8")}
          </Scroll>

          <View class="flex-row items-center gap-2 min-w-0">
            <View class="flex-1 min-w-0">
              <SingleSelect
                name="ledger-account-filter"
                triggerTestID="ledger-account-filter"
                items={accountOptions()}
                value={() => ledgerAccountId() ?? ""}
                onChange={(v) => {
                  ledgerAccountId.set(v || null);
                  ledgerPage.set(1);
                }}
              />
            </View>

            <Button
              testID="ledger-clear-filters"
              disabled={!filtersActive()}
              class="h-8 px-2.5 rounded-[6px] border border-border/70 bg-background active:bg-accent disabled:opacity-40 items-center justify-center shrink-0"
              onPress={() => resetLedgerFilters()}
            >
              <Text class="text-[12px] text-primary whitespace-nowrap">
                {t("transactions.filter.clear")}
              </Text>
            </Button>
          </View>

          {renderInstrumentChip()}
        </View>
      </If>

      <If when={error() !== null}>
        <SlotAlert
          testID="ledger-error"
          message={error() ?? ""}
          onRetry={() => {
            void load();
          }}
          retryTestID="ledger-retry"
        />
      </If>

      <View
        class={`flex-1 min-h-[260px] rounded-[12px] bg-card overflow-hidden ${
          isPhoneTier() ? "" : "border border-border"
        }`}
      >
        <If
          when={isPhoneTier()}
          else={
            <ScrollableDataTable
              ref={(r) => {
                tableRef = r;
              }}
              testID="investment-ledger-table"
              columns={columns}
              data={tableData()}
              sort={tableSort()}
              onSortChange={(e) => {
                tableSort.set(e.sort);
                ledgerPage.set(1);
              }}
              onRowActivate={(e) => {
                const row = rows()[e.row];
                if (row) detailRow.set(row);
              }}
              onDoublePress={(e) => {
                if (e.target.row === null || e.target.row === undefined) return;
                const row = rows()[e.target.row];
                if (row) detailRow.set(row);
              }}
              onContextMenu={(e) => {
                if (e.row === null || e.row === undefined) return;
                const row = rows()[e.row];
                if (!row) return;
                openRowMenu(row, e.x, e.y);
              }}
              rowHeight={36}
              headerHeight={32}
              stripe
              loading={loading() && rows().length === 0}
              class="flex-1 min-h-0 h-full w-full"
              classes={{
                header: "bg-muted/60 border-b border-border/80",
                headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                row: "border-b border-border/40",
                rowOdd: "bg-muted/25",
                rowHover: "bg-accent/50",
                cell: "text-[12px] text-foreground px-2.5 tabular-nums",
              }}
              empty={renderEmpty()}
            />
          }
        >
          {renderMobileLedgerList()}
        </If>

        <If
          when={isPhoneTier()}
          else={
            <View class="px-3 py-2 border-t border-border/70 bg-background/50 flex-row flex-wrap items-center justify-between gap-2">
              <View class="flex-row items-center gap-2">
                <Button
                  testID="ledger-prev-page"
                  disabled={ledgerPage() <= 1}
                  class={`px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 hover:bg-accent items-center justify-center ${
                    isMobileTier() ? "h-9" : "h-7"
                  }`}
                  onPress={() => ledgerPage.set(Math.max(1, ledgerPage() - 1))}
                >
                  <Text class="text-[11px] text-foreground whitespace-nowrap">
                    {showShortcutHints() ? "上一页 [" : "上一页"}
                  </Text>
                </Button>
                <Text
                  testID="ledger-page-indicator"
                  class="text-[11px] text-foreground min-w-[76px] text-center tabular-nums"
                >
                  第 {ledgerPage()} / {pageCount()} 页
                </Text>
                <Button
                  testID="ledger-next-page"
                  disabled={ledgerPage() >= pageCount()}
                  class={`px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 hover:bg-accent items-center justify-center ${
                    isMobileTier() ? "h-9" : "h-7"
                  }`}
                  onPress={() => ledgerPage.set(Math.min(pageCount(), ledgerPage() + 1))}
                >
                  <Text class="text-[11px] text-foreground whitespace-nowrap">
                    {showShortcutHints() ? "下一页 ]" : "下一页"}
                  </Text>
                </Button>
                <Text testID="ledger-total" class="text-[11px] text-muted-foreground tabular-nums">
                  {t("investments.ledger.total", { n: total() })}
                </Text>
              </View>

              <If when={!isMobileTier()}>
                <View class="flex-row items-center gap-1.5">
                  {TX_PAGE_SIZE_OPTIONS.map((sz) => (
                    <Button
                      testID={`ledger-page-size-${sz}`}
                      class={`h-6 px-2 rounded-[5px] border items-center justify-center ${
                        ledgerPageSize() === sz
                          ? "border-primary/50 bg-primary/12"
                          : "border-border bg-card hover:bg-accent"
                      }`}
                      onPress={() => {
                        ledgerPageSize.set(sz);
                        ledgerPage.set(1);
                      }}
                    >
                      <Text
                        class={`text-[11px] whitespace-nowrap ${
                          ledgerPageSize() === sz
                            ? "text-primary font-medium"
                            : "text-muted-foreground"
                        }`}
                      >
                        {sz}/页
                      </Text>
                    </Button>
                  ))}
                </View>
              </If>
            </View>
          }
        >
          <View class="px-3 py-2 border-t border-border/60 bg-background/50 flex-row items-center justify-between gap-2">
            <Button
              testID="ledger-prev-page"
              disabled={ledgerPage() <= 1}
              class="h-9 px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 active:bg-accent items-center justify-center shrink-0"
              onPress={() => ledgerPage.set(Math.max(1, ledgerPage() - 1))}
            >
              <Text class="text-[12px] text-foreground whitespace-nowrap">‹ 上一页</Text>
            </Button>
            <View class="flex-1 min-w-0 items-center gap-0.5">
              <Text
                testID="ledger-page-indicator"
                class="text-[11px] font-medium text-foreground tabular-nums"
              >
                第 {ledgerPage()} / {pageCount()} 页
              </Text>
              <Text testID="ledger-total" class="text-[10px] text-muted-foreground tabular-nums">
                {t("investments.ledger.total", { n: total() })}
              </Text>
            </View>
            <Button
              testID="ledger-next-page"
              disabled={ledgerPage() >= pageCount()}
              class="h-9 px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 active:bg-accent items-center justify-center shrink-0"
              onPress={() => ledgerPage.set(Math.min(pageCount(), ledgerPage() + 1))}
            >
              <Text class="text-[12px] text-foreground whitespace-nowrap">下一页 ›</Text>
            </Button>
          </View>
        </If>
      </View>

      {() => {
        const st = menuState();
        if (!st.open || !st.row) return null;
        const items = buildRowMenuItems(st.row);
        return (
          <>
            <View
              testID="ledger-context-menu-backdrop"
              style={{ position: "fixed", left: 0, top: 0, right: 0, bottom: 0, zIndex: 40 }}
              onPress={closeMenu}
            />
            <View
              testID="ledger-context-menu"
              style={{ position: "fixed", left: st.x, top: st.y, zIndex: 50 }}
              class="w-36 rounded-[10px] border border-border bg-popover shadow-2xl p-1 gap-0.5"
            >
              {items.map((item) => (
                <>
                  <If when={Boolean(item.separatorBefore)}>
                    <View class="h-[1px] bg-border/70 my-0.5" />
                  </If>
                  <View
                    role="menuitem"
                    testID={item.testID}
                    class={`rounded-[6px] px-3 justify-center py-2 ${
                      item.danger ? "hover:bg-destructive/12" : "hover:bg-accent"
                    }`}
                    onPress={item.onSelect}
                  >
                    <Text
                      class={`text-[12px] ${item.danger ? "text-destructive" : "text-foreground"}`}
                    >
                      {item.label}
                    </Text>
                  </View>
                </>
              ))}
            </View>
          </>
        );
      }}

      <If when={createKind() !== null || editingTrade() !== null}>
        <InvestmentTradeModal
          open={() => true}
          kind={() => (editingTrade()?.row.kind === "sell" ? "sell" : (createKind() ?? "buy"))}
          editing={editingTrade}
          onOpenChange={(next) => {
            if (!next) {
              createKind.set(null);
              editingTrade.set(null);
            }
          }}
          onSaved={() => {
            clearLedgerSnapshots();
            ledgerSub.markRefreshed();
            if (!editingTrade() && ledgerPage() !== 1) ledgerPage.set(1);
            else void load();
          }}
        />
      </If>

      <If when={detailRow() !== null}>
        <InvestmentDetailModal
          open={() => true}
          row={detailRow}
          onClose={() => detailRow.set(null)}
        />
      </If>

      <If when={deleteTarget() !== null}>
        <AppDialog
          name="investment-ledger-delete"
          testID="ledger-delete-dialog"
          open={() => true}
          onOpenChange={(next) => {
            if (!next && !deleting()) deleteTarget.set(null);
          }}
        >
          <ModalCard testID="ledger-delete-dialog-card" width={400} contentClass="p-5 gap-3">
            <Text class="text-[15px] font-semibold text-card-foreground">
              {t("transactions.deleteDialog.title")}
            </Text>
            <If when={deleteTarget() !== null}>
              <Text class="text-[12px] text-muted-foreground leading-[18px]">
                {t("investments.ledger.deleteContent", {
                  date: deleteTarget()!.date,
                  kind: t(`transactions.kind.${deleteTarget()!.kind}`),
                  instrument: instCell(deleteTarget()!),
                  amount: amtCell(deleteTarget()!),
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
                  {t("transactions.deleteDialog.cancel")}
                </Text>
              </Button>
              <Button
                testID="ledger-delete-confirm"
                disabled={deleting()}
                class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-destructive items-center justify-center`}
                onPress={() => {
                  void confirmDelete();
                }}
              >
                <Text class="text-[12px] font-medium text-destructive-foreground">
                  {t("transactions.deleteDialog.confirm")}
                </Text>
              </Button>
            </View>
          </ModalCard>
        </AppDialog>
      </If>
    </View>
  );
}
