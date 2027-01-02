import { cleanup, signal, Text, View } from "nsh";
import { Button, Progress } from "nsh/base";
import { LedgerLoan } from "../../api";
import { ActionIcon } from "../../components";
import { t } from "nsh/i18n";
import { formatAmount } from "../../money";
import { reportAppError } from "../../state/desktop";
import { subscribeLedgerChanged } from "../../state/referenceStore";
import { showShortcutHints } from "../../state/responsive";
import { currentRoute, navigate, replaceRoute } from "../../state/router";
import { bindViewShortcuts, GUIDE_SHORTCUT, GUIDE_SHORTCUT_HINT } from "../../state/shortcuts";
import type { LoanSummary } from "../../types";
import { AutoExecStatusIcon } from "../scheduled/AutoExecStatusIcon";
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

  const activeLoans = () => loans().filter((r) => r.loan.status === "active");
  const paidOffLoans = () => loans().filter((r) => r.loan.status === "paid_off");

  const singleCurrency = () => {
    const active = activeLoans();
    const codes = new Set(active.map((r) => loanCurrencyCode(r.loan) ?? ""));
    if (codes.size !== 1 || active.length === 0) return null;
    return loanCurrency(active[0].loan) ?? null;
  };

  const totalRemaining = () =>
    activeLoans().reduce((sum, r) => sum + r.remaining_principal_cents, 0);
  const totalNextPayment = () =>
    activeLoans().reduce((sum, r) => sum + (r.next_planned_payment_cents ?? 0), 0);

  const renderLoanCard = (row: LoanSummary, isPaidOff: boolean) => {
    const cur = loanCurrency(row.loan);
    const pct = repaymentProgressPercent(
      row.loan.initial_principal_cents,
      row.remaining_principal_cents,
    );
    const repaid = Math.max(0, row.loan.initial_principal_cents - row.remaining_principal_cents);
    return (
      <View
        testID={`loan-card-${row.loan.id}`}
        class="rounded-[12px] border border-border bg-card p-4 gap-3"
      >
        <View class="flex-row flex-wrap items-center justify-between gap-2 min-w-0">
          <View class="flex-row flex-wrap items-center content-center gap-2 flex-1 min-w-0">
            <Text class="text-[15px] font-semibold text-foreground min-w-0 truncate">
              {row.loan.name}
            </Text>
            <View
              class={`rounded-[5px] px-1.5 py-0.5 shrink-0 ${
                isPaidOff ? "bg-success/15 text-success" : "bg-info/15 text-info"
              }`}
            >
              <Text class="text-[11px] whitespace-nowrap">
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
                <Text class="text-[11px] text-destructive whitespace-nowrap">
                  {t("loans.anomalyBadge")}
                </Text>
              </View>
            </If>
          </View>
          <Button
            testID={`loan-open-${row.loan.id}`}
            class="h-7 px-3 rounded-[6px] border border-border bg-card hover:bg-accent shrink-0 items-center justify-center"
            onPress={() => {
              navigate({ name: "loanDetail", params: { id: row.loan.id } });
            }}
          >
            <Text class="text-[12px] text-foreground whitespace-nowrap">
              {t("loans.actions.detail")}
            </Text>
          </Button>
        </View>

        <View class="flex-row flex-wrap gap-6">
          <View class="gap-0.5">
            <Text class="text-[11px] text-muted-foreground">{t("loans.columns.remaining")}</Text>
            <Text class="text-[18px] font-semibold text-foreground tabular-nums">
              {formatAmount(row.remaining_principal_cents, cur)}
            </Text>
          </View>
          <If when={row.next_due_date !== null}>
            <View class="gap-0.5">
              <Text class="text-[11px] text-muted-foreground">{t("loans.columns.nextDue")}</Text>
              <Text class="text-[15px] text-foreground tabular-nums">
                {row.next_due_date}
                {row.next_planned_payment_cents !== null
                  ? ` (${formatAmount(row.next_planned_payment_cents, cur)})`
                  : ""}
              </Text>
            </View>
          </If>
        </View>

        <View class="gap-1">
          <View class="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
            <Text class="text-[11px] text-muted-foreground">{t("loans.progress.label")}</Text>
            <Text class="text-[11px] text-muted-foreground tabular-nums min-w-0">
              {t("loans.progress.principalDetail", {
                paid: formatAmount(repaid, cur),
                total: formatAmount(row.loan.initial_principal_cents, cur),
              })}{" "}
              · {pct}%
            </Text>
          </View>
          <Progress
            value={pct}
            trackClass="h-1.5 rounded-full bg-muted"
            indicatorClass="h-full rounded-full bg-primary"
          />
        </View>

        <View class="flex-row flex-wrap gap-4">
          <Text class="text-[12px] text-muted-foreground tabular-nums">
            {t("loans.columns.rate")}: {formatRatePercent(row.current_annual_rate_bps)}
          </Text>
          <Text class="text-[12px] text-muted-foreground tabular-nums">
            {t("loans.columns.paidPrincipal")}: {formatAmount(row.paid_principal_cents, cur)}
          </Text>
          <Text class="text-[12px] text-muted-foreground tabular-nums">
            {t("loans.columns.paidInterest")}: {formatAmount(row.paid_interest_cents, cur)}
          </Text>
        </View>
      </View>
    );
  };

  return (
    <View testID="loans-view" class="flex-1 min-h-0 gap-3 pb-4">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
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
          <Text class="text-[16px] font-semibold text-foreground">{t("loans.empty.title")}</Text>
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
        </View>
      </If>

      <If when={activeLoans().length > 0}>
        <View testID="loan-summary-bar" class="flex-row flex-wrap gap-3">
          <View class="flex-1 min-w-[160px] rounded-[12px] border border-border bg-card p-4 gap-1">
            <Text class="text-[12px] text-muted-foreground">{t("loans.summary.activeCount")}</Text>
            <Text class="text-[20px] font-semibold text-foreground tabular-nums">
              {activeLoans().length}
            </Text>
          </View>
          <View class="flex-1 min-w-[180px] rounded-[12px] border border-border bg-card p-4 gap-1">
            <Text class="text-[12px] text-muted-foreground">
              {t("loans.summary.totalRemaining")}
            </Text>
            <Text class="text-[20px] font-semibold text-foreground tabular-nums">
              {singleCurrency()
                ? formatAmount(totalRemaining(), singleCurrency()!)
                : t("loans.summary.multiCurrencyHint")}
            </Text>
          </View>
          <View class="flex-1 min-w-[180px] rounded-[12px] border border-border bg-card p-4 gap-1">
            <Text class="text-[12px] text-muted-foreground">
              {t("loans.summary.nextPaymentTotal")}
            </Text>
            <Text class="text-[20px] font-semibold text-foreground tabular-nums">
              {singleCurrency()
                ? formatAmount(totalNextPayment(), singleCurrency()!)
                : t("loans.summary.multiCurrencyHint")}
            </Text>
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
