import { cleanup, effect, keymap, signal, Text, View } from "nsh";
import { Button, DataTable, Input, type DataTableColumn, type DataTableRef } from "nsh/base";
import { TransactionEditModal } from "./controls/TransactionEditModal";
import { stepPeriodValue, UnifiedPeriodPicker } from "./controls/UnifiedPeriodPicker";
import type { PeriodMode } from "./dateUtils";
import {
  createHttpLedgerApiClient,
  periodToDateRange,
  resolveDefaultApiConfig,
  type AccountRecord,
  type ApiCallMetrics,
  type CategoryRecord,
  type LedgerApiClient,
  type TransactionKind,
  type TransactionRecord,
  type TransactionSearchSummary,
} from "./ledgerApi";
import { formatCentsFixed } from "./money";
import { createOverlayToken, hasOpenOverlay } from "./overlayRegistry";

const PAGE_SIZE = 100;
const DEFAULT_PERIOD_END = "2025-12-31";
const EMPTY_SUMMARY: TransactionSearchSummary = {
  income_net_cents: 0,
  expense_net_cents: 0,
  transfer_cents: 0,
  buy_cents: 0,
  sell_cents: 0,
};

const KIND_META: Record<TransactionKind, { label: string; textClass: string; badgeClass: string }> =
  {
    expense: {
      label: "支出",
      textClass: "text-destructive",
      badgeClass: "bg-destructive/12 border-destructive/30",
    },
    income: {
      label: "收入",
      textClass: "text-success",
      badgeClass: "bg-success/12 border-success/30",
    },
    transfer: {
      label: "转账",
      textClass: "text-info",
      badgeClass: "bg-info/12 border-info/30",
    },
    refund: {
      label: "退款",
      textClass: "text-success",
      badgeClass: "bg-success/12 border-success/30",
    },
    buy: {
      label: "买入",
      textClass: "text-warning",
      badgeClass: "bg-warning/12 border-warning/30",
    },
    sell: {
      label: "卖出",
      textClass: "text-info",
      badgeClass: "bg-info/12 border-info/30",
    },
    convert: {
      label: "转换",
      textClass: "text-muted-foreground",
      badgeClass: "bg-muted border-border",
    },
    split: {
      label: "份额",
      textClass: "text-muted-foreground",
      badgeClass: "bg-muted border-border",
    },
    dividend: {
      label: "分红",
      textClass: "text-success",
      badgeClass: "bg-success/12 border-success/30",
    },
  };

export interface TransactionsStakeViewProps {
  apiClient?: LedgerApiClient;
  initialPeriodUnit?: Exclude<PeriodMode, "date">;
  initialPeriodValue?: string | null;
  searchDebounceMs?: number;
}

interface TableRow {
  id: string;
  date: string;
  kind: string;
  kindRaw: TransactionKind;
  amount: string;
  account: string;
  category: string;
  note: string;
  source: string;
}

export function TransactionsStakeView(props: TransactionsStakeViewProps) {
  const defaultCfg = resolveDefaultApiConfig();
  const apiUrlInput = signal(defaultCfg.baseUrl);
  const apiClient = signal<LedgerApiClient>(
    props.apiClient ?? createHttpLedgerApiClient(defaultCfg),
  );

  const filterUnit = signal<Exclude<PeriodMode, "date">>(props.initialPeriodUnit ?? "month");
  const filterValue = signal<string | null>(
    props.initialPeriodValue !== undefined ? props.initialPeriodValue : "2025-12",
  );
  const page = signal(1);
  const rows = signal<TransactionRecord[]>([]);
  const total = signal(0);
  const summary = signal<TransactionSearchSummary>(EMPTY_SUMMARY);
  const loading = signal(false);
  const loadError = signal<string | null>(null);
  const toast = signal<string | null>(null);
  const lastMetrics = signal<ApiCallMetrics | null>(null);
  const lastRenderMs = signal<number>(0);

  const categories = signal<CategoryRecord[]>([]);
  const accounts = signal<AccountRecord[]>([]);

  const searchInput = signal("");
  const appliedQuery = signal("");
  const searchFocused = signal(false);
  const isComposing = signal(false);

  const editOpen = signal(false);
  const editTxId = signal<string | null>(null);

  const menuState = signal<{ open: boolean; row: TransactionRecord | null; x: number; y: number }>({
    open: false,
    row: null,
    x: 0,
    y: 0,
  });

  let tableRef: DataTableRef | null = null;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let loadSeq = 0;

  const closeMenu = () => {
    if (!menuState().open) return;
    menuState.set({ open: false, row: null, x: 0, y: 0 });
    tableRef?.clearMenuTarget();
  };

  const menuOverlay = createOverlayToken("menu:tx-row", () => {
    if (!menuState().open) return false;
    closeMenu();
    return true;
  });

  effect(() => {
    menuOverlay.set(menuState().open);
  });

  const categoryNameMap = () => {
    const map = new Map<string, string>();
    for (const c of categories()) map.set(c.id, c.name);
    return map;
  };

  const accountNameMap = () => {
    const map = new Map<string, string>();
    for (const a of accounts()) map.set(a.id, a.name);
    return map;
  };

  const totalPages = () => Math.max(1, Math.ceil(total() / PAGE_SIZE));

  const fetchReferenceData = async () => {
    const client = apiClient();
    try {
      const [catRes, accRes] = await Promise.all([client.listCategories(), client.listAccounts()]);
      categories.set(catRes.data);
      accounts.set(accRes.data);
    } catch {}
  };

  const loadPage = async () => {
    const seq = ++loadSeq;
    const client = apiClient();
    const curPage = page();
    const q = appliedQuery().trim();
    const { from, to } = periodToDateRange(filterUnit(), filterValue());

    loading.set(true);
    loadError.set(null);
    try {
      const res = q
        ? await client.searchTransactions({
            query: q,
            page: curPage,
            pageSize: PAGE_SIZE,
            dateFrom: from,
            dateTo: to,
          })
        : await client.listTransactions({
            page: curPage,
            pageSize: PAGE_SIZE,
            from,
            to,
          });
      if (seq !== loadSeq) return;
      const r0 = Date.now();
      rows.set(res.data.items);
      total.set(res.data.total);
      summary.set(res.data.summary ?? EMPTY_SUMMARY);
      lastMetrics.set(res.metrics);
      lastRenderMs.set(Date.now() - r0);
    } catch (err: unknown) {
      if (seq !== loadSeq) return;
      loadError.set(err instanceof Error ? err.message : String(err));
      rows.set([]);
      total.set(0);
    } finally {
      if (seq === loadSeq) loading.set(false);
    }
  };

  void fetchReferenceData();
  effect(() => {
    apiClient();
    page();
    filterUnit();
    filterValue();
    appliedQuery();
    void loadPage();
  });

  const goToPage = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(totalPages(), nextPage));
    if (clamped === page()) return;
    page.set(clamped);
  };

  const switchUnit = (unit: Exclude<PeriodMode, "date">) => {
    filterUnit.set(unit);
    if (unit === "month") filterValue.set("2025-12");
    else if (unit === "quarter") filterValue.set("2025-Q4");
    else filterValue.set("2025");
    page.set(1);
  };

  const stepPeriod = (delta: -1 | 1) => {
    const unit = filterUnit();
    const fallback = unit === "month" ? "2025-12" : unit === "quarter" ? "2025-Q4" : "2025";
    const cur = filterValue() ?? fallback;
    const next = stepPeriodValue(unit, cur, delta);
    filterValue.set(next);
    page.set(1);
  };

  const scheduleSearch = (raw: string, immediate = false) => {
    if (searchTimer !== undefined) {
      clearTimeout(searchTimer);
      searchTimer = undefined;
    }
    const trimmed = raw.trim();
    const apply = () => {
      page.set(1);
      appliedQuery.set(trimmed);
    };
    const debounceMs = props.searchDebounceMs ?? 200;
    if (immediate || debounceMs <= 0) {
      apply();
    } else {
      searchTimer = setTimeout(apply, debounceMs);
    }
  };

  const canHandleShortcut = () => !hasOpenOverlay() && !searchFocused() && !isComposing();

  const unbindKeys = [
    keymap.bind(
      "[",
      () => {
        if (!canHandleShortcut()) return;
        goToPage(page() - 1);
      },
      { when: "notEditing" },
    ),
    keymap.bind(
      "]",
      () => {
        if (!canHandleShortcut()) return;
        goToPage(page() + 1);
      },
      { when: "notEditing" },
    ),
    keymap.bind(
      ",",
      () => {
        if (!canHandleShortcut()) return;
        stepPeriod(-1);
      },
      { when: "notEditing" },
    ),
    keymap.bind(
      ".",
      () => {
        if (!canHandleShortcut()) return;
        stepPeriod(1);
      },
      { when: "notEditing" },
    ),
  ];

  effect(() => {
    if (!menuState().open) return;
    const unbindEsc = keymap.bind(
      "escape",
      () => {
        closeMenu();
      },
      { overFocused: true },
    );
    cleanup(() => unbindEsc());
  });

  cleanup(() => {
    if (searchTimer !== undefined) clearTimeout(searchTimer);
    menuOverlay.set(false);
    for (const unbind of unbindKeys) unbind();
  });

  const openEditForRow = (tx: TransactionRecord) => {
    closeMenu();
    editTxId.set(tx.id);
    editOpen.set(true);
  };

  const handleDeleteRow = async (tx: TransactionRecord) => {
    closeMenu();
    try {
      await apiClient().deleteTransaction(tx.id);
      toast.set(`已删除 ${tx.date} ${formatCentsFixed(tx.amount_cents)}`);
      await loadPage();
    } catch (err: unknown) {
      toast.set(`删除失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const tableRows = (): TableRow[] => {
    const catMap = categoryNameMap();
    const accMap = accountNameMap();
    return rows().map((tx) => {
      const sign =
        tx.kind === "expense" ? "-" : tx.kind === "income" || tx.kind === "refund" ? "+" : "";
      const accountText =
        tx.kind === "transfer"
          ? `${accMap.get(tx.account_id ?? "") ?? tx.account_id ?? "—"} → ${accMap.get(tx.to_account_id ?? "") ?? tx.to_account_id ?? "—"}`
          : tx.account_id
            ? (accMap.get(tx.account_id) ?? tx.account_id)
            : "多账户分解";
      const catText = tx.category_id ? (catMap.get(tx.category_id) ?? tx.category_id) : "—";
      const sourceText = tx.source?.display_name ?? tx.source_order_no ?? "—";
      return {
        id: tx.id,
        date: tx.date,
        kind: KIND_META[tx.kind]?.label ?? tx.kind,
        kindRaw: tx.kind,
        amount: `${sign}${formatCentsFixed(tx.amount_cents)}`,
        account: accountText,
        category: catText,
        note: tx.note ?? "—",
        source: sourceText,
      };
    });
  };

  const columns: DataTableColumn[] = [
    { key: "date", title: "日期", width: 104, fixed: "left" },
    {
      key: "kind",
      title: "类型",
      width: 84,
      renderCell: (cell) => {
        const current = tableRows()[cell.row];
        const meta = current ? KIND_META[current.kindRaw] : undefined;
        return (
          <View class="flex-1 flex-row items-center justify-start">
            <View
              class={`rounded-full border px-2 h-5 flex-row items-center justify-center shrink-0 ${
                meta?.badgeClass ?? "bg-muted border-border"
              }`}
            >
              <Text
                class={`text-[11px] font-medium whitespace-nowrap ${meta?.textClass ?? "text-foreground"}`}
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
      width: 118,
      align: "end",
      renderCell: (cell) => {
        const current = tableRows()[cell.row];
        const meta = current ? KIND_META[current.kindRaw] : undefined;
        return (
          <View class="flex-1 flex-row items-center justify-end">
            <Text
              class={`text-[12px] font-medium whitespace-nowrap ${meta?.textClass ?? "text-foreground"}`}
            >
              {cell.text}
            </Text>
          </View>
        );
      },
    },
    { key: "account", title: "账户", width: 150 },
    { key: "category", title: "分类", width: 116 },
    { key: "note", title: "备注", width: 220, grow: 1 },
    { key: "source", title: "来源/单号", width: 132 },
  ];

  const reconnectApi = () => {
    const nextUrl = apiUrlInput().trim().replace(/\/+$/, "");
    if (!nextUrl) return;
    apiClient.set(createHttpLedgerApiClient({ baseUrl: nextUrl, token: defaultCfg.token }));
    page.set(1);
    void fetchReferenceData();
  };

  return (
    <View class="gap-3">
      <View class="rounded-[12px] border border-border bg-card p-3.5 gap-3">
        <View class="flex-row flex-wrap items-center justify-between gap-2.5">
          <View class="flex-row flex-wrap items-center gap-2">
            <View class="flex-row rounded-[6px] border border-border/80 bg-background p-0.5">
              {(
                [
                  { id: "month", label: "月" },
                  { id: "quarter", label: "季" },
                  { id: "year", label: "年" },
                ] as { id: Exclude<PeriodMode, "date">; label: string }[]
              ).map((u) => (
                <View
                  role="button"
                  testID={`tx-unit-${u.id}`}
                  class={`rounded-[4px] px-2.5 h-7 items-center justify-center ${
                    filterUnit() === u.id ? "bg-primary" : "hover:bg-accent"
                  }`}
                  onPress={() => switchUnit(u.id)}
                >
                  <Text
                    class={`text-[12px] ${
                      filterUnit() === u.id
                        ? "text-primary-foreground font-medium"
                        : "text-foreground"
                    }`}
                  >
                    {u.label}
                  </Text>
                </View>
              ))}
            </View>

            <View class="w-[180px]">
              <UnifiedPeriodPicker
                mode={filterUnit()}
                name="tx-list-period"
                value={filterValue}
                onChange={(v) => {
                  filterValue.set(v);
                  page.set(1);
                }}
                today={DEFAULT_PERIOD_END}
                showStepper
                inputTestID="tx-period-input"
              />
            </View>

            <Text class="text-[11px] text-muted-foreground">, / . 翻期 · [ / ] 翻页</Text>
          </View>

          <View class="flex-row items-center gap-2">
            <View
              class={`flex-row items-center h-8 w-[260px] rounded-[6px] border px-2.5 gap-1.5 bg-background ${
                searchFocused() ? "border-primary/70" : "border-border/80 hover:border-input"
              }`}
            >
              <Input
                testID="tx-search-input"
                value={searchInput()}
                placeholder="搜索备注 / 商户（支持中文 IME）"
                class="flex-1 h-6 text-[13px] text-foreground bg-transparent"
                onFocus={() => searchFocused.set(true)}
                onBlur={() => searchFocused.set(false)}
                onCompositionChange={(e: { composing: boolean; text: string }) => {
                  isComposing.set(Boolean(e.composing));
                  if (!e.composing) {
                    const nextText = String(e.text ?? searchInput());
                    searchInput.set(nextText);
                    scheduleSearch(nextText, true);
                  }
                }}
                onChange={(e: { value?: string; text?: string }) => {
                  const nextText = String(e.value ?? e.text ?? "");
                  searchInput.set(nextText);
                  if (!isComposing()) {
                    scheduleSearch(nextText);
                  }
                }}
                onSubmit={() => {
                  if (!isComposing()) scheduleSearch(searchInput(), true);
                }}
              />
              {() =>
                searchInput() ? (
                  <View
                    role="button"
                    testID="tx-search-clear"
                    class="w-5 h-5 items-center justify-center rounded hover:bg-accent"
                    onPress={() => {
                      searchInput.set("");
                      scheduleSearch("", true);
                    }}
                  >
                    <Text class="text-[12px] text-muted-foreground">×</Text>
                  </View>
                ) : null
              }
            </View>

            <Button
              testID="tx-refresh-btn"
              class="h-8 rounded-[6px] border border-border/80 bg-card px-2.5 items-center justify-center hover:bg-accent"
              onPress={() => void loadPage()}
            >
              <Text class="text-[12px] text-foreground">刷新</Text>
            </Button>
          </View>
        </View>

        <View class="flex-row flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
          <View class="flex-row flex-wrap items-center gap-4">
            <View class="flex-row items-center gap-1.5">
              <Text class="text-[11px] text-muted-foreground">净支出</Text>
              <Text class="text-[13px] font-semibold text-destructive">
                {formatCentsFixed(summary().expense_net_cents)}
              </Text>
            </View>
            <View class="flex-row items-center gap-1.5">
              <Text class="text-[11px] text-muted-foreground">净收入</Text>
              <Text class="text-[13px] font-semibold text-success">
                {formatCentsFixed(summary().income_net_cents)}
              </Text>
            </View>
            <View class="flex-row items-center gap-1.5">
              <Text class="text-[11px] text-muted-foreground">转账</Text>
              <Text class="text-[13px] font-medium text-info">
                {formatCentsFixed(summary().transfer_cents)}
              </Text>
            </View>
          </View>

          <View class="flex-row items-center gap-2">
            <Text testID="tx-period-badge" class="text-[11px] text-muted-foreground">
              期间：{filterValue() ?? "全部"}
            </Text>
            <Text testID="tx-ime-badge" class="text-[11px] text-muted-foreground">
              {isComposing()
                ? "IME 组词中（快捷键已抑制）"
                : hasOpenOverlay()
                  ? "弹层打开（快捷键已抑制）"
                  : "快捷键就绪"}
            </Text>
          </View>
        </View>
      </View>

      {() => {
        const err = loadError();
        if (!err) return null;
        return (
          <View
            testID="tx-load-error"
            class="rounded-[10px] border border-destructive/50 bg-destructive/10 p-3 flex-row flex-wrap items-center justify-between gap-2"
          >
            <View class="gap-0.5 flex-1">
              <Text class="text-xs font-medium text-destructive">本地 HTTP API 请求失败</Text>
              <Text class="text-xs text-destructive">{err}</Text>
            </View>
            <View class="flex-row items-center gap-2">
              <Input
                value={apiUrlInput()}
                class="h-8 w-52 rounded-[6px] border border-border bg-card px-2 text-xs text-foreground"
                onChange={(e: { value?: string; text?: string }) =>
                  apiUrlInput.set(String(e.value ?? e.text ?? ""))
                }
              />
              <Button
                class="h-8 rounded-[6px] bg-primary px-3 items-center justify-center"
                onPress={reconnectApi}
              >
                <Text class="text-xs font-medium text-primary-foreground">重连</Text>
              </Button>
            </View>
          </View>
        );
      }}

      <View class="rounded-[12px] border border-border bg-card overflow-hidden">
        <DataTable
          ref={(r) => {
            tableRef = r;
          }}
          testID="tx-data-table"
          columns={columns}
          data={tableRows()}
          rowHeight={34}
          headerHeight={32}
          stripe
          loading={loading()}
          accessibilityLabel="交易列表"
          class="h-[460px] w-full"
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
            if (tx) openEditForRow(tx);
          }}
          onDoublePress={(e) => {
            if (e.target.row === null || e.target.row === undefined) return;
            const tx = rows()[e.target.row];
            if (tx) openEditForRow(tx);
          }}
          onContextMenu={(e) => {
            if (e.row === null || e.row === undefined) return;
            const tx = rows()[e.row];
            if (!tx) return;
            menuState.set({
              open: true,
              row: tx,
              x: Math.max(8, Math.min(720, e.x)),
              y: Math.max(8, Math.min(360, e.y)),
            });
          }}
          empty={
            <View class="py-14 items-center justify-center gap-1">
              <Text class="text-sm text-muted-foreground">当前筛选条件下暂无交易</Text>
              <Text class="text-xs text-muted-foreground">可按 , / . 切换期间或清空搜索词</Text>
            </View>
          }
          loadingView={
            <View class="py-10 items-center justify-center bg-card/70">
              <Text class="text-xs text-muted-foreground">正在从本地 HTTP API 读取…</Text>
            </View>
          }
        />

        <View class="flex-row flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-t border-border/70 bg-background/50">
          <View class="flex-row items-center gap-2">
            <Button
              testID="tx-prev-page"
              disabled={page() <= 1}
              class="h-8 rounded-[6px] border border-border/80 bg-card px-2.5 items-center justify-center hover:bg-accent disabled:opacity-40"
              onPress={() => goToPage(page() - 1)}
            >
              <Text class="text-xs text-foreground">上一页 [</Text>
            </Button>
            <Text
              testID="tx-page-indicator"
              class="text-xs text-foreground min-w-[92px] text-center"
            >
              第 {page()} / {totalPages()} 页
            </Text>
            <Button
              testID="tx-next-page"
              disabled={page() >= totalPages()}
              class="h-8 rounded-[6px] border border-border/80 bg-card px-2.5 items-center justify-center hover:bg-accent disabled:opacity-40"
              onPress={() => goToPage(page() + 1)}
            >
              <Text class="text-xs text-foreground">下一页 ]</Text>
            </Button>
            <Text testID="tx-total-indicator" class="text-xs text-muted-foreground ml-1">
              共 {total().toLocaleString("zh-CN")} 笔 · {PAGE_SIZE} 笔/页
            </Text>
          </View>

          <View class="flex-row items-center gap-3">
            {() => {
              const first = rows()[0];
              if (!first) return null;
              return (
                <Button
                  testID="tx-edit-first-btn"
                  class="h-7 rounded-[6px] border border-border/80 bg-card px-2 items-center justify-center hover:bg-accent"
                  onPress={() => openEditForRow(first)}
                >
                  <Text class="text-[11px] text-foreground">编辑首行</Text>
                </Button>
              );
            }}
            <Text testID="tx-metrics-readout" class="text-[11px] text-muted-foreground">
              {() => {
                const m = lastMetrics();
                if (!m) return "等待请求…";
                return `HTTP ${m.totalMs.toFixed(1)}ms · JSON ${m.parseMs.toFixed(1)}ms · ${(m.bytes / 1024).toFixed(1)}KB · 渲染 ${lastRenderMs()}ms`;
              }}
            </Text>
          </View>
        </View>
      </View>

      {() => {
        const msg = toast();
        if (!msg) return null;
        return (
          <View class="rounded-[8px] border border-border bg-card px-3 py-1.5 flex-row items-center justify-between">
            <Text class="text-xs text-foreground">{msg}</Text>
            <View role="button" class="px-1.5" onPress={() => toast.set(null)}>
              <Text class="text-xs text-muted-foreground">×</Text>
            </View>
          </View>
        );
      }}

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
                testID="tx-menu-edit"
                class="rounded-[6px] px-2.5 py-2 hover:bg-accent"
                onPress={() => openEditForRow(target)}
              >
                <Text class="text-xs text-foreground">编辑交易…</Text>
              </View>
              <View
                role="menuitem"
                testID="tx-menu-inspect"
                class="rounded-[6px] px-2.5 py-2 hover:bg-accent"
                onPress={() => {
                  closeMenu();
                  toast.set(
                    `交易 ${target.id.slice(0, 12)} · ${target.date} · ${formatCentsFixed(target.amount_cents)}`,
                  );
                }}
              >
                <Text class="text-xs text-foreground">查看 ID 与摘要</Text>
              </View>
              <View class="h-[1px] bg-border/70 my-0.5" />
              <View
                role="menuitem"
                testID="tx-menu-delete"
                class="rounded-[6px] px-2.5 py-2 hover:bg-destructive/12"
                onPress={() => void handleDeleteRow(target)}
              >
                <Text class="text-xs text-destructive">删除交易</Text>
              </View>
            </View>
          </>
        );
      }}

      <TransactionEditModal
        open={editOpen}
        transactionId={editTxId}
        api={apiClient}
        categories={categories}
        accounts={accounts}
        today={DEFAULT_PERIOD_END}
        onClose={() => editOpen.set(false)}
        onSaved={(updated) => {
          rows.set(rows().map((r) => (r.id === updated.id ? updated : r)));
          toast.set(`已保存 ${updated.date} ${formatCentsFixed(updated.amount_cents)}`);
        }}
      />
    </View>
  );
}
