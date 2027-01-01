import { cleanup, effect, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { LedgerSavingsGoal } from "../../api";
import { t } from "nsh/i18n";
import type { SavingsGoal, SavingsGoalProgress } from "../../types";
import {
  AppDialog,
  Field,
  MODAL_WHEEL_LINE_HEIGHT_PX,
  ModalCard,
  MoneyInput,
  UnifiedPeriodPicker,
  scrollWheelLineHeight,
} from "../../components";
import { reportAppError } from "../../state/desktop";
import { accountById, accounts, baseCurrency, currencyByCode } from "../../state/referenceStore";
import { isPhoneTier, touchControlHeight } from "../../state/responsive";
import { navigate } from "../../state/router";
import { toastError, toastSuccess, toastWarning } from "../../state/toast";
import { isAllowedSavingsAccount } from "./savingsGoalHelpers";

export function SavingsGoalFormModal(props: {
  open: () => boolean;
  editing: () => SavingsGoal | null;
  activeGoals: () => SavingsGoalProgress[];
  onOpenChange: (next: boolean) => void;
  onCreated: (payload: { id: string; name: string }) => void;
  onUpdated: () => void;
}) {
  const name = signal("");
  const targetCents = signal<number | null>(null);
  const deadline = signal<string | null>(null);
  const plannedMonthlyCents = signal<number | null>(null);
  const selectedAccountIds = signal<string[]>([]);
  const saving = signal(false);

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  let lastSeedKey: string | null = null;
  effect(() => {
    const isOpen = props.open();
    const edit = props.editing();
    const key = isOpen ? (edit ? `edit:${edit.id}` : "create") : null;
    if (key === lastSeedKey) return;
    lastSeedKey = key;
    if (!isOpen) return;

    queueMicrotask(() => {
      if (!mounted || lastSeedKey !== key) return;
      name.set(edit?.name ?? "");
      targetCents.set(edit?.target_amount_cents ?? null);
      deadline.set(edit?.deadline ?? null);
      plannedMonthlyCents.set(edit?.planned_monthly_cents ?? null);
      selectedAccountIds.set([...(edit?.account_ids ?? [])]);
      saving.set(false);
    });
  });

  const symbol = () => currencyByCode(baseCurrency())?.symbol ?? "¥";
  const candidateAccounts = () => accounts().filter(isAllowedSavingsAccount);

  const occupiedMap = () => {
    const map = new Map<string, SavingsGoal>();
    for (const row of props.activeGoals()) {
      for (const aid of row.goal.account_ids) {
        map.set(aid, row.goal);
      }
    }
    return map;
  };

  const staleBoundIds = () => {
    const candidateIds = new Set(candidateAccounts().map((a) => a.id));
    return (props.editing()?.account_ids ?? []).filter((id) => !candidateIds.has(id));
  };

  const selectedStaleIds = () => {
    const stale = new Set(staleBoundIds());
    return selectedAccountIds().filter((id) => stale.has(id));
  };

  const staleNames = () =>
    selectedStaleIds()
      .map((id) => accountById(id)?.name ?? id)
      .join("、");

  const toggleAccount = (id: string) => {
    const cur = selectedAccountIds();
    if (cur.includes(id)) {
      selectedAccountIds.set(cur.filter((x) => x !== id));
    } else {
      selectedAccountIds.set([...cur, id]);
    }
  };

  const removeStaleAccounts = () => {
    const stale = new Set(selectedStaleIds());
    selectedAccountIds.set(selectedAccountIds().filter((id) => !stale.has(id)));
  };

  const submit = async () => {
    if (saving()) return;
    const trimmedName = name().trim();
    if (!trimmedName) {
      toastWarning(t("savingsGoals.form.msg.nameRequired"));
      return;
    }
    const target = targetCents();
    if (target === null || target <= 0) {
      toastWarning(t("savingsGoals.form.msg.targetInvalid"));
      return;
    }
    const planned = plannedMonthlyCents();
    if (planned !== null && planned <= 0) {
      toastWarning(t("savingsGoals.form.msg.plannedInvalid"));
      return;
    }
    if (props.editing() && selectedStaleIds().length > 0) {
      toastWarning(t("savingsGoals.form.msg.unavailableSelected"));
      return;
    }

    saving.set(true);
    try {
      const edit = props.editing();
      if (edit) {
        await LedgerSavingsGoal.updateSavingsGoal(edit.id, {
          name: trimmedName,
          target_amount_cents: target,
          deadline: deadline() || null,
          planned_monthly_cents: planned,
          account_ids: [...selectedAccountIds()],
        });
        toastSuccess(t("savingsGoals.msg.updated"));
        props.onUpdated();
        props.onOpenChange(false);
      } else {
        const createdId = (await LedgerSavingsGoal.createSavingsGoal({
          name: trimmedName,
          target_amount_cents: target,
          deadline: deadline() || null,
          planned_monthly_cents: planned,
          account_ids: [...selectedAccountIds()],
        })) as string;
        toastSuccess(t("savingsGoals.msg.created"));
        props.onCreated({ id: createdId, name: trimmedName });
        props.onOpenChange(false);
      }
    } catch (err) {
      toastError(reportAppError(err));
    } finally {
      saving.set(false);
    }
  };

  return (
    <AppDialog
      name="savings-goal-form"
      testID="savings-goal-form-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!saving()) props.onOpenChange(next);
      }}
    >
      <ModalCard testID="savings-goal-form-modal-card" width={500} maxHeight={640}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {props.editing() ? t("savingsGoals.form.titleEdit") : t("savingsGoals.form.title")}
          </Text>
          <Button
            class="w-7 h-7 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={() => {
              if (!saving()) props.onOpenChange(false);
            }}
          >
            <Text class="text-[14px] text-muted-foreground">×</Text>
          </Button>
        </View>

        <Scroll
          smoothWheel
          wheelLineHeight={scrollWheelLineHeight(MODAL_WHEEL_LINE_HEIGHT_PX)}
          class={isPhoneTier() ? "flex-1 min-h-0 px-5 py-4" : "max-h-[480px] px-5 py-4"}
        >
          <View class="gap-3">
            <Text
              testID="savings-goal-intro"
              class="text-[12px] text-muted-foreground leading-[18px]"
            >
              {props.editing()
                ? t("savingsGoals.form.introEdit")
                : t("savingsGoals.form.introCreate")}
            </Text>

            <Field label={t("savingsGoals.form.label.name")} required>
              <Input
                testID="savings-goal-name"
                value={name()}
                placeholder={t("savingsGoals.form.placeholder.name")}
                class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                onChange={(e: { value?: string; text?: string }) => {
                  name.set(String(e.value ?? e.text ?? ""));
                }}
              />
            </Field>

            <View class="flex-row gap-3">
              <View class="flex-1">
                <Field label={t("savingsGoals.form.label.target")} required>
                  <MoneyInput
                    inputTestID="savings-goal-amount"
                    cents={targetCents}
                    symbol={symbol()}
                    minCents={1}
                    onCentsChange={(c) => targetCents.set(c)}
                  />
                </Field>
              </View>
              <View class="flex-1">
                <Field label={t("savingsGoals.form.label.deadline")}>
                  <UnifiedPeriodPicker
                    name="savings-goal-deadline"
                    mode="date"
                    value={deadline}
                    cleanable
                    placeholder={t("savingsGoals.form.placeholder.deadline")}
                    onChange={(next) => deadline.set(next)}
                  />
                </Field>
              </View>
            </View>

            <Field label={t("savingsGoals.form.label.accounts")}>
              <If
                when={candidateAccounts().length === 0 && staleBoundIds().length === 0}
                else={
                  <View class="flex-row flex-wrap gap-1.5">
                    <Each of={candidateAccounts()} key={(a) => a.id}>
                      {(a) => {
                        const acct = a();
                        const occupier = occupiedMap().get(acct.id);
                        const occupiedByOther =
                          occupier != null && occupier.id !== props.editing()?.id;
                        const selected = () => selectedAccountIds().includes(acct.id);
                        return (
                          <Button
                            testID={`savings-goal-acct-${acct.id}`}
                            disabled={occupiedByOther}
                            class={`h-7 px-2.5 rounded-[6px] border items-center justify-center ${
                              selected()
                                ? "border-primary bg-primary/12"
                                : "border-border bg-background hover:bg-accent"
                            } ${occupiedByOther ? "opacity-45" : ""}`}
                            onPress={() => toggleAccount(acct.id)}
                          >
                            <Text
                              class={`text-[11px] ${
                                selected() ? "text-primary font-medium" : "text-foreground"
                              }`}
                            >
                              {selected() ? "✓ " : ""}
                              {acct.name} ({acct.currency_code})
                              {occupiedByOther
                                ? ` · ${t("savingsGoals.form.accountsOccupied", {
                                    name: occupier.name,
                                  })}`
                                : ""}
                            </Text>
                          </Button>
                        );
                      }}
                    </Each>
                    <Each of={staleBoundIds()} key={(id) => id}>
                      {(id) => {
                        const sid = id();
                        const selected = () => selectedAccountIds().includes(sid);
                        return (
                          <Button
                            testID={`savings-goal-stale-acct-${sid}`}
                            class={`h-7 px-2.5 rounded-[6px] border items-center justify-center ${
                              selected() ? "border-warning bg-warning/15" : "border-border bg-muted"
                            }`}
                            onPress={() => toggleAccount(sid)}
                          >
                            <Text class="text-[11px] text-warning">
                              {accountById(sid)?.name ?? sid}（
                              {t("savingsGoals.form.accountsUnavailable")}）
                            </Text>
                          </Button>
                        );
                      }}
                    </Each>
                  </View>
                }
              >
                <View testID="savings-goal-no-accounts-hint" class="flex-row items-center gap-2">
                  <Text class="text-[12px] text-muted-foreground">
                    {t("savingsGoals.form.noAccountsHint")}
                  </Text>
                  <Button
                    testID="savings-goal-go-accounts"
                    class="h-6 px-2 rounded-[5px] hover:bg-accent items-center justify-center"
                    onPress={() => {
                      props.onOpenChange(false);
                      navigate("accounts");
                    }}
                  >
                    <Text class="text-[11px] text-primary">
                      {t("savingsGoals.form.goCreateAccount")}
                    </Text>
                  </Button>
                </View>
              </If>
            </Field>

            <If when={selectedStaleIds().length > 0}>
              <View
                testID="savings-goal-stale-alert"
                class="rounded-[8px] border border-warning/40 bg-warning/10 p-3 gap-2"
              >
                <Text class="text-[12px] text-warning">
                  {t("savingsGoals.form.staleAccountsAlert", { names: staleNames() })}
                </Text>
                <View class="flex-row">
                  <Button
                    testID="savings-goal-remove-stale"
                    class="h-7 px-2.5 rounded-[6px] border border-warning/50 hover:bg-warning/15 items-center justify-center"
                    onPress={removeStaleAccounts}
                  >
                    <Text class="text-[11px] text-warning">
                      {t("savingsGoals.form.removeStaleAccounts")}
                    </Text>
                  </Button>
                </View>
              </View>
            </If>

            <Field
              label={t("savingsGoals.form.label.plannedMonthly")}
              helper={() => t("savingsGoals.form.plannedMonthlyHint")}
            >
              <MoneyInput
                inputTestID="savings-goal-planned-monthly"
                cents={plannedMonthlyCents}
                symbol={symbol()}
                minCents={1}
                onCentsChange={(c) => plannedMonthlyCents.set(c)}
              />
            </Field>
          </View>
        </Scroll>

        <View class="shrink-0 px-5 py-3 border-t border-border flex-row items-center justify-end gap-2">
          <Button
            disabled={saving()}
            class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center`}
            onPress={() => props.onOpenChange(false)}
          >
            <Text class="text-[12px] text-secondary-foreground">
              {t("savingsGoals.form.cancel")}
            </Text>
          </Button>
          <Button
            testID="savings-goal-save"
            disabled={saving()}
            class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-primary disabled:opacity-50 items-center justify-center`}
            onPress={() => {
              void submit();
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">
              {t("savingsGoals.form.save")}
            </Text>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}
