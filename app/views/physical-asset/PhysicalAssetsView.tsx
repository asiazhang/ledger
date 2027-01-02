import {
  Canvas,
  cleanup,
  computed,
  effect,
  keymap,
  platform,
  Scroll,
  signal,
  Text,
  View,
  windowSize,
  type CanvasRenderingContext2D,
  type InputRef,
} from "nsh";
import { Button, Input } from "nsh/base";
import { t } from "nsh/i18n";
import { LedgerPhysicalAsset } from "../../api";
import {
  ActionIcon,
  AppDialog,
  Field,
  ModalCard,
  MoneyInput,
  SingleSelect,
  matchLabel,
  withAlpha,
} from "../../components";
import { formatAmount, formatCount } from "../../money";
import { hasOpenOverlay } from "../../overlayRegistry";
import { todayIsoDate } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import {
  baseCurrency,
  currencies,
  currencyByCode,
  subscribeLedgerChanged,
} from "../../state/referenceStore";
import { isMobileTier, showShortcutHints, touchControlHeight } from "../../state/responsive";
import { themeToken } from "../../theme";
import {
  onEscapeShortcut,
  onGuideShortcut,
  onItemStatusShortcut,
  onSearchFocusShortcut,
} from "../../state/shortcuts";
import { toastSuccess, toastWarning } from "../../state/toast";
import type { PhysicalAsset, PhysicalAssetList, PhysicalAssetValuationPoint } from "../../types";
import { dayDiffIso } from "../policy/policyHelpers";
import { PhysicalAssetGuideModal } from "./PhysicalAssetGuideModal";

const STALE_VALUATION_DAYS = 90;

const ALLOCATION_COLORS = [
  "bg-primary",
  "bg-info",
  "bg-success",
  "bg-chart-3",
  "bg-warning",
] as const;

const inputCls =
  "h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground";

const STATUS_SHORTCUT_HINT: Record<"all" | "holding" | "disposed", string> = {
  all: "a",
  holding: "u",
  disposed: "d",
};

function valuationAgeInfo(
  asset: PhysicalAsset,
  today: string,
): { diff: number | null; ageText: string; stale: boolean; barClass: string; ratio: number } {
  const diff = asset.current_valuation_date
    ? dayDiffIso(today, asset.current_valuation_date)
    : null;
  const ageText =
    diff !== null && diff >= 0
      ? diff === 0
        ? t("physicalAssets.valuationAge.today")
        : t("physicalAssets.valuationAge.daysAgo", { n: formatCount(diff) })
      : "";
  const stale = asset.status === "holding" && diff !== null && diff >= STALE_VALUATION_DAYS;
  const safeDiff = diff !== null && diff > 0 ? diff : 0;
  const ratio = Math.min(1, Math.max(0.04, safeDiff / STALE_VALUATION_DAYS));
  const barClass = stale ? "bg-warning" : "bg-foreground/20";
  return { diff, ageText, stale, barClass, ratio };
}

function chunkAssets(list: readonly PhysicalAsset[], cols: number): PhysicalAsset[][] {
  const rows: PhysicalAsset[][] = [];
  for (let i = 0; i < list.length; i += cols) {
    rows.push(list.slice(i, i + cols));
  }
  return rows;
}

function sameCurrencyHistory(asset: PhysicalAsset): PhysicalAssetValuationPoint[] {
  const history = asset.valuation_history ?? [];
  if (history.length < 2) return [];
  const filtered = history.filter((p) => p.currency_code === asset.current_valuation_currency_code);
  return filtered.length >= 2 ? filtered : [];
}

function drawValuationSparkline(
  cx: CanvasRenderingContext2D,
  w: number,
  h: number,
  points: readonly PhysicalAssetValuationPoint[],
): void {
  if (w <= 0 || h <= 0 || points.length < 2) return;
  cx.clearRect(0, 0, w, h);

  const first = points[0].amount_cents;
  const last = points[points.length - 1].amount_cents;
  const stroke = last >= first ? themeToken("success") : themeToken("muted-foreground");
  const card = themeToken("card");

  const padX = 3;
  const padY = 5;
  const usableW = Math.max(10, w - padX * 2);
  const usableH = Math.max(6, h - padY * 2);

  let minV = points[0].amount_cents;
  let maxV = points[0].amount_cents;
  for (const p of points) {
    if (p.amount_cents < minV) minV = p.amount_cents;
    if (p.amount_cents > maxV) maxV = p.amount_cents;
  }
  const spanV = maxV - minV;

  const times = points.map((p) => Date.parse(`${p.valuation_date}T00:00:00Z`));
  const validTimes = times.every((t) => Number.isFinite(t));
  const minT = validTimes ? times[0] : 0;
  const spanT = validTimes ? times[times.length - 1] - minT : 0;

  const coords = points.map((p, i) => {
    const u = spanT > 0 ? (times[i] - minT) / spanT : i / Math.max(1, points.length - 1);
    const v = spanV > 0 ? (p.amount_cents - minV) / spanV : 0.5;
    return {
      x: padX + u * usableW,
      y: padY + (1 - v) * usableH,
    };
  });

  const baseY = h - 1;
  cx.beginPath();
  cx.moveTo(coords[0].x, baseY);
  for (const c of coords) {
    cx.lineTo(c.x, c.y);
  }
  cx.lineTo(coords[coords.length - 1].x, baseY);
  cx.closePath();
  cx.fillStyle = withAlpha(stroke, 0.12);
  cx.fill();

  cx.beginPath();
  cx.moveTo(coords[0].x, coords[0].y);
  for (let i = 1; i < coords.length; i++) {
    cx.lineTo(coords[i].x, coords[i].y);
  }
  cx.strokeStyle = stroke;
  cx.lineWidth = 1.75;
  cx.lineCap = "round";
  cx.lineJoin = "round";
  cx.stroke();

  const end = coords[coords.length - 1];
  cx.beginPath();
  cx.arc(end.x, end.y, 4, 0, Math.PI * 2);
  cx.fillStyle = card;
  cx.fill();
  cx.beginPath();
  cx.arc(end.x, end.y, 2.5, 0, Math.PI * 2);
  cx.fillStyle = stroke;
  cx.fill();
}

export function PhysicalAssetsView() {
  const data = signal<PhysicalAssetList | null>(null);
  const statusFilter = signal<"all" | "holding" | "disposed">("all");
  const searchQuery = signal("");
  const loading = signal(false);
  const loadError = signal<string | null>(null);

  const formOpen = signal(false);
  const guideOpen = signal(false);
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
  let searchInputRef: InputRef | undefined;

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
  const setStatusFilterAndReload = (next: "all" | "holding" | "disposed") => {
    if (statusFilter() === next) return;
    statusFilter.set(next);
    void load();
  };
  const offSearchFocus = onSearchFocusShortcut(() => {
    searchInputRef?.focus();
  });
  const offStatusShortcut = onItemStatusShortcut((next) => {
    if (next === "in_use") setStatusFilterAndReload("holding");
    else if (next === "disposed") setStatusFilterAndReload("disposed");
    else setStatusFilterAndReload("all");
  });
  const offEscape = onEscapeShortcut(() => {
    if (searchQuery().length > 0) {
      searchQuery.set("");
    }
    searchInputRef?.blur();
  });
  const unbindLocalKeys = platform.desktop
    ? keymap.bind(
        {
          n: () => {
            if (hasOpenOverlay()) return;
            editing.set(null);
            formOpen.set(true);
          },
        },
        { when: "notEditing" },
      )
    : undefined;
  const offGuide = onGuideShortcut(() => {
    guideOpen.set(true);
  });
  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
    offSearchFocus();
    offStatusShortcut();
    offEscape();
    offGuide();
    unbindLocalKeys?.();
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

  const staleCount = computed(() => {
    const today = todayIsoDate();
    return (data()?.assets ?? []).filter((a) => valuationAgeInfo(a, today).stale).length;
  });

  const allocationItems = computed(() => {
    const list = data();
    if (!list || list.holding_total_native_cents <= 0) return [];
    const holding = list.assets
      .filter((a) => a.status === "holding" && (a.current_valuation_native_cents ?? 0) > 0)
      .sort(
        (a, b) => (b.current_valuation_native_cents ?? 0) - (a.current_valuation_native_cents ?? 0),
      );
    if (holding.length < 2) return [];
    return holding.map((a, idx) => {
      const value = a.current_valuation_native_cents ?? 0;
      const pct = Math.round((value / list.holding_total_native_cents) * 100);
      return {
        id: a.id,
        name: a.name,
        pct,
        widthPct: Math.max(2, (value / list.holding_total_native_cents) * 100),
        colorClass: ALLOCATION_COLORS[idx % ALLOCATION_COLORS.length],
      };
    });
  });

  const filteredAssets = computed(() => {
    const q = searchQuery().trim();
    return (data()?.assets ?? []).filter((a) => !q || matchLabel(q, a.name));
  });

  const gridCols = computed(() => {
    const w = windowSize().width;
    if (w < 840) return 1;
    if (w < 1180) return 2;
    return 3;
  });

  const gridRows = computed(() => chunkAssets(filteredAssets(), gridCols()));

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
    const amt = valAmount();
    if (amt === null) {
      toastWarning(t("physicalAssets.valuation.msg.amountRequired"));
      return;
    }
    if (amt <= 0) {
      toastWarning(t("physicalAssets.valuation.msg.amountInvalid"));
      return;
    }
    saving.set(true);
    try {
      await LedgerPhysicalAsset.updatePhysicalAssetValuation(target.id, {
        amount_cents: amt,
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
      toastSuccess(
        target.status === "disposed"
          ? t("physicalAssets.msg.disposeUpdated")
          : t("physicalAssets.msg.disposed"),
      );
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

  const valPreview = computed(() => {
    const target = valTarget();
    const amt = valAmount();
    if (!target || amt === null || amt <= 0) return null;
    const sameCurrency = valCurrency() === target.current_valuation_currency_code;
    const delta = sameCurrency ? amt - target.current_valuation_cents : null;
    const cur = currencyByCode(valCurrency());
    return {
      beforeText: formatAmount(
        target.current_valuation_cents,
        currencyByCode(target.current_valuation_currency_code),
      ),
      afterText: formatAmount(amt, cur),
      delta,
      deltaText: delta !== null ? `${delta > 0 ? "+" : ""}${formatAmount(delta, cur)}` : null,
    };
  });

  const renderAssetCard = (asset: PhysicalAsset) => {
    const today = todayIsoDate();
    const isHolding = asset.status === "holding";
    const age = valuationAgeInfo(asset, today);
    const nativeCur = currencyByCode(asset.native_currency);
    const valCur = currencyByCode(asset.current_valuation_currency_code);
    const diffCurrency = asset.current_valuation_currency_code !== asset.native_currency;
    const canComparePurchase =
      !diffCurrency &&
      asset.purchase_price_cents !== null &&
      asset.purchase_price_cents > 0 &&
      asset.purchase_currency_code === asset.current_valuation_currency_code;
    const deltaCents = canComparePurchase
      ? asset.current_valuation_cents - (asset.purchase_price_cents ?? 0)
      : null;

    const totalHolding = data()?.holding_total_native_cents ?? 0;
    const shareRatio =
      isHolding && totalHolding > 0 && (asset.current_valuation_native_cents ?? 0) > 0
        ? Math.min(1, (asset.current_valuation_native_cents ?? 0) / totalHolding)
        : null;
    const sharePct = shareRatio !== null ? Math.round(shareRatio * 100) : null;
    const trendPoints = sameCurrencyHistory(asset);

    const purchaseParts: string[] = [];
    if (asset.purchase_date) {
      purchaseParts.push(t("physicalAssets.row.purchasedOn", { date: asset.purchase_date }));
    }
    if (asset.purchase_price_cents !== null) {
      const pCur = currencyByCode(asset.purchase_currency_code ?? asset.native_currency);
      purchaseParts.push(
        t("physicalAssets.row.purchasedMeta", {
          amount: formatAmount(asset.purchase_price_cents, pCur),
        }),
      );
    }
    const metaText = purchaseParts.join(" · ");

    const disposalPriceText =
      asset.disposal_price_cents === null
        ? t("physicalAssets.row.disposalNoPrice")
        : asset.disposal_price_cents === 0
          ? t("physicalAssets.row.disposalZero")
          : t("physicalAssets.row.disposalPrice", {
              amount: formatAmount(
                asset.disposal_price_cents,
                currencyByCode(asset.disposal_currency_code ?? asset.native_currency),
              ),
            });

    return (
      <View
        testID={`physical-asset-card-${asset.id}`}
        class="flex-1 min-w-0 rounded-[12px] border border-border bg-card p-5 gap-4"
      >
        <View class="flex-row items-start justify-between gap-3">
          <View testID={`physical-asset-name-${asset.id}`} class="flex-1 min-w-0 gap-1">
            <Text class="text-[15px] font-semibold text-foreground truncate">{asset.name}</Text>
            <If when={metaText.length > 0}>
              <Text class="text-[11px] text-muted-foreground tabular-nums truncate">
                {metaText}
              </Text>
            </If>
          </View>
          <View
            testID={`physical-asset-status-${asset.id}`}
            class={`flex-row items-center gap-1.5 rounded-full px-2 h-5 shrink-0 ${
              isHolding ? "bg-muted/70" : "bg-muted/40"
            }`}
          >
            <View
              class={`w-1.5 h-1.5 rounded-full ${
                isHolding ? "bg-success" : "bg-muted-foreground/50"
              }`}
            />
            <Text
              class={`text-[11px] whitespace-nowrap ${
                isHolding ? "text-foreground" : "text-muted-foreground"
              }`}
            >
              {t(`physicalAssets.status.${asset.status}`)}
            </Text>
          </View>
        </View>

        <View testID={`physical-asset-valuation-${asset.id}`} class="gap-1">
          <View class="flex-row items-baseline justify-between gap-2">
            <Text
              class={`text-[24px] font-semibold tabular-nums whitespace-nowrap ${
                isHolding ? "text-foreground" : "text-muted-foreground"
              }`}
            >
              {asset.current_valuation_native_cents !== null
                ? formatAmount(asset.current_valuation_native_cents, nativeCur)
                : "—"}
            </Text>
            <If when={sharePct !== null}>
              <Text class="text-[12px] text-muted-foreground tabular-nums whitespace-nowrap">
                {t("physicalAssets.row.shareOfHolding", { pct: String(sharePct) })}
              </Text>
            </If>
          </View>
          <If
            when={diffCurrency}
            else={
              <If when={deltaCents !== null}>
                <Text
                  class={`text-[12px] tabular-nums whitespace-nowrap ${
                    (deltaCents ?? 0) >= 0 ? "text-success" : "text-muted-foreground"
                  }`}
                >
                  {t("physicalAssets.row.vsPurchase", {
                    delta: `${(deltaCents ?? 0) > 0 ? "+" : ""}${formatAmount(
                      deltaCents ?? 0,
                      valCur,
                    )}`,
                  })}
                </Text>
              </If>
            }
          >
            <Text class="text-[12px] text-muted-foreground tabular-nums whitespace-nowrap">
              {t("physicalAssets.row.nativeOriginal", {
                amount: formatAmount(asset.current_valuation_cents, valCur),
              })}
            </Text>
          </If>
          <If when={trendPoints.length >= 2}>
            <View testID={`physical-asset-trend-${asset.id}`} class="pt-2 gap-1">
              <View class="h-[34px] w-full">
                <Canvas
                  class="w-full h-full"
                  draw={(cx, size) => {
                    drawValuationSparkline(cx, size.width, size.height, trendPoints);
                  }}
                />
              </View>
              <Text class="text-[10px] text-muted-foreground tabular-nums whitespace-nowrap">
                {t("physicalAssets.row.valuationTrendMeta", {
                  from: trendPoints[0].valuation_date,
                  to: trendPoints[trendPoints.length - 1].valuation_date,
                  n: formatCount(trendPoints.length),
                })}
              </Text>
            </View>
          </If>
        </View>

        <If
          when={isHolding}
          else={
            <View testID={`physical-asset-disposal-${asset.id}`} class="gap-1">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[12px] text-foreground tabular-nums">
                  {asset.disposal_date ?? "—"}
                </Text>
                <Text class="text-[11px] text-muted-foreground tabular-nums">
                  {disposalPriceText}
                </Text>
              </View>
              <Text
                testID={`physical-asset-val-date-${asset.id}`}
                class="text-[11px] text-muted-foreground tabular-nums"
              >
                {t("physicalAssets.columns.valuationDate")}: {asset.current_valuation_date || "—"}
              </Text>
            </View>
          }
        >
          <View testID={`physical-asset-val-date-${asset.id}`} class="gap-1.5">
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-[11px] text-muted-foreground tabular-nums">
                {t("physicalAssets.columns.valuationDate")} {asset.current_valuation_date || "—"}
              </Text>
              <If when={age.ageText.length > 0}>
                <Text
                  class={`text-[11px] tabular-nums whitespace-nowrap ${
                    age.stale ? "text-warning font-medium" : "text-muted-foreground"
                  }`}
                >
                  {age.stale
                    ? t("physicalAssets.row.staleHint", { age: age.ageText })
                    : age.ageText}
                </Text>
              </If>
            </View>
            <View
              testID={`physical-asset-freshness-bar-${asset.id}`}
              class="h-[2px] w-full rounded-full bg-muted overflow-hidden"
            >
              <View
                class={`h-full rounded-full ${age.barClass}`}
                style={{ width: `${Math.round(age.ratio * 100)}%` }}
              />
            </View>
          </View>
        </If>

        <View class="border-t border-border/50 pt-3 flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row flex-wrap items-center gap-1.5">
            <If when={isHolding}>
              <Button
                testID="physical-asset-update-valuation"
                class={`${touchControlHeight("h-7")} px-2.5 rounded-[6px] border border-border bg-background hover:bg-accent items-center justify-center`}
                onPress={() => valTarget.set(asset)}
              >
                <Text class="text-[12px] font-medium text-foreground whitespace-nowrap">
                  {t("physicalAssets.actions.updateValuation")}
                </Text>
              </Button>
            </If>
            <Button
              class={`${touchControlHeight("h-7")} px-2 rounded-[6px] hover:bg-accent items-center justify-center`}
              onPress={() => {
                editing.set(asset);
                formOpen.set(true);
              }}
            >
              <Text class="text-[12px] text-muted-foreground hover:text-foreground whitespace-nowrap">
                {t("physicalAssets.actions.edit")}
              </Text>
            </Button>
            <Button
              testID={`physical-asset-dispose-${asset.id}`}
              class={`${touchControlHeight("h-7")} px-2 rounded-[6px] hover:bg-accent items-center justify-center`}
              onPress={() => disposeTarget.set(asset)}
            >
              <Text class="text-[12px] text-muted-foreground hover:text-foreground whitespace-nowrap">
                {asset.status === "disposed"
                  ? t("physicalAssets.actions.disposeInfo")
                  : t("physicalAssets.actions.dispose")}
              </Text>
            </Button>
          </View>
          <Button
            class={`${touchControlHeight("h-7")} px-2 rounded-[6px] hover:bg-destructive/10 items-center justify-center`}
            onPress={() => deleteTarget.set(asset)}
          >
            <Text class="text-[12px] text-muted-foreground hover:text-destructive whitespace-nowrap">
              {t("physicalAssets.actions.delete")}
            </Text>
          </Button>
        </View>
      </View>
    );
  };

  const renderStatusFilterGroup = () => (
    <View class="shrink-0 h-8 flex-row items-center rounded-[6px] border border-border/80 bg-background p-0.5">
      <Each of={["all", "holding", "disposed"] as const} key={(s) => s}>
        {(s) => {
          const active = () => statusFilter() === s();
          const hintKey = () => STATUS_SHORTCUT_HINT[s()];
          return (
            <Button
              testID={`physical-assets-status-${s()}`}
              class={`rounded-[4px] px-2 h-[26px] flex-row items-center justify-center gap-1 ${
                active() ? "bg-primary/15" : "hover:bg-accent"
              }`}
              onPress={() => setStatusFilterAndReload(s())}
            >
              <Text
                class={`text-[11px] whitespace-nowrap ${
                  active() ? "text-primary font-medium" : "text-foreground"
                }`}
              >
                {t(`physicalAssets.status.${s()}`)}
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
  );

  const renderHoldingTotal = () => (
    <View class="flex-row items-baseline gap-2 shrink-0">
      <Text class="text-[12px] text-muted-foreground whitespace-nowrap">
        {t("physicalAssets.holdingTotal")}
      </Text>
      <Text
        testID="physical-asset-holding-total"
        class="text-[15px] font-semibold text-foreground tabular-nums whitespace-nowrap"
      >
        {data()
          ? formatAmount(
              data()!.holding_total_native_cents,
              currencyByCode(data()!.native_currency),
            )
          : "—"}
      </Text>
      <If when={staleCount() > 0}>
        <Text
          testID="physical-asset-stale-summary"
          class="text-[11px] text-warning tabular-nums whitespace-nowrap"
        >
          {t("physicalAssets.staleCountHint", { n: formatCount(staleCount()) })}
        </Text>
      </If>
    </View>
  );

  const renderToolbarActions = () => (
    <View class="flex-row items-center gap-2 shrink-0">
      <Button
        testID="physical-asset-guide-btn"
        class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5"
        onPress={() => guideOpen.set(true)}
      >
        <ActionIcon name="help" tone="muted" size={13} />
        <Text class="text-[12px] text-foreground whitespace-nowrap">
          {t("physicalAssets.guide.button")}
        </Text>
      </Button>
      <Button
        testID="physical-asset-new"
        class="h-8 px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 flex-row items-center justify-center gap-1 shrink-0"
        onPress={() => {
          editing.set(null);
          formOpen.set(true);
        }}
      >
        <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
          {t("physicalAssets.newButton")}
        </Text>
        <If when={showShortcutHints()}>
          <Text class="text-[10px] text-primary-foreground/75">n</Text>
        </If>
      </Button>
    </View>
  );

  const emptyMessage = () => {
    if (searchQuery().trim().length > 0) return t("physicalAssets.emptySearchGuide");
    if (statusFilter() === "disposed") return t("physicalAssets.emptyDisposedGuide");
    return t("physicalAssets.emptyGuide");
  };

  return (
    <View testID="physical-assets-view" class="flex-1 min-h-0 gap-3 pb-4">
      <View class="rounded-[12px] border border-border bg-card p-3">
        <If
          when={!isMobileTier()}
          else={
            <View class="gap-2">
              <View class="flex-row flex-wrap items-center justify-between gap-2">
                {renderHoldingTotal()}
                {renderToolbarActions()}
              </View>
              <View class="flex-row flex-wrap items-center gap-2">
                <View class="flex-1 min-w-[160px]">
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
                {renderStatusFilterGroup()}
              </View>
            </View>
          }
        >
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <View class="flex-1 min-w-0 flex-row flex-wrap items-center content-center gap-2.5">
              {renderHoldingTotal()}
              <View class="w-[1px] h-4 bg-border shrink-0" />
              <View class="w-[180px] shrink-0">
                <Input
                  ref={(el) => {
                    searchInputRef = el;
                  }}
                  testID="physical-assets-search"
                  value={searchQuery()}
                  class={inputCls}
                  onChange={(e: { value?: string; text?: string }) =>
                    searchQuery.set(String(e.value ?? e.text ?? ""))
                  }
                  placeholder={t("physicalAssets.searchPlaceholder")}
                />
              </View>
              {renderStatusFilterGroup()}
            </View>
            {renderToolbarActions()}
          </View>
        </If>
      </View>

      <If when={allocationItems().length >= 2}>
        <View
          testID="physical-asset-allocation-strip"
          class="flex-row flex-wrap items-center gap-x-4 gap-y-1.5 px-1"
        >
          <Text class="text-[11px] font-medium text-muted-foreground">
            {t("physicalAssets.row.allocationTitle")}
          </Text>
          <View class="w-[160px] h-1.5 rounded-full bg-muted overflow-hidden flex-row shrink-0">
            <Each of={allocationItems()} key={(it) => it.id}>
              {(it) => (
                <View class={`h-full ${it().colorClass}`} style={{ width: `${it().widthPct}%` }} />
              )}
            </Each>
          </View>
          <Each of={allocationItems()} key={(it) => it.id}>
            {(it) => (
              <View class="flex-row items-center gap-1.5">
                <View class={`w-1.5 h-1.5 rounded-full ${it().colorClass}`} />
                <Text class="text-[11px] text-foreground">{it().name}</Text>
                <Text class="text-[11px] text-muted-foreground tabular-nums">{it().pct}%</Text>
              </View>
            )}
          </Each>
        </View>
      </If>

      <If when={loadError() !== null}>
        <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-3">
          <Text class="text-[12px] text-warning">{loadError()}</Text>
        </View>
      </If>

      <If
        when={filteredAssets().length > 0}
        else={
          <View class="flex-1 min-h-[200px] rounded-[12px] border border-border bg-card py-10 px-4 items-center justify-center gap-3">
            <Text
              testID="physical-asset-empty-guide"
              class="text-[13px] text-muted-foreground text-center"
            >
              {emptyMessage()}
            </Text>
            <If
              when={searchQuery().trim().length > 0}
              else={
                <If when={!loading() && statusFilter() !== "disposed"}>
                  <Button
                    testID="physical-asset-empty-guide-btn"
                    class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5"
                    onPress={() => guideOpen.set(true)}
                  >
                    <ActionIcon name="help" tone="muted" size={13} />
                    <Text class="text-[12px] text-foreground">
                      {t("physicalAssets.guide.button")}
                    </Text>
                  </Button>
                </If>
              }
            >
              <Button
                testID="physical-assets-search-clear-btn"
                class="h-7 px-3 rounded-[6px] border border-border bg-background hover:bg-accent items-center justify-center"
                onPress={() => searchQuery.set("")}
              >
                <Text class="text-[12px] text-foreground">{t("physicalAssets.clearSearch")}</Text>
              </Button>
            </If>
          </View>
        }
      >
        <Scroll class="flex-1 min-h-0">
          <View class="gap-3 w-full">
            <Each of={gridRows()} key={(row) => row[0].id}>
              {(row) => (
                <View class="flex-row items-stretch gap-3 w-full">
                  {renderAssetCard(row()[0])}
                  <If when={gridCols() >= 2}>
                    <If when={row().length > 1} else={<View class="flex-1 min-w-0" />}>
                      {renderAssetCard(row()[1])}
                    </If>
                  </If>
                  <If when={gridCols() >= 3}>
                    <If when={row().length > 2} else={<View class="flex-1 min-w-0" />}>
                      {renderAssetCard(row()[2])}
                    </If>
                  </If>
                </View>
              )}
            </Each>
          </View>
        </Scroll>
      </If>

      <AppDialog
        name="physical-asset-form"
        testID="physical-asset-form-modal"
        open={formOpen}
        onOpenChange={(next) => formOpen.set(next)}
      >
        <ModalCard testID="physical-asset-form-modal-card" width={460}>
          <View class="shrink-0 px-5 py-3 border-b border-border flex-row items-center justify-between gap-2">
            <Text class="text-[15px] font-semibold text-card-foreground">
              {editing() ? t("physicalAssets.form.titleEdit") : t("physicalAssets.form.title")}
            </Text>
            <Button
              accessibilityLabel={t("common.close")}
              class={`${touchControlHeight("h-7")} w-7 rounded-[6px] items-center justify-center hover:bg-accent`}
              onPress={() => formOpen.set(false)}
            >
              <Text class="text-[15px] text-muted-foreground">×</Text>
            </Button>
          </View>
          <View class="p-5 gap-3">
            <Field label={t("physicalAssets.form.label.name")}>
              <Input
                testID="physical-asset-name-input"
                value={formName()}
                placeholder={t("physicalAssets.form.placeholder.name")}
                class={inputCls}
                onChange={(e: { value?: string; text?: string }) =>
                  formName.set(String(e.value ?? e.text ?? ""))
                }
                onSubmit={() => {
                  void saveForm();
                }}
              />
            </Field>
            <View class="flex-row gap-3">
              <View class="flex-1">
                <Field label={t("physicalAssets.form.label.purchaseDate")}>
                  <Input
                    value={formPurchaseDate()}
                    placeholder={t("physicalAssets.form.placeholder.purchaseDate")}
                    class={inputCls}
                    onChange={(e: { value?: string; text?: string }) =>
                      formPurchaseDate.set(String(e.value ?? e.text ?? ""))
                    }
                  />
                </Field>
              </View>
              <View class="w-[140px]">
                <Field label={t("physicalAssets.form.placeholder.currency")}>
                  <SingleSelect
                    name="asset-currency"
                    value={formCurrency}
                    items={currencyItems()}
                    onChange={(v) => formCurrency.set(v)}
                  />
                </Field>
              </View>
            </View>
            <Field label={t("physicalAssets.form.label.purchasePrice")}>
              <MoneyInput
                cents={formPurchasePrice}
                onCentsChange={(v) => formPurchasePrice.set(v)}
              />
            </Field>
            <Text class="text-[11px] text-muted-foreground leading-[15px]">
              {t("physicalAssets.form.purchaseHint")}
            </Text>
            <If when={editing() === null}>
              <View class="flex-row gap-3">
                <View class="flex-1">
                  <Field label={t("physicalAssets.form.label.valuation")}>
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
              <Text class="text-[11px] text-muted-foreground leading-[15px]">
                {t("physicalAssets.form.valuationHint")}
              </Text>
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
                <Text class="text-[12px] font-medium text-primary-foreground">
                  {t("common.save")}
                </Text>
              </Button>
            </View>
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
        <ModalCard testID="physical-asset-valuation-dialog-card" width={440}>
          <View class="shrink-0 px-5 py-3 border-b border-border flex-row items-center justify-between gap-2">
            <Text class="text-[15px] font-semibold text-card-foreground">
              {t("physicalAssets.valuation.title")}
            </Text>
            <Button
              accessibilityLabel={t("common.close")}
              class={`${touchControlHeight("h-7")} w-7 rounded-[6px] items-center justify-center hover:bg-accent`}
              onPress={() => valTarget.set(null)}
            >
              <Text class="text-[15px] text-muted-foreground">×</Text>
            </Button>
          </View>
          <View class="p-5 gap-3">
            <If when={valTarget() !== null}>
              <View class="rounded-[10px] border border-border/75 bg-muted/40 px-3 py-2 flex-row items-center justify-between gap-2">
                <Text class="text-[13px] font-semibold text-foreground truncate flex-1">
                  {valTarget()!.name}
                </Text>
                <Text class="text-[12px] text-muted-foreground tabular-nums shrink-0">
                  {valTarget()!.current_valuation_date}
                </Text>
              </View>
            </If>
            <Field label={t("physicalAssets.valuation.label.amount")}>
              <MoneyInput cents={valAmount} onCentsChange={(v) => valAmount.set(v)} />
            </Field>
            <View class="flex-row items-end gap-3">
              <View class="w-[140px]">
                <Field label={t("physicalAssets.form.placeholder.currency")}>
                  <SingleSelect
                    name="asset-val-currency"
                    value={valCurrency}
                    items={currencyItems()}
                    onChange={(v) => valCurrency.set(v)}
                  />
                </Field>
              </View>
              <View class="flex-1 min-w-0">
                <Field label={t("physicalAssets.valuation.label.date")}>
                  <View class="flex-row items-center gap-1.5">
                    <View class="flex-1 min-w-0">
                      <Input
                        value={valDate()}
                        placeholder={t("physicalAssets.valuation.placeholder.date")}
                        class={inputCls}
                        onChange={(e: { value?: string; text?: string }) =>
                          valDate.set(String(e.value ?? e.text ?? ""))
                        }
                        onSubmit={() => {
                          void saveValuation();
                        }}
                      />
                    </View>
                    <Button
                      class={`${touchControlHeight("h-8")} px-2 rounded-[6px] border border-border bg-background hover:bg-accent items-center justify-center shrink-0`}
                      onPress={() => valDate.set(todayIsoDate())}
                    >
                      <Text class="text-[11px] text-foreground whitespace-nowrap">
                        {t("physicalAssets.valuation.today")}
                      </Text>
                    </Button>
                  </View>
                </Field>
              </View>
            </View>
            <If when={valPreview() !== null}>
              <View
                testID="physical-asset-valuation-preview"
                class="rounded-[10px] border border-primary/30 bg-primary/8 px-3 py-2 gap-1"
              >
                <View class="flex-row items-center gap-2">
                  <View class="flex-1 min-w-0 rounded-[7px] bg-background/70 px-2.5 py-1.5 flex-row items-baseline justify-between gap-2">
                    <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                      {t("physicalAssets.valuation.previewBefore")}
                    </Text>
                    <Text class="text-[12px] font-semibold text-foreground tabular-nums whitespace-nowrap">
                      {valPreview()!.beforeText}
                    </Text>
                  </View>
                  <Text class="text-[13px] text-primary shrink-0">→</Text>
                  <View class="flex-1 min-w-0 rounded-[7px] border border-primary/35 bg-card px-2.5 py-1.5 flex-row items-baseline justify-between gap-2">
                    <Text class="text-[10px] text-primary whitespace-nowrap">
                      {t("physicalAssets.valuation.previewAfter")}
                    </Text>
                    <Text class="text-[12px] font-semibold text-primary tabular-nums whitespace-nowrap">
                      {valPreview()!.afterText}
                    </Text>
                  </View>
                </View>
                <If when={valPreview()!.deltaText !== null}>
                  <Text
                    class={`text-[10px] text-right tabular-nums ${
                      (valPreview()!.delta ?? 0) >= 0 ? "text-success" : "text-muted-foreground"
                    }`}
                  >
                    {valPreview()!.deltaText}
                  </Text>
                </If>
              </View>
            </If>
            <Text class="text-[11px] text-muted-foreground leading-[15px]">
              {t("physicalAssets.valuation.dateHint")}
            </Text>
            <View class="flex-row justify-end gap-2 pt-1">
              <Button
                class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card items-center justify-center`}
                onPress={() => valTarget.set(null)}
              >
                <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
              </Button>
              <Button
                testID="physical-asset-valuation-save-btn"
                class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary items-center justify-center`}
                disabled={saving()}
                onPress={() => {
                  void saveValuation();
                }}
              >
                <Text class="text-[12px] font-medium text-primary-foreground">
                  {t("common.save")}
                </Text>
              </Button>
            </View>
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
        <ModalCard testID="physical-asset-dispose-dialog-card" width={420}>
          <View class="shrink-0 px-5 py-3 border-b border-border flex-row items-center justify-between gap-2">
            <Text class="text-[15px] font-semibold text-card-foreground">
              {disposeTarget()?.status === "disposed"
                ? t("physicalAssets.dispose.titleInfo")
                : t("physicalAssets.dispose.title")}
            </Text>
            <Button
              accessibilityLabel={t("common.close")}
              class={`${touchControlHeight("h-7")} w-7 rounded-[6px] items-center justify-center hover:bg-accent`}
              onPress={() => disposeTarget.set(null)}
            >
              <Text class="text-[15px] text-muted-foreground">×</Text>
            </Button>
          </View>
          <View class="p-5 gap-3">
            <If when={disposeTarget() !== null}>
              <View class="rounded-[10px] border border-border/75 bg-muted/40 px-3 py-2 flex-row items-center justify-between gap-2">
                <Text class="text-[13px] font-semibold text-foreground truncate flex-1">
                  {disposeTarget()!.name}
                </Text>
                <Text class="text-[12px] text-muted-foreground tabular-nums shrink-0">
                  {formatAmount(
                    disposeTarget()!.current_valuation_cents,
                    currencyByCode(disposeTarget()!.current_valuation_currency_code),
                  )}
                </Text>
              </View>
            </If>
            <Field label={t("physicalAssets.dispose.label.date")}>
              <Input
                value={disposeDate()}
                placeholder={t("physicalAssets.dispose.placeholder.date")}
                class={inputCls}
                onChange={(e: { value?: string; text?: string }) =>
                  disposeDate.set(String(e.value ?? e.text ?? ""))
                }
                onSubmit={() => {
                  void saveDispose();
                }}
              />
            </Field>
            <Field label={t("physicalAssets.dispose.label.price")}>
              <MoneyInput cents={disposePrice} onCentsChange={(v) => disposePrice.set(v)} />
            </Field>
            <Field label={t("physicalAssets.form.placeholder.currency")}>
              <SingleSelect
                name="asset-dispose-currency"
                value={disposeCurrency}
                items={currencyItems()}
                onChange={(v) => disposeCurrency.set(v)}
              />
            </Field>
            <Text class="text-[11px] text-muted-foreground leading-[15px]">
              {t("physicalAssets.dispose.dateHint")}
            </Text>
            <Text class="text-[11px] text-muted-foreground leading-[15px]">
              {t("physicalAssets.dispose.zeroHint")}
            </Text>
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
                <Text class="text-[12px] font-medium text-primary-foreground">
                  {t("common.save")}
                </Text>
              </Button>
            </View>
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

      <PhysicalAssetGuideModal
        open={guideOpen}
        onClose={() => guideOpen.set(false)}
        assets={() => data()?.assets ?? []}
      />
    </View>
  );
}
