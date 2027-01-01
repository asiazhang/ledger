import { cleanup, effect, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { LedgerLoan } from "../../api";
import { AppDialog, Field, ModalCard, MoneyInput, SingleSelect } from "../../components";
import { t } from "nsh/i18n";
import { formatAmount } from "../../money";
import { todayIsoDate } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { touchControlHeight } from "../../state/responsive";
import {
  baseCurrency,
  categories,
  currencies,
  currencyByCode,
  fundingCandidateAccounts,
  refreshReferenceKinds,
  selectableAccounts,
} from "../../state/referenceStore";
import { toastSuccess, toastWarning } from "../../state/toast";
import type {
  CreateLoanInput,
  CreateLoanMode,
  CreateLoanPreview,
  CreateLoanResult,
  RepaymentMethod,
} from "../../types";
import { percentTextToBps } from "./loanHelpers";

type ModeKind = "new_debt_new_loan" | "new_debt_mid_stream" | "bind_existing";

export function LoanCreateModal(props: {
  open: () => boolean;
  onClose: () => void;
  onCreated: (loanId: string) => void;
}) {
  const name = signal("");
  const modeKind = signal<ModeKind>("new_debt_new_loan");
  const debtAccountId = signal("");
  const debtAccountName = signal("");
  const currencyCode = signal(baseCurrency());
  const principalCents = signal<number | null>(null);
  const repaymentMethod = signal<RepaymentMethod>("equal_payment");
  const annualRateText = signal("3.50");
  const totalPeriodsText = signal("120");
  const repaymentDayText = signal("15");
  const firstRepaymentDate = signal(todayIsoDate());
  const interestCategoryId = signal("");
  const defaultPaymentAccountId = signal("");
  const disbursementAccountId = signal("");
  const disbursementDate = signal(todayIsoDate());
  const preview = signal<CreateLoanPreview | null>(null);
  const saving = signal(false);
  const errorText = signal<string | null>(null);

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  let initialized = false;
  effect(() => {
    if (!props.open()) {
      initialized = false;
      queueMicrotask(() => {
        if (!mounted || props.open()) return;
        if (preview() !== null) preview.set(null);
        if (errorText() !== null) errorText.set(null);
      });
      return;
    }
    if (initialized) return;
    initialized = true;
    queueMicrotask(() => {
      if (!mounted || !props.open()) return;
      const funding = fundingCandidateAccounts();
      const debts = selectableAccounts().filter((a) => a.type === "debt");
      const expenseCats = categories().filter((c) => c.kind === "expense");
      currencyCode.set(baseCurrency());
      defaultPaymentAccountId.set(funding[0]?.id ?? "");
      disbursementAccountId.set("");
      debtAccountId.set(debts[0]?.id ?? "");
      interestCategoryId.set(expenseCats[0]?.id ?? "");
      name.set("");
      debtAccountName.set("");
      principalCents.set(null);
      firstRepaymentDate.set(todayIsoDate());
      disbursementDate.set(todayIsoDate());
    });
  });

  const buildInput = (): CreateLoanInput | null => {
    const trimmedName = name().trim();
    const bps = percentTextToBps(annualRateText());
    const periods = Number(totalPeriodsText().trim());
    const day = Number(repaymentDayText().trim());
    const principal = principalCents();
    if (
      !trimmedName ||
      bps === null ||
      !Number.isInteger(periods) ||
      periods <= 0 ||
      !Number.isInteger(day) ||
      day < 1 ||
      day > 31 ||
      !principal ||
      principal <= 0 ||
      !interestCategoryId() ||
      !defaultPaymentAccountId()
    ) {
      return null;
    }
    const kind = modeKind();
    let mode: CreateLoanMode;
    if (kind === "bind_existing") {
      if (!debtAccountId()) return null;
      mode = {
        kind: "bind_existing",
        debt_account_id: debtAccountId(),
        remaining_principal_cents: principal,
      };
    } else if (kind === "new_debt_mid_stream") {
      mode = {
        kind: "new_debt_mid_stream",
        debt_account_name: debtAccountName().trim() || trimmedName,
        currency_code: currencyCode(),
        remaining_principal_cents: principal,
      };
    } else {
      const disb = disbursementAccountId()
        ? ({
            kind: "funding_account",
            account_id: disbursementAccountId(),
            date: disbursementDate().trim() || todayIsoDate(),
          } as const)
        : ({
            kind: "black_hole",
            date: disbursementDate().trim() || todayIsoDate(),
          } as const);
      mode = {
        kind: "new_debt_new_loan",
        debt_account_name: debtAccountName().trim() || trimmedName,
        currency_code: currencyCode(),
        principal_cents: principal,
        disbursement: disb,
      };
    }
    return {
      name: trimmedName,
      repayment_method: repaymentMethod(),
      annual_rate_bps: bps,
      total_periods: periods,
      repayment_day: day,
      first_repayment_date: firstRepaymentDate().trim() || todayIsoDate(),
      interest_category_id: interestCategoryId(),
      default_payment_account_id: defaultPaymentAccountId(),
      mode,
    };
  };

  const runPreview = async () => {
    const input = buildInput();
    if (!input) {
      toastWarning(t("loans.validation.incomplete"));
      return;
    }
    errorText.set(null);
    try {
      const res = (await LedgerLoan.previewCreateLoan(input)) as CreateLoanPreview;
      preview.set(res);
    } catch (err) {
      errorText.set(reportAppError(err));
    }
  };

  const submit = async () => {
    if (saving()) return;
    const input = buildInput();
    if (!input) {
      toastWarning(t("loans.validation.incomplete"));
      return;
    }
    saving.set(true);
    errorText.set(null);
    try {
      const res = (await LedgerLoan.createLoan(input)) as CreateLoanResult;
      await refreshReferenceKinds(["accounts"]);
      toastSuccess(t("loans.msg.created"));
      props.onClose();
      props.onCreated(res.loan_id);
    } catch (err) {
      errorText.set(reportAppError(err));
    } finally {
      saving.set(false);
    }
  };

  const fundingItems = () =>
    fundingCandidateAccounts().map((a) => ({
      title: `${a.name} (${a.currency_code})`,
      value: a.id,
    }));
  const disbursementItems = () => [
    { title: t("loans.form.disbursementNone"), value: "" },
    ...fundingItems(),
  ];
  const debtItems = () =>
    selectableAccounts()
      .filter((a) => a.type === "debt")
      .map((a) => ({ title: `${a.name} (${a.currency_code})`, value: a.id }));
  const expenseCategoryItems = () =>
    categories()
      .filter((c) => c.kind === "expense")
      .map((c) => ({ title: c.name, value: c.id }));
  const currencyItems = () =>
    currencies().map((c) => ({ title: `${c.code} · ${c.name}`, value: c.code }));
  const methodItems = () => [
    { title: t("loans.method.equal_payment"), value: "equal_payment" },
    { title: t("loans.method.equal_principal"), value: "equal_principal" },
    { title: t("loans.method.interest_only"), value: "interest_only" },
  ];
  const modeItems = () => [
    { title: t("loans.form.modeNew"), value: "new_debt_new_loan" },
    { title: t("loans.form.modeMidStream"), value: "new_debt_mid_stream" },
    { title: t("loans.form.modeBindExisting"), value: "bind_existing" },
  ];

  const inputCls =
    "h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground";

  return (
    <AppDialog
      name="loan-create"
      testID="loan-create-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="loan-create-modal-card" width={560} contentClass="p-5 gap-3">
        <Text class="text-[15px] font-semibold text-card-foreground">{t("loans.createTitle")}</Text>

        <If when={errorText() !== null}>
          <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 py-2">
            <Text class="text-[12px] text-destructive">{errorText()}</Text>
          </View>
        </If>

        <View class="flex-row gap-3">
          <View class="flex-1">
            <Field label={t("loans.form.name")}>
              <Input
                testID="loan-name-input"
                value={name()}
                class={inputCls}
                onChange={(e: { value?: string; text?: string }) =>
                  name.set(String(e.value ?? e.text ?? ""))
                }
                placeholder={t("loans.form.namePlaceholder")}
              />
            </Field>
          </View>
          <View class="flex-1">
            <Field label={t("loans.form.mode")}>
              <SingleSelect
                name="loan-mode"
                value={modeKind}
                items={modeItems()}
                onChange={(v) => modeKind.set(v as ModeKind)}
              />
            </Field>
          </View>
        </View>

        <If when={modeKind() === "bind_existing"}>
          <Field label={t("loans.form.debtAccount")}>
            <SingleSelect
              name="loan-debt-account"
              value={debtAccountId}
              items={debtItems()}
              onChange={(v) => debtAccountId.set(v)}
            />
          </Field>
        </If>

        <If when={modeKind() !== "bind_existing"}>
          <View class="flex-row gap-3">
            <View class="flex-1">
              <Field label={t("loans.form.debtAccountName")}>
                <Input
                  value={debtAccountName()}
                  class={inputCls}
                  onChange={(e: { value?: string; text?: string }) =>
                    debtAccountName.set(String(e.value ?? e.text ?? ""))
                  }
                  placeholder={name() || t("loans.form.debtAccountNamePlaceholder")}
                />
              </Field>
            </View>
            <View class="w-[140px]">
              <Field label={t("loans.form.currency")}>
                <SingleSelect
                  name="loan-currency"
                  value={currencyCode}
                  items={currencyItems()}
                  onChange={(v) => currencyCode.set(v)}
                />
              </Field>
            </View>
          </View>
        </If>

        <View class="flex-row gap-3">
          <View class="flex-1">
            <Field label={t("loans.form.principal")}>
              <MoneyInput
                inputTestID="loan-principal-input"
                cents={principalCents}
                onCentsChange={(v) => principalCents.set(v)}
              />
            </Field>
          </View>
          <View class="flex-1">
            <Field label={t("loans.form.method")}>
              <SingleSelect
                name="loan-method"
                value={repaymentMethod}
                items={methodItems()}
                onChange={(v) => repaymentMethod.set(v as RepaymentMethod)}
              />
            </Field>
          </View>
        </View>

        <View class="flex-row gap-3">
          <View class="flex-1">
            <Field label={t("loans.form.annualRatePercent")}>
              <Input
                testID="loan-rate-input"
                value={annualRateText()}
                class={inputCls}
                onChange={(e: { value?: string; text?: string }) =>
                  annualRateText.set(String(e.value ?? e.text ?? ""))
                }
                placeholder="3.50"
              />
            </Field>
          </View>
          <View class="flex-1">
            <Field label={t("loans.form.totalPeriods")}>
              <Input
                testID="loan-periods-input"
                value={totalPeriodsText()}
                class={inputCls}
                onChange={(e: { value?: string; text?: string }) =>
                  totalPeriodsText.set(String(e.value ?? e.text ?? ""))
                }
                placeholder="120"
              />
            </Field>
          </View>
          <View class="w-[110px]">
            <Field label={t("loans.form.repaymentDay")}>
              <Input
                value={repaymentDayText()}
                class={inputCls}
                onChange={(e: { value?: string; text?: string }) =>
                  repaymentDayText.set(String(e.value ?? e.text ?? ""))
                }
                placeholder="15"
              />
            </Field>
          </View>
        </View>

        <View class="flex-row gap-3">
          <View class="flex-1">
            <Field label={t("loans.form.firstRepaymentDate")}>
              <Input
                value={firstRepaymentDate()}
                class={inputCls}
                onChange={(e: { value?: string; text?: string }) =>
                  firstRepaymentDate.set(String(e.value ?? e.text ?? ""))
                }
                placeholder="YYYY-MM-DD"
              />
            </Field>
          </View>
          <View class="flex-1">
            <Field label={t("loans.form.interestCategory")}>
              <SingleSelect
                name="loan-interest-cat"
                value={interestCategoryId}
                items={expenseCategoryItems()}
                onChange={(v) => interestCategoryId.set(v)}
              />
            </Field>
          </View>
        </View>

        <Field label={t("loans.form.defaultPaymentAccount")}>
          <SingleSelect
            name="loan-payment-account"
            value={defaultPaymentAccountId}
            items={fundingItems()}
            onChange={(v) => defaultPaymentAccountId.set(v)}
          />
        </Field>

        <If when={modeKind() === "new_debt_new_loan"}>
          <View class="flex-row gap-3">
            <View class="flex-1">
              <Field label={t("loans.form.disbursementAccount")}>
                <SingleSelect
                  name="loan-disbursement-account"
                  value={disbursementAccountId}
                  items={disbursementItems()}
                  onChange={(v) => disbursementAccountId.set(v)}
                />
              </Field>
            </View>
            <View class="w-[160px]">
              <Field label={t("loans.form.disbursementDate")}>
                <Input
                  value={disbursementDate()}
                  class={inputCls}
                  onChange={(e: { value?: string; text?: string }) =>
                    disbursementDate.set(String(e.value ?? e.text ?? ""))
                  }
                  placeholder="YYYY-MM-DD"
                />
              </Field>
            </View>
          </View>
        </If>

        <If when={preview() !== null}>
          <View
            testID="loan-create-preview"
            class="rounded-[8px] border border-info/40 bg-info/10 p-3 gap-1"
          >
            <Text class="text-[12px] font-semibold text-foreground">
              {t("loans.preview.title")}
            </Text>
            <Text class="text-[12px] text-foreground tabular-nums">
              {t("loans.preview.summary", {
                firstPayment: formatAmount(
                  preview()!.first_payment_cents,
                  currencyByCode(currencyCode()),
                ),
                totalInterest: formatAmount(
                  preview()!.total_interest_cents,
                  currencyByCode(currencyCode()),
                ),
                totalPayment: formatAmount(
                  preview()!.total_payment_cents,
                  currencyByCode(currencyCode()),
                ),
              })}
            </Text>
          </View>
        </If>

        <View class="flex-row items-center justify-between gap-2 pt-1">
          <Button
            testID="loan-create-preview-btn"
            class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center`}
            onPress={() => {
              void runPreview();
            }}
          >
            <Text class="text-[12px] text-foreground">{t("loans.actions.preview")}</Text>
          </Button>
          <View class="flex-row items-center gap-2">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center`}
              onPress={props.onClose}
            >
              <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              testID="loan-create-submit-btn"
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 items-center justify-center`}
              disabled={saving()}
              onPress={() => {
                void submit();
              }}
            >
              <Text class="text-[12px] font-medium text-primary-foreground">
                {saving() ? t("common.saving") : t("loans.actions.create")}
              </Text>
            </Button>
          </View>
        </View>
      </ModalCard>
    </AppDialog>
  );
}
