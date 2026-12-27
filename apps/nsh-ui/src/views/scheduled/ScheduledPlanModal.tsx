import { effect, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { LedgerScheduled } from "../../../api";
import { AppDialog, Field, MoneyInput, SingleSelect } from "../../components";
import { vt as t } from "../viewText";
import { todayIsoDate } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import {
  baseCurrency,
  categories,
  currencies,
  merchants,
  selectableAccounts,
} from "../../state/referenceStore";
import { toastSuccess, toastWarning } from "../../state/toast";
import type {
  CreateScheduledInput,
  RecurrenceType,
  ScheduledKind,
  ScheduledTransactionWithExt,
  UpdateSubscriptionInput,
} from "../../../types";

const RECURRENCE_OPTIONS: RecurrenceType[] = ["daily", "weekly", "monthly", "yearly"];

export function ScheduledPlanModal(props: {
  open: () => boolean;
  kind: () => ScheduledKind;
  editing: () => ScheduledTransactionWithExt | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const accountId = signal("");
  const toAccountId = signal("");
  const categoryId = signal("");
  const merchantId = signal("");
  const amountCents = signal<number | null>(null);
  const totalAmountCents = signal<number | null>(null);
  const totalOccurrences = signal("");
  const currencyCode = signal(baseCurrency());
  const recurrenceType = signal<RecurrenceType>("monthly");
  const recurrenceInterval = signal("1");
  const recurrenceDay = signal("");
  const startDate = signal(todayIsoDate());
  const note = signal("");
  const saving = signal(false);
  const errorText = signal<string | null>(null);

  let lastSyncedKey = "";

  effect(() => {
    if (!props.open()) {
      lastSyncedKey = "";
      return;
    }
    const editing = props.editing();
    const key = editing ? `edit:${editing.core.id}` : `create:${props.kind()}`;
    if (key === lastSyncedKey) return;
    lastSyncedKey = key;
    errorText.set(null);
    if (editing) {
      accountId.set(editing.core.account_id);
      toAccountId.set(editing.to_account_id ?? "");
      categoryId.set(editing.core.category_id ?? "");
      merchantId.set(editing.merchant_id ?? "");
      amountCents.set(editing.core.amount_cents);
      totalAmountCents.set(editing.total_amount_cents ?? null);
      totalOccurrences.set(
        editing.total_occurrences !== null ? String(editing.total_occurrences) : "",
      );
      currencyCode.set(editing.core.currency_code);
      recurrenceType.set(editing.core.recurrence_type);
      recurrenceInterval.set(String(editing.core.recurrence_interval));
      recurrenceDay.set(
        editing.core.recurrence_day !== null ? String(editing.core.recurrence_day) : "",
      );
      startDate.set(editing.core.start_date);
      note.set(editing.core.note ?? "");
    } else {
      const accs = selectableAccounts();
      accountId.set(accs[0]?.id ?? "");
      toAccountId.set(accs[1]?.id ?? "");
      categoryId.set("");
      merchantId.set("");
      amountCents.set(null);
      totalAmountCents.set(null);
      totalOccurrences.set("");
      currencyCode.set(baseCurrency());
      recurrenceType.set("monthly");
      recurrenceInterval.set("1");
      recurrenceDay.set("");
      startDate.set(todayIsoDate());
      note.set("");
    }
  });

  const accountItems = () =>
    selectableAccounts().map((a) => ({ title: `${a.name} (${a.currency_code})`, value: a.id }));
  const currencyItems = () =>
    currencies().map((c) => ({ title: `${c.code} · ${c.name}`, value: c.code }));
  const categoryItems = () => [
    { title: "—", value: "" },
    ...categories()
      .filter((c) => c.kind === "expense")
      .map((c) => ({ title: c.name, value: c.id })),
  ];
  const merchantItems = () => [
    { title: "—", value: "" },
    ...merchants().map((m) => ({ title: m.name, value: m.id })),
  ];
  const recurrenceItems = () =>
    RECURRENCE_OPTIONS.map((r) => ({ title: t(`scheduled.recurrence.${r}`), value: r }));

  const save = async () => {
    if (saving()) return;
    const editing = props.editing();
    const kind = editing ? editing.core.kind : props.kind();

    if (!accountId()) {
      toastWarning(t("scheduled.validation.accountRequired"));
      return;
    }

    const cents = amountCents();
    if (kind !== "installment" && (cents === null || cents <= 0)) {
      toastWarning(t("scheduled.validation.amountRequired"));
      return;
    }

    saving.set(true);
    errorText.set(null);
    try {
      if (editing) {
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
        const intervalNum = Number(recurrenceInterval().trim() || "1");
        if (!Number.isInteger(intervalNum) || intervalNum <= 0) {
          toastWarning(t("scheduled.validation.intervalInvalid"));
          saving.set(false);
          return;
        }
        const dayText = recurrenceDay().trim();
        const dayNum = dayText ? Number(dayText) : null;
        const occText = totalOccurrences().trim();
        const occNum = occText ? Number(occText) : null;

        if (kind === "scheduled_transfer" && !toAccountId()) {
          toastWarning(t("scheduled.validation.toAccountRequired"));
          saving.set(false);
          return;
        }

        const input: CreateScheduledInput = {
          kind,
          account_id: accountId(),
          category_id: kind === "scheduled_transfer" ? null : categoryId() || null,
          amount_cents: cents ?? 0,
          currency_code: currencyCode(),
          recurrence_type: recurrenceType(),
          recurrence_interval: intervalNum,
          recurrence_day: dayNum !== null && Number.isInteger(dayNum) ? dayNum : null,
          start_date: startDate().trim() || todayIsoDate(),
          note: note().trim() || null,
          merchant_id: kind === "scheduled_transfer" ? null : merchantId() || null,
          total_amount_cents: kind === "installment" ? totalAmountCents() : null,
          total_occurrences:
            occNum !== null && Number.isInteger(occNum) && occNum > 0 ? occNum : null,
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

  const title = () => {
    const editing = props.editing();
    if (editing) return t("scheduled.action.edit");
    const kind = props.kind();
    if (kind === "installment") return t("scheduled.create.installmentTitle");
    if (kind === "scheduled_transfer") return t("scheduled.create.transferTitle");
    return t("scheduled.create.subscriptionTitle");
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
      <View class="w-[520px] rounded-[12px] border border-border bg-card p-5 gap-3 shadow-2xl">
        <Text class="text-[15px] font-semibold text-card-foreground">{title()}</Text>

        <If when={errorText() !== null}>
          <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 py-2">
            <Text class="text-[12px] text-destructive">{errorText()}</Text>
          </View>
        </If>

        <Field label={t("scheduled.form.account")}>
          <SingleSelect
            name="sched-account"
            triggerTestID="scheduled-account-select"
            value={accountId}
            items={accountItems()}
            onChange={(v) => accountId.set(v)}
          />
        </Field>

        <If when={(props.editing()?.core.kind ?? props.kind()) === "scheduled_transfer"}>
          <Field label={t("scheduled.form.toAccount")}>
            <SingleSelect
              name="sched-to-account"
              triggerTestID="scheduled-to-account-select"
              value={toAccountId}
              items={accountItems()}
              onChange={(v) => toAccountId.set(v)}
            />
          </Field>
        </If>

        <If when={(props.editing()?.core.kind ?? props.kind()) !== "scheduled_transfer"}>
          <View class="flex-row gap-3">
            <View class="flex-1">
              <Field label={t("scheduled.form.category")}>
                <SingleSelect
                  name="sched-category"
                  value={categoryId}
                  items={categoryItems()}
                  onChange={(v) => categoryId.set(v)}
                />
              </Field>
            </View>
            <View class="flex-1">
              <Field label={t("scheduled.form.merchant")}>
                <SingleSelect
                  name="sched-merchant"
                  value={merchantId}
                  items={merchantItems()}
                  onChange={(v) => merchantId.set(v)}
                />
              </Field>
            </View>
          </View>
        </If>

        <View class="flex-row gap-3">
          <View class="flex-1">
            <Field label={t("scheduled.form.amount")}>
              <MoneyInput
                inputTestID="scheduled-amount-input"
                cents={amountCents}
                onCentsChange={(v) => amountCents.set(v)}
              />
            </Field>
          </View>
          <If when={props.editing() === null}>
            <View class="w-[140px]">
              <Field label={t("scheduled.form.currency")}>
                <SingleSelect
                  name="sched-currency"
                  value={currencyCode}
                  items={currencyItems()}
                  onChange={(v) => currencyCode.set(v)}
                />
              </Field>
            </View>
          </If>
        </View>

        <If when={(props.editing()?.core.kind ?? props.kind()) === "installment"}>
          <View class="flex-row gap-3">
            <View class="flex-1">
              <Field label={t("scheduled.form.totalAmount")}>
                <MoneyInput
                  cents={totalAmountCents}
                  onCentsChange={(v) => totalAmountCents.set(v)}
                />
              </Field>
            </View>
            <If when={props.editing() === null}>
              <View class="flex-1">
                <Field label={t("scheduled.form.totalOccurrences")}>
                  <Input
                    value={totalOccurrences()}
                    class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                    onChange={(e: { value?: string; text?: string }) =>
                      totalOccurrences.set(String(e.value ?? e.text ?? ""))
                    }
                    placeholder="12"
                  />
                </Field>
              </View>
            </If>
          </View>
        </If>

        <If when={props.editing() === null}>
          <View class="flex-row gap-3">
            <View class="flex-1">
              <Field label={t("scheduled.form.recurrence")}>
                <SingleSelect
                  name="sched-recurrence"
                  value={recurrenceType}
                  items={recurrenceItems()}
                  onChange={(v) => recurrenceType.set(v as RecurrenceType)}
                />
              </Field>
            </View>
            <View class="w-[100px]">
              <Field label={t("scheduled.form.interval")}>
                <Input
                  value={recurrenceInterval()}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) =>
                    recurrenceInterval.set(String(e.value ?? e.text ?? ""))
                  }
                />
              </Field>
            </View>
            <View class="w-[100px]">
              <Field label={t("scheduled.form.day")}>
                <Input
                  value={recurrenceDay()}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) =>
                    recurrenceDay.set(String(e.value ?? e.text ?? ""))
                  }
                  placeholder="1"
                />
              </Field>
            </View>
          </View>

          <Field label={t("scheduled.form.startDate")}>
            <Input
              value={startDate()}
              class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
              onChange={(e: { value?: string; text?: string }) =>
                startDate.set(String(e.value ?? e.text ?? ""))
              }
              placeholder="YYYY-MM-DD"
            />
          </Field>
        </If>

        <Field label={t("scheduled.form.note")}>
          <Input
            testID="scheduled-note-input"
            value={note()}
            class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
            onChange={(e: { value?: string; text?: string }) =>
              note.set(String(e.value ?? e.text ?? ""))
            }
            placeholder={t("scheduled.form.notePlaceholder")}
          />
        </Field>

        <View class="flex-row items-center justify-end gap-2 pt-1">
          <Button
            class="h-8 px-3 rounded-[8px] border border-border bg-card hover:bg-accent items-center justify-center"
            onPress={props.onClose}
          >
            <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
          </Button>
          <Button
            testID="scheduled-plan-save-btn"
            class="h-8 px-3.5 rounded-[8px] bg-primary hover:bg-primary/90 items-center justify-center"
            disabled={saving()}
            onPress={() => {
              void save();
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">
              {saving() ? t("common.saving") : t("common.save")}
            </Text>
          </Button>
        </View>
      </View>
    </AppDialog>
  );
}
