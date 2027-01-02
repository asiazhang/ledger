import { cleanup, computed, effect, Scroll, signal, Text, View } from "nsh";
import { Button, Progress, Tooltip, type DataTableColumn, type DataTableSort } from "nsh/base";
import { LedgerLoan } from "../../api";
import {
  ActionIcon,
  AppDialog,
  ModalCard,
  ScrollableDataTable,
  SingleSelect,
  compareNullableNumber,
  compareNullableText,
  scaledDataTableHeight,
  sortRows,
} from "../../components";
import { t, type TranslationKey } from "nsh/i18n";
import { amountPrivacyEnabled, formatAmount } from "../../money";
import { reportAppError } from "../../state/desktop";
import { showShortcutHints, isPhoneTier, touchControlHeight } from "../../state/responsive";
import {
  accountById,
  categoryPath,
  fundingCandidateAccounts,
  subscribeLedgerChanged,
} from "../../state/referenceStore";
import { currentRoute, navigate } from "../../state/router";
import { bindViewShortcuts, GUIDE_SHORTCUT, GUIDE_SHORTCUT_HINT } from "../../state/shortcuts";
import { toastSuccess } from "../../state/toast";
import type {
  LoanDetail,
  LoanOccurrence,
  ReconcileAnomalyCode,
  ReconcileLeg,
  RepairDriftMode,
} from "../../types";
import { computeDueRelative } from "../scheduled/scheduledHelpers";
import {
  LoanMethodologyModal,
  LoanPayModal,
  LoanPrepayModal,
  LoanRateModal,
} from "./LoanActionModals";
import {
  formatRatePercent,
  hasMissingLeg,
  loanCurrency,
  repaymentProgressPercent,
  revokeResidualLabel,
} from "./loanHelpers";

type OccurrenceFilter = "all" | "pending" | "paid" | "cancelled";
const PAGE_SIZE = 24;

interface OccRow {
  id: string;
  period: string;
  due_date: string;
  planned_payment: string;
  planned_principal: string;
  planned_interest: string;
  actual_payment: string;
  actual_interest: string;
  status: string;
  actions: string;
}

export function LoanDetailView() {
  const detail = signal<LoanDetail | null>(null);
  const loading = signal(false);
  const loadError = signal<string | null>(null);
  const occFilter = signal<OccurrenceFilter>("all");
  const occSort = signal<DataTableSort | null>(null);
  const occPage = signal(1);
  const newPaymentAccountId = signal("");

  const showPay = signal(false);
  const payTarget = signal<LoanOccurrence | null>(null);
  const showPrepay = signal(false);
  const prepaySettle = signal(false);
  const showRate = signal(false);
  const showMethodology = signal(false);
  const showDelete = signal(false);
  const acting = signal(false);
  const confirmAction = signal<{ title: string; body: string; run: () => Promise<void> } | null>(
    null,
  );

  const loanId = () => currentRoute().params?.id ?? "";

  let mounted = true;
  let loadSeq = 0;
  let initialJumpDoneFor = "";
  const unbindShortcuts = bindViewShortcuts(
    {
      [GUIDE_SHORTCUT]: () => showMethodology.set(true),
      "[": () => navigate("loans"),
      j: () => jumpToNextPending(),
      p: () => {
        const d = detail();
        if (!d || d.loan.status !== "active" || acting()) return;
        const target = pendingOccurrences()[0];
        if (!target) return;
        payTarget.set(target);
        showPay.set(true);
      },
      r: () => {
        if (detail()?.loan.status === "active") showRate.set(true);
      },
    },
    { view: "loanDetail" },
  );
  const ledgerSub = subscribeLedgerChanged(
    () => {
      const id = loanId();
      if (id) void load(id);
    },
    { scopes: ["loans", "accounts", "transactions", "scheduled", "currencies"] },
  );
  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
    unbindShortcuts();
  });

  const load = async (id: string, seq = ++loadSeq) => {
    if (!id) return;
    loading.set(true);
    loadError.set(null);
    try {
      const res = (await LedgerLoan.getLoan(id)) as LoanDetail;
      if (!mounted || seq !== loadSeq) return;
      detail.set(res);
      newPaymentAccountId.set(res.loan.default_payment_account_id);
      if (initialJumpDoneFor !== id) {
        initialJumpDoneFor = id;
        const firstPendingIdx = res.occurrences.findIndex((o) => o.status === "pending");
        if (firstPendingIdx >= PAGE_SIZE) {
          occPage.set(Math.floor(firstPendingIdx / PAGE_SIZE) + 1);
        }
      }
    } catch (err) {
      if (!mounted || seq !== loadSeq) return;
      loadError.set(reportAppError(err));
    } finally {
      if (mounted && seq === loadSeq) loading.set(false);
    }
  };

  effect(() => {
    const id = loanId();
    if (id) {
      const seq = ++loadSeq;
      queueMicrotask(() => {
        if (!mounted || seq !== loadSeq) return;
        occFilter.set("all");
        occPage.set(1);
        initialJumpDoneFor = "";
        void load(id, seq);
      });
    }
  });

  const currency = () => loanCurrency(detail()?.loan);
  const fmt = (cents: number) => formatAmount(cents, currency());

  const anomalyByOcc = () => {
    const map = new Map<string, ReconcileAnomalyCode[]>();
    for (const item of detail()?.reconciliation.anomalous_occurrences ?? []) {
      map.set(item.entity_id, item.anomalies);
    }
    return map;
  };

  const anomalyByPrep = () => {
    const map = new Map<string, ReconcileAnomalyCode[]>();
    for (const item of detail()?.reconciliation.anomalous_prepayments ?? []) {
      map.set(item.entity_id, item.anomalies);
    }
    return map;
  };

  const hasAnomalies = () => {
    const d = detail();
    if (!d) return false;
    return (
      d.reconciliation.anomalous_occurrences.length > 0 ||
      d.reconciliation.anomalous_prepayments.length > 0 ||
      d.reconciliation.balance_deviates
    );
  };

  const pendingOccurrences = computed(() =>
    (detail()?.occurrences ?? []).filter((o) => o.status === "pending"),
  );
  const paidOccurrences = computed(() =>
    (detail()?.occurrences ?? []).filter((o) => o.status === "paid"),
  );
  const cancelledOccurrences = computed(() =>
    (detail()?.occurrences ?? []).filter((o) => o.status === "cancelled"),
  );
  const earliestPendingId = computed(() => pendingOccurrences()[0]?.id ?? null);
  const latestPaidId = computed(() => {
    const list = paidOccurrences();
    return list.length > 0 ? list[list.length - 1].id : null;
  });
  const totalPaidPrincipal = computed(() =>
    paidOccurrences().reduce(
      (sum, o) => sum + Math.max(0, (o.actual_payment_cents ?? 0) - (o.actual_interest_cents ?? 0)),
      0,
    ),
  );
  const totalPaidInterest = computed(() =>
    paidOccurrences().reduce((sum, o) => sum + (o.actual_interest_cents ?? 0), 0),
  );
  const expectedPayoffDate = computed(() => {
    const pending = pendingOccurrences();
    return pending.length > 0 ? pending[pending.length - 1].due_date : null;
  });

  const occFilterCount = (f: OccurrenceFilter): number => {
    if (f === "pending") return pendingOccurrences().length;
    if (f === "paid") return paidOccurrences().length;
    if (f === "cancelled") return cancelledOccurrences().length;
    return (detail()?.occurrences ?? []).length;
  };

  const jumpToNextPending = () => {
    const targetId = earliestPendingId();
    if (!targetId) return;
    if (occFilter() !== "all" && occFilter() !== "pending") {
      occFilter.set("all");
    }
    const list = occFilter() === "pending" ? pendingOccurrences() : (detail()?.occurrences ?? []);
    const idx = list.findIndex((o) => o.id === targetId);
    if (idx >= 0) {
      occPage.set(Math.floor(idx / PAGE_SIZE) + 1);
    }
  };

  const filteredOccurrences = computed(() => {
    const list = detail()?.occurrences ?? [];
    const f = occFilter();
    return f === "all" ? list : list.filter((o) => o.status === f);
  });

  const sortedOccurrences = computed(() =>
    sortRows(filteredOccurrences(), occSort(), {
      period: (a, b, dir) => compareNullableNumber(a.period_number, b.period_number, dir),
      due_date: (a, b, dir) => compareNullableText(a.due_date, b.due_date, dir),
      planned_payment: (a, b, dir) =>
        compareNullableNumber(a.planned_payment_cents, b.planned_payment_cents, dir),
      planned_principal: (a, b, dir) =>
        compareNullableNumber(a.planned_principal_cents, b.planned_principal_cents, dir),
      planned_interest: (a, b, dir) =>
        compareNullableNumber(a.planned_interest_cents, b.planned_interest_cents, dir),
      actual_payment: (a, b, dir) =>
        compareNullableNumber(a.actual_payment_cents, b.actual_payment_cents, dir),
      actual_interest: (a, b, dir) =>
        compareNullableNumber(a.actual_interest_cents, b.actual_interest_cents, dir),
      status: (a, b, dir) =>
        compareNullableText(
          t(`loans.occurrenceStatus.${a.status}`),
          t(`loans.occurrenceStatus.${b.status}`),
          dir,
        ),
    }),
  );

  const totalPages = computed(() => Math.max(1, Math.ceil(sortedOccurrences().length / PAGE_SIZE)));

  const pageOccurrences = computed(() => {
    const start = (occPage() - 1) * PAGE_SIZE;
    return sortedOccurrences().slice(start, start + PAGE_SIZE);
  });

  const pageRows = (): OccRow[] =>
    pageOccurrences().map((o) => ({
      id: o.id,
      period: String(o.period_number),
      due_date: o.due_date,
      planned_payment: fmt(o.planned_payment_cents),
      planned_principal: fmt(o.planned_principal_cents),
      planned_interest: fmt(o.planned_interest_cents),
      actual_payment: o.actual_payment_cents !== null ? fmt(o.actual_payment_cents) : "—",
      actual_interest: o.actual_interest_cents !== null ? fmt(o.actual_interest_cents) : "—",
      status: t(`loans.occurrenceStatus.${o.status}`),
      actions: "",
    }));

  const runAction = async (work: () => Promise<unknown>, successKey: string) => {
    if (acting()) return;
    acting.set(true);
    try {
      await work();
      toastSuccess(t(successKey as TranslationKey));
      await load(loanId());
    } catch (err) {
      reportAppError(err);
    } finally {
      acting.set(false);
    }
  };

  const repairMissing = (occId: string, leg: ReconcileLeg) =>
    runAction(() => LedgerLoan.repairMissingLeg(occId, leg), "loans.msg.repairDone");

  const repairPrepMissing = (prepId: string, leg: ReconcileLeg) =>
    runAction(() => LedgerLoan.repairPrepaymentMissingLeg(prepId, leg), "loans.msg.repairDone");

  const repairDrift = (occId: string, mode: RepairDriftMode) =>
    runAction(() => LedgerLoan.repairAmountDrift(occId, mode), "loans.msg.repairDone");

  const deleteLoan = async () => {
    const d = detail();
    if (!d || acting()) return;
    acting.set(true);
    try {
      await LedgerLoan.deleteLoan(d.loan.id);
      toastSuccess(t("loans.msg.deleteDone"));
      showDelete.set(false);
      navigate("loans");
    } catch (err) {
      reportAppError(err);
    } finally {
      acting.set(false);
    }
  };

  const accountItems = () =>
    fundingCandidateAccounts().map((a) => ({
      title: `${a.name} (${a.currency_code})`,
      value: a.id,
    }));

  const columns = (): DataTableColumn[] => [
    { key: "period", title: t("loans.occurrenceColumns.period"), width: 60, sortable: true },
    {
      key: "due_date",
      title: t("loans.occurrenceColumns.dueDate"),
      width: 140,
      sortable: true,
      renderCell: (cell) => {
        const occ = pageOccurrences()[cell.row];
        if (!occ) return <View />;
        const rel = occ.status === "pending" ? computeDueRelative(occ.due_date) : null;
        const isEarliest = occ.id === earliestPendingId();
        return (
          <View class="flex-1 flex-row items-center gap-1.5 min-w-0">
            <If when={isEarliest}>
              <View class="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
            </If>
            <View class="justify-center min-w-0">
              <Text
                class={`text-[12px] leading-[18px] tabular-nums whitespace-nowrap ${
                  isEarliest ? "font-semibold text-foreground" : "text-foreground"
                }`}
              >
                {occ.due_date}
              </Text>
              <If when={rel !== null}>
                <Text
                  class={`text-[10px] whitespace-nowrap ${
                    rel!.isOverdue
                      ? "text-destructive font-medium"
                      : rel!.days === 0
                        ? "text-primary font-medium"
                        : "text-muted-foreground"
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
          </View>
        );
      },
    },
    {
      key: "planned_payment",
      title: t("loans.occurrenceColumns.plannedPayment"),
      width: 112,
      align: "end",
      sortable: true,
    },
    {
      key: "planned_principal",
      title: t("loans.occurrenceColumns.plannedPrincipal"),
      width: 112,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const occ = pageOccurrences()[cell.row];
        if (!occ) return <View />;
        return (
          <View class="flex-1 items-end justify-center">
            <Text class="text-[12px] leading-[18px] text-info tabular-nums whitespace-nowrap">
              {fmt(occ.planned_principal_cents)}
            </Text>
          </View>
        );
      },
    },
    {
      key: "planned_interest",
      title: t("loans.occurrenceColumns.plannedInterest"),
      width: 108,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const occ = pageOccurrences()[cell.row];
        if (!occ) return <View />;
        return (
          <View class="flex-1 items-end justify-center">
            <Text class="text-[12px] leading-[18px] text-warning tabular-nums whitespace-nowrap">
              {fmt(occ.planned_interest_cents)}
            </Text>
          </View>
        );
      },
    },
    {
      key: "actual_payment",
      title: t("loans.occurrenceColumns.actualPayment"),
      width: 112,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const occ = pageOccurrences()[cell.row];
        if (!occ) return <View />;
        const diff =
          occ.actual_payment_cents !== null &&
          occ.actual_payment_cents !== occ.planned_payment_cents;
        return (
          <View class="flex-1 items-end justify-center">
            <Text
              class={`text-[12px] leading-[18px] tabular-nums whitespace-nowrap ${
                occ.actual_payment_cents === null
                  ? "text-muted-foreground"
                  : diff
                    ? "text-warning font-medium"
                    : "text-foreground"
              }`}
            >
              {occ.actual_payment_cents !== null ? fmt(occ.actual_payment_cents) : "—"}
            </Text>
          </View>
        );
      },
    },
    {
      key: "actual_interest",
      title: t("loans.occurrenceColumns.actualInterest"),
      width: 108,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const occ = pageOccurrences()[cell.row];
        if (!occ) return <View />;
        return (
          <View class="flex-1 items-end justify-center">
            <Text
              class={`text-[12px] leading-[18px] tabular-nums whitespace-nowrap ${
                occ.actual_interest_cents === null ? "text-muted-foreground" : "text-warning"
              }`}
            >
              {occ.actual_interest_cents !== null ? fmt(occ.actual_interest_cents) : "—"}
            </Text>
          </View>
        );
      },
    },
    {
      key: "status",
      title: t("loans.occurrenceColumns.status"),
      width: 150,
      sortable: true,
      renderCell: (cell) => {
        const occ = pageOccurrences()[cell.row];
        if (!occ) return <View />;
        const codes = anomalyByOcc().get(occ.id) ?? [];
        const statusTone =
          occ.status === "paid"
            ? "text-success"
            : occ.status === "pending"
              ? "text-info"
              : "text-muted-foreground";
        return (
          <View class="flex-1 flex-row flex-wrap items-center content-center gap-1">
            <Text class={`text-[12px] ${statusTone}`}>
              {t(`loans.occurrenceStatus.${occ.status}`)}
            </Text>
            <Each of={codes} key={(c) => c}>
              {(code) => (
                <View class="rounded-[4px] bg-destructive/15 px-1.5 py-0.5">
                  <Text class="text-[10px] text-destructive">{t(`loans.anomaly.${code()}`)}</Text>
                </View>
              )}
            </Each>
          </View>
        );
      },
    },
    {
      key: "actions",
      title: t("loans.columns.actions"),
      width: 320,
      renderCell: (cell) => {
        const occ = pageOccurrences()[cell.row];
        if (!occ) return <View />;
        const codes = anomalyByOcc().get(occ.id) ?? [];
        const isEarliest = occ.id === earliestPendingId();
        return (
          <View class="flex-1 flex-row flex-wrap items-center content-center gap-1 py-1">
            <If when={occ.status === "pending" && detail()?.loan.status === "active"}>
              <Button
                testID="loan-occ-pay"
                class="h-6 px-2 rounded-[5px] bg-primary hover:bg-primary/90 items-center justify-center"
                disabled={acting() || !isEarliest}
                tooltip={
                  !isEarliest ? (
                    <Tooltip
                      placement="top"
                      class="rounded-[6px] border border-border bg-popover px-2.5 py-1.5 shadow-md"
                    >
                      <Text class="text-[11px] text-popover-foreground">
                        {t("loans.occurrenceFilter.orderPayHint")}
                      </Text>
                    </Tooltip>
                  ) : undefined
                }
                onPress={() => {
                  payTarget.set(occ);
                  showPay.set(true);
                }}
              >
                <Text class="text-[11px] text-primary-foreground">{t("loans.actions.pay")}</Text>
              </Button>
            </If>
            <If when={occ.status === "paid" && occ.id === latestPaidId()}>
              <Button
                class="h-6 px-2 rounded-[5px] border border-border bg-card hover:bg-accent items-center justify-center"
                disabled={acting()}
                onPress={() => {
                  confirmAction.set({
                    title: t("loans.actions.cancelPaid"),
                    body: t("loans.confirm.cancelPaid", { n: occ.period_number }),
                    run: () =>
                      runAction(
                        () => LedgerLoan.cancelPaidOccurrence(occ.id),
                        "loans.msg.cancelPaidDone",
                      ),
                  });
                }}
              >
                <Text class="text-[11px] text-foreground">{t("loans.actions.cancelPaid")}</Text>
              </Button>
            </If>
            <If when={codes.includes("missing_transfer")}>
              <Button
                class="h-6 px-2 rounded-[5px] border border-warning/40 bg-warning/10 items-center justify-center"
                disabled={acting()}
                onPress={() => {
                  void repairMissing(occ.id, "payment");
                }}
              >
                <Text class="text-[10px] text-warning">
                  {t("loans.actions.repairLeg", { leg: t("loans.anomaly.missing_transfer") })}
                </Text>
              </Button>
            </If>
            <If when={codes.includes("missing_interest")}>
              <Button
                class="h-6 px-2 rounded-[5px] border border-warning/40 bg-warning/10 items-center justify-center"
                disabled={acting()}
                onPress={() => {
                  void repairMissing(occ.id, "interest");
                }}
              >
                <Text class="text-[10px] text-warning">
                  {t("loans.actions.repairLeg", { leg: t("loans.anomaly.missing_interest") })}
                </Text>
              </Button>
            </If>
            <If when={hasMissingLeg(codes)}>
              <Button
                class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
                disabled={acting()}
                onPress={() => {
                  confirmAction.set({
                    title: t("loans.actions.revokeResidual"),
                    body: t("loans.confirm.revokeResidual"),
                    run: () =>
                      runAction(() => LedgerLoan.revokeResidualLeg(occ.id), "loans.msg.repairDone"),
                  });
                }}
              >
                <Text class="text-[10px] text-foreground">{revokeResidualLabel(codes)}</Text>
              </Button>
            </If>
            <If when={codes.includes("amount_drift")}>
              <Button
                class="h-6 px-2 rounded-[5px] border border-warning/40 bg-warning/10 items-center justify-center"
                disabled={acting()}
                onPress={() => {
                  void repairDrift(occ.id, "recalc_from_actuals");
                }}
              >
                <Text class="text-[10px] text-warning">{t("loans.actions.repairDriftRecalc")}</Text>
              </Button>
              <Button
                class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
                disabled={acting()}
                onPress={() => {
                  void repairDrift(occ.id, "restore_planned");
                }}
              >
                <Text class="text-[10px] text-foreground">
                  {t("loans.actions.repairDriftRestore")}
                </Text>
              </Button>
            </If>
          </View>
        );
      },
    },
  ];

  const pageHasAnomalies = () =>
    pageOccurrences().some((o) => (anomalyByOcc().get(o.id)?.length ?? 0) > 0);
  const tableRowHeight = () => (pageHasAnomalies() ? 58 : 40);
  const tableHeaderHeight = 32;
  const tableHeight = () => {
    const rows = Math.max(1, Math.min(pageOccurrences().length, 14));
    return scaledDataTableHeight({
      rowCount: rows,
      rowHeight: tableRowHeight(),
      headerHeight: tableHeaderHeight,
      borderAllowance: 8,
      minHeight: 240,
    });
  };

  return (
    <View testID="loan-detail-view" class="flex-1 min-h-0 gap-3">
      <View class="shrink-0 flex-row flex-wrap items-center justify-between gap-2">
        <View class="flex-row flex-wrap items-center gap-2 min-w-0">
          <If
            when={detail() !== null}
            else={
              <Text class="text-[16px] font-semibold text-foreground">
                {t("common.nav.loanDetail")}
              </Text>
            }
          >
            <Text class="text-[18px] font-semibold text-foreground truncate">
              {detail()!.loan.name}
            </Text>
            <View
              class={`rounded-[5px] px-2 py-0.5 shrink-0 ${
                detail()!.loan.status === "paid_off" ? "bg-success/15" : "bg-info/15"
              }`}
            >
              <Text
                class={`text-[11px] font-medium whitespace-nowrap ${
                  detail()!.loan.status === "paid_off" ? "text-success" : "text-info"
                }`}
              >
                {t(`loans.status.${detail()!.loan.status}`)}
              </Text>
            </View>
            <If when={hasAnomalies()}>
              <View
                testID="loan-detail-anomaly-badge"
                class="rounded-[5px] bg-destructive/15 px-2 py-0.5 shrink-0"
              >
                <Text class="text-[11px] font-medium text-destructive whitespace-nowrap">
                  {t("loans.anomalyBadge")}
                </Text>
              </View>
            </If>
          </If>
        </View>
        <View class="flex-row flex-wrap items-center gap-2 shrink-0">
          <Button
            testID="loan-back-btn"
            class={`${touchControlHeight("h-8")} px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1`}
            onPress={() => navigate("loans")}
          >
            <ActionIcon name="chevron-left" tone="foreground" size={13} />
            <View class="flex-row items-baseline gap-1">
              <Text class="text-[12px] text-foreground whitespace-nowrap">
                {t("loans.actions.back")}
              </Text>
              <If when={showShortcutHints()}>
                <Text class="text-[10px] text-muted-foreground whitespace-nowrap">[</Text>
              </If>
            </View>
          </Button>
          <Button
            testID="loan-detail-methodology-btn"
            class={`${touchControlHeight("h-8")} px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5`}
            onPress={() => showMethodology.set(true)}
          >
            <ActionIcon name="help" tone="muted" size={13} />
            <View class="flex-row items-baseline gap-1">
              <Text class="text-[12px] text-foreground whitespace-nowrap">
                {t("loans.actions.howItWorks")}
              </Text>
              <If when={showShortcutHints()}>
                <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                  {GUIDE_SHORTCUT_HINT}
                </Text>
              </If>
            </View>
          </Button>
          <If when={detail() !== null}>
            <Button
              testID="loan-delete-open"
              class={`${touchControlHeight("h-8")} px-2.5 rounded-[6px] border border-destructive/40 bg-destructive/10 hover:bg-destructive/20 items-center justify-center shrink-0`}
              onPress={() => showDelete.set(true)}
            >
              <Text class="text-[12px] text-destructive whitespace-nowrap">
                {t("loans.actions.delete")}
              </Text>
            </Button>
          </If>
        </View>
      </View>

      <Scroll class="flex-1 min-h-0">
        <View class="gap-3 pb-4">
          <If when={loadError() !== null}>
            <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-3">
              <Text class="text-[12px] text-destructive">{loadError()}</Text>
            </View>
          </If>

          <If when={loading() && detail() === null}>
            <Text class="text-[13px] text-muted-foreground">{t("common.loading")}</Text>
          </If>

          <If when={detail() !== null}>
            <View class="gap-3">
              <If when={detail()!.reconciliation.balance_deviates}>
                <View
                  testID="loan-balance-deviation-alert"
                  class="rounded-[8px] border border-warning/40 bg-warning/10 p-3 flex-row flex-wrap items-center justify-between gap-2"
                >
                  <View class="gap-1 flex-1 min-w-[200px]">
                    <Text class="text-[12px] font-semibold text-warning">
                      {t("loans.reconciliation.balanceDeviatesTitle")}
                    </Text>
                    <Text class="text-[12px] text-warning tabular-nums">
                      {t("loans.reconciliation.balanceDeviatesDesc", {
                        debtBalance: fmt(-detail()!.reconciliation.debt_balance_cents),
                        pendingPrincipal: fmt(detail()!.reconciliation.pending_principal_cents),
                        deviation: fmt(detail()!.reconciliation.balance_deviation_cents),
                      })}
                    </Text>
                  </View>
                  <Button
                    testID="loan-open-debt-account-btn"
                    class="h-7 px-2.5 rounded-[6px] border border-warning/50 bg-card hover:bg-accent items-center justify-center shrink-0"
                    onPress={() => navigate("accounts")}
                  >
                    <Text class="text-[11px] text-foreground whitespace-nowrap">
                      {t("loans.reconciliation.openDebtAccount")}
                    </Text>
                  </Button>
                </View>
              </If>

              <View
                testID="loan-overview-card"
                class="rounded-[12px] border border-border bg-card p-4 gap-3"
              >
                <View class="flex-row flex-wrap gap-x-7 gap-y-2.5">
                  <View class="gap-0.5">
                    <Text class="text-[11px] text-muted-foreground">
                      {t("loans.overview.remaining")}
                    </Text>
                    <Text class="text-[20px] font-semibold text-foreground tabular-nums">
                      {fmt(detail()!.remaining_principal_cents)}
                    </Text>
                  </View>
                  <View class="gap-0.5">
                    <Text class="text-[11px] text-muted-foreground">
                      {t("loans.overview.initialPrincipal")}
                    </Text>
                    <Text class="text-[15px] font-medium text-foreground tabular-nums">
                      {fmt(detail()!.loan.initial_principal_cents)}
                    </Text>
                  </View>
                  <View class="gap-0.5">
                    <Text class="text-[11px] text-muted-foreground">
                      {t("loans.columns.currentRate")}
                    </Text>
                    <Text class="text-[20px] font-semibold text-foreground tabular-nums">
                      {formatRatePercent(detail()!.current_annual_rate_bps)}
                    </Text>
                  </View>
                  <View class="gap-0.5">
                    <Text class="text-[11px] text-muted-foreground">
                      {t("loans.overview.periodsLeft")}
                    </Text>
                    <Text class="text-[20px] font-semibold text-foreground tabular-nums">
                      {pendingOccurrences().length}
                    </Text>
                  </View>
                  <View class="gap-0.5">
                    <Text class="text-[11px] text-muted-foreground">
                      {t("loans.columns.paidPrincipal")}
                    </Text>
                    <Text class="text-[15px] font-medium text-info tabular-nums">
                      {fmt(totalPaidPrincipal())}
                    </Text>
                  </View>
                  <View class="gap-0.5">
                    <Text class="text-[11px] text-muted-foreground">
                      {t("loans.columns.paidInterest")}
                    </Text>
                    <Text class="text-[15px] font-medium text-warning tabular-nums">
                      {fmt(totalPaidInterest())}
                    </Text>
                  </View>
                  <If when={expectedPayoffDate() !== null}>
                    <View class="gap-0.5">
                      <Text class="text-[11px] text-muted-foreground">
                        {t("loans.overview.expectedPayoff")}
                      </Text>
                      <Text class="text-[15px] font-medium text-foreground tabular-nums">
                        {expectedPayoffDate()}
                      </Text>
                    </View>
                  </If>
                </View>

                <View class="flex-row items-center gap-3">
                  <View class="flex-1 min-w-0 gap-1">
                    <Progress
                      value={
                        amountPrivacyEnabled()
                          ? 0
                          : repaymentProgressPercent(
                              detail()!.loan.initial_principal_cents,
                              detail()!.remaining_principal_cents,
                            )
                      }
                      trackClass="h-1.5 rounded-full bg-muted"
                      indicatorClass={`h-full rounded-full ${
                        detail()!.loan.status === "paid_off" ? "bg-success" : "bg-primary"
                      }`}
                    />
                    <Text class="text-[11px] text-muted-foreground tabular-nums">
                      {t("loans.progress.principalDetail", {
                        paid: fmt(
                          Math.max(
                            0,
                            detail()!.loan.initial_principal_cents -
                              detail()!.remaining_principal_cents,
                          ),
                        ),
                        total: fmt(detail()!.loan.initial_principal_cents),
                      })}
                    </Text>
                  </View>
                  <If when={!amountPrivacyEnabled()}>
                    <Text class="text-[12px] font-medium text-foreground tabular-nums w-10 text-right shrink-0">
                      {repaymentProgressPercent(
                        detail()!.loan.initial_principal_cents,
                        detail()!.remaining_principal_cents,
                      )}
                      %
                    </Text>
                  </If>
                </View>

                <View class="flex-row flex-wrap gap-x-4 gap-y-1">
                  <Text class="text-[12px] text-muted-foreground">
                    {t("loans.columns.method")}:{" "}
                    {t(`loans.method.${detail()!.loan.repayment_method}`)}
                  </Text>
                  <Text class="text-[12px] text-muted-foreground tabular-nums">
                    {t("loans.overview.repaymentDay")}:{" "}
                    {t("loans.overview.repaymentDayValue", {
                      day: detail()!.loan.repayment_day,
                    })}
                  </Text>
                  <Text class="text-[12px] text-muted-foreground">
                    {t("loans.overview.debtAccount")}:{" "}
                    {accountById(detail()!.loan.debt_account_id)?.name ??
                      detail()!.loan.debt_account_id}
                  </Text>
                  <Text class="text-[12px] text-muted-foreground">
                    {t("loans.overview.paymentAccount")}:{" "}
                    {accountById(detail()!.loan.default_payment_account_id)?.name ??
                      detail()!.loan.default_payment_account_id}
                  </Text>
                  <Text class="text-[12px] text-muted-foreground">
                    {t("loans.overview.interestCategory")}:{" "}
                    {categoryPath(detail()!.loan.interest_category_id) ||
                      detail()!.loan.interest_category_id}
                  </Text>
                </View>
              </View>

              <If when={detail()!.loan.status === "active"}>
                <View class="flex-row flex-wrap items-center justify-between gap-2">
                  <View class="flex-row flex-wrap items-center gap-2">
                    <If when={earliestPendingId() !== null}>
                      <Button
                        testID="loan-pay-next-open"
                        class={`${touchControlHeight("h-8")} px-3 rounded-[6px] bg-primary hover:bg-primary/90 flex-row items-center justify-center gap-1`}
                        disabled={acting()}
                        onPress={() => {
                          const target = pendingOccurrences()[0];
                          if (!target) return;
                          payTarget.set(target);
                          showPay.set(true);
                        }}
                      >
                        <Text class="text-[12px] font-medium text-primary-foreground">
                          {t("loans.actions.pay")}
                        </Text>
                        <If when={showShortcutHints()}>
                          <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">
                            p
                          </Text>
                        </If>
                      </Button>
                    </If>
                    <Button
                      testID="loan-rate-open"
                      class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1`}
                      onPress={() => showRate.set(true)}
                    >
                      <Text class="text-[12px] text-foreground">
                        {t("loans.actions.rateChange")}
                      </Text>
                      <If when={showShortcutHints()}>
                        <Text class="text-[10px] text-muted-foreground whitespace-nowrap">r</Text>
                      </If>
                    </Button>
                    <Button
                      testID="loan-prepay-open"
                      class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center`}
                      onPress={() => {
                        prepaySettle.set(false);
                        showPrepay.set(true);
                      }}
                    >
                      <Text class="text-[12px] text-foreground">{t("loans.actions.prepay")}</Text>
                    </Button>
                    <Button
                      testID="loan-settle-open"
                      class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center`}
                      onPress={() => {
                        prepaySettle.set(true);
                        showPrepay.set(true);
                      }}
                    >
                      <Text class="text-[12px] text-foreground">{t("loans.actions.settle")}</Text>
                    </Button>
                  </View>
                  <View class="flex-row flex-wrap items-center gap-2">
                    <View class="w-[190px]">
                      <SingleSelect
                        name="loan-detail-account"
                        value={newPaymentAccountId}
                        items={accountItems()}
                        onChange={(v) => newPaymentAccountId.set(v)}
                      />
                    </View>
                    <Button
                      class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center`}
                      disabled={
                        acting() ||
                        newPaymentAccountId() === detail()!.loan.default_payment_account_id
                      }
                      onPress={() => {
                        void runAction(
                          () =>
                            LedgerLoan.changeDefaultPaymentAccount(
                              detail()!.loan.id,
                              newPaymentAccountId(),
                            ),
                          "loans.msg.accountChanged",
                        );
                      }}
                    >
                      <Text class="text-[12px] text-foreground">
                        {t("loans.actions.changeAccount")}
                      </Text>
                    </Button>
                  </View>
                </View>
              </If>

              <View class="rounded-[12px] border border-border bg-card p-4 gap-2">
                <View class="flex-row flex-wrap items-center justify-between gap-2">
                  <Text class="text-[13px] font-semibold text-foreground">
                    {t("loans.detailSections.occurrences")}
                  </Text>
                  <View class="flex-row flex-wrap items-center gap-1.5">
                    <If when={earliestPendingId() !== null}>
                      <Button
                        testID="loan-jump-next-pending"
                        class={`${isPhoneTier() ? "h-9 px-3" : "h-7 px-2.5"} rounded-[5px] border border-primary/40 bg-primary/10 hover:bg-primary/20 flex-row items-center justify-center gap-1`}
                        onPress={jumpToNextPending}
                      >
                        <Text class="text-[11px] text-primary whitespace-nowrap">
                          {t("loans.occurrenceFilter.jumpToNext")}
                        </Text>
                        <If when={showShortcutHints()}>
                          <Text class="text-[10px] text-primary/75 whitespace-nowrap">j</Text>
                        </If>
                      </Button>
                    </If>
                    <Each
                      of={["all", "pending", "paid", "cancelled"] as OccurrenceFilter[]}
                      key={(f) => f}
                    >
                      {(f) => {
                        const active = () => occFilter() === f();
                        return (
                          <Button
                            class={`${isPhoneTier() ? "h-9 px-3" : "h-7 px-2.5"} rounded-[5px] border items-center justify-center ${
                              active()
                                ? "border-primary/50 bg-primary/15"
                                : "border-border bg-background hover:bg-accent"
                            }`}
                            onPress={() => {
                              occFilter.set(f());
                              occPage.set(1);
                            }}
                          >
                            <Text
                              class={`text-[11px] whitespace-nowrap tabular-nums ${
                                active() ? "text-primary font-medium" : "text-foreground"
                              }`}
                            >
                              {t(`loans.occurrenceFilter.${f()}`)} ({occFilterCount(f())})
                            </Text>
                          </Button>
                        );
                      }}
                    </Each>
                  </View>
                </View>

                <If
                  when={pageRows().length > 0}
                  else={
                    <View class="py-8 items-center justify-center">
                      <Text class="text-[12px] text-muted-foreground">
                        {t("loans.occurrenceFilter.empty")}
                      </Text>
                    </View>
                  }
                >
                  <View class="w-full" style={{ height: tableHeight() }}>
                    <ScrollableDataTable
                      testID="loan-occurrences-table"
                      columns={columns()}
                      data={pageRows()}
                      sort={occSort()}
                      onSortChange={(e) => {
                        occSort.set(e.sort);
                        occPage.set(1);
                      }}
                      rowHeight={tableRowHeight()}
                      headerHeight={tableHeaderHeight}
                      stripe
                      class="flex-1 min-h-0 h-full w-full"
                      classes={{
                        header: "bg-muted/60 border-b border-border/80",
                        headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                        row: "border-b border-border/40",
                        rowOdd: "bg-muted/25",
                        rowHover: "bg-accent/50",
                        cell: "text-[12px] text-foreground px-2.5",
                      }}
                    />
                  </View>
                </If>

                <If when={totalPages() > 1}>
                  <View class="flex-row flex-wrap items-center justify-end gap-2 pt-1">
                    <Button
                      class="h-7 px-2.5 rounded-[6px] border border-border bg-card items-center justify-center"
                      disabled={occPage() <= 1}
                      onPress={() => occPage.set(Math.max(1, occPage() - 1))}
                    >
                      <Text class="text-[11px] text-foreground">{t("common.prev")}</Text>
                    </Button>
                    <Text class="text-[11px] text-muted-foreground tabular-nums">
                      {occPage()} / {totalPages()}
                    </Text>
                    <Button
                      class="h-7 px-2.5 rounded-[6px] border border-border bg-card items-center justify-center"
                      disabled={occPage() >= totalPages()}
                      onPress={() => occPage.set(Math.min(totalPages(), occPage() + 1))}
                    >
                      <Text class="text-[11px] text-foreground">{t("common.next")}</Text>
                    </Button>
                  </View>
                </If>
              </View>

              <If when={detail()!.rate_changes.length > 0}>
                <View class="rounded-[12px] border border-border bg-card p-4 gap-2">
                  <Text class="text-[13px] font-semibold text-foreground">
                    {t("loans.detailSections.rateChanges")}
                  </Text>
                  <Each of={detail()!.rate_changes} key={(rc) => rc.id}>
                    {(rc) => (
                      <View class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border/50 py-1.5">
                        <View class="flex-row flex-wrap items-center gap-2 min-w-0">
                          <Text class="text-[12px] text-foreground tabular-nums">
                            {rc().effective_date} · {formatRatePercent(rc().annual_rate_bps)}
                          </Text>
                          <If when={Boolean(rc().note)}>
                            <Text class="text-[11px] text-muted-foreground truncate">
                              {rc().note}
                            </Text>
                          </If>
                        </View>
                        <Button
                          class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
                          disabled={acting()}
                          onPress={() => {
                            confirmAction.set({
                              title: t("loans.actions.revoke"),
                              body: t("loans.confirm.revokeRate"),
                              run: () =>
                                runAction(
                                  () => LedgerLoan.revokeRateChange(rc().id),
                                  "loans.msg.revokeDone",
                                ),
                            });
                          }}
                        >
                          <Text class="text-[11px] text-foreground">
                            {t("loans.actions.revoke")}
                          </Text>
                        </Button>
                      </View>
                    )}
                  </Each>
                </View>
              </If>

              <If when={detail()!.prepayments.length > 0}>
                <View class="rounded-[12px] border border-border bg-card p-4 gap-2">
                  <Text class="text-[13px] font-semibold text-foreground">
                    {t("loans.detailSections.prepayments")}
                  </Text>
                  <Each of={detail()!.prepayments} key={(p) => p.id}>
                    {(p) => {
                      const codes = () => anomalyByPrep().get(p().id) ?? [];
                      return (
                        <View class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border/50 py-1.5">
                          <View class="flex-row flex-wrap items-center gap-2 min-w-0">
                            <View class="flex-row items-center gap-1">
                              <Text class="text-[12px] text-foreground tabular-nums">
                                {p().prepayment_date} ·
                              </Text>
                              <Text class="text-[12px] font-medium text-info tabular-nums">
                                {fmt(p().principal_cents)}
                              </Text>
                            </View>
                            <View class="rounded-[4px] bg-muted px-1.5 py-0.5">
                              <Text class="text-[10px] text-muted-foreground">
                                {p().kind === "full_settlement"
                                  ? t("loans.detailSections.prepayKindSettle")
                                  : t("loans.detailSections.prepayKindPartial")}
                              </Text>
                            </View>
                            <If when={p().strategy !== null}>
                              <Text class="text-[11px] text-muted-foreground">
                                {p().strategy === "shorten_term"
                                  ? t("loans.prepay.shortenTerm")
                                  : t("loans.prepay.reducePayment")}
                              </Text>
                            </If>
                            <If when={p().accrued_interest_cents > 0}>
                              <Text class="text-[11px] text-warning tabular-nums">
                                {t("loans.detailSections.prepayAccrued")}:{" "}
                                {fmt(p().accrued_interest_cents)}
                              </Text>
                            </If>
                            <If when={p().fee_cents > 0}>
                              <Text class="text-[11px] text-muted-foreground tabular-nums">
                                {t("loans.detailSections.prepayFee")}: {fmt(p().fee_cents)}
                              </Text>
                            </If>
                          </View>
                          <View class="flex-row flex-wrap items-center gap-1">
                            <If when={codes().includes("missing_transfer")}>
                              <Button
                                class="h-6 px-2 rounded-[5px] border border-warning/40 bg-warning/10 items-center justify-center"
                                disabled={acting()}
                                onPress={() => {
                                  void repairPrepMissing(p().id, "payment");
                                }}
                              >
                                <Text class="text-[10px] text-warning">
                                  {t("loans.actions.repairLeg", {
                                    leg: t("loans.anomaly.missing_transfer"),
                                  })}
                                </Text>
                              </Button>
                            </If>
                            <If when={codes().includes("missing_interest")}>
                              <Button
                                class="h-6 px-2 rounded-[5px] border border-warning/40 bg-warning/10 items-center justify-center"
                                disabled={acting()}
                                onPress={() => {
                                  void repairPrepMissing(p().id, "interest");
                                }}
                              >
                                <Text class="text-[10px] text-warning">
                                  {t("loans.actions.repairLeg", {
                                    leg: t("loans.anomaly.missing_interest"),
                                  })}
                                </Text>
                              </Button>
                            </If>
                            <If when={codes().includes("missing_fee")}>
                              <Button
                                class="h-6 px-2 rounded-[5px] border border-warning/40 bg-warning/10 items-center justify-center"
                                disabled={acting()}
                                onPress={() => {
                                  void repairPrepMissing(p().id, "fee");
                                }}
                              >
                                <Text class="text-[10px] text-warning">
                                  {t("loans.actions.repairLeg", {
                                    leg: t("loans.anomaly.missing_fee"),
                                  })}
                                </Text>
                              </Button>
                            </If>
                            <Button
                              class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
                              disabled={acting()}
                              onPress={() => {
                                confirmAction.set({
                                  title: t("loans.actions.revoke"),
                                  body: t("loans.confirm.revokePrepay"),
                                  run: () =>
                                    runAction(
                                      () => LedgerLoan.revokePrepayment(p().id),
                                      "loans.msg.revokeDone",
                                    ),
                                });
                              }}
                            >
                              <Text class="text-[11px] text-foreground">
                                {t("loans.actions.revoke")}
                              </Text>
                            </Button>
                          </View>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </If>
            </View>
          </If>
        </View>
      </Scroll>

      <LoanPayModal
        open={showPay}
        occurrence={payTarget}
        currency={currency}
        onClose={() => showPay.set(false)}
        onDone={() => {
          void load(loanId());
        }}
      />

      <LoanRateModal
        open={showRate}
        loanId={loanId}
        currentRateBps={() => detail()?.current_annual_rate_bps ?? 0}
        onClose={() => showRate.set(false)}
        onDone={() => {
          void load(loanId());
        }}
      />

      <LoanPrepayModal
        open={showPrepay}
        loanId={loanId}
        settleMode={prepaySettle}
        remainingPrincipalCents={() => detail()?.remaining_principal_cents ?? 0}
        currency={currency}
        onClose={() => showPrepay.set(false)}
        onDone={() => {
          void load(loanId());
        }}
      />

      <LoanMethodologyModal open={showMethodology} onClose={() => showMethodology.set(false)} />

      <AppDialog
        name="loan-action-confirm"
        testID="loan-action-confirm-modal"
        open={() => confirmAction() !== null}
        onOpenChange={(next) => {
          if (!next) confirmAction.set(null);
        }}
      >
        <ModalCard width={400} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {confirmAction()?.title ?? ""}
          </Text>
          <Text class="text-[13px] text-foreground">{confirmAction()?.body ?? ""}</Text>
          <View class="flex-row justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card items-center justify-center`}
              onPress={() => confirmAction.set(null)}
            >
              <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              testID="loan-action-confirm-btn"
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] bg-primary items-center justify-center`}
              disabled={acting()}
              onPress={() => {
                const action = confirmAction();
                confirmAction.set(null);
                if (action) void action.run();
              }}
            >
              <Text class="text-[12px] text-primary-foreground">{t("loans.actions.confirm")}</Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>

      <AppDialog
        name="loan-delete-confirm"
        testID="loan-delete-modal"
        open={showDelete}
        onOpenChange={(next) => showDelete.set(next)}
      >
        <ModalCard testID="loan-delete-modal-card" width={400} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("loans.deleteConfirm.title")}
          </Text>
          <Text class="text-[13px] text-foreground">{t("loans.deleteConfirm.lead")}</Text>
          <View class="flex-row justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card items-center justify-center`}
              onPress={() => showDelete.set(false)}
            >
              <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              testID="loan-delete-confirm-btn"
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] bg-destructive items-center justify-center`}
              disabled={acting()}
              onPress={() => {
                void deleteLoan();
              }}
            >
              <Text class="text-[12px] text-destructive-foreground">
                {t("loans.deleteConfirm.confirmText")}
              </Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>
    </View>
  );
}
