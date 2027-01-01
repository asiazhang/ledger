import { cleanup, computed, effect, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { t } from "nsh/i18n";
import { LedgerItem } from "../../api";
import { AppDialog, Field, ModalCard, MoneyInput } from "../../components";
import { formatAmount, formatCount } from "../../money";
import { todayIsoDate } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { currencyByCode } from "../../state/referenceStore";
import { isPhoneTier, touchControlHeight } from "../../state/responsive";
import { toastError, toastSuccess } from "../../state/toast";
import type { ItemDisposalMethod, ItemWithDailyCost } from "../../types";
import { dayDiffIso } from "../policy/policyHelpers";

const inputCls =
  "h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground";

const DISPOSAL_METHODS: readonly ItemDisposalMethod[] = [
  "sold",
  "trade_in",
  "scrapped",
  "gifted",
  "lost",
];

function isZeroResidualMethod(method: ItemDisposalMethod | null): boolean {
  return method === "scrapped" || method === "gifted" || method === "lost";
}

function isoDateOffset(base: string, days: number): string {
  const [y, m, d] = base.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function isValidIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

export interface ItemDisposeModalProps {
  target: () => ItemWithDailyCost | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

export function ItemDisposeModal(props: ItemDisposeModalProps) {
  const disposeDate = signal(todayIsoDate());
  const disposeResidual = signal<number | null>(null);
  const disposeMethod = signal<ItemDisposalMethod | null>("sold");
  const disposeNote = signal("");
  const saving = signal(false);

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  effect(() => {
    const it = props.target();
    if (!it) return;
    queueMicrotask(() => {
      if (!mounted || props.target() !== it) return;
      disposeDate.set(it.disposal_date ?? todayIsoDate());
      disposeResidual.set(it.residual_value_cents);
      disposeMethod.set(it.disposal_method ?? "sold");
      disposeNote.set(it.disposal_note ?? "");
    });
  });

  const zeroResidual = computed(() => isZeroResidualMethod(disposeMethod()));

  const dateError = computed(() => {
    const it = props.target();
    if (!it) return null;
    const d = disposeDate().trim();
    if (!isValidIsoDate(d)) return t("items.dispose.validation.dateInvalid");
    if (d < it.purchase_date) {
      return t("items.dispose.validation.beforePurchase", { date: it.purchase_date });
    }
    const today = todayIsoDate();
    if (d > today) return t("items.dispose.validation.inFuture", { date: today });
    return null;
  });

  const residualCentsEffective = computed(() => {
    if (zeroResidual()) return 0;
    const v = disposeResidual();
    return v !== null && v > 0 ? v : 0;
  });

  const residualExceedsCost = computed(() => {
    const it = props.target();
    if (!it || zeroResidual()) return false;
    const v = disposeResidual();
    return v !== null && v >= it.total_cost_cents;
  });

  const preview = computed(() => {
    const it = props.target();
    if (!it || dateError() !== null) return null;
    const d = disposeDate().trim();
    const diff = dayDiffIso(d, it.purchase_date);
    if (diff === null || diff < 0) return null;
    const days = diff + 1;
    const netCents = Math.max(0, it.total_cost_cents - residualCentsEffective());
    const perDayCents = netCents / days;
    return { days, netCents, perDayCents };
  });

  const cur = () => {
    const it = props.target();
    return it ? currencyByCode(it.currency_code) : undefined;
  };

  const canSubmit = () => !saving() && disposeMethod() !== null && dateError() === null;

  const saveDispose = async () => {
    const it = props.target();
    if (!it || !canSubmit()) return;
    saving.set(true);
    try {
      const wasDisposed = it.status === "disposed";
      const method = disposeMethod();
      const residual = zeroResidual() ? null : disposeResidual();
      await LedgerItem.disposeItem(it.id, {
        disposal_date: disposeDate().trim(),
        residual_value_cents: residual,
        disposal_method: method,
        disposal_note: disposeNote().trim() || null,
      });
      toastSuccess(wasDisposed ? t("items.msg.disposeUpdated") : t("items.msg.disposed"));
      props.onClose();
      await props.onSaved();
    } catch (err) {
      toastError(t("items.msg.disposeFailed", { msg: reportAppError(err) }));
    } finally {
      if (mounted) saving.set(false);
    }
  };

  const restoreItem = async () => {
    const it = props.target();
    if (!it || saving()) return;
    saving.set(true);
    try {
      await LedgerItem.restoreItem(it.id);
      toastSuccess(t("items.msg.restored"));
      props.onClose();
      await props.onSaved();
    } catch (err) {
      toastError(t("items.msg.restoreFailed", { msg: reportAppError(err) }));
    } finally {
      if (mounted) saving.set(false);
    }
  };

  const isDisposed = () => props.target()?.status === "disposed";

  const dateField = () => (
    <Field label={t("items.dispose.date")}>
      <View class="gap-1">
        <View class="flex-row items-center gap-1.5">
          <View class="flex-1 min-w-0">
            <Input
              testID="item-dispose-date-input"
              value={disposeDate()}
              class={inputCls}
              onChange={(e: { value?: string; text?: string }) =>
                disposeDate.set(String(e.value ?? e.text ?? ""))
              }
            />
          </View>
          <Button
            testID="item-dispose-date-today"
            class={`${touchControlHeight("h-8")} px-2 rounded-[6px] border border-border bg-background hover:bg-accent items-center justify-center shrink-0`}
            onPress={() => disposeDate.set(todayIsoDate())}
          >
            <Text class="text-[11px] text-foreground whitespace-nowrap">
              {t("items.dispose.today")}
            </Text>
          </Button>
          <Button
            testID="item-dispose-date-yesterday"
            class={`${touchControlHeight("h-8")} px-2 rounded-[6px] border border-border bg-background hover:bg-accent items-center justify-center shrink-0`}
            onPress={() => disposeDate.set(isoDateOffset(todayIsoDate(), -1))}
          >
            <Text class="text-[11px] text-foreground whitespace-nowrap">
              {t("items.dispose.yesterday")}
            </Text>
          </Button>
        </View>
        <If
          when={dateError() !== null}
          else={
            <Text class="text-[10px] text-muted-foreground tabular-nums">
              {t("items.dispose.dateRangeHint", {
                min: props.target()!.purchase_date,
                max: todayIsoDate(),
              })}
            </Text>
          }
        >
          <Text
            testID="item-dispose-date-error"
            class="text-[11px] text-destructive leading-[14px]"
          >
            {dateError() ?? ""}
          </Text>
        </If>
      </View>
    </Field>
  );

  const residualField = () => (
    <If
      when={!zeroResidual()}
      else={
        <Field
          label={t("items.dispose.residualWithCurrency", {
            code: props.target()!.currency_code,
          })}
        >
          <View
            testID="item-dispose-zero-residual-hint"
            class="h-8 rounded-[6px] border border-border/70 bg-muted/40 px-2.5 justify-center"
          >
            <Text class="text-[11px] text-muted-foreground truncate">
              {t("items.dispose.zeroResidualHint")}
            </Text>
          </View>
        </Field>
      }
    >
      <Field
        label={t("items.dispose.residualWithCurrency", {
          code: props.target()!.currency_code,
        })}
      >
        <View class="gap-1">
          <View class="flex-row items-center gap-1.5">
            <View class="flex-1 min-w-0">
              <MoneyInput cents={disposeResidual} onCentsChange={(v) => disposeResidual.set(v)} />
            </View>
            <Button
              testID="item-dispose-residual-zero"
              class={`${touchControlHeight("h-8")} px-2 rounded-[6px] border border-border bg-background hover:bg-accent items-center justify-center shrink-0`}
              onPress={() => disposeResidual.set(0)}
            >
              <Text class="text-[11px] text-foreground whitespace-nowrap">
                {t("items.dispose.noResidual")}
              </Text>
            </Button>
          </View>
          <If when={residualExceedsCost()}>
            <Text class="text-[11px] text-warning leading-[14px]">
              {t("items.dispose.residualExceedsHint")}
            </Text>
          </If>
        </View>
      </Field>
    </If>
  );

  return (
    <AppDialog
      name="item-dispose"
      testID="item-dispose-dialog"
      open={() => props.target() !== null}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="item-dispose-dialog-card" width={520} maxHeight={700}>
        <View class="shrink-0 px-5 py-3 border-b border-border flex-row items-center justify-between gap-2">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {isDisposed() ? t("items.dispose.titleInfo") : t("items.dispose.titleInUse")}
          </Text>
          <Button
            class="w-7 h-7 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={props.onClose}
          >
            <Text class="text-[15px] text-muted-foreground">×</Text>
          </Button>
        </View>

        <Scroll class={isPhoneTier() ? "flex-1 min-h-0 px-4 py-3" : "min-h-0 px-5 py-3.5"}>
          <If when={props.target() !== null}>
            <View class="gap-2.5">
              <View
                testID="item-dispose-summary"
                class="rounded-[10px] border border-border/75 bg-muted/40 px-3 py-2 flex-row items-center justify-between gap-2"
              >
                <View class="flex-1 min-w-0 gap-0.5">
                  <Text class="text-[13px] font-semibold text-foreground truncate">
                    {props.target()!.name}
                  </Text>
                  <Text class="text-[11px] text-muted-foreground tabular-nums">
                    {t("items.dispose.summaryMeta", {
                      date: props.target()!.purchase_date,
                      days: formatCount(props.target()!.used_days),
                      perDay: formatAmount(props.target()!.per_day_cents, cur()),
                    })}
                  </Text>
                </View>
                <Text class="text-[13px] font-semibold text-foreground tabular-nums shrink-0">
                  {formatAmount(props.target()!.total_cost_cents, cur())}
                </Text>
              </View>

              <Field label={t("items.dispose.methodLabel")}>
                <View class="gap-1">
                  <View class="flex-row flex-wrap gap-1.5">
                    <Each of={DISPOSAL_METHODS} key={(m) => m}>
                      {(m) => {
                        const active = () => disposeMethod() === m();
                        return (
                          <Button
                            testID={`item-dispose-method-${m()}`}
                            class={`${touchControlHeight("h-7")} px-2.5 rounded-[6px] border items-center justify-center ${
                              active()
                                ? "border-primary/60 bg-primary/15"
                                : "border-border bg-background hover:bg-accent"
                            }`}
                            onPress={() => {
                              disposeMethod.set(m());
                            }}
                          >
                            <Text
                              class={`text-[12px] whitespace-nowrap ${
                                active() ? "text-primary font-medium" : "text-foreground"
                              }`}
                            >
                              {t(`items.dispose.method.${m()}`)}
                            </Text>
                          </Button>
                        );
                      }}
                    </Each>
                  </View>
                  <If when={disposeMethod() === null}>
                    <Text
                      testID="item-dispose-method-error"
                      class="text-[11px] text-destructive leading-[14px]"
                    >
                      {t("items.dispose.validation.methodRequired")}
                    </Text>
                  </If>
                </View>
              </Field>

              <If
                when={isPhoneTier()}
                else={
                  <View class="flex-row items-start gap-3">
                    <View class="flex-1 min-w-0">{dateField()}</View>
                    <View class="flex-1 min-w-0">{residualField()}</View>
                  </View>
                }
              >
                <View class="gap-2.5">
                  {dateField()}
                  {residualField()}
                </View>
              </If>

              <Field label={t("items.dispose.noteLabel")}>
                <Input
                  testID="item-dispose-note-input"
                  value={disposeNote()}
                  placeholder={t("items.dispose.notePlaceholder")}
                  class={inputCls}
                  onChange={(e: { value?: string; text?: string }) =>
                    disposeNote.set(String(e.value ?? e.text ?? ""))
                  }
                />
              </Field>

              <If when={preview() !== null}>
                <View
                  testID="item-dispose-preview"
                  class="rounded-[10px] border border-primary/30 bg-primary/8 px-3 py-2 gap-1.5"
                >
                  <View class="flex-row items-center gap-2">
                    <View class="flex-1 min-w-0 rounded-[7px] bg-background/70 px-2.5 py-1.5 flex-row items-baseline justify-between gap-2">
                      <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                        {t("items.dispose.previewBefore")}
                      </Text>
                      <Text class="text-[12px] font-semibold text-foreground tabular-nums whitespace-nowrap">
                        {t("items.guide.perDayValue", {
                          amount: formatAmount(props.target()!.per_day_cents, cur()),
                        })}
                      </Text>
                    </View>
                    <Text class="text-[13px] text-primary shrink-0">→</Text>
                    <View class="flex-1 min-w-0 rounded-[7px] border border-primary/35 bg-card px-2.5 py-1.5 flex-row items-baseline justify-between gap-2">
                      <Text class="text-[10px] text-primary whitespace-nowrap">
                        {t("items.dispose.previewAfter")}
                      </Text>
                      <Text class="text-[13px] font-semibold text-primary tabular-nums whitespace-nowrap">
                        {t("items.guide.perDayValue", {
                          amount: formatAmount(preview()!.perDayCents, cur()),
                        })}
                      </Text>
                    </View>
                  </View>
                  <View class="flex-row items-center justify-between gap-2 px-0.5">
                    <Text class="text-[10px] text-muted-foreground tabular-nums">
                      {t("items.guide.daysValue", { n: formatCount(props.target()!.used_days) })}
                    </Text>
                    <Text class="text-[10px] text-muted-foreground tabular-nums">
                      {t("items.dispose.previewAfterMeta", {
                        days: formatCount(preview()!.days),
                        net: formatAmount(preview()!.netCents, cur()),
                      })}
                    </Text>
                  </View>
                </View>
              </If>

              <If when={!isDisposed()}>
                <Text class="text-[11px] text-muted-foreground leading-[15px]">
                  {t("items.dispose.freezeHint")}
                </Text>
              </If>
            </View>
          </If>
        </Scroll>

        <View class="shrink-0 px-5 py-3 border-t border-border bg-background/40 flex-row flex-wrap items-center justify-between gap-2">
          <View>
            <If when={isDisposed()}>
              <Button
                testID="item-restore-btn"
                disabled={saving()}
                class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-warning/40 bg-warning/10 disabled:opacity-50 items-center justify-center`}
                onPress={() => {
                  void restoreItem();
                }}
              >
                <Text class="text-[12px] font-medium text-warning whitespace-nowrap">
                  {t("items.dispose.restoreButton")}
                </Text>
              </Button>
            </If>
          </View>
          <View class="flex-row items-center gap-2">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card items-center justify-center`}
              onPress={props.onClose}
            >
              <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              testID="item-dispose-submit-btn"
              disabled={!canSubmit()}
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary disabled:opacity-50 items-center justify-center`}
              onPress={() => {
                void saveDispose();
              }}
            >
              <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                {isDisposed() ? t("items.dispose.saveChanges") : t("items.dispose.confirm")}
              </Text>
            </Button>
          </View>
        </View>
      </ModalCard>
    </AppDialog>
  );
}
