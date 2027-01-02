import { cleanup, computed, effect, signal, Text, View } from "nsh";
import { Button, Progress, Tree, type DataTableSort, type TreeEntry } from "nsh/base";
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
  AppPopover,
  Field,
  ModalCard,
  MoneyInput,
  PinyinCombobox,
  compareNullableNumber,
  compareNullableText,
  nextTableSort,
  sortRows,
} from "../../components";
import { DashboardCard, InfoTip, SlotAlert } from "../dashboard/DashboardParts";
import { activeBookId, onBookReset, onBookSwitched } from "../../state/bookStore";
import { todayIsoDate } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { onGateLeaveReady } from "../../state/encryptionGate";
import {
  baseCurrency,
  categories,
  categoryById,
  currencyByCode,
  subscribeLedgerChanged,
} from "../../state/referenceStore";
import { currentRoute, navigate, replaceRoute } from "../../state/router";
import { isMobileTier, showShortcutHints, touchControlHeight } from "../../state/responsive";
import { bindViewShortcuts, GUIDE_SHORTCUT } from "../../state/shortcuts";
import { toastError, toastSuccess, toastWarning } from "../../state/toast";
import { BudgetGuideModal } from "./BudgetGuideModal";
import {
  budgetActualPercent,
  budgetPeriodProgress,
  budgetProgressPercent,
  buildBudgetFlatTreeModel,
  buildBudgetTreeModel,
  buildExpenseCategoryOptions,
  resolveBranchPeriodConstraint,
  resolveBudgetPathName,
  resolveEarliestBudgetYear,
  toBudgetDisplayRow,
  type BudgetDisplayRow,
} from "./budgetHelpers";

interface BudgetSnapshot {
  bookId: string | null;
  year: number;
  list: BudgetProgress[];
  summary: BudgetAnnualSummary;
}

let cachedBudgetSnapshot: BudgetSnapshot | null = null;

function resetBudgetSnapshot(): void {
  cachedBudgetSnapshot = null;
}

onBookReset(resetBudgetSnapshot);
onBookSwitched(resetBudgetSnapshot);
onGateLeaveReady(resetBudgetSnapshot);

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
  const initialYear = initialQuery?.year ?? currentYear;
  const currentBookId = activeBookId();
  const initialSnapshot =
    cachedBudgetSnapshot !== null &&
    cachedBudgetSnapshot.bookId === currentBookId &&
    cachedBudgetSnapshot.year === initialYear
      ? cachedBudgetSnapshot
      : null;
  const selectedYear = signal<number>(initialYear);
  const loadedYear = signal<number>(initialYear);
  const dateRange = signal<ReportDateRange | null>(null);
  const list = signal<BudgetProgress[]>(initialSnapshot?.list ?? []);
  const summary = signal<BudgetAnnualSummary | null>(initialSnapshot?.summary ?? null);
  const tableSort = signal<DataTableSort | null>(null);
  const loading = signal(false);
  const loadError = signal<string | null>(null);

  const createCategoryId = signal<string | null>(null);
  const createPeriod = signal<BudgetPeriod>("monthly");
  const createAmountCents = signal<number | null>(null);
  const creating = signal(false);
  const createDialogOpen = signal(false);
  const guideOpen = signal(false);
  const actionTarget = signal<BudgetProgress | null>(null);

  const editTarget = signal<BudgetProgress | null>(null);
  const editPeriod = signal<BudgetPeriod>("monthly");
  const editAmountCents = signal<number | null>(null);
  const savingEdit = signal(false);

  const deleteTarget = signal<BudgetProgress | null>(null);
  const deleting = signal(false);
  const openMenuBudgetId = signal<string | null>(null);
  const collapsedParentIds = signal<ReadonlySet<string>>(new Set());

  const toggleBranch = (parentId: string) => {
    const next = new Set(collapsedParentIds());
    if (next.has(parentId)) next.delete(parentId);
    else next.add(parentId);
    collapsedParentIds.set(next);
  };

  const isPastYear = () => selectedYear() < currentYear;
  const isLoadedPastYear = () => loadedYear() < currentYear;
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
    const requestedYear = selectedYear();
    const yearParam = requestedYear < currentYear ? requestedYear : null;
    loading.set(true);
    try {
      const [progressRes, summaryRes] = await Promise.all([
        LedgerBudget.budgetProgress(yearParam) as Promise<BudgetProgress[]>,
        LedgerBudget.budgetAnnualSummary(yearParam) as Promise<BudgetAnnualSummary>,
      ]);
      if (!mounted || ticket !== requestVersion) return;
      list.set(progressRes);
      summary.set(summaryRes);
      loadedYear.set(requestedYear);
      loadError.set(null);
      if (requestedYear === currentYear) {
        cachedBudgetSnapshot = {
          bookId: activeBookId(),
          year: requestedYear,
          list: progressRes,
          summary: summaryRes,
        };
      }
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

  const ledgerSub = subscribeLedgerChanged(
    () => {
      void refresh();
    },
    { scopes: ["budgets", "transactions", "categories", "currencies", "settings"] },
  );
  const refreshAfterWrite = () => {
    ledgerSub.markRefreshed();
    return refresh();
  };
  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
  });

  const budgetedCategoryIds = () => new Set(list().map((row) => row.budget.category_id));
  const categoryOptions = () =>
    buildExpenseCategoryOptions(
      categories(),
      budgetedCategoryIds(),
      t("budget.create.alreadyBudgeted"),
    );
  const isDeletedCategory = (row: BudgetProgress) =>
    categoryById(row.budget.category_id)?.is_deleted === true;

  const resolveCategoryName = (categoryId: string) => categoryById(categoryId)?.name;

  const displayCategoryName = (row: BudgetProgress) =>
    resolveBudgetPathName(row, resolveCategoryName);

  const createBranchConstraint = () => {
    const catId = createCategoryId();
    return catId ? resolveBranchPeriodConstraint(catId, categories(), list()) : null;
  };

  const editBranchConstraint = () => {
    const target = editTarget();
    return target
      ? resolveBranchPeriodConstraint(
          target.budget.category_id,
          categories(),
          list(),
          target.budget.id,
        )
      : null;
  };

  const elapsedDaysText = (period: BudgetPeriod) => {
    const prog = budgetPeriodProgress(period, todayIsoDate());
    return prog
      ? t("budget.list.elapsedDays", {
          elapsed: String(prog.elapsedDays),
          total: String(prog.totalDays),
        })
      : "";
  };

  const pastPeriodLabel = (period: BudgetPeriod) =>
    period === "monthly" ? t("budget.list.periodAnnualized") : t("budget.list.periodFullYear");

  const periodHintText = (period: BudgetPeriod) =>
    period === "yearly"
      ? t("budget.create.periodYearlyHint")
      : t("budget.create.periodMonthlyHint");

  const selectYear = (year: number) => {
    const clamped = Math.max(earliestYear(), Math.min(currentYear, year));
    if (clamped !== selectedYear()) {
      selectedYear.set(clamped);
      replaceRoute("budget", clamped < currentYear ? { year: String(clamped) } : undefined);
    }
  };

  const unbindShortcuts = bindViewShortcuts(
    {
      ",": () => selectYear(selectedYear() - 1),
      ".": () => selectYear(selectedYear() + 1),
      n: () => {
        if (isPastYear()) return;
        createDialogOpen.set(true);
      },
      [GUIDE_SHORTCUT]: () => guideOpen.set(true),
      escape: () => {
        if (!isPastYear()) return;
        selectYear(currentYear);
      },
    },
    { view: "budget" },
  );
  cleanup(() => {
    unbindShortcuts();
  });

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
      await refreshAfterWrite();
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
      await refreshAfterWrite();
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
      await refreshAfterWrite();
    } catch (err) {
      toastError(t("budget.message.deleteFailed", { message: reportAppError(err) }));
    } finally {
      deleting.set(false);
    }
  };

  const goCategoryTransactions = (row: BudgetProgress) => {
    const range = isLoadedPastYear()
      ? { from: `${loadedYear()}-01-01`, to: `${loadedYear()}-12-31` }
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

  const budgetSortComparators = {
    category: (a: BudgetProgress, b: BudgetProgress, dir: number) =>
      compareNullableText(displayCategoryName(a), displayCategoryName(b), dir),
    period: (a: BudgetProgress, b: BudgetProgress, dir: number) =>
      compareNullableText(a.budget.period, b.budget.period, dir),
    target: (a: BudgetProgress, b: BudgetProgress, dir: number) =>
      compareNullableNumber(a.target_cents, b.target_cents, dir),
    spent: (a: BudgetProgress, b: BudgetProgress, dir: number) =>
      compareNullableNumber(a.spent_cents, b.spent_cents, dir),
    remaining: (a: BudgetProgress, b: BudgetProgress, dir: number) =>
      compareNullableNumber(a.target_cents - a.spent_cents, b.target_cents - b.spent_cents, dir),
    progress: (a: BudgetProgress, b: BudgetProgress, dir: number) =>
      compareNullableNumber(budgetActualPercent(a), budgetActualPercent(b), dir),
  };

  const isTreeMode = () => {
    const sort = tableSort();
    return sort === null || sort.key === "category";
  };

  const desktopTreeModel = computed(() => {
    if (isTreeMode()) {
      const sort = tableSort();
      const sortDir: 1 | -1 = sort?.key === "category" && sort.direction === "descending" ? -1 : 1;
      return buildBudgetTreeModel(list(), {
        sortDir,
        resolveCategoryName,
      });
    }
    const flat = sortRows(list(), tableSort(), budgetSortComparators).map((row) =>
      toBudgetDisplayRow(row, { displayName: displayCategoryName(row) }),
    );
    return buildBudgetFlatTreeModel(flat);
  });

  const mobileTreeModel = computed(() =>
    buildBudgetTreeModel(list(), {
      sortDir: 1,
      resolveCategoryName,
    }),
  );

  const expandedIdsFor = (model: { folderParentById: Map<string, string> }) => {
    const collapsed = collapsedParentIds();
    const out: string[] = [];
    for (const [treeId, parentId] of model.folderParentById) {
      if (!collapsed.has(parentId)) out.push(treeId);
    }
    return out;
  };

  const handleExpandedChange = (
    model: { folderParentById: Map<string, string> },
    nextExpanded: string[],
  ) => {
    const expandedSet = new Set(nextExpanded);
    const next = new Set(collapsedParentIds());
    for (const [treeId, parentId] of model.folderParentById) {
      if (expandedSet.has(treeId)) next.delete(parentId);
      else next.add(parentId);
    }
    collapsedParentIds.set(next);
  };

  const desktopColumns = () => [
    {
      key: "category",
      title: t("budget.list.colCategory"),
      widthClass: "flex-1 min-w-[200px]",
      align: "start" as const,
      defaultDir: "ascending" as const,
    },
    {
      key: "period",
      title: t("budget.list.colPeriod"),
      widthClass: "w-[120px] shrink-0",
      align: "start" as const,
      defaultDir: "ascending" as const,
    },
    {
      key: "target",
      title: t("budget.list.colAmount"),
      widthClass: "w-[100px] shrink-0",
      align: "end" as const,
      defaultDir: "descending" as const,
    },
    {
      key: "spent",
      title: t("budget.list.colSpent"),
      widthClass: "w-[100px] shrink-0",
      align: "end" as const,
      defaultDir: "descending" as const,
    },
    {
      key: "remaining",
      title: t("budget.list.colRemaining"),
      widthClass: "w-[100px] shrink-0",
      align: "end" as const,
      defaultDir: "descending" as const,
    },
    {
      key: "progress",
      title: t("budget.list.colProgress"),
      widthClass: "w-[164px] shrink-0 pl-3",
      align: "start" as const,
      defaultDir: "descending" as const,
    },
    {
      key: "actions",
      title: t("budget.list.colActions"),
      widthClass: "w-[132px] shrink-0",
      align: "end" as const,
      defaultDir: null,
    },
  ];

  const renderDesktopTreeItem = (entry: TreeEntry) => {
    const fallback = desktopTreeModel().metaById.get(entry.id);
    if (!fallback) return <View />;
    const cur = () => desktopTreeModel().metaById.get(entry.id) ?? fallback;
    const masked = () => amountPrivacyEnabled();
    const isBudget = () => cur().kind === "budget";
    const isSummary = () => cur().kind === "parent_summary";
    const isPool = () => cur().kind === "unallocated_pool";
    const asBudget = () => {
      const v = cur();
      return v.kind === "budget" ? v : null;
    };
    const isChildRow = () => {
      const v = cur();
      return (v.kind === "budget" && v.isChild) || v.kind === "unallocated_pool";
    };
    const isLastChild = () => {
      const v = cur();
      return v.kind !== "parent_summary" && v.isLastChild;
    };
    const isParentGroup = () => {
      const v = cur();
      return v.kind === "parent_summary" || (v.kind === "budget" && v.isTreeParent);
    };
    const barPct = () =>
      masked()
        ? 0
        : budgetProgressPercent({
            spent_cents: cur().spentCents,
            target_cents: cur().targetCents,
          });
    const actualPct = () =>
      budgetActualPercent({
        spent_cents: cur().spentCents,
        target_cents: cur().targetCents,
      });
    const leftCents = () => cur().targetCents - cur().spentCents;
    const periodSub = () =>
      isLoadedPastYear() ? pastPeriodLabel(cur().period) : elapsedDaysText(cur().period);
    const isMonthly = () => cur().period === "monthly";
    const renderDesktopBranchRail = () => (
      <View class="w-[32px] shrink-0 pl-[9px] items-stretch">
        <View class="h-[25px] flex-row items-end">
          <View class="w-[1px] h-full bg-border" />
          <View class="w-[18px] h-[1px] bg-border" />
        </View>
        <If when={!isLastChild()}>
          <View class="w-[1px] flex-1 bg-border" />
        </If>
      </View>
    );
    return (
      <View
        class={`min-h-[50px] flex-row items-stretch px-3.5 ${
          isParentGroup()
            ? "bg-muted/20 border-b border-border/35"
            : isChildRow()
              ? isLastChild()
                ? "border-b border-border/60"
                : ""
              : "border-b border-border/50"
        }`}
      >
        <If when={isTreeMode() && isChildRow()}>{renderDesktopBranchRail()}</If>
        <View
          class={`flex-1 min-w-0 flex-row items-center gap-3 py-1.5 ${
            isTreeMode() && isChildRow() && !isLastChild() ? "border-b border-border/30" : ""
          } ${isPool() ? "bg-muted/10" : ""}`}
        >
          <View class="flex-1 min-w-[168px] flex-row items-center gap-1.5">
            <If
              when={isSummary()}
              else={
                <If
                  when={isPool()}
                  else={
                    <View
                      testID={
                        asBudget() !== null
                          ? `budget-row-cat-${asBudget()!.row.budget.id}`
                          : undefined
                      }
                      class={`flex-1 flex-row items-center gap-1.5 min-w-0 ${
                        isTreeMode() && asBudget()?.isChild ? "pl-1" : ""
                      }`}
                    >
                      <If
                        when={asBudget()?.isTreeParent && asBudget()?.parentId !== null}
                        else={
                          <If when={isTreeMode() && !asBudget()?.isChild}>
                            <View class="w-5 h-5 shrink-0" />
                          </If>
                        }
                      >
                        <Button
                          testID={`budget-toggle-${asBudget()!.parentId!}`}
                          accessibilityLabel={
                            collapsedParentIds().has(asBudget()!.parentId!)
                              ? t("budget.list.expandBranch")
                              : t("budget.list.collapseBranch")
                          }
                          class="w-5 h-5 rounded-[4px] hover:bg-accent items-center justify-center shrink-0"
                          onPress={() => toggleBranch(asBudget()!.parentId!)}
                        >
                          <View class="w-4 h-4 items-center justify-center transition-transform duration-150 group-aria-expanded:rotate-90">
                            <ActionIcon name="chevron-right" tone="muted" size={12} />
                          </View>
                        </Button>
                      </If>
                      <Text
                        testID={
                          asBudget() !== null
                            ? `budget-name-${asBudget()!.row.budget.id}`
                            : undefined
                        }
                        class={`text-[12px] truncate ${
                          asBudget()?.isTreeParent
                            ? "font-semibold text-foreground"
                            : "text-foreground"
                        }`}
                      >
                        {asBudget()?.displayName ?? entry.label}
                      </Text>
                      <If when={asBudget() !== null && isDeletedCategory(asBudget()!.row)}>
                        <View class="px-1.5 h-5 rounded-full bg-warning/15 border border-warning/30 items-center justify-center shrink-0">
                          <Text class="text-[11px] text-warning whitespace-nowrap">
                            {t("budget.list.categoryDeleted")}
                          </Text>
                        </View>
                      </If>
                      <If when={(asBudget()?.overAllocatedCents ?? 0) > 0}>
                        <View
                          testID={`budget-over-allocated-${asBudget()!.row.budget.id}`}
                          class="px-1.5 h-5 rounded-full bg-warning/15 border border-warning/35 items-center justify-center shrink-0"
                        >
                          <Text class="text-[10px] font-medium text-warning whitespace-nowrap tabular-nums">
                            {t("budget.list.overAllocated", {
                              amount: formatAmount(
                                asBudget()!.overAllocatedCents,
                                defaultCurrency(),
                              ),
                            })}
                          </Text>
                        </View>
                      </If>
                    </View>
                  }
                >
                  <View
                    testID={
                      cur().kind === "unallocated_pool"
                        ? `budget-unallocated-pool-${(cur() as Extract<BudgetDisplayRow, { kind: "unallocated_pool" }>).parentId}`
                        : undefined
                    }
                    class="flex-1 flex-row items-center gap-1.5 min-w-0 pl-1"
                  >
                    <Text class="text-[12px] text-muted-foreground truncate">
                      {t("budget.list.unallocatedPool")}
                    </Text>
                    <View class="px-1.5 h-5 rounded-full bg-muted/60 border border-dashed border-border items-center justify-center shrink-0">
                      <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                        {t("budget.list.unallocatedPoolHint")}
                      </Text>
                    </View>
                  </View>
                </If>
              }
            >
              <View
                testID={
                  cur().kind === "parent_summary"
                    ? `budget-parent-summary-${(cur() as Extract<BudgetDisplayRow, { kind: "parent_summary" }>).parentId}`
                    : undefined
                }
                class="flex-1 flex-row items-center gap-1.5 min-w-0"
              >
                <Button
                  testID={
                    cur().kind === "parent_summary"
                      ? `budget-toggle-${(cur() as Extract<BudgetDisplayRow, { kind: "parent_summary" }>).parentId}`
                      : undefined
                  }
                  accessibilityLabel={
                    cur().kind === "parent_summary" &&
                    collapsedParentIds().has(
                      (cur() as Extract<BudgetDisplayRow, { kind: "parent_summary" }>).parentId,
                    )
                      ? t("budget.list.expandBranch")
                      : t("budget.list.collapseBranch")
                  }
                  class="w-5 h-5 rounded-[4px] hover:bg-accent items-center justify-center shrink-0"
                  onPress={() => {
                    const v = cur();
                    if (v.kind === "parent_summary") toggleBranch(v.parentId);
                  }}
                >
                  <View class="w-4 h-4 items-center justify-center transition-transform duration-150 group-aria-expanded:rotate-90">
                    <ActionIcon name="chevron-right" tone="muted" size={12} />
                  </View>
                </Button>
                <Text class="text-[12px] font-semibold text-foreground truncate">
                  {cur().kind === "parent_summary"
                    ? (cur() as Extract<BudgetDisplayRow, { kind: "parent_summary" }>).displayName
                    : entry.label}
                </Text>
                <View class="px-1.5 h-5 rounded-full bg-muted border border-border/70 items-center justify-center shrink-0">
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                    {t("budget.list.parentSummaryHint")}
                  </Text>
                </View>
              </View>
            </If>
          </View>

          <View class="w-[120px] shrink-0 justify-center gap-0.5 min-w-0">
            <If
              when={!isPool()}
              else={
                <Text class="text-[11px] text-muted-foreground">
                  {t(`budget.period.${cur().period}`)}
                </Text>
              }
            >
              <View class="flex-row items-center">
                <View
                  class={`rounded-full border px-2 h-5 items-center justify-center shrink-0 ${
                    isMonthly() ? "border-info/30 bg-info/10" : "border-primary/30 bg-primary/10"
                  }`}
                >
                  <Text
                    class={`text-[11px] font-medium whitespace-nowrap ${
                      isMonthly() ? "text-info" : "text-primary"
                    }`}
                  >
                    {t(`budget.period.${cur().period}`)}
                  </Text>
                </View>
              </View>
              <If when={periodSub() !== ""}>
                <Text class="text-[11px] text-muted-foreground tabular-nums truncate">
                  {periodSub()}
                </Text>
              </If>
            </If>
          </View>

          <View class="w-[100px] shrink-0 flex-row items-center justify-end">
            <Text
              class={`text-[12px] tabular-nums whitespace-nowrap ${
                isBudget() ? "font-medium text-foreground" : "text-muted-foreground"
              }`}
            >
              {formatAmount(cur().targetCents, defaultCurrency())}
            </Text>
          </View>

          <View class="w-[100px] shrink-0 flex-row items-center justify-end">
            <If
              when={asBudget() !== null}
              else={
                <Text
                  class={`text-[12px] tabular-nums whitespace-nowrap ${
                    !masked() && cur().overBudget ? "text-destructive" : "text-muted-foreground"
                  }`}
                >
                  {formatAmount(cur().spentCents, defaultCurrency())}
                </Text>
              }
            >
              <Button
                testID={`budget-spent-${asBudget()!.row.budget.id}`}
                class="px-1.5 -mr-1.5 h-7 rounded-[5px] hover:bg-accent items-center justify-center"
                onPress={() => goCategoryTransactions(asBudget()!.row)}
              >
                <Text
                  class={`text-[12px] font-medium tabular-nums whitespace-nowrap ${
                    !masked() && cur().overBudget ? "text-destructive" : "text-foreground"
                  }`}
                >
                  {formatAmount(cur().spentCents, defaultCurrency())}
                </Text>
              </Button>
            </If>
          </View>

          <View class="w-[100px] shrink-0 flex-row items-center justify-end">
            <Text
              class={`text-[12px] tabular-nums whitespace-nowrap ${
                !masked() && leftCents() < 0
                  ? "text-destructive font-medium"
                  : "text-muted-foreground"
              }`}
            >
              {formatAmount(leftCents(), defaultCurrency())}
            </Text>
          </View>

          <View class="w-[164px] shrink-0 pl-3 flex-row items-center gap-2">
            <Progress
              value={barPct()}
              accessibilityLabel={t("budget.list.colProgress")}
              class="flex-1"
              trackClass="h-1.5 rounded-full bg-secondary overflow-hidden"
              indicatorClass={`h-full rounded-full ${
                cur().overBudget
                  ? "bg-destructive"
                  : isPool()
                    ? "bg-muted-foreground/50"
                    : "bg-primary"
              }`}
            />
            <Text
              testID={
                asBudget() !== null
                  ? `budget-progress-percent-${asBudget()!.row.budget.id}`
                  : undefined
              }
              class={`text-[11px] tabular-nums w-[36px] text-right whitespace-nowrap ${
                !masked() && cur().overBudget
                  ? "text-destructive font-medium"
                  : "text-muted-foreground"
              }`}
            >
              {formatPercentValue(actualPct())}
            </Text>
          </View>

          <View class="w-[132px] shrink-0 flex-row items-center justify-end gap-1">
            <If when={asBudget() !== null}>
              {(() => {
                const row = () => asBudget()!.row;
                const menuOpen = () => openMenuBudgetId() === row().budget.id;
                const closeMenu = () => {
                  if (openMenuBudgetId() === row().budget.id) openMenuBudgetId.set(null);
                };
                return (
                  <>
                    <Button
                      testID={`budget-flow-${row().budget.id}`}
                      class="h-7 px-2 rounded-[5px] hover:bg-accent items-center justify-center"
                      onPress={() => goCategoryTransactions(row())}
                    >
                      <Text class="text-[11px] text-primary whitespace-nowrap">
                        {t("budget.actions.flow")}
                      </Text>
                    </Button>
                    <If when={!isPastYear()}>
                      <Button
                        testID={`budget-edit-${row().budget.id}`}
                        class="h-7 px-2 rounded-[5px] hover:bg-accent items-center justify-center"
                        onPress={() => openEdit(row())}
                      >
                        <Text class="text-[11px] text-foreground whitespace-nowrap">
                          {t("budget.actions.edit")}
                        </Text>
                      </Button>
                      <AppPopover
                        name={`budget-row-menu-${row().budget.id}`}
                        open={menuOpen}
                        onOpenChange={(next) => {
                          if (next) openMenuBudgetId.set(row().budget.id);
                          else closeMenu();
                        }}
                        placement="bottom"
                        align="end"
                        popupClass="w-[128px] rounded-[10px] border border-border bg-popover shadow-2xl p-1 gap-0.5"
                        trigger={
                          <Button
                            testID={`budget-more-${row().budget.id}`}
                            accessibilityLabel={t("budget.list.colActions")}
                            class="w-7 h-7 rounded-[5px] hover:bg-accent items-center justify-center"
                          >
                            <Text class="text-[14px] leading-[1] text-muted-foreground">⋯</Text>
                          </Button>
                        }
                      >
                        <View class="gap-0.5">
                          <Button
                            testID={`budget-delete-${row().budget.id}`}
                            class={`${touchControlHeight("h-8")} w-full px-2.5 rounded-[6px] hover:bg-destructive/12 flex-row items-center`}
                            onPress={() => {
                              closeMenu();
                              deleteTarget.set(row());
                            }}
                          >
                            <Text class="text-[12px] text-destructive whitespace-nowrap">
                              {t("budget.actions.delete")}
                            </Text>
                          </Button>
                        </View>
                      </AppPopover>
                    </If>
                  </>
                );
              })()}
            </If>
          </View>
        </View>
      </View>
    );
  };

  const renderYearControls = () => (
    <View testID="budget-year-bar" class="flex-row items-center gap-1.5 shrink-0">
      <Button
        testID="budget-year-prev"
        disabled={!canStepPrev()}
        class={`${
          showShortcutHints() ? "min-w-[38px] px-2.5" : "w-8"
        } h-8 rounded-[6px] border border-border bg-background flex-row items-center justify-center gap-1 hover:bg-accent disabled:opacity-40`}
        onPress={() => selectYear(selectedYear() - 1)}
      >
        <Text class="text-[12px] text-foreground whitespace-nowrap">‹</Text>
        <If when={showShortcutHints()}>
          <Text class="text-[10px] text-muted-foreground whitespace-nowrap">,</Text>
        </If>
      </Button>
      <Text
        testID="budget-year-label"
        class="min-w-[66px] text-center text-[13px] font-semibold tabular-nums text-foreground"
      >
        {t("budget.review.yearLabel", { year: String(selectedYear()) })}
      </Text>
      <Button
        testID="budget-year-next"
        disabled={!canStepNext()}
        class={`${
          showShortcutHints() ? "min-w-[38px] px-2.5" : "w-8"
        } h-8 rounded-[6px] border border-border bg-background flex-row items-center justify-center gap-1 hover:bg-accent disabled:opacity-40`}
        onPress={() => selectYear(selectedYear() + 1)}
      >
        <If when={showShortcutHints()}>
          <Text class="text-[10px] text-muted-foreground whitespace-nowrap">.</Text>
        </If>
        <Text class="text-[12px] text-foreground whitespace-nowrap">›</Text>
      </Button>
      <If when={isPastYear()}>
        <Button
          testID="budget-year-current"
          class="h-8 px-2 rounded-[6px] hover:bg-accent flex-row items-center justify-center gap-1"
          onPress={() => selectYear(currentYear)}
        >
          <View class="flex-row items-baseline gap-1">
            <Text class="text-[11px] text-primary font-medium whitespace-nowrap">
              {t("budget.review.backToCurrent")}
            </Text>
            <If when={showShortcutHints()}>
              <Text class="text-[10px] text-muted-foreground">Esc</Text>
            </If>
          </View>
        </Button>
      </If>
    </View>
  );

  const renderHeaderActions = () => (
    <View class="flex-row items-center gap-1.5 shrink-0">
      <Button
        testID="budget-guide-btn"
        class={
          isMobileTier()
            ? "h-7 px-2.5 rounded-[6px] border border-border bg-card active:bg-accent flex-row items-center justify-center gap-1"
            : "h-8 px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5"
        }
        onPress={() => guideOpen.set(true)}
      >
        <ActionIcon name="help" tone="muted" size={isMobileTier() ? 12 : 13} />
        <Text class="text-[12px] text-foreground whitespace-nowrap">
          {t("budget.actions.howItWorks")}
        </Text>
      </Button>
      <If when={!isPastYear()}>
        <Button
          testID="budget-create-open"
          class={
            isMobileTier()
              ? "h-7 px-2.5 rounded-[6px] bg-primary flex-row items-center justify-center gap-1"
              : "h-8 px-3 rounded-[6px] bg-primary flex-row items-center justify-center gap-1.5"
          }
          onPress={() => createDialogOpen.set(true)}
        >
          <ActionIcon name="plus" tone="onPrimary" size={isMobileTier() ? 12 : 13} />
          <View class={`flex-row items-baseline ${isMobileTier() ? "gap-1" : "gap-1.5"}`}>
            <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
              {isMobileTier() ? t("budget.create.add") : t("budget.create.title")}
            </Text>
            <If when={showShortcutHints()}>
              <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">n</Text>
            </If>
          </View>
        </Button>
      </If>
    </View>
  );

  return (
    <View class="flex-1 min-h-0">
      <If
        when={isMobileTier()}
        else={
          <View testID="view-budget" class="flex-1 min-h-0 gap-3 pb-4">
            <View
              testID="budget-annual-summary"
              class="shrink-0 rounded-[12px] border border-border bg-card px-4 py-3 gap-2.5"
            >
              <View class="min-h-[32px] flex-row flex-wrap items-center justify-between gap-2 min-w-0">
                <View class="flex-row items-center gap-2 min-w-0">
                  <Text
                    testID="budget-summary-title"
                    class="text-[14px] font-semibold text-card-foreground whitespace-nowrap"
                  >
                    {isLoadedPastYear()
                      ? t("budget.summary.pastTitle", { year: String(loadedYear()) })
                      : t("budget.summary.title")}
                  </Text>
                  <If when={summary() !== null && (summary()?.annual_budget_total_cents ?? 0) > 0}>
                    <View
                      class={`px-2 h-5 rounded-full border justify-center shrink-0 ${
                        summary()!.over_budget
                          ? "bg-destructive/12 border-destructive/30"
                          : "bg-success/12 border-success/30"
                      }`}
                    >
                      <Text
                        class={`text-[11px] font-medium whitespace-nowrap ${
                          summary()!.over_budget ? "text-destructive" : "text-success"
                        }`}
                      >
                        {summary()!.over_budget
                          ? t("budget.summary.over")
                          : t("budget.summary.normal")}
                      </Text>
                    </View>
                  </If>
                  <If when={isPastYear()}>
                    <View
                      testID="budget-past-banner"
                      class="px-2 h-5 rounded-full border border-info/35 bg-info/10 justify-center shrink-0"
                    >
                      <Text class="text-[11px] font-medium text-info whitespace-nowrap">
                        {t("budget.review.readonlyBadge")}
                      </Text>
                    </View>
                  </If>
                  <InfoTip
                    name="budget-summary-tip"
                    lines={
                      isPastYear()
                        ? [
                            t("budget.review.pastBanner", { year: String(selectedYear()) }),
                            t("budget.summary.pastNote"),
                            t("budget.list.spentTipPast"),
                          ]
                        : [t("budget.summary.note"), t("budget.list.spentTip")]
                    }
                    ariaLabel={t("budget.summary.title")}
                    testID="budget-summary-info"
                  />
                </View>
                <View class="flex-row items-center gap-2 shrink-0">
                  {renderYearControls()}
                  <View class="w-[1px] h-4 bg-border/80" />
                  {renderHeaderActions()}
                </View>
              </View>
              <View class="flex-row items-center justify-between gap-x-6 min-h-[32px]">
                <If
                  when={summary() !== null && (summary()?.annual_budget_total_cents ?? 0) > 0}
                  else={
                    <Text class="text-[12px] text-muted-foreground whitespace-nowrap truncate flex-1 min-w-0">
                      {summary() === null
                        ? t("common.loading")
                        : isPastYear()
                          ? t("budget.list.emptyGuidePast")
                          : t("budget.list.emptyGuide")}
                    </Text>
                  }
                >
                  <View class="flex-row items-center gap-x-2 flex-1 min-w-0">
                    <Text class="text-[12px] text-muted-foreground whitespace-nowrap shrink-0">
                      {isLoadedPastYear()
                        ? t("budget.summary.pastSpent")
                        : t("budget.summary.spent")}
                    </Text>
                    <Text
                      testID="budget-summary-spent"
                      class="text-[18px] font-semibold tabular-nums text-card-foreground whitespace-nowrap shrink-0"
                    >
                      {formatAmount(summary()!.spent_cents, defaultCurrency())}
                    </Text>
                    <Text
                      testID="budget-summary-total"
                      class="text-[13px] tabular-nums text-muted-foreground whitespace-nowrap shrink-0"
                    >
                      / {formatAmount(summary()!.annual_budget_total_cents, defaultCurrency())}
                    </Text>
                    <Text
                      testID="budget-summary-remaining"
                      class={`text-[12px] tabular-nums whitespace-nowrap pl-1 truncate min-w-0 ${
                        summary()!.over_budget ? "text-destructive" : "text-muted-foreground"
                      }`}
                    >
                      ·{" "}
                      {summary()!.over_budget
                        ? t("budget.summary.overBy", {
                            amount: formatAmount(
                              Math.abs(summaryRemainingCents()),
                              defaultCurrency(),
                            ),
                          })
                        : t("budget.summary.remaining", {
                            amount: formatAmount(summaryRemainingCents(), defaultCurrency()),
                          })}
                    </Text>
                  </View>
                </If>
                <View class="flex-row items-center gap-2.5 w-[280px] shrink-0">
                  <Progress
                    value={
                      amountPrivacyEnabled() ||
                      summary() === null ||
                      (summary()?.annual_budget_total_cents ?? 0) <= 0
                        ? 0
                        : summaryPercentage()
                    }
                    accessibilityLabel={t("budget.list.colProgress")}
                    class="flex-1"
                    trackClass="h-2 w-full rounded-full bg-secondary overflow-hidden"
                    indicatorClass={`h-full rounded-full ${
                      summary()?.over_budget ? "bg-destructive" : "bg-primary"
                    }`}
                  />
                  <Text
                    class={`w-[46px] text-right text-[12px] font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                      summary()?.over_budget
                        ? "text-destructive"
                        : summary() === null || (summary()?.annual_budget_total_cents ?? 0) <= 0
                          ? "text-muted-foreground"
                          : "text-foreground"
                    }`}
                  >
                    {summary() === null || (summary()?.annual_budget_total_cents ?? 0) <= 0
                      ? amountPrivacyEnabled()
                        ? formatPercentValue(0)
                        : "0%"
                      : formatPercentValue(summaryPercentage())}
                  </Text>
                </View>
              </View>
            </View>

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

            <View
              testID="budget-list-card"
              class="flex-1 min-h-[220px] rounded-[12px] border border-border bg-card overflow-hidden"
            >
              <View testID="budget-data-table" class="flex-1 min-h-0">
                <View class="h-8 shrink-0 bg-muted/60 border-b border-border/80 flex-row items-center px-3.5 gap-3">
                  <Each of={desktopColumns()} key={(col) => col.key}>
                    {(col) => {
                      const sortState = () => {
                        const s = tableSort();
                        return s && s.key === col().key ? s.direction : null;
                      };
                      const alignClass = () =>
                        col().align === "end" ? "justify-end" : "justify-start";
                      return (
                        <View class={`${col().widthClass} flex-row items-center ${alignClass()}`}>
                          <If
                            when={col().defaultDir !== null}
                            else={
                              <Text class="text-[11px] font-medium text-muted-foreground whitespace-nowrap">
                                {col().title}
                              </Text>
                            }
                          >
                            <Button
                              testID={`sort:${col().key}`}
                              class="h-6 px-1 -mx-1 rounded-[4px] hover:bg-accent flex-row items-center justify-center gap-1"
                              onPress={() => {
                                tableSort.set(
                                  nextTableSort(tableSort(), col().key, col().defaultDir!),
                                );
                              }}
                            >
                              <Text class="text-[11px] font-medium text-muted-foreground whitespace-nowrap">
                                {col().title}
                              </Text>
                              <If when={sortState() !== null}>
                                <Text class="text-[10px] text-primary">
                                  {sortState() === "ascending" ? "↑" : "↓"}
                                </Text>
                              </If>
                            </Button>
                          </If>
                        </View>
                      );
                    }}
                  </Each>
                </View>

                <If
                  when={!(loading() && list().length === 0)}
                  else={
                    <View class="flex-1 items-center justify-center py-10">
                      <Text class="text-[12px] text-muted-foreground">{t("common.loading")}</Text>
                    </View>
                  }
                >
                  <Tree
                    testID="budget-tree"
                    accessibilityLabel={t("budget.list.title")}
                    class="flex-1 min-h-0"
                    itemClass="group hover:bg-accent/45 selected:bg-accent/55 focus-visible:outline-2 focus-visible:outline-ring/70"
                    items={desktopTreeModel().items}
                    expanded={expandedIdsFor(desktopTreeModel())}
                    onExpandedChange={(e) => {
                      handleExpandedChange(desktopTreeModel(), e.expanded);
                    }}
                    onAction={(e) => {
                      const row = desktopTreeModel().metaById.get(e.id);
                      if (row?.kind === "budget" && !isPastYear()) openEdit(row.row);
                    }}
                    reveal
                    renderItem={renderDesktopTreeItem}
                    empty={
                      <View testID="budget-empty-guide" class="py-10 items-center">
                        <Text class="text-[12px] text-muted-foreground">
                          {isPastYear()
                            ? t("budget.list.emptyGuidePast")
                            : t("budget.list.emptyGuide")}
                        </Text>
                      </View>
                    }
                  />
                </If>
              </View>
            </View>
          </View>
        }
      >
        <View testID="view-budget" class="flex-1 min-h-0 gap-3 pb-3">
          <If when={summary() === null || (summary()?.annual_budget_total_cents ?? 0) <= 0}>
            <View testID="budget-year-bar" class="flex-row items-center gap-2">
              <View class="flex-row items-center gap-2">
                <Button
                  testID="budget-year-prev"
                  disabled={!canStepPrev()}
                  class="w-8 h-8 rounded-[6px] border border-border bg-card flex-row items-center justify-center hover:bg-accent disabled:opacity-40"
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
                  class="w-8 h-8 rounded-[6px] border border-border bg-card flex-row items-center justify-center hover:bg-accent disabled:opacity-40"
                  onPress={() => selectYear(selectedYear() + 1)}
                >
                  <Text class="text-[13px] text-foreground">›</Text>
                </Button>
              </View>
              <If when={isPastYear()}>
                <Button
                  testID="budget-year-current"
                  class="h-8 px-2.5 rounded-[6px] hover:bg-accent flex-row items-center justify-center"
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

          <If when={summary() !== null && (summary()?.annual_budget_total_cents ?? 0) > 0}>
            <DashboardCard
              testID="budget-annual-summary"
              class="p-3.5 gap-2"
              bodyClass="gap-1.5"
              title={
                <View class="flex-row items-center gap-1">
                  <Text class="text-[14px] font-semibold text-card-foreground">
                    {isLoadedPastYear()
                      ? t("budget.summary.pastTitle", { year: String(loadedYear()) })
                      : t("budget.summary.title")}
                  </Text>
                  <InfoTip
                    name="budget-summary-tip"
                    text={
                      isLoadedPastYear() ? t("budget.summary.pastNote") : t("budget.summary.note")
                    }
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

          <DashboardCard
            testID="budget-list-card"
            class="flex-1 min-h-0 p-3.5 gap-2 overflow-hidden"
            bodyClass="flex-1 min-h-0 gap-0"
            title={
              <View class="flex-row items-center gap-1.5">
                <Text class="text-[14px] font-semibold text-card-foreground">
                  {t("budget.list.title")}
                </Text>
                <InfoTip
                  name="budget-spent-tip"
                  text={
                    isLoadedPastYear() ? t("budget.list.spentTipPast") : t("budget.list.spentTip")
                  }
                  ariaLabel={t("budget.list.spentTipAria")}
                  testID="budget-spent-info"
                />
              </View>
            }
            extra={renderHeaderActions()}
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
              <Tree
                testID="budget-mobile-list"
                accessibilityLabel={t("budget.list.title")}
                class="flex-1 min-h-0 border-t border-border/60"
                itemClass="group focus-visible:outline-2 focus-visible:outline-ring/70"
                items={mobileTreeModel().items}
                expanded={expandedIdsFor(mobileTreeModel())}
                onExpandedChange={(e) => {
                  handleExpandedChange(mobileTreeModel(), e.expanded);
                }}
                reveal
                renderItem={(entry: TreeEntry) => {
                  const fallback = mobileTreeModel().metaById.get(entry.id);
                  if (!fallback) return <View />;
                  const item = () => mobileTreeModel().metaById.get(entry.id) ?? fallback;
                  const barPct = () =>
                    amountPrivacyEnabled()
                      ? 0
                      : budgetProgressPercent({
                          spent_cents: item().spentCents,
                          target_cents: item().targetCents,
                        });
                  const actualPct = () =>
                    budgetActualPercent({
                      spent_cents: item().spentCents,
                      target_cents: item().targetCents,
                    });
                  const asBudget = () => {
                    const v = item();
                    return v.kind === "budget" ? v : null;
                  };
                  const readOnlyLabel = () => {
                    const v = item();
                    return v.kind === "parent_summary"
                      ? v.displayName
                      : t("budget.list.unallocatedPool");
                  };
                  const isPool = () => item()!.kind === "unallocated_pool";
                  const isLastChild = () => {
                    const v = item()!;
                    return v.kind !== "parent_summary" && v.isLastChild;
                  };
                  const isParentGroup = () => {
                    const v = item()!;
                    return v.kind === "parent_summary" || (v.kind === "budget" && v.isTreeParent);
                  };
                  const renderBranchRail = (branchHeightClass: string) => (
                    <View class="w-[26px] shrink-0 pl-[11px] items-stretch">
                      <View class={`${branchHeightClass} flex-row items-end`}>
                        <View class="w-[1px] h-full bg-border" />
                        <View class="w-[10px] h-[1px] bg-border" />
                      </View>
                      <If when={!isLastChild()}>
                        <View class="w-[1px] flex-1 bg-border" />
                      </If>
                    </View>
                  );
                  return (
                    <If
                      when={asBudget() !== null}
                      else={
                        <View
                          testID={
                            isPool()
                              ? `budget-mobile-pool-${item()!.parentId}`
                              : `budget-mobile-summary-${item()!.parentId}`
                          }
                          class={`w-full min-h-12 flex-row items-stretch ${
                            isPool()
                              ? isLastChild()
                                ? "border-b border-border/60"
                                : ""
                              : "bg-muted/20 border-b border-border/30"
                          }`}
                        >
                          <If when={isPool()}>{renderBranchRail("h-[16px]")}</If>
                          <View
                            class={`flex-1 min-w-0 py-2 justify-center gap-1.5 ${
                              isPool()
                                ? `pr-0.5 ${isLastChild() ? "" : "border-b border-border/30"}`
                                : "px-1"
                            }`}
                          >
                            <View class="flex-row items-center justify-between gap-2 min-w-0">
                              <View class="flex-row items-center gap-1.5 min-w-0 flex-1">
                                <If when={!isPool()}>
                                  <View class="w-4 h-4 items-center justify-center shrink-0 transition-transform duration-150 group-aria-expanded:rotate-90">
                                    <ActionIcon name="chevron-right" tone="muted" size={12} />
                                  </View>
                                </If>
                                <If when={isPool()}>
                                  <View class="w-1.5 h-1.5 rounded-full border border-muted-foreground/60 shrink-0" />
                                </If>
                                <Text
                                  class={`truncate ${
                                    isPool()
                                      ? "text-[12px] text-muted-foreground"
                                      : "text-[13px] font-semibold text-foreground"
                                  }`}
                                >
                                  {readOnlyLabel()}
                                </Text>
                                <View
                                  class={`px-1.5 h-4 rounded-full justify-center shrink-0 ${
                                    isPool()
                                      ? "bg-muted/60 border border-dashed border-border"
                                      : "bg-muted border border-border/70"
                                  }`}
                                >
                                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                                    {isPool()
                                      ? t("budget.list.unallocatedPoolHint")
                                      : t("budget.list.parentSummaryHint")}
                                  </Text>
                                </View>
                              </View>
                              <View class="flex-row items-baseline gap-1 shrink-0">
                                <Text
                                  class={`text-[12px] tabular-nums ${
                                    item()!.overBudget
                                      ? "text-destructive font-medium"
                                      : isPool()
                                        ? "text-muted-foreground"
                                        : "text-foreground font-medium"
                                  }`}
                                >
                                  {formatAmount(item()!.spentCents, defaultCurrency())}
                                </Text>
                                <Text class="text-[11px] text-muted-foreground tabular-nums">
                                  / {formatAmount(item()!.targetCents, defaultCurrency())}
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
                                  item()!.overBudget
                                    ? "bg-destructive"
                                    : isPool()
                                      ? "bg-muted-foreground/50"
                                      : "bg-primary/80"
                                }`}
                              />
                              <Text
                                class={`text-[11px] tabular-nums w-[36px] text-right shrink-0 ${
                                  item()!.overBudget
                                    ? "text-destructive font-medium"
                                    : "text-muted-foreground"
                                }`}
                              >
                                {formatPercentValue(actualPct())}
                              </Text>
                            </View>
                          </View>
                        </View>
                      }
                    >
                      <View
                        class={`w-full min-h-12 flex-row items-stretch ${
                          asBudget()!.isChild
                            ? isLastChild()
                              ? "border-b border-border/60"
                              : ""
                            : isParentGroup()
                              ? "bg-muted/20 border-b border-border/30"
                              : "border-b border-border/60"
                        }`}
                      >
                        <If when={asBudget()!.isChild}>{renderBranchRail("h-[19px]")}</If>
                        <If when={asBudget()!.isTreeParent && asBudget()!.parentId !== null}>
                          <Button
                            testID={`budget-mobile-toggle-${asBudget()!.parentId!}`}
                            accessibilityLabel={
                              collapsedParentIds().has(asBudget()!.parentId!)
                                ? t("budget.list.expandBranch")
                                : t("budget.list.collapseBranch")
                            }
                            class="w-[26px] pl-1 pr-1.5 pt-[11px] items-start justify-start shrink-0 active:bg-accent/50"
                            onPress={() => toggleBranch(asBudget()!.parentId!)}
                          >
                            <View class="w-4 h-4 items-center justify-center transition-transform duration-150 group-aria-expanded:rotate-90">
                              <ActionIcon name="chevron-right" tone="muted" size={12} />
                            </View>
                          </Button>
                        </If>
                        <Button
                          testID={`budget-mobile-card-${asBudget()!.row.budget.id}`}
                          class={`flex-1 min-w-0 justify-center gap-1.5 py-2.5 text-left active:bg-accent/50 ${
                            asBudget()!.isChild
                              ? `pr-0.5 ${isLastChild() ? "" : "border-b border-border/30"}`
                              : asBudget()!.isTreeParent
                                ? "pr-1"
                                : "px-1"
                          }`}
                          onPress={() => {
                            const current = asBudget();
                            if (current) actionTarget.set(current.row);
                          }}
                        >
                          <View class="flex-row items-center justify-between gap-2 min-w-0">
                            <View class="flex-row items-center gap-1.5 min-w-0 flex-1">
                              <Text
                                class={`text-[13px] truncate ${
                                  isParentGroup()
                                    ? "font-semibold text-foreground"
                                    : asBudget()!.isChild
                                      ? "font-normal text-foreground"
                                      : "font-medium text-foreground"
                                }`}
                              >
                                {asBudget()!.displayName}
                              </Text>
                              <If when={item()!.period === "yearly"}>
                                <Text class="text-[10px] text-muted-foreground shrink-0">
                                  {t("budget.period.yearly")}
                                </Text>
                              </If>
                              <If when={isDeletedCategory(asBudget()!.row)}>
                                <Text class="text-[10px] text-warning shrink-0">
                                  {t("budget.list.categoryDeleted")}
                                </Text>
                              </If>
                              <If when={asBudget()!.overAllocatedCents > 0}>
                                <Text class="text-[10px] font-medium text-warning shrink-0 tabular-nums">
                                  {t("budget.list.overAllocated", {
                                    amount: formatAmount(
                                      asBudget()!.overAllocatedCents,
                                      defaultCurrency(),
                                    ),
                                  })}
                                </Text>
                              </If>
                              <If when={item()!.overBudget}>
                                <Text class="text-[10px] font-medium text-destructive shrink-0">
                                  {t("budget.status.over")}
                                </Text>
                              </If>
                            </View>
                            <View class="flex-row items-baseline gap-1 shrink-0">
                              <Text
                                class={`text-[12px] font-medium tabular-nums ${
                                  item()!.overBudget ? "text-destructive" : "text-foreground"
                                }`}
                              >
                                {formatAmount(item()!.spentCents, defaultCurrency())}
                              </Text>
                              <Text class="text-[11px] text-muted-foreground tabular-nums">
                                / {formatAmount(item()!.targetCents, defaultCurrency())}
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
                                item()!.overBudget ? "bg-destructive" : "bg-success"
                              }`}
                            />
                            <Text
                              testID={`budget-progress-percent-${asBudget()!.row.budget.id}`}
                              class={`text-[11px] tabular-nums w-[36px] text-right shrink-0 ${
                                item()!.overBudget
                                  ? "text-destructive font-medium"
                                  : "text-muted-foreground"
                              }`}
                            >
                              {formatPercentValue(actualPct())}
                            </Text>
                          </View>
                        </Button>
                      </View>
                    </If>
                  );
                }}
              />
            </If>
          </DashboardCard>
        </View>
      </If>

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
                name="budget-create-category"
                inputTestID="budget-create-category"
                items={categoryOptions()}
                value={createCategoryId}
                placeholder={t("budget.create.categoryPlaceholder")}
                cleanable
                onChange={(v) => {
                  createCategoryId.set(v);
                  if (v) {
                    const constraint = resolveBranchPeriodConstraint(v, categories(), list());
                    if (constraint) createPeriod.set(constraint.period);
                  }
                }}
              />
            </Field>
            <Field label={t("budget.create.period")}>
              <View class="flex-row items-center gap-1.5">
                <Each of={BUDGET_PERIODS} key={(p) => p}>
                  {(p) => {
                    const period = p();
                    const active = () => createPeriod() === period;
                    const lockedOut = () => {
                      const c = createBranchConstraint();
                      return c !== null && c.period !== period;
                    };
                    return (
                      <Button
                        testID={`budget-create-period-${period}`}
                        disabled={lockedOut()}
                        class={`h-8 px-3 rounded-[6px] border items-center justify-center disabled:opacity-40 ${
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
            <If when={createBranchConstraint() !== null}>
              <Text testID="budget-branch-period-hint" class="text-[12px] text-warning">
                {t("budget.create.branchPeriodLocked", {
                  period: t(`budget.period.${createBranchConstraint()!.period}`),
                })}
              </Text>
            </If>
            <Text testID="budget-period-hint" class="text-[12px] text-muted-foreground">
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
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center`}
              onPress={() => createDialogOpen.set(false)}
            >
              <Text class="text-[12px] text-secondary-foreground">{t("budget.edit.cancel")}</Text>
            </Button>
            <Button
              testID="budget-create-submit"
              disabled={creating()}
              class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-primary items-center justify-center disabled:opacity-50`}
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
                  const sub = isLoadedPastYear()
                    ? pastPeriodLabel(row.budget.period)
                    : elapsedDaysText(row.budget.period);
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
                class="min-h-12 py-1 w-full px-3 rounded-[8px] border border-border bg-card active:bg-accent items-center justify-center"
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
                  class="min-h-12 py-1 w-full px-3 rounded-[8px] border border-border bg-card active:bg-accent items-center justify-center"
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
                  class="min-h-12 py-1 w-full px-3 rounded-[8px] border border-destructive/30 bg-destructive/10 active:bg-destructive/15 items-center justify-center"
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
                class="min-h-12 py-1 w-full px-3 rounded-[8px] bg-secondary active:bg-accent items-center justify-center"
                onPress={() => actionTarget.set(null)}
              >
                <Text class="text-[13px] text-secondary-foreground">{t("budget.edit.cancel")}</Text>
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
                      const lockedOut = () => {
                        const c = editBranchConstraint();
                        return c !== null && c.period !== period;
                      };
                      return (
                        <Button
                          testID={`budget-edit-period-${period}`}
                          disabled={lockedOut()}
                          class={`h-8 px-3 rounded-[6px] border items-center justify-center disabled:opacity-40 ${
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
              <If when={editBranchConstraint() !== null}>
                <Text testID="budget-edit-branch-period-hint" class="text-[12px] text-warning">
                  {t("budget.create.branchPeriodLocked", {
                    period: t(`budget.period.${editBranchConstraint()!.period}`),
                  })}
                </Text>
              </If>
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
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center`}
              onPress={() => editTarget.set(null)}
            >
              <Text class="text-[12px] text-secondary-foreground">{t("budget.edit.cancel")}</Text>
            </Button>
            <Button
              testID="budget-edit-save"
              disabled={savingEdit()}
              class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-primary items-center justify-center`}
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
          <Text class="text-[12px] text-muted-foreground">{t("budget.actions.confirmDelete")}</Text>
          <View class="flex-row items-center justify-end gap-2 pt-1">
            <Button
              disabled={deleting()}
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center`}
              onPress={() => deleteTarget.set(null)}
            >
              <Text class="text-[12px] text-secondary-foreground">{t("budget.edit.cancel")}</Text>
            </Button>
            <Button
              testID="budget-delete-confirm"
              disabled={deleting()}
              class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-destructive items-center justify-center`}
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
      <BudgetGuideModal open={guideOpen} onClose={() => guideOpen.set(false)} />
    </View>
  );
}
