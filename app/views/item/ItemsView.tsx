import { cleanup, computed, effect, signal, Text, View } from "nsh";
import { Button, Input, type DataTableColumn } from "nsh/base";
import { LedgerItem } from "../../api";
import {
  AppDialog,
  Field,
  ModalCard,
  MoneyInput,
  ScrollableDataTable,
  SingleSelect,
  matchLabel,
} from "../../components";
import { t, type TranslationKey } from "nsh/i18n";
import { formatAmount, formatCount } from "../../money";
import { todayIsoDate } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import {
  baseCurrency,
  currencies,
  currencyByCode,
  subscribeLedgerChanged,
} from "../../state/referenceStore";
import { showShortcutHints, touchControlHeight } from "../../state/responsive";
import { onItemStatusShortcut } from "../../state/shortcuts";
import { toastSuccess, toastWarning } from "../../state/toast";
import type { ItemDailyCost, ItemWithDailyCost } from "../../types";

const inputCls =
  "h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground";

const STATUS_FILTER_LABEL_KEY: Record<"all" | "in_use" | "disposed", string> = {
  all: "items.statusFilter.all",
  in_use: "items.statusFilter.inUse",
  disposed: "items.statusFilter.disposed",
};

const STATUS_FILTER_SHORTCUT_HINT: Record<"all" | "in_use" | "disposed", string> = {
  all: "a",
  in_use: "u",
  disposed: "d",
};

interface ItemRow {
  id: string;
  name: string;
  purchase_date: string;
  status: string;
  total_cost: string;
  used_days: string;
  per_day: string;
  actions: string;
}

export function ItemsView() {
  const items = signal<ItemWithDailyCost[]>([]);
  const loading = signal(false);
  const loadError = signal<string | null>(null);
  const searchTerm = signal("");
  const statusFilter = signal<"all" | "in_use" | "disposed">("all");

  const formOpen = signal(false);
  const editing = signal<ItemWithDailyCost | null>(null);
  const formName = signal("");
  const formDate = signal(todayIsoDate());
  const formCost = signal<number | null>(null);
  const formCurrency = signal(baseCurrency());
  const formNote = signal("");

  const detailTarget = signal<ItemWithDailyCost | null>(null);
  const detailRefDate = signal(todayIsoDate());
  const detailCost = signal<ItemDailyCost | null>(null);

  const disposeTarget = signal<ItemWithDailyCost | null>(null);
  const disposeDate = signal(todayIsoDate());
  const disposeResidual = signal<number | null>(null);

  const deleteTarget = signal<ItemWithDailyCost | null>(null);
  const saving = signal(false);

  const load = async () => {
    loading.set(true);
    loadError.set(null);
    try {
      const list = (await LedgerItem.listItems()) as ItemWithDailyCost[];
      items.set(list);
    } catch (err) {
      loadError.set(reportAppError(err));
    } finally {
      loading.set(false);
    }
  };

  void load();

  let mounted = true;
  const ledgerSub = subscribeLedgerChanged(
    () => {
      void load();
    },
    { scopes: ["items", "currencies"] },
  );
  const reloadAfterWrite = () => {
    ledgerSub.markRefreshed();
    return load();
  };
  const offStatusShortcut = onItemStatusShortcut((next) => {
    statusFilter.set(next);
  });
  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
    offStatusShortcut();
  });

  effect(() => {
    if (!formOpen()) return;
    const tItem = editing();
    queueMicrotask(() => {
      if (!mounted || !formOpen()) return;
      if (tItem) {
        formName.set(tItem.name);
        formDate.set(tItem.purchase_date);
        formCost.set(tItem.total_cost_cents);
        formCurrency.set(tItem.currency_code);
        formNote.set(tItem.note ?? "");
      } else {
        formName.set("");
        formDate.set(todayIsoDate());
        formCost.set(null);
        formCurrency.set(baseCurrency());
        formNote.set("");
      }
    });
  });

  effect(() => {
    const tItem = detailTarget();
    queueMicrotask(() => {
      if (!mounted || detailTarget() !== tItem) return;
      if (!tItem) {
        detailCost.set(null);
        return;
      }
      detailRefDate.set(tItem.disposal_date ?? todayIsoDate());
      detailCost.set({
        used_days: tItem.used_days,
        numerator_cents: tItem.numerator_cents,
        per_day_cents: tItem.per_day_cents,
      });
    });
  });

  effect(() => {
    const tItem = disposeTarget();
    if (!tItem) return;
    queueMicrotask(() => {
      if (!mounted || disposeTarget() !== tItem) return;
      disposeDate.set(tItem.disposal_date ?? todayIsoDate());
      disposeResidual.set(tItem.residual_value_cents);
    });
  });

  const filteredItems = computed(() => {
    const term = searchTerm().trim();
    const filter = statusFilter();
    return items().filter((it) => {
      if (filter === "in_use" && it.status !== "in_use") return false;
      if (filter === "disposed" && it.status !== "disposed") return false;
      return !term || matchLabel(term, it.name);
    });
  });

  const rows = (): ItemRow[] =>
    filteredItems().map((it) => {
      const cur = currencyByCode(it.currency_code);
      return {
        id: it.id,
        name: it.name,
        purchase_date: it.purchase_date,
        status:
          it.status === "in_use"
            ? t("items.status.inUse")
            : t("items.status.disposedOn", { date: it.disposal_date ?? "" }),
        total_cost: formatAmount(it.total_cost_cents, cur),
        used_days: formatCount(it.used_days),
        per_day: formatAmount(it.per_day_cents, cur),
        actions: "",
      };
    });

  const saveForm = async () => {
    if (saving()) return;
    const cents = formCost();
    if (!formName().trim()) {
      toastWarning(t("items.msg.nameRequired"));
      return;
    }
    if (cents === null || cents <= 0) {
      toastWarning(t("items.msg.costInvalid"));
      return;
    }
    saving.set(true);
    try {
      const target = editing();
      const input = {
        name: formName().trim(),
        purchase_date: formDate().trim() || todayIsoDate(),
        total_cost_cents: cents,
        currency_code: formCurrency(),
        note: formNote().trim() || null,
        purchase_transaction_id: target?.purchase_transaction_id ?? null,
      };
      if (target) {
        await LedgerItem.updateItem(target.id, input);
        toastSuccess(t("items.msg.saved"));
      } else {
        await LedgerItem.createItem(input);
        toastSuccess(t("items.msg.created"));
      }
      formOpen.set(false);
      await reloadAfterWrite();
    } catch (err) {
      reportAppError(err);
    } finally {
      saving.set(false);
    }
  };

  const recalcCost = async () => {
    const target = detailTarget();
    if (!target) return;
    try {
      const res = (await LedgerItem.calculateItemCost(
        target.id,
        detailRefDate().trim() || null,
      )) as ItemDailyCost;
      detailCost.set(res);
    } catch (err) {
      reportAppError(err);
    }
  };

  const saveDispose = async () => {
    const target = disposeTarget();
    if (!target || saving()) return;
    saving.set(true);
    try {
      await LedgerItem.disposeItem(target.id, {
        disposal_date: disposeDate().trim() || todayIsoDate(),
        residual_value_cents: disposeResidual(),
      });
      toastSuccess(t("items.msg.disposed"));
      disposeTarget.set(null);
      await reloadAfterWrite();
    } catch (err) {
      reportAppError(err);
    } finally {
      saving.set(false);
    }
  };

  const confirmDelete = async () => {
    const target = deleteTarget();
    if (!target || saving()) return;
    saving.set(true);
    try {
      await LedgerItem.deleteItem(target.id);
      toastSuccess(t("items.msg.deleted"));
      deleteTarget.set(null);
      await reloadAfterWrite();
    } catch (err) {
      reportAppError(err);
    } finally {
      saving.set(false);
    }
  };

  const currencyItems = () =>
    currencies().map((c) => ({ title: `${c.code} · ${c.name}`, value: c.code }));

  const columns = (): DataTableColumn[] => [
    { key: "name", title: t("items.columns.name"), width: 180 },
    { key: "purchase_date", title: t("items.columns.purchaseDate"), width: 110 },
    { key: "status", title: t("items.columns.status"), width: 130 },
    { key: "total_cost", title: t("items.columns.totalCost"), width: 110, align: "end" },
    { key: "used_days", title: t("items.columns.usedDays"), width: 90, align: "end" },
    { key: "per_day", title: t("items.columns.perDayCost"), width: 110, align: "end" },
    {
      key: "actions",
      title: t("items.columns.actions"),
      width: 220,
      renderCell: (cell) => {
        const raw = filteredItems()[cell.row];
        if (!raw) return <View />;
        return (
          <View class="flex-1 flex-row items-center gap-1">
            <Button
              class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
              onPress={() => detailTarget.set(raw)}
            >
              <Text class="text-[11px] text-foreground">{t("items.rowActions.detail")}</Text>
            </Button>
            <Button
              class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
              onPress={() => {
                editing.set(raw);
                formOpen.set(true);
              }}
            >
              <Text class="text-[11px] text-foreground">{t("items.rowActions.edit")}</Text>
            </Button>
            <Button
              class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
              onPress={() => disposeTarget.set(raw)}
            >
              <Text class="text-[11px] text-foreground">
                {raw.status === "in_use"
                  ? t("items.rowActions.dispose")
                  : t("items.rowActions.disposeInfo")}
              </Text>
            </Button>
            <Button
              class="h-6 px-2 rounded-[5px] border border-destructive/40 bg-destructive/10 items-center justify-center"
              onPress={() => deleteTarget.set(raw)}
            >
              <Text class="text-[11px] text-destructive">{t("items.rowActions.delete")}</Text>
            </Button>
          </View>
        );
      },
    },
  ];

  return (
    <View testID="items-view" class="flex-1 min-h-0 gap-3 pb-4">
      <View class="rounded-[12px] border border-border bg-card p-3 flex-row flex-wrap items-center justify-between gap-2">
        <View class="flex-row flex-wrap items-center gap-2">
          <View class="w-[220px]">
            <Input
              testID="items-search"
              value={searchTerm()}
              class={inputCls}
              onChange={(e: { value?: string; text?: string }) =>
                searchTerm.set(String(e.value ?? e.text ?? ""))
              }
              placeholder={t("items.searchPlaceholder")}
            />
          </View>
          <View class="flex-row items-center gap-1">
            <Each of={["all", "in_use", "disposed"] as const} key={(s) => s}>
              {(s) => {
                const active = () => statusFilter() === s();
                const hintKey = () => STATUS_FILTER_SHORTCUT_HINT[s()];
                return (
                  <Button
                    testID={`items-status-filter-${s()}`}
                    class={`h-7 px-2.5 rounded-[5px] border flex-row items-center justify-center gap-1 ${
                      active()
                        ? "border-primary/50 bg-primary/15"
                        : "border-border bg-background hover:bg-accent"
                    }`}
                    onPress={() => statusFilter.set(s())}
                  >
                    <Text
                      class={`text-[11px] whitespace-nowrap ${
                        active() ? "text-primary font-medium" : "text-foreground"
                      }`}
                    >
                      {t(STATUS_FILTER_LABEL_KEY[s()] as TranslationKey)}
                    </Text>
                    <If when={showShortcutHints()}>
                      <Text
                        class={`text-[10px] whitespace-nowrap ${
                          active() ? "text-primary/75" : "text-muted-foreground"
                        }`}
                      >
                        {hintKey()}
                      </Text>
                    </If>
                  </Button>
                );
              }}
            </Each>
          </View>
        </View>
        <Button
          testID="items-new-btn"
          class="h-8 px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 items-center justify-center"
          onPress={() => {
            editing.set(null);
            formOpen.set(true);
          }}
        >
          <Text class="text-[12px] font-medium text-primary-foreground">
            {t("items.newButton")}
          </Text>
        </Button>
      </View>

      <If when={loadError() !== null}>
        <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-3">
          <Text class="text-[12px] text-warning">{loadError()}</Text>
        </View>
      </If>

      <View class="flex-1 min-h-[200px] rounded-[12px] border border-border bg-card overflow-hidden">
        <ScrollableDataTable
          columns={columns()}
          data={rows()}
          rowHeight={36}
          headerHeight={32}
          stripe
          loading={loading()}
          class="flex-1 min-h-0 h-full w-full"
          classes={{
            header: "bg-muted/60 border-b border-border/80",
            headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
            row: "border-b border-border/40",
            rowOdd: "bg-muted/25",
            rowHover: "bg-accent/50",
            cell: "text-[12px] text-foreground px-2.5",
          }}
          empty={
            <View class="py-10 items-center justify-center">
              <Text class="text-[13px] text-muted-foreground">{t("items.emptyGuide")}</Text>
            </View>
          }
        />
      </View>

      <AppDialog
        name="item-form"
        testID="item-form-modal"
        open={formOpen}
        onOpenChange={(next) => formOpen.set(next)}
      >
        <ModalCard testID="item-form-modal-card" width={460} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {editing() ? t("items.rowActions.edit") : t("items.newButton")}
          </Text>
          <Field label={t("items.columns.name")}>
            <Input
              testID="item-name-input"
              value={formName()}
              class={inputCls}
              onChange={(e: { value?: string; text?: string }) =>
                formName.set(String(e.value ?? e.text ?? ""))
              }
            />
          </Field>
          <View class="flex-row gap-3">
            <View class="flex-1">
              <Field label={t("items.columns.purchaseDate")}>
                <Input
                  value={formDate()}
                  class={inputCls}
                  onChange={(e: { value?: string; text?: string }) =>
                    formDate.set(String(e.value ?? e.text ?? ""))
                  }
                />
              </Field>
            </View>
            <View class="w-[140px]">
              <Field label={t("scheduled.form.currency")}>
                <SingleSelect
                  name="item-currency"
                  value={formCurrency}
                  items={currencyItems()}
                  onChange={(v) => formCurrency.set(v)}
                />
              </Field>
            </View>
          </View>
          <Field label={t("items.columns.totalCost")}>
            <MoneyInput cents={formCost} onCentsChange={(v) => formCost.set(v)} />
          </Field>
          <Field label={t("scheduled.form.note")}>
            <Input
              value={formNote()}
              class={inputCls}
              onChange={(e: { value?: string; text?: string }) =>
                formNote.set(String(e.value ?? e.text ?? ""))
              }
            />
          </Field>
          <View class="flex-row justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card items-center justify-center`}
              onPress={() => formOpen.set(false)}
            >
              <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              testID="item-save-btn"
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary items-center justify-center`}
              disabled={saving()}
              onPress={() => {
                void saveForm();
              }}
            >
              <Text class="text-[12px] text-primary-foreground">{t("common.save")}</Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>

      <AppDialog
        name="item-detail"
        open={() => detailTarget() !== null}
        onOpenChange={(next) => {
          if (!next) detailTarget.set(null);
        }}
      >
        <ModalCard testID="item-detail-dialog-card" width={460} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {detailTarget()?.name ?? t("items.rowActions.detail")}
          </Text>
          <If when={detailTarget() !== null}>
            <View class="gap-3">
              <View class="flex-row items-end gap-2">
                <View class="flex-1">
                  <Field label={t("items.detail.referenceDate")}>
                    <Input
                      value={detailRefDate()}
                      class={inputCls}
                      onChange={(e: { value?: string; text?: string }) =>
                        detailRefDate.set(String(e.value ?? e.text ?? ""))
                      }
                    />
                  </Field>
                </View>
                <Button
                  class="h-8 px-3 rounded-[6px] border border-border bg-card items-center justify-center"
                  onPress={() => {
                    void recalcCost();
                  }}
                >
                  <Text class="text-[12px] text-foreground">{t("items.detail.recalculate")}</Text>
                </Button>
              </View>
              <If when={detailCost() !== null}>
                <View class="rounded-[8px] bg-muted/40 p-3 gap-1.5">
                  <Text class="text-[12px] text-foreground tabular-nums">
                    {t("items.columns.usedDays")}: {formatCount(detailCost()!.used_days)}
                  </Text>
                  <Text class="text-[12px] text-foreground tabular-nums">
                    {t("items.detail.numerator")}:{" "}
                    {formatAmount(
                      detailCost()!.numerator_cents,
                      currencyByCode(detailTarget()!.currency_code),
                    )}
                  </Text>
                  <Text class="text-[13px] font-semibold text-foreground tabular-nums">
                    {t("items.columns.perDayCost")}:{" "}
                    {formatAmount(
                      detailCost()!.per_day_cents,
                      currencyByCode(detailTarget()!.currency_code),
                    )}
                  </Text>
                </View>
              </If>
            </View>
          </If>
          <View class="flex-row justify-end pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card items-center justify-center`}
              onPress={() => detailTarget.set(null)}
            >
              <Text class="text-[12px] text-foreground">{t("common.close")}</Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>

      <AppDialog
        name="item-dispose"
        open={() => disposeTarget() !== null}
        onOpenChange={(next) => {
          if (!next) disposeTarget.set(null);
        }}
      >
        <ModalCard testID="item-dispose-dialog-card" width={400} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("items.rowActions.dispose")}
          </Text>
          <Field label={t("items.dispose.date")}>
            <Input
              value={disposeDate()}
              class={inputCls}
              onChange={(e: { value?: string; text?: string }) =>
                disposeDate.set(String(e.value ?? e.text ?? ""))
              }
            />
          </Field>
          <Field label={t("items.dispose.residual")}>
            <MoneyInput cents={disposeResidual} onCentsChange={(v) => disposeResidual.set(v)} />
          </Field>
          <View class="flex-row justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card items-center justify-center`}
              onPress={() => disposeTarget.set(null)}
            >
              <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary items-center justify-center`}
              disabled={saving()}
              onPress={() => {
                void saveDispose();
              }}
            >
              <Text class="text-[12px] text-primary-foreground">{t("common.save")}</Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>

      <AppDialog
        name="item-delete"
        open={() => deleteTarget() !== null}
        onOpenChange={(next) => {
          if (!next) deleteTarget.set(null);
        }}
      >
        <ModalCard testID="item-delete-dialog-card" width={380} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">{t("common.delete")}</Text>
          <Text class="text-[13px] text-foreground">{t("items.deleteConfirm")}</Text>
          <View class="flex-row justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card items-center justify-center`}
              onPress={() => deleteTarget.set(null)}
            >
              <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] bg-destructive items-center justify-center`}
              disabled={saving()}
              onPress={() => {
                void confirmDelete();
              }}
            >
              <Text class="text-[12px] text-destructive-foreground">{t("common.delete")}</Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>
    </View>
  );
}
