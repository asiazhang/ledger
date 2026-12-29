import { cleanup, signal, Text, View } from "nsh";
import { Button, DataTable, Tab, Tabs, type DataTableColumn } from "nsh/base";
import { LedgerScheduled } from "../../api";
import { ActionIcon } from "../../components";
import { vt as t } from "../viewText";
import { formatAmount } from "../../money";
import { autoExecutionEnabled } from "../../state/appStore";
import { reportAppError } from "../../state/desktop";
import {
  accountById,
  currencyByCode,
  merchantById,
  onLedgerEvent,
} from "../../state/referenceStore";
import { showShortcutHints } from "../../state/responsive";
import {
  currentRoute,
  currentRouteName,
  groupMoreIdOf,
  navigate,
  setRouteQuery,
} from "../../state/router";
import { onTabShortcut, tabShortcutHint } from "../../state/shortcuts";
import { toastSuccess } from "../../state/toast";
import type { ScheduledKind, ScheduledTransactionWithExt } from "../../types";
import { PlanDetailModal } from "./PlanDetailModal";
import { ScheduledPlanModal } from "./ScheduledPlanModal";
import {
  KIND_TO_TAB,
  SCHEDULED_TABS,
  TAB_TO_KIND,
  canTogglePauseResume,
  computeDueRelative,
  formatNextCharge,
  isScheduledTab,
  recurrenceLabel,
  statusBadgeClass,
  statusLabel,
  type ScheduledTab,
} from "./scheduledHelpers";
import { SubscriptionSpendPanel } from "./SubscriptionSpendPanel";

interface PlanTableRow {
  id: string;
  label: string;
  account: string;
  to_account: string;
  amount: string;
  total_amount: string;
  occurrences: string;
  cycle: string;
  next_charge: string;
  status: string;
  actions: string;
}

export function ScheduledView(props: { embedded?: boolean }) {
  const localTab = signal<ScheduledTab>("subscriptions");
  const plans = signal<ScheduledTransactionWithExt[]>([]);
  const loading = signal(false);
  const loadError = signal<string | null>(null);
  const refreshTick = signal(0);

  const modalOpen = signal(false);
  const editingPlan = signal<ScheduledTransactionWithExt | null>(null);
  const detailPlanId = signal<string | null>(null);

  let mounted = true;
  let lastHandledFocus: string | null = null;

  const activeTab = (): ScheduledTab => {
    if (props.embedded) return localTab();
    const q = currentRoute().query?.tab;
    return isScheduledTab(q) ? q : "subscriptions";
  };

  const setTab = (tab: ScheduledTab) => {
    if (props.embedded) {
      if (localTab() === tab) return;
      localTab.set(tab);
      return;
    }
    if (activeTab() === tab) return;
    setRouteQuery({ tab });
  };

  const loadPlans = async () => {
    loading.set(true);
    loadError.set(null);
    try {
      const list =
        (await LedgerScheduled.listScheduledTransactions()) as ScheduledTransactionWithExt[];
      if (!mounted) return;
      plans.set(list);
      const focusId = currentRoute().query?.focus;
      if (focusId && focusId !== lastHandledFocus) {
        lastHandledFocus = focusId;
        const hit = list.find((p) => p.core.id === focusId);
        if (hit) setTab(KIND_TO_TAB[hit.core.kind]);
      }
      refreshTick.set(refreshTick() + 1);
    } catch (err) {
      if (!mounted) return;
      loadError.set(reportAppError(err));
    } finally {
      if (mounted) loading.set(false);
    }
  };

  void loadPlans();

  const off = onLedgerEvent((ev) => {
    if (ev.event === "ledger:changed" || ev.event === "ledger:scheduled-catch-up") {
      void loadPlans();
    }
  });
  const tabLevel = props.embedded ? 2 : 1;
  const offTabShortcut = onTabShortcut(tabLevel, (index) => {
    if (props.embedded) {
      if (groupMoreIdOf(currentRouteName()) === null) return;
    } else if (currentRouteName() !== "scheduled") {
      return;
    }
    const target = SCHEDULED_TABS[index];
    if (target) setTab(target);
  });
  cleanup(() => {
    mounted = false;
    off();
    offTabShortcut();
  });

  const activeKind = (): ScheduledKind => TAB_TO_KIND[activeTab()];
  const createLabel = () => {
    const tab = activeTab();
    if (tab === "installments") return t("scheduled.create.installmentTitle");
    if (tab === "transfers") return t("scheduled.create.transferTitle");
    return t("scheduled.create.subscriptionTitle");
  };
  const filteredPlans = () => plans().filter((p) => p.core.kind === activeKind());

  const tableRows = (): PlanTableRow[] =>
    filteredPlans().map((p) => {
      const cur = currencyByCode(p.core.currency_code);
      const merchant = p.merchant_id ? merchantById(p.merchant_id)?.name : null;
      const label = p.core.note ?? merchant ?? accountById(p.core.account_id)?.name ?? p.core.id;
      const fromAcc = accountById(p.core.account_id)?.name ?? p.core.account_id;
      const toAcc = p.to_account_id
        ? (accountById(p.to_account_id)?.name ?? p.to_account_id)
        : null;
      const baseCycle = recurrenceLabel(p.core.recurrence_type, p.core.recurrence_interval);
      const cycle =
        p.core.kind === "scheduled_transfer" && p.total_occurrences !== null
          ? `${baseCycle} ${t("scheduled.column.occurrencesSuffix", { n: p.total_occurrences })}`
          : baseCycle;
      return {
        id: p.core.id,
        label,
        account: fromAcc,
        to_account: toAcc ?? "—",
        amount: formatAmount(p.core.amount_cents, cur),
        total_amount: p.total_amount_cents !== null ? formatAmount(p.total_amount_cents, cur) : "—",
        occurrences: p.total_occurrences !== null ? `${p.total_occurrences}` : "—",
        cycle,
        next_charge: formatNextCharge(p),
        status: statusLabel(p.core.status),
        actions: "",
      };
    });

  const toggleStatus = async (row: ScheduledTransactionWithExt) => {
    try {
      const next = row.core.status === "active" ? "paused" : "active";
      await LedgerScheduled.updateScheduledTransactionStatus({
        id: row.core.id,
        new_status: next,
      });
      toastSuccess(t("scheduled.msg.statusUpdated"));
      await loadPlans();
    } catch (err) {
      reportAppError(err);
    }
  };

  const renderNextDateCell = (cell: { row: number }) => {
    const raw = filteredPlans()[cell.row];
    if (!raw) return <View />;
    const nextDate = raw.next_pending_occurrence?.scheduled_date;
    if (!nextDate) {
      return <Text class="text-[12px] text-muted-foreground">—</Text>;
    }
    const rel = computeDueRelative(nextDate);
    return (
      <View class="flex-1 flex-row items-center gap-1.5">
        <Text class="text-[12px] tabular-nums text-foreground">{nextDate}</Text>
        <If when={rel !== null}>
          <Text
            class={`text-[10px] whitespace-nowrap ${
              rel!.isOverdue ? "text-destructive" : "text-muted-foreground"
            }`}
          >
            {rel!.days === 0
              ? t("scheduled.list.dueToday")
              : rel!.isOverdue
                ? t("scheduled.list.overdueDays", { n: Math.abs(rel!.days) })
                : t("scheduled.list.dueInDays", { n: rel!.days })}
          </Text>
        </If>
      </View>
    );
  };

  const columns = (): DataTableColumn[] => {
    const tab = activeTab();
    const statusCol: DataTableColumn = {
      key: "status",
      title: t("scheduled.column.status"),
      width: 140,
      renderCell: (cell) => {
        const raw = filteredPlans()[cell.row];
        if (!raw) return <View />;
        return (
          <View class="flex-1 flex-row items-center gap-1">
            <View class={`rounded-[5px] px-1.5 py-0.5 ${statusBadgeClass(raw.core.status)}`}>
              <Text class="text-[11px]">{statusLabel(raw.core.status)}</Text>
            </View>
            <If when={raw.failed_occurrences > 0}>
              <View class="rounded-[5px] bg-destructive/15 px-1.5 py-0.5">
                <Text class="text-[11px] text-destructive">
                  {t("scheduled.failedCount", { count: raw.failed_occurrences })}
                </Text>
              </View>
            </If>
          </View>
        );
      },
    };
    const actionsCol: DataTableColumn = {
      key: "actions",
      title: t("scheduled.column.actions"),
      width: 180,
      renderCell: (cell) => {
        const raw = filteredPlans()[cell.row];
        if (!raw) return <View />;
        return (
          <View class="flex-1 flex-row items-center gap-1">
            <Button
              testID={`scheduled-detail-btn-${raw.core.id}`}
              class="h-6 px-2 rounded-[5px] border border-border bg-card hover:bg-accent items-center justify-center"
              onPress={() => detailPlanId.set(raw.core.id)}
            >
              <Text class="text-[11px] text-foreground">{t("scheduled.action.detail")}</Text>
            </Button>
            <Button
              class="h-6 px-2 rounded-[5px] border border-border bg-card hover:bg-accent items-center justify-center"
              onPress={() => {
                editingPlan.set(raw);
                modalOpen.set(true);
              }}
            >
              <Text class="text-[11px] text-foreground">{t("scheduled.action.edit")}</Text>
            </Button>
            <If when={canTogglePauseResume(raw.core.status)}>
              <Button
                class="h-6 px-2 rounded-[5px] border border-border bg-card hover:bg-accent items-center justify-center"
                onPress={() => {
                  void toggleStatus(raw);
                }}
              >
                <Text class="text-[11px] text-foreground">
                  {raw.core.status === "active"
                    ? t("scheduled.action.pause")
                    : t("scheduled.action.resume")}
                </Text>
              </Button>
            </If>
          </View>
        );
      },
    };

    if (tab === "installments") {
      return [
        { key: "label", title: t("scheduled.column.note"), width: 170 },
        { key: "account", title: t("scheduled.column.account"), width: 135 },
        { key: "amount", title: t("scheduled.form.perPeriod"), width: 105, align: "end" },
        { key: "total_amount", title: t("scheduled.column.totalAmount"), width: 110, align: "end" },
        { key: "occurrences", title: t("scheduled.form.periods"), width: 70, align: "end" },
        {
          key: "next_charge",
          title: t("scheduled.column.nextCharge"),
          width: 170,
          renderCell: renderNextDateCell,
        },
        statusCol,
        actionsCol,
      ];
    }

    if (tab === "transfers") {
      return [
        { key: "label", title: t("scheduled.column.note"), width: 160 },
        { key: "account", title: t("scheduled.column.fromAccount"), width: 130 },
        { key: "to_account", title: t("scheduled.column.toAccount"), width: 130 },
        { key: "amount", title: t("scheduled.column.amount"), width: 105, align: "end" },
        { key: "cycle", title: t("scheduled.column.recurrence"), width: 130 },
        {
          key: "next_charge",
          title: t("scheduled.column.nextTransfer"),
          width: 170,
          renderCell: renderNextDateCell,
        },
        statusCol,
        actionsCol,
      ];
    }

    return [
      { key: "label", title: t("scheduled.column.subscription"), width: 180 },
      { key: "account", title: t("scheduled.column.account"), width: 145 },
      { key: "amount", title: t("scheduled.column.amount"), width: 110, align: "end" },
      { key: "cycle", title: t("scheduled.column.recurrence"), width: 95 },
      {
        key: "next_charge",
        title: t("scheduled.column.nextCharge"),
        width: 170,
        renderCell: renderNextDateCell,
      },
      statusCol,
      actionsCol,
    ];
  };

  return (
    <View testID="scheduled-view" class="flex-1 min-h-0 gap-3">
      <View class="flex-row items-center justify-between gap-2 border-b border-border">
        <Tabs
          orientation="horizontal"
          accessibilityLabel={t("common.nav.scheduled")}
          class="flex-row items-center gap-1"
          indicatorClass="bottom-0 h-[2px] rounded-full bg-primary"
        >
          <Each of={SCHEDULED_TABS} key={(tab) => tab}>
            {(tab, idx) => {
              const selected = () => activeTab() === tab();
              const hint = () => tabShortcutHint(tabLevel, idx());
              return (
                <Tab
                  testID={`scheduled-tab-${tab()}`}
                  selected={selected()}
                  class={`h-9 px-3 rounded-t-[6px] flex-row items-center justify-center gap-1.5 ${
                    selected() ? "" : "hover:bg-accent/60"
                  }`}
                  onPress={() => setTab(tab())}
                >
                  <Text
                    class={`text-[13px] ${
                      selected() ? "font-semibold text-primary" : "text-muted-foreground"
                    }`}
                  >
                    {t(`scheduled.tab.${tab()}`)}
                  </Text>
                  <If when={showShortcutHints() && hint() !== null}>
                    <Text
                      class={`text-[10px] whitespace-nowrap ${
                        selected() ? "text-primary/75" : "text-muted-foreground/70"
                      }`}
                    >
                      {hint()}
                    </Text>
                  </If>
                </Tab>
              );
            }}
          </Each>
        </Tabs>
        <Button
          testID="scheduled-create-btn"
          class="h-8 px-3 rounded-[8px] bg-primary hover:bg-primary/90 flex-row items-center justify-center gap-1.5"
          onPress={() => {
            editingPlan.set(null);
            modalOpen.set(true);
          }}
        >
          <ActionIcon name="plus" tone="onPrimary" size={13} />
          <Text class="text-[12px] font-medium text-primary-foreground">{createLabel()}</Text>
        </Button>
      </View>

      <View
        testID="scheduled-auto-exec-banner"
        class={`rounded-[10px] border px-3 py-2 flex-row items-center justify-between gap-2 ${
          autoExecutionEnabled() ? "border-info/40 bg-info/10" : "border-warning/40 bg-warning/10"
        }`}
      >
        <Text
          class={`text-[12px] flex-1 ${
            autoExecutionEnabled() ? "text-foreground" : "text-warning"
          }`}
        >
          {autoExecutionEnabled()
            ? t("scheduled.autoExec.enabled")
            : t("scheduled.autoExec.disabled")}
        </Text>
        <Button
          testID="scheduled-auto-exec-settings-link"
          class="h-7 px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1"
          onPress={() => {
            navigate("settings", { tab: "scheduled" });
          }}
        >
          <ActionIcon name="settings" tone="primary" size={12} />
          <Text class="text-[12px] text-primary">{t("scheduled.autoExec.settingsLink")}</Text>
        </Button>
      </View>

      <If when={loadError() !== null}>
        <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-3 flex-row items-center justify-between">
          <Text class="text-[12px] text-warning flex-1">{loadError()}</Text>
          <Button
            class="h-7 px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
            onPress={() => {
              void loadPlans();
            }}
          >
            <Text class="text-[12px] text-foreground">{t("common.retry")}</Text>
          </Button>
        </View>
      </If>

      <If when={activeTab() === "subscriptions"}>
        <SubscriptionSpendPanel refreshTick={refreshTick} />
      </If>

      <View class="flex-1 min-h-[200px] rounded-[12px] border border-border bg-card overflow-hidden">
        <DataTable
          columns={columns()}
          data={tableRows()}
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
            <View class="py-10 items-center justify-center">
              <Text class="text-[13px] text-muted-foreground">{t("scheduled.empty")}</Text>
            </View>
          }
        />
      </View>

      <ScheduledPlanModal
        open={modalOpen}
        kind={activeKind}
        editing={editingPlan}
        onClose={() => modalOpen.set(false)}
        onSaved={() => {
          void loadPlans();
        }}
      />

      <PlanDetailModal
        open={() => detailPlanId() !== null}
        planId={detailPlanId}
        onClose={() => detailPlanId.set(null)}
        onChanged={() => {
          void loadPlans();
        }}
      />
    </View>
  );
}
