import { cleanup, effect, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { LedgerScheduled } from "../../api";
import {
  AppDialog,
  CountNumberInput,
  Field,
  ModalCard,
  MoneyInput,
  MonthDayPicker,
  PinyinCombobox,
  SingleSelect,
  UnifiedPeriodPicker,
} from "../../components";
import { t, type TranslationKey } from "nsh/i18n";
import { formatAmount } from "../../money";
import { todayIsoDate } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { touchControlHeight } from "../../state/responsive";
import {
  accountById,
  baseCurrency,
  categories,
  currencyByCode,
  merchants,
  selectableAccounts,
} from "../../state/referenceStore";
import {
  CYCLE_PRESETS,
  INTEREST_INPUT_MODES,
  composeStartDate,
  cyclePresetToRecurrence,
  recurrenceLabel,
  resolveInstallmentTotals,
  splitInstallmentSchedule,
  type CyclePreset,
  type InterestInputMode,
} from "./scheduledHelpers";
import { toastSuccess } from "../../state/toast";
import type {
  CreateScheduledInput,
  ScheduledKind,
  ScheduledTransactionWithExt,
  UpdateSubscriptionInput,
} from "../../types";

export function ScheduledPlanModal(props: {
  open: () => boolean;
  kind: () => ScheduledKind;
  editing: () => ScheduledTransactionWithExt | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const accountId = signal("");
  const toAccountId = signal("");
  const categoryId = signal<string | null>(null);
  const merchantId = signal<string | null>(null);
  const amountCents = signal<number | null>(null);
  const totalAmountCents = signal<number | null>(null);
  const principalCents = signal<number | null>(null);
  const interestInputMode = signal<InterestInputMode>("total_interest");
  const interestModeValueCents = signal<number | null>(null);
  const totalInterestCents = signal<number | null>(null);
  const totalOccurrences = signal<number | null>(null);
  const currencyCode = signal(baseCurrency());
  const cyclePreset = signal<CyclePreset>("monthly");
  const initialToday = todayIsoDate();
  const recurrenceDay = signal<number | null>(Number(initialToday.slice(8, 10)));
  const startMonth = signal(initialToday.slice(0, 7));
  const startDate = signal(initialToday);
  const note = signal("");
  const saving = signal(false);
  const errorText = signal<string | null>(null);
  const submitted = signal(false);

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  let lastSyncedKey = "";

  const activeKind = () => props.editing()?.core.kind ?? props.kind();

  const pickValidToAccount = (fromId: string, preferredId?: string) => {
    const fromAcc = accountById(fromId);
    const candidates = selectableAccounts().filter(
      (a) => a.id !== fromId && (!fromAcc || a.currency_code === fromAcc.currency_code),
    );
    if (preferredId && candidates.some((a) => a.id === preferredId)) {
      return preferredId;
    }
    return candidates[0]?.id ?? "";
  };

  effect(() => {
    if (!props.open()) {
      lastSyncedKey = "";
      return;
    }
    const editing = props.editing();
    const kind = props.kind();
    const key = editing ? `edit:${editing.core.id}` : `create:${kind}`;
    if (key === lastSyncedKey) return;
    lastSyncedKey = key;
    queueMicrotask(() => {
      if (!mounted || lastSyncedKey !== key) return;
      errorText.set(null);
      submitted.set(false);
      if (editing) {
        accountId.set(editing.core.account_id);
        toAccountId.set(editing.to_account_id ?? "");
        categoryId.set(editing.core.category_id ?? null);
        merchantId.set(editing.merchant_id ?? null);
        amountCents.set(editing.core.amount_cents);
        totalAmountCents.set(editing.total_amount_cents ?? null);
        totalInterestCents.set(editing.total_interest_cents ?? null);
        principalCents.set(
          editing.total_amount_cents !== null
            ? editing.total_amount_cents - (editing.total_interest_cents ?? 0)
            : null,
        );
        interestInputMode.set("total_interest");
        interestModeValueCents.set(editing.total_interest_cents ?? null);
        totalOccurrences.set(editing.total_occurrences ?? null);
        currencyCode.set(editing.core.currency_code);
        cyclePreset.set(
          editing.core.recurrence_type === "yearly"
            ? "yearly"
            : editing.core.recurrence_interval === 6
              ? "semiannual"
              : editing.core.recurrence_interval === 3
                ? "quarterly"
                : "monthly",
        );
        recurrenceDay.set(
          editing.core.recurrence_day ?? Number(editing.core.start_date.slice(8, 10)),
        );
        startMonth.set(editing.core.start_date.slice(0, 7));
        startDate.set(editing.core.start_date);
        note.set(editing.core.note ?? "");
      } else {
        const accs = selectableAccounts();
        const firstAcc = accs[0];
        accountId.set(firstAcc?.id ?? "");
        toAccountId.set(
          kind === "scheduled_transfer" && firstAcc ? pickValidToAccount(firstAcc.id) : "",
        );
        categoryId.set(null);
        merchantId.set(null);
        amountCents.set(null);
        totalAmountCents.set(null);
        principalCents.set(null);
        interestInputMode.set("total_interest");
        interestModeValueCents.set(null);
        interestRoundedHint.set(null);
        totalInterestCents.set(null);
        totalOccurrences.set(kind === "installment" ? 12 : null);
        currencyCode.set(firstAcc?.currency_code ?? baseCurrency());
        const today = todayIsoDate();
        cyclePreset.set("monthly");
        recurrenceDay.set(Number(today.slice(8, 10)));
        startMonth.set(today.slice(0, 7));
        startDate.set(today);
        note.set("");
      }
    });
  });

  const accountItems = () =>
    selectableAccounts().map((a) => ({ title: `${a.name} (${a.currency_code})`, value: a.id }));

  const toAccountItems = () => {
    const fromId = accountId();
    const fromAcc = accountById(fromId);
    return selectableAccounts()
      .filter((a) => a.id !== fromId && (!fromAcc || a.currency_code === fromAcc.currency_code))
      .map((a) => ({ title: `${a.name} (${a.currency_code})`, value: a.id }));
  };

  const categoryOptions = () =>
    categories()
      .filter((c) => c.kind === "expense")
      .map((c) => ({ title: c.name, value: c.id }));
  const merchantOptions = () => merchants().map((m) => ({ title: m.name, value: m.id }));
  const cycleItems = () =>
    CYCLE_PRESETS.map((p) => ({ title: t(`scheduled.cycle.${p}`), value: p }));
  const monthDayHelper = () => {
    const day = recurrenceDay();
    return day !== null && day >= 29 ? t("scheduled.form.monthEndClampHint") : null;
  };
  const monthDayLabel = () =>
    activeKind() === "scheduled_transfer"
      ? t("scheduled.form.monthlyTransferDay")
      : t("scheduled.form.monthlyDay");

  const accountError = () => {
    if (!submitted()) return null;
    if (accountId()) return null;
    return activeKind() === "scheduled_transfer"
      ? t("scheduled.form.selectFromAccount")
      : t("scheduled.form.selectAccount");
  };

  const toAccountError = () => {
    if (!submitted() || activeKind() !== "scheduled_transfer") return null;
    if (!toAccountId()) return t("scheduled.form.selectToAccount");
    return null;
  };

  const amountError = () => {
    if (!submitted()) return null;
    const isCreateInstallment = props.editing() === null && activeKind() === "installment";
    if (isCreateInstallment) return null;
    const c = amountCents();
    if (c === null || c <= 0) return t("scheduled.form.amountPositive");
    return null;
  };

  const INTEREST_MODE_META: Record<
    InterestInputMode,
    { modeKey: string; labelKey: string; placeholderKey: string }
  > = {
    total_interest: {
      modeKey: "scheduled.form.interestModeTotal",
      labelKey: "scheduled.form.totalInterest",
      placeholderKey: "scheduled.form.interestPlaceholder",
    },
    per_interest: {
      modeKey: "scheduled.form.interestModePerPeriod",
      labelKey: "scheduled.form.perPeriodInterest",
      placeholderKey: "scheduled.form.interestPlaceholder",
    },
    total_amount: {
      modeKey: "scheduled.form.interestModeTotalAmount",
      labelKey: "scheduled.column.totalAmount",
      placeholderKey: "scheduled.form.totalPayablePlaceholder",
    },
  };

  const interestRoundedHint = signal<string | null>(null);

  const interestModeItems = () =>
    INTEREST_INPUT_MODES.map((m) => ({
      title: t(INTEREST_MODE_META[m].modeKey as TranslationKey),
      value: m,
    }));

  const interestModeLabel = () =>
    t(INTEREST_MODE_META[interestInputMode()].labelKey as TranslationKey);

  const interestModePlaceholder = () =>
    t(INTEREST_MODE_META[interestInputMode()].placeholderKey as TranslationKey);

  const resolvedInstallment = () =>
    resolveInstallmentTotals(
      principalCents(),
      totalOccurrences(),
      interestInputMode(),
      interestModeValueCents(),
    );

  const switchInterestMode = (nextMode: InterestInputMode) => {
    const prevMode = interestInputMode();
    if (prevMode === nextMode) return;
    interestRoundedHint.set(null);
    const periods = totalOccurrences();
    const prevVal = interestModeValueCents();
    const principal = principalCents();

    let knownTotalInterest: number | null = null;
    if (prevVal !== null) {
      if (prevMode === "total_interest") knownTotalInterest = prevVal;
      else if (prevMode === "per_interest" && periods !== null && periods >= 1) {
        knownTotalInterest = prevVal * periods;
      } else if (prevMode === "total_amount" && principal !== null && prevVal >= principal) {
        knownTotalInterest = prevVal - principal;
      }
    }

    if (nextMode === "per_interest") {
      if (knownTotalInterest === null || periods === null || periods < 1) {
        interestInputMode.set(nextMode);
        if (prevMode === "total_amount") interestModeValueCents.set(null);
        return;
      }
      if (knownTotalInterest > 0 && knownTotalInterest % periods !== 0) {
        if (knownTotalInterest < periods) {
          interestRoundedHint.set(t("scheduled.form.interestNotDivisibleKeepTotal"));
          return;
        }
        const per = Math.floor(knownTotalInterest / periods);
        interestInputMode.set(nextMode);
        interestModeValueCents.set(per);
        interestRoundedHint.set(
          t("scheduled.form.interestRoundedDownHint", {
            from: formatAmount(knownTotalInterest, currencyByCode(currencyCode())),
            to: formatAmount(per * periods, currencyByCode(currencyCode())),
          }),
        );
        return;
      }
      const per = knownTotalInterest / periods;
      interestInputMode.set(nextMode);
      interestModeValueCents.set(per > 0 ? per : null);
      return;
    }

    interestInputMode.set(nextMode);
    if (knownTotalInterest === null) return;
    if (nextMode === "total_interest") {
      interestModeValueCents.set(knownTotalInterest > 0 ? knownTotalInterest : null);
    } else if (principal !== null) {
      interestModeValueCents.set(principal + knownTotalInterest);
    } else {
      interestModeValueCents.set(null);
    }
  };

  const totalAmountError = () => {
    if (!submitted() || activeKind() !== "installment") return null;
    if (props.editing() !== null) {
      const total = totalAmountCents();
      if (total === null || total <= 0) return t("scheduled.form.totalPositive");
      return null;
    }
    const principal = principalCents();
    if (principal === null || principal <= 0) return t("scheduled.form.principalPositive");
    const periods = totalOccurrences();
    if (periods !== null && periods >= 1 && principal < periods) {
      return t("scheduled.form.principalBelowPeriods");
    }
    return null;
  };

  const interestError = () => {
    if (!submitted() || props.editing() !== null || activeKind() !== "installment") return null;
    const modeVal = interestModeValueCents();
    if (modeVal !== null && modeVal < 0) return t("scheduled.form.totalInterestNegative");
    const principal = principalCents();
    if (
      interestInputMode() === "total_amount" &&
      modeVal !== null &&
      principal !== null &&
      modeVal < principal
    ) {
      return t("scheduled.form.totalPayableBelowPrincipal");
    }
    return null;
  };

  const periodsError = () => {
    if (!submitted() || props.editing() !== null) return null;
    const kind = activeKind();
    const periods = totalOccurrences();
    if (kind === "installment") {
      if (periods === null || !Number.isInteger(periods) || periods < 1) {
        return t("scheduled.form.periodsMin");
      }
    } else if (
      kind === "scheduled_transfer" &&
      periods !== null &&
      (!Number.isInteger(periods) || periods < 1)
    ) {
      return t("scheduled.form.periodsMin");
    }
    return null;
  };

  const firstChargeDatePreview = () => {
    const composed = composeStartDate(startMonth(), recurrenceDay() ?? 1);
    if (!composed) return null;
    return activeKind() === "scheduled_transfer"
      ? t("scheduled.form.firstTransferPreview", { date: composed })
      : t("scheduled.form.firstChargePreview", { date: composed });
  };

  const recurrenceExampleText = () => {
    const { type, interval } = cyclePresetToRecurrence(cyclePreset());
    const label = recurrenceLabel(type, interval);
    const day = recurrenceDay() ?? 1;
    if (type === "monthly") {
      return t("scheduled.form.recurrenceExampleMonthlyDay", {
        day,
        interval,
        label,
      });
    }
    return t("scheduled.form.recurrenceExample", {
      label,
      date: startDate() || todayIsoDate(),
    });
  };

  const notePlaceholder = () => {
    const kind = activeKind();
    if (kind === "installment") return t("scheduled.form.installmentNotePlaceholder");
    if (kind === "scheduled_transfer") return t("scheduled.form.transferNotePlaceholder");
    return t("scheduled.form.subscriptionNotePlaceholder");
  };

  const installmentPreview = () => {
    const resolved = resolvedInstallment();
    const periods = totalOccurrences();
    if (!resolved || periods === null || !Number.isInteger(periods) || periods < 1) {
      return t("scheduled.preview.autoHint");
    }
    const split = splitInstallmentSchedule(
      resolved.totalAmountCents,
      resolved.totalInterestCents,
      periods,
    );
    if (!split) return null;
    const cur = currencyByCode(currencyCode());
    if (resolved.totalInterestCents <= 0) {
      if (split.perTotalCents === split.lastTotalCents) {
        return t("scheduled.preview.perPeriod", { amount: formatAmount(split.perTotalCents, cur) });
      }
      return t("scheduled.preview.withLast", {
        per: formatAmount(split.perTotalCents, cur),
        last: formatAmount(split.lastTotalCents, cur),
      });
    }
    const principal = resolved.totalAmountCents - resolved.totalInterestCents;
    if (
      split.perTotalCents === split.lastTotalCents &&
      split.perInterestCents === split.lastInterestCents
    ) {
      return t("scheduled.preview.withInterest", {
        total: formatAmount(resolved.totalAmountCents, cur),
        principal: formatAmount(principal, cur),
        interest: formatAmount(resolved.totalInterestCents, cur),
        perPrincipal: formatAmount(split.perPrincipalCents, cur),
        perInterest: formatAmount(split.perInterestCents, cur),
      });
    }
    return t("scheduled.preview.withInterestAndLast", {
      total: formatAmount(resolved.totalAmountCents, cur),
      principal: formatAmount(principal, cur),
      interest: formatAmount(resolved.totalInterestCents, cur),
      per: formatAmount(split.perTotalCents, cur),
      perPrincipal: formatAmount(split.perPrincipalCents, cur),
      perInterest: formatAmount(split.perInterestCents, cur),
      last: formatAmount(split.lastTotalCents, cur),
      lastPrincipal: formatAmount(split.lastPrincipalCents, cur),
      lastInterest: formatAmount(split.lastInterestCents, cur),
    });
  };

  const title = () => {
    const editing = props.editing();
    if (editing) return t("scheduled.action.edit");
    const kind = props.kind();
    if (kind === "installment") return t("scheduled.create.installmentTitle");
    if (kind === "scheduled_transfer") return t("scheduled.create.transferTitle");
    return t("scheduled.create.subscriptionTitle");
  };

  const submitLabel = () => {
    if (saving()) return t("common.saving");
    if (props.editing()) return t("common.save");
    const kind = props.kind();
    if (kind === "installment") return t("scheduled.pane.createInstallmentSubmit");
    if (kind === "scheduled_transfer") return t("scheduled.pane.createTransferSubmit");
    return t("scheduled.pane.createSubscriptionSubmit");
  };

  const save = async () => {
    if (saving()) return;
    submitted.set(true);
    const editing = props.editing();
    const kind = editing ? editing.core.kind : props.kind();

    if (
      accountError() !== null ||
      toAccountError() !== null ||
      amountError() !== null ||
      totalAmountError() !== null ||
      interestError() !== null ||
      periodsError() !== null
    ) {
      return;
    }

    saving.set(true);
    errorText.set(null);
    try {
      if (editing) {
        const cents = amountCents();
        const input: UpdateSubscriptionInput = {
          id: editing.core.id,
          account_id: accountId(),
          category_id: kind === "scheduled_transfer" ? null : categoryId() || null,
          merchant_id: kind === "scheduled_transfer" ? null : merchantId() || null,
          note: note().trim() || null,
          amount_cents: cents !== null && cents > 0 ? cents : undefined,
          total_amount_cents:
            kind === "installment" && totalAmountCents() !== null
              ? (totalAmountCents() ?? undefined)
              : undefined,
        };
        await LedgerScheduled.updateScheduledSubscription(input);
        toastSuccess(t("scheduled.msg.updated"));
      } else {
        const isInstallment = kind === "installment";
        const { type: effRecurrence, interval: intervalNum } = isInstallment
          ? { type: "monthly" as const, interval: 1 }
          : cyclePresetToRecurrence(cyclePreset());
        const useMonthlyDay = effRecurrence === "monthly";
        const dayNum = useMonthlyDay ? (recurrenceDay() ?? 1) : null;
        const resolvedStartDate = useMonthlyDay
          ? (composeStartDate(startMonth(), dayNum ?? 1) ?? todayIsoDate())
          : startDate().trim() || todayIsoDate();
        const occNum = totalOccurrences();
        let resolvedAmountCents = amountCents() ?? 0;
        let resolvedTotalAmountCents: number | null = null;
        let resolvedTotalInterestCents: number | null = null;
        if (isInstallment) {
          const resolved = resolvedInstallment();
          if (!resolved) {
            saving.set(false);
            return;
          }
          const split = splitInstallmentSchedule(
            resolved.totalAmountCents,
            resolved.totalInterestCents,
            occNum ?? 0,
          );
          if (!split) {
            saving.set(false);
            return;
          }
          resolvedAmountCents = split.perTotalCents;
          resolvedTotalAmountCents = resolved.totalAmountCents;
          resolvedTotalInterestCents = resolved.totalInterestCents;
        }
        const resolvedCurrency = accountById(accountId())?.currency_code ?? currencyCode();

        const input: CreateScheduledInput = {
          kind,
          account_id: accountId(),
          category_id: kind === "scheduled_transfer" ? null : categoryId() || null,
          amount_cents: resolvedAmountCents,
          currency_code: resolvedCurrency,
          recurrence_type: effRecurrence,
          recurrence_interval: intervalNum,
          recurrence_day: dayNum,
          start_date: resolvedStartDate,
          note: note().trim() || null,
          merchant_id: kind === "scheduled_transfer" ? null : merchantId() || null,
          total_amount_cents: resolvedTotalAmountCents,
          total_interest_cents: resolvedTotalInterestCents,
          total_occurrences:
            kind === "subscription"
              ? null
              : occNum !== null && Number.isInteger(occNum) && occNum > 0
                ? occNum
                : null,
          to_account_id: kind === "scheduled_transfer" ? toAccountId() : null,
        };
        await LedgerScheduled.createScheduledTransaction(input);
        toastSuccess(t("scheduled.msg.created"));
      }
      lastSyncedKey = "";
      props.onSaved();
      props.onClose();
    } catch (err) {
      errorText.set(reportAppError(err));
    } finally {
      saving.set(false);
    }
  };

  return (
    <AppDialog
      name="scheduled-plan-form"
      testID="scheduled-plan-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="scheduled-plan-modal-card" width={540} contentClass="p-5 gap-3">
        <Text class="text-[15px] font-semibold text-card-foreground">{title()}</Text>

        <If when={errorText() !== null}>
          <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 py-2">
            <Text class="text-[12px] text-destructive">{errorText()}</Text>
          </View>
        </If>

        <If
          when={activeKind() === "scheduled_transfer"}
          else={
            <Field label={t("scheduled.form.account")} required error={accountError}>
              <SingleSelect
                name="sched-account"
                triggerTestID="scheduled-account-select"
                value={accountId}
                items={accountItems()}
                invalid={() => accountError() !== null}
                onChange={(v) => {
                  accountId.set(v);
                  const acc = accountById(v);
                  if (props.editing() === null && acc) {
                    currencyCode.set(acc.currency_code);
                  }
                }}
              />
            </Field>
          }
        >
          <View class="flex-row gap-3">
            <View class="flex-1">
              <Field label={t("scheduled.form.fromAccount")} required error={accountError}>
                <SingleSelect
                  name="sched-account"
                  triggerTestID="scheduled-account-select"
                  value={accountId}
                  items={accountItems()}
                  invalid={() => accountError() !== null}
                  onChange={(v) => {
                    accountId.set(v);
                    const acc = accountById(v);
                    if (acc) currencyCode.set(acc.currency_code);
                    toAccountId.set(pickValidToAccount(v, toAccountId()));
                  }}
                />
              </Field>
            </View>
            <View class="flex-1">
              <Field
                label={t("scheduled.form.toAccount")}
                required
                error={toAccountError}
                helper={() =>
                  toAccountItems().length === 0 ? t("scheduled.form.toAccountPlaceholder") : null
                }
              >
                <SingleSelect
                  name="sched-to-account"
                  triggerTestID="scheduled-to-account-select"
                  value={toAccountId}
                  items={toAccountItems()}
                  placeholder={t("scheduled.form.toAccountPlaceholder")}
                  invalid={() => toAccountError() !== null}
                  onChange={(v) => toAccountId.set(v)}
                />
              </Field>
            </View>
          </View>
        </If>

        <If when={activeKind() !== "scheduled_transfer"}>
          <View class="flex-row gap-3">
            <View class="flex-1">
              <Field label={t("scheduled.form.category")}>
                <PinyinCombobox
                  name="sched-category"
                  inputTestID="scheduled-category-select"
                  value={categoryId}
                  items={categoryOptions()}
                  placeholder={t("scheduled.form.categoryPlaceholder")}
                  cleanable
                  onChange={(v) => categoryId.set(v)}
                />
              </Field>
            </View>
            <View class="flex-1">
              <Field label={t("scheduled.form.merchant")}>
                <PinyinCombobox
                  name="sched-merchant"
                  inputTestID="scheduled-merchant-select"
                  value={merchantId}
                  items={merchantOptions()}
                  placeholder={t("scheduled.form.merchantPlaceholder")}
                  cleanable
                  onChange={(v) => merchantId.set(v)}
                />
              </Field>
            </View>
          </View>
        </If>

        <If when={props.editing() === null && activeKind() === "installment"}>
          <View class="gap-2">
            <View class="flex-row gap-3">
              <View class="flex-1">
                <Field label={t("scheduled.form.principal")} required error={totalAmountError}>
                  <MoneyInput
                    inputTestID="scheduled-total-amount-input"
                    cents={principalCents}
                    minCents={1}
                    required
                    symbol={currencyByCode(currencyCode())?.symbol}
                    placeholder={t("scheduled.form.principalPlaceholder")}
                    onCentsChange={(v) => principalCents.set(v)}
                  />
                </Field>
              </View>
              <View class="w-[160px]">
                <Field label={t("scheduled.form.totalOccurrences")} required error={periodsError}>
                  <CountNumberInput
                    testID="scheduled-occurrences-input"
                    fullWidth
                    min={1}
                    max={360}
                    step={1}
                    value={totalOccurrences}
                    placeholder={t("scheduled.form.periodsPlaceholder")}
                    invalid={() => periodsError() !== null}
                    onChange={(v) => totalOccurrences.set(v)}
                  />
                </Field>
              </View>
            </View>
            <View class="flex-row gap-3">
              <View class="w-[160px]">
                <Field label={t("scheduled.form.interestInputMode")}>
                  <SingleSelect
                    name="sched-interest-mode"
                    triggerTestID="scheduled-interest-mode-select"
                    value={interestInputMode}
                    items={interestModeItems()}
                    onChange={(v) => switchInterestMode(v as InterestInputMode)}
                  />
                </Field>
              </View>
              <View class="flex-1">
                <Field
                  label={interestModeLabel()}
                  error={interestError}
                  helper={interestRoundedHint}
                >
                  <MoneyInput
                    inputTestID="scheduled-interest-input"
                    cents={interestModeValueCents}
                    minCents={0}
                    symbol={currencyByCode(currencyCode())?.symbol}
                    placeholder={interestModePlaceholder()}
                    onCentsChange={(v) => {
                      interestRoundedHint.set(null);
                      interestModeValueCents.set(v);
                    }}
                  />
                </Field>
              </View>
            </View>
            <If when={installmentPreview() !== null}>
              <Text
                testID="scheduled-installment-preview"
                class="text-[11px] text-muted-foreground"
              >
                {installmentPreview()}
              </Text>
            </If>
          </View>
        </If>

        <If when={props.editing() !== null || activeKind() !== "installment"}>
          <View class="flex-row gap-3">
            <View class="flex-1">
              <Field
                label={
                  activeKind() === "installment"
                    ? t("scheduled.form.perPeriod")
                    : t("scheduled.form.amount")
                }
                required
                error={amountError}
              >
                <MoneyInput
                  inputTestID="scheduled-amount-input"
                  cents={amountCents}
                  minCents={1}
                  required
                  symbol={currencyByCode(currencyCode())?.symbol}
                  onCentsChange={(v) => amountCents.set(v)}
                />
              </Field>
            </View>
            <If when={props.editing() === null && activeKind() === "scheduled_transfer"}>
              <View class="flex-1">
                <Field label={t("scheduled.form.totalOccurrences")} error={periodsError}>
                  <CountNumberInput
                    testID="scheduled-occurrences-input"
                    fullWidth
                    min={1}
                    max={360}
                    step={1}
                    value={totalOccurrences}
                    placeholder={t("scheduled.form.totalOccurrencesPlaceholder")}
                    invalid={() => periodsError() !== null}
                    onChange={(v) => totalOccurrences.set(v)}
                  />
                </Field>
              </View>
            </If>
          </View>
        </If>

        <If when={props.editing() !== null && activeKind() === "installment"}>
          <View class="gap-1.5">
            <View class="flex-row gap-3">
              <View class="flex-1">
                <Field label={t("scheduled.form.totalAmount")} error={totalAmountError}>
                  <MoneyInput
                    inputTestID="scheduled-total-amount-input"
                    cents={totalAmountCents}
                    minCents={1}
                    disabled
                    placeholder={t("scheduled.form.totalAmountPlaceholder")}
                    onCentsChange={(v) => totalAmountCents.set(v)}
                  />
                </Field>
              </View>
              <View class="flex-1">
                <Field label={t("scheduled.form.totalInterest")}>
                  <MoneyInput
                    inputTestID="scheduled-total-interest-readonly"
                    cents={totalInterestCents}
                    minCents={0}
                    disabled
                    onCentsChange={() => {}}
                  />
                </Field>
              </View>
            </View>
            <Text class="text-[11px] text-muted-foreground">
              {t("scheduled.form.editImmutableHint")}
            </Text>
          </View>
        </If>

        <If when={props.editing() === null && activeKind() === "installment"}>
          <View class="gap-1.5">
            <View class="flex-row gap-3">
              <View class="flex-1">
                <Field label={t("scheduled.form.startMonth")}>
                  <UnifiedPeriodPicker
                    mode="month"
                    name="sched-start-month"
                    inputTestID="scheduled-start-month-input"
                    cleanable={false}
                    value={() => startMonth() || null}
                    onChange={(v) => {
                      if (v) startMonth.set(v);
                    }}
                  />
                </Field>
              </View>
              <View class="w-[160px]">
                <Field label={monthDayLabel()} helper={monthDayHelper}>
                  <MonthDayPicker
                    name="sched-day"
                    triggerTestID="scheduled-day-select"
                    value={recurrenceDay}
                    cleanable={false}
                    hintText={t("scheduled.form.monthEndClampHint")}
                    onChange={(day) => {
                      if (day !== null) recurrenceDay.set(day);
                    }}
                  />
                </Field>
              </View>
            </View>
            <If when={firstChargeDatePreview() !== null}>
              <Text
                testID="scheduled-first-charge-preview"
                class="text-[11px] text-muted-foreground"
              >
                {firstChargeDatePreview()}
              </Text>
            </If>
          </View>
        </If>

        <If when={props.editing() === null && activeKind() !== "installment"}>
          <View class="gap-1.5">
            <Field label={t("scheduled.column.recurrence")}>
              <SingleSelect
                name="sched-recurrence"
                triggerTestID="scheduled-recurrence-select"
                value={cyclePreset}
                items={cycleItems()}
                onChange={(v) => cyclePreset.set(v as CyclePreset)}
              />
            </Field>
            <If
              when={cyclePreset() !== "yearly"}
              else={
                <Field
                  label={
                    activeKind() === "scheduled_transfer"
                      ? t("scheduled.form.firstTransferDate")
                      : t("scheduled.form.firstChargeDate")
                  }
                >
                  <UnifiedPeriodPicker
                    mode="date"
                    name="sched-start-date"
                    inputTestID="scheduled-start-date-input"
                    cleanable={false}
                    value={() => startDate() || null}
                    onChange={(v) => {
                      if (v) startDate.set(v);
                    }}
                  />
                </Field>
              }
            >
              <View class="flex-row gap-3">
                <View class="flex-1">
                  <Field label={t("scheduled.form.startMonth")}>
                    <UnifiedPeriodPicker
                      mode="month"
                      name="sched-start-month"
                      inputTestID="scheduled-start-month-input"
                      cleanable={false}
                      value={() => startMonth() || null}
                      onChange={(v) => {
                        if (v) startMonth.set(v);
                      }}
                    />
                  </Field>
                </View>
                <View class="w-[160px]">
                  <Field label={monthDayLabel()} helper={monthDayHelper}>
                    <MonthDayPicker
                      name="sched-day"
                      triggerTestID="scheduled-day-select"
                      value={recurrenceDay}
                      cleanable={false}
                      hintText={t("scheduled.form.monthEndClampHint")}
                      onChange={(day) => {
                        if (day !== null) recurrenceDay.set(day);
                      }}
                    />
                  </Field>
                </View>
              </View>
            </If>
            <Text class="text-[11px] text-muted-foreground">
              {cyclePreset() !== "yearly" && firstChargeDatePreview()
                ? `${recurrenceExampleText()} · ${firstChargeDatePreview()}`
                : recurrenceExampleText()}
            </Text>
          </View>
        </If>

        <Field label={t("scheduled.form.note")}>
          <Input
            testID="scheduled-note-input"
            value={note()}
            class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
            onChange={(e: { value?: string; text?: string }) =>
              note.set(String(e.value ?? e.text ?? ""))
            }
            placeholder={notePlaceholder()}
          />
        </Field>

        <View class="flex-row items-center justify-end gap-2 pt-1">
          <Button
            class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center`}
            onPress={props.onClose}
          >
            <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
          </Button>
          <Button
            testID="scheduled-plan-save-btn"
            class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 disabled:opacity-50 items-center justify-center`}
            disabled={saving()}
            onPress={() => {
              void save();
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">{submitLabel()}</Text>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}
