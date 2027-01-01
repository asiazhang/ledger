import { cleanup, computed, effect, signal, Text, View } from "nsh";
import { Button, Input, type DataTableColumn } from "nsh/base";
import { LedgerPhysicalAsset } from "../../api";
import {
  AppDialog,
  Field,
  ModalCard,
  MoneyInput,
  ScrollableDataTable,
  SingleSelect,
  matchLabel,
} from "../../components";
import { t } from "nsh/i18n";
import { formatAmount } from "../../money";
import { todayIsoDate } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { touchControlHeight } from "../../state/responsive";
import {
  baseCurrency,
  currencies,
  currencyByCode,
  subscribeLedgerChanged,
} from "../../state/referenceStore";
import { toastSuccess, toastWarning } from "../../state/toast";
import type { PhysicalAsset, PhysicalAssetList } from "../../types";
import { dayDiffIso } from "../policy/policyHelpers";

const STALE_VALUATION_DAYS = 90;

const inputCls =
  "h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground";

interface AssetRow {
  id: string;
  name: string;
  valuation: string;
  valuation_date: string;
  status: string;
  disposal: string;
  actions: string;
}

export function PhysicalAssetsView() {
  const data = signal<PhysicalAssetList | null>(null);
  const statusFilter = signal<"all" | "holding" | "disposed">("all");
  const searchQuery = signal("");
  const loading = signal(false);
  const loadError = signal<string | null>(null);

  const formOpen = signal(false);
  const editing = signal<PhysicalAsset | null>(null);
  const formName = signal("");
  const formPurchaseDate = signal("");
  const formPurchasePrice = signal<number | null>(null);
  const formCurrency = signal(baseCurrency());
  const formInitValuation = signal<number | null>(null);
  const formInitValDate = signal(todayIsoDate());

  const valTarget = signal<PhysicalAsset | null>(null);
  const valAmount = signal<number | null>(null);
  const valCurrency = signal(baseCurrency());
  const valDate = signal(todayIsoDate());

  const disposeTarget = signal<PhysicalAsset | null>(null);
  const disposeDate = signal(todayIsoDate());
  const disposePrice = signal<number | null>(null);
  const disposeCurrency = signal(baseCurrency());

  const deleteTarget = signal<PhysicalAsset | null>(null);
  const saving = signal(false);

  const load = async () => {
    loading.set(true);
    loadError.set(null);
    try {
      const status = statusFilter() === "all" ? null : statusFilter();
      const res = (await LedgerPhysicalAsset.listPhysicalAssets(status)) as PhysicalAssetList;
      data.set(res);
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
    { scopes: ["physical_assets", "currencies", "settings"] },
  );
  const reloadAfterWrite = () => {
    ledgerSub.markRefreshed();
    return load();
  };
  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
  });

  effect(() => {
    if (!formOpen()) return;
    const tAsset = editing();
    queueMicrotask(() => {
      if (!mounted || !formOpen()) return;
      if (tAsset) {
        formName.set(tAsset.name);
        formPurchaseDate.set(tAsset.purchase_date ?? "");
        formPurchasePrice.set(tAsset.purchase_price_cents);
        formCurrency.set(tAsset.purchase_currency_code ?? baseCurrency());
      } else {
        formName.set("");
        formPurchaseDate.set("");
        formPurchasePrice.set(null);
        formCurrency.set(baseCurrency());
        formInitValuation.set(null);
        formInitValDate.set(todayIsoDate());
      }
    });
  });

  effect(() => {
    const tAsset = valTarget();
    if (!tAsset) return;
    queueMicrotask(() => {
      if (!mounted || valTarget() !== tAsset) return;
      valAmount.set(tAsset.current_valuation_cents);
      valCurrency.set(tAsset.current_valuation_currency_code);
      valDate.set(todayIsoDate());
    });
  });

  effect(() => {
    const tAsset = disposeTarget();
    if (!tAsset) return;
    queueMicrotask(() => {
      if (!mounted || disposeTarget() !== tAsset) return;
      disposeDate.set(tAsset.disposal_date ?? todayIsoDate());
      disposePrice.set(tAsset.disposal_price_cents);
      disposeCurrency.set(tAsset.disposal_currency_code ?? tAsset.native_currency);
    });
  });

  const filteredAssets = computed(() => {
    const q = searchQuery().trim();
    return (data()?.assets ?? []).filter((a) => !q || matchLabel(q, a.name));
  });

  const rows = (): AssetRow[] => {
    const today = todayIsoDate();
    return filteredAssets().map((a) => {
      const diff = a.current_valuation_date ? dayDiffIso(today, a.current_valuation_date) : null;
      const ageText =
        diff !== null && diff >= 0
          ? diff === 0
            ? t("physicalAssets.valuationAge.today")
            : t("physicalAssets.valuationAge.daysAgo", { n: diff })
          : "";
      return {
        id: a.id,
        name: a.name,
        valuation:
          a.current_valuation_native_cents !== null
            ? formatAmount(a.current_valuation_native_cents, currencyByCode(a.native_currency))
            : "—",
        valuation_date: ageText
          ? `${a.current_valuation_date} (${ageText})`
          : a.current_valuation_date || "—",
        status: t(`physicalAssets.status.${a.status}`),
        disposal:
          a.status === "disposed"
            ? a.disposal_price_cents !== null
              ? `${a.disposal_date ?? "—"} / ${formatAmount(a.disposal_price_cents, currencyByCode(a.disposal_currency_code ?? a.native_currency))}`
              : (a.disposal_date ?? "—")
            : "—",
        actions: "",
      };
    });
  };

  const saveForm = async () => {
    if (saving()) return;
    if (!formName().trim()) {
      toastWarning(t("physicalAssets.validation.nameRequired"));
      return;
    }
    saving.set(true);
    try {
      const target = editing();
      if (target) {
        await LedgerPhysicalAsset.updatePhysicalAsset(target.id, {
          name: formName().trim(),
          purchase_date: formPurchaseDate().trim() || null,
          purchase_price_cents: formPurchasePrice(),
          purchase_currency_code: formCurrency(),
        });
        toastSuccess(t("physicalAssets.msg.updated"));
      } else {
        await LedgerPhysicalAsset.createPhysicalAsset({
          name: formName().trim(),
          purchase_date: formPurchaseDate().trim() || null,
          purchase_price_cents: formPurchasePrice(),
          purchase_currency_code: formCurrency(),
          initial_valuation_cents: formInitValuation(),
          initial_valuation_currency_code: formCurrency(),
          initial_valuation_date: formInitValDate().trim() || todayIsoDate(),
        });
        toastSuccess(t("physicalAssets.msg.created"));
      }
      formOpen.set(false);
      await reloadAfterWrite();
    } catch (err) {
      reportAppError(err);
    } finally {
      saving.set(false);
    }
  };

  const saveValuation = async () => {
    const target = valTarget();
    if (!target || saving()) return;
    saving.set(true);
    try {
      await LedgerPhysicalAsset.updatePhysicalAssetValuation(target.id, {
        amount_cents: valAmount(),
        currency_code: valCurrency(),
        valuation_date: valDate().trim() || todayIsoDate(),
      });
      toastSuccess(t("physicalAssets.msg.valuationUpdated"));
      valTarget.set(null);
      await reloadAfterWrite();
    } catch (err) {
      reportAppError(err);
    } finally {
      saving.set(false);
    }
  };

  const saveDispose = async () => {
    const target = disposeTarget();
    if (!target || saving()) return;
    saving.set(true);
    try {
      await LedgerPhysicalAsset.disposePhysicalAsset(target.id, {
        disposal_date: disposeDate().trim() || todayIsoDate(),
        disposal_price_cents: disposePrice(),
        disposal_currency_code: disposeCurrency(),
      });
      toastSuccess(t("physicalAssets.msg.disposed"));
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
      await LedgerPhysicalAsset.deletePhysicalAsset(target.id);
      toastSuccess(t("physicalAssets.msg.deleted"));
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
    { key: "name", title: t("physicalAssets.columns.name"), width: 180 },
    { key: "valuation", title: t("physicalAssets.columns.valuation"), width: 130, align: "end" },
    {
      key: "valuation_date",
      title: t("physicalAssets.columns.valuationDate"),
      width: 180,
      renderCell: (cell) => {
        const raw = filteredAssets()[cell.row];
        const diff = raw?.current_valuation_date
          ? dayDiffIso(todayIsoDate(), raw.current_valuation_date)
          : null;
        const stale = raw?.status === "holding" && diff !== null && diff >= STALE_VALUATION_DAYS;
        return (
          <View class="flex-1 flex-row items-center">
            <Text class={`text-[12px] ${stale ? "text-warning" : "text-foreground"}`}>
              {cell.text}
            </Text>
          </View>
        );
      },
    },
    { key: "status", title: t("physicalAssets.columns.status"), width: 90 },
    { key: "disposal", title: t("physicalAssets.columns.disposal"), width: 160 },
    {
      key: "actions",
      title: t("physicalAssets.columns.actions"),
      width: 220,
      renderCell: (cell) => {
        const raw = filteredAssets()[cell.row];
        if (!raw) return <View />;
        return (
          <View class="flex-1 flex-row items-center gap-1">
            <If when={raw.status === "holding"}>
              <Button
                testID="physical-asset-update-valuation"
                class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
                onPress={() => valTarget.set(raw)}
              >
                <Text class="text-[11px] text-foreground">
                  {t("physicalAssets.actions.updateValuation")}
                </Text>
              </Button>
            </If>
            <Button
              class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
              onPress={() => {
                editing.set(raw);
                formOpen.set(true);
              }}
            >
              <Text class="text-[11px] text-foreground">{t("physicalAssets.actions.edit")}</Text>
            </Button>
            <Button
              class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
              onPress={() => disposeTarget.set(raw)}
            >
              <Text class="text-[11px] text-foreground">{t("physicalAssets.actions.dispose")}</Text>
            </Button>
            <Button
              class="h-6 px-2 rounded-[5px] border border-destructive/40 bg-destructive/10 items-center justify-center"
              onPress={() => deleteTarget.set(raw)}
            >
              <Text class="text-[11px] text-destructive">{t("physicalAssets.actions.delete")}</Text>
            </Button>
          </View>
        );
      },
    },
  ];

  return (
    <View testID="physical-assets-view" class="flex-1 min-h-0 gap-3 pb-4">
      <View class="rounded-[12px] border border-border bg-card p-3 flex-row flex-wrap items-center justify-between gap-2">
        <View class="flex-row items-center gap-2">
          <Text class="text-[13px] text-muted-foreground">{t("physicalAssets.holdingTotal")}:</Text>
          <Text
            testID="physical-asset-holding-total"
            class="text-[16px] font-semibold text-foreground tabular-nums"
          >
            {data()
              ? formatAmount(
                  data()!.holding_total_native_cents,
                  currencyByCode(data()!.native_currency),
                )
              : "—"}
          </Text>
        </View>
        <Button
          testID="physical-asset-new"
          class="h-8 px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 items-center justify-center"
          onPress={() => {
            editing.set(null);
            formOpen.set(true);
          }}
        >
          <Text class="text-[12px] font-medium text-primary-foreground">
            {t("physicalAssets.newButton")}
          </Text>
        </Button>
      </View>

      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="w-[220px]">
          <Input
            testID="physical-assets-search"
            value={searchQuery()}
            class={inputCls}
            onChange={(e: { value?: string; text?: string }) =>
              searchQuery.set(String(e.value ?? e.text ?? ""))
            }
            placeholder={t("physicalAssets.searchPlaceholder")}
          />
        </View>
        <View class="flex-row items-center gap-1">
          <Each of={["all", "holding", "disposed"] as const} key={(s) => s}>
            {(s) => {
              const active = () => statusFilter() === s();
              return (
                <Button
                  class={`h-7 px-2.5 rounded-[5px] border items-center justify-center ${
                    active()
                      ? "border-primary/50 bg-primary/15"
                      : "border-border bg-background hover:bg-accent"
                  }`}
                  onPress={() => {
                    statusFilter.set(s());
                    void load();
                  }}
                >
                  <Text
                    class={`text-[11px] whitespace-nowrap ${
                      active() ? "text-primary font-medium" : "text-foreground"
                    }`}
                  >
                    {t(`physicalAssets.status.${s()}`)}
                  </Text>
                </Button>
              );
            }}
          </Each>
        </View>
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
              <Text testID="physical-asset-empty-guide" class="text-[13px] text-muted-foreground">
                {t("physicalAssets.emptyGuide")}
              </Text>
            </View>
          }
        />
      </View>

      <AppDialog
        name="physical-asset-form"
        testID="physical-asset-form-modal"
        open={formOpen}
        onOpenChange={(next) => formOpen.set(next)}
      >
        <ModalCard testID="physical-asset-form-modal-card" width={460} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {editing() ? t("physicalAssets.actions.edit") : t("physicalAssets.newButton")}
          </Text>
          <Field label={t("physicalAssets.columns.name")}>
            <Input
              testID="physical-asset-name-input"
              value={formName()}
              class={inputCls}
              onChange={(e: { value?: string; text?: string }) =>
                formName.set(String(e.value ?? e.text ?? ""))
              }
            />
          </Field>
          <View class="flex-row gap-3">
            <View class="flex-1">
              <Field label={t("physicalAssets.columns.purchaseDate")}>
                <Input
                  value={formPurchaseDate()}
                  class={inputCls}
                  onChange={(e: { value?: string; text?: string }) =>
                    formPurchaseDate.set(String(e.value ?? e.text ?? ""))
                  }
                />
              </Field>
            </View>
            <View class="w-[140px]">
              <Field label={t("scheduled.form.currency")}>
                <SingleSelect
                  name="asset-currency"
                  value={formCurrency}
                  items={currencyItems()}
                  onChange={(v) => formCurrency.set(v)}
                />
              </Field>
            </View>
          </View>
          <Field label={t("physicalAssets.columns.purchasePrice")}>
            <MoneyInput cents={formPurchasePrice} onCentsChange={(v) => formPurchasePrice.set(v)} />
          </Field>
          <If when={editing() === null}>
            <View class="flex-row gap-3">
              <View class="flex-1">
                <Field label={t("physicalAssets.columns.valuation")}>
                  <MoneyInput
                    cents={formInitValuation}
                    onCentsChange={(v) => formInitValuation.set(v)}
                  />
                </Field>
              </View>
              <View class="flex-1">
                <Field label={t("physicalAssets.columns.valuationDate")}>
                  <Input
                    value={formInitValDate()}
                    class={inputCls}
                    onChange={(e: { value?: string; text?: string }) =>
                      formInitValDate.set(String(e.value ?? e.text ?? ""))
                    }
                  />
                </Field>
              </View>
            </View>
          </If>
          <View class="flex-row justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card items-center justify-center`}
              onPress={() => formOpen.set(false)}
            >
              <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              testID="physical-asset-save-btn"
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
        name="physical-asset-valuation"
        open={() => valTarget() !== null}
        onOpenChange={(next) => {
          if (!next) valTarget.set(null);
        }}
      >
        <ModalCard
          testID="physical-asset-valuation-dialog-card"
          width={420}
          contentClass="p-5 gap-3"
        >
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("physicalAssets.actions.updateValuation")}
          </Text>
          <Field label={t("physicalAssets.columns.valuation")}>
            <MoneyInput cents={valAmount} onCentsChange={(v) => valAmount.set(v)} />
          </Field>
          <Field label={t("scheduled.form.currency")}>
            <SingleSelect
              name="asset-val-currency"
              value={valCurrency}
              items={currencyItems()}
              onChange={(v) => valCurrency.set(v)}
            />
          </Field>
          <Field label={t("physicalAssets.columns.valuationDate")}>
            <Input
              value={valDate()}
              class={inputCls}
              onChange={(e: { value?: string; text?: string }) =>
                valDate.set(String(e.value ?? e.text ?? ""))
              }
            />
          </Field>
          <View class="flex-row justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card items-center justify-center`}
              onPress={() => valTarget.set(null)}
            >
              <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary items-center justify-center`}
              disabled={saving()}
              onPress={() => {
                void saveValuation();
              }}
            >
              <Text class="text-[12px] text-primary-foreground">{t("common.save")}</Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>

      <AppDialog
        name="physical-asset-dispose"
        open={() => disposeTarget() !== null}
        onOpenChange={(next) => {
          if (!next) disposeTarget.set(null);
        }}
      >
        <ModalCard testID="physical-asset-dispose-dialog-card" width={420} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("physicalAssets.actions.dispose")}
          </Text>
          <Field label={t("physicalAssets.columns.disposal")}>
            <Input
              value={disposeDate()}
              class={inputCls}
              onChange={(e: { value?: string; text?: string }) =>
                disposeDate.set(String(e.value ?? e.text ?? ""))
              }
            />
          </Field>
          <Field label={t("physicalAssets.columns.purchasePrice")}>
            <MoneyInput cents={disposePrice} onCentsChange={(v) => disposePrice.set(v)} />
          </Field>
          <Field label={t("scheduled.form.currency")}>
            <SingleSelect
              name="asset-dispose-currency"
              value={disposeCurrency}
              items={currencyItems()}
              onChange={(v) => disposeCurrency.set(v)}
            />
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
        name="physical-asset-delete"
        open={() => deleteTarget() !== null}
        onOpenChange={(next) => {
          if (!next) deleteTarget.set(null);
        }}
      >
        <ModalCard testID="physical-asset-delete-dialog-card" width={380} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">{t("common.delete")}</Text>
          <Text class="text-[13px] text-foreground">{t("physicalAssets.deleteConfirm")}</Text>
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
