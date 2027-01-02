import { cleanup, computed, effect, signal, Text, View, windowSize } from "nsh";
import { Button, type DataTableRef, type DataTableSort } from "nsh/base";
import { LedgerTransactions } from "../../api";
import { ActionIcon, ScrollableDataTable } from "../../components";
import { stepPeriodValue } from "../../components/UnifiedPeriodPicker";
import { formatAmount } from "../../money";
import { t } from "nsh/i18n";
import { createOverlayToken } from "../../overlayRegistry";
import type {
  Transaction,
  TransactionListFilter,
  TransactionListResult,
  TransactionSearchSummary,
  TransactionSortBy,
} from "../../types";
import {
  MAIN_LIST_KINDS,
  UNCATEGORIZED_ONLY,
  bumpTxRefresh,
  categoryManagerOpen,
  currentPeriodValue,
  periodToDateRange,
  resetTxFilters,
  resolveRequestKinds,
  setTxHideInvestmentRelated,
  supportsRowDetail,
  supportsRowDuplicate,
  supportsRowEdit,
  toggleKindInSelection,
  txFilterAccountId,
  txFilterCategoryId,
  txFilterKinds,
  txFilterMerchantId,
  txFilterPeriod,
  txFilterUnit,
  txHideInvestmentRelated,
  txPage,
  txPageSize,
  txRefreshTick,
} from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { isMobileTier } from "../../state/responsive";
import {
  baseCurrency,
  currencyByCode,
  subscribeLedgerChanged,
  refreshReferenceKinds,
} from "../../state/referenceStore";
import { currentRoute } from "../../state/router";
import { bindViewShortcuts } from "../../state/shortcuts";
import { toastError, toastSuccess } from "../../state/toast";
import { CategoryManagerDialog } from "../categories/CategoryManager";
import { AddItemModal } from "./AddItemModal";
import { RefundModal } from "./RefundModal";
import { TransactionDetailModal } from "./TransactionDetailModal";
import { TransactionModal, type EditableKind } from "./TransactionModal";
import { TransactionsBatchBar } from "./TransactionsBatchBar";
import { TransactionsFilterBar } from "./TransactionsFilterBar";
import { TransactionsMobileList } from "./TransactionsMobileList";
import {
  TransactionsDeleteDialogs,
  TransactionsDesktopContextMenu,
  TransactionsMobileFab,
  type TransactionsMenuState,
} from "./TransactionsOverlays";
import { TransactionsPagination } from "./TransactionsPagination";
import {
  EMPTY_SUMMARY,
  buildTransactionColumns,
  buildTransactionTableRows,
  type TransactionRowActions,
} from "./transactionsTable";

export function TransactionsView() {
  const rows = signal<Transaction[]>([]);
  const total = signal(0);
  const summary = signal<TransactionSearchSummary>(EMPTY_SUMMARY);
  const loading = signal(false);
  const loadError = signal<string | null>(null);
  const tableSort = signal<DataTableSort | null>({ key: "date", direction: "descending" });

  const formOpen = signal(false);
  const formEditing = signal<Transaction | null>(null);
  const formDuplicate = signal<Transaction | null>(null);
  const formInitKind = signal<EditableKind>("expense");

  const refundTarget = signal<Transaction | null>(null);
  const addItemTarget = signal<Transaction | null>(null);
  const detailTarget = signal<Transaction | null>(null);
  const deleteTarget = signal<Transaction | null>(null);
  const deleting = signal(false);

  const batchMode = signal(false);
  const selectedIds = signal<Set<string>>(new Set());
  const batchConfirmOpen = signal(false);
  const batchDeleting = signal(false);

  const mobileFiltersOpen = signal(false);
  const fabMenuOpen = signal(false);
  const mobileMenuRowId = signal<string | null>(null);
  const openMoreRowId = signal<string | null>(null);

  const menuState = signal<TransactionsMenuState>({
    open: false,
    row: null,
    x: 0,
    y: 0,
  });

  let tableRef: DataTableRef | null = null;
  let mounted = true;
  let loadSeq = 0;
  let lastHandledFocus: string | null = null;
  let lastHandledQueryKey: string | null = null;

  const closeMenu = () => {
    if (mobileMenuRowId() !== null) mobileMenuRowId.set(null);
    if (openMoreRowId() !== null) openMoreRowId.set(null);
    if (!menuState().open) return;
    menuState.set({ open: false, row: null, x: 0, y: 0 });
    tableRef?.clearMenuTarget();
  };

  const openRowMenu = (tx: Transaction, rawX: number, rawY: number) => {
    const size = windowSize();
    const menuWidth = 176;
    const menuHeight = 276;
    const x = Math.max(8, Math.min(Math.max(8, size.width - menuWidth - 8), rawX));
    const y = Math.max(8, Math.min(Math.max(8, size.height - menuHeight - 8), rawY));
    mobileMenuRowId.set(null);
    openMoreRowId.set(null);
    menuState.set({ open: true, row: tx, x, y });
  };

  const handleMoreMenuOpenChange = (txId: string, open: boolean) => {
    if (open) {
      menuState.set({ open: false, row: null, x: 0, y: 0 });
      tableRef?.clearMenuTarget();
      openMoreRowId.set(txId);
    } else if (openMoreRowId() === txId) {
      openMoreRowId.set(null);
    }
  };

  const handleMobileMenuOpenChange = (rowId: string, open: boolean) => {
    if (open) {
      menuState.set({ open: false, row: null, x: 0, y: 0 });
      tableRef?.clearMenuTarget();
      mobileMenuRowId.set(rowId);
    } else if (mobileMenuRowId() === rowId) {
      mobileMenuRowId.set(null);
    }
  };

  const menuOverlay = createOverlayToken("menu:tx-row", () => {
    if (!menuState().open && mobileMenuRowId() === null) return false;
    closeMenu();
    return true;
  });

  const fabOverlay = createOverlayToken("menu:tx-fab", () => {
    if (!fabMenuOpen()) return false;
    fabMenuOpen.set(false);
    return true;
  });

  effect(() => {
    menuOverlay.set(menuState().open || mobileMenuRowId() !== null);
  });

  effect(() => {
    fabOverlay.set(fabMenuOpen());
  });

  const routeDateFrom = signal<string | null>(null);
  const routeDateTo = signal<string | null>(null);

  const resetAllFilters = () => {
    routeDateFrom.set(null);
    routeDateTo.set(null);
    resetTxFilters();
  };

  const totalPages = () => Math.max(1, Math.ceil(total() / txPageSize()));

  const buildFilter = (): TransactionListFilter => {
    const { from, to } = periodToDateRange(txFilterUnit(), txFilterPeriod());
    const resolvedFrom = from ?? routeDateFrom();
    const resolvedTo = to ?? routeDateTo();
    const filter: TransactionListFilter = {
      page: txPage(),
      page_size: txPageSize(),
      kinds: resolveRequestKinds(txFilterKinds()),
    };
    if (resolvedFrom) filter.from = resolvedFrom;
    if (resolvedTo) filter.to = resolvedTo;
    if (txFilterAccountId()) filter.involving_account_id = txFilterAccountId();
    if (txFilterMerchantId()) filter.merchant_id = txFilterMerchantId();
    const catId = txFilterCategoryId();
    if (catId === UNCATEGORIZED_ONLY) filter.uncategorized_only = true;
    else if (catId) filter.category_id = catId;
    if (txHideInvestmentRelated()) filter.hide_investment_related = true;
    const sort = tableSort();
    if (sort && (sort.key === "date" || sort.key === "kind" || sort.key === "amount")) {
      filter.sort_by = sort.key as TransactionSortBy;
      filter.sort_dir = sort.direction === "ascending" ? "asc" : "desc";
    }
    return filter;
  };

  const loadList = async (seq = ++loadSeq) => {
    const filter = buildFilter();
    loading.set(true);
    loadError.set(null);
    try {
      const res = (await LedgerTransactions.listTransactions(filter)) as TransactionListResult;
      if (!mounted || seq !== loadSeq) return;
      if (res.items.length === 0 && res.total > 0 && txPage() > 1) {
        const clamped = Math.max(1, Math.ceil(res.total / txPageSize()));
        if (clamped < txPage()) {
          txPage.set(clamped);
          return;
        }
      }
      rows.set(res.items);
      total.set(res.total);
      summary.set(res.summary ?? EMPTY_SUMMARY);
    } catch (err) {
      if (!mounted || seq !== loadSeq) return;
      loadError.set(reportAppError(err));
      rows.set([]);
      total.set(0);
    } finally {
      if (mounted && seq === loadSeq) loading.set(false);
    }
  };

  effect(() => {
    const route = currentRoute();
    if (route.name !== "transactions") return;
    const q = route.query;
    const key = JSON.stringify(q ?? {});
    if (key !== lastHandledQueryKey) {
      lastHandledQueryKey = key;
      queueMicrotask(() => {
        if (!mounted || lastHandledQueryKey !== key) return;
        if (q?.account) {
          txFilterAccountId.set(q.account);
          txPage.set(1);
        }
        if (q?.merchant) {
          txFilterMerchantId.set(q.merchant);
          txPage.set(1);
        }
        if (q?.category) {
          txFilterCategoryId.set(q.category);
          txPage.set(1);
        }
        if (q?.dateFrom || q?.dateTo) {
          txFilterPeriod.set(null);
          routeDateFrom.set(q?.dateFrom ?? null);
          routeDateTo.set(q?.dateTo ?? null);
          txPage.set(1);
        }
        if (q?.focus && q.focus !== lastHandledFocus) {
          lastHandledFocus = q.focus;
          void LedgerTransactions.getTransaction(q.focus)
            .then((tx) => {
              if (mounted) detailTarget.set(tx as Transaction);
            })
            .catch(() => {});
        }
      });
    }
  });

  effect(() => {
    txFilterUnit();
    txFilterPeriod();
    routeDateFrom();
    routeDateTo();
    txFilterAccountId();
    txFilterMerchantId();
    txFilterCategoryId();
    txFilterKinds();
    txHideInvestmentRelated();
    tableSort();
    txPage();
    txPageSize();
    txRefreshTick();
    const seq = ++loadSeq;
    queueMicrotask(() => {
      if (!mounted || seq !== loadSeq) return;
      void loadList(seq);
    });
  });

  const ledgerSub = subscribeLedgerChanged(
    () => {
      bumpTxRefresh();
    },
    { scopes: ["transactions", "accounts", "categories", "merchants", "currencies", "items"] },
  );
  const triggerManualRefresh = () => {
    ledgerSub.markRefreshed();
    bumpTxRefresh();
  };

  const setGranularity = (g: "month" | "quarter" | "year") => {
    txFilterUnit.set(g);
    txFilterPeriod.set(currentPeriodValue(g));
    txPage.set(1);
  };
  const stepPeriod = (dir: -1 | 1) => {
    const unit = txFilterUnit();
    const cur = txFilterPeriod() ?? currentPeriodValue(unit);
    txFilterPeriod.set(stepPeriodValue(unit, cur, dir));
    txPage.set(1);
  };
  const stepPage = (dir: -1 | 1) => {
    const target = txPage() + dir;
    if (target < 1 || target > totalPages()) return;
    txPage.set(target);
  };
  const toggleKindByIndex = (index: number) => {
    const kind = MAIN_LIST_KINDS[index];
    if (!kind) return;
    txFilterKinds.set(toggleKindInSelection(txFilterKinds(), kind));
    txPage.set(1);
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
      a: () => openCreate("expense"),
      i: () => toggleKindByIndex(0),
      e: () => toggleKindByIndex(1),
      t: () => toggleKindByIndex(2),
      r: () => toggleKindByIndex(3),
      escape: () => {
        tableRef?.select(null);
        batchMode.set(false);
        selectedIds.set(new Set());
        resetAllFilters();
      },
    },
    { view: "transactions" },
  );

  cleanup(() => {
    mounted = false;
    menuOverlay.set(false);
    fabOverlay.set(false);
    ledgerSub.unsubscribe();
    unbindShortcuts();
  });

  const openCreate = (kind: EditableKind = "expense") => {
    fabMenuOpen.set(false);
    formEditing.set(null);
    formDuplicate.set(null);
    formInitKind.set(kind);
    formOpen.set(true);
  };

  const openEdit = (tx: Transaction) => {
    closeMenu();
    detailTarget.set(null);
    formDuplicate.set(null);
    formEditing.set(tx);
    formOpen.set(true);
  };

  const openDuplicate = (tx: Transaction) => {
    closeMenu();
    if (!supportsRowDuplicate(tx)) return;
    formEditing.set(null);
    formDuplicate.set(tx);
    formInitKind.set(tx.kind as EditableKind);
    formOpen.set(true);
  };

  const openRefund = (tx: Transaction) => {
    closeMenu();
    detailTarget.set(null);
    refundTarget.set(tx);
  };

  const openAddItem = (tx: Transaction) => {
    closeMenu();
    detailTarget.set(null);
    addItemTarget.set(tx);
  };

  const openDetail = (tx: Transaction) => {
    closeMenu();
    detailTarget.set(tx);
  };

  const requestDelete = (tx: Transaction) => {
    closeMenu();
    detailTarget.set(null);
    deleteTarget.set(tx);
  };

  const rowActions: TransactionRowActions = {
    onOpenDetail: openDetail,
    onOpenEdit: openEdit,
    onOpenDuplicate: openDuplicate,
    onOpenRefund: openRefund,
    onOpenAddItem: openAddItem,
    onRequestDelete: requestDelete,
  };

  const confirmDeleteSingle = async () => {
    const target = deleteTarget();
    if (!target || deleting()) return;
    deleting.set(true);
    try {
      await LedgerTransactions.deleteTransaction(target.id);
      deleteTarget.set(null);
      toastSuccess("已删除交易");
      void refreshReferenceKinds(["accounts"]);
      triggerManualRefresh();
    } catch (err) {
      toastError(t("transactions.list.deleteFailed", { msg: reportAppError(err) }));
    } finally {
      deleting.set(false);
    }
  };

  const toggleSelectRow = (id: string) => {
    const next = new Set(selectedIds());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selectedIds.set(next);
  };

  const toggleSelectAllOnPage = () => {
    const list = rows();
    const cur = selectedIds();
    const allSelected = list.length > 0 && list.every((r) => cur.has(r.id));
    if (allSelected) {
      const next = new Set(cur);
      for (const r of list) next.delete(r.id);
      selectedIds.set(next);
    } else {
      const next = new Set(cur);
      for (const r of list) next.add(r.id);
      selectedIds.set(next);
    }
  };

  const toggleBatchMode = () => {
    const next = !batchMode();
    batchMode.set(next);
    if (!next) selectedIds.set(new Set());
  };

  const confirmBatchDelete = async () => {
    const ids = [...selectedIds()];
    if (ids.length === 0 || batchDeleting()) return;
    batchDeleting.set(true);
    try {
      await LedgerTransactions.deleteTransactions(ids);
      batchConfirmOpen.set(false);
      selectedIds.set(new Set());
      batchMode.set(false);
      toastSuccess(t("transactions.batchDelete.deleted", { n: ids.length }));
      void refreshReferenceKinds(["accounts"]);
      triggerManualRefresh();
    } catch (err) {
      toastError(t("transactions.batchDelete.deleteFailed", { msg: reportAppError(err) }));
    } finally {
      batchDeleting.set(false);
    }
  };

  const applyAccountDrill = (accountId: string) => {
    txFilterAccountId.set(txFilterAccountId() === accountId ? null : accountId);
    txPage.set(1);
  };

  const applyMerchantDrill = (merchantId: string) => {
    txFilterMerchantId.set(txFilterMerchantId() === merchantId ? null : merchantId);
    txPage.set(1);
  };

  const tableRows = computed(() => buildTransactionTableRows(rows(), selectedIds()));

  const columns = computed(() =>
    buildTransactionColumns({
      rows,
      batchMode,
      selectedIds,
      onToggleSelectRow: toggleSelectRow,
      onApplyAccountDrill: applyAccountDrill,
      onApplyMerchantDrill: applyMerchantDrill,
      rowActions,
      openMoreRowId,
      onMoreMenuOpenChange: handleMoreMenuOpenChange,
    }),
  );

  const hasFilters = () =>
    txFilterAccountId() !== null ||
    txFilterMerchantId() !== null ||
    txFilterCategoryId() !== null ||
    (txFilterKinds()?.length ?? 0) > 0 ||
    txFilterPeriod() !== null ||
    routeDateFrom() !== null ||
    routeDateTo() !== null;

  const activateRow = (tx: Transaction) => {
    if (supportsRowDetail(tx)) openDetail(tx);
    else if (supportsRowEdit(tx)) openEdit(tx);
    else openDetail(tx);
  };

  return (
    <View testID="view-transactions" class="flex-1 min-h-0 gap-3 pb-4">
      <TransactionsFilterBar
        summary={summary}
        hasFilters={hasFilters}
        batchMode={batchMode}
        onToggleBatchMode={toggleBatchMode}
        mobileFiltersOpen={mobileFiltersOpen}
        onToggleMobileFilters={() => {
          mobileFiltersOpen.set(!mobileFiltersOpen());
        }}
        onOpenCreate={openCreate}
        onResetFilters={resetAllFilters}
      />

      <If when={batchMode()}>
        <TransactionsBatchBar
          selectedCount={() => selectedIds().size}
          onToggleSelectAll={toggleSelectAllOnPage}
          onRequestDelete={() => {
            batchConfirmOpen.set(true);
          }}
          onClearSelection={() => {
            selectedIds.set(new Set());
          }}
          onExitBatchMode={() => {
            batchMode.set(false);
            selectedIds.set(new Set());
          }}
        />
      </If>

      <If when={loadError() !== null}>
        <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 py-2 flex-row items-center justify-between">
          <Text class="text-[12px] text-destructive">{loadError() ?? ""}</Text>
          <Button
            class="h-7 px-2.5 rounded-[5px] border border-destructive/40 bg-card items-center justify-center"
            onPress={() => {
              void loadList();
            }}
          >
            <Text class="text-[11px] text-destructive">{t("common.retry")}</Text>
          </Button>
        </View>
      </If>

      <View class="flex-1 min-h-[260px] rounded-[12px] border border-border bg-card overflow-hidden">
        <If when={!isMobileTier()}>
          <View class="px-3.5 py-2 border-b border-border/70 flex-row flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
            <View class="flex-row flex-wrap items-center gap-4">
              <View class="flex-row items-center gap-1">
                <Text class="text-[11px] text-muted-foreground">净收入</Text>
                <Text
                  testID="tx-summary-income"
                  class="text-[12px] font-semibold text-success tabular-nums"
                >
                  {formatAmount(summary().income_net_cents, currencyByCode(baseCurrency()))}
                </Text>
              </View>
              <View class="flex-row items-center gap-1">
                <Text class="text-[11px] text-muted-foreground">净支出</Text>
                <Text
                  testID="tx-summary-expense"
                  class="text-[12px] font-semibold text-destructive tabular-nums"
                >
                  {formatAmount(summary().expense_net_cents, currencyByCode(baseCurrency()))}
                </Text>
              </View>
              <View class="flex-row items-center gap-1">
                <Text class="text-[11px] text-muted-foreground">结余</Text>
                <Text
                  testID="tx-summary-net"
                  class="text-[12px] font-semibold text-foreground tabular-nums"
                >
                  {formatAmount(
                    summary().income_net_cents - summary().expense_net_cents,
                    currencyByCode(baseCurrency()),
                  )}
                </Text>
              </View>
              <View class="flex-row items-center gap-1">
                <Text class="text-[11px] text-muted-foreground">转账</Text>
                <Text
                  testID="tx-summary-transfer"
                  class="text-[12px] font-medium text-info tabular-nums"
                >
                  {formatAmount(summary().transfer_cents, currencyByCode(baseCurrency()))}
                </Text>
              </View>
            </View>
            <Button
              testID="tx-hide-investment-toggle"
              class={`h-6 px-2 rounded-full flex-row items-center justify-center gap-1 ${
                txHideInvestmentRelated()
                  ? "border border-primary/40 bg-primary/12"
                  : "hover:bg-accent"
              }`}
              onPress={() => {
                setTxHideInvestmentRelated(!txHideInvestmentRelated());
                txPage.set(1);
              }}
            >
              <ActionIcon
                name={() => (txHideInvestmentRelated() ? "eye-off" : "eye")}
                tone={() => (txHideInvestmentRelated() ? "primary" : "muted")}
                size={12}
              />
              <Text
                class={`text-[11px] whitespace-nowrap ${
                  txHideInvestmentRelated() ? "text-primary font-medium" : "text-muted-foreground"
                }`}
              >
                {txHideInvestmentRelated() ? "已隐藏投资流水" : "隐藏投资"}
              </Text>
            </Button>
          </View>
        </If>
        <If
          when={isMobileTier()}
          else={
            <Each of={[batchMode() ? "b" : "n"]} key={(sig) => sig}>
              {() => (
                <ScrollableDataTable
                  ref={(r) => {
                    tableRef = r;
                  }}
                  testID="tx-data-table"
                  columns={columns()}
                  data={tableRows()}
                  sort={tableSort()}
                  onSortChange={(e) => {
                    tableSort.set(e.sort);
                    txPage.set(1);
                  }}
                  rowHeight={36}
                  headerHeight={32}
                  stripe
                  loading={loading() && rows().length === 0}
                  accessibilityLabel="交易列表"
                  class="flex-1 min-h-0 h-full w-full"
                  classes={{
                    header: "bg-muted/60 border-b border-border/80",
                    headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                    row: "border-b border-border/40",
                    rowOdd: "bg-muted/25",
                    rowHover: "bg-accent/50",
                    rowSelected: "bg-primary/12",
                    rowActive: "bg-primary/18",
                    cell: "text-[12px] text-foreground px-2.5",
                  }}
                  onRowActivate={(e) => {
                    const tx = rows()[e.row];
                    if (tx) activateRow(tx);
                  }}
                  onDoublePress={(e) => {
                    if (e.target.row === null || e.target.row === undefined) return;
                    const tx = rows()[e.target.row];
                    if (tx) activateRow(tx);
                  }}
                  onContextMenu={(e) => {
                    if (e.row === null || e.row === undefined) return;
                    const tx = rows()[e.row];
                    if (!tx) return;
                    openRowMenu(tx, e.x, e.y);
                  }}
                  empty={
                    <View class="py-14 items-center justify-center gap-2">
                      <Text class="text-[13px] text-muted-foreground">
                        {hasFilters()
                          ? t("transactions.list.emptyFiltered")
                          : t("transactions.list.empty")}
                      </Text>
                      <Button
                        testID="tx-empty-action"
                        class="h-8 px-3 rounded-[6px] bg-primary items-center justify-center"
                        onPress={() => {
                          if (hasFilters()) resetAllFilters();
                          else openCreate("expense");
                        }}
                      >
                        <Text class="text-[12px] font-medium text-primary-foreground">
                          {hasFilters()
                            ? t("transactions.filter.clear")
                            : t("transactions.create.button")}
                        </Text>
                      </Button>
                    </View>
                  }
                />
              )}
            </Each>
          }
        >
          <TransactionsMobileList
            rows={rows}
            loading={loading}
            hasFilters={hasFilters}
            batchMode={batchMode}
            selectedIds={selectedIds}
            mobileMenuRowId={mobileMenuRowId}
            onMobileMenuOpenChange={handleMobileMenuOpenChange}
            onToggleSelectRow={toggleSelectRow}
            onActivateRow={activateRow}
            onResetFilters={resetAllFilters}
            onOpenCreate={openCreate}
            rowActions={rowActions}
          />
        </If>

        <TransactionsPagination total={total} totalPages={totalPages} />
      </View>

      <If when={isMobileTier()}>
        <TransactionsMobileFab
          open={fabMenuOpen}
          onOpenChange={(open) => {
            fabMenuOpen.set(open);
          }}
          onCreate={openCreate}
        />
      </If>

      <TransactionsDesktopContextMenu
        state={menuState}
        onClose={closeMenu}
        rowActions={rowActions}
      />

      <TransactionModal
        open={formOpen}
        editing={formEditing}
        duplicateFrom={formDuplicate}
        initialKind={formInitKind}
        onClose={() => {
          formOpen.set(false);
          formEditing.set(null);
          formDuplicate.set(null);
        }}
        onSaved={() => {
          formOpen.set(false);
          formEditing.set(null);
          formDuplicate.set(null);
          triggerManualRefresh();
        }}
      />

      <RefundModal
        open={() => refundTarget() !== null}
        target={refundTarget}
        onClose={() => {
          refundTarget.set(null);
        }}
        onCreated={() => {
          refundTarget.set(null);
          triggerManualRefresh();
        }}
      />

      <AddItemModal
        open={() => addItemTarget() !== null}
        target={addItemTarget}
        onClose={() => {
          addItemTarget.set(null);
        }}
        onCreated={() => {
          addItemTarget.set(null);
          triggerManualRefresh();
        }}
      />

      <TransactionDetailModal
        open={() => detailTarget() !== null}
        transaction={detailTarget}
        onClose={() => {
          detailTarget.set(null);
          lastHandledFocus = null;
        }}
        onEdit={(tx) => openEdit(tx)}
        onRefund={(tx) => openRefund(tx)}
        onDelete={(tx) => requestDelete(tx)}
      />

      <TransactionsDeleteDialogs
        deleteTarget={deleteTarget}
        deleting={deleting}
        onCancelDelete={() => {
          deleteTarget.set(null);
        }}
        onConfirmDelete={() => {
          void confirmDeleteSingle();
        }}
        batchConfirmOpen={batchConfirmOpen}
        batchDeleting={batchDeleting}
        batchSelectedCount={() => selectedIds().size}
        onCancelBatchDelete={() => {
          batchConfirmOpen.set(false);
        }}
        onConfirmBatchDelete={() => {
          void confirmBatchDelete();
        }}
      />

      <CategoryManagerDialog
        open={categoryManagerOpen}
        onOpenChange={(next) => {
          categoryManagerOpen.set(next);
        }}
      />
    </View>
  );
}
