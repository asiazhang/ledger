import { cleanup, computed, Scroll, signal, Text, View } from "nsh";
import { Button, Progress, type DataTableColumn, type DataTableSort } from "nsh/base";
import { LedgerSavingsGoal } from "../../api";
import { errorCodeOf } from "../../errors";
import { t } from "nsh/i18n";
import { amountPrivacyEnabled, formatAmountFixed, formatPercentValue } from "../../money";
import type { SavingsGoal, SavingsGoalProgress } from "../../types";
import {
  ActionIcon,
  AppDialog,
  ModalCard,
  ScrollableDataTable,
  compareNullableNumber,
  compareNullableText,
  scaledDataTableHeight,
  sortRows,
} from "../../components";
import { DashboardCard, InfoTip, SlotAlert, SlotSkeleton } from "../dashboard/DashboardParts";
import { todayIsoDate } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { isFeatureClosed } from "../../state/featureToggles";
import { accountById, currencyByCode, subscribeLedgerChanged } from "../../state/referenceStore";
import { isMobileTier, isPhoneTier, isTouchUi, touchControlHeight } from "../../state/responsive";
import { navigate } from "../../state/router";
import { bindViewShortcuts, GUIDE_SHORTCUT } from "../../state/shortcuts";
import { toastError, toastSuccess } from "../../state/toast";
import { SavingsGoalFormModal } from "./SavingsGoalFormModal";
import {
  buildGoalProjectionLines,
  computeActiveGoalsSummary,
  goalSavedPercent,
  isGoalOverdue,
} from "./savingsGoalHelpers";
import { SavingsGoalGuideModal } from "./SavingsGoalGuideModal";

export function SavingsGoalsView() {
  const goals = signal<SavingsGoalProgress[]>([]);
  const status = signal<"idle" | "loading" | "ready" | "error">("idle");
  const error = signal<string | null>(null);

  const formOpen = signal(false);
  const editingGoal = signal<SavingsGoal | null>(null);
  const guideOpen = signal(false);
  const archivedExpanded = signal(false);
  const activeSort = signal<DataTableSort | null>(null);
  const archivedSort = signal<DataTableSort | null>(null);
  const lastCreatedName = signal<string | null>(null);
  const deleteTarget = signal<SavingsGoal | null>(null);
  const busyId = signal<string | null>(null);

  const refresh = async () => {
    status.set("loading");
    try {
      const res = (await LedgerSavingsGoal.savingsGoalProgress()) as SavingsGoalProgress[];
      goals.set(res);
      error.set(null);
      status.set("ready");
    } catch (err) {
      error.set(reportAppError(err));
      status.set("error");
    }
  };

  void refresh();
  const ledgerSub = subscribeLedgerChanged(
    () => {
      void refresh();
    },
    {
      scopes: [
        "savings_goals",
        "accounts",
        "transactions",
        "holdings",
        "prices",
        "currencies",
        "settings",
      ],
      includePricesChanged: true,
    },
  );
  const refreshAfterWrite = () => {
    ledgerSub.markRefreshed();
    return refresh();
  };
  const unbindShortcuts = bindViewShortcuts({
    [GUIDE_SHORTCUT]: () => guideOpen.set(true),
  });
  cleanup(() => {
    ledgerSub.unsubscribe();
    unbindShortcuts();
  });

  const activeGoals = computed(() => goals().filter((g) => g.goal.status === "active"));
  const archivedGoals = computed(() => goals().filter((g) => g.goal.status === "archived"));
  const goalStatusRank = (row: SavingsGoalProgress, today: string) =>
    isGoalOverdue(row, today) ? 2 : row.achieved ? 0 : 1;
  const goalSortComparators = {
    name: (a: SavingsGoalProgress, b: SavingsGoalProgress, dir: number) =>
      compareNullableText(a.goal.name, b.goal.name, dir),
    target: (a: SavingsGoalProgress, b: SavingsGoalProgress, dir: number) =>
      compareNullableNumber(a.goal.target_amount_cents, b.goal.target_amount_cents, dir),
    saved: (a: SavingsGoalProgress, b: SavingsGoalProgress, dir: number) =>
      compareNullableNumber(a.saved_cents, b.saved_cents, dir),
    remaining: (a: SavingsGoalProgress, b: SavingsGoalProgress, dir: number) =>
      compareNullableNumber(a.remaining_cents, b.remaining_cents, dir),
    deadline: (a: SavingsGoalProgress, b: SavingsGoalProgress, dir: number) =>
      compareNullableText(a.goal.deadline, b.goal.deadline, dir),
    status: (a: SavingsGoalProgress, b: SavingsGoalProgress, dir: number) => {
      const today = todayIsoDate();
      return compareNullableNumber(goalStatusRank(a, today), goalStatusRank(b, today), dir);
    },
  };
  const sortedActiveGoals = computed(() =>
    sortRows(activeGoals(), activeSort(), goalSortComparators),
  );
  const sortedArchivedGoals = computed(() =>
    sortRows(archivedGoals(), archivedSort(), goalSortComparators),
  );
  const activeSummary = computed(() => computeActiveGoalsSummary(activeGoals()));
  const showScheduledShortcut = () => !isFeatureClosed("scheduled");

  const accountName = (id: string) => accountById(id)?.name ?? id;

  const openCreate = () => {
    editingGoal.set(null);
    formOpen.set(true);
  };

  const openEdit = (goal: SavingsGoal) => {
    editingGoal.set(goal);
    formOpen.set(true);
  };

  const archiveGoal = async (goal: SavingsGoal) => {
    if (busyId()) return;
    busyId.set(goal.id);
    try {
      await LedgerSavingsGoal.archiveSavingsGoal(goal.id);
      toastSuccess(t("savingsGoals.msg.archived"));
      await refreshAfterWrite();
    } catch (err) {
      toastError(reportAppError(err));
    } finally {
      busyId.set(null);
    }
  };

  const unarchiveGoal = async (goal: SavingsGoal) => {
    if (busyId()) return;
    busyId.set(goal.id);
    try {
      await LedgerSavingsGoal.unarchiveSavingsGoal(goal.id);
      toastSuccess(t("savingsGoals.msg.unarchived"));
      await refreshAfterWrite();
    } catch (err) {
      if (errorCodeOf(err) === "savings-goal.unarchive-account-conflict") {
        const raw = (err as { params?: unknown } | null)?.params;
        const ids = Array.isArray(raw) ? raw.filter((p): p is string => typeof p === "string") : [];
        const names = ids.map((id) => accountName(id));
        toastError(
          names.length > 0
            ? t("savingsGoals.unarchiveConflict", { names: names.join("、") })
            : reportAppError(err),
        );
      } else {
        toastError(reportAppError(err));
      }
    } finally {
      busyId.set(null);
    }
  };

  const confirmDelete = async () => {
    const target = deleteTarget();
    if (!target || busyId()) return;
    busyId.set(target.id);
    try {
      await LedgerSavingsGoal.deleteSavingsGoal(target.id);
      deleteTarget.set(null);
      toastSuccess(t("savingsGoals.msg.deleted"));
      await refreshAfterWrite();
    } catch (err) {
      toastError(reportAppError(err));
    } finally {
      busyId.set(null);
    }
  };

  const goTransactions = () => navigate("transactions");
  const goScheduled = () => navigate("transfers");

  const renderSavedCell = (row: SavingsGoalProgress) => {
    const pct = goalSavedPercent(row);
    const barPct = amountPrivacyEnabled() ? 0 : Math.max(0, Math.min(100, pct));
    return (
      <View class="flex-1 justify-center gap-1 py-1">
        <Text class="text-[12px] font-medium tabular-nums text-foreground text-right">
          {formatAmountFixed(row.saved_cents, currencyByCode(row.currency_code))}
        </Text>
        <Progress
          value={barPct}
          class="w-full"
          trackClass="h-1.5 rounded-full bg-secondary overflow-hidden"
          indicatorClass={`h-full rounded-full ${row.achieved ? "bg-success" : "bg-primary"}`}
        />
        <Text class="text-[10px] tabular-nums text-muted-foreground text-right">
          {formatPercentValue(pct)}
        </Text>
      </View>
    );
  };

  const renderAccountsCell = (row: SavingsGoalProgress, archived: boolean) => {
    const excluded = new Set(row.excluded_account_ids);
    const visibleIds = archived
      ? row.goal.account_ids
      : row.goal.account_ids.filter((id) => !excluded.has(id));
    const chipHeight = isTouchUi() ? "h-7 px-2" : "h-6 px-2";
    return (
      <View class="flex-1 flex-row flex-wrap items-center content-center gap-1 py-1">
        <If when={visibleIds.length === 0 && (archived || row.goal.account_ids.length === 0)}>
          <Text class="text-[11px] text-muted-foreground">{t("savingsGoals.noAccounts")}</Text>
        </If>
        <Each of={visibleIds} key={(id) => id}>
          {(id) => (
            <Button
              class={`${chipHeight} rounded-[5px] border border-border bg-secondary/50 hover:bg-accent active:bg-accent items-center justify-center`}
              onPress={() => navigate("accounts")}
            >
              <Text class="text-[11px] text-foreground">{accountName(id())}</Text>
            </Button>
          )}
        </Each>
        <If when={!archived && row.unpriced_holdings_count > 0}>
          <Text class="text-[10px] text-muted-foreground">
            {t("savingsGoals.unpricedHoldings", { n: row.unpriced_holdings_count })}
          </Text>
        </If>
        <If when={!archived && row.excluded_account_ids.length > 0}>
          <Button
            testID={`savings-goal-excluded-${row.goal.id}`}
            class={`${chipHeight} rounded-[5px] bg-warning/15 border border-warning/30 items-center justify-center`}
            onPress={() => openEdit(row.goal)}
          >
            <Text class="text-[11px] text-warning">{t("savingsGoals.excludedAccounts")}</Text>
          </Button>
        </If>
      </View>
    );
  };

  const renderStatusCell = (row: SavingsGoalProgress, showPlanHint: boolean) => {
    const overdue = isGoalOverdue(row, todayIsoDate());
    return (
      <View class="flex-1 justify-center gap-0.5 py-1">
        <View
          class={`self-start px-2 h-5 rounded-full border justify-center ${
            overdue
              ? "bg-warning/12 border-warning/30"
              : row.achieved
                ? "bg-success/12 border-success/30"
                : "bg-secondary border-border"
          }`}
        >
          <Text
            class={`text-[10px] font-medium ${
              overdue ? "text-warning" : row.achieved ? "text-success" : "text-muted-foreground"
            }`}
          >
            {overdue
              ? t("savingsGoals.status.overdue")
              : row.achieved
                ? t("savingsGoals.status.achieved")
                : t("savingsGoals.status.inProgress")}
          </Text>
        </View>
        <If when={showPlanHint && row.achieved && row.pace_source === "plan"}>
          <Text class="text-[10px] text-muted-foreground">
            {t("savingsGoals.achievedPlanHint")}
          </Text>
        </If>
      </View>
    );
  };

  const rowActionBtnClass = () =>
    isTouchUi()
      ? "h-8 px-2 rounded-[6px] active:bg-accent disabled:opacity-40 items-center justify-center"
      : "h-7 px-2 rounded-[5px] hover:bg-accent disabled:opacity-40 items-center justify-center";
  const rowDeleteBtnClass = () =>
    isTouchUi()
      ? "h-8 px-2 rounded-[6px] active:bg-destructive/15 disabled:opacity-40 items-center justify-center"
      : "h-7 px-2 rounded-[5px] hover:bg-destructive/12 disabled:opacity-40 items-center justify-center";

  const activeColumns = (): DataTableColumn[] => {
    const today = todayIsoDate();
    const showStatusCol = activeGoals().some((row) => isGoalOverdue(row, today) || row.achieved);
    const cols: DataTableColumn[] = [
      { key: "name", title: t("savingsGoals.columns.name"), width: 140, grow: 1, sortable: true },
      {
        key: "accounts",
        title: t("savingsGoals.columns.accounts"),
        width: 132,
        renderCell: (cell) => {
          const row = sortedActiveGoals()[cell.row];
          return row ? renderAccountsCell(row, false) : <View />;
        },
      },
      {
        key: "target",
        title: t("savingsGoals.columns.target"),
        width: 96,
        align: "end",
        sortable: true,
        renderCell: (cell) => (
          <View class="flex-1 flex-row items-center justify-end">
            <Text class="text-[12px] leading-[18px] tabular-nums text-foreground">{cell.text}</Text>
          </View>
        ),
      },
      {
        key: "saved",
        title: t("savingsGoals.columns.saved"),
        width: 108,
        align: "end",
        sortable: true,
        renderCell: (cell) => {
          const row = sortedActiveGoals()[cell.row];
          return row ? renderSavedCell(row) : <View />;
        },
      },
      {
        key: "remaining",
        title: t("savingsGoals.columns.remaining"),
        width: 96,
        align: "end",
        sortable: true,
        renderCell: (cell) => (
          <View class="flex-1 flex-row items-center justify-end">
            <Text class="text-[12px] leading-[18px] tabular-nums text-foreground">{cell.text}</Text>
          </View>
        ),
      },
      {
        key: "projection",
        title: t("savingsGoals.columns.projection"),
        width: 152,
        renderCell: (cell) => {
          const row = sortedActiveGoals()[cell.row];
          if (!row) return <View />;
          const lines = buildGoalProjectionLines(row, currencyByCode(row.currency_code));
          return (
            <View class="flex-1 justify-center gap-0.5 py-1 pl-2.5">
              <Each of={lines} key={(l) => l.text}>
                {(l) => {
                  const line = l();
                  return (
                    <Text
                      class={`text-[10px] leading-[14px] ${
                        line.tone === "success"
                          ? "text-success"
                          : line.tone === "error"
                            ? "text-destructive"
                            : "text-muted-foreground"
                      }`}
                    >
                      {line.text}
                    </Text>
                  );
                }}
              </Each>
            </View>
          );
        },
      },
      { key: "deadline", title: t("savingsGoals.columns.deadline"), width: 88, sortable: true },
    ];
    if (showStatusCol) {
      cols.push({
        key: "status",
        title: t("savingsGoals.columns.status"),
        width: 72,
        sortable: true,
        renderCell: (cell) => {
          const row = sortedActiveGoals()[cell.row];
          return row ? renderStatusCell(row, true) : <View />;
        },
      });
    }
    cols.push({
      key: "actions",
      title: t("savingsGoals.columns.actions"),
      width: isTouchUi() ? 156 : 138,
      renderCell: (cell) => {
        const row = sortedActiveGoals()[cell.row];
        if (!row) return <View />;
        const busy = () => busyId() === row.goal.id;
        return (
          <View class="flex-1 flex-row items-center gap-1">
            <Button
              testID={`savings-goal-edit-${row.goal.id}`}
              class={rowActionBtnClass()}
              onPress={() => openEdit(row.goal)}
            >
              <Text class="text-[12px] text-primary">{t("savingsGoals.actions.edit")}</Text>
            </Button>
            <Button
              testID={`savings-goal-archive-${row.goal.id}`}
              disabled={busy()}
              class={rowActionBtnClass()}
              onPress={() => {
                void archiveGoal(row.goal);
              }}
            >
              <Text class="text-[12px] text-foreground">{t("savingsGoals.actions.archive")}</Text>
            </Button>
            <Button
              testID={`savings-goal-delete-${row.goal.id}`}
              disabled={busy()}
              class={rowDeleteBtnClass()}
              onPress={() => deleteTarget.set(row.goal)}
            >
              <Text class="text-[12px] text-destructive">{t("savingsGoals.actions.delete")}</Text>
            </Button>
          </View>
        );
      },
    });
    return cols;
  };

  const archivedColumns = (): DataTableColumn[] => [
    { key: "name", title: t("savingsGoals.columns.name"), width: 160, grow: 1, sortable: true },
    {
      key: "accounts",
      title: t("savingsGoals.columns.accounts"),
      width: 180,
      renderCell: (cell) => {
        const row = sortedArchivedGoals()[cell.row];
        return row ? renderAccountsCell(row, true) : <View />;
      },
    },
    {
      key: "target",
      title: t("savingsGoals.columns.target"),
      width: 112,
      align: "end",
      sortable: true,
      renderCell: (cell) => (
        <View class="flex-1 flex-row items-center justify-end">
          <Text class="text-[12px] leading-[18px] tabular-nums text-foreground">{cell.text}</Text>
        </View>
      ),
    },
    {
      key: "saved",
      title: t("savingsGoals.columns.saved"),
      width: 120,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const row = sortedArchivedGoals()[cell.row];
        return row ? renderSavedCell(row) : <View />;
      },
    },
    { key: "deadline", title: t("savingsGoals.columns.deadline"), width: 96, sortable: true },
    {
      key: "status",
      title: t("savingsGoals.columns.status"),
      width: 88,
      sortable: true,
      renderCell: (cell) => {
        const row = sortedArchivedGoals()[cell.row];
        return row ? renderStatusCell(row, false) : <View />;
      },
    },
    {
      key: "actions",
      title: t("savingsGoals.columns.actions"),
      width: isTouchUi() ? 160 : 140,
      renderCell: (cell) => {
        const row = sortedArchivedGoals()[cell.row];
        if (!row) return <View />;
        const busy = () => busyId() === row.goal.id;
        return (
          <View class="flex-1 flex-row items-center gap-1">
            <Button
              testID={`savings-goal-unarchive-${row.goal.id}`}
              disabled={busy()}
              class={rowActionBtnClass()}
              onPress={() => {
                void unarchiveGoal(row.goal);
              }}
            >
              <Text class="text-[12px] text-primary">{t("savingsGoals.actions.unarchive")}</Text>
            </Button>
            <Button
              testID={`savings-goal-delete-${row.goal.id}`}
              disabled={busy()}
              class={rowDeleteBtnClass()}
              onPress={() => deleteTarget.set(row.goal)}
            >
              <Text class="text-[12px] text-destructive">{t("savingsGoals.actions.delete")}</Text>
            </Button>
          </View>
        );
      },
    },
  ];

  const toRows = (list: SavingsGoalProgress[]) =>
    list.map((row) => ({
      id: row.goal.id,
      name: row.goal.name,
      accounts: "",
      target: formatAmountFixed(row.goal.target_amount_cents, currencyByCode(row.currency_code)),
      saved: "",
      remaining: formatAmountFixed(row.remaining_cents, currencyByCode(row.currency_code)),
      projection: "",
      deadline: row.goal.deadline ?? "—",
      status: "",
      actions: "",
    }));

  const renderMobileGoalCard = (row: SavingsGoalProgress, archived: boolean) => {
    const pct = goalSavedPercent(row);
    const barPct = amountPrivacyEnabled() ? 0 : Math.max(0, Math.min(100, pct));
    const cur = currencyByCode(row.currency_code);
    const overdue = !archived && isGoalOverdue(row, todayIsoDate());
    const excluded = new Set(row.excluded_account_ids);
    const visibleIds = archived
      ? row.goal.account_ids
      : row.goal.account_ids.filter((id) => !excluded.has(id));
    const lines = archived ? [] : buildGoalProjectionLines(row, cur);
    const busy = () => busyId() === row.goal.id;

    return (
      <View
        testID={`savings-goal-card-${row.goal.id}`}
        class="rounded-[12px] border border-border bg-card p-3.5 gap-2.5"
      >
        <View class="flex-row items-center justify-between gap-2 min-w-0">
          <Text class="text-[15px] font-semibold text-card-foreground truncate flex-1 min-w-0">
            {row.goal.name}
          </Text>
          <View
            class={`px-2 h-5 rounded-full border flex-row items-center shrink-0 ${
              overdue
                ? "bg-warning/12 border-warning/30"
                : row.achieved
                  ? "bg-success/12 border-success/30"
                  : "bg-secondary border-border"
            }`}
          >
            <Text
              class={`text-[10px] font-medium whitespace-nowrap ${
                overdue ? "text-warning" : row.achieved ? "text-success" : "text-muted-foreground"
              }`}
            >
              {overdue
                ? t("savingsGoals.status.overdue")
                : row.achieved
                  ? t("savingsGoals.status.achieved")
                  : t("savingsGoals.status.inProgress")}
            </Text>
          </View>
        </View>

        <View class="gap-1.5">
          <View class="flex-row items-baseline justify-between gap-2">
            <View class="flex-row items-baseline gap-1 min-w-0 flex-1">
              <Text
                class={`text-[18px] font-semibold tabular-nums whitespace-nowrap ${
                  row.achieved ? "text-success" : "text-foreground"
                }`}
              >
                {formatAmountFixed(row.saved_cents, cur)}
              </Text>
              <Text class="text-[12px] tabular-nums text-muted-foreground whitespace-nowrap">
                / {formatAmountFixed(row.goal.target_amount_cents, cur)}
              </Text>
            </View>
            <Text
              class={`text-[13px] font-semibold tabular-nums shrink-0 ${
                row.achieved ? "text-success" : "text-primary"
              }`}
            >
              {formatPercentValue(pct)}
            </Text>
          </View>
          <Progress
            value={barPct}
            class="w-full"
            trackClass="h-2 rounded-full bg-secondary overflow-hidden"
            indicatorClass={`h-full rounded-full ${row.achieved ? "bg-success" : "bg-primary"}`}
          />
        </View>

        <View class="flex-row flex-wrap items-center gap-1.5">
          <If when={visibleIds.length === 0 && (archived || row.goal.account_ids.length === 0)}>
            <Text class="text-[11px] text-muted-foreground">{t("savingsGoals.noAccounts")}</Text>
          </If>
          <Each of={visibleIds} key={(id) => id}>
            {(id) => (
              <Button
                class="px-2 h-6 rounded-[5px] border border-border bg-secondary/50 active:bg-accent items-center justify-center"
                onPress={() => navigate("accounts")}
              >
                <Text class="text-[11px] text-foreground">{accountName(id())}</Text>
              </Button>
            )}
          </Each>
          <If when={!archived && row.remaining_cents > 0}>
            <Text class="text-[11px] text-muted-foreground tabular-nums">
              {t("savingsGoals.columns.remaining")} {formatAmountFixed(row.remaining_cents, cur)}
            </Text>
          </If>
          <If when={row.goal.deadline !== null && row.goal.deadline !== undefined}>
            <Text class="text-[11px] text-muted-foreground tabular-nums">
              · {row.goal.deadline}
            </Text>
          </If>
          <If when={!archived && row.unpriced_holdings_count > 0}>
            <Text class="text-[11px] text-muted-foreground">
              {t("savingsGoals.unpricedHoldings", { n: row.unpriced_holdings_count })}
            </Text>
          </If>
          <If when={!archived && row.excluded_account_ids.length > 0}>
            <Button
              testID={`savings-goal-excluded-${row.goal.id}`}
              class="px-1.5 h-6 rounded-[5px] bg-warning/15 border border-warning/30 items-center justify-center"
              onPress={() => openEdit(row.goal)}
            >
              <Text class="text-[10px] text-warning">{t("savingsGoals.excludedAccounts")}</Text>
            </Button>
          </If>
        </View>

        <If when={!archived && lines.length > 0}>
          <View class="gap-0.5">
            <Each of={lines} key={(l) => l.text}>
              {(l) => {
                const line = l();
                return (
                  <Text
                    class={`text-[11px] leading-[16px] ${
                      line.tone === "success"
                        ? "text-success"
                        : line.tone === "error"
                          ? "text-destructive"
                          : "text-muted-foreground"
                    }`}
                  >
                    {line.text}
                  </Text>
                );
              }}
            </Each>
          </View>
        </If>

        <If when={!archived && row.achieved && row.pace_source === "plan"}>
          <Text class="text-[11px] text-muted-foreground">
            {t("savingsGoals.achievedPlanHint")}
          </Text>
        </If>

        <View class="border-t border-border/50 pt-2 flex-row items-center justify-end gap-2">
          <If when={!archived}>
            <Button
              testID={`savings-goal-edit-${row.goal.id}`}
              class="min-h-12 py-1 px-3 rounded-[6px] border border-border bg-card active:bg-accent items-center justify-center"
              onPress={() => openEdit(row.goal)}
            >
              <Text class="text-[12px] font-medium text-primary">
                {t("savingsGoals.actions.edit")}
              </Text>
            </Button>
            <Button
              testID={`savings-goal-archive-${row.goal.id}`}
              disabled={busy()}
              class="min-h-12 py-1 px-3 rounded-[6px] border border-border bg-card active:bg-accent disabled:opacity-40 items-center justify-center"
              onPress={() => {
                void archiveGoal(row.goal);
              }}
            >
              <Text class="text-[12px] text-foreground">{t("savingsGoals.actions.archive")}</Text>
            </Button>
          </If>
          <If when={archived}>
            <Button
              testID={`savings-goal-unarchive-${row.goal.id}`}
              disabled={busy()}
              class="min-h-12 py-1 px-3 rounded-[6px] border border-border bg-card active:bg-accent disabled:opacity-40 items-center justify-center"
              onPress={() => {
                void unarchiveGoal(row.goal);
              }}
            >
              <Text class="text-[12px] font-medium text-primary">
                {t("savingsGoals.actions.unarchive")}
              </Text>
            </Button>
          </If>
          <Button
            testID={`savings-goal-delete-${row.goal.id}`}
            disabled={busy()}
            class="min-h-12 py-1 px-3 rounded-[6px] border border-destructive/30 bg-destructive/10 active:bg-destructive/20 disabled:opacity-40 items-center justify-center"
            onPress={() => deleteTarget.set(row.goal)}
          >
            <Text class="text-[12px] font-medium text-destructive">
              {t("savingsGoals.actions.delete")}
            </Text>
          </Button>
        </View>
      </View>
    );
  };

  const capabilityTags = () => [
    t("savingsGoals.empty.capabilities.multiAccount"),
    t("savingsGoals.empty.capabilities.balanceProgress"),
    t("savingsGoals.empty.capabilities.paceProjection"),
  ];

  const isEmptyGuide = () => goals().length === 0 && status() !== "loading" && status() !== "error";

  return (
    <View testID="view-savingsGoals" class="flex-1 min-h-0">
      <If when={isEmptyGuide()}>
        <View class="flex-1 min-h-0 items-center justify-center p-4">
          <View
            testID="savings-goal-empty-guide"
            class="w-full max-w-[560px] rounded-[12px] border border-border bg-card p-6 gap-4 items-center"
          >
            <Text class="text-[18px] font-semibold text-card-foreground text-center">
              {t("savingsGoals.empty.title")}
            </Text>
            <Text class="text-[13px] text-muted-foreground text-center">
              {t("savingsGoals.empty.subtitle")}
            </Text>
            <View class="flex-row flex-wrap gap-2 justify-center">
              <Each of={capabilityTags()} key={(tag) => tag}>
                {(tag) => (
                  <View class="px-2.5 py-1 rounded-full border border-border bg-secondary/50">
                    <Text class="text-[11px] text-muted-foreground">{tag()}</Text>
                  </View>
                )}
              </Each>
            </View>
            <View class="flex-row flex-wrap gap-2 justify-center pt-1">
              <Button
                testID="savings-goal-new"
                class="h-8 px-4 rounded-[6px] bg-primary flex-row items-center justify-center gap-1.5"
                onPress={openCreate}
              >
                <ActionIcon name="plus" tone="onPrimary" size={13} />
                <Text class="text-[12px] font-medium text-primary-foreground">
                  {t("savingsGoals.newButton")}
                </Text>
              </Button>
              <Button
                testID="savings-goal-empty-guide-btn"
                class="h-8 px-3 rounded-[6px] border border-border bg-secondary flex-row items-center justify-center gap-1.5"
                onPress={() => guideOpen.set(true)}
              >
                <ActionIcon name="help" tone="muted" size={13} />
                <Text class="text-[12px] text-secondary-foreground">
                  {t("savingsGoals.actions.howItWorks")}
                </Text>
              </Button>
            </View>
          </View>
        </View>
      </If>

      <If when={!isEmptyGuide()}>
        <Scroll class="flex-1 min-h-0">
          <View class={isMobileTier() ? "gap-4 pb-6" : "gap-4 pb-6 pr-2"}>
            <If when={lastCreatedName() !== null}>
              <View
                testID="savings-goal-created-next-steps"
                class="rounded-[10px] border border-success/40 bg-success/10 p-3.5 gap-2"
              >
                <View class="flex-row items-center justify-between">
                  <Text class="text-[13px] font-semibold text-success">
                    {t("savingsGoals.nextSteps.createdTitle", { name: lastCreatedName() ?? "" })}
                  </Text>
                  <Button
                    class="w-6 h-6 items-center justify-center rounded-[4px] hover:bg-success/20"
                    onPress={() => lastCreatedName.set(null)}
                  >
                    <Text class="text-[12px] text-success">×</Text>
                  </Button>
                </View>
                <Text class="text-[12px] text-foreground">
                  {t("savingsGoals.nextSteps.createdBody")}
                </Text>
                <View class="flex-row flex-wrap gap-2">
                  <Button
                    testID="savings-goal-next-transactions"
                    class="h-7 px-3 rounded-[6px] border border-primary/40 bg-card hover:bg-accent items-center justify-center"
                    onPress={goTransactions}
                  >
                    <Text class="text-[12px] text-primary">
                      {t("savingsGoals.actions.goToTransactions")}
                    </Text>
                  </Button>
                  <If when={showScheduledShortcut()}>
                    <Button
                      testID="savings-goal-next-scheduled"
                      class="h-7 px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
                      onPress={goScheduled}
                    >
                      <Text class="text-[12px] text-foreground">
                        {t("savingsGoals.actions.goToScheduledTransfers")}
                      </Text>
                    </Button>
                  </If>
                </View>
              </View>
            </If>

            <If when={status() === "loading" && goals().length === 0}>
              <SlotSkeleton rows={4} height={180} />
            </If>

            <If when={status() === "error" && goals().length === 0}>
              <SlotAlert
                testID="savings-goal-load-error"
                message={error() ?? ""}
                onRetry={() => {
                  void refresh();
                }}
                retryTestID="savings-goal-retry"
              />
            </If>

            <If when={goals().length > 0}>
              <View class="gap-3">
                <If when={activeSummary() !== null}>
                  <If
                    when={isPhoneTier()}
                    else={
                      <View testID="savings-goal-summary" class="flex-row flex-wrap gap-3">
                        <View class="flex-[0.6] min-w-[96px] rounded-[12px] border border-border bg-card p-4 gap-1">
                          <Text class="text-[12px] text-muted-foreground">
                            {t("savingsGoals.summary.inProgress")}
                          </Text>
                          <Text
                            testID="savings-goal-summary-count"
                            class="text-[20px] font-semibold tabular-nums text-card-foreground"
                          >
                            {activeSummary()!.count}
                          </Text>
                        </View>
                        <View class="flex-[1.2] min-w-[160px] rounded-[12px] border border-border bg-card p-4 gap-1">
                          <Text class="text-[12px] text-muted-foreground">
                            {t("savingsGoals.summary.totalSaved")}
                          </Text>
                          <Text
                            testID="savings-goal-summary-saved"
                            class="text-[20px] font-semibold tabular-nums text-card-foreground"
                          >
                            {formatAmountFixed(
                              activeSummary()!.savedCents,
                              currencyByCode(activeSummary()!.currencyCode),
                            )}
                          </Text>
                        </View>
                        <View class="flex-[1.2] min-w-[160px] rounded-[12px] border border-border bg-card p-4 gap-1">
                          <Text class="text-[12px] text-muted-foreground">
                            {t("savingsGoals.summary.totalTarget")}
                          </Text>
                          <Text
                            testID="savings-goal-summary-target"
                            class="text-[20px] font-semibold tabular-nums text-card-foreground"
                          >
                            {formatAmountFixed(
                              activeSummary()!.targetCents,
                              currencyByCode(activeSummary()!.currencyCode),
                            )}
                          </Text>
                        </View>
                        <View class="flex-[1.2] min-w-[160px] rounded-[12px] border border-border bg-card p-4 gap-1">
                          <Text class="text-[12px] text-muted-foreground">
                            {t("savingsGoals.summary.totalRemaining")}
                          </Text>
                          <Text
                            testID="savings-goal-summary-remaining"
                            class="text-[20px] font-semibold tabular-nums text-card-foreground"
                          >
                            {formatAmountFixed(
                              activeSummary()!.remainingCents,
                              currencyByCode(activeSummary()!.currencyCode),
                            )}
                          </Text>
                        </View>
                        <View class="flex-[1.3] min-w-[170px] rounded-[12px] border border-border bg-card p-4 gap-1">
                          <Text class="text-[12px] text-muted-foreground">
                            {t("savingsGoals.summary.overallProgress")}
                          </Text>
                          <View class="flex-row items-center gap-3">
                            <Text
                              testID="savings-goal-summary-percent"
                              class="text-[20px] font-semibold tabular-nums text-card-foreground shrink-0"
                            >
                              {formatPercentValue(activeSummary()!.percent)}
                            </Text>
                            <Progress
                              testID="savings-goal-summary-progress"
                              value={
                                amountPrivacyEnabled()
                                  ? 0
                                  : Math.max(0, Math.min(100, activeSummary()!.percent))
                              }
                              class="flex-1 min-w-[48px]"
                              trackClass="h-1.5 w-full rounded-full bg-secondary overflow-hidden"
                              indicatorClass={`h-full rounded-full ${
                                activeSummary()!.percent >= 100 ? "bg-success" : "bg-primary"
                              }`}
                            />
                          </View>
                        </View>
                      </View>
                    }
                  >
                    <View
                      testID="savings-goal-summary"
                      class="rounded-[12px] border border-border bg-card p-4 gap-3"
                    >
                      <View class="gap-1">
                        <View class="flex-row items-center justify-between gap-2">
                          <Text class="text-[12px] text-muted-foreground">
                            {t("savingsGoals.summary.totalSaved")}
                          </Text>
                          <View class="px-2 h-5 rounded-full bg-secondary flex-row items-center gap-1">
                            <Text class="text-[11px] text-muted-foreground">
                              {t("savingsGoals.summary.inProgress")}
                            </Text>
                            <Text
                              testID="savings-goal-summary-count"
                              class="text-[11px] font-semibold tabular-nums text-foreground"
                            >
                              {activeSummary()!.count}
                            </Text>
                          </View>
                        </View>
                        <Text
                          testID="savings-goal-summary-saved"
                          class="text-[26px] font-semibold tabular-nums text-card-foreground"
                        >
                          {formatAmountFixed(
                            activeSummary()!.savedCents,
                            currencyByCode(activeSummary()!.currencyCode),
                          )}
                        </Text>
                      </View>

                      <View class="flex-row items-center gap-2.5">
                        <View class="flex-1">
                          <Progress
                            value={
                              amountPrivacyEnabled()
                                ? 0
                                : Math.max(0, Math.min(100, activeSummary()!.percent))
                            }
                            class="w-full"
                            trackClass="h-2 rounded-full bg-secondary overflow-hidden"
                            indicatorClass={`h-full rounded-full ${
                              activeSummary()!.percent >= 100 ? "bg-success" : "bg-primary"
                            }`}
                          />
                        </View>
                        <Text
                          testID="savings-goal-summary-percent"
                          class="text-[13px] font-semibold tabular-nums text-primary shrink-0"
                        >
                          {formatPercentValue(activeSummary()!.percent)}
                        </Text>
                      </View>

                      <View class="border-t border-border/50 pt-2.5 flex-row gap-3">
                        <View class="flex-1 min-w-0 gap-0.5">
                          <Text class="text-[11px] text-muted-foreground">
                            {t("savingsGoals.summary.totalTarget")}
                          </Text>
                          <Text
                            testID="savings-goal-summary-target"
                            class="text-[15px] font-semibold tabular-nums text-card-foreground"
                          >
                            {formatAmountFixed(
                              activeSummary()!.targetCents,
                              currencyByCode(activeSummary()!.currencyCode),
                            )}
                          </Text>
                        </View>
                        <View class="flex-1 min-w-0 gap-0.5">
                          <Text class="text-[11px] text-muted-foreground">
                            {t("savingsGoals.summary.totalRemaining")}
                          </Text>
                          <Text
                            testID="savings-goal-summary-remaining"
                            class="text-[15px] font-semibold tabular-nums text-card-foreground"
                          >
                            {formatAmountFixed(
                              activeSummary()!.remainingCents,
                              currencyByCode(activeSummary()!.currencyCode),
                            )}
                          </Text>
                        </View>
                      </View>
                    </View>
                  </If>
                </If>

                <If when={isPhoneTier()}>
                  <View testID="savings-goal-shortcuts" class="flex-row items-center gap-2">
                    <Button
                      testID="savings-goal-shortcut-transactions"
                      class="flex-1 h-9 px-3 rounded-[8px] border border-border bg-card active:bg-accent items-center justify-center"
                      onPress={goTransactions}
                    >
                      <Text class="text-[12px] font-medium text-primary whitespace-nowrap">
                        {t("savingsGoals.actions.goToTransactions")}
                      </Text>
                    </Button>
                    <If when={showScheduledShortcut()}>
                      <Button
                        testID="savings-goal-shortcut-scheduled"
                        class="flex-1 h-9 px-3 rounded-[8px] border border-border bg-card active:bg-accent items-center justify-center"
                        onPress={goScheduled}
                      >
                        <Text class="text-[12px] text-foreground whitespace-nowrap">
                          {t("savingsGoals.actions.goToScheduledTransfers")}
                        </Text>
                      </Button>
                    </If>
                  </View>
                </If>

                <If
                  when={isPhoneTier()}
                  else={
                    <DashboardCard
                      testID="savings-goal-active-card"
                      title={
                        <Text class="text-[14px] font-semibold text-card-foreground">
                          {t("savingsGoals.inProgressTitle")}
                        </Text>
                      }
                      extra={
                        <View class="flex-row items-center gap-2">
                          <View testID="savings-goal-shortcuts" class="flex-row items-center gap-2">
                            <Button
                              testID="savings-goal-shortcut-transactions"
                              class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent active:bg-accent items-center justify-center"
                              onPress={goTransactions}
                            >
                              <Text class="text-[12px] font-medium text-primary whitespace-nowrap">
                                {t("savingsGoals.actions.goToTransactions")}
                              </Text>
                            </Button>
                            <If when={showScheduledShortcut()}>
                              <Button
                                testID="savings-goal-shortcut-scheduled"
                                class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent active:bg-accent items-center justify-center"
                                onPress={goScheduled}
                              >
                                <Text class="text-[12px] text-foreground whitespace-nowrap">
                                  {t("savingsGoals.actions.goToScheduledTransfers")}
                                </Text>
                              </Button>
                            </If>
                          </View>
                          <View class="w-[1px] h-4 bg-border" />
                          <Button
                            testID="savings-goal-guide-btn"
                            class="h-8 px-3 rounded-[6px] border border-border bg-secondary hover:bg-accent active:bg-accent flex-row items-center justify-center gap-1.5"
                            onPress={() => guideOpen.set(true)}
                          >
                            <ActionIcon name="help" tone="muted" size={13} />
                            <Text class="text-[12px] text-secondary-foreground">
                              {t("savingsGoals.actions.howItWorks")}
                            </Text>
                          </Button>
                          <Button
                            testID="savings-goal-new"
                            class="h-8 px-3 rounded-[6px] bg-primary flex-row items-center justify-center gap-1.5"
                            onPress={openCreate}
                          >
                            <ActionIcon name="plus" tone="onPrimary" size={13} />
                            <Text class="text-[12px] font-medium text-primary-foreground">
                              {t("savingsGoals.newButton")}
                            </Text>
                          </Button>
                        </View>
                      }
                    >
                      <If when={status() === "error"}>
                        <SlotAlert
                          testID="savings-goal-load-error"
                          message={error() ?? ""}
                          onRetry={() => {
                            void refresh();
                          }}
                          retryTestID="savings-goal-retry"
                        />
                      </If>
                      <ScrollableDataTable
                        testID="savings-goals-table"
                        columns={activeColumns()}
                        data={toRows(sortedActiveGoals())}
                        sort={activeSort()}
                        onSortChange={(e) => activeSort.set(e.sort)}
                        rowHeight={56}
                        headerHeight={32}
                        stripe
                        class="w-full"
                        style={{
                          height: scaledDataTableHeight({
                            rowCount: activeGoals().length,
                            rowHeight: 56,
                            headerHeight: 32,
                            minHeight: 160,
                            maxHeight: 520,
                          }),
                        }}
                        classes={{
                          header: "bg-muted/60 border-b border-border/80",
                          headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                          row: "border-b border-border/40",
                          rowOdd: "bg-muted/25",
                          rowHover: "bg-accent/50",
                          cell: "text-[12px] text-foreground px-2.5",
                        }}
                        empty={
                          <View testID="savings-goal-active-empty" class="py-8 items-center">
                            <Text class="text-[12px] text-muted-foreground">
                              {t("savingsGoals.activeEmpty")}
                            </Text>
                          </View>
                        }
                      />
                    </DashboardCard>
                  }
                >
                  <View testID="savings-goal-active-card" class="gap-2.5">
                    <View class="flex-row items-center justify-between gap-2 px-0.5">
                      <Text class="text-[14px] font-semibold text-foreground">
                        {t("savingsGoals.inProgressTitle")}
                      </Text>
                      <View class="flex-row items-center gap-2">
                        <Button
                          testID="savings-goal-guide-btn"
                          class="h-8 px-2.5 rounded-[6px] border border-border bg-secondary active:bg-accent flex-row items-center justify-center gap-1"
                          onPress={() => guideOpen.set(true)}
                        >
                          <ActionIcon name="help" tone="muted" size={13} />
                          <Text class="text-[12px] text-secondary-foreground whitespace-nowrap">
                            {t("savingsGoals.actions.howItWorks")}
                          </Text>
                        </Button>
                        <Button
                          testID="savings-goal-new"
                          class="h-8 px-3 rounded-[6px] bg-primary flex-row items-center justify-center gap-1"
                          onPress={openCreate}
                        >
                          <ActionIcon name="plus" tone="onPrimary" size={13} />
                          <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                            {t("savingsGoals.newButton")}
                          </Text>
                        </Button>
                      </View>
                    </View>

                    <If when={status() === "error"}>
                      <SlotAlert
                        testID="savings-goal-load-error"
                        message={error() ?? ""}
                        onRetry={() => {
                          void refresh();
                        }}
                        retryTestID="savings-goal-retry"
                      />
                    </If>

                    <If
                      when={activeGoals().length === 0}
                      else={
                        <View testID="savings-goals-mobile-list" class="gap-2.5">
                          <Each of={activeGoals()} key={(row) => row.goal.id}>
                            {(row) => renderMobileGoalCard(row(), false)}
                          </Each>
                        </View>
                      }
                    >
                      <View
                        testID="savings-goal-active-empty"
                        class="py-8 rounded-[12px] border border-border bg-card items-center"
                      >
                        <Text class="text-[12px] text-muted-foreground">
                          {t("savingsGoals.activeEmpty")}
                        </Text>
                      </View>
                    </If>
                  </View>
                </If>

                <If when={archivedGoals().length > 0}>
                  <View
                    testID="savings-goal-archived-card"
                    class="rounded-[12px] border border-border bg-card overflow-hidden"
                  >
                    <View class="px-4 py-2.5 flex-row items-center justify-between gap-2">
                      <View class="flex-row items-center gap-1.5">
                        <Button
                          testID="savings-goal-archived-toggle"
                          class="h-8 px-2 rounded-[6px] hover:bg-accent flex-row items-center gap-1.5 justify-center"
                          onPress={() => archivedExpanded.set(!archivedExpanded())}
                        >
                          <Text class="text-[12px] font-semibold text-muted-foreground">
                            {archivedExpanded() ? "▾" : "▸"} {t("savingsGoals.archivedTitle")} (
                            {archivedGoals().length})
                          </Text>
                        </Button>
                        <InfoTip
                          name="savings-goal-archived-tip"
                          text={t("savingsGoals.archivedTip")}
                          ariaLabel={t("savingsGoals.archivedTipAria")}
                          testID="savings-goal-archived-tip"
                        />
                      </View>
                    </View>
                    <If when={archivedExpanded()}>
                      <If
                        when={isPhoneTier()}
                        else={
                          <View class="border-t border-border/70">
                            <ScrollableDataTable
                              testID="savings-goals-archived-table"
                              columns={archivedColumns()}
                              data={toRows(sortedArchivedGoals())}
                              sort={archivedSort()}
                              onSortChange={(e) => archivedSort.set(e.sort)}
                              rowHeight={48}
                              headerHeight={32}
                              class="w-full"
                              style={{
                                height: scaledDataTableHeight({
                                  rowCount: archivedGoals().length,
                                  rowHeight: 48,
                                  headerHeight: 32,
                                  borderAllowance: 2,
                                  minHeight: 120,
                                  maxHeight: 360,
                                }),
                              }}
                              classes={{
                                header: "bg-muted/60 border-b border-border/80",
                                headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                                row: "border-b border-border/40",
                                cell: "text-[12px] text-foreground px-2.5",
                              }}
                            />
                          </View>
                        }
                      >
                        <View
                          testID="savings-goals-archived-mobile-list"
                          class="border-t border-border/70 p-2.5 gap-2.5 bg-background/40"
                        >
                          <Each of={archivedGoals()} key={(row) => row.goal.id}>
                            {(row) => renderMobileGoalCard(row(), true)}
                          </Each>
                        </View>
                      </If>
                    </If>
                  </View>
                </If>
              </View>
            </If>
          </View>
        </Scroll>
      </If>

      <SavingsGoalFormModal
        open={formOpen}
        editing={editingGoal}
        activeGoals={activeGoals}
        onOpenChange={(next) => formOpen.set(next)}
        onCreated={(payload) => {
          lastCreatedName.set(payload.name);
          void refreshAfterWrite();
        }}
        onUpdated={() => {
          void refreshAfterWrite();
        }}
      />

      <SavingsGoalGuideModal
        open={guideOpen}
        showScheduledShortcut={showScheduledShortcut}
        onOpenChange={(next) => guideOpen.set(next)}
        onGoTransactions={goTransactions}
        onGoScheduled={goScheduled}
      />

      <AppDialog
        name="savings-goal-delete"
        testID="savings-goal-delete-dialog"
        open={() => deleteTarget() !== null}
        onOpenChange={(next) => {
          if (!next && !busyId()) deleteTarget.set(null);
        }}
      >
        <ModalCard testID="savings-goal-delete-dialog-card" width={420} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("savingsGoals.msg.deleteConfirmTitle")}
          </Text>
          <If when={deleteTarget() !== null}>
            <Text class="text-[12px] text-muted-foreground leading-[18px]">
              {t("savingsGoals.msg.deleteConfirmContent", {
                name: deleteTarget()!.name,
              })}
            </Text>
          </If>
          <View class="flex-row items-center justify-end gap-2 pt-1">
            <Button
              disabled={busyId() !== null}
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center`}
              onPress={() => deleteTarget.set(null)}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {t("savingsGoals.form.cancel")}
              </Text>
            </Button>
            <Button
              testID="savings-goal-delete-confirm"
              disabled={busyId() !== null}
              class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-destructive items-center justify-center`}
              onPress={() => {
                void confirmDelete();
              }}
            >
              <Text class="text-[12px] font-medium text-destructive-foreground">
                {t("savingsGoals.actions.delete")}
              </Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>
    </View>
  );
}
