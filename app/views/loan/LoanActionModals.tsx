import { cleanup, effect, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { LedgerLoan } from "../../api";
import { AppDialog, Field, ModalCard, MoneyInput, SingleSelect } from "../../components";
import { t, type TranslationKey } from "nsh/i18n";
import { formatAmount } from "../../money";
import { todayIsoDate } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { categories, fundingCandidateAccounts } from "../../state/referenceStore";
import { isPhoneTier, showShortcutHints, touchControlHeight } from "../../state/responsive";
import { toastSuccess, toastWarning } from "../../state/toast";
import type { Currency, LoanOccurrence, PrepaymentPreview, PrepaymentStrategy } from "../../types";
import { bindLoanModalSubmit, modalSubmitShortcutHint, percentTextToBps } from "./loanHelpers";

const inputCls =
  "h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground";

export function LoanMethodologyModal(props: { open: () => boolean; onClose: () => void }) {
  const unsupportedKeys: TranslationKey[] = [
    "loans.methodology.unsupportedNoPenalty",
    "loans.methodology.unsupportedNoDayCount",
    "loans.methodology.unsupportedNoParent",
    "loans.methodology.unsupportedSoftDelete",
  ];

  return (
    <AppDialog
      name="loan-methodology"
      testID="loan-methodology-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="loan-methodology-modal-card" width={540}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between">
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("loans.methodology.title")}
          </Text>
          <Button
            class="w-8 h-8 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={props.onClose}
          >
            <Text class="text-[16px] text-muted-foreground">×</Text>
          </Button>
        </View>

        <Scroll class={isPhoneTier() ? "flex-1 min-h-0 px-4 py-3.5" : "max-h-[540px] px-5 py-4"}>
          <View class="gap-3.5 pb-2">
            <View
              testID="loan-methodology-dual"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
                  {t("loans.methodology.dualTitle")}
                </Text>
                <View class="px-2 h-5 rounded-full bg-secondary flex-row items-center shrink-0">
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                    {t("loans.methodology.visualTag")}
                  </Text>
                </View>
              </View>

              <View class="gap-2">
                <View class="rounded-[8px] bg-primary/10 px-3 py-2 gap-1.5">
                  <Text class="text-[10px] font-semibold text-primary">
                    {t("loans.methodology.leg1Label")}
                  </Text>
                  <View class="flex-row items-center gap-2">
                    <View class="flex-1 rounded-[6px] bg-card border border-border/70 py-1 items-center">
                      <Text class="text-[11px] font-medium text-foreground">
                        {t("loans.methodology.leg1From")}
                      </Text>
                    </View>
                    <Text class="text-[14px] font-semibold text-primary shrink-0">→</Text>
                    <View class="flex-1 rounded-[6px] bg-card border border-primary/35 py-1 items-center">
                      <Text class="text-[11px] font-medium text-primary">
                        {t("loans.methodology.leg1To")}
                      </Text>
                    </View>
                  </View>
                </View>

                <View class="rounded-[8px] bg-warning/10 px-3 py-2 gap-1.5">
                  <Text class="text-[10px] font-semibold text-warning">
                    {t("loans.methodology.leg2Label")}
                  </Text>
                  <View class="flex-row items-center gap-2">
                    <View class="flex-1 rounded-[6px] bg-card border border-warning/35 py-1 items-center">
                      <Text class="text-[11px] font-medium text-foreground">
                        {t("loans.methodology.leg2From")}
                      </Text>
                    </View>
                    <Text class="text-[14px] font-semibold text-warning shrink-0">→</Text>
                    <View class="flex-1 rounded-[6px] bg-card border border-border/70 py-1 items-center">
                      <Text class="text-[11px] font-medium text-warning">
                        {t("loans.methodology.leg2To")}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>

              <View class="rounded-[6px] bg-secondary/50 px-2.5 py-1.5">
                <Text class="text-[11px] font-medium text-foreground text-center">
                  {t("loans.methodology.dualFormula")}
                </Text>
              </View>

              <Text class="text-[11px] text-muted-foreground leading-[16px]">
                {t("loans.methodology.dualFoot")}
              </Text>
            </View>

            <View
              testID="loan-methodology-modes"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("loans.methodology.modesVisualTitle")}
              </Text>

              <View class="gap-2">
                <View class="flex-row items-start gap-2.5">
                  <View class="w-2.5 h-2.5 rounded-full bg-primary mt-1 shrink-0" />
                  <View class="flex-1 min-w-0 gap-0.5">
                    <Text class="text-[12px] font-semibold text-foreground">
                      {t("loans.methodology.modeBindShort")}
                    </Text>
                    <Text class="text-[11px] text-muted-foreground leading-[16px]">
                      {t("loans.methodology.modeBindHint")}
                    </Text>
                  </View>
                </View>
                <View class="flex-row items-start gap-2.5">
                  <View class="w-2.5 h-2.5 rounded-full bg-success mt-1 shrink-0" />
                  <View class="flex-1 min-w-0 gap-0.5">
                    <Text class="text-[12px] font-semibold text-foreground">
                      {t("loans.methodology.modeMidShort")}
                    </Text>
                    <Text class="text-[11px] text-muted-foreground leading-[16px]">
                      {t("loans.methodology.modeMidHint")}
                    </Text>
                  </View>
                </View>
                <View class="flex-row items-start gap-2.5">
                  <View class="w-2.5 h-2.5 rounded-full bg-warning mt-1 shrink-0" />
                  <View class="flex-1 min-w-0 gap-0.5">
                    <Text class="text-[12px] font-semibold text-foreground">
                      {t("loans.methodology.modeNewShort")}
                    </Text>
                    <Text class="text-[11px] text-muted-foreground leading-[16px]">
                      {t("loans.methodology.modeNewHint")}
                    </Text>
                  </View>
                </View>
              </View>
            </View>

            <View
              testID="loan-methodology-recalc"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("loans.methodology.recalcTitle")}
              </Text>

              <View class="flex-row items-center gap-1.5">
                <View class="flex-1 h-2.5 rounded-l-full bg-muted-foreground/45" />
                <View class="w-[3px] h-5 rounded-full bg-foreground shrink-0" />
                <View class="flex-1 h-2.5 rounded-r-full bg-primary" />
              </View>

              <View class="flex-row items-center justify-between -mt-1 px-0.5">
                <Text class="text-[10px] font-medium text-muted-foreground">
                  {t("loans.methodology.timelinePast")}
                </Text>
                <Text class="text-[10px] font-semibold text-foreground">
                  {t("loans.methodology.timelineChange")}
                </Text>
                <Text class="text-[10px] font-medium text-primary">
                  {t("loans.methodology.timelineFuture")}
                </Text>
              </View>

              <View class="flex-row gap-2.5">
                <View class="flex-1 min-w-0 rounded-[8px] bg-muted/50 px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-foreground">
                    {t("loans.methodology.timelinePast")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("loans.methodology.timelinePastDesc")}
                  </Text>
                </View>
                <View class="flex-1 min-w-0 rounded-[8px] bg-primary/10 px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-primary">
                    {t("loans.methodology.timelineFuture")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("loans.methodology.timelineFutureDesc")}
                  </Text>
                </View>
              </View>

              <Text class="text-[11px] text-muted-foreground leading-[16px]">
                {t("loans.methodology.recalcFoot")}
              </Text>
            </View>

            <View
              testID="loan-methodology-order"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("loans.methodology.orderTitle")}
              </Text>
              <View class="gap-1.5">
                <View class="flex-row items-start gap-2">
                  <View class="w-1.5 h-1.5 rounded-full bg-primary mt-1.5 shrink-0" />
                  <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
                    {t("loans.methodology.orderPay")}
                  </Text>
                </View>
                <View class="flex-row items-start gap-2">
                  <View class="w-1.5 h-1.5 rounded-full bg-warning mt-1.5 shrink-0" />
                  <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
                    {t("loans.methodology.orderUndo")}
                  </Text>
                </View>
                <View class="flex-row items-start gap-2">
                  <View class="w-1.5 h-1.5 rounded-full bg-muted-foreground mt-1.5 shrink-0" />
                  <Text class="text-[11px] text-muted-foreground flex-1 min-w-0 leading-[16px]">
                    {t("loans.methodology.orderAdjustHint")}
                  </Text>
                </View>
                <View class="flex-row items-start gap-2">
                  <View class="w-1.5 h-1.5 rounded-full bg-success mt-1.5 shrink-0" />
                  <Text class="text-[11px] text-muted-foreground flex-1 min-w-0 leading-[16px]">
                    {t("loans.methodology.orderReconcileHint")}
                  </Text>
                </View>
              </View>
            </View>

            <View
              testID="loan-methodology-scope"
              class="rounded-[12px] border border-border/80 bg-secondary/25 p-3.5 gap-2"
            >
              <Text class="text-[12px] font-semibold text-muted-foreground">
                {t("loans.methodology.unsupportedTitle")}
              </Text>
              <View class="gap-1.5">
                <Each of={unsupportedKeys} key={(k) => k}>
                  {(key) => (
                    <View class="flex-row items-center gap-2">
                      <View class="w-4 h-4 rounded-full bg-muted items-center justify-center shrink-0">
                        <Text class="text-[10px] text-muted-foreground leading-[10px]">×</Text>
                      </View>
                      <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
                        {t(key())}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </View>
        </Scroll>

        <View class="shrink-0 px-4 py-3 border-t border-border flex-row justify-end">
          <Button
            class={
              isPhoneTier()
                ? "w-full min-h-12 py-1 rounded-[8px] bg-primary items-center justify-center"
                : `${touchControlHeight("h-8")} px-5 rounded-[6px] bg-primary items-center justify-center`
            }
            onPress={props.onClose}
          >
            <Text class="text-[13px] font-medium text-primary-foreground">{t("common.close")}</Text>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}

export function LoanPayModal(props: {
  open: () => boolean;
  occurrence: () => LoanOccurrence | null;
  currency: () => Currency | undefined;
  onClose: () => void;
  onDone: () => void;
}) {
  const actualPayment = signal<number | null>(null);
  const actualInterest = signal<number | null>(null);
  const payDate = signal(todayIsoDate());
  const saving = signal(false);
  const errorText = signal<string | null>(null);

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  effect(() => {
    const occ = props.occurrence();
    if (!props.open() || !occ) return;
    queueMicrotask(() => {
      if (!mounted || !props.open() || props.occurrence() !== occ) return;
      actualPayment.set(occ.planned_payment_cents);
      actualInterest.set(occ.planned_interest_cents);
      payDate.set(occ.due_date);
      errorText.set(null);
    });
  });

  const submit = async () => {
    const occ = props.occurrence();
    if (!occ || saving()) return;
    const pay = actualPayment();
    const interest = actualInterest() ?? 0;
    if (pay === null || pay <= 0) {
      toastWarning(t("loans.validation.paymentInvalid"));
      return;
    }
    if (interest < 0) {
      toastWarning(t("loans.validation.interestInvalid"));
      return;
    }
    if (interest > pay) {
      toastWarning(t("loans.validation.interestExceeds"));
      return;
    }
    saving.set(true);
    errorText.set(null);
    try {
      await LedgerLoan.payOccurrence(occ.id, {
        actual_payment_cents: pay,
        actual_interest_cents: interest,
        date: payDate().trim() || occ.due_date,
      });
      toastSuccess(t("loans.msg.payDone"));
      props.onClose();
      props.onDone();
    } catch (err) {
      errorText.set(reportAppError(err));
    } finally {
      saving.set(false);
    }
  };

  bindLoanModalSubmit("loan-pay", props.open, () => {
    if (!saving()) void submit();
  });

  return (
    <AppDialog
      name="loan-pay"
      testID="loan-pay-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="loan-pay-modal-card" width={440} contentClass="p-5 gap-3">
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[15px] font-semibold text-card-foreground">{t("loans.pay.title")}</Text>
          <If when={props.occurrence() !== null}>
            <View class="rounded-[5px] bg-muted px-2 py-0.5">
              <Text class="text-[11px] text-muted-foreground tabular-nums">
                {t("loans.pay.periodLabel", { n: props.occurrence()!.period_number })}
              </Text>
            </View>
          </If>
        </View>
        <If when={errorText() !== null}>
          <Text class="text-[12px] text-destructive">{errorText()}</Text>
        </If>
        <Text class="text-[12px] text-muted-foreground tabular-nums">
          {t("loans.pay.plannedHint", {
            payment: formatAmount(props.occurrence()?.planned_payment_cents ?? 0, props.currency()),
            interest: formatAmount(
              props.occurrence()?.planned_interest_cents ?? 0,
              props.currency(),
            ),
          })}
        </Text>
        <Field label={t("loans.occurrenceColumns.actualPayment")}>
          <MoneyInput cents={actualPayment} onCentsChange={(v) => actualPayment.set(v)} />
        </Field>
        <Field label={t("loans.occurrenceColumns.actualInterest")}>
          <MoneyInput cents={actualInterest} onCentsChange={(v) => actualInterest.set(v)} />
        </Field>
        <View class="rounded-[6px] bg-muted/50 px-3 py-2 flex-row items-center justify-between gap-2">
          <Text class="text-[11px] text-muted-foreground">{t("loans.pay.principalHint")}</Text>
          <Text class="text-[12px] font-medium text-foreground tabular-nums shrink-0">
            {formatAmount(
              Math.max(0, (actualPayment() ?? 0) - (actualInterest() ?? 0)),
              props.currency(),
            )}
          </Text>
        </View>
        <Field label={t("loans.pay.date")}>
          <Input
            value={payDate()}
            class={inputCls}
            onChange={(e: { value?: string; text?: string }) =>
              payDate.set(String(e.value ?? e.text ?? ""))
            }
            placeholder="YYYY-MM-DD"
          />
        </Field>
        <View class="flex-row justify-end gap-2 pt-1">
          <Button
            class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center`}
            onPress={props.onClose}
          >
            <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
          </Button>
          <Button
            testID="loan-pay-submit-btn"
            class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 flex-row items-center justify-center gap-1`}
            disabled={saving()}
            onPress={() => {
              void submit();
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">
              {saving() ? t("common.saving") : t("loans.actions.pay")}
            </Text>
            <If when={showShortcutHints() && !saving()}>
              <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">
                {modalSubmitShortcutHint()}
              </Text>
            </If>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}

export function LoanRateModal(props: {
  open: () => boolean;
  loanId: () => string;
  currentRateBps: () => number;
  onClose: () => void;
  onDone: () => void;
}) {
  const effectiveDate = signal(todayIsoDate());
  const ratePercent = signal("");
  const saving = signal(false);
  const errorText = signal<string | null>(null);

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  effect(() => {
    if (!props.open()) return;
    const rateBps = props.currentRateBps();
    queueMicrotask(() => {
      if (!mounted || !props.open()) return;
      effectiveDate.set(todayIsoDate());
      ratePercent.set((rateBps / 100).toFixed(2));
      errorText.set(null);
    });
  });

  const submit = async () => {
    if (saving()) return;
    const bps = percentTextToBps(ratePercent());
    if (bps === null) {
      toastWarning(t("loans.validation.rateInvalid"));
      return;
    }
    saving.set(true);
    errorText.set(null);
    try {
      await LedgerLoan.addRateChange(props.loanId(), effectiveDate().trim() || todayIsoDate(), bps);
      toastSuccess(t("loans.msg.rateChanged"));
      props.onClose();
      props.onDone();
    } catch (err) {
      errorText.set(reportAppError(err));
    } finally {
      saving.set(false);
    }
  };

  bindLoanModalSubmit("loan-rate", props.open, () => {
    if (!saving()) void submit();
  });

  return (
    <AppDialog
      name="loan-rate"
      testID="loan-rate-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="loan-rate-modal-card" width={420} contentClass="p-5 gap-3">
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("loans.rate.title")}
          </Text>
          <Text class="text-[11px] text-muted-foreground tabular-nums">
            {t("loans.rateChange.currentRateHint")}: {(props.currentRateBps() / 100).toFixed(2)}%
          </Text>
        </View>
        <If when={errorText() !== null}>
          <Text class="text-[12px] text-destructive">{errorText()}</Text>
        </If>
        <Field label={t("loans.rate.effectiveDate")}>
          <Input
            value={effectiveDate()}
            class={inputCls}
            onChange={(e: { value?: string; text?: string }) =>
              effectiveDate.set(String(e.value ?? e.text ?? ""))
            }
            placeholder="YYYY-MM-DD"
          />
        </Field>
        <Field label={t("loans.form.annualRatePercent")}>
          <Input
            value={ratePercent()}
            class={inputCls}
            onChange={(e: { value?: string; text?: string }) =>
              ratePercent.set(String(e.value ?? e.text ?? ""))
            }
            placeholder="3.50"
          />
        </Field>
        <View class="flex-row justify-end gap-2 pt-1">
          <Button
            class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center`}
            onPress={props.onClose}
          >
            <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
          </Button>
          <Button
            testID="loan-rate-submit-btn"
            class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 flex-row items-center justify-center gap-1`}
            disabled={saving()}
            onPress={() => {
              void submit();
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">
              {saving() ? t("common.saving") : t("common.save")}
            </Text>
            <If when={showShortcutHints() && !saving()}>
              <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">
                {modalSubmitShortcutHint()}
              </Text>
            </If>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}

export function LoanPrepayModal(props: {
  open: () => boolean;
  loanId: () => string;
  settleMode: () => boolean;
  remainingPrincipalCents: () => number;
  currency: () => Currency | undefined;
  onClose: () => void;
  onDone: () => void;
}) {
  const prepayDate = signal(todayIsoDate());
  const principalCents = signal<number | null>(null);
  const accruedInterestCents = signal<number | null>(0);
  const feeCents = signal<number | null>(0);
  const strategy = signal<PrepaymentStrategy>("shorten_term");
  const feeCategoryId = signal("");
  const paymentAccountId = signal("");
  const preview = signal<PrepaymentPreview | null>(null);
  const saving = signal(false);
  const errorText = signal<string | null>(null);

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  effect(() => {
    if (!props.open()) return;
    const settleMode = props.settleMode();
    const remaining = props.remainingPrincipalCents();
    queueMicrotask(() => {
      if (!mounted || !props.open()) return;
      prepayDate.set(todayIsoDate());
      principalCents.set(settleMode ? remaining : null);
      accruedInterestCents.set(0);
      feeCents.set(0);
      strategy.set("shorten_term");
      feeCategoryId.set("");
      paymentAccountId.set("");
      preview.set(null);
      errorText.set(null);
    });
  });

  const runPreview = async () => {
    const p = principalCents();
    if (!p || p <= 0) {
      toastWarning(t("loans.validation.principalRequired"));
      return;
    }
    errorText.set(null);
    try {
      const res = (await LedgerLoan.previewPrepayment(
        props.loanId(),
        p,
        strategy(),
        accruedInterestCents() ?? 0,
        feeCents() ?? 0,
      )) as PrepaymentPreview;
      preview.set(res);
    } catch (err) {
      errorText.set(reportAppError(err));
    }
  };

  const submit = async () => {
    if (saving()) return;
    if ((feeCents() ?? 0) > 0 && !feeCategoryId()) {
      toastWarning(t("loans.validation.feeCategoryRequired"));
      return;
    }
    saving.set(true);
    errorText.set(null);
    try {
      if (props.settleMode()) {
        await LedgerLoan.settleLoan(
          props.loanId(),
          prepayDate().trim() || todayIsoDate(),
          accruedInterestCents() ?? 0,
          feeCents() ?? 0,
          feeCategoryId() || null,
          paymentAccountId() || null,
        );
        toastSuccess(t("loans.msg.settled"));
      } else {
        const p = principalCents();
        if (!p || p <= 0) {
          toastWarning(t("loans.validation.principalRequired"));
          saving.set(false);
          return;
        }
        await LedgerLoan.executePrepayment(props.loanId(), {
          prepayment_date: prepayDate().trim() || todayIsoDate(),
          principal_cents: p,
          strategy: strategy(),
          accrued_interest_cents: accruedInterestCents() ?? 0,
          fee_cents: feeCents() ?? 0,
          fee_category_id: feeCategoryId() || null,
          payment_account_id: paymentAccountId() || null,
        });
        toastSuccess(t("loans.msg.prepaid"));
      }
      props.onClose();
      props.onDone();
    } catch (err) {
      errorText.set(reportAppError(err));
    } finally {
      saving.set(false);
    }
  };

  bindLoanModalSubmit("loan-prepay", props.open, () => {
    if (!saving()) void submit();
  });

  const accountItems = () => [
    { title: t("loans.prepay.useDefaultAccount"), value: "" },
    ...fundingCandidateAccounts().map((a) => ({
      title: `${a.name} (${a.currency_code})`,
      value: a.id,
    })),
  ];
  const categoryItems = () => [
    { title: "—", value: "" },
    ...categories()
      .filter((c) => c.kind === "expense")
      .map((c) => ({ title: c.name, value: c.id })),
  ];
  const strategyItems = () => [
    { title: t("loans.prepay.shortenTerm"), value: "shorten_term" },
    { title: t("loans.prepay.reducePayment"), value: "reduce_payment" },
  ];

  return (
    <AppDialog
      name="loan-prepay"
      testID="loan-prepay-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="loan-prepay-modal-card" width={480}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between gap-2">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {props.settleMode() ? t("loans.actions.settle") : t("loans.actions.prepay")}
          </Text>
          <Text class="text-[11px] text-muted-foreground tabular-nums">
            {t("loans.prepay.remainingBalanceHint")}:{" "}
            {formatAmount(props.remainingPrincipalCents(), props.currency())}
          </Text>
        </View>

        <Scroll class={isPhoneTier() ? "flex-1 min-h-0 px-4 py-3.5" : "max-h-[540px] px-5 py-4"}>
          <View class="gap-3 pb-1">
            <If when={errorText() !== null}>
              <Text class="text-[12px] text-destructive">{errorText()}</Text>
            </If>
            <Field label={t("loans.prepay.date")}>
              <Input
                value={prepayDate()}
                class={inputCls}
                onChange={(e: { value?: string; text?: string }) =>
                  prepayDate.set(String(e.value ?? e.text ?? ""))
                }
                placeholder="YYYY-MM-DD"
              />
            </Field>
            <If when={!props.settleMode()}>
              <View class={isPhoneTier() ? "gap-3" : "flex-row gap-3"}>
                <View class={isPhoneTier() ? "" : "flex-1"}>
                  <Field label={t("loans.prepay.principal")}>
                    <MoneyInput
                      inputTestID="loan-prepay-principal-input"
                      cents={principalCents}
                      onCentsChange={(v) => {
                        principalCents.set(v);
                        preview.set(null);
                      }}
                    />
                  </Field>
                </View>
                <View class={isPhoneTier() ? "" : "flex-1"}>
                  <Field label={t("loans.prepay.strategy")}>
                    <SingleSelect
                      name="loan-prepay-strategy"
                      value={strategy}
                      items={strategyItems()}
                      onChange={(v) => {
                        strategy.set(v as PrepaymentStrategy);
                        preview.set(null);
                      }}
                    />
                  </Field>
                </View>
              </View>
              <Text class="text-[11px] text-muted-foreground -mt-1.5">
                {t(`loans.hints.prepayStrategy.${strategy()}`)}
              </Text>
            </If>
            <View class={isPhoneTier() ? "gap-3" : "flex-row gap-3"}>
              <View class={isPhoneTier() ? "" : "flex-1"}>
                <Field label={t("loans.prepay.accruedInterest")}>
                  <MoneyInput
                    cents={accruedInterestCents}
                    onCentsChange={(v) => accruedInterestCents.set(v)}
                  />
                </Field>
              </View>
              <View class={isPhoneTier() ? "" : "flex-1"}>
                <Field label={t("loans.prepay.fee")}>
                  <MoneyInput cents={feeCents} onCentsChange={(v) => feeCents.set(v)} />
                </Field>
              </View>
            </View>
            <If when={(feeCents() ?? 0) > 0}>
              <Field label={t("loans.prepay.feeCategory")}>
                <SingleSelect
                  name="loan-prepay-fee-cat"
                  value={feeCategoryId}
                  items={categoryItems()}
                  onChange={(v) => feeCategoryId.set(v)}
                />
              </Field>
            </If>
            <Field label={t("loans.prepay.paymentAccount")}>
              <SingleSelect
                name="loan-prepay-account"
                value={paymentAccountId}
                items={accountItems()}
                onChange={(v) => paymentAccountId.set(v)}
              />
            </Field>
            <If when={props.settleMode()}>
              <View
                testID="loan-settle-total"
                class="rounded-[8px] border border-primary/30 bg-primary/10 px-3 py-2 flex-row items-center justify-between gap-2"
              >
                <Text class="text-[12px] text-muted-foreground">
                  {t("loans.prepay.settleTotal")}
                </Text>
                <Text class="text-[14px] font-semibold text-foreground tabular-nums">
                  {formatAmount(
                    props.remainingPrincipalCents() +
                      (accruedInterestCents() ?? 0) +
                      (feeCents() ?? 0),
                    props.currency(),
                  )}
                </Text>
              </View>
            </If>
            <If when={preview() !== null}>
              <View
                testID="loan-prepay-preview"
                class={`rounded-[8px] border p-3 gap-1.5 ${
                  strategy() === "shorten_term" && !preview()!.shorten_term_valid
                    ? "border-warning/40 bg-warning/10"
                    : "border-info/40 bg-info/10"
                }`}
              >
                <If when={strategy() === "shorten_term" && !preview()!.shorten_term_valid}>
                  <Text class="text-[12px] font-medium text-warning">
                    {t("loans.prepay.previewShortenInvalid")}
                  </Text>
                </If>
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="text-[12px] text-muted-foreground">
                    {t("loans.prepay.previewSaved")}
                  </Text>
                  <Text class="text-[13px] font-semibold text-success tabular-nums">
                    {formatAmount(preview()!.interest_saved_vs_now_cents, props.currency())}
                  </Text>
                </View>
                <If when={preview()!.new_payment_cents !== null}>
                  <View class="flex-row items-center justify-between gap-2">
                    <Text class="text-[12px] text-muted-foreground">
                      {t("loans.prepay.previewNewPayment")}
                    </Text>
                    <Text class="text-[12px] text-foreground tabular-nums">
                      {formatAmount(preview()!.new_payment_cents!, props.currency())}
                    </Text>
                  </View>
                </If>
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="text-[12px] text-muted-foreground">
                    {t("loans.prepay.previewRemainingPeriods")}
                  </Text>
                  <Text class="text-[12px] text-foreground tabular-nums">
                    {t("loans.prepay.previewPeriodsUnit", { n: preview()!.remaining_periods })}
                  </Text>
                </View>
                <If when={preview()!.new_end_date !== null}>
                  <View class="flex-row items-center justify-between gap-2">
                    <Text class="text-[12px] text-muted-foreground">
                      {t("loans.prepay.previewNewEnd")}
                    </Text>
                    <Text class="text-[12px] text-foreground tabular-nums">
                      {preview()!.new_end_date}
                    </Text>
                  </View>
                </If>
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="text-[11px] text-muted-foreground">
                    {t("loans.prepay.previewCurrentTotalInterest")} →{" "}
                    {t("loans.prepay.previewTotalInterestAfter")}
                  </Text>
                  <Text class="text-[11px] text-muted-foreground tabular-nums">
                    {formatAmount(preview()!.current_total_interest_cents, props.currency())} →{" "}
                    {formatAmount(preview()!.total_interest_after_cents, props.currency())}
                  </Text>
                </View>
              </View>
            </If>
          </View>
        </Scroll>

        <View class="shrink-0 px-5 py-3 border-t border-border flex-row items-center justify-between gap-2">
          <If when={!props.settleMode()} else={<View />}>
            <Button
              testID="loan-prepay-preview-btn"
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center`}
              onPress={() => {
                void runPreview();
              }}
            >
              <Text class="text-[12px] text-foreground">{t("loans.actions.preview")}</Text>
            </Button>
          </If>
          <View class="flex-row items-center gap-2">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center`}
              onPress={props.onClose}
            >
              <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              testID="loan-prepay-submit-btn"
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 flex-row items-center justify-center gap-1`}
              disabled={saving()}
              onPress={() => {
                void submit();
              }}
            >
              <Text class="text-[12px] font-medium text-primary-foreground">
                {saving() ? t("common.saving") : t("loans.actions.confirm")}
              </Text>
              <If when={showShortcutHints() && !saving()}>
                <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">
                  {modalSubmitShortcutHint()}
                </Text>
              </If>
            </Button>
          </View>
        </View>
      </ModalCard>
    </AppDialog>
  );
}
