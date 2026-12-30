import { cleanup, effect, signal, Text, View } from "nsh";
import { Button, type DataTableColumn } from "nsh/base";
import { LedgerInvestment, LedgerTransactions } from "../../api";
import { t } from "nsh/i18n";
import { formatAmount, formatPrice, formatQuantity } from "../../money";
import { activeTheme, kindSemanticColor } from "../../theme";
import type {
  InvestmentTransactionListFilter,
  InvestmentTransactionListResult,
  InvestmentTransactionRow,
  TransactionKind,
  TransactionTrade,
} from "../../types";
import {
  AppDialog,
  ModalCard,
  ScrollableDataTable,
  SingleSelect,
  UnifiedPeriodPicker,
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
import { accountById, accounts, currencyByCode, onLedgerEvent } from "../../state/referenceStore";
import { isMobileTier, showShortcutHints } from "../../state/responsive";
import {
  onGranularityShortcut,
  onPaginationShortcut,
  onPeriodStepShortcut,
} from "../../state/shortcuts";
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
import { InvestmentTradeModal } from "./InvestmentTradeModal";

const LEDGER_KINDS: TransactionKind[] = ["buy", "sell", "convert", "split", "dividend"];

export function InvestmentLedgerTab() {
  const rows = signal<InvestmentTransactionRow[]>([]);
  const total = signal(0);
  const loading = signal(false);
  const error = signal<string | null>(null);

  const createKind = signal<"buy" | "sell" | null>(null);
  const editingTrade = signal<{ row: InvestmentTransactionRow; trade: TransactionTrade } | null>(
    null,
  );
  const detailRow = signal<InvestmentTransactionRow | null>(null);
  const deleteTarget = signal<InvestmentTransactionRow | null>(null);
  const deleting = signal(false);

  let mounted = true;
  let loadSeq = 0;

  const load = async (seq = ++loadSeq) => {
    loading.set(true);
    try {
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
      const res = (await LedgerInvestment.listInvestmentTransactions(
        filter,
      )) as InvestmentTransactionListResult;
      if (!mounted || seq !== loadSeq) return;
      if (res.items.length === 0 && res.total > 0 && ledgerPage() > 1) {
        ledgerPage.set(ledgerPage() - 1);
        return;
      }
      rows.set(res.items);
      total.set(res.total);
      error.set(null);
    } catch (err) {
      if (!mounted || seq !== loadSeq) return;
      error.set(reportAppError(err));
    } finally {
      if (mounted && seq === loadSeq) loading.set(false);
    }
  };

  effect(() => {
    ledgerPage();
    ledgerPageSize();
    ledgerKinds();
    ledgerAccountId();
    ledgerInstrumentId();
    ledgerFilterUnit();
    ledgerFilterPeriod();
    const seq = ++loadSeq;
    queueMicrotask(() => {
      if (mounted && seq === loadSeq) void load(seq);
    });
  });

  const offLedger = onLedgerEvent((ev) => {
    if (ev.event === "ledger:changed") void load();
  });

  const offGranularity = onGranularityShortcut((g) => {
    if (investmentsActiveTab() !== "ledger") return;
    ledgerFilterUnit.set(g);
    ledgerFilterPeriod.set(currentPeriodValue(g));
    ledgerPage.set(1);
  });

  const offStep = onPeriodStepShortcut((dir) => {
    if (investmentsActiveTab() !== "ledger") return;
    const unit = ledgerFilterUnit();
    const cur = ledgerFilterPeriod() ?? currentPeriodValue(unit);
    ledgerFilterPeriod.set(stepPeriodValue(unit, cur, dir === "next" ? 1 : -1));
    ledgerPage.set(1);
  });

  const offPage = onPaginationShortcut((dir) => {
    if (investmentsActiveTab() !== "ledger") return;
    const target = dir === "next" ? ledgerPage() + 1 : ledgerPage() - 1;
    if (target < 1 || target > pageCount()) return;
    ledgerPage.set(target);
  });

  cleanup(() => {
    mounted = false;
    offLedger();
    offGranularity();
    offStep();
    offPage();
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
      await load();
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
    return formatAmount(r.convert ? r.convert.out_amount_cents : r.amount_cents, cur);
  };

  const pageCount = () => Math.max(1, Math.ceil(total() / ledgerPageSize()));

  const columns: DataTableColumn[] = [
    { key: "date", title: t("investments.ledger.columns.date"), width: 100 },
    {
      key: "kind",
      title: t("investments.ledger.columns.kind"),
      width: 78,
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
      renderCell: (cell) => (
        <View class="flex-1 flex-row items-center justify-end">
          <Text class="text-[12px] tabular-nums text-foreground">{cell.text}</Text>
        </View>
      ),
    },
    {
      key: "amount",
      title: t("investments.ledger.columns.amount"),
      width: 115,
      align: "end",
      renderCell: (cell) => {
        const row = rows()[cell.row];
        if (!row) return <View />;
        return (
          <View class="flex-1 flex-row items-center justify-end">
            <Text
              class="text-[12px] font-medium tabular-nums"
              style={{ color: kindSemanticColor(row.kind, activeTheme()) }}
            >
              {amtCell(row)}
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
      renderCell: (cell) => (
        <View class="flex-1 flex-row items-center justify-end">
          <Text class="text-[12px] tabular-nums text-foreground">{cell.text}</Text>
        </View>
      ),
    },
    {
      key: "fee",
      title: t("investments.ledger.columns.fee"),
      width: 85,
      align: "end",
      renderCell: (cell) => (
        <View class="flex-1 flex-row items-center justify-end">
          <Text class="text-[12px] tabular-nums text-foreground">{cell.text}</Text>
        </View>
      ),
    },
    { key: "account", title: t("investments.ledger.columns.account"), width: 105 },
    {
      key: "actions",
      title: "操作",
      width: 140,
      renderCell: (cell) => {
        const row = rows()[cell.row];
        if (!row) return <View />;
        const editable = row.kind === "buy" || row.kind === "sell";
        return (
          <View class="flex-1 flex-row items-center gap-1">
            <Button
              testID={`ledger-detail-${row.id}`}
              class="h-6 px-1.5 rounded-[5px] hover:bg-accent items-center justify-center"
              onPress={() => detailRow.set(row)}
            >
              <Text class="text-[11px] text-primary">详情</Text>
            </Button>
            <If when={editable}>
              <Button
                testID={`ledger-edit-${row.id}`}
                class="h-6 px-1.5 rounded-[5px] hover:bg-accent items-center justify-center"
                onPress={() => {
                  void openEdit(row);
                }}
              >
                <Text class="text-[11px] text-foreground">编辑</Text>
              </Button>
            </If>
            <Button
              testID={`ledger-delete-${row.id}`}
              class="h-6 px-1.5 rounded-[5px] hover:bg-destructive/12 items-center justify-center"
              onPress={() => deleteTarget.set(row)}
            >
              <Text class="text-[11px] text-destructive">删除</Text>
            </Button>
          </View>
        );
      },
    },
  ];

  const tableData = () =>
    rows().map((r) => ({
      id: r.id,
      date: r.date,
      kind: "",
      instrument: instCell(r),
      quantity: qtyCell(r),
      amount: "",
      price: r.trade ? formatPrice(r.trade.price_cents, currencyByCode(r.currency_code)) : "-",
      fee: r.trade ? formatAmount(r.trade.fee_cents, currencyByCode(r.currency_code)) : "-",
      account: accountById(r.account_id)?.name ?? "-",
      actions: "",
    }));

  return (
    <View testID="investment-ledger-tab" class="flex-1 min-h-0 gap-3 pb-3">
      <View class="gap-2">
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row flex-wrap items-center gap-2">
            <View class="flex-row rounded-[6px] border border-border/80 bg-background p-0.5">
              {(
                [
                  { id: "month", label: "月", shortcut: "m" },
                  { id: "quarter", label: "季", shortcut: "q" },
                  { id: "year", label: "年", shortcut: "y" },
                ] as { id: PeriodUnit; label: string; shortcut: string }[]
              ).map((u) => (
                <Button
                  testID={`ledger-unit-${u.id}`}
                  class={`rounded-[4px] px-2.5 flex-row items-center justify-center gap-1 ${
                    isMobileTier() ? "h-12" : "h-7"
                  } ${ledgerFilterUnit() === u.id ? "bg-primary" : "hover:bg-accent"}`}
                  onPress={() => {
                    ledgerFilterUnit.set(u.id);
                    ledgerFilterPeriod.set(currentPeriodValue(u.id));
                    ledgerPage.set(1);
                  }}
                >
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
                </Button>
              ))}
            </View>

            <View class={isMobileTier() ? "flex-1 min-w-[160px]" : "w-[208px]"}>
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
                class={`px-2.5 rounded-[6px] border border-border bg-background hover:bg-accent items-center justify-center ${
                  isMobileTier() ? "h-12" : "h-8"
                }`}
                onPress={() => {
                  ledgerFilterPeriod.set(null);
                  ledgerPage.set(1);
                }}
              >
                <Text class="text-[12px] text-foreground whitespace-nowrap">全部期间</Text>
              </Button>
            </If>
          </View>

          <View class="flex-row items-center gap-1.5">
            <Button
              testID="ledger-create-buy"
              class="h-8 px-3 rounded-[6px] bg-primary items-center justify-center"
              onPress={() => createKind.set("buy")}
            >
              <Text class="text-[12px] font-medium text-primary-foreground">
                {t("investments.ledger.createBuy")}
              </Text>
            </Button>
            <Button
              testID="ledger-create-sell"
              class="h-8 px-3 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent"
              onPress={() => createKind.set("sell")}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {t("investments.ledger.createSell")}
              </Text>
            </Button>
          </View>
        </View>

        <View class="flex-row flex-wrap items-center gap-2">
          <View class="flex-row flex-wrap items-center gap-1">
            <Each of={LEDGER_KINDS} key={(k) => k}>
              {(k) => {
                const kind = k();
                const selected = () => ledgerKinds().includes(kind);
                return (
                  <Button
                    testID={`ledger-kind-${kind}`}
                    class={`h-7 px-2.5 rounded-[6px] border items-center justify-center ${
                      selected()
                        ? "border-primary bg-primary/12"
                        : "border-border bg-background hover:bg-accent"
                    }`}
                    onPress={() => toggleKind(kind)}
                  >
                    <Text
                      class={`text-[12px] ${
                        selected() ? "text-primary font-medium" : "text-muted-foreground"
                      }`}
                    >
                      {t(`transactions.kind.${kind}`)}
                    </Text>
                  </Button>
                );
              }}
            </Each>
          </View>

          <View class="w-[160px]">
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

          <If when={ledgerInstrumentId() !== null}>
            <View
              testID="ledger-instrument-chip"
              class="h-7 px-2 rounded-full border border-primary/40 bg-primary/10 flex-row items-center gap-1"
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

          <Button
            testID="ledger-clear-filters"
            disabled={!filtersActive()}
            class="h-7 px-2 rounded-[6px] hover:bg-accent disabled:opacity-40 items-center justify-center"
            onPress={() => resetLedgerFilters()}
          >
            <Text class="text-[12px] text-primary">{t("transactions.filter.clear")}</Text>
          </Button>
        </View>
      </View>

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

      <View class="flex-1 min-h-[260px] rounded-[12px] border border-border bg-card overflow-hidden">
        <ScrollableDataTable
          testID="investment-ledger-table"
          columns={columns}
          data={tableData()}
          rowHeight={36}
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
          empty={
            <View testID="ledger-empty" class="py-10 items-center gap-2">
              <Text class="text-[12px] text-muted-foreground">
                {filtersActive()
                  ? t("investments.ledger.emptyFiltered")
                  : t("investments.ledger.empty")}
              </Text>
              <If when={filtersActive()}>
                <Button
                  testID="ledger-empty-clear"
                  class="h-7 px-2.5 rounded-[6px] border border-border bg-secondary items-center justify-center"
                  onPress={() => resetLedgerFilters()}
                >
                  <Text class="text-[11px] text-primary">{t("transactions.filter.clear")}</Text>
                </Button>
              </If>
            </View>
          }
        />

        <View class="px-3 py-2 border-t border-border/70 bg-background/50 flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row items-center gap-2">
            <Button
              testID="ledger-prev-page"
              disabled={ledgerPage() <= 1}
              class={`px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 hover:bg-accent items-center justify-center ${
                isMobileTier() ? "h-12" : "h-7"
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
                isMobileTier() ? "h-12" : "h-7"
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
                      ledgerPageSize() === sz ? "text-primary font-medium" : "text-muted-foreground"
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

      <InvestmentTradeModal
        open={() => createKind() !== null || editingTrade() !== null}
        kind={() => (editingTrade()?.row.kind === "sell" ? "sell" : (createKind() ?? "buy"))}
        editing={editingTrade}
        onOpenChange={(next) => {
          if (!next) {
            createKind.set(null);
            editingTrade.set(null);
          }
        }}
        onSaved={() => {
          if (!editingTrade() && ledgerPage() !== 1) ledgerPage.set(1);
          else void load();
        }}
      />

      <InvestmentDetailModal
        open={() => detailRow() !== null}
        row={detailRow}
        onClose={() => detailRow.set(null)}
      />

      <AppDialog
        name="investment-ledger-delete"
        testID="ledger-delete-dialog"
        open={() => deleteTarget() !== null}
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
              class="h-8 px-3 rounded-[6px] border border-border bg-secondary items-center justify-center"
              onPress={() => deleteTarget.set(null)}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {t("transactions.deleteDialog.cancel")}
              </Text>
            </Button>
            <Button
              testID="ledger-delete-confirm"
              disabled={deleting()}
              class="h-8 px-4 rounded-[6px] bg-destructive items-center justify-center"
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
    </View>
  );
}
