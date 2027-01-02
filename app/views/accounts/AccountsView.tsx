import { cleanup, computed, linkedSignal, signal, Text, View } from "nsh";
import { Button, Input, type DataTableColumn, type DataTableSort } from "nsh/base";
import { LedgerAccounts, LedgerTransactions } from "../../api";
import {
  ActionIcon,
  AppDialog,
  AppPopover,
  Field,
  ModalCard,
  MoneyInput,
  ScrollableDataTable,
  SingleSelect,
  UnifiedPeriodPicker,
  compareNullableNumber,
  compareNullableText,
  sortRows,
} from "../../components";
import { t } from "nsh/i18n";
import { amountPrivacyEnabled, formatAmount } from "../../money";
import type {
  AccountBalance,
  AccountInput,
  AccountType,
  AccountUpdateInput,
  TransactionListResult,
} from "../../types";
import {
  CREDIT_UTILIZATION_WARNING_PERCENT,
  creditProfile,
  filterAccountBalances,
  formatPerCurrencySummary,
  summarizeByCurrency,
  todayIsoDate,
  txFilterAccountId,
  txFilterPeriod,
  txPage,
} from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { isMobileTier, showShortcutHints, touchControlHeight } from "../../state/responsive";
import { bindViewShortcuts, SEARCH_SHORTCUT, tabShortcutBindings } from "../../state/shortcuts";
import {
  baseCurrency,
  currencies,
  currencyByCode,
  subscribeLedgerChanged,
  refreshReferenceKinds,
} from "../../state/referenceStore";
import { navigate } from "../../state/router";
import { toastError, toastSuccess, toastWarning } from "../../state/toast";

const ALL_ACCOUNT_TYPES: AccountType[] = [
  "cash",
  "bank",
  "credit",
  "ewallet",
  "investment",
  "debt",
  "receivable",
  "other",
];

const LIABILITY_TYPES = new Set<AccountType>(["credit", "debt"]);
const INVEST_RECEIVABLE_TYPES = new Set<AccountType>(["investment", "receivable"]);

const ACCOUNT_GROUPS: readonly AccountCategoryGroup[] = ["all", "assets", "liabilities"];
const GROUP_SHORTCUT_HINT: Record<AccountCategoryGroup, string> = {
  all: "1",
  assets: "2",
  liabilities: "3",
};

type AccountCategoryGroup = "all" | "assets" | "liabilities";

function accountTypeDotClass(type: AccountType): string {
  if (LIABILITY_TYPES.has(type)) return "bg-warning";
  if (INVEST_RECEIVABLE_TYPES.has(type)) return "bg-success";
  if (type === "other") return "bg-muted-foreground/60";
  return "bg-info";
}

function accountTypeBadgeClass(type: AccountType): string {
  if (LIABILITY_TYPES.has(type)) return "border-warning/30 bg-warning/10";
  if (INVEST_RECEIVABLE_TYPES.has(type)) return "border-success/30 bg-success/10";
  if (type === "other") return "border-border bg-muted";
  return "border-info/30 bg-info/10";
}

function accountTypeBadgeTextClass(type: AccountType): string {
  if (LIABILITY_TYPES.has(type)) return "text-warning";
  if (INVEST_RECEIVABLE_TYPES.has(type)) return "text-success";
  if (type === "other") return "text-muted-foreground";
  return "text-info";
}

interface CurrencyBreakdown {
  code: string;
  count: number;
  assetsCents: number;
  liabilitiesCents: number;
  netCents: number;
}

function computeCurrencyBreakdowns(rows: readonly AccountBalance[]): CurrencyBreakdown[] {
  const map = new Map<string, CurrencyBreakdown>();
  for (const row of rows) {
    const code = row.account.currency_code;
    const item = map.get(code) ?? {
      code,
      count: 0,
      assetsCents: 0,
      liabilitiesCents: 0,
      netCents: 0,
    };
    item.count += 1;
    if (row.balance_cents >= 0) item.assetsCents += row.balance_cents;
    else item.liabilitiesCents += row.balance_cents;
    item.netCents += row.balance_cents;
    map.set(code, item);
  }
  return [...map.values()];
}

function formatCreditDaysLine(
  statementDay: number | null | undefined,
  dueDay: number | null | undefined,
): string {
  const hasSt = statementDay != null;
  const hasDue = dueDay != null;
  if (hasSt && hasDue) {
    return t("accounts.credit.daysSummary", { statement: statementDay, due: dueDay });
  }
  if (hasSt) return t("accounts.credit.statementDayShort", { day: statementDay });
  if (hasDue) return t("accounts.credit.dueDayShort", { day: dueDay });
  return "";
}

function parseDayField(raw: string): { ok: true; value: number | null } | { ok: false } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > 31) return { ok: false };
  return { ok: true, value: n };
}

export function AccountsView() {
  const balances = signal<AccountBalance[]>([]);
  const loading = signal(false);
  const loadError = signal<string | null>(null);

  const searchQuery = signal("");
  const filterGroup = signal<AccountCategoryGroup>("all");
  const filterType = signal<string>("");
  const filterCurrency = signal<string>("");
  const activeSort = signal<DataTableSort | null>(null);
  const archivedSort = signal<DataTableSort | null>(null);
  const archivedExpanded = signal(false);
  const openMenuAccountId = signal<string | null>(null);
  let searchInputRef: { focus: () => void; blur: () => void } | null = null;

  const newName = signal("");
  const newType = signal<AccountType>("cash");
  const newCurrency = linkedSignal(() => baseCurrency());
  const newInitialCents = signal<number | null>(0);
  const newCreditLimitCents = signal<number | null>(null);
  const newStatementDay = signal("");
  const newDueDay = signal("");
  const creating = signal(false);
  const createDialogOpen = signal(false);

  const editingRow = signal<AccountBalance | null>(null);
  const editName = signal("");
  const editCurrency = signal("CNY");
  const editCurrencyLocked = signal(true);
  const editCreditLimitCents = signal<number | null>(null);
  const editStatementDay = signal("");
  const editDueDay = signal("");
  const editSaving = signal(false);

  const adjustRow = signal<AccountBalance | null>(null);
  const adjustTargetCents = signal<number | null>(null);
  const adjustDate = signal<string | null>(todayIsoDate());
  const adjustNote = signal("");
  const adjusting = signal(false);

  const profileRow = signal<AccountBalance | null>(null);
  const archiveTarget = signal<AccountBalance | null>(null);
  const deleteTarget = signal<AccountBalance | null>(null);
  const actionBusy = signal(false);

  const loadBalances = async () => {
    loading.set(true);
    loadError.set(null);
    try {
      const list = (await LedgerAccounts.listAccountBalances()) as AccountBalance[];
      balances.set(list);
    } catch (err) {
      loadError.set(reportAppError(err));
    } finally {
      loading.set(false);
    }
  };

  void loadBalances();
  const ledgerSub = subscribeLedgerChanged(
    () => {
      void loadBalances();
    },
    { scopes: ["accounts", "transactions", "currencies", "loans"] },
  );
  const reloadAfterWrite = () => {
    ledgerSub.markRefreshed();
    return Promise.all([refreshReferenceKinds(["accounts"]), loadBalances()]);
  };
  cleanup(() => ledgerSub.unsubscribe());
  const focusSearch = () => {
    searchInputRef?.focus();
  };
  const unbindShortcuts = bindViewShortcuts({
    ...tabShortcutBindings(1, (index) => {
      const next = ACCOUNT_GROUPS[index];
      if (next) filterGroup.set(next);
    }),
    [SEARCH_SHORTCUT]: focusSearch,
    n: () => createDialogOpen.set(true),
    escape: () => {
      if (
        searchQuery().length > 0 ||
        filterGroup() !== "all" ||
        filterType() !== "" ||
        filterCurrency() !== ""
      ) {
        searchQuery.set("");
        filterGroup.set("all");
        filterType.set("");
        filterCurrency.set("");
      }
      searchInputRef?.blur();
    },
  });
  cleanup(() => {
    unbindShortcuts();
  });

  const masked = () => amountPrivacyEnabled();
  const normalRows = computed(() => balances().filter((r) => !r.account.is_archived));
  const archivedRows = computed(() => balances().filter((r) => r.account.is_archived));

  const currencyBreakdowns = computed(() => computeCurrencyBreakdowns(normalRows()));

  const filteredRows = computed(() => {
    const group = filterGroup();
    const base = filterAccountBalances(normalRows(), {
      search: searchQuery(),
      type: filterType() === "" ? null : (filterType() as AccountType),
      currencyCode: filterCurrency() === "" ? null : filterCurrency(),
    });
    if (group === "assets") return base.filter((r) => !LIABILITY_TYPES.has(r.account.type));
    if (group === "liabilities") return base.filter((r) => LIABILITY_TYPES.has(r.account.type));
    return base;
  });

  const accountSortComparators = {
    name: (a: AccountBalance, b: AccountBalance, dir: number) =>
      compareNullableText(a.account.name, b.account.name, dir),
    type: (a: AccountBalance, b: AccountBalance, dir: number) =>
      compareNullableText(
        t(`accounts.type.${a.account.type}`),
        t(`accounts.type.${b.account.type}`),
        dir,
      ),
    currency: (a: AccountBalance, b: AccountBalance, dir: number) =>
      compareNullableText(a.account.currency_code, b.account.currency_code, dir),
    balance: (a: AccountBalance, b: AccountBalance, dir: number) =>
      compareNullableNumber(a.balance_cents, b.balance_cents, dir),
    utilization: (a: AccountBalance, b: AccountBalance, dir: number) =>
      compareNullableNumber(
        creditProfile(a.account, a.balance_cents)?.utilizationPercent ?? null,
        creditProfile(b.account, b.balance_cents)?.utilizationPercent ?? null,
        dir,
      ),
  };

  const sortedActiveRows = computed(() =>
    sortRows(filteredRows(), activeSort(), accountSortComparators),
  );

  const sortedArchivedRows = computed(() =>
    sortRows(archivedRows(), archivedSort(), accountSortComparators),
  );

  const typeOptions = () =>
    ALL_ACCOUNT_TYPES.map((k) => ({ value: k, title: t(`accounts.type.${k}`) }));

  const currencyOptions = () =>
    currencies().map((c) => ({ value: c.code, title: `${c.name} (${c.code})` }));

  const filterTypeOptions = () => [
    { value: "", title: t("accounts.list.filterAllTypes") },
    ...typeOptions(),
  ];

  const filterCurrencyOptions = () => {
    const codes = [...new Set(normalRows().map((r) => r.account.currency_code))];
    return [
      { value: "", title: t("accounts.list.filterAllCurrencies") },
      ...codes.map((code) => {
        const cur = currencyByCode(code);
        return { value: code, title: cur ? `${cur.name} (${code})` : code };
      }),
    ];
  };

  const archivedSummary = () =>
    formatPerCurrencySummary(archivedRows(), (code) => currencyByCode(code));

  const isMixedCurrency = () => summarizeByCurrency(filteredRows()).length > 1;

  const createAccount = async () => {
    if (creating()) return;
    const name = newName().trim();
    if (!name) {
      toastWarning(t("accounts.message.nameRequired"));
      return;
    }
    const input: AccountInput = {
      name,
      type: newType(),
      currency_code: newCurrency(),
      initial_balance_cents: newInitialCents() ?? 0,
    };
    if (newType() === "credit") {
      if (newCreditLimitCents() !== null) {
        input.credit_limit_cents = newCreditLimitCents() as number;
      }
      const stDay = parseDayField(newStatementDay());
      const dDay = parseDayField(newDueDay());
      if (!stDay.ok || !dDay.ok) {
        toastWarning(t("accounts.credit.dayRangeError"));
        return;
      }
      if (stDay.value !== null) input.statement_day = stDay.value;
      if (dDay.value !== null) input.due_day = dDay.value;
    }
    creating.set(true);
    try {
      await LedgerAccounts.createAccount(input);
      newName.set("");
      newInitialCents.set(0);
      newCreditLimitCents.set(null);
      newStatementDay.set("");
      newDueDay.set("");
      createDialogOpen.set(false);
      toastSuccess(t("accounts.message.created"));
      await reloadAfterWrite();
    } catch (err) {
      toastError(t("accounts.message.createFailed", { message: reportAppError(err) }));
    } finally {
      creating.set(false);
    }
  };

  const openEdit = (row: AccountBalance) => {
    editingRow.set(row);
    editName.set(row.account.name);
    editCurrency.set(row.account.currency_code);
    editCurrencyLocked.set(true);
    editCreditLimitCents.set(row.account.credit_limit_cents ?? null);
    editStatementDay.set(
      row.account.statement_day != null ? String(row.account.statement_day) : "",
    );
    editDueDay.set(row.account.due_day != null ? String(row.account.due_day) : "");
    void LedgerTransactions.listTransactions({
      involving_account_id: row.account.id,
      page: 1,
      page_size: 1,
    })
      .then((res) => {
        if (editingRow()?.account.id === row.account.id) {
          editCurrencyLocked.set((res as TransactionListResult).total > 0);
        }
      })
      .catch(() => {
        if (editingRow()?.account.id === row.account.id) {
          editCurrencyLocked.set(true);
        }
      });
  };

  const saveEdit = async () => {
    const row = editingRow();
    if (!row || editSaving()) return;
    const name = editName().trim();
    if (!name) {
      toastWarning(t("accounts.message.nameRequired"));
      return;
    }
    const payload: AccountUpdateInput = {
      name,
      currency_code: editCurrency(),
    };
    if (row.account.type === "credit") {
      const stDay = parseDayField(editStatementDay());
      const dDay = parseDayField(editDueDay());
      if (!stDay.ok || !dDay.ok) {
        toastWarning(t("accounts.credit.dayRangeError"));
        return;
      }
      payload.credit_limit_cents = editCreditLimitCents();
      payload.statement_day = stDay.value;
      payload.due_day = dDay.value;
    }
    editSaving.set(true);
    try {
      await LedgerAccounts.updateAccount(row.account.id, payload);
      editingRow.set(null);
      toastSuccess(t("accounts.message.saved"));
      await reloadAfterWrite();
    } catch (err) {
      toastError(t("accounts.message.saveFailed", { message: reportAppError(err) }));
    } finally {
      editSaving.set(false);
    }
  };

  const openAdjust = (row: AccountBalance) => {
    adjustRow.set(row);
    adjustTargetCents.set(row.balance_cents);
    adjustDate.set(todayIsoDate());
    adjustNote.set("");
  };

  const adjustDeltaCents = () => {
    const row = adjustRow();
    const target = adjustTargetCents();
    if (!row || target === null) return null;
    return target - row.balance_cents;
  };

  const submitAdjust = async () => {
    const row = adjustRow();
    const target = adjustTargetCents();
    const delta = adjustDeltaCents();
    if (!row || target === null || delta === null || delta === 0 || adjusting()) return;
    adjusting.set(true);
    try {
      await LedgerAccounts.adjustAccountBalance(row.account.id, {
        target_balance_cents: target,
        date: adjustDate() ?? todayIsoDate(),
        note: adjustNote().trim() || undefined,
      });
      adjustRow.set(null);
      toastSuccess(t("accounts.message.adjusted"));
      await reloadAfterWrite();
    } catch (err) {
      toastError(t("accounts.message.adjustFailed", { message: reportAppError(err) }));
    } finally {
      adjusting.set(false);
    }
  };

  const confirmArchive = async () => {
    const row = archiveTarget();
    if (!row || actionBusy()) return;
    actionBusy.set(true);
    try {
      await LedgerAccounts.archiveAccount(row.account.id);
      archiveTarget.set(null);
      toastSuccess(t("accounts.message.archived"));
      await reloadAfterWrite();
    } catch (err) {
      toastError(t("accounts.message.archiveFailed", { message: reportAppError(err) }));
    } finally {
      actionBusy.set(false);
    }
  };

  const restoreAccount = async (row: AccountBalance) => {
    if (actionBusy()) return;
    actionBusy.set(true);
    try {
      await LedgerAccounts.unarchiveAccount(row.account.id);
      toastSuccess(t("accounts.message.restored"));
      await reloadAfterWrite();
    } catch (err) {
      toastError(t("accounts.message.restoreFailed", { message: reportAppError(err) }));
    } finally {
      actionBusy.set(false);
    }
  };

  const confirmDelete = async () => {
    const row = deleteTarget();
    if (!row || actionBusy()) return;
    actionBusy.set(true);
    try {
      await LedgerAccounts.deleteAccount(row.account.id);
      deleteTarget.set(null);
      toastSuccess(t("accounts.message.deleted"));
      await reloadAfterWrite();
    } catch (err) {
      toastError(t("accounts.message.deleteFailed", { message: reportAppError(err) }));
    } finally {
      actionBusy.set(false);
    }
  };

  const goAccountTransactions = (row: AccountBalance) => {
    txFilterAccountId.set(row.account.id);
    txFilterPeriod.set(null);
    txPage.set(1);
    navigate("transactions", { account: row.account.id });
  };

  const buildColumns = (
    rowsProvider: () => AccountBalance[],
    archived: boolean,
  ): DataTableColumn[] => [
    {
      key: "name",
      title: t("accounts.list.colName"),
      width: 220,
      grow: 1,
      sortable: true,
      renderCell: (cell) => {
        const row = rowsProvider()[cell.row];
        if (!row) return <View />;
        const creditMeta =
          row.account.type === "credit"
            ? formatCreditDaysLine(row.account.statement_day, row.account.due_day)
            : "";
        return (
          <View class="flex-1 flex-row items-center gap-2 min-w-0">
            <View
              class={`w-2 h-2 rounded-full shrink-0 ${
                archived ? "bg-muted-foreground/45" : accountTypeDotClass(row.account.type)
              }`}
            />
            <View class="flex-1 min-w-0 justify-center gap-0.5">
              <Text class="text-[12px] text-foreground truncate">{row.account.name}</Text>
              <If when={creditMeta.length > 0}>
                <Text class="text-[11px] text-muted-foreground tabular-nums truncate">
                  {creditMeta}
                </Text>
              </If>
            </View>
          </View>
        );
      },
    },
    {
      key: "type",
      title: t("accounts.list.colType"),
      width: 96,
      sortable: true,
      renderCell: (cell) => {
        const row = rowsProvider()[cell.row];
        if (!row) return <View />;
        return (
          <View class="flex-1 flex-row items-center">
            <View
              class={`rounded-full border px-2 h-5 flex-row items-center shrink-0 ${accountTypeBadgeClass(
                row.account.type,
              )}`}
            >
              <Text
                class={`text-[11px] font-medium whitespace-nowrap ${accountTypeBadgeTextClass(
                  row.account.type,
                )}`}
              >
                {cell.text}
              </Text>
            </View>
          </View>
        );
      },
    },
    { key: "currency", title: t("accounts.list.colCurrency"), width: 64, sortable: true },
    {
      key: "balance",
      title: t("accounts.list.colBalance"),
      width: 140,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const row = rowsProvider()[cell.row];
        const neg = !masked() && (row?.balance_cents ?? 0) < 0;
        return (
          <View class="flex-1 flex-row items-center justify-end gap-1.5">
            <Text
              class={`text-[12px] font-medium tabular-nums whitespace-nowrap ${
                neg ? "text-destructive" : "text-foreground"
              }`}
            >
              {cell.text}
            </Text>
          </View>
        );
      },
    },
    {
      key: "utilization",
      title: t("accounts.list.colUtilization"),
      width: 132,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const row = rowsProvider()[cell.row];
        const cp = row ? creditProfile(row.account, row.balance_cents) : null;
        if (!row || !cp) {
          return (
            <View class="flex-1 flex-row items-center justify-end">
              <Text class="text-[11px] text-muted-foreground">—</Text>
            </View>
          );
        }
        if (cp.utilizationPercent === null) {
          return (
            <View class="flex-1 flex-row items-center justify-end">
              <Button
                testID={`account-profile-${row.account.id}`}
                accessibilityLabel={t("accounts.menu.viewCreditProfile")}
                class="h-7 px-1.5 rounded-[5px] hover:bg-accent items-center justify-center"
                onPress={() => profileRow.set(row)}
              >
                <Text class="text-[11px] text-muted-foreground">—</Text>
              </Button>
            </View>
          );
        }
        const pct = masked() ? 0 : Math.max(0, Math.min(100, cp.utilizationPercent));
        const warn = !masked() && cp.utilizationPercent >= CREDIT_UTILIZATION_WARNING_PERCENT;
        return (
          <View class="flex-1 flex-row items-center justify-end">
            <Button
              testID={`account-profile-${row.account.id}`}
              accessibilityLabel={t("accounts.menu.viewCreditProfile")}
              class="h-7 px-1.5 rounded-[5px] hover:bg-accent flex-row items-center justify-end gap-2"
              onPress={() => profileRow.set(row)}
            >
              <View class="w-14 h-1.5 rounded-full bg-secondary overflow-hidden shrink-0">
                <View
                  class={`h-full rounded-full ${warn ? "bg-warning" : "bg-primary"}`}
                  style={{ width: `${pct}%` }}
                />
              </View>
              <Text
                class={`text-[11px] tabular-nums whitespace-nowrap w-8 text-right ${
                  warn ? "text-warning font-medium" : "text-muted-foreground"
                }`}
              >
                {masked() ? "••" : `${cp.utilizationPercent}%`}
              </Text>
            </Button>
          </View>
        );
      },
    },
    {
      key: "actions",
      title: t("accounts.list.colActions"),
      width: 148,
      renderCell: (cell) => {
        const row = rowsProvider()[cell.row];
        if (!row) return <View />;
        const menuOpen = () => openMenuAccountId() === row.account.id;
        const closeMenu = () => {
          if (openMenuAccountId() === row.account.id) openMenuAccountId.set(null);
        };
        return (
          <View class="flex-1 flex-row items-center justify-end gap-1">
            <Button
              testID={`account-view-${row.account.id}`}
              class="h-7 px-2 rounded-[5px] hover:bg-accent items-center justify-center"
              onPress={() => goAccountTransactions(row)}
            >
              <Text class="text-[11px] text-primary whitespace-nowrap">
                {t("accounts.list.flowShort")}
              </Text>
            </Button>
            <If when={!archived}>
              <Button
                testID={`account-adjust-${row.account.id}`}
                class="h-7 px-2 rounded-[5px] hover:bg-accent items-center justify-center"
                onPress={() => openAdjust(row)}
              >
                <Text class="text-[11px] text-foreground whitespace-nowrap">
                  {t("accounts.list.adjustShort")}
                </Text>
              </Button>
              <AppPopover
                name={`account-row-menu-${row.account.id}`}
                open={menuOpen}
                onOpenChange={(next) => {
                  if (next) openMenuAccountId.set(row.account.id);
                  else closeMenu();
                }}
                placement="bottom"
                align="end"
                popupClass="w-[144px] rounded-[10px] border border-border bg-popover shadow-2xl p-1 gap-0.5"
                trigger={
                  <Button
                    testID={`account-more-${row.account.id}`}
                    accessibilityLabel={t("accounts.list.moreActions")}
                    class="w-7 h-7 rounded-[5px] hover:bg-accent items-center justify-center"
                  >
                    <Text class="text-[14px] leading-[1] text-muted-foreground">⋯</Text>
                  </Button>
                }
              >
                <View class="gap-0.5">
                  <Button
                    testID={`account-edit-${row.account.id}`}
                    class={`${touchControlHeight("h-8")} w-full px-2.5 rounded-[6px] hover:bg-accent flex-row items-center`}
                    onPress={() => {
                      closeMenu();
                      openEdit(row);
                    }}
                  >
                    <Text class="text-[12px] text-popover-foreground whitespace-nowrap">
                      {t("accounts.menu.edit")}
                    </Text>
                  </Button>
                  <Button
                    testID={`account-archive-${row.account.id}`}
                    class={`${touchControlHeight("h-8")} w-full px-2.5 rounded-[6px] hover:bg-accent flex-row items-center`}
                    onPress={() => {
                      closeMenu();
                      archiveTarget.set(row);
                    }}
                  >
                    <Text class="text-[12px] text-warning whitespace-nowrap">
                      {t("accounts.menu.archive")}
                    </Text>
                  </Button>
                  <View class="my-0.5 h-[1px] bg-border/70" />
                  <Button
                    testID={`account-delete-${row.account.id}`}
                    class={`${touchControlHeight("h-8")} w-full px-2.5 rounded-[6px] hover:bg-destructive/12 flex-row items-center`}
                    onPress={() => {
                      closeMenu();
                      deleteTarget.set(row);
                    }}
                  >
                    <Text class="text-[12px] text-destructive whitespace-nowrap">
                      {t("accounts.menu.delete")}
                    </Text>
                  </Button>
                </View>
              </AppPopover>
            </If>
            <If when={archived}>
              <Button
                testID={`account-restore-${row.account.id}`}
                class="h-7 px-2 rounded-[5px] hover:bg-accent items-center justify-center"
                onPress={() => {
                  void restoreAccount(row);
                }}
              >
                <Text class="text-[11px] text-success whitespace-nowrap">
                  {t("accounts.menu.restore")}
                </Text>
              </Button>
              <Button
                testID={`account-delete-${row.account.id}`}
                class="h-7 px-2 rounded-[5px] hover:bg-destructive/12 items-center justify-center"
                onPress={() => deleteTarget.set(row)}
              >
                <Text class="text-[11px] text-destructive whitespace-nowrap">
                  {t("accounts.menu.delete")}
                </Text>
              </Button>
            </If>
          </View>
        );
      },
    },
  ];

  const toTableData = (list: AccountBalance[]) =>
    list.map((r) => ({
      id: r.account.id,
      name: r.account.name,
      type: t(`accounts.type.${r.account.type}`),
      currency: r.account.currency_code,
      balance: formatAmount(r.balance_cents, currencyByCode(r.account.currency_code)),
      utilization: "",
      actions: "",
    }));

  return (
    <View testID="view-accounts" class="flex-1 min-h-0 gap-3 pb-4">
      <View
        testID="accounts-top-bar"
        class="rounded-[12px] border border-border bg-card px-4 py-3 gap-2.5"
      >
        <View class="min-h-[32px] flex-row flex-wrap items-center justify-between gap-2 min-w-0">
          <If
            when={normalRows().length > 0}
            else={
              <Text class="text-[14px] font-semibold text-card-foreground whitespace-nowrap">
                {t("accounts.list.title")}
              </Text>
            }
          >
            <View
              testID="accounts-main-summary"
              class="flex-row flex-wrap items-center content-center gap-x-5 gap-y-1.5 flex-1 min-w-0"
            >
              <Each of={currencyBreakdowns()} key={(item) => item.code}>
                {(item) => {
                  const row = item();
                  const cur = () => currencyByCode(row.code);
                  const multi = () => currencyBreakdowns().length > 1;
                  return (
                    <View class="flex-row flex-wrap items-baseline gap-x-4 gap-y-1">
                      <If when={multi()}>
                        <View class="rounded-full border border-border bg-secondary px-2 h-5 items-center justify-center self-center">
                          <Text class="text-[10px] font-semibold text-foreground tabular-nums">
                            {row.code} · {t("accounts.summary.accountCount", { count: row.count })}
                          </Text>
                        </View>
                      </If>
                      <View class="flex-row items-baseline gap-1.5">
                        <Text class="text-[12px] text-muted-foreground whitespace-nowrap">
                          {t("accounts.summary.assets")}
                        </Text>
                        <Text class="text-[18px] font-semibold tabular-nums text-card-foreground whitespace-nowrap">
                          {formatAmount(row.assetsCents, cur())}
                        </Text>
                      </View>
                      <View class="flex-row items-baseline gap-1.5">
                        <Text class="text-[12px] text-muted-foreground whitespace-nowrap">
                          {t("accounts.summary.liabilities")}
                        </Text>
                        <Text
                          class={`text-[18px] font-semibold tabular-nums whitespace-nowrap ${
                            !masked() && row.liabilitiesCents < 0
                              ? "text-destructive"
                              : "text-card-foreground"
                          }`}
                        >
                          {formatAmount(Math.abs(row.liabilitiesCents), cur())}
                        </Text>
                      </View>
                      <View class="flex-row items-baseline gap-1.5">
                        <Text class="text-[12px] text-muted-foreground whitespace-nowrap">
                          {t("accounts.summary.net")}
                        </Text>
                        <Text
                          class={`text-[18px] font-semibold tabular-nums whitespace-nowrap ${
                            !masked() && row.netCents < 0
                              ? "text-destructive"
                              : !masked()
                                ? "text-primary"
                                : "text-card-foreground"
                          }`}
                        >
                          {formatAmount(row.netCents, cur())}
                        </Text>
                      </View>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
          <View class="flex-row items-center gap-2 shrink-0">
            <If when={currencyBreakdowns().length === 1}>
              <Text class="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                {t("accounts.summary.accountCount", { count: normalRows().length })}
              </Text>
            </If>
            <Button
              class="h-8 px-2.5 rounded-[6px] border border-border bg-background hover:bg-accent items-center justify-center shrink-0"
              onPress={() => navigate("reports")}
            >
              <Text class="text-[12px] font-medium text-primary whitespace-nowrap">
                {t("accounts.list.balanceSheetLink")} ›
              </Text>
            </Button>
            <Button
              testID="account-create-open"
              class="h-8 px-3 rounded-[6px] bg-primary flex-row items-center justify-center gap-1.5 shrink-0"
              onPress={() => createDialogOpen.set(true)}
            >
              <ActionIcon name="plus" tone="onPrimary" size={13} />
              <View class="flex-row items-baseline gap-1.5">
                <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                  {t("accounts.create.add")}
                </Text>
                <If when={showShortcutHints()}>
                  <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">n</Text>
                </If>
              </View>
            </Button>
          </View>
        </View>

        <View class="min-h-[32px] flex-row flex-wrap items-center justify-between gap-2 min-w-0">
          <View
            class={
              isMobileTier()
                ? "w-full min-w-0 gap-2"
                : "flex-row flex-wrap items-center content-center gap-2 min-w-0 flex-1"
            }
          >
            <View class="shrink-0 h-8 flex-row items-center rounded-[6px] border border-border/80 bg-background p-0.5">
              <Each of={ACCOUNT_GROUPS} key={(g) => g}>
                {(g) => {
                  const active = () => filterGroup() === g();
                  const hintKey = () => GROUP_SHORTCUT_HINT[g()];
                  const labelKey = () =>
                    g() === "assets"
                      ? "accounts.filter.groupAssets"
                      : g() === "liabilities"
                        ? "accounts.filter.groupLiabilities"
                        : "accounts.filter.groupAll";
                  return (
                    <Button
                      testID={`accounts-group-${g()}`}
                      class={`rounded-[4px] px-2.5 h-[26px] flex-row items-center justify-center gap-1 ${
                        active() ? "bg-primary/15" : "hover:bg-accent"
                      }`}
                      onPress={() => filterGroup.set(g())}
                    >
                      <View class="flex-row items-baseline gap-1">
                        <Text
                          class={`text-[12px] whitespace-nowrap ${
                            active() ? "text-primary font-medium" : "text-foreground"
                          }`}
                        >
                          {t(labelKey())}
                        </Text>
                        <If when={showShortcutHints()}>
                          <Text
                            class={`text-[10px] whitespace-nowrap ${
                              active() ? "text-primary/75" : "text-muted-foreground"
                            }`}
                          >
                            {hintKey()}
                          </Text>
                        </If>
                      </View>
                    </Button>
                  );
                }}
              </Each>
            </View>
            <Input
              ref={(node) => {
                searchInputRef = node;
              }}
              testID="accounts-search"
              value={searchQuery()}
              placeholder={
                showShortcutHints()
                  ? `${t("accounts.list.searchPlaceholder")} (/)`
                  : t("accounts.list.searchPlaceholder")
              }
              class={`h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[12px] text-foreground ${
                isMobileTier() ? "w-full min-w-0" : "w-[180px]"
              } placeholder:text-muted-foreground`}
              onChange={(e: { value?: string; text?: string }) => {
                searchQuery.set(String(e.value ?? e.text ?? ""));
              }}
            />
            <View
              class={
                isMobileTier()
                  ? "flex-row items-center gap-2 min-w-0"
                  : "flex-row items-center gap-2"
              }
            >
              <View class={isMobileTier() ? "flex-1 min-w-0" : "w-[130px]"}>
                <SingleSelect
                  name="accounts-filter-type"
                  items={filterTypeOptions()}
                  value={filterType}
                  onChange={(v) => filterType.set(v)}
                />
              </View>
              <If when={currencyBreakdowns().length > 1}>
                <View class={isMobileTier() ? "flex-1 min-w-0" : "w-[150px]"}>
                  <SingleSelect
                    name="accounts-filter-currency"
                    items={filterCurrencyOptions()}
                    value={filterCurrency}
                    onChange={(v) => filterCurrency.set(v)}
                  />
                </View>
              </If>
            </View>
          </View>
          <If when={isMixedCurrency()}>
            <Text class="text-[11px] text-muted-foreground whitespace-nowrap shrink-0">
              {t("accounts.list.mixedCurrencySortHint")}
            </Text>
          </If>
        </View>
      </View>

      <View class="flex-1 min-h-[220px] rounded-[12px] border border-border bg-card overflow-hidden">
        <If when={loadError() !== null}>
          <View class="px-3.5 py-2 bg-destructive/10 border-b border-destructive/30">
            <Text class="text-[12px] text-destructive">{loadError() ?? ""}</Text>
          </View>
        </If>

        <ScrollableDataTable
          testID="accounts-data-table"
          columns={buildColumns(sortedActiveRows, false)}
          data={toTableData(sortedActiveRows())}
          sort={activeSort()}
          onSortChange={(e) => activeSort.set(e.sort)}
          rowHeight={44}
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
            <View class="py-12 items-center justify-center">
              <Text class="text-[12px] text-muted-foreground">
                {balances().length === 0
                  ? t("accounts.list.emptyGuide")
                  : normalRows().length === 0
                    ? t("accounts.list.allArchivedGuide")
                    : t("accounts.list.noMatchGuide")}
              </Text>
            </View>
          }
        />
      </View>

      <If when={archivedRows().length > 0}>
        <View
          testID="accounts-archived-card"
          class="rounded-[12px] border border-border bg-card overflow-hidden"
        >
          <Button
            testID="accounts-archived-toggle"
            class="w-full px-3.5 py-2.5 flex-row items-center justify-between hover:bg-accent/40"
            onPress={() => archivedExpanded.set(!archivedExpanded())}
          >
            <Text class="text-[12px] font-semibold text-muted-foreground">
              {archivedExpanded() ? "▾" : "▸"}{" "}
              {t("accounts.archived.sectionTitle", { count: archivedRows().length })}
            </Text>
            <Text class="text-[11px] text-muted-foreground tabular-nums">{archivedSummary()}</Text>
          </Button>
          <If when={archivedExpanded()}>
            <View class="h-[196px] border-t border-border/70">
              <ScrollableDataTable
                testID="accounts-archived-table"
                columns={buildColumns(sortedArchivedRows, true)}
                data={toTableData(sortedArchivedRows())}
                sort={archivedSort()}
                onSortChange={(e) => archivedSort.set(e.sort)}
                rowHeight={44}
                headerHeight={32}
                class="h-full w-full"
                classes={{
                  header: "bg-muted/60 border-b border-border/80",
                  headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                  row: "border-b border-border/40",
                  cell: "text-[12px] text-foreground px-2.5",
                }}
              />
            </View>
          </If>
        </View>
      </If>

      <AppDialog
        name="account-create"
        testID="account-create-dialog"
        open={() => createDialogOpen()}
        onOpenChange={(next) => {
          if (!next && !creating()) createDialogOpen.set(false);
        }}
      >
        <ModalCard testID="account-create-dialog-card" width={440} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("accounts.create.title")}
          </Text>
          <Field label={t("accounts.create.name")} required>
            <Input
              testID="account-create-name"
              value={newName()}
              placeholder={t("accounts.create.namePlaceholder")}
              class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
              onChange={(e: { value?: string; text?: string }) => {
                newName.set(String(e.value ?? e.text ?? ""));
              }}
            />
          </Field>
          <View class="flex-row gap-3">
            <View class="flex-1 min-w-0">
              <Field label={t("accounts.create.type")}>
                <SingleSelect
                  name="account-create-type"
                  triggerTestID="account-create-type"
                  items={typeOptions()}
                  value={newType}
                  onChange={(v) => newType.set(v as AccountType)}
                />
              </Field>
            </View>
            <View class="flex-1 min-w-0">
              <Field label={t("accounts.create.currency")}>
                <SingleSelect
                  name="account-create-currency"
                  triggerTestID="account-create-currency"
                  items={currencyOptions()}
                  value={newCurrency}
                  onChange={(v) => newCurrency.set(v)}
                />
              </Field>
            </View>
          </View>
          <Field label={t("accounts.create.initialBalance")}>
            <MoneyInput
              inputTestID="account-create-initial"
              cents={newInitialCents}
              symbol={currencyByCode(newCurrency())?.symbol ?? "¥"}
              allowNegative
              onCentsChange={(c) => newInitialCents.set(c)}
            />
            <Text class="text-[11px] text-muted-foreground leading-[16px]">
              {t(`accounts.typeHint.${newType()}`)} {t("accounts.create.initialBalanceHint")}
            </Text>
          </Field>
          <If when={newType() === "credit"}>
            <Field label={t("accounts.credit.limit")}>
              <MoneyInput
                inputTestID="account-create-credit-limit"
                cents={newCreditLimitCents}
                symbol={currencyByCode(newCurrency())?.symbol ?? "¥"}
                minCents={0}
                onCentsChange={(c) => newCreditLimitCents.set(c)}
              />
            </Field>
            <View class="flex-row gap-3">
              <View class="flex-1 min-w-0">
                <Field label={t("accounts.credit.statementDay")}>
                  <Input
                    testID="account-create-statement-day"
                    value={newStatementDay()}
                    placeholder="1-31"
                    class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                    onChange={(e: { value?: string; text?: string }) =>
                      newStatementDay.set(String(e.value ?? e.text ?? ""))
                    }
                  />
                </Field>
              </View>
              <View class="flex-1 min-w-0">
                <Field label={t("accounts.credit.dueDay")}>
                  <Input
                    testID="account-create-due-day"
                    value={newDueDay()}
                    placeholder="1-31"
                    class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                    onChange={(e: { value?: string; text?: string }) =>
                      newDueDay.set(String(e.value ?? e.text ?? ""))
                    }
                  />
                </Field>
              </View>
            </View>
          </If>
          <View class="flex-row justify-end gap-2 pt-1">
            <Button
              disabled={creating()}
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center`}
              onPress={() => createDialogOpen.set(false)}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {t("transactions.deleteDialog.cancel")}
              </Text>
            </Button>
            <Button
              testID="account-create-submit"
              disabled={creating()}
              class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-primary flex-row items-center justify-center gap-1.5 disabled:opacity-50`}
              onPress={() => {
                void createAccount();
              }}
            >
              <ActionIcon name="plus" tone="onPrimary" size={13} />
              <View class="flex-row items-baseline gap-1.5">
                <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                  {t("accounts.create.add")}
                </Text>
                <If when={showShortcutHints()}>
                  <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">n</Text>
                </If>
              </View>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>

      <AppDialog
        name="account-edit"
        testID="account-edit-dialog"
        open={() => editingRow() !== null}
        onOpenChange={(next) => {
          if (!next) editingRow.set(null);
        }}
      >
        <ModalCard testID="account-edit-dialog-card" width={440} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("accounts.edit.title")}
          </Text>
          <Field label={t("accounts.create.name")} required>
            <Input
              testID="account-edit-name"
              value={editName()}
              class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
              onChange={(e: { value?: string; text?: string }) =>
                editName.set(String(e.value ?? e.text ?? ""))
              }
            />
          </Field>
          <Field label={t("accounts.create.currency")}>
            <SingleSelect
              name="account-edit-currency"
              items={currencyOptions()}
              value={editCurrency}
              disabled={editCurrencyLocked()}
              onChange={(v) => editCurrency.set(v)}
            />
            <Text class="text-[11px] text-muted-foreground leading-[16px]">
              {editCurrencyLocked()
                ? t("accounts.edit.currencyLockedHint")
                : t("accounts.edit.currencyRuleHint")}
            </Text>
          </Field>
          <If when={editingRow()?.account.type === "credit"}>
            {() => {
              const row = editingRow()!;
              const cur = () => currencyByCode(row.account.currency_code);
              const cp = creditProfile(row.account, row.balance_cents);
              if (!cp) return null;
              return (
                <View class="rounded-[8px] border border-border/75 bg-muted/40 px-3 py-2 gap-0.5">
                  <Text class="text-[11px] text-foreground tabular-nums">
                    {cp.availableCents !== null && cp.utilizationPercent !== null
                      ? t("accounts.credit.usageSummary", {
                          used: formatAmount(cp.usedCents, cur()),
                          available: formatAmount(cp.availableCents, cur()),
                          percent: cp.utilizationPercent,
                        })
                      : t("accounts.credit.usageUnset")}
                  </Text>
                  <Text class="text-[11px] text-muted-foreground tabular-nums">
                    {cp.nextStatementDate && cp.nextDueDate
                      ? t("accounts.credit.nextNodes", {
                          statement: cp.nextStatementDate,
                          due: cp.nextDueDate,
                        })
                      : t("accounts.credit.nextNodesUnset")}
                  </Text>
                </View>
              );
            }}
            <Field label={t("accounts.credit.limit")}>
              <MoneyInput
                inputTestID="account-edit-credit-limit"
                cents={editCreditLimitCents}
                symbol={currencyByCode(editCurrency())?.symbol ?? "¥"}
                minCents={0}
                onCentsChange={(c) => editCreditLimitCents.set(c)}
              />
            </Field>
            <View class="flex-row gap-3">
              <View class="flex-1">
                <Field label={t("accounts.credit.statementDay")}>
                  <Input
                    value={editStatementDay()}
                    placeholder="1-31"
                    class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                    onChange={(e: { value?: string; text?: string }) =>
                      editStatementDay.set(String(e.value ?? e.text ?? ""))
                    }
                  />
                </Field>
              </View>
              <View class="flex-1">
                <Field label={t("accounts.credit.dueDay")}>
                  <Input
                    value={editDueDay()}
                    placeholder="1-31"
                    class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                    onChange={(e: { value?: string; text?: string }) =>
                      editDueDay.set(String(e.value ?? e.text ?? ""))
                    }
                  />
                </Field>
              </View>
            </View>
          </If>
          <View class="flex-row items-center justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary hover:bg-accent items-center justify-center`}
              onPress={() => editingRow.set(null)}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {t("transactions.deleteDialog.cancel")}
              </Text>
            </Button>
            <Button
              testID="account-edit-save"
              disabled={editSaving()}
              class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-primary disabled:opacity-50 items-center justify-center`}
              onPress={() => {
                void saveEdit();
              }}
            >
              <Text class="text-[12px] font-medium text-primary-foreground">
                {t("settings.categories.form.save")}
              </Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>

      <AppDialog
        name="account-adjust"
        testID="account-adjust-dialog"
        open={() => adjustRow() !== null}
        onOpenChange={(next) => {
          if (!next) adjustRow.set(null);
        }}
      >
        <ModalCard testID="account-adjust-dialog-card" width={440} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("accounts.adjust.title")}
          </Text>
          <If when={adjustRow() !== null}>
            <View class="rounded-[10px] border border-border/75 bg-muted/40 px-3 py-2.5 flex-row items-center justify-between gap-2">
              <View class="flex-1 min-w-0 gap-0.5">
                <Text class="text-[13px] font-semibold text-foreground truncate">
                  {adjustRow()!.account.name}
                </Text>
                <Text class="text-[11px] text-muted-foreground">
                  {t("accounts.adjust.currentBalance")}
                </Text>
              </View>
              <Text class="text-[15px] font-semibold text-foreground tabular-nums shrink-0">
                {formatAmount(
                  adjustRow()!.balance_cents,
                  currencyByCode(adjustRow()!.account.currency_code),
                )}
              </Text>
            </View>
          </If>
          <Field label={t("accounts.adjust.targetBalance")} required>
            <MoneyInput
              inputTestID="account-adjust-target"
              cents={adjustTargetCents}
              symbol={currencyByCode(adjustRow()?.account.currency_code ?? "CNY")?.symbol ?? "¥"}
              allowNegative
              required
              onCentsChange={(c) => adjustTargetCents.set(c)}
            />
          </Field>
          <If when={adjustDeltaCents() !== null && adjustDeltaCents() !== 0}>
            <View
              testID="account-adjust-delta"
              class={`rounded-[8px] border px-3 py-2 gap-0.5 ${
                (adjustDeltaCents() ?? 0) > 0
                  ? "border-success/30 bg-success/10"
                  : "border-warning/30 bg-warning/10"
              }`}
            >
              <Text
                class={`text-[12px] font-medium tabular-nums ${
                  (adjustDeltaCents() ?? 0) > 0 ? "text-success" : "text-warning"
                }`}
              >
                {() => {
                  const d = adjustDeltaCents() ?? 0;
                  const cur = currencyByCode(adjustRow()?.account.currency_code ?? "CNY");
                  return d > 0
                    ? t("accounts.adjust.deltaIn", { amount: formatAmount(Math.abs(d), cur) })
                    : t("accounts.adjust.deltaOut", { amount: formatAmount(Math.abs(d), cur) });
                }}
              </Text>
              <Text class="text-[11px] text-muted-foreground">{t("accounts.adjust.hint")}</Text>
            </View>
          </If>
          <Field label={t("accounts.adjust.date")} required>
            <UnifiedPeriodPicker
              mode="date"
              name="account-adjust-date"
              inputTestID="account-adjust-date"
              value={adjustDate}
              cleanable={false}
              onChange={(v) => adjustDate.set(v)}
            />
          </Field>
          <Field label={t("accounts.adjust.noteLabel")}>
            <Input
              testID="account-adjust-note"
              value={adjustNote()}
              placeholder={t("accounts.adjust.notePlaceholder")}
              class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
              onChange={(e: { value?: string; text?: string }) =>
                adjustNote.set(String(e.value ?? e.text ?? ""))
              }
            />
          </Field>
          <View class="flex-row items-center justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary hover:bg-accent items-center justify-center`}
              onPress={() => adjustRow.set(null)}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {t("transactions.deleteDialog.cancel")}
              </Text>
            </Button>
            <Button
              testID="account-adjust-submit"
              disabled={adjusting() || adjustDeltaCents() === null || adjustDeltaCents() === 0}
              class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-primary disabled:opacity-40 items-center justify-center`}
              onPress={() => {
                void submitAdjust();
              }}
            >
              <Text class="text-[12px] font-medium text-primary-foreground">
                {t("accounts.adjust.confirm")}
              </Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>

      <AppDialog
        name="account-credit-profile"
        testID="account-profile-dialog"
        open={() => profileRow() !== null}
        onOpenChange={(next) => {
          if (!next) profileRow.set(null);
        }}
      >
        <ModalCard testID="account-profile-dialog-card" width={420} contentClass="p-5 gap-3.5">
          <View class="gap-0.5">
            <Text class="text-[15px] font-semibold text-card-foreground">
              {t("accounts.creditProfile.title")}
            </Text>
            <Text class="text-[12px] text-muted-foreground">
              {profileRow()?.account.name ?? ""}
            </Text>
          </View>
          <If when={profileRow() !== null}>
            {() => {
              const row = profileRow()!;
              const cur = () => currencyByCode(row.account.currency_code);
              const cp = creditProfile(row.account, row.balance_cents);
              if (!cp) return null;
              const pct = masked() ? 0 : Math.max(0, Math.min(100, cp.utilizationPercent ?? 0));
              const warn =
                !masked() &&
                cp.utilizationPercent !== null &&
                cp.utilizationPercent >= CREDIT_UTILIZATION_WARNING_PERCENT;
              return (
                <View class="gap-3">
                  <If
                    when={cp.limitCents != null && cp.limitCents > 0}
                    else={
                      <View class="rounded-[10px] border border-border/80 bg-muted/40 px-3.5 py-3">
                        <Text class="text-[12px] text-muted-foreground">
                          {t("accounts.credit.usageUnset")}
                        </Text>
                      </View>
                    }
                  >
                    <View class="rounded-[10px] border border-border/80 bg-background/60 p-3.5 gap-3">
                      <View class="flex-row items-stretch gap-2">
                        <View class="flex-1 min-w-0 rounded-[8px] bg-muted/40 px-2.5 py-2 gap-0.5">
                          <Text class="text-[10px] text-muted-foreground">
                            {t("accounts.credit.limit")}
                          </Text>
                          <Text class="text-[13px] font-semibold text-foreground tabular-nums">
                            {formatAmount(cp.limitCents ?? 0, cur())}
                          </Text>
                        </View>
                        <View class="flex-1 min-w-0 rounded-[8px] bg-muted/40 px-2.5 py-2 gap-0.5">
                          <Text class="text-[10px] text-muted-foreground">
                            {t("accounts.credit.usedLabel")}
                          </Text>
                          <Text
                            class={`text-[13px] font-semibold tabular-nums ${
                              warn ? "text-warning" : "text-foreground"
                            }`}
                          >
                            {formatAmount(cp.usedCents, cur())}
                          </Text>
                        </View>
                        <View class="flex-1 min-w-0 rounded-[8px] bg-muted/40 px-2.5 py-2 gap-0.5">
                          <Text class="text-[10px] text-muted-foreground">
                            {t("accounts.credit.availableLabel")}
                          </Text>
                          <Text class="text-[13px] font-semibold text-success tabular-nums">
                            {formatAmount(cp.availableCents ?? 0, cur())}
                          </Text>
                        </View>
                      </View>
                      <View class="gap-1.5">
                        <View class="flex-row items-center justify-between">
                          <Text class="text-[11px] text-muted-foreground">
                            {t("accounts.credit.usageLabel")}
                          </Text>
                          <Text
                            class={`text-[11px] font-semibold tabular-nums ${
                              warn ? "text-warning" : "text-foreground"
                            }`}
                          >
                            {masked() ? "••••" : `${cp.utilizationPercent ?? 0}%`}
                          </Text>
                        </View>
                        <View class="h-2 w-full rounded-full bg-secondary overflow-hidden">
                          <View
                            class={`h-full rounded-full ${warn ? "bg-warning" : "bg-primary"}`}
                            style={{ width: `${pct}%` }}
                          />
                        </View>
                      </View>
                    </View>
                  </If>
                  <View class="rounded-[10px] border border-border/80 bg-muted/35 px-3.5 py-2.5 gap-0.5">
                    <Text class="text-[11px] font-medium text-muted-foreground">
                      {t("accounts.credit.nextLabel")}
                    </Text>
                    <Text class="text-[12px] text-foreground tabular-nums">
                      {cp.nextStatementDate && cp.nextDueDate
                        ? t("accounts.credit.nextNodes", {
                            statement: cp.nextStatementDate,
                            due: cp.nextDueDate,
                          })
                        : t("accounts.credit.nextNodesUnset")}
                    </Text>
                  </View>
                </View>
              );
            }}
          </If>
          <View class="flex-row justify-end pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-primary items-center justify-center`}
              onPress={() => profileRow.set(null)}
            >
              <Text class="text-[12px] font-medium text-primary-foreground">
                {t("common.close")}
              </Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>

      <AppDialog
        name="account-archive-confirm"
        testID="account-archive-dialog"
        open={() => archiveTarget() !== null}
        onOpenChange={(next) => {
          if (!next) archiveTarget.set(null);
        }}
      >
        <ModalCard testID="account-archive-dialog-card" width={400} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("accounts.archiveDialog.title")}
          </Text>
          <Text class="text-[13px] text-foreground">
            {t("accounts.archiveDialog.content", { name: archiveTarget()?.account.name ?? "" })}
          </Text>
          <View class="flex-row justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center`}
              onPress={() => archiveTarget.set(null)}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {t("transactions.deleteDialog.cancel")}
              </Text>
            </Button>
            <Button
              testID="account-archive-confirm-btn"
              disabled={actionBusy()}
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-warning items-center justify-center`}
              onPress={() => {
                void confirmArchive();
              }}
            >
              <Text class="text-[12px] font-medium text-primary-foreground">
                {t("accounts.archiveDialog.positive")}
              </Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>

      <AppDialog
        name="account-delete-confirm"
        testID="account-delete-dialog"
        open={() => deleteTarget() !== null}
        onOpenChange={(next) => {
          if (!next) deleteTarget.set(null);
        }}
      >
        <ModalCard
          testID="account-delete-dialog-card"
          width={400}
          class="border-destructive/40"
          contentClass="p-5 gap-3"
        >
          <Text class="text-[15px] font-semibold text-destructive">
            {t("accounts.deleteDialog.title")}
          </Text>
          <Text class="text-[13px] text-foreground">
            {t("accounts.deleteDialog.content", { name: deleteTarget()?.account.name ?? "" })}
          </Text>
          <If when={(deleteTarget()?.balance_cents ?? 0) !== 0}>
            <Text class="text-[12px] text-warning">
              {t("accounts.deleteDialog.balanceRisk", {
                amount: formatAmount(
                  deleteTarget()?.balance_cents ?? 0,
                  currencyByCode(deleteTarget()?.account.currency_code ?? "CNY"),
                ),
              })}
            </Text>
          </If>
          <View class="flex-row justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center`}
              onPress={() => deleteTarget.set(null)}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {t("transactions.deleteDialog.cancel")}
              </Text>
            </Button>
            <Button
              testID="account-delete-confirm-btn"
              disabled={actionBusy()}
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-destructive items-center justify-center`}
              onPress={() => {
                void confirmDelete();
              }}
            >
              <Text class="text-[12px] font-medium text-destructive-foreground">
                {t("accounts.deleteDialog.positive")}
              </Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>
    </View>
  );
}
