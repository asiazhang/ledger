import { cleanup, Scroll, signal, Text, View } from "nsh";
import { Button, Progress } from "nsh/base";
import { LedgerLoan } from "../../api";
import { ActionIcon } from "../../components";
import { t } from "nsh/i18n";
import { amountPrivacyEnabled, formatAmount } from "../../money";
import { reportAppError } from "../../state/desktop";
import { subscribeLedgerChanged } from "../../state/referenceStore";
import { showShortcutHints, touchControlHeight } from "../../state/responsive";
import { currentRoute, navigate, replaceRoute } from "../../state/router";
import { bindViewShortcuts, GUIDE_SHORTCUT, GUIDE_SHORTCUT_HINT } from "../../state/shortcuts";
import type { LoanSummary } from "../../types";
import { AutoExecStatusIcon } from "../scheduled/AutoExecStatusIcon";
import { computeDueRelative } from "../scheduled/scheduledHelpers";
import { LoanMethodologyModal } from "./LoanActionModals";
import { LoanCreateModal } from "./LoanCreateModal";
import {
  formatRatePercent,
  loanCurrency,
  loanCurrencyCode,
  repaymentProgressPercent,
} from "./loanHelpers";

export function LoansView() {
  const loans = signal<LoanSummary[]>([]);
  const loading = signal(false);
  const loadError = signal<string | null>(null);
  const showCreate = signal(false);
  const showMethodology = signal(false);

  const load = async () => {
    loading.set(true);
    loadError.set(null);
    try {
      const list = (await LedgerLoan.listLoans()) as LoanSummary[];
      loans.set(list);
      const focusId = currentRoute().query?.focus;
      if (focusId) {
        replaceRoute({ name: "loanDetail", params: { id: focusId } });
      }
    } catch (err) {
      loadError.set(reportAppError(err));
    } finally {
      loading.set(false);
    }
  };

  void load();

  const ledgerSub = subscribeLedgerChanged(
    () => {
      void load();
    },
    { scopes: ["loans", "accounts", "transactions", "scheduled", "currencies"] },
  );
  const unbindShortcuts = bindViewShortcuts(
    {
      n: () => showCreate.set(true),
      [GUIDE_SHORTCUT]: () => showMethodology.set(true),
    },
    { view: "loans" },
  );
  cleanup(() => {
    ledgerSub.unsubscribe();
    unbindShortcuts();
  });

  const activeLoans = () =>
    loans()
      .filter((r) => r.loan.status === "active")
      .sort((a, b) => {
        if (a.has_anomaly !== b.has_anomaly) return a.has_anomaly ? -1 : 1;
        const da = a.next_due_date ?? "9999-12-31";
        const db = b.next_due_date ?? "9999-12-31";
        return da.localeCompare(db);
      });
  const paidOffLoans = () => loans().filter((r) => r.loan.status === "paid_off");

  const dueRelativeText = (isoDate: string) => {
    const rel = computeDueRelative(isoDate);
    if (!rel) return null;
    if (rel.days === 0)
      return { text: t("scheduled.list.dueToday"), tone: "text-primary font-medium" };
    if (rel.isOverdue) {
      return {
        text: t("scheduled.list.overdueDays", { n: Math.abs(rel.days) }),
        tone: "text-destructive font-medium",
      };
    }
    return { text: t("scheduled.list.dueInDays", { n: rel.days }), tone: "text-muted-foreground" };
  };

  const currencyTotals = () => {
    const map = new Map<
      string,
      {
        code: string;
        currency: ReturnType<typeof loanCurrency>;
        remaining: number;
        nextPayment: number;
      }
    >();
    for (const r of activeLoans()) {
      const code = loanCurrencyCode(r.loan) ?? "";
      const existing = map.get(code);
      if (existing) {
        existing.remaining += r.remaining_principal_cents;
        existing.nextPayment += r.next_planned_payment_cents ?? 0;
      } else {
        map.set(code, {
          code,
          currency: loanCurrency(r.loan),
          remaining: r.remaining_principal_cents,
          nextPayment: r.next_planned_payment_cents ?? 0,
        });
      }
    }
    return [...map.values()].sort((a, b) => a.code.localeCompare(b.code));
  };

  const singleCurrencyTotal = () => {
    const list = currencyTotals();
    return list.length === 1 ? list[0] : null;
  };

  const renderLoanCard = (row: LoanSummary, isPaidOff: boolean) => {
    const cur = loanCurrency(row.loan);
    const masked = amountPrivacyEnabled();
    const pct = repaymentProgressPercent(
      row.loan.initial_principal_cents,
      row.remaining_principal_cents,
    );
    const repaid = Math.max(0, row.loan.initial_principal_cents - row.remaining_principal_cents);
    const dueRel = row.next_due_date ? dueRelativeText(row.next_due_date) : null;
    return (
      <View testID={`loan-card-${row.loan.id}`}>
        <Button
          testID={`loan-open-${row.loan.id}`}
          class="w-full rounded-[12px] border border-border bg-card hover:bg-accent/40 active:bg-accent/60 p-3.5 gap-2.5 items-stretch text-left"
          onPress={() => {
            navigate({ name: "loanDetail", params: { id: row.loan.id } });
          }}
        >
          <View class="flex-row flex-wrap items-center justify-between gap-2 min-w-0">
            <View class="flex-row flex-wrap items-center content-center gap-1.5 flex-1 min-w-0">
              <Text class="text-[15px] font-semibold text-foreground min-w-0 truncate">
                {row.loan.name}
              </Text>
              <View
                class={`rounded-[5px] px-1.5 py-0.5 shrink-0 ${
                  isPaidOff ? "bg-success/15" : "bg-info/15"
                }`}
              >
                <Text
                  class={`text-[11px] font-medium whitespace-nowrap ${
                    isPaidOff ? "text-success" : "text-info"
                  }`}
                >
                  {t(`loans.status.${row.loan.status}`)}
                </Text>
              </View>
              <View class="rounded-[5px] bg-muted px-1.5 py-0.5 shrink-0">
                <Text class="text-[11px] text-muted-foreground whitespace-nowrap">
                  {t(`loans.method.${row.loan.repayment_method}`)}
                </Text>
              </View>
              <If when={row.has_anomaly}>
                <View
                  testID="loan-anomaly-badge"
                  class="rounded-[5px] bg-destructive/15 px-1.5 py-0.5 shrink-0"
                >
                  <Text class="text-[11px] font-medium text-destructive whitespace-nowrap">
                    {t("loans.anomalyBadge")}
                  </Text>
                </View>
              </If>
            </View>
            <View class="flex-row items-center gap-0.5 shrink-0">
              <Text class="text-[12px] text-muted-foreground whitespace-nowrap">
                {t("loans.actions.detail")}
              </Text>
              <ActionIcon name="chevron-right" tone="muted" size={13} />
            </View>
          </View>

          <View class="flex-row flex-wrap items-end justify-between gap-x-6 gap-y-2">
            <View class="flex-row flex-wrap items-end gap-x-6 gap-y-1.5">
              <View class="gap-0.5">
                <Text class="text-[11px] text-muted-foreground">
                  {t("loans.columns.remaining")}
                </Text>
                <Text class="text-[18px] font-semibold text-foreground tabular-nums leading-[22px]">
                  {formatAmount(row.remaining_principal_cents, cur)}
                </Text>
              </View>
              <If when={row.next_due_date !== null}>
                <View class="gap-0.5">
                  <Text class="text-[11px] text-muted-foreground">
                    {t("loans.columns.nextDue")}
                  </Text>
                  <View class="flex-row flex-wrap items-baseline gap-1.5">
                    <Text class="text-[13px] font-medium text-foreground tabular-nums">
                      {row.next_due_date}
                    </Text>
                    <If when={row.next_planned_payment_cents !== null}>
                      <Text class="text-[13px] text-foreground tabular-nums">
                        {formatAmount(row.next_planned_payment_cents!, cur)}
                      </Text>
                    </If>
                    <If when={dueRel !== null}>
                      <Text class={`text-[11px] whitespace-nowrap ${dueRel!.tone}`}>
                        {dueRel!.text}
                      </Text>
                    </If>
                  </View>
                </View>
              </If>
            </View>

            <View class="flex-row flex-wrap items-center gap-x-4 gap-y-0.5">
              <Text class="text-[12px] text-muted-foreground tabular-nums">
                {t("loans.columns.rate")}: {formatRatePercent(row.current_annual_rate_bps)}
              </Text>
              <Text class="text-[12px] text-info font-medium tabular-nums">
                {t("loans.columns.paidPrincipal")}: {formatAmount(row.paid_principal_cents, cur)}
              </Text>
              <Text class="text-[12px] text-warning font-medium tabular-nums">
                {t("loans.columns.paidInterest")}: {formatAmount(row.paid_interest_cents, cur)}
              </Text>
            </View>
          </View>

          <View class="flex-row items-center gap-3 min-w-0">
            <View class="flex-1 min-w-0 gap-1">
              <Progress
                value={masked ? 0 : pct}
                trackClass="h-1.5 rounded-full bg-muted"
                indicatorClass={`h-full rounded-full ${isPaidOff ? "bg-success" : "bg-primary"}`}
              />
              <View class="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-0.5 min-w-0">
                <Text class="text-[11px] text-muted-foreground tabular-nums truncate">
                  {t("loans.progress.principalDetail", {
                    paid: formatAmount(repaid, cur),
                    total: formatAmount(row.loan.initial_principal_cents, cur),
                  })}
                </Text>
                <Text class="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap shrink-0">
                  {t("loans.progress.periodDetail", {
                    paid: row.paid_periods,
                    total: row.paid_periods + row.pending_periods,
                  })}
                </Text>
              </View>
            </View>
            <If when={!masked}>
              <Text class="text-[12px] font-medium text-foreground tabular-nums w-10 text-right shrink-0">
                {pct}%
              </Text>
            </If>
          </View>
        </Button>
      </View>
    );
  };

  return (
    <View testID="loans-view" class="flex-1 min-h-0 gap-3">
      <View class="shrink-0 flex-row flex-wrap items-center justify-between gap-2">
        <Text class="text-[16px] font-semibold text-foreground">{t("loans.listTitle")}</Text>
        <View class="flex-row flex-wrap items-center gap-2">
          <AutoExecStatusIcon />
          <Button
            testID="loan-methodology-btn"
            class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5"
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
          <Button
            testID="loan-create-open"
            class="h-8 px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 flex-row items-center justify-center gap-1.5"
            onPress={() => showCreate.set(true)}
          >
            <ActionIcon name="plus" tone="onPrimary" size={13} />
            <View class="flex-row items-baseline gap-1.5">
              <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                {t("loans.actions.create")}
              </Text>
              <If when={showShortcutHints()}>
                <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">n</Text>
              </If>
            </View>
          </Button>
        </View>
      </View>

      <Scroll class="flex-1 min-h-0">
        <View class="gap-3 pb-4">
          <If when={loadError() !== null}>
            <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-3 flex-row flex-wrap items-center justify-between gap-2">
              <Text class="text-[12px] text-destructive flex-1 min-w-[140px]">{loadError()}</Text>
              <Button
                class="h-7 px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
                onPress={() => {
                  void load();
                }}
              >
                <Text class="text-[12px] text-foreground">{t("common.retry")}</Text>
              </Button>
            </View>
          </If>

          <If when={loading() && loans().length === 0}>
            <Text class="text-[13px] text-muted-foreground">{t("common.loading")}</Text>
          </If>

          <If when={!loading() && loadError() === null && loans().length === 0}>
            <View
              testID="loan-empty-guide"
              class="rounded-[12px] border border-border bg-card p-6 gap-4 items-start"
            >
              <Text class="text-[16px] font-semibold text-foreground">
                {t("loans.empty.title")}
              </Text>
              <Text class="text-[13px] text-muted-foreground">{t("loans.empty.subtitle")}</Text>
              <View class="flex-row flex-wrap gap-2">
                <View class="rounded-[6px] bg-muted px-2 py-1">
                  <Text class="text-[11px] text-muted-foreground">
                    {t("loans.empty.capabilities.bankBasis")}
                  </Text>
                </View>
                <View class="rounded-[6px] bg-muted px-2 py-1">
                  <Text class="text-[11px] text-muted-foreground">
                    {t("loans.empty.capabilities.splitPrincipalInterest")}
                  </Text>
                </View>
                <View class="rounded-[6px] bg-muted px-2 py-1">
                  <Text class="text-[11px] text-muted-foreground">
                    {t("loans.empty.capabilities.rateAndPrepay")}
                  </Text>
                </View>
                <View class="rounded-[6px] bg-muted px-2 py-1">
                  <Text class="text-[11px] text-muted-foreground">
                    {t("loans.empty.capabilities.reconcileRepair")}
                  </Text>
                </View>
              </View>
              <Text class="text-[12px] text-muted-foreground">{t("loans.empty.disclaimer")}</Text>
              <Button
                testID="loan-empty-create-btn"
                class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-primary hover:bg-primary/90 flex-row items-center justify-center gap-1.5`}
                onPress={() => showCreate.set(true)}
              >
                <ActionIcon name="plus" tone="onPrimary" size={13} />
                <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                  {t("loans.empty.startButton")}
                </Text>
              </Button>
            </View>
          </If>

          <If when={activeLoans().length > 0}>
            <View testID="loan-summary-bar" class="flex-row flex-wrap gap-3">
              <View class="flex-1 min-w-[140px] rounded-[12px] border border-border bg-card p-3.5 gap-1">
                <Text class="text-[12px] text-muted-foreground">
                  {t("loans.summary.activeCount")}
                </Text>
                <Text class="text-[20px] font-semibold text-foreground tabular-nums">
                  {activeLoans().length}
                </Text>
              </View>
              <View class="flex-1 min-w-[160px] rounded-[12px] border border-border bg-card p-3.5 gap-1">
                <Text class="text-[12px] text-muted-foreground">
                  {t("loans.summary.totalRemaining")}
                </Text>
                <If
                  when={singleCurrencyTotal() !== null}
                  else={
                    <View class="gap-0.5">
                      <Each of={currencyTotals()} key={(g) => g.code}>
                        {(g) => (
                          <Text class="text-[14px] font-semibold text-foreground tabular-nums">
                            {g().code ? `${g().code} ` : ""}
                            {formatAmount(g().remaining, g().currency)}
                          </Text>
                        )}
                      </Each>
                    </View>
                  }
                >
                  <Text class="text-[20px] font-semibold text-foreground tabular-nums">
                    {formatAmount(
                      singleCurrencyTotal()!.remaining,
                      singleCurrencyTotal()!.currency,
                    )}
                  </Text>
                </If>
              </View>
              <View class="flex-1 min-w-[160px] rounded-[12px] border border-border bg-card p-3.5 gap-1">
                <Text class="text-[12px] text-muted-foreground">
                  {t("loans.summary.nextPaymentTotal")}
                </Text>
                <If
                  when={singleCurrencyTotal() !== null}
                  else={
                    <View class="gap-0.5">
                      <Each of={currencyTotals()} key={(g) => g.code}>
                        {(g) => (
                          <Text class="text-[14px] font-semibold text-foreground tabular-nums">
                            {g().code ? `${g().code} ` : ""}
                            {formatAmount(g().nextPayment, g().currency)}
                          </Text>
                        )}
                      </Each>
                    </View>
                  }
                >
                  <Text class="text-[20px] font-semibold text-foreground tabular-nums">
                    {formatAmount(
                      singleCurrencyTotal()!.nextPayment,
                      singleCurrencyTotal()!.currency,
                    )}
                  </Text>
                </If>
              </View>
            </View>
          </If>

          <If when={activeLoans().length > 0}>
            <View testID="loan-active-section" class="gap-2.5">
              <Text class="text-[13px] font-semibold text-muted-foreground">
                {t("loans.activeSection")}
              </Text>
              <Each of={activeLoans()} key={(r) => r.loan.id}>
                {(row) => renderLoanCard(row(), false)}
              </Each>
            </View>
          </If>

          <If when={paidOffLoans().length > 0}>
            <View testID="loan-paid-off-section" class="gap-2.5">
              <Text class="text-[13px] font-semibold text-muted-foreground">
                {t("loans.paidOffSection")}
              </Text>
              <Each of={paidOffLoans()} key={(r) => r.loan.id}>
                {(row) => renderLoanCard(row(), true)}
              </Each>
            </View>
          </If>
        </View>
      </Scroll>

      <LoanCreateModal
        open={showCreate}
        onClose={() => showCreate.set(false)}
        onCreated={(id) => {
          navigate({ name: "loanDetail", params: { id } });
        }}
      />

      <LoanMethodologyModal open={showMethodology} onClose={() => showMethodology.set(false)} />
    </View>
  );
}
