import { cleanup, effect, Scroll, signal, Text, View } from "nsh";
import { Button, Progress, type DataTableColumn } from "nsh/base";
import { LedgerBudget, LedgerReports } from "../../api";
import { t } from "nsh/i18n";
import { amountPrivacyEnabled, formatAmount, formatPercentValue } from "../../money";
import {
  BUDGET_PERIODS,
  type BudgetAnnualSummary,
  type BudgetInput,
  type BudgetPeriod,
  type BudgetProgress,
  type ReportDateRange,
} from "../../types";
import {
  ActionIcon,
  AppDialog,
  Field,
  ModalCard,
  MoneyInput,
  PinyinCombobox,
  SCROLL_WHEEL_LINE_HEIGHT_PX,
  ScrollableDataTable,
  scrollWheelLineHeight,
} from "../../components";
import { DashboardCard, InfoTip, SlotAlert } from "../dashboard/DashboardParts";
import { todayIsoDate } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import {
  baseCurrency,
  categories,
  categoryById,
  currencyByCode,
  onLedgerEvent,
} from "../../state/referenceStore";
import { currentRoute, navigate, replaceRoute } from "../../state/router";
import { isMobileTier } from "../../state/responsive";
import { toastError, toastSuccess, toastWarning } from "../../state/toast";
import {
  budgetActualPercent,
  budgetPeriodProgress,
  budgetProgressPercent,
  buildExpenseCategoryOptions,
  resolveEarliestBudgetYear,
} from "./budgetHelpers";

export function BudgetView() {
  const currentYear = Number(todayIsoDate().slice(0, 4));
  const parseYearQuery = (raw: string | undefined): { year: number; valid: boolean } | null => {
    if (raw === undefined) return null;
    if (!/^\d{4}$/.test(raw)) return { year: currentYear, valid: false };
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > currentYear) {
      return { year: currentYear, valid: false };
    }
    return { year: parsed, valid: true };
  };
  const initialQuery = parseYearQuery(currentRoute().query?.year);
  if (initialQuery !== null && !initialQuery.valid) {
    replaceRoute("budget");
  }
  const selectedYear = signal<number>(initialQuery?.year ?? currentYear);
  const dateRange = signal<ReportDateRange | null>(null);
  const list = signal<BudgetProgress[]>([]);
  const summary = signal<BudgetAnnualSummary | null>(null);
  const loading = signal(false);
  const loadError = signal<string | null>(null);

  const createCategoryId = signal<string | null>(null);
  const createPeriod = signal<BudgetPeriod>("monthly");
  const createAmountCents = signal<number | null>(null);
  const creating = signal(false);
  const createDialogOpen = signal(false);
  const actionTarget = signal<BudgetProgress | null>(null);

  const editTarget = signal<BudgetProgress | null>(null);
  const editPeriod = signal<BudgetPeriod>("monthly");
  const editAmountCents = signal<number | null>(null);
  const savingEdit = signal(false);

  const deleteTarget = signal<BudgetProgress | null>(null);
  const deleting = signal(false);

  const isPastYear = () => selectedYear() < currentYear;
  const earliestYear = () => resolveEarliestBudgetYear(dateRange()?.min_date, currentYear);
  const canStepPrev = () => selectedYear() > earliestYear();
  const canStepNext = () => selectedYear() < currentYear;
  const defaultCurrency = () => currencyByCode(baseCurrency());

  const loadDateRange = async () => {
    try {
      const range = (await LedgerReports.reportDateRange()) as ReportDateRange;
      dateRange.set(range);
    } catch {
      dateRange.set(null);
    }
  };

  let mounted = true;
  let requestVersion = 0;
  const refresh = async () => {
    requestVersion += 1;
    const ticket = requestVersion;
    const yearParam = isPastYear() ? selectedYear() : null;
    loading.set(true);
    try {
      const [progressRes, summaryRes] = await Promise.all([
        LedgerBudget.budgetProgress(yearParam) as Promise<BudgetProgress[]>,
        LedgerBudget.budgetAnnualSummary(yearParam) as Promise<BudgetAnnualSummary>,
      ]);
      if (!mounted || ticket !== requestVersion) return;
      list.set(progressRes);
      summary.set(summaryRes);
      loadError.set(null);
    } catch (err) {
      if (!mounted || ticket !== requestVersion) return;
      loadError.set(reportAppError(err));
    } finally {
      if (mounted && ticket === requestVersion) loading.set(false);
    }
  };

  void loadDateRange();
  effect(() => {
    selectedYear();
    const past = isPastYear();
    queueMicrotask(() => {
      if (!mounted) return;
      if (past) {
        editTarget.set(null);
        deleteTarget.set(null);
      }
      void refresh();
    });
  });

  const offLedger = onLedgerEvent((ev) => {
    if (ev.event === "ledger:changed") void refresh();
  });
  cleanup(() => {
    mounted = false;
    offLedger();
  });

  const categoryOptions = () =>
    buildExpenseCategoryOptions(categories()).map((opt) => ({
      value: opt.value,
      title: opt.label,
    }));
  const isDeletedCategory = (row: BudgetProgress) =>
    categoryById(row.budget.category_id)?.is_deleted === true;

  const displayCategoryName = (row: BudgetProgress) => {
    const cat = categoryById(row.budget.category_id);
    if (!cat) return row.category_name;
    if (cat.parent_id) {
      const parent = categoryById(cat.parent_id);
      if (parent) return `${parent.name} > ${cat.name}`;
    }
    return cat.name;
  };

  const elapsedDaysText = (row: BudgetProgress) => {
    const prog = budgetPeriodProgress(row.budget.period, todayIsoDate());
    return prog
      ? t("budget.list.elapsedDays", {
          elapsed: String(prog.elapsedDays),
          total: String(prog.totalDays),
        })
      : "";
  };

  const pastPeriodLabel = (row: BudgetProgress) =>
    row.budget.period === "monthly"
      ? t("budget.list.periodAnnualized")
      : t("budget.list.periodFullYear");

  const periodHintText = (period: BudgetPeriod) =>
    period === "yearly"
      ? t("budget.create.periodYearlyHint")
      : t("budget.create.periodMonthlyHint");

  const selectYear = (year: number) => {
    const clamped = Math.max(earliestYear(), Math.min(currentYear, year));
    if (clamped !== selectedYear()) {
      list.set([]);
      summary.set(null);
      selectedYear.set(clamped);
      replaceRoute("budget", clamped < currentYear ? { year: String(clamped) } : undefined);
    }
  };

  const createBudget = async () => {
    if (creating()) return;
    const catId = createCategoryId();
    const amt = createAmountCents();
    if (!catId || amt === null) {
      toastWarning(t("budget.message.required"));
      return;
    }
    if (amt <= 0) {
      toastWarning(t("budget.message.positive"));
      return;
    }
    const input: BudgetInput = {
      category_id: catId,
      period: createPeriod(),
      amount_cents: amt,
      start_date: todayIsoDate(),
    };
    creating.set(true);
    try {
      await LedgerBudget.createBudget(input);
      toastSuccess(t("budget.message.created"));
      createCategoryId.set(null);
      createAmountCents.set(null);
      createPeriod.set("monthly");
      createDialogOpen.set(false);
      await refresh();
    } catch (err) {
      toastError(t("budget.message.createFailed", { message: reportAppError(err) }));
    } finally {
      creating.set(false);
    }
  };

  const openEdit = (row: BudgetProgress) => {
    editTarget.set(row);
    editAmountCents.set(row.budget.amount_cents);
    editPeriod.set(row.budget.period);
  };

  const saveEdit = async () => {
    const target = editTarget();
    const amt = editAmountCents();
    if (!target || savingEdit()) return;
    if (amt === null || amt <= 0) {
      toastWarning(t("budget.message.positive"));
      return;
    }
    savingEdit.set(true);
    try {
      await LedgerBudget.updateBudget(target.budget.id, {
        amount_cents: amt,
        period: editPeriod(),
      });
      toastSuccess(t("budget.message.updated"));
      editTarget.set(null);
      await refresh();
    } catch (err) {
      toastError(t("budget.message.updateFailed", { message: reportAppError(err) }));
    } finally {
      savingEdit.set(false);
    }
  };

  const confirmDelete = async () => {
    const target = deleteTarget();
    if (!target || deleting()) return;
    deleting.set(true);
    try {
      await LedgerBudget.deleteBudget(target.budget.id);
      deleteTarget.set(null);
      toastSuccess(t("budget.message.deleted"));
      await refresh();
    } catch (err) {
      toastError(t("budget.message.deleteFailed", { message: reportAppError(err) }));
    } finally {
      deleting.set(false);
    }
  };

  const goCategoryTransactions = (row: BudgetProgress) => {
    const range = isPastYear()
      ? { from: `${selectedYear()}-01-01`, to: `${selectedYear()}-12-31` }
      : budgetPeriodProgress(row.budget.period, todayIsoDate())?.range;
    if (!range) return;
    navigate("transactions", {
      category: row.budget.category_id,
      dateFrom: range.from,
      dateTo: range.to,
      kinds: "expense,refund",
    });
  };

  const summaryRemainingCents = () => {
    const s = summary();
    return s === null ? 0 : s.annual_budget_total_cents - s.spent_cents;
  };

  const summaryPercentage = () => {
    const s = summary();
    if (!s) return 0;
    return budgetProgressPercent({
      spent_cents: s.spent_cents,
      target_cents: s.annual_budget_total_cents,
    });
  };

  const columns = (): DataTableColumn[] => {
    const cols: DataTableColumn[] = [
      {
        key: "category",
        title: t("budget.list.colCategory"),
        width: 180,
        grow: 1,
        renderCell: (cell) => {
          const row = list()[cell.row];
          if (!row) return <View />;
          return (
            <View class="flex-1 flex-row items-center gap-1.5">
              <Text class="text-[12px] text-foreground">{displayCategoryName(row)}</Text>
              <If when={isDeletedCategory(row)}>
                <View class="px-1.5 h-5 rounded-full bg-warning/15 border border-warning/30 justify-center">
                  <Text class="text-[10px] text-warning">{t("budget.list.categoryDeleted")}</Text>
                </View>
              </If>
            </View>
          );
        },
      },
      {
        key: "period",
        title: t("budget.list.colPeriod"),
        width: 140,
        renderCell: (cell) => {
          const row = list()[cell.row];
          if (!row) return <View />;
          const sub = isPastYear() ? pastPeriodLabel(row) : elapsedDaysText(row);
          return (
            <View class="flex-1 justify-center gap-0.5 py-1">
              <Text class="text-[12px] text-foreground">
                {t(`budget.period.${row.budget.period}`)}
              </Text>
              <If when={sub !== ""}>
                <Text class="text-[10px] text-muted-foreground">{sub}</Text>
              </If>
            </View>
          );
        },
      },
      {
        key: "target",
        title: t("budget.list.colAmount"),
        width: 115,
        align: "end",
        renderCell: (cell) => (
          <View class="flex-1 flex-row items-center justify-end">
            <Text class="text-[12px] tabular-nums text-foreground">{cell.text}</Text>
          </View>
        ),
      },
      {
        key: "spent",
        title: t("budget.list.colSpent"),
        width: 120,
        align: "end",
        renderCell: (cell) => {
          const row = list()[cell.row];
          if (!row) return <View />;
          return (
            <View class="flex-1 flex-row items-center justify-end">
              <Button
                testID={`budget-spent-${row.budget.id}`}
                class="px-1 py-0.5 rounded-[4px] hover:bg-accent"
                onPress={() => goCategoryTransactions(row)}
              >
                <Text class="text-[12px] tabular-nums text-primary font-medium">
                  {formatAmount(row.spent_cents, defaultCurrency())}
                </Text>
              </Button>
            </View>
          );
        },
      },
      {
        key: "progress",
        title: t("budget.list.colProgress"),
        width: 170,
        renderCell: (cell) => {
          const row = list()[cell.row];
          if (!row) return <View />;
          const barPct = amountPrivacyEnabled() ? 0 : budgetProgressPercent(row);
          return (
            <View class="flex-1 flex-row items-center gap-2">
              <Progress
                value={barPct}
                accessibilityLabel={t("budget.list.colProgress")}
                class="flex-1"
                trackClass="h-2 rounded-full bg-secondary overflow-hidden"
                indicatorClass={`h-full rounded-full ${row.over_budget ? "bg-destructive" : "bg-success"}`}
              />
              <Text
                testID={`budget-progress-percent-${row.budget.id}`}
                class={`text-[11px] tabular-nums w-[38px] text-right ${
                  row.over_budget ? "text-destructive font-medium" : "text-muted-foreground"
                }`}
              >
                {formatPercentValue(budgetActualPercent(row))}
              </Text>
            </View>
          );
        },
      },
      {
        key: "status",
        title: t("budget.list.colStatus"),
        width: 82,
        renderCell: (cell) => {
          const row = list()[cell.row];
          if (!row) return <View />;
          return (
            <View class="flex-1 flex-row items-center">
              <View
                class={`px-2 h-5 rounded-full border justify-center ${
                  row.over_budget
                    ? "bg-destructive/12 border-destructive/30"
                    : "bg-success/12 border-success/30"
                }`}
              >
                <Text
                  class={`text-[11px] ${row.over_budget ? "text-destructive" : "text-success"}`}
                >
                  {row.over_budget ? t("budget.status.over") : t("budget.status.normal")}
                </Text>
              </View>
            </View>
          );
        },
      },
    ];
    if (!isPastYear()) {
      cols.push({
        key: "actions",
        title: t("budget.list.colActions"),
        width: 120,
        renderCell: (cell) => {
          const row = list()[cell.row];
          if (!row) return <View />;
          return (
            <View class="flex-1 flex-row items-center gap-1">
              <Button
                testID={`budget-edit-${row.budget.id}`}
                class="h-6 px-2 rounded-[5px] hover:bg-accent items-center justify-center"
                onPress={() => openEdit(row)}
              >
                <Text class="text-[11px] text-primary">{t("budget.actions.edit")}</Text>
              </Button>
              <Button
                testID={`budget-delete-${row.budget.id}`}
                class="h-6 px-2 rounded-[5px] hover:bg-destructive/12 items-center justify-center"
                onPress={() => deleteTarget.set(row)}
              >
                <Text class="text-[11px] text-destructive">{t("budget.actions.delete")}</Text>
              </Button>
            </View>
          );
        },
      });
    }
    return cols;
  };

  const tableData = () =>
    list().map((row) => ({
      id: row.budget.id,
      category: "",
      period: "",
      target: formatAmount(row.target_cents, defaultCurrency()),
      spent: "",
      progress: "",
      status: "",
      actions: "",
    }));

  return (
    <Scroll
      smoothWheel
      wheelLineHeight={scrollWheelLineHeight(SCROLL_WHEEL_LINE_HEIGHT_PX)}
      class="flex-1 min-h-0"
    >
      <View testID="view-budget" class={isMobileTier() ? "gap-3 pb-6" : "gap-4 pb-6"}>
        <If
          when={
            !isMobileTier() ||
            summary() === null ||
            (summary()?.annual_budget_total_cents ?? 0) <= 0
          }
        >
          <View testID="budget-year-bar" class="flex-row items-center gap-2">
            <View class="flex-row items-center gap-2">
              <Button
                testID="budget-year-prev"
                disabled={!canStepPrev()}
                class="h-8 w-8 rounded-[6px] border border-border bg-card items-center justify-center hover:bg-accent disabled:opacity-40"
                onPress={() => selectYear(selectedYear() - 1)}
              >
                <Text class="text-[13px] text-foreground">‹</Text>
              </Button>
              <Text
                testID="budget-year-label"
                class="min-w-[82px] text-center text-[14px] font-semibold tabular-nums text-foreground"
              >
                {t("budget.review.yearLabel", { year: String(selectedYear()) })}
              </Text>
              <Button
                testID="budget-year-next"
                disabled={!canStepNext()}
                class="h-8 w-8 rounded-[6px] border border-border bg-card items-center justify-center hover:bg-accent disabled:opacity-40"
                onPress={() => selectYear(selectedYear() + 1)}
              >
                <Text class="text-[13px] text-foreground">›</Text>
              </Button>
            </View>
            <If when={isPastYear()}>
              <Button
                testID="budget-year-current"
                class="h-8 px-2.5 rounded-[6px] hover:bg-accent items-center justify-center"
                onPress={() => selectYear(currentYear)}
              >
                <Text class="text-[12px] text-primary font-medium">
                  {t("budget.review.backToCurrent")}
                </Text>
              </Button>
            </If>
          </View>
        </If>

        <If when={isPastYear()}>
          <View
            testID="budget-past-banner"
            class="rounded-[10px] border border-info/35 bg-info/10 px-3.5 py-2.5"
          >
            <Text class="text-[12px] text-info">
              {t("budget.review.pastBanner", { year: String(selectedYear()) })}
            </Text>
          </View>
        </If>

        <If when={loadError() !== null}>
          <SlotAlert
            testID="budget-error"
            message={loadError() ?? ""}
            onRetry={() => {
              void refresh();
            }}
            retryTestID="budget-retry"
          />
        </If>

        <If when={!isPastYear() && !isMobileTier()}>
          <DashboardCard
            testID="budget-create-card"
            title={
              <Text class="text-[14px] font-semibold text-card-foreground">
                {t("budget.create.title")}
              </Text>
            }
          >
            <View class="flex-row flex-wrap items-end gap-3">
              <View class="w-[220px]">
                <Field label={t("budget.create.category")}>
                  <PinyinCombobox
                    name="budget-create-category"
                    inputTestID="budget-create-category"
                    items={categoryOptions()}
                    value={createCategoryId}
                    placeholder={t("budget.create.categoryPlaceholder")}
                    cleanable
                    onChange={(v) => createCategoryId.set(v)}
                  />
                </Field>
              </View>

              <Field label={t("budget.create.period")}>
                <View class="flex-row items-center gap-1">
                  <Each of={BUDGET_PERIODS} key={(p) => p}>
                    {(p) => {
                      const period = p();
                      const active = () => createPeriod() === period;
                      return (
                        <Button
                          testID={`budget-create-period-${period}`}
                          class={`h-8 px-3 rounded-[6px] border items-center justify-center ${
                            active()
                              ? "border-primary bg-primary/12"
                              : "border-border bg-background hover:bg-accent"
                          }`}
                          onPress={() => createPeriod.set(period)}
                        >
                          <Text
                            class={`text-[12px] ${
                              active() ? "text-primary font-medium" : "text-muted-foreground"
                            }`}
                          >
                            {t(`budget.period.${period}`)}
                          </Text>
                        </Button>
                      );
                    }}
                  </Each>
                </View>
              </Field>

              <View class="w-[150px]">
                <Field label={t("budget.create.amount")}>
                  <MoneyInput
                    inputTestID="budget-create-amount"
                    cents={createAmountCents}
                    symbol={defaultCurrency()?.symbol ?? "¥"}
                    minCents={1}
                    onCentsChange={(c) => createAmountCents.set(c)}
                  />
                </Field>
              </View>

              <Button
                testID="budget-create-submit"
                disabled={creating()}
                class="h-8 px-4 rounded-[6px] bg-primary flex-row items-center justify-center gap-1.5 disabled:opacity-50"
                onPress={() => {
                  void createBudget();
                }}
              >
                <ActionIcon name="plus" tone="onPrimary" size={13} />
                <Text class="text-[12px] font-medium text-primary-foreground">
                  {t("budget.create.add")}
                </Text>
              </Button>
            </View>
            <Text testID="budget-period-hint" class="text-[12px] text-muted-foreground">
              {periodHintText(createPeriod())}
            </Text>
          </DashboardCard>
        </If>

        <If when={summary() !== null && (summary()?.annual_budget_total_cents ?? 0) > 0}>
          <If
            when={isMobileTier()}
            else={
              <DashboardCard
                testID="budget-annual-summary"
                title={
                  <Text class="text-[14px] font-semibold text-card-foreground">
                    {isPastYear()
                      ? t("budget.summary.pastTitle", { year: String(selectedYear()) })
                      : t("budget.summary.title")}
                  </Text>
                }
                extra={
                  <View
                    class={`px-2.5 h-5 rounded-full border justify-center ${
                      summary()!.over_budget
                        ? "bg-destructive/12 border-destructive/30"
                        : "bg-success/12 border-success/30"
                    }`}
                  >
                    <Text
                      class={`text-[11px] font-medium ${
                        summary()!.over_budget ? "text-destructive" : "text-success"
                      }`}
                    >
                      {summary()!.over_budget
                        ? t("budget.summary.over")
                        : t("budget.summary.normal")}
                    </Text>
                  </View>
                }
              >
                <View class="flex-row flex-wrap items-end gap-8">
                  <View class="gap-0.5">
                    <Text class="text-[12px] text-muted-foreground">
                      {t("budget.summary.annualTotal")}
                    </Text>
                    <Text
                      testID="budget-summary-total"
                      class="text-[24px] font-semibold tabular-nums text-card-foreground"
                    >
                      {formatAmount(summary()!.annual_budget_total_cents, defaultCurrency())}
                    </Text>
                  </View>
                  <View class="gap-0.5">
                    <Text class="text-[12px] text-muted-foreground">
                      {isPastYear() ? t("budget.summary.pastSpent") : t("budget.summary.spent")}
                    </Text>
                    <Text
                      testID="budget-summary-spent"
                      class="text-[20px] font-semibold tabular-nums text-card-foreground"
                    >
                      {formatAmount(summary()!.spent_cents, defaultCurrency())}
                    </Text>
                  </View>
                </View>
                <Progress
                  value={amountPrivacyEnabled() ? 0 : summaryPercentage()}
                  accessibilityLabel={t("budget.list.colProgress")}
                  class="w-full"
                  trackClass="h-2.5 w-full rounded-full bg-secondary overflow-hidden"
                  indicatorClass={`h-full rounded-full ${
                    summary()!.over_budget ? "bg-destructive" : "bg-primary"
                  }`}
                />
                <Text testID="budget-summary-remaining" class="text-[12px] text-muted-foreground">
                  {summary()!.over_budget
                    ? t("budget.summary.overBy", {
                        amount: formatAmount(Math.abs(summaryRemainingCents()), defaultCurrency()),
                      })
                    : t("budget.summary.remaining", {
                        amount: formatAmount(summaryRemainingCents(), defaultCurrency()),
                      })}
                </Text>
                <Text class="text-[12px] text-muted-foreground">
                  {isPastYear() ? t("budget.summary.pastNote") : t("budget.summary.note")}
                </Text>
              </DashboardCard>
            }
          >
            <DashboardCard
              testID="budget-annual-summary"
              class="p-3.5 gap-2"
              bodyClass="gap-1.5"
              title={
                <View class="flex-row items-center gap-1">
                  <Text class="text-[14px] font-semibold text-card-foreground">
                    {isPastYear()
                      ? t("budget.summary.pastTitle", { year: String(selectedYear()) })
                      : t("budget.summary.title")}
                  </Text>
                  <InfoTip
                    name="budget-summary-tip"
                    text={isPastYear() ? t("budget.summary.pastNote") : t("budget.summary.note")}
                    ariaLabel={t("budget.summary.title")}
                    testID="budget-summary-info"
                  />
                </View>
              }
              extra={
                <View testID="budget-year-bar" class="flex-row items-center gap-1">
                  <Button
                    testID="budget-year-prev"
                    disabled={!canStepPrev()}
                    class="h-7 w-7 rounded-[6px] border border-border bg-background items-center justify-center active:bg-accent disabled:opacity-40"
                    onPress={() => selectYear(selectedYear() - 1)}
                  >
                    <Text class="text-[12px] text-foreground">‹</Text>
                  </Button>
                  <Text
                    testID="budget-year-label"
                    class="min-w-[56px] text-center text-[12px] font-medium tabular-nums text-foreground"
                  >
                    {t("budget.review.yearLabel", { year: String(selectedYear()) })}
                  </Text>
                  <Button
                    testID="budget-year-next"
                    disabled={!canStepNext()}
                    class="h-7 w-7 rounded-[6px] border border-border bg-background items-center justify-center active:bg-accent disabled:opacity-40"
                    onPress={() => selectYear(selectedYear() + 1)}
                  >
                    <Text class="text-[12px] text-foreground">›</Text>
                  </Button>
                </View>
              }
            >
              <View class="flex-row items-baseline justify-between gap-2">
                <View class="flex-row items-baseline gap-1.5 min-w-0">
                  <Text
                    testID="budget-summary-spent"
                    class="text-[20px] font-semibold tabular-nums text-card-foreground"
                  >
                    {formatAmount(summary()!.spent_cents, defaultCurrency())}
                  </Text>
                  <Text
                    testID="budget-summary-total"
                    class="text-[12px] tabular-nums text-muted-foreground"
                  >
                    / {formatAmount(summary()!.annual_budget_total_cents, defaultCurrency())}
                  </Text>
                </View>
                <View
                  class={`px-2 h-5 rounded-full border justify-center shrink-0 ${
                    summary()!.over_budget
                      ? "bg-destructive/12 border-destructive/30"
                      : "bg-success/12 border-success/30"
                  }`}
                >
                  <Text
                    class={`text-[11px] font-medium ${
                      summary()!.over_budget ? "text-destructive" : "text-success"
                    }`}
                  >
                    {summary()!.over_budget ? t("budget.summary.over") : t("budget.summary.normal")}
                  </Text>
                </View>
              </View>
              <Progress
                value={amountPrivacyEnabled() ? 0 : summaryPercentage()}
                accessibilityLabel={t("budget.list.colProgress")}
                class="w-full"
                trackClass="h-2 w-full rounded-full bg-secondary overflow-hidden"
                indicatorClass={`h-full rounded-full ${
                  summary()!.over_budget ? "bg-destructive" : "bg-primary"
                }`}
              />
              <View class="flex-row items-center justify-between gap-2">
                <Text testID="budget-summary-remaining" class="text-[11px] text-muted-foreground">
                  {summary()!.over_budget
                    ? t("budget.summary.overBy", {
                        amount: formatAmount(Math.abs(summaryRemainingCents()), defaultCurrency()),
                      })
                    : t("budget.summary.remaining", {
                        amount: formatAmount(summaryRemainingCents(), defaultCurrency()),
                      })}
                </Text>
                <If when={isPastYear()}>
                  <Button
                    testID="budget-year-current"
                    class="h-6 px-2 rounded-[5px] active:bg-accent items-center justify-center"
                    onPress={() => selectYear(currentYear)}
                  >
                    <Text class="text-[11px] text-primary font-medium">
                      {t("budget.review.backToCurrent")}
                    </Text>
                  </Button>
                </If>
              </View>
            </DashboardCard>
          </If>
        </If>

        <DashboardCard
          testID="budget-list-card"
          class={isMobileTier() ? "p-3.5 gap-2" : undefined}
          bodyClass={isMobileTier() ? "gap-0" : undefined}
          title={
            <View class="flex-row items-center gap-1.5">
              <Text class="text-[14px] font-semibold text-card-foreground">
                {t("budget.list.title")}
              </Text>
              <InfoTip
                name="budget-spent-tip"
                text={isPastYear() ? t("budget.list.spentTipPast") : t("budget.list.spentTip")}
                ariaLabel={t("budget.list.spentTipAria")}
                testID="budget-spent-info"
              />
            </View>
          }
          extra={
            <If when={isMobileTier() && !isPastYear()}>
              <Button
                testID="budget-mobile-create-open"
                class="h-7 px-2.5 rounded-[6px] bg-primary flex-row items-center justify-center gap-1"
                onPress={() => createDialogOpen.set(true)}
              >
                <ActionIcon name="plus" tone="onPrimary" size={12} />
                <Text class="text-[12px] font-medium text-primary-foreground">
                  {t("budget.create.add")}
                </Text>
              </Button>
            </If>
          }
        >
          <If
            when={isMobileTier()}
            else={
              <ScrollableDataTable
                testID="budget-data-table"
                columns={columns()}
                data={tableData()}
                rowHeight={42}
                headerHeight={32}
                stripe
                loading={loading()}
                class="w-full"
                style={{ height: Math.max(180, Math.min(520, list().length * 42 + 38)) }}
                classes={{
                  header: "bg-muted/60 border-b border-border/80",
                  headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                  row: "border-b border-border/40",
                  rowOdd: "bg-muted/25",
                  rowHover: "bg-accent/50",
                  cell: "text-[12px] text-foreground px-2.5",
                }}
                empty={
                  <View testID="budget-empty-guide" class="py-10 items-center">
                    <Text class="text-[12px] text-muted-foreground">
                      {isPastYear() ? t("budget.list.emptyGuidePast") : t("budget.list.emptyGuide")}
                    </Text>
                  </View>
                }
              />
            }
          >
            <If
              when={list().length > 0}
              else={
                <View testID="budget-empty-guide" class="py-8 items-center">
                  <Text class="text-[12px] text-muted-foreground">
                    {loading()
                      ? t("common.startup.loading")
                      : isPastYear()
                        ? t("budget.list.emptyGuidePast")
                        : t("budget.list.emptyGuide")}
                  </Text>
                </View>
              }
            >
              <View testID="budget-mobile-list" class="border-t border-border/60">
                <Each of={list()} key={(row) => row.budget.id}>
                  {(row) => {
                    const barPct = () =>
                      amountPrivacyEnabled() ? 0 : budgetProgressPercent(row());
                    return (
                      <Button
                        testID={`budget-mobile-card-${row().budget.id}`}
                        class="w-full py-2.5 px-0.5 border-b border-border/50 flex-col items-stretch justify-center gap-1.5 active:bg-accent/50"
                        onPress={() => actionTarget.set(row())}
                      >
                        <View class="flex-row items-center justify-between gap-2 min-w-0">
                          <View class="flex-row items-center gap-1.5 min-w-0 flex-1">
                            <Text class="text-[13px] font-medium text-foreground truncate">
                              {displayCategoryName(row())}
                            </Text>
                            <If when={row().budget.period === "yearly"}>
                              <Text class="text-[10px] text-muted-foreground shrink-0">
                                {t("budget.period.yearly")}
                              </Text>
                            </If>
                            <If when={isDeletedCategory(row())}>
                              <Text class="text-[10px] text-warning shrink-0">
                                {t("budget.list.categoryDeleted")}
                              </Text>
                            </If>
                            <If when={row().over_budget}>
                              <Text class="text-[10px] font-medium text-destructive shrink-0">
                                {t("budget.status.over")}
                              </Text>
                            </If>
                          </View>
                          <View class="flex-row items-baseline gap-1 shrink-0">
                            <Text
                              class={`text-[12px] font-medium tabular-nums ${
                                row().over_budget ? "text-destructive" : "text-foreground"
                              }`}
                            >
                              {formatAmount(row().spent_cents, defaultCurrency())}
                            </Text>
                            <Text class="text-[11px] text-muted-foreground tabular-nums">
                              / {formatAmount(row().target_cents, defaultCurrency())}
                            </Text>
                          </View>
                        </View>

                        <View class="flex-row items-center gap-2 min-w-0">
                          <Progress
                            value={barPct()}
                            accessibilityLabel={t("budget.list.colProgress")}
                            class="flex-1 min-w-0"
                            trackClass="h-1.5 rounded-full bg-secondary overflow-hidden"
                            indicatorClass={`h-full rounded-full ${
                              row().over_budget ? "bg-destructive" : "bg-success"
                            }`}
                          />
                          <Text
                            testID={`budget-progress-percent-${row().budget.id}`}
                            class={`text-[11px] tabular-nums w-[36px] text-right shrink-0 ${
                              row().over_budget
                                ? "text-destructive font-medium"
                                : "text-muted-foreground"
                            }`}
                          >
                            {formatPercentValue(budgetActualPercent(row()))}
                          </Text>
                        </View>
                      </Button>
                    );
                  }}
                </Each>
              </View>
            </If>
          </If>
        </DashboardCard>

        <AppDialog
          name="budget-create"
          testID="budget-create-dialog"
          open={() => createDialogOpen()}
          onOpenChange={(next) => {
            if (!next && !creating()) createDialogOpen.set(false);
          }}
        >
          <ModalCard testID="budget-create-dialog-card" width={420} contentClass="p-5 gap-3">
            <Text class="text-[15px] font-semibold text-card-foreground">
              {t("budget.create.title")}
            </Text>
            <View class="gap-3">
              <Field label={t("budget.create.category")} required>
                <PinyinCombobox
                  name="budget-create-category-mobile"
                  inputTestID="budget-create-category"
                  items={categoryOptions()}
                  value={createCategoryId}
                  placeholder={t("budget.create.categoryPlaceholder")}
                  cleanable
                  onChange={(v) => createCategoryId.set(v)}
                />
              </Field>
              <Field label={t("budget.create.period")}>
                <View class="flex-row items-center gap-1.5">
                  <Each of={BUDGET_PERIODS} key={(p) => p}>
                    {(p) => {
                      const period = p();
                      const active = () => createPeriod() === period;
                      return (
                        <Button
                          testID={`budget-create-period-${period}`}
                          class={`h-8 px-3 rounded-[6px] border items-center justify-center ${
                            active()
                              ? "border-primary bg-primary/12"
                              : "border-border bg-background hover:bg-accent"
                          }`}
                          onPress={() => createPeriod.set(period)}
                        >
                          <Text
                            class={`text-[12px] ${
                              active() ? "text-primary font-medium" : "text-muted-foreground"
                            }`}
                          >
                            {t(`budget.period.${period}`)}
                          </Text>
                        </Button>
                      );
                    }}
                  </Each>
                </View>
              </Field>
              <Text class="text-[12px] text-muted-foreground">
                {periodHintText(createPeriod())}
              </Text>
              <Field label={t("budget.create.amount")} required>
                <MoneyInput
                  inputTestID="budget-create-amount"
                  cents={createAmountCents}
                  symbol={defaultCurrency()?.symbol ?? "¥"}
                  minCents={1}
                  onCentsChange={(c) => createAmountCents.set(c)}
                />
              </Field>
            </View>
            <View class="flex-row items-center justify-end gap-2 pt-1">
              <Button
                disabled={creating()}
                class="h-8 px-3 rounded-[6px] border border-border bg-secondary items-center justify-center"
                onPress={() => createDialogOpen.set(false)}
              >
                <Text class="text-[12px] text-secondary-foreground">{t("budget.edit.cancel")}</Text>
              </Button>
              <Button
                testID="budget-create-submit"
                disabled={creating()}
                class="h-8 px-4 rounded-[6px] bg-primary items-center justify-center disabled:opacity-50"
                onPress={() => {
                  void createBudget();
                }}
              >
                <Text class="text-[12px] font-medium text-primary-foreground">
                  {t("budget.create.add")}
                </Text>
              </Button>
            </View>
          </ModalCard>
        </AppDialog>

        <AppDialog
          name="budget-row-actions"
          testID="budget-row-actions-dialog"
          open={() => actionTarget() !== null}
          onOpenChange={(next) => {
            if (!next) actionTarget.set(null);
          }}
        >
          <ModalCard testID="budget-row-actions-card" width={360} contentClass="p-4 gap-3">
            <If when={actionTarget() !== null}>
              <View class="gap-1">
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="text-[15px] font-semibold text-card-foreground truncate flex-1">
                    {displayCategoryName(actionTarget()!)}
                  </Text>
                  <View
                    class={`px-2 h-5 rounded-full border justify-center shrink-0 ${
                      actionTarget()!.over_budget
                        ? "bg-destructive/12 border-destructive/30"
                        : "bg-success/12 border-success/30"
                    }`}
                  >
                    <Text
                      class={`text-[11px] ${
                        actionTarget()!.over_budget ? "text-destructive" : "text-success"
                      }`}
                    >
                      {actionTarget()!.over_budget
                        ? t("budget.status.over")
                        : t("budget.status.normal")}
                    </Text>
                  </View>
                </View>
                <Text class="text-[12px] text-muted-foreground tabular-nums">
                  {(() => {
                    const row = actionTarget()!;
                    const sub = isPastYear() ? pastPeriodLabel(row) : elapsedDaysText(row);
                    const period = t(`budget.period.${row.budget.period}`);
                    const amounts = t("budget.list.spentOfBudget", {
                      spent: formatAmount(row.spent_cents, defaultCurrency()),
                      total: formatAmount(row.target_cents, defaultCurrency()),
                    });
                    return sub ? `${period} · ${sub} · ${amounts}` : `${period} · ${amounts}`;
                  })()}
                </Text>
              </View>
              <View class="gap-1.5 pt-1 border-t border-border/60">
                <Button
                  testID={`budget-spent-${actionTarget()!.budget.id}`}
                  class="h-10 w-full px-3 rounded-[8px] border border-border bg-card active:bg-accent items-center justify-center"
                  onPress={() => {
                    const row = actionTarget()!;
                    actionTarget.set(null);
                    goCategoryTransactions(row);
                  }}
                >
                  <Text class="text-[13px] font-medium text-primary">
                    {t("budget.list.colSpent")}
                  </Text>
                </Button>
                <If when={!isPastYear()}>
                  <Button
                    testID={`budget-edit-${actionTarget()!.budget.id}`}
                    class="h-10 w-full px-3 rounded-[8px] border border-border bg-card active:bg-accent items-center justify-center"
                    onPress={() => {
                      const row = actionTarget()!;
                      actionTarget.set(null);
                      openEdit(row);
                    }}
                  >
                    <Text class="text-[13px] text-foreground">{t("budget.actions.edit")}</Text>
                  </Button>
                  <Button
                    testID={`budget-delete-${actionTarget()!.budget.id}`}
                    class="h-10 w-full px-3 rounded-[8px] border border-destructive/30 bg-destructive/10 active:bg-destructive/15 items-center justify-center"
                    onPress={() => {
                      const row = actionTarget()!;
                      actionTarget.set(null);
                      deleteTarget.set(row);
                    }}
                  >
                    <Text class="text-[13px] font-medium text-destructive">
                      {t("budget.actions.delete")}
                    </Text>
                  </Button>
                </If>
                <Button
                  class="h-10 w-full px-3 rounded-[8px] bg-secondary active:bg-accent items-center justify-center"
                  onPress={() => actionTarget.set(null)}
                >
                  <Text class="text-[13px] text-secondary-foreground">
                    {t("budget.edit.cancel")}
                  </Text>
                </Button>
              </View>
            </If>
          </ModalCard>
        </AppDialog>

        <AppDialog
          name="budget-edit"
          testID="budget-edit-dialog"
          open={() => editTarget() !== null}
          onOpenChange={(next) => {
            if (!next && !savingEdit()) editTarget.set(null);
          }}
        >
          <ModalCard testID="budget-edit-dialog-card" width={420} contentClass="p-5 gap-3">
            <Text class="text-[15px] font-semibold text-card-foreground">
              {t("budget.edit.title")}
            </Text>
            <If when={editTarget() !== null}>
              <View class="gap-3">
                <Field label={t("budget.edit.category")}>
                  <View class="flex-row items-center gap-2">
                    <Text class="text-[13px] text-foreground">
                      {displayCategoryName(editTarget()!)}
                    </Text>
                    <If when={isDeletedCategory(editTarget()!)}>
                      <View class="px-1.5 h-5 rounded-full bg-warning/15 border border-warning/30 justify-center">
                        <Text class="text-[10px] text-warning">
                          {t("budget.list.categoryDeleted")}
                        </Text>
                      </View>
                    </If>
                  </View>
                </Field>
                <If when={isDeletedCategory(editTarget()!)}>
                  <Text
                    testID="budget-edit-category-deleted-hint"
                    class="text-[12px] text-muted-foreground"
                  >
                    {t("budget.edit.categoryDeletedHint")}
                  </Text>
                </If>
                <Field label={t("budget.edit.period")}>
                  <View class="flex-row items-center gap-1.5">
                    <Each of={BUDGET_PERIODS} key={(p) => p}>
                      {(p) => {
                        const period = p();
                        const active = () => editPeriod() === period;
                        return (
                          <Button
                            testID={`budget-edit-period-${period}`}
                            class={`h-8 px-3 rounded-[6px] border items-center justify-center ${
                              active()
                                ? "border-primary bg-primary/12"
                                : "border-border bg-background hover:bg-accent"
                            }`}
                            onPress={() => editPeriod.set(period)}
                          >
                            <Text
                              class={`text-[12px] ${
                                active() ? "text-primary font-medium" : "text-muted-foreground"
                              }`}
                            >
                              {t(`budget.period.${period}`)}
                            </Text>
                          </Button>
                        );
                      }}
                    </Each>
                  </View>
                </Field>
                <Text testID="budget-period-hint-edit" class="text-[12px] text-muted-foreground">
                  {periodHintText(editPeriod())}
                </Text>
                <If when={editPeriod() !== editTarget()!.budget.period}>
                  <Text
                    testID="budget-edit-period-change-hint"
                    class="text-[12px] text-muted-foreground"
                  >
                    {t("budget.edit.periodChangeHint")}
                  </Text>
                </If>
                <Field label={t("budget.edit.amount")} required>
                  <MoneyInput
                    inputTestID="budget-edit-amount"
                    cents={editAmountCents}
                    symbol={defaultCurrency()?.symbol ?? "¥"}
                    minCents={1}
                    onCentsChange={(c) => editAmountCents.set(c)}
                  />
                </Field>
              </View>
            </If>
            <View class="flex-row items-center justify-end gap-2 pt-1">
              <Button
                disabled={savingEdit()}
                class="h-8 px-3 rounded-[6px] border border-border bg-secondary items-center justify-center"
                onPress={() => editTarget.set(null)}
              >
                <Text class="text-[12px] text-secondary-foreground">{t("budget.edit.cancel")}</Text>
              </Button>
              <Button
                testID="budget-edit-save"
                disabled={savingEdit()}
                class="h-8 px-4 rounded-[6px] bg-primary items-center justify-center"
                onPress={() => {
                  void saveEdit();
                }}
              >
                <Text class="text-[12px] font-medium text-primary-foreground">
                  {t("budget.edit.save")}
                </Text>
              </Button>
            </View>
          </ModalCard>
        </AppDialog>

        <AppDialog
          name="budget-delete"
          testID="budget-delete-dialog"
          open={() => deleteTarget() !== null}
          onOpenChange={(next) => {
            if (!next && !deleting()) deleteTarget.set(null);
          }}
        >
          <ModalCard testID="budget-delete-dialog-card" width={380} contentClass="p-5 gap-3">
            <Text class="text-[15px] font-semibold text-card-foreground">
              {t("budget.actions.delete")}
            </Text>
            <Text class="text-[12px] text-muted-foreground">
              {t("budget.actions.confirmDelete")}
            </Text>
            <View class="flex-row items-center justify-end gap-2 pt-1">
              <Button
                disabled={deleting()}
                class="h-8 px-3 rounded-[6px] border border-border bg-secondary items-center justify-center"
                onPress={() => deleteTarget.set(null)}
              >
                <Text class="text-[12px] text-secondary-foreground">{t("budget.edit.cancel")}</Text>
              </Button>
              <Button
                testID="budget-delete-confirm"
                disabled={deleting()}
                class="h-8 px-4 rounded-[6px] bg-destructive items-center justify-center"
                onPress={() => {
                  void confirmDelete();
                }}
              >
                <Text class="text-[12px] font-medium text-destructive-foreground">
                  {t("budget.actions.delete")}
                </Text>
              </Button>
            </View>
          </ModalCard>
        </AppDialog>
      </View>
    </Scroll>
  );
}
