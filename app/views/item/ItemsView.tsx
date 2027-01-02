import { cleanup, computed, signal, Text, View, type InputRef } from "nsh";
import { Button, Input, type DataTableColumn, type DataTableSort } from "nsh/base";
import { LedgerItem } from "../../api";
import {
  ActionIcon,
  AppDialog,
  ModalCard,
  ScrollableDataTable,
  UnifiedPeriodPicker,
  compareNullableNumber,
  compareNullableText,
  matchLabel,
  sortRows,
} from "../../components";
import { stepPeriodValue } from "../../components/UnifiedPeriodPicker";
import { t, type TranslationKey } from "nsh/i18n";
import { formatAmount, formatCount } from "../../money";
import { currentPeriodValue, periodToDateRange, type PeriodUnit } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { categoryPath, currencyByCode, subscribeLedgerChanged } from "../../state/referenceStore";
import {
  isMobileTier,
  isPhoneTier,
  showShortcutHints,
  touchControlHeight,
} from "../../state/responsive";
import { navigate } from "../../state/router";
import { bindViewShortcuts, GUIDE_SHORTCUT, SEARCH_SHORTCUT } from "../../state/shortcuts";
import { toastSuccess } from "../../state/toast";
import type { ItemDisposalMethod, ItemWithDailyCost } from "../../types";
import { ItemDisposeModal } from "./ItemDisposeModal";
import { ItemGuideModal } from "./ItemGuideModal";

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

interface StatusBadgeMeta {
  badgeClass: string;
  textClass: string;
}

const ITEM_STATUS_META: Record<"in_use" | "disposed", StatusBadgeMeta> = {
  in_use: {
    badgeClass: "bg-success/12 border-success/30",
    textClass: "text-success",
  },
  disposed: {
    badgeClass: "bg-muted border-border",
    textClass: "text-muted-foreground",
  },
};

const DISPOSAL_METHOD_META: Record<ItemDisposalMethod, StatusBadgeMeta> = {
  sold: {
    badgeClass: "bg-info/12 border-info/30",
    textClass: "text-info",
  },
  trade_in: {
    badgeClass: "bg-chart-3/12 border-chart-3/30",
    textClass: "text-chart-3",
  },
  gifted: {
    badgeClass: "bg-warning/12 border-warning/30",
    textClass: "text-warning",
  },
  scrapped: ITEM_STATUS_META.disposed,
  lost: {
    badgeClass: "bg-destructive/12 border-destructive/30",
    textClass: "text-destructive",
  },
};

function itemStatusBadgeMeta(item: ItemWithDailyCost | undefined): StatusBadgeMeta {
  if (!item) return ITEM_STATUS_META.disposed;
  if (item.status === "in_use") return ITEM_STATUS_META.in_use;
  return item.disposal_method
    ? DISPOSAL_METHOD_META[item.disposal_method]
    : ITEM_STATUS_META.disposed;
}

function usedDurationLabel(days: number): string | null {
  if (days < 30) return null;
  let years = Math.floor(days / 365);
  let months = Math.floor((days % 365) / 30);
  if (months >= 12) {
    years += 1;
    months = 0;
  }
  if (years > 0 && months > 0) {
    return t("items.metrics.durationYearsMonths", { years, months });
  }
  if (years > 0) {
    return t("items.metrics.durationYears", { years });
  }
  return t("items.metrics.durationMonths", { months: Math.max(1, months) });
}

function usedDaysProgress(days: number): { ratio: number; barClass: string } {
  const safeDays = Math.max(0, days);
  if (safeDays < 90) {
    return { ratio: Math.max(0.06, safeDays / 365), barClass: "bg-info" };
  }
  if (safeDays < 365) {
    return { ratio: Math.min(1, safeDays / 365), barClass: "bg-primary" };
  }
  const rem = safeDays % 365;
  return { ratio: rem === 0 ? 1 : Math.max(0.08, rem / 365), barClass: "bg-success" };
}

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
  const tableSort = signal<DataTableSort | null>(null);
  const periodUnit = signal<PeriodUnit>("month");
  const periodValue = signal<string | null>(null);

  const disposeTarget = signal<ItemWithDailyCost | null>(null);
  const deleteTarget = signal<ItemWithDailyCost | null>(null);
  const guideOpen = signal(false);
  const saving = signal(false);
  let searchInputRef: InputRef | undefined;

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

  const ledgerSub = subscribeLedgerChanged(
    () => {
      void load();
    },
    { scopes: ["items", "transactions", "currencies", "categories"] },
  );
  const reloadAfterWrite = () => {
    ledgerSub.markRefreshed();
    return load();
  };
  const setGranularity = (g: "month" | "quarter" | "year") => {
    periodUnit.set(g);
    periodValue.set(currentPeriodValue(g));
  };
  const stepPeriod = (dir: -1 | 1) => {
    const unit = periodUnit();
    const cur = periodValue() ?? currentPeriodValue(unit);
    periodValue.set(stepPeriodValue(unit, cur, dir));
  };
  const focusSearch = () => {
    searchInputRef?.focus();
  };
  const unbindShortcuts = bindViewShortcuts({
    a: () => statusFilter.set("all"),
    u: () => statusFilter.set("in_use"),
    d: () => statusFilter.set("disposed"),
    m: () => setGranularity("month"),
    q: () => setGranularity("quarter"),
    y: () => setGranularity("year"),
    ",": () => stepPeriod(-1),
    ".": () => stepPeriod(1),
    [SEARCH_SHORTCUT]: focusSearch,
    [GUIDE_SHORTCUT]: () => guideOpen.set(true),
    escape: () => {
      if (periodValue() !== null) {
        periodValue.set(null);
        return;
      }
      if (searchTerm().length > 0) {
        searchTerm.set("");
      }
      searchInputRef?.blur();
    },
  });
  cleanup(() => {
    ledgerSub.unsubscribe();
    unbindShortcuts();
  });

  const filteredItems = computed(() => {
    const term = searchTerm().trim();
    const filter = statusFilter();
    const { from, to } = periodToDateRange(periodUnit(), periodValue());
    return items().filter((it) => {
      if (filter === "in_use" && it.status !== "in_use") return false;
      if (filter === "disposed" && it.status !== "disposed") return false;
      if (from && it.purchase_date < from) return false;
      if (to && it.purchase_date > to) return false;
      return !term || matchLabel(term, it.name) || matchLabel(term, categoryPath(it.category_id));
    });
  });

  const itemSortComparators = {
    name: (a: ItemWithDailyCost, b: ItemWithDailyCost, dir: number) =>
      compareNullableText(a.name, b.name, dir),
    purchase_date: (a: ItemWithDailyCost, b: ItemWithDailyCost, dir: number) =>
      compareNullableText(a.purchase_date, b.purchase_date, dir),
    status: (a: ItemWithDailyCost, b: ItemWithDailyCost, dir: number) =>
      compareNullableText(a.status, b.status, dir) ||
      compareNullableText(a.disposal_date, b.disposal_date, dir),
    total_cost: (a: ItemWithDailyCost, b: ItemWithDailyCost, dir: number) =>
      compareNullableNumber(a.total_cost_cents, b.total_cost_cents, dir),
    used_days: (a: ItemWithDailyCost, b: ItemWithDailyCost, dir: number) =>
      compareNullableNumber(a.used_days, b.used_days, dir),
    per_day: (a: ItemWithDailyCost, b: ItemWithDailyCost, dir: number) =>
      compareNullableNumber(a.per_day_cents, b.per_day_cents, dir),
  };

  const sortedItems = computed(() => sortRows(filteredItems(), tableSort(), itemSortComparators));

  const rows = (): ItemRow[] =>
    sortedItems().map((it) => {
      const cur = currencyByCode(it.currency_code);
      return {
        id: it.id,
        name: it.name,
        purchase_date: it.purchase_date,
        status:
          it.status === "in_use"
            ? t("items.status.inUse")
            : it.disposal_method
              ? t("items.status.disposedWithMethod", {
                  method: t(`items.dispose.method.${it.disposal_method}`),
                  date: it.disposal_date ?? "",
                })
              : t("items.status.disposedOn", { date: it.disposal_date ?? "" }),
        total_cost: formatAmount(it.total_cost_cents, cur),
        used_days: formatCount(it.used_days),
        per_day: formatAmount(it.per_day_cents, cur),
        actions: "",
      };
    });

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

  const columns = (): DataTableColumn[] => [
    {
      key: "name",
      title: t("items.columns.name"),
      width: 176,
      sortable: true,
      renderCell: (cell) => {
        const raw = sortedItems()[cell.row];
        if (!raw) return <View />;
        const catLabel = categoryPath(raw.category_id);
        return (
          <View
            testID={`item-name-${cell.row}`}
            class="flex-1 justify-center items-start gap-0.5 py-0.5 min-w-0"
          >
            <Text class="text-[12px] leading-[18px] font-medium text-foreground truncate w-full">
              {cell.text}
            </Text>
            <If when={catLabel.length > 0}>
              <View
                testID={`item-category-${cell.row}`}
                class="rounded-[4px] bg-muted/75 px-1.5 h-[16px] justify-center max-w-full"
              >
                <Text class="text-[10px] text-muted-foreground truncate">{catLabel}</Text>
              </View>
            </If>
          </View>
        );
      },
    },
    {
      key: "purchase_date",
      title: t("items.columns.purchaseDate"),
      width: 102,
      sortable: true,
    },
    {
      key: "status",
      title: t("items.columns.status"),
      width: 174,
      sortable: true,
      renderCell: (cell) => {
        const raw = sortedItems()[cell.row];
        const meta = itemStatusBadgeMeta(raw);
        return (
          <View class="flex-1 flex-row items-center justify-start">
            <View
              testID={`item-status-badge-${cell.row}`}
              class={`rounded-full border px-2 h-5 flex-row items-center justify-center shrink-0 ${meta.badgeClass}`}
            >
              <Text class={`text-[11px] font-medium whitespace-nowrap ${meta.textClass}`}>
                {cell.text}
              </Text>
            </View>
          </View>
        );
      },
    },
    {
      key: "total_cost",
      title: t("items.columns.totalCost"),
      width: 148,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const raw = sortedItems()[cell.row];
        if (!raw) return <View />;
        const residual = raw.residual_value_cents ?? 0;
        const hasResidual = residual > 0;
        const ratio =
          hasResidual && raw.total_cost_cents > 0
            ? Math.min(1, residual / raw.total_cost_cents)
            : 0;
        const pct = Math.round(ratio * 100);
        const cur = currencyByCode(raw.currency_code);
        const barCls = residual >= raw.total_cost_cents ? "bg-success" : "bg-info";
        return (
          <View
            testID={`item-total-cost-${cell.row}`}
            class="flex-1 justify-center items-end gap-0.5 py-0.5"
          >
            <Text class="text-[12px] leading-[18px] font-medium text-foreground tabular-nums whitespace-nowrap">
              {cell.text}
            </Text>
            <If when={hasResidual}>
              <Text class="text-[10px] text-muted-foreground tabular-nums whitespace-nowrap">
                {t("items.metrics.residualShort", {
                  amount: formatAmount(residual, cur),
                  pct: String(pct),
                })}
              </Text>
              <View
                testID={`item-residual-bar-${cell.row}`}
                class="h-[3px] w-full rounded-full bg-muted overflow-hidden"
              >
                <View class={`h-full rounded-full ${barCls}`} style={{ width: `${pct}%` }} />
              </View>
            </If>
          </View>
        );
      },
    },
    {
      key: "used_days",
      title: t("items.columns.usedDays"),
      width: 116,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const raw = sortedItems()[cell.row];
        if (!raw) return <View />;
        const duration = usedDurationLabel(raw.used_days);
        const prog = usedDaysProgress(raw.used_days);
        return (
          <View
            testID={`item-used-days-${cell.row}`}
            class="flex-1 justify-center items-end gap-0.5 py-0.5"
          >
            <View class="flex-row items-baseline justify-end gap-0.5">
              <Text class="text-[12px] leading-[18px] font-medium text-foreground tabular-nums whitespace-nowrap">
                {cell.text}
              </Text>
              <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                {t("items.metrics.dayUnit")}
              </Text>
            </View>
            <If when={duration !== null}>
              <Text class="text-[10px] text-muted-foreground tabular-nums whitespace-nowrap">
                {duration}
              </Text>
            </If>
            <View
              testID={`item-used-days-bar-${cell.row}`}
              class="h-[3px] w-full rounded-full bg-muted overflow-hidden"
            >
              <View
                class={`h-full rounded-full ${prog.barClass}`}
                style={{ width: `${Math.round(prog.ratio * 100)}%` }}
              />
            </View>
          </View>
        );
      },
    },
    {
      key: "per_day",
      title: t("items.columns.perDayCost"),
      width: 122,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const raw = sortedItems()[cell.row];
        if (!raw) return <View />;
        const isBreakEven = raw.per_day_cents === 0;
        const isInUse = raw.status === "in_use";
        const valueCls = isBreakEven
          ? "text-success"
          : isInUse
            ? "text-primary"
            : "text-foreground";
        const subCls = isBreakEven
          ? "text-success"
          : isInUse
            ? "text-primary/80"
            : "text-muted-foreground";
        const subText = isBreakEven
          ? t("items.metrics.breakEven")
          : isInUse
            ? t("items.metrics.falling")
            : t("items.metrics.frozen");
        return (
          <View
            testID={`item-per-day-${cell.row}`}
            class="flex-1 justify-center items-end gap-0.5 py-0.5"
          >
            <View class="flex-row items-baseline justify-end gap-0.5">
              <Text class={`text-[13px] font-semibold tabular-nums whitespace-nowrap ${valueCls}`}>
                {cell.text}
              </Text>
              <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                {t("items.metrics.perDayUnit")}
              </Text>
            </View>
            <Text class={`text-[10px] whitespace-nowrap ${subCls}`}>{subText}</Text>
          </View>
        );
      },
    },
    {
      key: "actions",
      title: t("items.columns.actions"),
      width: 212,
      renderCell: (cell) => {
        const raw = sortedItems()[cell.row];
        if (!raw) return <View />;
        return (
          <View class="flex-1 flex-row items-center gap-1">
            <If when={raw.purchase_transaction_id !== null}>
              <Button
                testID={`item-view-tx-${cell.row}`}
                class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
                onPress={() => {
                  if (raw.purchase_transaction_id) {
                    navigate("transactions", { focus: raw.purchase_transaction_id });
                  }
                }}
              >
                <Text class="text-[11px] text-foreground whitespace-nowrap">
                  {t("items.rowActions.viewTransaction")}
                </Text>
              </Button>
            </If>
            <Button
              testID={`item-dispose-${cell.row}`}
              class="h-6 px-2 rounded-[5px] border border-border bg-card items-center justify-center"
              onPress={() => disposeTarget.set(raw)}
            >
              <Text class="text-[11px] text-foreground whitespace-nowrap">
                {raw.status === "in_use"
                  ? t("items.rowActions.dispose")
                  : t("items.rowActions.disposeInfo")}
              </Text>
            </Button>
            <Button
              testID={`item-delete-${cell.row}`}
              class="h-6 px-2 rounded-[5px] border border-destructive/40 bg-destructive/10 items-center justify-center"
              onPress={() => deleteTarget.set(raw)}
            >
              <Text class="text-[11px] text-destructive whitespace-nowrap">
                {t("items.rowActions.delete")}
              </Text>
            </Button>
          </View>
        );
      },
    },
  ];

  return (
    <View testID="items-view" class="flex-1 min-h-0 gap-3 pb-4">
      <View class="rounded-[12px] border border-border bg-card p-3 gap-2">
        <If
          when={!isMobileTier()}
          else={
            <View class="gap-2">
              <View class="w-full min-w-0 flex-row flex-wrap items-center gap-2">
                <View class="w-full min-w-0 flex-row items-center gap-2">
                  <View class="shrink-0 h-8 flex-row items-center rounded-[6px] border border-border/80 bg-background p-0.5">
                    {(
                      [
                        { id: "month", label: "月", shortcut: "m" },
                        { id: "quarter", label: "季", shortcut: "q" },
                        { id: "year", label: "年", shortcut: "y" },
                      ] as { id: PeriodUnit; label: string; shortcut: string }[]
                    ).map((u) => (
                      <Button
                        testID={`items-unit-${u.id}`}
                        class={`rounded-[4px] px-2.5 h-[26px] flex-row items-center justify-center gap-1 ${
                          periodUnit() === u.id ? "bg-primary" : "active:bg-accent"
                        }`}
                        onPress={() => {
                          periodUnit.set(u.id);
                          periodValue.set(currentPeriodValue(u.id));
                        }}
                      >
                        <Text
                          class={`text-[12px] whitespace-nowrap ${
                            periodUnit() === u.id
                              ? "text-primary-foreground font-medium"
                              : "text-foreground"
                          }`}
                        >
                          {u.label}
                        </Text>
                      </Button>
                    ))}
                  </View>

                  <View class="flex-1 min-w-0">
                    <UnifiedPeriodPicker
                      mode={periodUnit()}
                      name="items-period"
                      value={periodValue}
                      onChange={(v) => periodValue.set(v)}
                      showStepper
                      inputTestID="items-period-input"
                    />
                  </View>
                </View>

                <If when={periodValue() !== null}>
                  <Button
                    testID="items-period-clear"
                    class="h-7 px-2.5 rounded-[6px] border border-border bg-background active:bg-accent flex-row items-center justify-center"
                    onPress={() => periodValue.set(null)}
                  >
                    <Text class="text-[11px] text-foreground whitespace-nowrap">
                      {t("items.statusFilter.all")}
                    </Text>
                  </Button>
                </If>
              </View>

              <View class="flex-row flex-wrap items-center justify-between gap-2">
                <View class="flex-row flex-wrap items-center gap-2">
                  <View class="w-[180px]">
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
                  <View class="shrink-0 h-8 flex-row items-center rounded-[6px] border border-border/80 bg-background p-0.5">
                    <Each of={["all", "in_use", "disposed"] as const} key={(s) => s}>
                      {(s) => {
                        const active = () => statusFilter() === s();
                        return (
                          <Button
                            testID={`items-status-filter-${s()}`}
                            class={`rounded-[4px] px-2 h-[26px] flex-row items-center justify-center ${
                              active() ? "bg-primary/15" : "active:bg-accent"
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
                          </Button>
                        );
                      }}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center gap-2">
                  <Button
                    testID="items-guide-btn"
                    class="h-8 px-3 rounded-[6px] border border-border bg-card active:bg-accent flex-row items-center justify-center gap-1.5"
                    onPress={() => guideOpen.set(true)}
                  >
                    <ActionIcon name="help" tone="muted" size={13} />
                    <Text class="text-[12px] text-foreground whitespace-nowrap">
                      {t("items.guide.button")}
                    </Text>
                  </Button>
                  <Button
                    testID="items-go-transactions-btn"
                    class="h-8 px-3.5 rounded-[6px] bg-primary active:bg-primary/90 items-center justify-center"
                    onPress={() => navigate("transactions")}
                  >
                    <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                      {t("items.goTransactions")}
                    </Text>
                  </Button>
                </View>
              </View>
            </View>
          }
        >
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <View class="flex-1 min-w-0 flex-row flex-wrap items-center content-center gap-2">
              <View class="shrink-0 h-8 flex-row items-center rounded-[6px] border border-border/80 bg-background p-0.5">
                {(
                  [
                    { id: "month", label: "月", shortcut: "m" },
                    { id: "quarter", label: "季", shortcut: "q" },
                    { id: "year", label: "年", shortcut: "y" },
                  ] as { id: PeriodUnit; label: string; shortcut: string }[]
                ).map((u) => (
                  <Button
                    testID={`items-unit-${u.id}`}
                    class={`rounded-[4px] px-2 h-[26px] flex-row items-center justify-center gap-1 ${
                      periodUnit() === u.id ? "bg-primary" : "hover:bg-accent"
                    }`}
                    onPress={() => {
                      periodUnit.set(u.id);
                      periodValue.set(currentPeriodValue(u.id));
                    }}
                  >
                    <View class="flex-row items-baseline gap-1">
                      <Text
                        class={`text-[12px] whitespace-nowrap ${
                          periodUnit() === u.id
                            ? "text-primary-foreground font-medium"
                            : "text-foreground"
                        }`}
                      >
                        {u.label}
                      </Text>
                      <If when={showShortcutHints()}>
                        <Text
                          class={`text-[10px] whitespace-nowrap ${
                            periodUnit() === u.id
                              ? "text-primary-foreground/75"
                              : "text-muted-foreground"
                          }`}
                        >
                          {u.shortcut}
                        </Text>
                      </If>
                    </View>
                  </Button>
                ))}
              </View>

              <View class="w-[192px] shrink-0">
                <UnifiedPeriodPicker
                  mode={periodUnit()}
                  name="items-period"
                  value={periodValue}
                  onChange={(v) => periodValue.set(v)}
                  showStepper
                  stepShortcutHints={showShortcutHints() ? [",", "."] : undefined}
                  inputTestID="items-period-input"
                />
              </View>

              <If when={periodValue() !== null}>
                <Button
                  testID="items-period-clear"
                  class="h-8 px-2.5 rounded-[6px] border border-border bg-background hover:bg-accent flex-row items-center justify-center gap-1 shrink-0"
                  onPress={() => periodValue.set(null)}
                >
                  <Text class="text-[12px] text-foreground whitespace-nowrap">
                    {t("items.statusFilter.all")}
                  </Text>
                  <If when={showShortcutHints()}>
                    <Text class="text-[10px] text-muted-foreground">Esc</Text>
                  </If>
                </Button>
              </If>

              <View class="w-[180px] shrink-0">
                <Input
                  ref={(el) => {
                    searchInputRef = el;
                  }}
                  testID="items-search"
                  value={searchTerm()}
                  class={inputCls}
                  onChange={(e: { value?: string; text?: string }) =>
                    searchTerm.set(String(e.value ?? e.text ?? ""))
                  }
                  placeholder={t("items.searchPlaceholder")}
                />
              </View>

              <View class="shrink-0 h-8 flex-row items-center rounded-[6px] border border-border/80 bg-background p-0.5">
                <Each of={["all", "in_use", "disposed"] as const} key={(s) => s}>
                  {(s) => {
                    const active = () => statusFilter() === s();
                    const hintKey = () => STATUS_FILTER_SHORTCUT_HINT[s()];
                    return (
                      <Button
                        testID={`items-status-filter-${s()}`}
                        class={`rounded-[4px] px-2 h-[26px] flex-row items-center justify-center gap-1 ${
                          active() ? "bg-primary/15" : "hover:bg-accent"
                        }`}
                        onPress={() => statusFilter.set(s())}
                      >
                        <View class="flex-row items-baseline gap-1">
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
                        </View>
                      </Button>
                    );
                  }}
                </Each>
              </View>
            </View>

            <View class="shrink-0 flex-row items-center gap-2">
              <Button
                testID="items-guide-btn"
                class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5"
                onPress={() => guideOpen.set(true)}
              >
                <ActionIcon name="help" tone="muted" size={13} />
                <Text class="text-[12px] text-foreground whitespace-nowrap">
                  {t("items.guide.button")}
                </Text>
              </Button>
              <Button
                testID="items-go-transactions-btn"
                class="h-8 px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 items-center justify-center"
                onPress={() => navigate("transactions")}
              >
                <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                  {t("items.goTransactions")}
                </Text>
              </Button>
            </View>
          </View>
        </If>
      </View>

      <If when={loadError() !== null}>
        <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-3">
          <Text class="text-[12px] text-warning">{loadError()}</Text>
        </View>
      </If>

      <View class="flex-1 min-h-[200px] rounded-[12px] border border-border bg-card overflow-hidden">
        <ScrollableDataTable
          testID="items-data-table"
          columns={columns()}
          data={rows()}
          sort={tableSort()}
          onSortChange={(e) => tableSort.set(e.sort)}
          rowHeight={46}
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
            <View class="py-10 px-4 items-center justify-center gap-3">
              <Text class="text-[13px] text-muted-foreground text-center">
                {items().length > 0
                  ? t("items.emptyFilterGuide")
                  : isPhoneTier()
                    ? t("items.emptyGuideTouch")
                    : t("items.emptyGuide")}
              </Text>
              <If when={items().length === 0}>
                <View class="flex-row flex-wrap items-center justify-center gap-2">
                  <Button
                    testID="items-empty-go-transactions-btn"
                    class="h-8 px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 items-center justify-center"
                    onPress={() => navigate("transactions")}
                  >
                    <Text class="text-[12px] font-medium text-primary-foreground">
                      {t("items.goTransactions")}
                    </Text>
                  </Button>
                  <Button
                    testID="items-empty-guide-btn"
                    class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5"
                    onPress={() => guideOpen.set(true)}
                  >
                    <ActionIcon name="help" tone="muted" size={13} />
                    <Text class="text-[12px] text-foreground">{t("items.guide.button")}</Text>
                  </Button>
                </View>
              </If>
            </View>
          }
        />
      </View>

      <ItemDisposeModal
        target={disposeTarget}
        onClose={() => disposeTarget.set(null)}
        onSaved={reloadAfterWrite}
      />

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

      <ItemGuideModal open={guideOpen} onClose={() => guideOpen.set(false)} items={items} />
    </View>
  );
}
