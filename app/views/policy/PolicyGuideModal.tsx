import { Canvas, Scroll, Text, View, windowSize, type CanvasRenderingContext2D } from "nsh";
import { Button } from "nsh/base";
import { t, type TranslationKey } from "nsh/i18n";
import { AppDialog, ModalCard, withAlpha } from "../../components";
import { formatAmount } from "../../money";
import { baseCurrency, currencyByCode } from "../../state/referenceStore";
import { isPhoneTier, touchControlHeight } from "../../state/responsive";
import { themeToken } from "../../theme";
import type { Policy, PolicyStats } from "../../types";
import { daysUntilPolicyExpiry, isPolicyExpired } from "./policyHelpers";

const SAMPLE_COVERAGE_CENTS = 50_000_000;
const SAMPLE_PAID_CENTS = 1_200_000;
const SAMPLE_INFLOW_CENTS = 200_000;

function drawPeriodTimeline(cx: CanvasRenderingContext2D, w: number, h: number): void {
  if (w <= 0 || h <= 0) return;
  cx.clearRect(0, 0, w, h);

  const primary = themeToken("primary");
  const success = themeToken("success");
  const warning = themeToken("warning");
  const muted = themeToken("muted-foreground");
  const card = themeToken("card");

  const padX = 20;
  const lineY = Math.round(h * 0.56);
  const usableW = Math.max(80, w - padX * 2);
  const warnStartX = padX + usableW * 0.54;
  const endX = padX + usableW * 0.76;
  const farX = padX + usableW;

  cx.fillStyle = withAlpha(success, 0.14);
  cx.fillRect(padX, lineY - 12, warnStartX - padX, 24);
  cx.fillStyle = withAlpha(warning, 0.18);
  cx.fillRect(warnStartX, lineY - 12, endX - warnStartX, 24);

  cx.beginPath();
  cx.moveTo(padX, lineY);
  cx.lineTo(warnStartX, lineY);
  cx.strokeStyle = success;
  cx.lineWidth = 3;
  cx.lineCap = "round";
  cx.stroke();

  cx.beginPath();
  cx.moveTo(warnStartX, lineY);
  cx.lineTo(endX, lineY);
  cx.strokeStyle = warning;
  cx.lineWidth = 3;
  cx.lineCap = "round";
  cx.stroke();

  cx.save();
  cx.setLineDash([4, 4]);
  cx.beginPath();
  cx.moveTo(endX, lineY);
  cx.lineTo(farX, lineY);
  cx.strokeStyle = withAlpha(muted, 0.75);
  cx.lineWidth = 2;
  cx.stroke();
  cx.restore();

  cx.beginPath();
  cx.moveTo(endX, lineY - 22);
  cx.lineTo(endX, lineY + 22);
  cx.strokeStyle = withAlpha(warning, 0.5);
  cx.lineWidth = 1;
  cx.stroke();

  const drawDot = (x: number, y: number, color: string, radius: number) => {
    cx.beginPath();
    cx.arc(x, y, radius + 2, 0, Math.PI * 2);
    cx.fillStyle = card;
    cx.fill();
    cx.beginPath();
    cx.arc(x, y, radius, 0, Math.PI * 2);
    cx.fillStyle = color;
    cx.fill();
  };

  drawDot(padX, lineY, primary, 4);
  drawDot(warnStartX, lineY, warning, 3.5);
  drawDot(endX, lineY, warning, 4.5);
}

export function PolicyGuideModal(props: {
  open: () => boolean;
  onClose: () => void;
  policies?: () => Policy[];
  statsById?: () => Map<string, PolicyStats>;
}) {
  const samplePolicy = (): Policy | null => {
    const list = props.policies?.() ?? [];
    const map = props.statsById?.();
    return list.find((p) => !isPolicyExpired(p, map?.get(p.id))) ?? list[0] ?? null;
  };

  const sampleStats = (): PolicyStats | undefined => {
    const p = samplePolicy();
    if (!p) return undefined;
    return props.statsById?.().get(p.id);
  };

  const statsCurrencyCode = () => sampleStats()?.native_currency ?? baseCurrency();
  const statsCurrency = () => currencyByCode(statsCurrencyCode());

  const previewCoverageText = () => {
    const p = samplePolicy();
    if (!p) return formatAmount(SAMPLE_COVERAGE_CENTS, currencyByCode(baseCurrency()));
    if (p.coverage_amount_cents === null || p.coverage_currency_code === null) return "—";
    return formatAmount(p.coverage_amount_cents, currencyByCode(p.coverage_currency_code));
  };

  const previewPaid = () =>
    samplePolicy() ? (sampleStats()?.total_paid_native_cents ?? 0) : SAMPLE_PAID_CENTS;

  const previewInflow = () =>
    samplePolicy() ? (sampleStats()?.total_inflow_native_cents ?? 0) : SAMPLE_INFLOW_CENTS;

  const previewStatusLabel = () => {
    const p = samplePolicy();
    if (!p) return t("policies.expiry.active");
    const stats = sampleStats();
    const exp = isPolicyExpired(p, stats);
    if (exp) return t("policies.expiry.expired");
    if (!p.end_date) return t("policies.expiry.lifetime");
    const days = daysUntilPolicyExpiry(p);
    if (days !== null && days >= 0 && days <= 30) {
      return days === 0
        ? t("policies.expiry.expiringToday")
        : t("policies.expiry.daysLeft", { n: days });
    }
    return t("policies.expiry.active");
  };

  const previewMetaText = () => {
    const p = samplePolicy();
    const cur = statsCurrencyCode();
    if (!p) {
      return t("policies.guide.statsMeta", { currency: cur, coverageCurrency: cur });
    }
    if (p.coverage_currency_code) {
      return t("policies.guide.statsMeta", {
        currency: cur,
        coverageCurrency: p.coverage_currency_code,
      });
    }
    return t("policies.guide.statsMetaNoCoverage", { currency: cur });
  };

  const scopeKeys: TranslationKey[] = [
    "policies.guide.scopeItems.netWorth",
    "policies.guide.scopeItems.inflowNotRefund",
    "policies.guide.scopeItems.noMerchant",
    "policies.guide.scopeItems.noAggregate",
  ];

  return (
    <AppDialog
      name="policy-guide"
      testID="policy-guide-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="policy-guide-modal-card" width={560}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between">
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("policies.guide.title")}
          </Text>
          <Button
            class="w-8 h-8 rounded-[6px] items-center justify-center hover:bg-accent"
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
              testID="policy-guide-overview"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-3"
            >
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
                  {t("policies.guide.overviewTitle")}
                </Text>
                <View class="px-2 h-5 rounded-full bg-secondary flex-row items-center shrink-0">
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                    {samplePolicy() !== null
                      ? t("policies.guide.sourceLive")
                      : t("policies.guide.sourceSample")}
                  </Text>
                </View>
              </View>

              <View class="flex-row flex-wrap items-stretch gap-1.5">
                <View class="flex-1 min-w-[78px] rounded-[8px] bg-info/10 px-2 py-2 items-center gap-0.5">
                  <Text class="text-[10px] text-info whitespace-nowrap">
                    {t("policies.guide.cardCoverage")}
                  </Text>
                  <Text class="text-[12px] font-semibold text-info tabular-nums whitespace-nowrap">
                    {previewCoverageText()}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                    {t("policies.guide.cardCoverageSub")}
                  </Text>
                </View>
                <View class="flex-1 min-w-[78px] rounded-[8px] bg-destructive/10 px-2 py-2 items-center gap-0.5">
                  <Text class="text-[10px] text-destructive whitespace-nowrap">
                    {t("policies.guide.cardPaid")}
                  </Text>
                  <Text class="text-[12px] font-semibold text-destructive tabular-nums whitespace-nowrap">
                    {formatAmount(previewPaid(), statsCurrency())}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                    {t("policies.guide.cardPaidSub")}
                  </Text>
                </View>
                <View class="flex-1 min-w-[78px] rounded-[8px] bg-success/10 px-2 py-2 items-center gap-0.5">
                  <Text class="text-[10px] text-success whitespace-nowrap">
                    {t("policies.guide.cardInflow")}
                  </Text>
                  <Text class="text-[12px] font-semibold text-success tabular-nums whitespace-nowrap">
                    {formatAmount(previewInflow(), statsCurrency())}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                    {t("policies.guide.cardInflowSub")}
                  </Text>
                </View>
              </View>

              <View class="rounded-[8px] border border-primary/30 bg-primary/10 px-3 py-2 flex-row items-center justify-between gap-2">
                <View class="flex-1 min-w-0 gap-0.5">
                  <Text class="text-[10px] text-primary">
                    {samplePolicy() !== null
                      ? t("policies.guide.liveResultLabel", { name: samplePolicy()!.product_name })
                      : t("policies.guide.sampleResultLabel")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground">{previewMetaText()}</Text>
                </View>
                <Text class="text-[12px] font-semibold text-primary whitespace-nowrap shrink-0">
                  {previewStatusLabel()}
                </Text>
              </View>

              <Text class="text-[11px] text-muted-foreground leading-[16px]">
                {t("policies.guide.overviewNote")}
              </Text>
            </View>

            <View
              testID="policy-guide-lifecycle"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("policies.guide.lifecycleTitle")}
              </Text>

              <View class="w-full" style={{ height: 68 }}>
                <Canvas
                  class="w-full h-full"
                  draw={(cx, size) => {
                    drawPeriodTimeline(cx, size.width, size.height);
                  }}
                />
              </View>

              <View class="flex-row items-center justify-between -mt-2 px-1">
                <Text class="text-[10px] text-primary font-medium">
                  {t("policies.guide.nodeStart")}
                </Text>
                <Text class="text-[10px] text-warning font-semibold">
                  {t("policies.guide.nodeExpiring")}
                </Text>
                <Text class="text-[10px] text-muted-foreground font-medium">
                  {t("policies.guide.nodeEnd")}
                </Text>
              </View>

              <View class="flex-row gap-2.5 pt-1">
                <View class="flex-1 min-w-0 rounded-[8px] bg-success/10 px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-success">
                    {t("policies.guide.phaseActive")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("policies.guide.phaseActiveDesc")}
                  </Text>
                </View>
                <View class="flex-1 min-w-0 rounded-[8px] bg-muted/70 px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-foreground">
                    {t("policies.guide.phaseExpired")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("policies.guide.phaseExpiredDesc")}
                  </Text>
                </View>
              </View>
            </View>

            <View
              testID="policy-guide-entry"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("policies.guide.entryTitle")}
              </Text>

              <View class="flex-row items-center gap-1.5">
                <View class="flex-1 min-w-0 rounded-[8px] border border-primary/30 bg-primary/10 px-2 py-2 items-center gap-0.5">
                  <Text class="text-[10px] font-semibold text-primary whitespace-nowrap">
                    {t("policies.guide.step1Title")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground text-center leading-[13px]">
                    {t("policies.guide.step1Desc")}
                  </Text>
                </View>
                <Text class="text-[12px] text-muted-foreground shrink-0">→</Text>
                <View class="flex-1 min-w-0 rounded-[8px] border border-border/80 bg-card px-2 py-2 items-center gap-0.5">
                  <Text class="text-[10px] font-semibold text-foreground whitespace-nowrap">
                    {t("policies.guide.step2Title")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground text-center leading-[13px]">
                    {t("policies.guide.step2Desc")}
                  </Text>
                </View>
                <Text class="text-[12px] text-muted-foreground shrink-0">→</Text>
                <View class="flex-1 min-w-0 rounded-[8px] border border-success/30 bg-success/10 px-2 py-2 items-center gap-0.5">
                  <Text class="text-[10px] font-semibold text-success whitespace-nowrap">
                    {t("policies.guide.step3Title")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground text-center leading-[13px]">
                    {t("policies.guide.step3Desc")}
                  </Text>
                </View>
              </View>

              <View class="rounded-[8px] bg-muted/60 px-2.5 py-2 gap-1">
                <Text class="text-[11px] text-foreground leading-[16px]">
                  {t("policies.guide.insurerRule")}
                </Text>
                <Text class="text-[10px] text-muted-foreground leading-[14px]">
                  {t("policies.guide.statsRule")}
                </Text>
                <Text class="text-[10px] text-muted-foreground leading-[14px]">
                  {t("policies.guide.deleteRule")}
                </Text>
              </View>
            </View>

            <View
              testID="policy-guide-scope"
              class="rounded-[12px] border border-border/80 bg-secondary/25 p-3.5 gap-2"
            >
              <Text class="text-[12px] font-semibold text-muted-foreground">
                {t("policies.guide.scopeTitle")}
              </Text>
              <View class="gap-1.5">
                <Each of={scopeKeys} key={(k) => k}>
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
            testID="policy-guide-footer-close"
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
