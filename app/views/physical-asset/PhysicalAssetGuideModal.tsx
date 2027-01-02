import { Canvas, Scroll, Text, View, windowSize, type CanvasRenderingContext2D } from "nsh";
import { Button } from "nsh/base";
import { t, type TranslationKey } from "nsh/i18n";
import { AppDialog, ModalCard, withAlpha } from "../../components";
import { formatAmount, formatCount } from "../../money";
import { currencyByCode } from "../../state/referenceStore";
import { isPhoneTier, touchControlHeight } from "../../state/responsive";
import { searchShortcutHint } from "../../state/shortcuts";
import { themeToken } from "../../theme";
import type { PhysicalAsset } from "../../types";

const SAMPLE_PURCHASE = "2,000,000";
const SAMPLE_VALUATION = "2,200,000";
const SAMPLE_CURVE = [200, 212, 206, 224, 218, 220];

const SCOPE_ITEM_KEYS = [
  "physicalAssets.guide.scopeItems.disjointItem",
  "physicalAssets.guide.scopeItems.noGold",
  "physicalAssets.guide.scopeItems.disposalPlain",
  "physicalAssets.guide.scopeItems.manualOnly",
] as const satisfies readonly TranslationKey[];

function drawLifecycleCurve(
  cx: CanvasRenderingContext2D,
  w: number,
  h: number,
  values: readonly number[],
): void {
  if (w <= 0 || h <= 0 || values.length < 2) return;
  cx.clearRect(0, 0, w, h);

  const success = themeToken("success");
  const warning = themeToken("warning");
  const muted = themeToken("muted-foreground");
  const border = themeToken("border");
  const card = themeToken("card");

  const padX = 16;
  const topY = 14;
  const baseY = h - 14;
  const usableW = Math.max(100, w - padX * 2);
  const usableH = Math.max(24, baseY - topY);

  const histEndX = padX + usableW * 0.66;
  const staleEndX = padX + usableW * 0.84;
  const endX = padX + usableW;

  let minV = values[0];
  let maxV = values[0];
  for (const v of values) {
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const spanV = maxV - minV;

  const coords = values.map((v, i) => {
    const u = i / Math.max(1, values.length - 1);
    const norm = spanV > 0 ? (v - minV) / spanV : 0.5;
    return {
      x: padX + u * (histEndX - padX),
      y: topY + (1 - norm) * usableH * 0.82 + usableH * 0.08,
    };
  });

  cx.beginPath();
  cx.moveTo(padX, baseY);
  cx.lineTo(endX, baseY);
  cx.strokeStyle = border;
  cx.lineWidth = 1.25;
  cx.stroke();

  cx.beginPath();
  cx.moveTo(coords[0].x, baseY);
  for (const p of coords) cx.lineTo(p.x, p.y);
  cx.lineTo(coords[coords.length - 1].x, baseY);
  cx.closePath();
  cx.fillStyle = withAlpha(success, 0.14);
  cx.fill();

  cx.beginPath();
  cx.moveTo(coords[0].x, coords[0].y);
  for (let i = 1; i < coords.length; i++) {
    cx.lineTo(coords[i].x, coords[i].y);
  }
  cx.strokeStyle = success;
  cx.lineWidth = 2.25;
  cx.lineCap = "round";
  cx.lineJoin = "round";
  cx.stroke();

  const last = coords[coords.length - 1];
  cx.save();
  cx.setLineDash([4, 3]);
  cx.beginPath();
  cx.moveTo(last.x, last.y);
  cx.lineTo(staleEndX, last.y);
  cx.strokeStyle = withAlpha(warning, 0.85);
  cx.lineWidth = 2;
  cx.stroke();
  cx.restore();

  cx.save();
  cx.setLineDash([3, 3]);
  cx.beginPath();
  cx.moveTo(staleEndX, topY - 4);
  cx.lineTo(staleEndX, baseY);
  cx.strokeStyle = withAlpha(muted, 0.55);
  cx.lineWidth = 1.25;
  cx.stroke();
  cx.restore();

  cx.save();
  cx.setLineDash([3, 4]);
  cx.beginPath();
  cx.moveTo(staleEndX, last.y);
  cx.lineTo(endX, last.y);
  cx.strokeStyle = withAlpha(muted, 0.45);
  cx.lineWidth = 1.75;
  cx.stroke();
  cx.restore();

  const dotStep = values.length > 10 ? Math.ceil(values.length / 6) : 1;
  for (let i = 0; i < coords.length; i++) {
    const isEnd = i === 0 || i === coords.length - 1;
    if (!isEnd && i % dotStep !== 0) continue;
    const p = coords[i];
    cx.beginPath();
    cx.arc(p.x, p.y, isEnd ? 4.5 : 3.25, 0, Math.PI * 2);
    cx.fillStyle = card;
    cx.fill();
    cx.beginPath();
    cx.arc(p.x, p.y, isEnd ? 3 : 2, 0, Math.PI * 2);
    cx.fillStyle = success;
    cx.fill();
  }

  cx.beginPath();
  cx.arc(staleEndX, last.y, 4, 0, Math.PI * 2);
  cx.fillStyle = card;
  cx.fill();
  cx.beginPath();
  cx.arc(staleEndX, last.y, 2.5, 0, Math.PI * 2);
  cx.fillStyle = muted;
  cx.fill();
}

function KeyCap(props: { label: string }) {
  return (
    <View class="rounded-[4px] border border-border bg-card px-1.5 h-[18px] items-center justify-center shrink-0">
      <Text class="text-[10px] font-medium text-foreground tabular-nums">{props.label}</Text>
    </View>
  );
}

export interface PhysicalAssetGuideModalProps {
  open: () => boolean;
  onClose: () => void;
  assets?: () => PhysicalAsset[];
}

export function PhysicalAssetGuideModal(props: PhysicalAssetGuideModalProps) {
  const sampleAsset = (): PhysicalAsset | null => {
    const list = props.assets?.() ?? [];
    const withHistory = list.find(
      (a) => a.status === "holding" && (a.valuation_history?.length ?? 0) >= 2,
    );
    return withHistory ?? list.find((a) => a.status === "holding") ?? list[0] ?? null;
  };

  const hasLive = () => sampleAsset() !== null;

  const chartSeries = (): { values: number[]; isLive: boolean; count: number } => {
    const a = sampleAsset();
    const sameCurrency = (a?.valuation_history ?? []).filter(
      (p) => p.currency_code === a?.current_valuation_currency_code,
    );
    if (sameCurrency.length >= 2) {
      return {
        values: sameCurrency.map((p) => p.amount_cents),
        isLive: true,
        count: sameCurrency.length,
      };
    }
    return { values: SAMPLE_CURVE, isLive: false, count: SAMPLE_CURVE.length };
  };

  const purchaseText = () => {
    const a = sampleAsset();
    if (!a) return SAMPLE_PURCHASE;
    if (a.purchase_price_cents === null) return "—";
    return formatAmount(
      a.purchase_price_cents,
      currencyByCode(a.purchase_currency_code ?? a.native_currency),
    );
  };

  const valuationText = () => {
    const a = sampleAsset();
    if (!a) return SAMPLE_VALUATION;
    return formatAmount(
      a.current_valuation_cents,
      currencyByCode(a.current_valuation_currency_code),
    );
  };

  const disposalText = () => {
    const a = sampleAsset();
    if (!a || a.disposal_price_cents === null) return "—";
    return formatAmount(
      a.disposal_price_cents,
      currencyByCode(a.disposal_currency_code ?? a.native_currency),
    );
  };

  return (
    <AppDialog
      name="physical-asset-guide"
      testID="physical-asset-guide-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="physical-asset-guide-modal-card" width={560}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between gap-2">
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("physicalAssets.guide.title")}
          </Text>
          <Button
            testID="physical-asset-guide-close-btn"
            accessibilityLabel={t("common.close")}
            class={`${touchControlHeight("h-8")} w-8 rounded-[6px] items-center justify-center hover:bg-accent shrink-0`}
            onPress={props.onClose}
          >
            <Text class="text-[16px] text-muted-foreground">×</Text>
          </Button>
        </View>

        <Scroll
          class={isPhoneTier() ? "flex-1 min-h-0 px-4 py-3.5" : "px-5 py-4"}
          style={
            isPhoneTier()
              ? undefined
              : { maxHeight: Math.max(240, Math.min(540, windowSize().height - 180)) }
          }
        >
          <View class="gap-3.5 pb-2">
            <View
              testID="physical-asset-guide-overview"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-3"
            >
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
                  {t("physicalAssets.guide.overviewTitle")}
                </Text>
                <View class="px-2 h-5 rounded-full bg-secondary flex-row items-center shrink-0">
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                    {hasLive()
                      ? t("physicalAssets.guide.sourceLive")
                      : t("physicalAssets.guide.sourceSample")}
                  </Text>
                </View>
              </View>

              <View class="flex-row flex-wrap items-stretch gap-2">
                <View class="flex-1 min-w-[110px] rounded-[8px] border border-border/70 bg-muted/40 px-2.5 py-2 items-center gap-1">
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                    {t("physicalAssets.guide.cardPurchase")}
                  </Text>
                  <Text class="text-[13px] font-semibold text-foreground tabular-nums whitespace-nowrap">
                    {purchaseText()}
                  </Text>
                  <View class="rounded-full bg-card border border-border px-1.5 h-[18px] items-center justify-center">
                    <Text class="text-[9px] text-muted-foreground whitespace-nowrap">
                      {t("physicalAssets.guide.badgeExcluded")}
                    </Text>
                  </View>
                </View>

                <View class="flex-1 min-w-[110px] rounded-[8px] border border-success/35 bg-success/10 px-2.5 py-2 items-center gap-1">
                  <Text class="text-[10px] text-success whitespace-nowrap">
                    {t("physicalAssets.guide.cardValuation")}
                  </Text>
                  <Text class="text-[13px] font-semibold text-success tabular-nums whitespace-nowrap">
                    {valuationText()}
                  </Text>
                  <View class="rounded-full bg-success/15 border border-success/30 px-1.5 h-[18px] items-center justify-center">
                    <Text class="text-[9px] font-medium text-success whitespace-nowrap">
                      {t("physicalAssets.guide.badgeIncluded")}
                    </Text>
                  </View>
                </View>

                <View class="flex-1 min-w-[110px] rounded-[8px] border border-border/70 bg-muted/40 px-2.5 py-2 items-center gap-1">
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                    {t("physicalAssets.guide.cardDisposal")}
                  </Text>
                  <Text class="text-[13px] font-semibold text-foreground tabular-nums whitespace-nowrap">
                    {disposalText()}
                  </Text>
                  <View class="rounded-full bg-card border border-border px-1.5 h-[18px] items-center justify-center">
                    <Text class="text-[9px] text-muted-foreground whitespace-nowrap">
                      {t("physicalAssets.guide.badgeExcluded")}
                    </Text>
                  </View>
                </View>
              </View>

              <View class="rounded-[8px] border border-primary/25 bg-primary/8 px-3 py-2 flex-row items-center justify-between gap-2">
                <View class="flex-1 min-w-0 gap-0.5">
                  <Text class="text-[10px] font-medium text-primary">
                    {hasLive()
                      ? t("physicalAssets.guide.liveResultLabel", { name: sampleAsset()!.name })
                      : t("physicalAssets.guide.sampleResultLabel")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground">
                    {hasLive()
                      ? t("physicalAssets.guide.liveMeta", {
                          date: sampleAsset()!.current_valuation_date || "—",
                          status: t(`physicalAssets.status.${sampleAsset()!.status}`),
                        })
                      : t("physicalAssets.guide.sampleMeta")}
                  </Text>
                </View>
                <Text class="text-[12px] font-semibold text-primary tabular-nums whitespace-nowrap shrink-0">
                  {valuationText()}
                </Text>
              </View>

              <Text class="text-[11px] text-muted-foreground leading-[16px]">
                {t("physicalAssets.guide.overviewNote")}
              </Text>
            </View>

            <View
              testID="physical-asset-guide-chart"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("physicalAssets.guide.chartTitle")}
              </Text>
              <View class="w-full" style={{ height: 88 }}>
                <Canvas
                  class="w-full h-full"
                  draw={(cx, size) => {
                    drawLifecycleCurve(cx, size.width, size.height, chartSeries().values);
                  }}
                />
              </View>
              <View class="flex-row flex-wrap items-center justify-between gap-2 -mt-1 px-0.5">
                <View class="flex-row items-center gap-1.5">
                  <View class="w-2 h-2 rounded-full bg-success" />
                  <Text class="text-[10px] text-success font-medium">
                    {t("physicalAssets.guide.chartNodeHistory")}
                  </Text>
                </View>
                <View class="flex-row items-center gap-1.5">
                  <View class="w-2 h-0.5 bg-warning" />
                  <Text class="text-[10px] text-warning font-medium">
                    {t("physicalAssets.guide.chartNodeStale")}
                  </Text>
                </View>
                <View class="flex-row items-center gap-1.5">
                  <View class="w-2 h-2 rounded-full bg-muted-foreground/60" />
                  <Text class="text-[10px] text-muted-foreground font-medium">
                    {t("physicalAssets.guide.chartNodeDisposed")}
                  </Text>
                </View>
              </View>
              <Text class="text-[11px] text-muted-foreground leading-[16px]">
                {chartSeries().isLive
                  ? t("physicalAssets.guide.chartCaptionLive", {
                      name: sampleAsset()!.name,
                      n: formatCount(chartSeries().count),
                    })
                  : t("physicalAssets.guide.chartCaptionSample")}
              </Text>
            </View>

            <View
              testID="physical-asset-guide-compare"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("physicalAssets.guide.compareTitle")}
              </Text>
              <View class="flex-row flex-wrap items-stretch gap-2">
                <View class="flex-1 min-w-[110px] rounded-[8px] border border-border bg-card px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-foreground">
                    {t("physicalAssets.guide.compareItemTitle")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground">
                    {t("physicalAssets.guide.compareItemExamples")}
                  </Text>
                  <Text class="text-[10px] text-foreground pt-0.5">
                    {t("physicalAssets.guide.compareItemRule")}
                  </Text>
                </View>
                <View class="flex-1 min-w-[110px] rounded-[8px] border border-primary/40 bg-primary/10 px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-primary">
                    {t("physicalAssets.guide.compareAssetTitle")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground">
                    {t("physicalAssets.guide.compareAssetExamples")}
                  </Text>
                  <Text class="text-[10px] font-medium text-primary pt-0.5">
                    {t("physicalAssets.guide.compareAssetRule")}
                  </Text>
                </View>
                <View class="flex-1 min-w-[110px] rounded-[8px] border border-border bg-card px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-foreground">
                    {t("physicalAssets.guide.compareInvestTitle")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground">
                    {t("physicalAssets.guide.compareInvestExamples")}
                  </Text>
                  <Text class="text-[10px] text-foreground pt-0.5">
                    {t("physicalAssets.guide.compareInvestRule")}
                  </Text>
                </View>
              </View>
            </View>

            <View
              testID="physical-asset-guide-entry"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("physicalAssets.guide.lifecycleTitle")}
              </Text>
              <View class="flex-row items-center gap-1.5">
                <View class="flex-1 min-w-0 rounded-[8px] border border-primary/30 bg-primary/10 px-2 py-2 items-center gap-0.5">
                  <Text class="text-[10px] font-semibold text-primary whitespace-nowrap">
                    {t("physicalAssets.guide.step1Title")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground text-center leading-[13px]">
                    {t("physicalAssets.guide.step1Desc")}
                  </Text>
                </View>
                <Text class="text-[12px] text-muted-foreground shrink-0">→</Text>
                <View class="flex-1 min-w-0 rounded-[8px] border border-warning/35 bg-warning/10 px-2 py-2 items-center gap-0.5">
                  <Text class="text-[10px] font-semibold text-warning whitespace-nowrap">
                    {t("physicalAssets.guide.step2Title")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground text-center leading-[13px]">
                    {t("physicalAssets.guide.step2Desc")}
                  </Text>
                </View>
                <Text class="text-[12px] text-muted-foreground shrink-0">→</Text>
                <View class="flex-1 min-w-0 rounded-[8px] border border-border/80 bg-card px-2 py-2 items-center gap-0.5">
                  <Text class="text-[10px] font-semibold text-foreground whitespace-nowrap">
                    {t("physicalAssets.guide.step3Title")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground text-center leading-[13px]">
                    {t("physicalAssets.guide.step3Desc")}
                  </Text>
                </View>
              </View>

              <View class="rounded-[8px] bg-muted/60 px-2.5 py-2 gap-1.5">
                <Text class="text-[10px] text-muted-foreground leading-[14px]">
                  {t("physicalAssets.guide.manualRule")}
                </Text>
                <If when={!isPhoneTier()}>
                  <View class="flex-row flex-wrap items-center gap-x-3 gap-y-1">
                    <View class="flex-row items-center gap-1">
                      <KeyCap label={searchShortcutHint()} />
                      <Text class="text-[10px] text-muted-foreground">
                        {t("physicalAssets.guide.shortcutSearch")}
                      </Text>
                    </View>
                    <View class="flex-row items-center gap-1">
                      <KeyCap label="a" />
                      <KeyCap label="u" />
                      <KeyCap label="d" />
                      <Text class="text-[10px] text-muted-foreground">
                        {t("physicalAssets.guide.shortcutFilter")}
                      </Text>
                    </View>
                    <View class="flex-row items-center gap-1">
                      <KeyCap label="n" />
                      <Text class="text-[10px] text-muted-foreground">
                        {t("physicalAssets.guide.shortcutCreate")}
                      </Text>
                    </View>
                  </View>
                </If>
              </View>
            </View>

            <View
              testID="physical-asset-guide-scope"
              class="rounded-[12px] border border-border/80 bg-secondary/25 p-3.5 gap-2"
            >
              <Text class="text-[12px] font-semibold text-muted-foreground">
                {t("physicalAssets.guide.scopeTitle")}
              </Text>
              <View class="gap-1.5">
                <Each of={SCOPE_ITEM_KEYS} key={(k) => k}>
                  {(key) => (
                    <View class="flex-row items-center gap-2">
                      <View class="w-4 h-4 rounded-full bg-muted items-center justify-center shrink-0">
                        <Text class="text-[10px] text-muted-foreground leading-[10px]">×</Text>
                      </View>
                      <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
                        {t(key())}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </View>
        </Scroll>

        <View class="shrink-0 px-4 py-3 border-t border-border flex-row justify-end">
          <Button
            testID="physical-asset-guide-footer-close"
            class={
              isPhoneTier()
                ? "w-full min-h-12 py-1 rounded-[8px] bg-primary items-center justify-center"
                : `${touchControlHeight("h-8")} px-5 rounded-[6px] bg-primary items-center justify-center`
            }
            onPress={props.onClose}
          >
            <Text class="text-[13px] font-medium text-primary-foreground">{t("common.close")}</Text>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}
