import { cleanup, computed, effect, signal, Text, View } from "nsh";
import { Button, Progress, type DataTableColumn } from "nsh/base";
import { LedgerLoan } from "../../api";
import {
  ActionIcon,
  AppDialog,
  ModalCard,
  ScrollableDataTable,
  SingleSelect,
} from "../../components";
import { t, type TranslationKey } from "nsh/i18n";
import { formatAmount } from "../../money";
import { reportAppError } from "../../state/desktop";
import { touchControlHeight } from "../../state/responsive";
import { accountById, categoryPath, fundingCandidateAccounts } from "../../state/referenceStore";
import { currentRoute, navigate } from "../../state/router";
import { bindViewShortcuts, GUIDE_SHORTCUT } from "../../state/shortcuts";
import { toastSuccess } from "../../state/toast";
import type {
  LoanDetail,
  LoanOccurrence,
  ReconcileAnomalyCode,
  ReconcileLeg,
  RepairDriftMode,
} from "../../types";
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

  const loanId = () => currentRoute().params?.id ?? "";

  let mounted = true;
  let loadSeq = 0;
  const unbindShortcuts = bindViewShortcuts(
    { [GUIDE_SHORTCUT]: () => showMethodology.set(true) },
    { when: () => currentRoute().name === "loanDetail" },
  );
  cleanup(() => {
    mounted = false;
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
  const earliestPendingId = computed(() => pendingOccurrences()[0]?.id ?? null);
  const latestPaidId = computed(() => {
    const list = paidOccurrences();
    return list.length > 0 ? list[list.length - 1].id : null;
  });

  const filteredOccurrences = computed(() => {
    const list = detail()?.occurrences ?? [];
    const f = occFilter();
    return f === "all" ? list : list.filter((o) => o.status === f);
  });

  const totalPages = computed(() =>
    Math.max(1, Math.ceil(filteredOccurrences().length / PAGE_SIZE)),
  );

  const pageOccurrences = computed(() => {
    const start = (occPage() - 1) * PAGE_SIZE;
    return filteredOccurrences().slice(start, start + PAGE_SIZE);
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
    { key: "period", title: t("loans.occurrenceColumns.period"), width: 64 },
    { key: "due_date", title: t("loans.occurrenceColumns.dueDate"), width: 108 },
    {
      key: "planned_payment",
      title: t("loans.occurrenceColumns.plannedPayment"),
      width: 112,
      align: "end",
    },
    {
      key: "planned_principal",
      title: t("loans.occurrenceColumns.plannedPrincipal"),
      width: 112,
      align: "end",
    },
    {
      key: "planned_interest",
      title: t("loans.occurrenceColumns.plannedInterest"),
      width: 108,
      align: "end",
    },
    {
      key: "actual_payment",
      title: t("loans.occurrenceColumns.actualPayment"),
      width: 112,
      align: "end",
    },
    {
      key: "actual_interest",
      title: t("loans.occurrenceColumns.actualInterest"),
      width: 108,
      align: "end",
    },
    {
      key: "status",
      title: t("loans.occurrenceColumns.status"),
      width: 150,
      renderCell: (cell) => {
        const occ = pageOccurrences()[cell.row];
        if (!occ) return <View />;
        const codes = anomalyByOcc().get(occ.id) ?? [];
        return (
          <View class="flex-1 flex-row flex-wrap items-center content-center gap-1">
            <Text class="text-[12px] text-foreground">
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
      width: 240,
      renderCell: (cell) => {
        const occ = pageOccurrences()[cell.row];
        if (!occ) return <View />;
        const codes = anomalyByOcc().get(occ.id) ?? [];
        return (
          <View class="flex-1 flex-row flex-wrap items-center content-center gap-1">
            <If when={occ.status === "pending" && detail()?.loan.status === "active"}>
              <Button
                testID="loan-occ-pay"
                class="h-6 px-2 rounded-[5px] bg-primary hover:bg-primary/90 items-center justify-center"
                disabled={acting() || occ.id !== earliestPendingId()}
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
                  void runAction(
                    () => LedgerLoan.cancelPaidOccurrence(occ.id),
                    "loans.msg.cancelPaidDone",
                  );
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
                <Text class="text-[10px] text-warning">{t("loans.anomaly.missing_transfer")}</Text>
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
                <Text class="text-[10px] text-warning">{t("loans.anomaly.missing_interest")}</Text>
              </Button>
            </If>
            <If when={hasMissingLeg(codes)}>
              <Button
                class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
                disabled={acting()}
                onPress={() => {
                  void runAction(
                    () => LedgerLoan.revokeResidualLeg(occ.id),
                    "loans.msg.repairDone",
                  );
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
            </If>
          </View>
        );
      },
    },
  ];

  return (
    <View testID="loan-detail-view" class="flex-1 min-h-0 gap-3 pb-4">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <Button
          testID="loan-back-btn"
          class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1"
          onPress={() => navigate("loans")}
        >
          <ActionIcon name="chevron-left" tone="foreground" size={13} />
          <Text class="text-[12px] text-foreground">{t("loans.actions.back")}</Text>
        </Button>
        <Button
          class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5"
          onPress={() => showMethodology.set(true)}
        >
          <ActionIcon name="help" tone="muted" size={13} />
          <Text class="text-[12px] text-foreground">{t("loans.actions.howItWorks")}</Text>
        </Button>
      </View>

      <If when={loadError() !== null}>
        <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-3">
          <Text class="text-[12px] text-destructive">{loadError()}</Text>
        </View>
      </If>

      <If when={loading() && detail() === null}>
        <Text class="text-[13px] text-muted-foreground">{t("common.loading")}</Text>
      </If>

      <If when={detail() !== null}>
        <View class="gap-3 flex-1 min-h-0">
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="text-[18px] font-semibold text-foreground">{detail()!.loan.name}</Text>
            <View class="rounded-[5px] bg-info/15 px-2 py-0.5">
              <Text class="text-[11px] text-info">
                {t(`loans.status.${detail()!.loan.status}`)}
              </Text>
            </View>
            <If when={hasAnomalies()}>
              <View
                testID="loan-detail-anomaly-badge"
                class="rounded-[5px] bg-destructive/15 px-2 py-0.5"
              >
                <Text class="text-[11px] text-destructive">{t("loans.anomalyBadge")}</Text>
              </View>
            </If>
          </View>

          <If when={detail()!.reconciliation.balance_deviates}>
            <View
              testID="loan-balance-deviation-alert"
              class="rounded-[8px] border border-warning/40 bg-warning/10 p-3 gap-1"
            >
              <Text class="text-[12px] font-semibold text-warning">
                {t("loans.reconciliation.balanceDeviatesTitle")}
              </Text>
              <Text class="text-[12px] text-warning">
                {t("loans.reconciliation.balanceDeviatesDesc", {
                  debtBalance: fmt(-detail()!.reconciliation.debt_balance_cents),
                  pendingPrincipal: fmt(detail()!.reconciliation.pending_principal_cents),
                  deviation: fmt(detail()!.reconciliation.balance_deviation_cents),
                })}
              </Text>
            </View>
          </If>

          <View
            testID="loan-overview-card"
            class="rounded-[12px] border border-border bg-card p-4 gap-3"
          >
            <View class="flex-row flex-wrap gap-6">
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
            </View>

            <View class="gap-1">
              <View class="flex-row justify-between">
                <Text class="text-[11px] text-muted-foreground">{t("loans.progress.label")}</Text>
                <Text class="text-[11px] text-muted-foreground tabular-nums">
                  {repaymentProgressPercent(
                    detail()!.loan.initial_principal_cents,
                    detail()!.remaining_principal_cents,
                  )}
                  %
                </Text>
              </View>
              <Progress
                value={repaymentProgressPercent(
                  detail()!.loan.initial_principal_cents,
                  detail()!.remaining_principal_cents,
                )}
                trackClass="h-1.5 rounded-full bg-muted"
                indicatorClass="h-full rounded-full bg-primary"
              />
            </View>

            <View class="flex-row flex-wrap gap-4">
              <Text class="text-[12px] text-muted-foreground">
                {t("loans.columns.method")}: {t(`loans.method.${detail()!.loan.repayment_method}`)}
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
            <View class="flex-row flex-wrap items-center gap-2">
              <Button
                testID="loan-rate-open"
                class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
                onPress={() => showRate.set(true)}
              >
                <Text class="text-[12px] text-foreground">{t("loans.actions.rateChange")}</Text>
              </Button>
              <Button
                testID="loan-prepay-open"
                class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
                onPress={() => {
                  prepaySettle.set(false);
                  showPrepay.set(true);
                }}
              >
                <Text class="text-[12px] text-foreground">{t("loans.actions.prepay")}</Text>
              </Button>
              <Button
                testID="loan-settle-open"
                class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
                onPress={() => {
                  prepaySettle.set(true);
                  showPrepay.set(true);
                }}
              >
                <Text class="text-[12px] text-foreground">{t("loans.actions.settle")}</Text>
              </Button>
              <View class="w-[190px]">
                <SingleSelect
                  name="loan-detail-account"
                  value={newPaymentAccountId}
                  items={accountItems()}
                  onChange={(v) => newPaymentAccountId.set(v)}
                />
              </View>
              <Button
                class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
                disabled={
                  acting() || newPaymentAccountId() === detail()!.loan.default_payment_account_id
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
                <Text class="text-[12px] text-foreground">{t("loans.actions.changeAccount")}</Text>
              </Button>
              <Button
                testID="loan-delete-open"
                class="h-8 px-3 rounded-[6px] border border-destructive/40 bg-destructive/10 hover:bg-destructive/20 items-center justify-center"
                onPress={() => showDelete.set(true)}
              >
                <Text class="text-[12px] text-destructive">{t("loans.actions.delete")}</Text>
              </Button>
            </View>
          </If>

          <View class="flex-1 min-h-[220px] rounded-[12px] border border-border bg-card p-4 gap-2">
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <Text class="text-[13px] font-semibold text-foreground">
                {t("loans.detailSections.occurrences")}
              </Text>
              <View class="flex-row flex-wrap items-center gap-1">
                <Each
                  of={["all", "pending", "paid", "cancelled"] as OccurrenceFilter[]}
                  key={(f) => f}
                >
                  {(f) => {
                    const active = () => occFilter() === f();
                    return (
                      <Button
                        class={`h-7 px-2.5 rounded-[5px] border items-center justify-center ${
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
                          class={`text-[11px] whitespace-nowrap ${
                            active() ? "text-primary font-medium" : "text-foreground"
                          }`}
                        >
                          {t(`loans.occurrenceFilter.${f()}`)}
                        </Text>
                      </Button>
                    );
                  }}
                </Each>
              </View>
            </View>

            <View class="flex-1 min-h-[160px]">
              <ScrollableDataTable
                columns={columns()}
                data={pageRows()}
                rowHeight={36}
                headerHeight={32}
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
                  <View class="flex-row items-center justify-between border-b border-border/50 py-1.5">
                    <Text class="text-[12px] text-foreground tabular-nums">
                      {rc().effective_date} · {formatRatePercent(rc().annual_rate_bps)}
                    </Text>
                    <Button
                      class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
                      disabled={acting()}
                      onPress={() => {
                        void runAction(
                          () => LedgerLoan.revokeRateChange(rc().id),
                          "loans.msg.revokeDone",
                        );
                      }}
                    >
                      <Text class="text-[11px] text-foreground">{t("loans.actions.revoke")}</Text>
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
                {(p) => (
                  <View class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border/50 py-1.5">
                    <Text class="text-[12px] text-foreground tabular-nums">
                      {p().prepayment_date} · {fmt(p().principal_cents)}
                    </Text>
                    <View class="flex-row items-center gap-1">
                      <If when={(anomalyByPrep().get(p().id) ?? []).includes("missing_transfer")}>
                        <Button
                          class="h-6 px-2 rounded-[5px] border border-warning/40 bg-warning/10 items-center justify-center"
                          disabled={acting()}
                          onPress={() => {
                            void repairPrepMissing(p().id, "payment");
                          }}
                        >
                          <Text class="text-[10px] text-warning">
                            {t("loans.anomaly.missing_transfer")}
                          </Text>
                        </Button>
                      </If>
                      <Button
                        class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
                        disabled={acting()}
                        onPress={() => {
                          void runAction(
                            () => LedgerLoan.revokePrepayment(p().id),
                            "loans.msg.revokeDone",
                          );
                        }}
                      >
                        <Text class="text-[11px] text-foreground">{t("loans.actions.revoke")}</Text>
                      </Button>
                    </View>
                  </View>
                )}
              </Each>
            </View>
          </If>
        </View>
      </If>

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
        name="loan-delete-confirm"
        testID="loan-delete-modal"
        open={showDelete}
        onOpenChange={(next) => showDelete.set(next)}
      >
        <ModalCard testID="loan-delete-modal-card" width={400} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("loans.actions.delete")}
          </Text>
          <Text class="text-[13px] text-foreground">{t("loans.confirm.delete")}</Text>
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
                {t("loans.actions.confirm")}
              </Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>
    </View>
  );
}
