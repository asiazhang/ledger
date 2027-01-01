import { cleanup, computed, linkedSignal, signal, Text, View } from "nsh";
import { Button, Input, type DataTableColumn } from "nsh/base";
import { LedgerAccounts, LedgerTransactions } from "../../api";
import {
  ActionIcon,
  AppDialog,
  Field,
  ModalCard,
  MoneyInput,
  ScrollableDataTable,
  SingleSelect,
  UnifiedPeriodPicker,
} from "../../components";
import { t } from "nsh/i18n";
import { formatAmount } from "../../money";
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
import { isMobileTier, touchControlHeight } from "../../state/responsive";
import {
  baseCurrency,
  currencies,
  currencyByCode,
  onLedgerEvent,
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
  const filterType = signal<string>("");
  const filterCurrency = signal<string>("");
  const archivedExpanded = signal(false);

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
  const offLedger = onLedgerEvent((ev) => {
    if (ev.event === "ledger:changed") {
      void loadBalances();
    }
  });
  cleanup(() => offLedger());

  const normalRows = computed(() => balances().filter((r) => !r.account.is_archived));
  const archivedRows = computed(() => balances().filter((r) => r.account.is_archived));

  const filteredRows = computed(() =>
    filterAccountBalances(normalRows(), {
      search: searchQuery(),
      type: filterType() === "" ? null : (filterType() as AccountType),
      currencyCode: filterCurrency() === "" ? null : filterCurrency(),
    }),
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

  const mainSummary = () => formatPerCurrencySummary(normalRows(), (code) => currencyByCode(code));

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
        toastWarning("账单日 / 还款日须为 1–31 的整数");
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
      await Promise.all([refreshReferenceKinds(["accounts"]), loadBalances()]);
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
        toastWarning("账单日 / 还款日须为 1–31 的整数");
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
      await Promise.all([refreshReferenceKinds(["accounts"]), loadBalances()]);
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
      await Promise.all([refreshReferenceKinds(["accounts"]), loadBalances()]);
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
      await Promise.all([refreshReferenceKinds(["accounts"]), loadBalances()]);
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
      await Promise.all([refreshReferenceKinds(["accounts"]), loadBalances()]);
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
      await Promise.all([refreshReferenceKinds(["accounts"]), loadBalances()]);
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
    { key: "name", title: "账户名称", width: 200, grow: 1 },
    {
      key: "type",
      title: "类型",
      width: 96,
      renderCell: (cell) => (
        <View class="flex-1 flex-row items-center">
          <View class="rounded-full border border-border bg-muted px-2 h-5 flex-row items-center shrink-0">
            <Text class="text-[11px] text-foreground whitespace-nowrap">{cell.text}</Text>
          </View>
        </View>
      ),
    },
    { key: "currency", title: "币种", width: 68 },
    {
      key: "balance",
      title: "余额",
      width: 140,
      align: "end",
      renderCell: (cell) => {
        const row = rowsProvider()[cell.row];
        const neg = (row?.balance_cents ?? 0) < 0;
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
      title: "额度使用",
      width: 96,
      align: "end",
      renderCell: (cell) => {
        const row = rowsProvider()[cell.row];
        const cp = row ? creditProfile(row.account, row.balance_cents) : null;
        if (!cp || cp.utilizationPercent === null || cp.usedCents <= 0) {
          return (
            <View class="flex-1 flex-row items-center justify-end">
              <Text class="text-[11px] text-muted-foreground">—</Text>
            </View>
          );
        }
        const warn = cp.utilizationPercent >= CREDIT_UTILIZATION_WARNING_PERCENT;
        return (
          <View class="flex-1 flex-row items-center justify-end">
            <Text
              class={`text-[11px] font-medium tabular-nums whitespace-nowrap ${
                warn ? "text-warning" : "text-muted-foreground"
              }`}
            >
              {cp.utilizationPercent}%
            </Text>
          </View>
        );
      },
    },
    {
      key: "actions",
      title: "操作",
      width: archived ? 170 : 300,
      renderCell: (cell) => {
        const row = rowsProvider()[cell.row];
        if (!row) return <View />;
        return (
          <View class="flex-1 flex-row items-center gap-1">
            <Button
              testID={`account-view-${row.account.id}`}
              class="h-6 px-1.5 rounded-[5px] hover:bg-accent items-center justify-center"
              onPress={() => goAccountTransactions(row)}
            >
              <Text class="text-[11px] text-primary whitespace-nowrap">流水</Text>
            </Button>
            <If when={row.account.type === "credit"}>
              <Button
                testID={`account-profile-${row.account.id}`}
                class="h-6 px-1.5 rounded-[5px] hover:bg-accent items-center justify-center"
                onPress={() => profileRow.set(row)}
              >
                <Text class="text-[11px] text-foreground whitespace-nowrap">档案</Text>
              </Button>
            </If>
            <If when={!archived}>
              <Button
                testID={`account-edit-${row.account.id}`}
                class="h-6 px-1.5 rounded-[5px] hover:bg-accent items-center justify-center"
                onPress={() => openEdit(row)}
              >
                <Text class="text-[11px] text-foreground whitespace-nowrap">编辑</Text>
              </Button>
              <Button
                testID={`account-adjust-${row.account.id}`}
                class="h-6 px-1.5 rounded-[5px] hover:bg-accent items-center justify-center"
                onPress={() => openAdjust(row)}
              >
                <Text class="text-[11px] text-foreground whitespace-nowrap">调整</Text>
              </Button>
              <Button
                testID={`account-archive-${row.account.id}`}
                class="h-6 px-1.5 rounded-[5px] hover:bg-accent items-center justify-center"
                onPress={() => archiveTarget.set(row)}
              >
                <Text class="text-[11px] text-warning whitespace-nowrap">归档</Text>
              </Button>
            </If>
            <If when={archived}>
              <Button
                testID={`account-restore-${row.account.id}`}
                class="h-6 px-1.5 rounded-[5px] hover:bg-accent items-center justify-center"
                onPress={() => {
                  void restoreAccount(row);
                }}
              >
                <Text class="text-[11px] text-success whitespace-nowrap">恢复</Text>
              </Button>
            </If>
            <Button
              testID={`account-delete-${row.account.id}`}
              class="h-6 px-1.5 rounded-[5px] hover:bg-destructive/12 items-center justify-center"
              onPress={() => deleteTarget.set(row)}
            >
              <Text class="text-[11px] text-destructive whitespace-nowrap">删除</Text>
            </Button>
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
      <View class="flex-1 min-h-[220px] rounded-[12px] border border-border bg-card overflow-hidden">
        <View class="px-3.5 py-2.5 border-b border-border/70 flex-row flex-wrap items-center justify-between gap-2 min-w-0">
          <View
            class={
              isMobileTier()
                ? "w-full min-w-0 gap-2"
                : "flex-row flex-wrap items-center gap-2 min-w-0"
            }
          >
            <Input
              testID="accounts-search"
              value={searchQuery()}
              placeholder={t("accounts.list.searchPlaceholder")}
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
              <View class={isMobileTier() ? "flex-1 min-w-0" : "w-[150px]"}>
                <SingleSelect
                  name="accounts-filter-currency"
                  items={filterCurrencyOptions()}
                  value={filterCurrency}
                  onChange={(v) => filterCurrency.set(v)}
                />
              </View>
            </View>
          </View>
          <View
            class={
              isMobileTier()
                ? "w-full min-w-0 flex-row items-center justify-between gap-2"
                : "flex-row items-center gap-3 shrink-0"
            }
          >
            <View class="flex-row items-center gap-2 min-w-0 flex-1">
              <If when={normalRows().length > 0}>
                <Text
                  testID="accounts-main-summary"
                  class="text-[12px] text-muted-foreground truncate"
                >
                  {mainSummary()}
                  {isMixedCurrency() ? "（多币种分列）" : ""}
                </Text>
              </If>
              <Button
                class="h-7 px-2 rounded-[5px] hover:bg-accent items-center justify-center shrink-0"
                onPress={() => navigate("reports")}
              >
                <Text class="text-[11px] text-primary whitespace-nowrap">
                  {t("accounts.list.balanceSheetLink")}
                </Text>
              </Button>
            </View>
            <Button
              testID="account-create-open"
              class="h-8 px-3 rounded-[6px] bg-primary flex-row items-center justify-center gap-1.5 shrink-0"
              onPress={() => createDialogOpen.set(true)}
            >
              <ActionIcon name="plus" tone="onPrimary" size={13} />
              <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                {t("accounts.create.add")}
              </Text>
            </Button>
          </View>
        </View>

        <If when={loadError() !== null}>
          <View class="px-3.5 py-2 bg-destructive/10 border-b border-destructive/30">
            <Text class="text-[12px] text-destructive">{loadError() ?? ""}</Text>
          </View>
        </If>

        <ScrollableDataTable
          testID="accounts-data-table"
          columns={buildColumns(filteredRows, false)}
          data={toTableData(filteredRows())}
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
              {archivedExpanded() ? "▾" : "▸"} 已归档账户（{archivedRows().length}）
            </Text>
            <Text class="text-[11px] text-muted-foreground">{archivedSummary()}</Text>
          </Button>
          <If when={archivedExpanded()}>
            <View class="h-[180px] border-t border-border/70">
              <ScrollableDataTable
                testID="accounts-archived-table"
                columns={buildColumns(archivedRows, true)}
                data={toTableData(archivedRows())}
                rowHeight={36}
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
              <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                {t("accounts.create.add")}
              </Text>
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
          <Text class="text-[15px] font-semibold text-card-foreground">编辑账户</Text>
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
          </Field>
          <If when={editingRow()?.account.type === "credit"}>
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
            调整账户余额（黑洞转账）
          </Text>
          <If when={adjustRow() !== null}>
            <Text class="text-[12px] text-muted-foreground">
              {adjustRow()!.account.name} · 当前余额{" "}
              {formatAmount(
                adjustRow()!.balance_cents,
                currencyByCode(adjustRow()!.account.currency_code),
              )}
            </Text>
          </If>
          <Field label="目标余额" required>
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
            <Text testID="account-adjust-delta" class="text-[12px] font-medium text-primary">
              {() => {
                const d = adjustDeltaCents() ?? 0;
                const cur = currencyByCode(adjustRow()?.account.currency_code ?? "CNY");
                return d > 0
                  ? t("accounts.adjust.deltaIn", { amount: formatAmount(Math.abs(d), cur) })
                  : t("accounts.adjust.deltaOut", { amount: formatAmount(Math.abs(d), cur) });
              }}
            </Text>
          </If>
          <Field label="调整日期" required>
            <UnifiedPeriodPicker
              mode="date"
              name="account-adjust-date"
              inputTestID="account-adjust-date"
              value={adjustDate}
              cleanable={false}
              onChange={(v) => adjustDate.set(v)}
            />
          </Field>
          <Field label="备注">
            <Input
              testID="account-adjust-note"
              value={adjustNote()}
              placeholder="余额核对说明（可选）"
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
              <Text class="text-[12px] font-medium text-primary-foreground">确认调整</Text>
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
        <ModalCard testID="account-profile-dialog-card" width={420} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            信用卡档案 · {profileRow()?.account.name ?? ""}
          </Text>
          <If when={profileRow() !== null}>
            {() => {
              const row = profileRow()!;
              const cur = currencyByCode(row.account.currency_code);
              const cp = creditProfile(row.account, row.balance_cents);
              if (!cp) return null;
              return (
                <View class="gap-1.5">
                  <Text class="text-[13px] text-foreground">
                    信用额度：
                    {cp.limitCents != null ? formatAmount(cp.limitCents, cur) : "未设置"}
                  </Text>
                  <Text class="text-[13px] text-foreground">
                    {cp.availableCents !== null && cp.utilizationPercent !== null
                      ? t("accounts.credit.usageSummary", {
                          used: formatAmount(cp.usedCents, cur),
                          available: formatAmount(cp.availableCents, cur),
                          percent: cp.utilizationPercent,
                        })
                      : t("accounts.credit.usageUnset")}
                  </Text>
                  <Text class="text-[13px] text-muted-foreground">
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
          </If>
          <View class="flex-row justify-end pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary items-center justify-center`}
              onPress={() => profileRow.set(null)}
            >
              <Text class="text-[12px] font-medium text-primary-foreground">关闭</Text>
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
