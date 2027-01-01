import { cleanup, effect, Overlay, Scroll, signal, Text, View, windowSize } from "nsh";
import {
  Button,
  Checkbox,
  DataTable,
  Menu,
  MenuItem,
  MenuSeparator,
  Tooltip,
  type DataTableColumn,
  type DataTableRef,
} from "nsh/base";
import { LedgerTransactions } from "../../api";
import { ActionIcon, AppDialog, PinyinCombobox, UnifiedPeriodPicker } from "../../components";
import { stepPeriodValue } from "../../components/UnifiedPeriodPicker";
import { t, type TranslationKey } from "nsh/i18n";
import { formatAmount, formatCount } from "../../money";
import { createOverlayToken } from "../../overlayRegistry";
import type {
  Transaction,
  TransactionListFilter,
  TransactionListResult,
  TransactionSearchSummary,
} from "../../types";
import {
  KIND_META,
  MAIN_LIST_KINDS,
  TX_PAGE_SIZE_OPTIONS,
  UNCATEGORIZED_ONLY,
  bumpTxRefresh,
  categoryManagerOpen,
  currentPeriodValue,
  periodToDateRange,
  resetTxFilters,
  resolveRequestKinds,
  setTxHideInvestmentRelated,
  setTxPageSize,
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
  type PeriodUnit,
} from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import {
  isMobileTier,
  keyboardBottomOffset,
  modalCardClass,
  modalCardStyle,
  showShortcutHints,
  touchControlHeight,
} from "../../state/responsive";
import {
  accountById,
  accounts,
  baseCurrency,
  categories,
  categoryPath,
  currencyByCode,
  merchantById,
  merchants,
  onLedgerEvent,
  referenceVersion,
  refreshReferenceKinds,
} from "../../state/referenceStore";
import { currentRoute, navigate } from "../../state/router";
import {
  onCreateTransactionShortcut,
  onEscapeShortcut,
  onGranularityShortcut,
  onKindToggleShortcut,
  onPaginationShortcut,
  onPeriodStepShortcut,
} from "../../state/shortcuts";
import { toastError, toastSuccess } from "../../state/toast";
import { CategoryManagerDialog } from "../categories/CategoryManager";
import { RefundModal } from "./RefundModal";
import { TransactionDetailModal } from "./TransactionDetailModal";
import { TransactionModal, type EditableKind } from "./TransactionModal";

const EMPTY_SUMMARY: TransactionSearchSummary = {
  income_net_cents: 0,
  expense_net_cents: 0,
  transfer_cents: 0,
  buy_cents: 0,
  sell_cents: 0,
};

interface TableRow {
  select?: string;
  id: string;
  date: string;
  kind: string;
  amount: string;
  account: string;
  category: string;
  merchant: string;
  note: string;
}

const CELL_DRILL_BUTTON_HORIZONTAL_PADDING = 8;
const TRUNCATION_EPSILON = 0.5;

function OverflowTooltipButton(props: {
  testID: string;
  tooltipTestID?: string;
  displayText: string;
  fullText: string;
  active: () => boolean;
  onPress: () => void;
}) {
  const lineWidth = signal(-1);
  const buttonWidth = signal(-1);
  const showTooltip = () => {
    if (props.fullText.length === 0) return false;
    if (props.displayText !== props.fullText) return true;
    const textW = lineWidth();
    const boxW = buttonWidth();
    return (
      textW >= 0 &&
      boxW > 0 &&
      textW > boxW - CELL_DRILL_BUTTON_HORIZONTAL_PADDING + TRUNCATION_EPSILON
    );
  };

  return (
    <Button
      testID={props.testID}
      tooltip={
        showTooltip() ? (
          <Tooltip
            testID={props.tooltipTestID}
            class="max-w-[320px] rounded-[6px] border border-border bg-popover px-2 py-1 shadow-lg"
          >
            <Text class="text-[12px] text-popover-foreground">{props.fullText}</Text>
          </Tooltip>
        ) : undefined
      }
      class="h-6 px-1 rounded-[4px] flex-row items-center justify-start hover:bg-accent shrink min-w-0 overflow-hidden"
      onLayout={(e) => {
        const next = e.bounds.size.width;
        if (next !== buttonWidth()) buttonWidth.set(next);
      }}
      onPress={props.onPress}
    >
      <Text
        class={`text-[12px] truncate min-w-0 ${
          props.active() ? "text-primary font-medium" : "text-foreground hover:text-primary"
        }`}
        style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
        onTextLayout={(e) => {
          const next = e.lines[0]?.bounds.size.width ?? 0;
          if (next !== lineWidth()) lineWidth.set(next);
        }}
      >
        {props.displayText}
      </Text>
    </Button>
  );
}

export function TransactionsView() {
  const rows = signal<Transaction[]>([]);
  const total = signal(0);
  const summary = signal<TransactionSearchSummary>(EMPTY_SUMMARY);
  const loading = signal(false);
  const loadError = signal<string | null>(null);

  const formOpen = signal(false);
  const formEditing = signal<Transaction | null>(null);
  const formDuplicate = signal<Transaction | null>(null);
  const formInitKind = signal<EditableKind>("expense");

  const refundTarget = signal<Transaction | null>(null);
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

  const menuState = signal<{ open: boolean; row: Transaction | null; x: number; y: number }>({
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
    if (!menuState().open) return;
    menuState.set({ open: false, row: null, x: 0, y: 0 });
    tableRef?.clearMenuTarget();
  };

  const openRowMenu = (tx: Transaction, rawX: number, rawY: number) => {
    const size = windowSize();
    const menuWidth = 176;
    const menuHeight = 240;
    const x = Math.max(8, Math.min(Math.max(8, size.width - menuWidth - 8), rawX));
    const y = Math.max(8, Math.min(Math.max(8, size.height - menuHeight - 8), rawY));
    mobileMenuRowId.set(null);
    menuState.set({ open: true, row: tx, x, y });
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
    txPage();
    txPageSize();
    txRefreshTick();
    const seq = ++loadSeq;
    queueMicrotask(() => {
      if (!mounted || seq !== loadSeq) return;
      void loadList(seq);
    });
  });

  const offLedger = onLedgerEvent((ev) => {
    if (ev.event === "ledger:changed") {
      bumpTxRefresh();
    }
  });

  const offGranularity = onGranularityShortcut((g) => {
    if (currentRoute().name !== "transactions") return;
    txFilterUnit.set(g);
    txFilterPeriod.set(currentPeriodValue(g));
    txPage.set(1);
  });

  const offStep = onPeriodStepShortcut((dir) => {
    if (currentRoute().name !== "transactions") return;
    const unit = txFilterUnit();
    const cur = txFilterPeriod() ?? currentPeriodValue(unit);
    txFilterPeriod.set(stepPeriodValue(unit, cur, dir === "next" ? 1 : -1));
    txPage.set(1);
  });

  const offPage = onPaginationShortcut((dir) => {
    if (currentRoute().name !== "transactions") return;
    const target = dir === "next" ? txPage() + 1 : txPage() - 1;
    if (target < 1 || target > totalPages()) return;
    txPage.set(target);
  });

  const offEscape = onEscapeShortcut(() => {
    if (currentRoute().name !== "transactions") return;
    tableRef?.select(null);
    batchMode.set(false);
    selectedIds.set(new Set());
    routeDateFrom.set(null);
    routeDateTo.set(null);
    resetTxFilters();
  });

  const offCreateTx = onCreateTransactionShortcut(() => {
    if (currentRoute().name !== "transactions") return;
    openCreate("expense");
  });

  const offKindToggle = onKindToggleShortcut((index) => {
    if (currentRoute().name !== "transactions") return;
    const kind = MAIN_LIST_KINDS[index];
    if (!kind) return;
    txFilterKinds.set(toggleKindInSelection(txFilterKinds(), kind));
    txPage.set(1);
  });

  cleanup(() => {
    mounted = false;
    menuOverlay.set(false);
    fabOverlay.set(false);
    offLedger();
    offGranularity();
    offStep();
    offPage();
    offEscape();
    offCreateTx();
    offKindToggle();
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

  const openDetail = (tx: Transaction) => {
    closeMenu();
    detailTarget.set(tx);
  };

  const requestDelete = (tx: Transaction) => {
    closeMenu();
    detailTarget.set(null);
    deleteTarget.set(tx);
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
      bumpTxRefresh();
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
      bumpTxRefresh();
    } catch (err) {
      toastError(t("transactions.batchDelete.deleteFailed", { msg: reportAppError(err) }));
    } finally {
      batchDeleting.set(false);
    }
  };

  const accountItems = () =>
    accounts().map((a) => ({
      value: a.id,
      title: a.is_archived ? `${a.name}（已归档）` : a.name,
    }));

  const merchantItems = () =>
    [...merchants()]
      .sort((a, b) => a.name.localeCompare(b.name, "zh"))
      .map((m) => ({ value: m.id, title: m.name }));

  const categoryFilterItems = () => {
    const list = categories().filter((c) => !c.is_deleted);
    const parentName = new Map(list.filter((c) => c.parent_id === null).map((c) => [c.id, c.name]));
    return [
      { value: UNCATEGORIZED_ONLY, title: t("transactions.filter.uncategorized") },
      ...list
        .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "zh"))
        .map((c) => {
          const p = c.parent_id ? parentName.get(c.parent_id) : undefined;
          return {
            value: c.id,
            title: p ? `${p} > ${c.name}` : c.name,
          };
        }),
    ];
  };

  const txAccountLabel = (tx: Transaction): string => {
    const fromName = tx.account_id
      ? (accountById(tx.account_id)?.name ?? tx.account_id)
      : "多账户拆账";
    if (tx.kind === "transfer" && tx.to_account_id) {
      return `${fromName} → ${accountById(tx.to_account_id)?.name ?? tx.to_account_id}`;
    }
    if (tx.fundings.length > 1) {
      return `${fromName}等${tx.fundings.length}账户`;
    }
    return fromName;
  };

  const tableRows = (): TableRow[] => {
    referenceVersion();
    return rows().map((tx) => {
      const meta = KIND_META[tx.kind];
      const cur = currencyByCode(tx.currency_code);
      const accountText = txAccountLabel(tx);
      const catText = tx.category_id ? categoryPath(tx.category_id) || "—" : "—";
      const merchText = tx.merchant_id ? (merchantById(tx.merchant_id)?.name ?? "—") : "—";
      return {
        select: selectedIds().has(tx.id) ? "✓" : "",
        id: tx.id,
        date: tx.date,
        kind: t((meta?.labelKey ?? "transactions.kind.expense") as TranslationKey),
        amount: `${meta?.sign ?? ""}${formatAmount(tx.amount_cents, cur)}`,
        account: accountText,
        category: catText,
        merchant: merchText,
        note: tx.note ?? "—",
      };
    });
  };

  const applyAccountDrill = (accountId: string) => {
    txFilterAccountId.set(txFilterAccountId() === accountId ? null : accountId);
    txPage.set(1);
  };

  const applyMerchantDrill = (merchantId: string) => {
    txFilterMerchantId.set(txFilterMerchantId() === merchantId ? null : merchantId);
    txPage.set(1);
  };

  const shortTransferAccountLabel = (name: string, isHidden = false): string => {
    if (isHidden && /^无\([^)]+\)$/.test(name)) return "无";
    const chars = Array.from(name);
    return chars.length > 3 ? chars.slice(0, 3).join("") : name;
  };

  const columns = (): DataTableColumn[] => {
    const cols: DataTableColumn[] = [];
    if (batchMode()) {
      cols.push({
        key: "select",
        title: "选",
        width: 44,
        align: "center",
        fixed: "left",
        renderCell: (cell) => {
          const tx = rows()[cell.row];
          if (!tx) return <View />;
          const checked = selectedIds().has(tx.id);
          return (
            <View class="flex-1 items-center justify-center">
              <Checkbox
                testID={`tx-select-row-${cell.row}`}
                checked={checked}
                accessibilityLabel={tx.date}
                class="w-5 h-5 items-center justify-center"
                indicatorClass="w-5 h-5 rounded-[4px] border border-input bg-background checked:border-primary checked:bg-primary items-center justify-center"
                indicator={
                  <If when={checked}>
                    <Text class="text-[11px] font-bold text-primary-foreground">✓</Text>
                  </If>
                }
                onChange={() => {
                  toggleSelectRow(tx.id);
                }}
              />
            </View>
          );
        },
      });
    }
    cols.push(
      { key: "date", title: "日期", width: 96, fixed: "left" },
      {
        key: "kind",
        title: "类型",
        width: 84,
        renderCell: (cell) => {
          const tx = rows()[cell.row];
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
          const tx = rows()[cell.row];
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
      {
        key: "account",
        title: "账户",
        width: 140,
        renderCell: (cell) => {
          const tx = rows()[cell.row];
          if (!tx) return <View />;
          const fromId = tx.account_id;
          const fromAccount = fromId ? accountById(fromId) : undefined;
          const fromName = fromId ? (fromAccount?.name ?? fromId) : "多账户拆账";
          const isTransferTo = tx.kind === "transfer" && Boolean(tx.to_account_id);
          const toId = isTransferTo ? tx.to_account_id! : null;
          const toAccount = toId ? accountById(toId) : undefined;
          const toName = toId ? (toAccount?.name ?? toId) : null;
          const fromDisplay = isTransferTo
            ? shortTransferAccountLabel(fromName, fromAccount?.is_hidden)
            : fromName;
          const toDisplay =
            toName !== null ? shortTransferAccountLabel(toName, toAccount?.is_hidden) : null;
          const suffix =
            !isTransferTo && tx.fundings.length > 1 ? `等${tx.fundings.length}账户` : "";
          const fromActive = () => fromId !== null && txFilterAccountId() === fromId;
          const toActive = () => toId !== null && txFilterAccountId() === toId;
          return (
            <View class="flex-1 flex-row items-center justify-start gap-0.5 min-w-0 overflow-hidden">
              <If
                when={fromId !== null}
                else={
                  <Text
                    class="text-[12px] text-foreground truncate min-w-0"
                    style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                  >
                    {fromDisplay}
                  </Text>
                }
              >
                <OverflowTooltipButton
                  testID={`tx-account-drill-${cell.row}`}
                  tooltipTestID={`tx-account-tooltip-${cell.row}`}
                  displayText={fromDisplay}
                  fullText={fromName}
                  active={fromActive}
                  onPress={() => {
                    if (fromId) applyAccountDrill(fromId);
                  }}
                />
              </If>
              <If when={toId !== null && toName !== null && toDisplay !== null}>
                <Text class="text-[11px] text-muted-foreground shrink-0">→</Text>
                <OverflowTooltipButton
                  testID={`tx-to-account-drill-${cell.row}`}
                  tooltipTestID={`tx-to-account-tooltip-${cell.row}`}
                  displayText={toDisplay ?? ""}
                  fullText={toName ?? ""}
                  active={toActive}
                  onPress={() => {
                    if (toId) applyAccountDrill(toId);
                  }}
                />
              </If>
              <If when={suffix.length > 0}>
                <Text class="text-[11px] text-muted-foreground shrink-0">{suffix}</Text>
              </If>
            </View>
          );
        },
      },
      { key: "category", title: "分类", width: 160 },
      {
        key: "merchant",
        title: t("transactions.columns.merchant"),
        width: 140,
        renderCell: (cell) => {
          const tx = rows()[cell.row];
          if (!tx) return <View />;
          const mid = tx.merchant_id;
          const name = mid ? (merchantById(mid)?.name ?? "—") : "—";
          const active = () => mid !== null && txFilterMerchantId() === mid;
          return (
            <View class="flex-1 flex-row items-center justify-start min-w-0 overflow-hidden">
              <If
                when={mid !== null}
                else={
                  <Text
                    class="text-[12px] text-muted-foreground truncate min-w-0"
                    style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                  >
                    {name}
                  </Text>
                }
              >
                <OverflowTooltipButton
                  testID={`tx-merchant-drill-${cell.row}`}
                  tooltipTestID={`tx-merchant-tooltip-${cell.row}`}
                  displayText={name}
                  fullText={name}
                  active={active}
                  onPress={() => {
                    if (mid) applyMerchantDrill(mid);
                  }}
                />
              </If>
            </View>
          );
        },
      },
    );
    cols.push(
      { key: "note", title: "备注", width: 170, grow: 1 },
      {
        key: "actions",
        title: "",
        width: 48,
        align: "center",
        fixed: "right",
        renderCell: (cell) => {
          const tx = rows()[cell.row];
          if (!tx) return <View />;
          return (
            <View class="flex-1 items-center justify-center">
              <Button
                testID={`tx-row-more-${cell.row}`}
                accessibilityLabel={t("transactions.menu.detail")}
                class="w-7 h-7 rounded-[6px] items-center justify-center hover:bg-accent"
                onPress={() => {
                  const size = windowSize();
                  openRowMenu(
                    tx,
                    size.width - 212,
                    Math.min(size.height - 260, 140 + cell.row * 34),
                  );
                }}
              >
                <Text class="text-[14px] leading-[1] text-muted-foreground">⋯</Text>
              </Button>
            </View>
          );
        },
      },
    );
    return cols;
  };

  const baseCur = () => currencyByCode(baseCurrency());
  const hasFilters = () =>
    txFilterAccountId() !== null ||
    txFilterMerchantId() !== null ||
    txFilterCategoryId() !== null ||
    (txFilterKinds()?.length ?? 0) > 0 ||
    txFilterPeriod() !== null;

  const activateRow = (tx: Transaction) => {
    if (supportsRowDetail(tx)) openDetail(tx);
    else if (supportsRowEdit(tx)) openEdit(tx);
    else openDetail(tx);
  };

  const categoryFilterText = () => {
    const cid = txFilterCategoryId();
    if (!cid) return null;
    if (cid === UNCATEGORIZED_ONLY) return t("transactions.filter.uncategorized");
    return categoryPath(cid) || cid;
  };

  return (
    <View testID="view-transactions" class="flex-1 min-h-0 gap-3 pb-4">
      <View class="rounded-[12px] border border-border bg-card p-3 gap-2.5">
        <View class="flex-row flex-wrap items-center justify-between gap-2 min-w-0">
          <View
            class={
              isMobileTier()
                ? "w-full min-w-0 flex-row items-center gap-2"
                : "flex-row flex-wrap items-center gap-2"
            }
          >
            <View class="shrink-0 flex-row rounded-[6px] border border-border/80 bg-background p-0.5">
              {(
                [
                  { id: "month", label: "月", shortcut: "m" },
                  { id: "quarter", label: "季", shortcut: "q" },
                  { id: "year", label: "年", shortcut: "y" },
                ] as { id: PeriodUnit; label: string; shortcut: string }[]
              ).map((u) => (
                <Button
                  testID={`tx-unit-${u.id}`}
                  class={`rounded-[4px] px-2.5 h-7 flex-row items-center justify-center gap-1 ${
                    txFilterUnit() === u.id ? "bg-primary" : "hover:bg-accent"
                  }`}
                  onPress={() => {
                    txFilterUnit.set(u.id);
                    txFilterPeriod.set(currentPeriodValue(u.id));
                    txPage.set(1);
                  }}
                >
                  <Text
                    class={`text-[12px] whitespace-nowrap ${
                      txFilterUnit() === u.id
                        ? "text-primary-foreground font-medium"
                        : "text-foreground"
                    }`}
                  >
                    {u.label}
                  </Text>
                  <If when={showShortcutHints()}>
                    <Text
                      class={`text-[10px] whitespace-nowrap ${
                        txFilterUnit() === u.id
                          ? "text-primary-foreground/75"
                          : "text-muted-foreground"
                      }`}
                    >
                      {u.shortcut}
                    </Text>
                  </If>
                </Button>
              ))}
            </View>

            <View class={isMobileTier() ? "flex-1 min-w-0" : "w-[208px]"}>
              <UnifiedPeriodPicker
                mode={txFilterUnit()}
                name="tx-list-period"
                value={txFilterPeriod}
                onChange={(v) => {
                  txFilterPeriod.set(v);
                  txPage.set(1);
                }}
                showStepper
                stepShortcutHints={showShortcutHints() ? [",", "."] : undefined}
                inputTestID="tx-period-input"
              />
            </View>

            <If when={!isMobileTier() && txFilterPeriod() !== null}>
              <Button
                testID="tx-period-clear"
                class="h-8 px-2.5 rounded-[6px] border border-border bg-background hover:bg-accent flex-row items-center justify-center gap-1"
                onPress={() => {
                  txFilterPeriod.set(null);
                  txPage.set(1);
                }}
              >
                <Text class="text-[12px] text-foreground whitespace-nowrap">全部</Text>
                <If when={showShortcutHints()}>
                  <Text class="text-[10px] text-muted-foreground">Esc</Text>
                </If>
              </Button>
            </If>
          </View>

          <If
            when={!isMobileTier()}
            else={
              <View class="flex-row flex-wrap items-center gap-1.5">
                <Button
                  testID="tx-mobile-filter-toggle"
                  class={`h-8 px-3 rounded-[6px] border items-center justify-center ${
                    mobileFiltersOpen() || hasFilters()
                      ? "border-primary/50 bg-primary/12"
                      : "border-border bg-background active:bg-accent"
                  }`}
                  onPress={() => {
                    mobileFiltersOpen.set(!mobileFiltersOpen());
                  }}
                >
                  <Text
                    class={`text-[13px] whitespace-nowrap ${
                      mobileFiltersOpen() || hasFilters()
                        ? "text-primary font-medium"
                        : "text-foreground"
                    }`}
                  >
                    {mobileFiltersOpen()
                      ? t("common.globalErrorBanner.collapse")
                      : t("transactions.filter.toggle")}
                  </Text>
                </Button>
                <Button
                  testID="tx-search-btn"
                  class="h-8 px-3 rounded-[6px] border border-border bg-background active:bg-accent items-center justify-center"
                  onPress={() => {
                    navigate("search");
                  }}
                >
                  <Text class="text-[12px] text-foreground whitespace-nowrap">
                    {t("transactions.filter.search")}
                  </Text>
                </Button>
                <If when={txFilterPeriod() !== null}>
                  <Button
                    testID="tx-period-clear"
                    class="h-8 px-3 rounded-[6px] border border-border bg-background active:bg-accent items-center justify-center"
                    onPress={() => {
                      txFilterPeriod.set(null);
                      txPage.set(1);
                    }}
                  >
                    <Text class="text-[12px] text-foreground whitespace-nowrap">全部</Text>
                  </Button>
                </If>
              </View>
            }
          >
            <View class="flex-row flex-wrap items-center gap-1.5">
              <Button
                testID="tx-batch-mode-toggle"
                class={`h-8 px-2.5 rounded-[6px] border flex-row items-center justify-center gap-1.5 ${
                  batchMode()
                    ? "border-warning/60 bg-warning/15"
                    : "border-border bg-background hover:bg-accent"
                }`}
                onPress={() => {
                  const next = !batchMode();
                  batchMode.set(next);
                  if (!next) selectedIds.set(new Set());
                }}
              >
                <ActionIcon
                  name="trash"
                  tone={() => (batchMode() ? "warning" : "muted")}
                  size={13}
                />
                <Text
                  class={`text-[12px] whitespace-nowrap ${
                    batchMode() ? "text-warning font-medium" : "text-foreground"
                  }`}
                >
                  {t("transactions.batchDelete.mode")}
                </Text>
              </Button>

              <Button
                testID="tx-categories-open-btn"
                class="min-h-8 py-1 px-2.5 rounded-[6px] border border-border bg-background hover:bg-accent flex-row items-center justify-center gap-1.5"
                onPress={() => {
                  categoryManagerOpen.set(true);
                }}
              >
                <ActionIcon name="tag" tone="muted" size={13} />
                <Text class="text-[12px] text-foreground whitespace-nowrap">分类</Text>
              </Button>

              <Button
                testID="tx-search-btn"
                class="min-h-8 py-1 px-2.5 rounded-[6px] border border-border bg-background hover:bg-accent flex-row items-center justify-center gap-1.5"
                onPress={() => {
                  navigate("search");
                }}
              >
                <ActionIcon name="search" tone="muted" size={13} />
                <Text class="text-[12px] text-foreground whitespace-nowrap">
                  {t("transactions.filter.search")}
                </Text>
                <If when={showShortcutHints()}>
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">s</Text>
                </If>
              </Button>

              <Button
                testID="tx-create-btn"
                class="min-h-8 py-1 px-3 rounded-[6px] bg-primary flex-row items-center justify-center gap-1.5"
                onPress={() => {
                  openCreate("expense");
                }}
              >
                <ActionIcon name="plus" tone="onPrimary" size={13} />
                <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                  {t("transactions.create.button")}
                </Text>
                <If when={showShortcutHints()}>
                  <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">a</Text>
                </If>
              </Button>
            </View>
          </If>
        </View>

        <If when={!isMobileTier() || mobileFiltersOpen()}>
          <View class="flex-row flex-wrap items-center gap-2">
            <View class={isMobileTier() ? "w-full" : "w-[170px]"}>
              <PinyinCombobox
                name="tx-filter-account"
                inputTestID="tx-filter-account"
                items={accountItems()}
                value={txFilterAccountId}
                placeholder="筛选账户…"
                onChange={(v) => {
                  txFilterAccountId.set(v);
                  txPage.set(1);
                }}
              />
            </View>

            <View class={isMobileTier() ? "w-full" : "w-[170px]"}>
              <PinyinCombobox
                name="tx-filter-merchant"
                inputTestID="tx-filter-merchant"
                items={merchantItems()}
                value={txFilterMerchantId}
                placeholder="筛选商户…"
                onChange={(v) => {
                  txFilterMerchantId.set(v);
                  txPage.set(1);
                }}
              />
            </View>

            <View class={isMobileTier() ? "w-full" : "w-[170px]"}>
              <PinyinCombobox
                name="tx-filter-category"
                inputTestID="tx-filter-category"
                items={categoryFilterItems()}
                value={txFilterCategoryId}
                placeholder="筛选分类…"
                onChange={(v) => {
                  txFilterCategoryId.set(v);
                  txPage.set(1);
                }}
              />
            </View>

            <If when={isMobileTier()}>
              <View class="flex-row flex-wrap items-center gap-1.5 w-full">
                <Button
                  testID="tx-hide-investment-toggle"
                  class={`min-h-7 py-0.5 px-3 rounded-[6px] border items-center justify-center ${
                    txHideInvestmentRelated()
                      ? "border-primary/50 bg-primary/12"
                      : "border-border bg-background active:bg-accent"
                  }`}
                  onPress={() => {
                    setTxHideInvestmentRelated(!txHideInvestmentRelated());
                    txPage.set(1);
                  }}
                >
                  <Text
                    class={`text-[12px] whitespace-nowrap ${
                      txHideInvestmentRelated() ? "text-primary font-medium" : "text-foreground"
                    }`}
                  >
                    {txHideInvestmentRelated() ? "已隐藏投资流水" : "隐藏投资"}
                  </Text>
                </Button>
              </View>
            </If>

            <View class="flex-row flex-wrap items-center gap-1">
              {MAIN_LIST_KINDS.map((k, idx) => {
                const selected = () => (txFilterKinds() ?? []).includes(k);
                const hintKey = ["i", "e", "t", "r"][idx] ?? "";
                return (
                  <Button
                    testID={`tx-kind-chip-${k}`}
                    class={`px-2.5 min-h-7 py-0.5 rounded-[5px] border flex-row items-center justify-center gap-1 ${
                      selected()
                        ? "border-primary/50 bg-primary/15"
                        : "border-border bg-background hover:bg-accent"
                    }`}
                    onPress={() => {
                      txFilterKinds.set(toggleKindInSelection(txFilterKinds(), k));
                      txPage.set(1);
                    }}
                  >
                    <Text
                      class={`text-[11px] whitespace-nowrap ${
                        selected() ? "text-primary font-medium" : "text-foreground"
                      }`}
                    >
                      {t(KIND_META[k].labelKey as TranslationKey)}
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
                  </Button>
                );
              })}
            </View>

            <If when={categoryFilterText() !== null}>
              <Button
                testID="tx-category-filter-clear"
                class="px-2.5 h-7 rounded-[5px] border border-primary/40 bg-primary/10 flex-row items-center gap-1 justify-center"
                onPress={() => {
                  txFilterCategoryId.set(null);
                  txPage.set(1);
                }}
              >
                <Text class="text-[11px] text-primary whitespace-nowrap">
                  分类：{categoryFilterText() ?? ""} ×
                </Text>
              </Button>
            </If>

            <If when={hasFilters()}>
              <Button
                testID="tx-filters-reset"
                class="px-2.5 h-7 rounded-[5px] hover:bg-accent flex-row items-center justify-center gap-1"
                onPress={() => {
                  routeDateFrom.set(null);
                  routeDateTo.set(null);
                  resetTxFilters();
                }}
              >
                <ActionIcon name="x" tone="muted" size={12} />
                <Text class="text-[11px] text-muted-foreground whitespace-nowrap">
                  {t("transactions.filter.clear")}
                </Text>
                <If when={showShortcutHints()}>
                  <Text class="text-[10px] text-muted-foreground">Esc</Text>
                </If>
              </Button>
            </If>
          </View>
        </If>

        <View class="flex-row flex-wrap items-center justify-between gap-x-4 gap-y-1.5 pt-2 border-t border-border/60">
          <View class="flex-row flex-wrap items-center gap-4">
            <View class="flex-row items-center gap-1">
              <Text class="text-[11px] text-muted-foreground">净收入</Text>
              <Text
                testID="tx-summary-income"
                class="text-[12px] font-semibold text-success tabular-nums"
              >
                {formatAmount(summary().income_net_cents, baseCur())}
              </Text>
            </View>
            <View class="flex-row items-center gap-1">
              <Text class="text-[11px] text-muted-foreground">净支出</Text>
              <Text
                testID="tx-summary-expense"
                class="text-[12px] font-semibold text-destructive tabular-nums"
              >
                {formatAmount(summary().expense_net_cents, baseCur())}
              </Text>
            </View>
            <View class="flex-row items-center gap-1">
              <Text class="text-[11px] text-muted-foreground">结余</Text>
              <Text
                testID="tx-summary-net"
                class="text-[12px] font-semibold text-foreground tabular-nums"
              >
                {formatAmount(summary().income_net_cents - summary().expense_net_cents, baseCur())}
              </Text>
            </View>
            <View class="flex-row items-center gap-1">
              <Text class="text-[11px] text-muted-foreground">转账</Text>
              <Text
                testID="tx-summary-transfer"
                class="text-[12px] font-medium text-info tabular-nums"
              >
                {formatAmount(summary().transfer_cents, baseCur())}
              </Text>
            </View>
          </View>
          <If when={!isMobileTier()}>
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
          </If>
        </View>
      </View>

      <If when={batchMode()}>
        <View
          testID="tx-batch-bar"
          class="rounded-[8px] border border-warning/40 bg-warning/10 px-3 py-1.5 flex-row items-center justify-between gap-2"
        >
          <View class="flex-row items-center gap-2">
            <Button
              testID="tx-batch-select-all"
              class="h-7 px-2 rounded-[5px] border border-border bg-card hover:bg-accent items-center justify-center"
              onPress={toggleSelectAllOnPage}
            >
              <Text class="text-[11px] text-foreground whitespace-nowrap">本页全选/取消</Text>
            </Button>
            <Text testID="tx-batch-selected-count" class="text-[12px] text-foreground">
              {t("transactions.batchDelete.selected", { n: selectedIds().size })}
            </Text>
          </View>
          <View class="flex-row items-center gap-2">
            <Button
              testID="tx-batch-delete-btn"
              disabled={selectedIds().size === 0}
              class="h-7 px-2.5 rounded-[5px] bg-destructive flex-row items-center justify-center gap-1 disabled:opacity-40"
              onPress={() => {
                batchConfirmOpen.set(true);
              }}
            >
              <ActionIcon name="trash" tone="onDanger" size={12} />
              <Text class="text-[11px] font-medium text-destructive-foreground whitespace-nowrap">
                {t("transactions.batchDelete.deleteButton")}
              </Text>
            </Button>
            <Button
              class="h-7 px-2 rounded-[5px] border border-border bg-card hover:bg-accent items-center justify-center"
              onPress={() => {
                selectedIds.set(new Set());
              }}
            >
              <Text class="text-[11px] text-foreground whitespace-nowrap">
                {t("transactions.batchDelete.clear")}
              </Text>
            </Button>
            <Button
              class="h-7 px-2 rounded-[5px] hover:bg-accent items-center justify-center"
              onPress={() => {
                batchMode.set(false);
                selectedIds.set(new Set());
              }}
            >
              <Text class="text-[11px] text-muted-foreground whitespace-nowrap">
                {t("transactions.batchDelete.exit")}
              </Text>
            </Button>
          </View>
        </View>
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
        <If
          when={isMobileTier()}
          else={
            <Each of={[batchMode() ? "b" : "n"]} key={(sig) => sig}>
              {() => (
                <DataTable
                  ref={(r) => {
                    tableRef = r;
                  }}
                  testID="tx-data-table"
                  columns={columns()}
                  data={tableRows()}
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
                        class="h-8 px-3 rounded-[6px] bg-primary items-center justify-center"
                        onPress={() => {
                          if (hasFilters()) resetTxFilters();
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
          <View testID="tx-mobile-list" class="flex-1 min-h-0">
            <If
              when={loading() && rows().length === 0}
              else={
                <If
                  when={rows().length > 0}
                  else={
                    <View class="flex-1 py-14 items-center justify-center gap-3 px-4">
                      <Text class="text-[13px] text-muted-foreground text-center">
                        {hasFilters()
                          ? t("transactions.list.emptyFiltered")
                          : t("transactions.list.empty")}
                      </Text>
                      <Button
                        class="h-12 px-5 rounded-[8px] bg-primary items-center justify-center"
                        onPress={() => {
                          if (hasFilters()) resetTxFilters();
                          else openCreate("expense");
                        }}
                      >
                        <Text class="text-[13px] font-medium text-primary-foreground">
                          {hasFilters()
                            ? t("transactions.filter.clear")
                            : t("transactions.create.button")}
                        </Text>
                      </Button>
                    </View>
                  }
                >
                  <Scroll class="flex-1 min-h-0">
                    <View class="pb-20">
                      <Each of={rows()} key={(tx) => tx.id}>
                        {(tx, idx) => {
                          const meta = () => KIND_META[tx().kind];
                          const cur = () => currencyByCode(tx().currency_code);
                          const checked = () => selectedIds().has(tx().id);
                          const titleText = () => {
                            referenceVersion();
                            const curTx = tx();
                            const cat = curTx.category_id ? categoryPath(curTx.category_id) : "";
                            const merch = curTx.merchant_id
                              ? (merchantById(curTx.merchant_id)?.name ?? "")
                              : "";
                            return (
                              cat ||
                              merch ||
                              curTx.note ||
                              t((meta()?.labelKey ?? "transactions.kind.expense") as TranslationKey)
                            );
                          };
                          const subtitleText = () => {
                            referenceVersion();
                            const parts = [tx().date, txAccountLabel(tx())];
                            if (tx().note && tx().note !== titleText()) parts.push(tx().note!);
                            return parts.join(" · ");
                          };
                          return (
                            <View
                              testID={`tx-mobile-card-${idx()}`}
                              class={`flex-row items-center gap-1.5 pl-3 pr-1 py-2 border-b border-border/50 ${
                                checked() ? "bg-primary/10" : "bg-card"
                              }`}
                            >
                              <If when={batchMode()}>
                                <Checkbox
                                  testID={`tx-select-row-${idx()}`}
                                  checked={checked()}
                                  accessibilityLabel={titleText()}
                                  class="w-12 h-12 rounded-[8px] items-center justify-center shrink-0"
                                  indicatorClass="w-5 h-5 rounded-[4px] border border-input bg-background checked:border-primary checked:bg-primary items-center justify-center"
                                  indicator={
                                    <If when={checked()}>
                                      <Text class="text-[11px] font-bold text-primary-foreground">
                                        ✓
                                      </Text>
                                    </If>
                                  }
                                  onChange={() => {
                                    toggleSelectRow(tx().id);
                                  }}
                                />
                              </If>

                              <Button
                                testID={`tx-mobile-card-main-${idx()}`}
                                class="flex-1 min-w-0 py-1.5 flex-col items-stretch justify-center gap-1 active:bg-accent/40 rounded-[6px] px-1"
                                onPress={() => {
                                  activateRow(tx());
                                }}
                              >
                                <View class="flex-row items-center justify-between gap-2 w-full">
                                  <View class="flex-row items-center gap-1.5 min-w-0 flex-1">
                                    <View
                                      class={`rounded-full border px-2 h-5 flex-row items-center justify-center shrink-0 ${
                                        meta()?.badgeClass ?? "bg-muted border-border"
                                      }`}
                                    >
                                      <Text
                                        class={`text-[10px] font-medium whitespace-nowrap ${
                                          meta()?.textClass ?? "text-foreground"
                                        }`}
                                      >
                                        {t(
                                          (meta()?.labelKey ??
                                            "transactions.kind.expense") as TranslationKey,
                                        )}
                                      </Text>
                                    </View>
                                    <Text class="text-[13px] font-medium text-foreground truncate flex-1">
                                      {titleText()}
                                    </Text>
                                  </View>
                                  <Text
                                    class={`text-[14px] font-semibold tabular-nums shrink-0 ${
                                      meta()?.textClass ?? "text-foreground"
                                    }`}
                                  >
                                    {meta()?.sign ?? ""}
                                    {formatAmount(tx().amount_cents, cur())}
                                  </Text>
                                </View>
                                <Text class="text-[11px] text-muted-foreground truncate">
                                  {subtitleText()}
                                </Text>
                              </Button>

                              <Menu
                                open={mobileMenuRowId() === tx().id}
                                presentation="auto"
                                placement="bottom"
                                align="end"
                                offset={4}
                                backdropClass="bg-black/35"
                                popupClass="rounded-[12px] border border-border bg-popover shadow-2xl p-1.5 min-w-[176px]"
                                onOpenChange={(e) => {
                                  if (e.open) {
                                    menuState.set({ open: false, row: null, x: 0, y: 0 });
                                    tableRef?.clearMenuTarget();
                                    mobileMenuRowId.set(tx().id);
                                  } else if (mobileMenuRowId() === tx().id) {
                                    mobileMenuRowId.set(null);
                                  }
                                }}
                                trigger={
                                  <Button
                                    testID={`tx-mobile-more-${idx()}`}
                                    accessibilityLabel={t("transactions.menu.detail")}
                                    class="w-12 h-12 rounded-[8px] items-center justify-center active:bg-accent shrink-0"
                                  >
                                    <Text class="text-[18px] leading-[1] text-muted-foreground">
                                      ⋯
                                    </Text>
                                  </Button>
                                }
                              >
                                <View testID="tx-context-menu" class="gap-0.5">
                                  <MenuItem
                                    testID="tx-menu-detail"
                                    class="h-12 rounded-[8px] px-3 justify-center hover:bg-accent focus:bg-accent active:bg-accent"
                                    onSelect={() => openDetail(tx())}
                                  >
                                    <Text class="text-[14px] text-foreground">
                                      {t("transactions.menu.detail")}
                                    </Text>
                                  </MenuItem>
                                  <If when={supportsRowEdit(tx())}>
                                    <MenuItem
                                      testID="tx-menu-edit"
                                      class="h-12 rounded-[8px] px-3 justify-center hover:bg-accent focus:bg-accent active:bg-accent"
                                      onSelect={() => openEdit(tx())}
                                    >
                                      <Text class="text-[14px] text-foreground">
                                        {t("transactions.menu.edit")}
                                      </Text>
                                    </MenuItem>
                                  </If>
                                  <If when={supportsRowDuplicate(tx())}>
                                    <MenuItem
                                      testID="tx-menu-duplicate"
                                      class="h-12 rounded-[8px] px-3 justify-center hover:bg-accent focus:bg-accent active:bg-accent"
                                      onSelect={() => openDuplicate(tx())}
                                    >
                                      <Text class="text-[14px] text-foreground">
                                        {t("transactions.menu.duplicate")}
                                      </Text>
                                    </MenuItem>
                                  </If>
                                  <If when={tx().kind === "expense" && tx().fundings.length === 0}>
                                    <MenuItem
                                      testID="tx-menu-refund"
                                      class="h-12 rounded-[8px] px-3 justify-center hover:bg-accent focus:bg-accent active:bg-accent"
                                      onSelect={() => openRefund(tx())}
                                    >
                                      <Text class="text-[14px] text-foreground">
                                        {t("transactions.menu.refund")}
                                      </Text>
                                    </MenuItem>
                                  </If>
                                  <MenuSeparator class="h-[1px] bg-border/70 my-0.5" />
                                  <MenuItem
                                    testID="tx-menu-delete"
                                    destructive
                                    class="h-12 rounded-[8px] px-3 justify-center hover:bg-destructive/12 focus:bg-destructive/12 active:bg-destructive/12"
                                    onSelect={() => requestDelete(tx())}
                                  >
                                    <Text class="text-[14px] text-destructive">
                                      {t("transactions.menu.delete")}
                                    </Text>
                                  </MenuItem>
                                </View>
                              </Menu>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </Scroll>
                </If>
              }
            >
              <View class="flex-1 py-14 items-center justify-center">
                <Text class="text-[13px] text-muted-foreground">{t("common.startup.loading")}</Text>
              </View>
            </If>
          </View>
        </If>

        <View class="px-3 py-2 border-t border-border/70 bg-background/50 flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row items-center gap-2">
            <Button
              testID="tx-prev-page"
              disabled={txPage() <= 1}
              class={`px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 hover:bg-accent items-center justify-center ${
                isMobileTier() ? "h-8" : "h-7"
              }`}
              onPress={() => {
                txPage.set(Math.max(1, txPage() - 1));
              }}
            >
              <Text class="text-[11px] text-foreground whitespace-nowrap">
                {showShortcutHints() ? "上一页 [" : "上一页"}
              </Text>
            </Button>
            <Text
              testID="tx-page-indicator"
              class="text-[11px] text-foreground min-w-[76px] text-center"
            >
              第 {txPage()} / {totalPages()} 页
            </Text>
            <Button
              testID="tx-next-page"
              disabled={txPage() >= totalPages()}
              class={`px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 hover:bg-accent items-center justify-center ${
                isMobileTier() ? "h-8" : "h-7"
              }`}
              onPress={() => {
                txPage.set(Math.min(totalPages(), txPage() + 1));
              }}
            >
              <Text class="text-[11px] text-foreground whitespace-nowrap">
                {showShortcutHints() ? "下一页 ]" : "下一页"}
              </Text>
            </Button>
            <Text testID="tx-total-indicator" class="text-[11px] text-muted-foreground">
              共 {formatCount(total())} 笔
            </Text>
          </View>

          <If when={!isMobileTier()}>
            <View class="flex-row items-center gap-1.5">
              {TX_PAGE_SIZE_OPTIONS.map((sz) => (
                <Button
                  testID={`tx-page-size-${sz}`}
                  class={`h-6 px-2 rounded-[5px] border items-center justify-center ${
                    txPageSize() === sz
                      ? "border-primary/50 bg-primary/12"
                      : "border-border bg-card hover:bg-accent"
                  }`}
                  onPress={() => {
                    setTxPageSize(sz);
                    txPage.set(1);
                  }}
                >
                  <Text
                    class={`text-[11px] whitespace-nowrap ${
                      txPageSize() === sz ? "text-primary font-medium" : "text-muted-foreground"
                    }`}
                  >
                    {sz}/页
                  </Text>
                </Button>
              ))}
            </View>
          </If>
        </View>
      </View>

      <If when={isMobileTier()}>
        <Overlay
          class="fixed z-30 right-4 pointer-events-box-none"
          style={{ bottom: keyboardBottomOffset(16) }}
        >
          <Menu
            open={fabMenuOpen()}
            presentation="popover"
            placement="top"
            align="end"
            offset={8}
            popupClass="rounded-[12px] border border-border bg-popover shadow-2xl p-1.5 w-[148px]"
            onOpenChange={(e) => {
              fabMenuOpen.set(Boolean(e.open));
            }}
            trigger={
              <Button
                testID="tx-mobile-fab"
                accessibilityLabel={t("transactions.create.button")}
                class="w-14 h-14 rounded-full bg-primary shadow-xl items-center justify-center active:opacity-90"
              >
                <Text class="text-[26px] leading-[1] font-medium text-primary-foreground">
                  {fabMenuOpen() ? "×" : "+"}
                </Text>
              </Button>
            }
          >
            <View testID="tx-mobile-fab-menu" class="gap-1">
              {(["expense", "income", "transfer"] as EditableKind[]).map((k) => (
                <MenuItem
                  testID={`tx-fab-create-${k}`}
                  class="w-full h-12 px-3 rounded-[8px] flex-row items-center justify-start gap-2 hover:bg-accent focus:bg-accent active:bg-accent"
                  onSelect={() => {
                    openCreate(k);
                  }}
                >
                  <View
                    class={`w-2 h-2 rounded-full ${
                      k === "expense" ? "bg-destructive" : k === "income" ? "bg-success" : "bg-info"
                    }`}
                  />
                  <Text class="text-[14px] font-medium text-foreground">
                    {t(`transactions.kind.${k}`)}
                  </Text>
                </MenuItem>
              ))}
            </View>
          </Menu>
        </Overlay>
      </If>

      {() => {
        const st = menuState();
        if (!st.open || !st.row) return null;
        const target = st.row;
        return (
          <>
            <View
              testID="tx-context-menu-backdrop"
              style={{ position: "fixed", left: 0, top: 0, right: 0, bottom: 0, zIndex: 40 }}
              onPress={() => closeMenu()}
            />
            <View
              testID="tx-context-menu"
              style={{ position: "fixed", left: st.x, top: st.y, zIndex: 50 }}
              class="w-44 rounded-[10px] border border-border bg-popover shadow-2xl p-1 gap-0.5"
            >
              <View
                role="menuitem"
                testID="tx-menu-detail"
                class="rounded-[6px] px-3 justify-center hover:bg-accent py-2"
                onPress={() => openDetail(target)}
              >
                <Text class="text-[12px] text-foreground">{t("transactions.menu.detail")}</Text>
              </View>
              <If when={supportsRowEdit(target)}>
                <View
                  role="menuitem"
                  testID="tx-menu-edit"
                  class="rounded-[6px] px-3 justify-center hover:bg-accent py-2"
                  onPress={() => openEdit(target)}
                >
                  <Text class="text-[12px] text-foreground">{t("transactions.menu.edit")}</Text>
                </View>
              </If>
              <If when={supportsRowDuplicate(target)}>
                <View
                  role="menuitem"
                  testID="tx-menu-duplicate"
                  class="rounded-[6px] px-3 justify-center hover:bg-accent py-2"
                  onPress={() => openDuplicate(target)}
                >
                  <Text class="text-[12px] text-foreground">
                    {t("transactions.menu.duplicate")}
                  </Text>
                </View>
              </If>
              <If when={target.kind === "expense" && target.fundings.length === 0}>
                <View
                  role="menuitem"
                  testID="tx-menu-refund"
                  class="rounded-[6px] px-3 justify-center hover:bg-accent py-2"
                  onPress={() => openRefund(target)}
                >
                  <Text class="text-[12px] text-foreground">{t("transactions.menu.refund")}</Text>
                </View>
              </If>
              <View class="h-[1px] bg-border/70 my-0.5" />
              <View
                role="menuitem"
                testID="tx-menu-delete"
                class="rounded-[6px] px-3 justify-center hover:bg-destructive/12 py-2"
                onPress={() => requestDelete(target)}
              >
                <Text class="text-[12px] text-destructive">{t("transactions.menu.delete")}</Text>
              </View>
            </View>
          </>
        );
      }}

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
          bumpTxRefresh();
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
          bumpTxRefresh();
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

      <AppDialog
        name="tx-delete-confirm"
        testID="tx-delete-dialog"
        open={() => deleteTarget() !== null}
        onOpenChange={(next) => {
          if (!next) deleteTarget.set(null);
        }}
      >
        <View class={`${modalCardClass("w-[400px]")} p-5 gap-3`} style={modalCardStyle(400)}>
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("transactions.deleteDialog.title")}
          </Text>
          <Text class="text-[13px] text-foreground">
            {() => {
              const target = deleteTarget();
              if (!target) return "";
              return t("transactions.deleteDialog.contentWithInfo", {
                date: target.date,
                amount: formatAmount(target.amount_cents, currencyByCode(target.currency_code)),
                category: target.category_id ? categoryPath(target.category_id) || "-" : "-",
              });
            }}
          </Text>
          <View class="flex-row items-center justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary hover:bg-accent items-center justify-center`}
              onPress={() => {
                deleteTarget.set(null);
              }}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {t("transactions.deleteDialog.cancel")}
              </Text>
            </Button>
            <Button
              testID="tx-delete-confirm-btn"
              disabled={deleting()}
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-destructive disabled:opacity-50 items-center justify-center`}
              onPress={() => {
                void confirmDeleteSingle();
              }}
            >
              <Text class="text-[12px] font-medium text-destructive-foreground">
                {t("transactions.deleteDialog.confirm")}
              </Text>
            </Button>
          </View>
        </View>
      </AppDialog>

      <AppDialog
        name="tx-batch-delete-confirm"
        testID="tx-batch-delete-dialog"
        open={batchConfirmOpen}
        onOpenChange={(next) => {
          if (!next) batchConfirmOpen.set(false);
        }}
      >
        <View
          class={`${modalCardClass("w-[420px]")} border-destructive/50 p-5 gap-3`}
          style={modalCardStyle(420)}
        >
          <Text class="text-[15px] font-semibold text-destructive">
            {t("transactions.batchDelete.title")}
          </Text>
          <Text class="text-[13px] text-foreground">
            {t("transactions.batchDelete.strongWarning", { n: selectedIds().size })}
          </Text>
          <View class="flex-row items-center justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary hover:bg-accent items-center justify-center`}
              onPress={() => {
                batchConfirmOpen.set(false);
              }}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {t("transactions.deleteDialog.cancel")}
              </Text>
            </Button>
            <Button
              testID="tx-batch-delete-confirm-btn"
              disabled={batchDeleting()}
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-destructive disabled:opacity-50 items-center justify-center`}
              onPress={() => {
                void confirmBatchDelete();
              }}
            >
              <Text class="text-[12px] font-medium text-destructive-foreground">
                {t("transactions.deleteDialog.confirm")}
              </Text>
            </Button>
          </View>
        </View>
      </AppDialog>

      <CategoryManagerDialog
        open={categoryManagerOpen}
        onOpenChange={(next) => {
          categoryManagerOpen.set(next);
        }}
      />
    </View>
  );
}
