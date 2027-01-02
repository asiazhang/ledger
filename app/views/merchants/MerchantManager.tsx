import { cleanup, computed, effect, keymap, platform, Scroll, signal, Text, View } from "nsh";
import { Button, Input, type DataTableColumn, type DataTableSort } from "nsh/base";
import { LedgerMerchants } from "../../api";
import {
  ActionIcon,
  AppDialog,
  Field,
  ModalCard,
  ScrollableDataTable,
  matchLabel,
} from "../../components";
import { t } from "nsh/i18n";
import { formatCount } from "../../money";
import { openOverlayNames } from "../../overlayRegistry";
import type { Merchant, MerchantTransactionCount } from "../../types";
import { txFilterMerchantId, txFilterPeriod, txPage } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { isMobileTier, showShortcutHints, touchControlHeight } from "../../state/responsive";
import {
  deletedMerchants,
  merchants,
  referenceVersion,
  refreshReferenceKinds,
} from "../../state/referenceStore";
import { navigate } from "../../state/router";
import { bindViewShortcuts, SEARCH_SHORTCUT } from "../../state/shortcuts";
import { toastError, toastSuccess, toastWarning } from "../../state/toast";

interface MerchantRow extends Merchant {
  transactionCount: number | null;
}

type MerchantSort = "nameAsc" | "nameDesc" | "countDesc" | "countAsc";

const SORT_ORDER: readonly MerchantSort[] = ["nameAsc", "countDesc", "countAsc"];
const PAGE_SIZE = 50;

function submitHint(): string {
  try {
    return keymap.label("mod+enter");
  } catch {
    return "Ctrl+Enter";
  }
}

function bindDialogSubmit(dialogName: string, open: () => boolean, onSubmit: () => void): void {
  effect(() => {
    if (!platform.desktop || !open()) return;
    const unbind = keymap.bind(
      "mod+enter",
      () => {
        const stack = openOverlayNames();
        if (stack[stack.length - 1] !== `dialog:${dialogName}`) return;
        onSubmit();
      },
      { overFocused: true, when: "always" },
    );
    return () => {
      unbind();
    };
  });
}

function hasDuplicateMerchantName(name: string, excludeId?: string): boolean {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return false;
  return merchants().some(
    (m) => m.id !== excludeId && !m.is_deleted && m.name.trim().toLowerCase() === normalized,
  );
}

function MerchantEditDialog(props: {
  open: () => boolean;
  merchant: () => Merchant | null;
  onClose: () => void;
}) {
  const nameDraft = signal("");
  const saving = signal(false);
  const errorText = signal<string | null>(null);
  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  let lastId: string | null = null;

  const syncFromProp = (m: Merchant | null) => {
    const id = m?.id ?? null;
    if (id !== lastId) {
      lastId = id;
      queueMicrotask(() => {
        if (!mounted || lastId !== id) return;
        nameDraft.set(m?.name ?? "");
        errorText.set(null);
      });
    }
  };

  effect(() => {
    if (!props.open()) {
      lastId = null;
      return;
    }
    syncFromProp(props.merchant());
  });

  const save = async () => {
    const m = props.merchant();
    if (!m || saving()) return;
    const trimmed = nameDraft().trim();
    if (!trimmed) {
      toastWarning(t("settings.merchants.msg.nameRequired"));
      return;
    }
    saving.set(true);
    errorText.set(null);
    try {
      await LedgerMerchants.updateMerchant(m.id, { name: trimmed });
      await refreshReferenceKinds(["merchants"]);
      toastSuccess(t("settings.merchants.msg.updated"));
      lastId = null;
      props.onClose();
    } catch (err) {
      const msg = reportAppError(err);
      errorText.set(t("settings.merchants.msg.updateFailed", { msg }));
    } finally {
      saving.set(false);
    }
  };

  const isDuplicate = () => hasDuplicateMerchantName(nameDraft(), props.merchant()?.id);

  bindDialogSubmit("merchant-edit", props.open, () => {
    if (!saving()) void save();
  });

  return (
    <AppDialog
      name="merchant-edit"
      testID="merchant-edit-dialog"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) {
          lastId = null;
          props.onClose();
        }
      }}
    >
      <ModalCard testID="merchant-edit-dialog-card" width={400} contentClass="p-5 gap-3">
        <Text class="text-[15px] font-semibold text-card-foreground">
          {t("settings.merchants.editModal.title")}
        </Text>

        <Field label={t("settings.merchants.form.name")} required>
          <Input
            testID="merchant-edit-name"
            value={nameDraft()}
            placeholder={t("settings.merchants.form.namePlaceholder")}
            class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
            onChange={(e: { value?: string; text?: string }) => {
              nameDraft.set(String(e.value ?? e.text ?? ""));
            }}
            onSubmit={() => {
              void save();
            }}
          />
        </Field>

        <If when={isDuplicate()}>
          <Text testID="merchant-edit-duplicate-hint" class="text-[11px] text-warning -mt-1.5">
            {t("settings.merchants.duplicateHint")}
          </Text>
        </If>

        <Text class="text-[12px] text-muted-foreground">
          {t("settings.merchants.editModal.renameHint")}
        </Text>

        <If when={errorText() !== null}>
          <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 py-2">
            <Text class="text-[12px] text-destructive">{errorText() ?? ""}</Text>
          </View>
        </If>

        <View class="flex-row items-center justify-end gap-2 pt-1">
          <Button
            class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
            onPress={() => {
              lastId = null;
              props.onClose();
            }}
          >
            <Text class="text-[12px] text-secondary-foreground">{t("common.cancel")}</Text>
          </Button>
          <Button
            testID="merchant-edit-save"
            disabled={saving()}
            class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary flex-row items-center justify-center gap-1 disabled:opacity-50`}
            onPress={() => {
              void save();
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">
              {t("settings.merchants.form.save")}
            </Text>
            <If when={showShortcutHints() && !saving()}>
              <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">
                {submitHint()}
              </Text>
            </If>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}

export function MerchantManager() {
  const newName = signal("");
  const adding = signal(false);
  const searchTerm = signal("");
  const showDeleted = signal(false);
  const onlyZero = signal(false);
  const sortMode = signal<MerchantSort>("nameAsc");
  const page = signal(1);
  const countsMap = signal<Map<string, number>>(new Map());
  const countsLoaded = signal(false);
  const countsError = signal<string | null>(null);
  const editing = signal<Merchant | null>(null);
  const deleting = signal<MerchantRow | null>(null);
  const deletingBusy = signal(false);
  const addDialogOpen = signal(false);
  const actionMerchant = signal<MerchantRow | null>(null);
  let searchInputRef: { focus: () => void } | null = null;

  let mounted = true;

  const cycleSort = () => {
    const idx = SORT_ORDER.indexOf(sortMode());
    sortMode.set(SORT_ORDER[(idx + 1) % SORT_ORDER.length]);
    page.set(1);
  };

  const focusSearch = () => {
    searchInputRef?.focus();
  };

  const unbindShortcuts = bindViewShortcuts(
    {
      [SEARCH_SHORTCUT]: focusSearch,
      n: () => addDialogOpen.set(true),
      z: () => {
        onlyZero.set(!onlyZero());
        page.set(1);
      },
      d: () => {
        showDeleted.set(!showDeleted());
        page.set(1);
      },
      s: cycleSort,
      escape: () => {
        if (searchTerm().trim()) {
          searchTerm.set("");
          page.set(1);
        }
      },
    },
    { view: "merchants" },
  );

  cleanup(() => {
    mounted = false;
    unbindShortcuts();
  });

  const loadCounts = async () => {
    countsError.set(null);
    try {
      const list =
        (await LedgerMerchants.listMerchantTransactionCounts()) as MerchantTransactionCount[];
      if (!mounted) return;
      const map = new Map<string, number>();
      for (const item of list) map.set(item.merchant_id, item.transaction_count);
      countsMap.set(map);
      countsLoaded.set(true);
    } catch (err) {
      if (!mounted) return;
      countsLoaded.set(false);
      countsMap.set(new Map());
      countsError.set(reportAppError(err));
    }
  };

  effect(() => {
    referenceVersion();
    queueMicrotask(() => {
      if (mounted) void loadCounts();
    });
  });

  const zeroCount = computed(() => {
    if (!countsLoaded()) return 0;
    const map = countsMap();
    return merchants().filter((m) => !m.is_deleted && (map.get(m.id) ?? 0) === 0).length;
  });

  const hasActiveFilter = () => Boolean(searchTerm().trim()) || onlyZero();

  const allFilteredRows = computed<MerchantRow[]>(() => {
    const map = countsMap();
    const loaded = countsLoaded();
    const base = showDeleted() ? [...merchants(), ...deletedMerchants().values()] : merchants();
    const q = searchTerm().trim();
    const mode = sortMode();
    const filtered = base
      .map((m) => ({
        ...m,
        transactionCount: map.get(m.id) ?? (loaded ? 0 : null),
      }))
      .filter((m) => {
        if (q && !matchLabel(q, m.name)) return false;
        if (onlyZero() && m.transactionCount !== 0) return false;
        return true;
      });
    if (mode === "nameDesc") {
      filtered.sort((a, b) => b.name.localeCompare(a.name, "zh-Hans-CN"));
    } else if (mode === "countDesc") {
      filtered.sort(
        (a, b) =>
          (b.transactionCount ?? -1) - (a.transactionCount ?? -1) ||
          a.name.localeCompare(b.name, "zh-Hans-CN"),
      );
    } else if (mode === "countAsc") {
      filtered.sort(
        (a, b) =>
          (a.transactionCount ?? Number.MAX_SAFE_INTEGER) -
            (b.transactionCount ?? Number.MAX_SAFE_INTEGER) ||
          a.name.localeCompare(b.name, "zh-Hans-CN"),
      );
    } else {
      filtered.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
    }
    return filtered;
  });

  const tableSort = (): DataTableSort | null => {
    const mode = sortMode();
    if (mode === "countDesc") return { key: "count", direction: "descending" };
    if (mode === "countAsc") return { key: "count", direction: "ascending" };
    if (mode === "nameDesc") return { key: "name", direction: "descending" };
    return { key: "name", direction: "ascending" };
  };

  const handleSortChange = (e: { sort: DataTableSort | null }) => {
    if (!e.sort) {
      sortMode.set("nameAsc");
      page.set(1);
      return;
    }
    if (e.sort.key === "count") {
      sortMode.set(e.sort.direction === "ascending" ? "countAsc" : "countDesc");
    } else if (e.sort.key === "name") {
      sortMode.set(e.sort.direction === "descending" ? "nameDesc" : "nameAsc");
    }
    page.set(1);
  };

  const totalPages = computed(() => Math.max(1, Math.ceil(allFilteredRows().length / PAGE_SIZE)));

  const clampedPage = computed(() => Math.min(page(), totalPages()));

  const pageRows = computed(() => {
    const start = (clampedPage() - 1) * PAGE_SIZE;
    return allFilteredRows().slice(start, start + PAGE_SIZE);
  });

  const tableRows = () =>
    pageRows().map((m) => ({
      id: m.id,
      name: m.name,
      count: m.transactionCount === null ? "—" : formatCount(m.transactionCount),
      actions: "",
    }));

  const addIsDuplicate = () => hasDuplicateMerchantName(newName());

  const closeAddDialog = () => {
    if (adding()) return;
    newName.set("");
    addDialogOpen.set(false);
  };

  const addMerchant = async () => {
    if (adding()) return;
    const trimmed = newName().trim();
    if (!trimmed) {
      toastWarning(t("settings.merchants.msg.nameRequired"));
      return;
    }
    adding.set(true);
    try {
      await LedgerMerchants.createMerchant({ name: trimmed });
      await refreshReferenceKinds(["merchants"]);
      newName.set("");
      addDialogOpen.set(false);
      toastSuccess(t("settings.merchants.msg.added"));
    } catch (err) {
      toastError(t("settings.merchants.msg.addFailed", { msg: reportAppError(err) }));
    } finally {
      adding.set(false);
    }
  };

  bindDialogSubmit(
    "merchant-add",
    () => addDialogOpen(),
    () => {
      if (!adding()) void addMerchant();
    },
  );

  const confirmDelete = async () => {
    const target = deleting();
    if (!target || deletingBusy()) return;
    deletingBusy.set(true);
    try {
      await LedgerMerchants.deleteMerchant(target.id);
      await refreshReferenceKinds(["merchants"]);
      deleting.set(null);
      toastSuccess(t("settings.merchants.msg.deleted"));
    } catch (err) {
      toastError(t("settings.merchants.msg.deleteFailed", { msg: reportAppError(err) }));
    } finally {
      deletingBusy.set(false);
    }
  };

  const drilldownMerchant = (m: MerchantRow) => {
    txFilterMerchantId.set(m.id);
    txFilterPeriod.set(null);
    txPage.set(1);
    navigate("transactions", { merchant: m.id });
  };

  const columns: DataTableColumn[] = [
    {
      key: "name",
      title: t("settings.merchants.columns.name"),
      width: 240,
      grow: 1,
      sortable: true,
      renderCell: (cell) => {
        const row = pageRows()[cell.row];
        if (!row) return <View />;
        return (
          <View class="flex-1 flex-row items-center gap-1.5 min-w-0">
            <Text
              class={`text-[12px] truncate ${
                row.is_deleted ? "text-muted-foreground" : "text-foreground"
              }`}
            >
              {row.name}
            </Text>
            <If when={row.is_deleted}>
              <View class="rounded-[4px] bg-muted px-1.5 py-0.5 shrink-0">
                <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                  {t("settings.merchants.deletedTag")}
                </Text>
              </View>
            </If>
          </View>
        );
      },
    },
    {
      key: "count",
      title: t("settings.merchants.columns.transactionCount"),
      width: 120,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const row = pageRows()[cell.row];
        if (!row || row.transactionCount === null) {
          return (
            <View class="flex-1 flex-row items-center justify-end">
              <Text class="text-[12px] text-muted-foreground">—</Text>
            </View>
          );
        }
        return (
          <View class="flex-1 flex-row items-center justify-end">
            <Button
              testID={`merchant-count-link-${row.id}`}
              class="px-1.5 h-6 rounded hover:bg-accent items-center justify-center"
              onPress={() => {
                drilldownMerchant(row);
              }}
            >
              <Text
                class={`text-[12px] tabular-nums whitespace-nowrap ${
                  row.transactionCount > 0 ? "text-primary" : "text-muted-foreground"
                }`}
              >
                {cell.text}
              </Text>
            </Button>
          </View>
        );
      },
    },
    {
      key: "actions",
      title: t("settings.merchants.columns.actions"),
      width: 150,
      renderCell: (cell) => {
        const row = pageRows()[cell.row];
        if (!row || row.is_deleted) return <View />;
        return (
          <View class="flex-1 flex-row items-center gap-1.5">
            <Button
              testID={`merchant-edit-btn-${row.id}`}
              class="h-6 px-2 rounded-[5px] hover:bg-accent items-center justify-center"
              onPress={() => {
                editing.set(row);
              }}
            >
              <Text class="text-[11px] text-primary whitespace-nowrap">
                {t("settings.merchants.rowActions.edit")}
              </Text>
            </Button>
            <Button
              testID={`merchant-delete-btn-${row.id}`}
              class="h-6 px-2 rounded-[5px] hover:bg-destructive/12 items-center justify-center"
              onPress={() => {
                deleting.set(row);
              }}
            >
              <Text class="text-[11px] text-destructive whitespace-nowrap">
                {t("settings.merchants.rowActions.delete")}
              </Text>
            </Button>
          </View>
        );
      },
    },
  ];

  return (
    <View testID="view-merchants" class="flex-1 min-h-0 gap-3 pb-4">
      <View class="flex-1 min-h-0 rounded-[12px] border border-border bg-card overflow-hidden">
        <View class="px-3.5 py-2.5 border-b border-border/70 flex-row flex-wrap items-center justify-between gap-2 min-w-0">
          <View
            class={
              isMobileTier()
                ? "w-full min-w-0 gap-2"
                : "flex-row flex-wrap items-center gap-2.5 min-w-0"
            }
          >
            <View class="flex-row items-center gap-1.5 min-w-0">
              <Input
                ref={(el: unknown) => {
                  searchInputRef = (el as { focus: () => void } | null) ?? null;
                }}
                testID="merchant-search-input"
                value={searchTerm()}
                placeholder={t("settings.merchants.searchPlaceholder")}
                class={`${touchControlHeight("h-8")} rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground ${
                  isMobileTier() ? "flex-1 min-w-0" : "w-[220px]"
                } placeholder:text-muted-foreground`}
                onChange={(e: { value?: string; text?: string }) => {
                  searchTerm.set(String(e.value ?? e.text ?? ""));
                  page.set(1);
                }}
              />
              <If when={Boolean(searchTerm().trim())}>
                <Button
                  testID="merchant-search-clear"
                  class={`${touchControlHeight("h-8")} px-2 rounded-[6px] border border-border bg-background hover:bg-accent items-center justify-center shrink-0`}
                  onPress={() => {
                    searchTerm.set("");
                    page.set(1);
                  }}
                >
                  <Text class="text-[11px] text-muted-foreground whitespace-nowrap">
                    {t("settings.merchants.clearSearch")}
                  </Text>
                </Button>
              </If>
            </View>
            <View class="flex-row flex-wrap items-center gap-2 min-w-0">
              <Button
                testID="merchant-show-deleted"
                class={`${touchControlHeight("h-8")} px-2.5 rounded-[6px] border flex-row items-center justify-center gap-1 ${
                  showDeleted() ? "border-primary/50 bg-primary/12" : "border-border bg-background"
                }`}
                onPress={() => {
                  showDeleted.set(!showDeleted());
                  page.set(1);
                }}
              >
                <Text
                  class={`text-[12px] whitespace-nowrap ${
                    showDeleted() ? "text-primary font-medium" : "text-foreground"
                  }`}
                >
                  {t("settings.merchants.showDeleted")}
                </Text>
                <If when={showShortcutHints()}>
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">d</Text>
                </If>
              </Button>
              <Button
                testID="merchant-only-zero"
                class={`${touchControlHeight("h-8")} px-2.5 rounded-[6px] border flex-row items-center justify-center gap-1 ${
                  onlyZero() ? "border-primary/50 bg-primary/12" : "border-border bg-background"
                }`}
                onPress={() => {
                  onlyZero.set(!onlyZero());
                  page.set(1);
                }}
              >
                <Text
                  class={`text-[12px] whitespace-nowrap ${
                    onlyZero() ? "text-primary font-medium" : "text-foreground"
                  }`}
                >
                  {t("settings.merchants.onlyZeroTransactions")}
                </Text>
                <If when={showShortcutHints()}>
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">z</Text>
                </If>
              </Button>
              <If when={isMobileTier()}>
                <Button
                  testID="merchant-sort-toggle"
                  class={`${touchControlHeight("h-8")} px-2.5 rounded-[6px] border border-border bg-background active:bg-accent flex-row items-center justify-center gap-1`}
                  onPress={cycleSort}
                >
                  <Text class="text-[12px] text-foreground whitespace-nowrap">
                    {sortMode() === "countDesc"
                      ? t("settings.merchants.sort.countDesc")
                      : sortMode() === "countAsc"
                        ? t("settings.merchants.sort.countAsc")
                        : t("settings.merchants.sort.name")}
                  </Text>
                </Button>
              </If>
            </View>
          </View>
          <View
            class={
              isMobileTier()
                ? "w-full min-w-0 flex-row items-center justify-between gap-2"
                : "flex-row items-center gap-3 shrink-0"
            }
          >
            <View class="flex-row items-center gap-2">
              <Text testID="merchant-total" class="text-[12px] text-muted-foreground tabular-nums">
                {t("settings.merchants.total", { n: allFilteredRows().length })}
              </Text>
              <If when={countsLoaded() && zeroCount() > 0}>
                <View testID="merchant-zero-badge" class="rounded-[4px] bg-muted px-1.5 py-0.5">
                  <Text class="text-[10px] text-muted-foreground tabular-nums whitespace-nowrap">
                    {t("settings.merchants.zeroCountBadge", { n: zeroCount() })}
                  </Text>
                </View>
              </If>
            </View>
            <Button
              testID="merchant-add-open"
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] bg-primary flex-row items-center justify-center gap-1.5 shrink-0`}
              onPress={() => {
                addDialogOpen.set(true);
              }}
            >
              <ActionIcon name="plus" tone="onPrimary" size={13} />
              <View class="flex-row items-baseline gap-1">
                <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                  {t("settings.merchants.form.add")}
                </Text>
                <If when={showShortcutHints()}>
                  <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">n</Text>
                </If>
              </View>
            </Button>
          </View>
        </View>

        <If when={countsError() !== null}>
          <View
            testID="merchant-counts-error"
            class="px-3.5 py-2 border-b border-destructive/30 bg-destructive/10 flex-row flex-wrap items-center justify-between gap-2"
          >
            <Text class="text-[12px] text-destructive flex-1 min-w-[140px]">
              {t("settings.merchants.countsLoadFailed")}：{countsError()}
            </Text>
            <Button
              testID="merchant-counts-retry"
              class="h-7 px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center shrink-0"
              onPress={() => {
                void loadCounts();
              }}
            >
              <Text class="text-[11px] text-foreground">{t("common.retry")}</Text>
            </Button>
          </View>
        </If>

        <If
          when={isMobileTier()}
          else={
            <View class="flex-1 min-h-[260px]">
              <ScrollableDataTable
                testID="merchant-data-table"
                columns={columns}
                data={tableRows()}
                sort={tableSort()}
                onSortChange={handleSortChange}
                rowHeight={36}
                headerHeight={32}
                stripe
                class="h-full w-full"
                classes={{
                  header: "bg-muted/60 border-b border-border/80",
                  headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                  row: "border-b border-border/40",
                  rowOdd: "bg-muted/25",
                  rowHover: "bg-accent/50",
                  cell: "text-[12px] text-foreground px-2.5",
                }}
                empty={
                  <View class="py-12 items-center justify-center">
                    <Text class="text-[12px] text-muted-foreground">
                      {hasActiveFilter()
                        ? t("settings.merchants.emptyFiltered")
                        : t("settings.merchants.empty")}
                    </Text>
                  </View>
                }
              />
            </View>
          }
        >
          <Scroll class="flex-1 min-h-0">
            <If
              when={pageRows().length > 0}
              else={
                <View class="py-12 items-center justify-center">
                  <Text class="text-[12px] text-muted-foreground">
                    {hasActiveFilter()
                      ? t("settings.merchants.emptyFiltered")
                      : t("settings.merchants.empty")}
                  </Text>
                </View>
              }
            >
              <View testID="merchant-mobile-list" class="px-3">
                <Each of={pageRows()} key={(m) => m.id}>
                  {(m) => (
                    <Button
                      testID={`merchant-mobile-row-${m().id}`}
                      class="w-full min-h-12 py-1 px-0.5 border-b border-border/50 flex-row items-center justify-between gap-2 active:bg-accent/50"
                      onPress={() => {
                        actionMerchant.set(m());
                      }}
                    >
                      <View class="flex-row items-center gap-1.5 flex-1 min-w-0">
                        <Text
                          class={`text-[13px] truncate ${
                            m().is_deleted ? "text-muted-foreground" : "text-foreground"
                          }`}
                        >
                          {m().name}
                        </Text>
                        <If when={m().is_deleted}>
                          <View class="rounded-[4px] bg-muted px-1.5 py-0.5 shrink-0">
                            <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                              {t("settings.merchants.deletedTag")}
                            </Text>
                          </View>
                        </If>
                      </View>
                      <Text
                        class={`text-[12px] tabular-nums shrink-0 ${
                          m().transactionCount === null || m().transactionCount === 0
                            ? "text-muted-foreground"
                            : "text-primary"
                        }`}
                      >
                        {m().transactionCount === null ? "—" : formatCount(m().transactionCount!)}
                      </Text>
                    </Button>
                  )}
                </Each>
              </View>
            </If>
          </Scroll>
        </If>

        <If when={totalPages() > 1 || !isMobileTier()}>
          <View class="px-3.5 py-2 border-t border-border/70 flex-row items-center justify-between gap-2 bg-background/50">
            <If when={totalPages() > 1} else={<View />}>
              <View class="flex-row items-center gap-2">
                <Button
                  disabled={clampedPage() <= 1}
                  class="h-7 px-2.5 rounded-[6px] border border-border bg-card disabled:opacity-40 items-center justify-center"
                  onPress={() => {
                    page.set(Math.max(1, clampedPage() - 1));
                  }}
                >
                  <Text class="text-[11px] text-foreground">{t("common.prev")}</Text>
                </Button>
                <Text
                  testID="merchant-page-indicator"
                  class="text-[11px] text-muted-foreground tabular-nums"
                >
                  {clampedPage()} / {totalPages()}
                </Text>
                <Button
                  disabled={clampedPage() >= totalPages()}
                  class="h-7 px-2.5 rounded-[6px] border border-border bg-card disabled:opacity-40 items-center justify-center"
                  onPress={() => {
                    page.set(Math.min(totalPages(), clampedPage() + 1));
                  }}
                >
                  <Text class="text-[11px] text-foreground">{t("common.next")}</Text>
                </Button>
              </View>
            </If>
            <If when={!isMobileTier()}>
              <Text class="text-[11px] text-muted-foreground">
                {t("settings.merchants.editModal.renameHint")}
              </Text>
            </If>
          </View>
        </If>
      </View>

      <AppDialog
        name="merchant-add"
        testID="merchant-add-dialog"
        open={() => addDialogOpen()}
        onOpenChange={(next) => {
          if (!next) closeAddDialog();
        }}
      >
        <ModalCard testID="merchant-add-dialog-card" width={400} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("settings.merchants.form.add")}
          </Text>
          <Field label={t("settings.merchants.form.name")} required>
            <Input
              testID="merchant-add-name"
              value={newName()}
              placeholder={t("settings.merchants.form.namePlaceholder")}
              class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
              onChange={(e: { value?: string; text?: string }) => {
                newName.set(String(e.value ?? e.text ?? ""));
              }}
              onSubmit={() => {
                void addMerchant();
              }}
            />
          </Field>
          <If when={addIsDuplicate()}>
            <Text testID="merchant-add-duplicate-hint" class="text-[11px] text-warning -mt-1.5">
              {t("settings.merchants.duplicateHint")}
            </Text>
          </If>
          <View class="flex-row items-center justify-end gap-2 pt-1">
            <Button
              disabled={adding()}
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center`}
              onPress={closeAddDialog}
            >
              <Text class="text-[12px] text-secondary-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              testID="merchant-add-submit"
              disabled={adding()}
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary flex-row items-center justify-center gap-1.5 disabled:opacity-50`}
              onPress={() => {
                void addMerchant();
              }}
            >
              <ActionIcon name="plus" tone="onPrimary" size={13} />
              <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                {t("settings.merchants.form.add")}
              </Text>
              <If when={showShortcutHints() && !adding()}>
                <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">
                  {submitHint()}
                </Text>
              </If>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>

      <AppDialog
        name="merchant-row-actions"
        testID="merchant-row-actions-dialog"
        open={() => actionMerchant() !== null}
        onOpenChange={(next) => {
          if (!next) actionMerchant.set(null);
        }}
      >
        <ModalCard testID="merchant-row-actions-card" width={360} contentClass="p-4 gap-3">
          <If when={actionMerchant() !== null}>
            <View class="gap-1">
              <Text class="text-[15px] font-semibold text-card-foreground truncate">
                {actionMerchant()!.name}
              </Text>
              <Text class="text-[12px] text-muted-foreground tabular-nums">
                {`${t("settings.merchants.columns.transactionCount")}：${
                  actionMerchant()!.transactionCount === null
                    ? "—"
                    : formatCount(actionMerchant()!.transactionCount!)
                }`}
              </Text>
            </View>
            <View class="gap-1.5 pt-1 border-t border-border/60">
              <Button
                testID={`merchant-count-link-${actionMerchant()!.id}`}
                disabled={actionMerchant()!.transactionCount === null}
                class="min-h-12 py-1 w-full px-3 rounded-[8px] border border-border bg-card active:bg-accent disabled:opacity-45 items-center justify-center"
                onPress={() => {
                  const row = actionMerchant()!;
                  actionMerchant.set(null);
                  drilldownMerchant(row);
                }}
              >
                <Text class="text-[13px] font-medium text-primary">
                  {t("settings.merchants.columns.transactionCount")}
                </Text>
              </Button>
              <If when={!actionMerchant()!.is_deleted}>
                <Button
                  testID={`merchant-edit-btn-${actionMerchant()!.id}`}
                  class="min-h-12 py-1 w-full px-3 rounded-[8px] border border-border bg-card active:bg-accent items-center justify-center"
                  onPress={() => {
                    const row = actionMerchant()!;
                    actionMerchant.set(null);
                    editing.set(row);
                  }}
                >
                  <Text class="text-[13px] text-foreground">
                    {t("settings.merchants.rowActions.edit")}
                  </Text>
                </Button>
                <Button
                  testID={`merchant-delete-btn-${actionMerchant()!.id}`}
                  class="min-h-12 py-1 w-full px-3 rounded-[8px] border border-destructive/30 bg-destructive/10 active:bg-destructive/15 items-center justify-center"
                  onPress={() => {
                    const row = actionMerchant()!;
                    actionMerchant.set(null);
                    deleting.set(row);
                  }}
                >
                  <Text class="text-[13px] font-medium text-destructive">
                    {t("settings.merchants.rowActions.delete")}
                  </Text>
                </Button>
              </If>
              <Button
                class="min-h-12 py-1 w-full px-3 rounded-[8px] bg-secondary active:bg-accent items-center justify-center"
                onPress={() => actionMerchant.set(null)}
              >
                <Text class="text-[13px] text-secondary-foreground">{t("common.cancel")}</Text>
              </Button>
            </View>
          </If>
        </ModalCard>
      </AppDialog>

      <MerchantEditDialog
        open={() => editing() !== null}
        merchant={editing}
        onClose={() => {
          editing.set(null);
        }}
      />

      <AppDialog
        name="merchant-delete-confirm"
        testID="merchant-delete-dialog"
        open={() => deleting() !== null}
        onOpenChange={(next) => {
          if (!next && !deletingBusy()) deleting.set(null);
        }}
      >
        <ModalCard testID="merchant-delete-dialog-card" width={380} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("settings.merchants.rowActions.delete")}
          </Text>
          <Text class="text-[13px] text-foreground">
            {deleting()?.transactionCount != null && deleting()!.transactionCount! > 0
              ? t("settings.merchants.deleteConfirmWithCount", {
                  n: formatCount(deleting()!.transactionCount!),
                })
              : t("settings.merchants.deleteConfirm")}
            （{deleting()?.name ?? ""}）
          </Text>
          <View class="flex-row items-center justify-end gap-2 pt-1">
            <Button
              disabled={deletingBusy()}
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
              onPress={() => {
                deleting.set(null);
              }}
            >
              <Text class="text-[12px] text-secondary-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              testID="merchant-delete-confirm-btn"
              disabled={deletingBusy()}
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-destructive items-center justify-center disabled:opacity-50`}
              onPress={() => {
                void confirmDelete();
              }}
            >
              <Text class="text-[12px] font-medium text-destructive-foreground">
                {t("settings.merchants.rowActions.delete")}
              </Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>
    </View>
  );
}
