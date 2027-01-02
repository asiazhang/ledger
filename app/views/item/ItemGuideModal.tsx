import { Canvas, Scroll, Text, View, windowSize, type CanvasRenderingContext2D } from "nsh";
import { Button } from "nsh/base";
import { t, type TranslationKey } from "nsh/i18n";
import { AppDialog, ModalCard, withAlpha } from "../../components";
import { formatAmount, formatCount } from "../../money";
import { currencyByCode } from "../../state/referenceStore";
import { isPhoneTier, touchControlHeight } from "../../state/responsive";
import { themeToken } from "../../theme";
import type { ItemWithDailyCost } from "../../types";

const SAMPLE_TOTAL_CENTS = 500_000;
const SAMPLE_RESIDUAL_CENTS = 135_000;
const SAMPLE_DAYS = 365;
const SAMPLE_NET_CENTS = SAMPLE_TOTAL_CENTS - SAMPLE_RESIDUAL_CENTS;
const SAMPLE_PER_DAY_CENTS = SAMPLE_NET_CENTS / SAMPLE_DAYS;

function drawDecayChart(cx: CanvasRenderingContext2D, w: number, h: number): void {
  if (w <= 0 || h <= 0) return;
  cx.clearRect(0, 0, w, h);

  const primary = themeToken("primary");
  const success = themeToken("success");
  const border = themeToken("border");
  const card = themeToken("card");

  const padX = 18;
  const baseY = h - 14;
  const topY = 14;
  const usableW = Math.max(80, w - padX * 2);
  const usableH = Math.max(24, baseY - topY);

  const curveY = (u: number) => topY + usableH * (1 - 1 / (1 + u * 5.2));
  const splitU = 0.56;
  const endU = 0.78;
  const splitX = padX + usableW * splitU;
  const endX = padX + usableW * endU;
  const farX = padX + usableW;
  const startY = curveY(0);
  const splitY = curveY(splitU);
  const endY = curveY(endU);

  cx.beginPath();
  cx.moveTo(padX, baseY);
  cx.lineTo(farX, baseY);
  cx.strokeStyle = border;
  cx.lineWidth = 1.5;
  cx.stroke();

  const steps = 28;
  cx.beginPath();
  cx.moveTo(padX, baseY);
  for (let i = 0; i <= steps; i++) {
    const u = (splitU * i) / steps;
    cx.lineTo(padX + usableW * u, curveY(u));
  }
  cx.lineTo(splitX, baseY);
  cx.closePath();
  cx.fillStyle = withAlpha(primary, 0.14);
  cx.fill();

  cx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const u = (splitU * i) / steps;
    const x = padX + usableW * u;
    const y = curveY(u);
    if (i === 0) cx.moveTo(x, y);
    else cx.lineTo(x, y);
  }
  cx.strokeStyle = primary;
  cx.lineWidth = 2.5;
  cx.lineCap = "round";
  cx.stroke();

  const tailSteps = 14;
  cx.beginPath();
  cx.moveTo(splitX, baseY);
  for (let i = 0; i <= tailSteps; i++) {
    const u = splitU + ((endU - splitU) * i) / tailSteps;
    cx.lineTo(padX + usableW * u, curveY(u));
  }
  cx.lineTo(endX, baseY);
  cx.closePath();
  cx.fillStyle = withAlpha(success, 0.14);
  cx.fill();

  cx.beginPath();
  for (let i = 0; i <= tailSteps; i++) {
    const u = splitU + ((endU - splitU) * i) / tailSteps;
    const x = padX + usableW * u;
    const y = curveY(u);
    if (i === 0) cx.moveTo(x, y);
    else cx.lineTo(x, y);
  }
  cx.strokeStyle = success;
  cx.lineWidth = 2.5;
  cx.lineCap = "round";
  cx.stroke();

  cx.save();
  cx.setLineDash([4, 4]);
  cx.beginPath();
  cx.moveTo(endX, endY);
  cx.lineTo(farX, endY);
  cx.strokeStyle = withAlpha(success, 0.7);
  cx.lineWidth = 2;
  cx.stroke();
  cx.restore();

  cx.beginPath();
  cx.moveTo(endX, topY - 2);
  cx.lineTo(endX, baseY);
  cx.strokeStyle = withAlpha(success, 0.35);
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

  drawDot(padX, startY, primary, 3.5);
  drawDot(splitX, splitY, primary, 4);
  drawDot(endX, endY, success, 4.5);
}

export function ItemGuideModal(props: {
  open: () => boolean;
  onClose: () => void;
  items?: () => ItemWithDailyCost[];
}) {
  const sampleItem = (): ItemWithDailyCost | null => {
    const list = props.items?.() ?? [];
    return list.find((it) => it.status === "in_use") ?? list[0] ?? null;
  };

  const cny = () => currencyByCode("CNY");

  const previewCurrency = () => {
    const it = sampleItem();
    return it ? currencyByCode(it.currency_code) : cny();
  };

  const previewTotal = () => sampleItem()?.total_cost_cents ?? SAMPLE_TOTAL_CENTS;
  const previewResidual = () => sampleItem()?.residual_value_cents ?? SAMPLE_RESIDUAL_CENTS;
  const previewDays = () => sampleItem()?.used_days ?? SAMPLE_DAYS;
  const previewNet = () => sampleItem()?.numerator_cents ?? SAMPLE_NET_CENTS;
  const previewPerDay = () => sampleItem()?.per_day_cents ?? SAMPLE_PER_DAY_CENTS;

  const scopeKeys: TranslationKey[] = [
    "items.guide.scopeItems.netWorth",
    "items.guide.scopeItems.budget",
    "items.guide.scopeItems.noAggregate",
    "items.guide.scopeItems.singleSource",
  ];

  return (
    <AppDialog
      name="item-guide"
      testID="item-guide-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="item-guide-modal-card" width={560}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between">
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("items.guide.title")}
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
              testID="item-guide-formula"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-3"
            >
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
                  {t("items.guide.formulaTitle")}
                </Text>
                <View class="px-2 h-5 rounded-full bg-secondary flex-row items-center shrink-0">
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                    {sampleItem() !== null
                      ? t("items.guide.sourceLive")
                      : t("items.guide.sourceSample")}
                  </Text>
                </View>
              </View>

              <View class="flex-row flex-wrap items-center gap-1.5">
                <View class="flex-1 min-w-[68px] rounded-[8px] bg-destructive/10 px-2 py-2 items-center gap-0.5">
                  <Text class="text-[10px] text-destructive whitespace-nowrap">
                    {t("items.guide.eqTotal")}
                  </Text>
                  <Text class="text-[12px] font-semibold text-destructive tabular-nums whitespace-nowrap">
                    {formatAmount(previewTotal(), previewCurrency())}
                  </Text>
                </View>
                <Text class="text-[13px] font-semibold text-muted-foreground shrink-0">−</Text>
                <View class="flex-1 min-w-[68px] rounded-[8px] bg-success/10 px-2 py-2 items-center gap-0.5">
                  <Text class="text-[10px] text-success whitespace-nowrap">
                    {t("items.guide.eqResidual")}
                  </Text>
                  <Text class="text-[12px] font-semibold text-success tabular-nums whitespace-nowrap">
                    {formatAmount(previewResidual(), previewCurrency())}
                  </Text>
                </View>
                <Text class="text-[13px] font-semibold text-muted-foreground shrink-0">÷</Text>
                <View class="flex-1 min-w-[68px] rounded-[8px] bg-info/10 px-2 py-2 items-center gap-0.5">
                  <Text class="text-[10px] text-info whitespace-nowrap">
                    {t("items.guide.eqDays")}
                  </Text>
                  <Text class="text-[12px] font-semibold text-info tabular-nums whitespace-nowrap">
                    {t("items.guide.daysValue", { n: formatCount(previewDays()) })}
                  </Text>
                </View>
              </View>

              <View class="rounded-[8px] border border-primary/30 bg-primary/10 px-3 py-2 flex-row items-center justify-between gap-2">
                <View class="flex-1 min-w-0 gap-0.5">
                  <Text class="text-[10px] text-primary">
                    {sampleItem() !== null
                      ? t("items.guide.liveResultLabel", { name: sampleItem()!.name })
                      : t("items.guide.sampleResultLabel")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground tabular-nums">
                    {t("items.guide.netBreakdown", {
                      net: formatAmount(previewNet(), previewCurrency()),
                      days: formatCount(previewDays()),
                    })}
                  </Text>
                </View>
                <Text class="text-[15px] font-semibold text-primary tabular-nums whitespace-nowrap shrink-0">
                  {t("items.guide.perDayValue", {
                    amount: formatAmount(previewPerDay(), previewCurrency()),
                  })}
                </Text>
              </View>

              <Text class="text-[11px] text-muted-foreground leading-[16px]">
                {t("items.guide.formulaNote")}
              </Text>
            </View>

            <View
              testID="item-guide-lifecycle"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("items.guide.lifecycleTitle")}
              </Text>

              <View class="w-full" style={{ height: 86 }}>
                <Canvas
                  class="w-full h-full"
                  draw={(cx, size) => {
                    drawDecayChart(cx, size.width, size.height);
                  }}
                />
              </View>

              <View class="flex-row items-center justify-between -mt-2 px-1">
                <Text class="text-[10px] text-primary font-medium">
                  {t("items.guide.nodePurchase")}
                </Text>
                <Text class="text-[10px] text-primary font-semibold">
                  {t("items.guide.nodeInUse")}
                </Text>
                <Text class="text-[10px] text-success font-medium">
                  {t("items.guide.nodeDisposed")}
                </Text>
              </View>

              <View class="flex-row gap-2.5 pt-1">
                <View class="flex-1 min-w-0 rounded-[8px] bg-primary/10 px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-primary">
                    {t("items.guide.phaseInUse")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("items.guide.phaseInUseDesc")}
                  </Text>
                </View>
                <View class="flex-1 min-w-0 rounded-[8px] bg-success/10 px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-success">
                    {t("items.guide.phaseDisposed")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("items.guide.phaseDisposedDesc")}
                  </Text>
                </View>
              </View>
            </View>

            <View
              testID="item-guide-entry"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("items.guide.entryTitle")}
              </Text>

              <View class="flex-row items-center gap-1.5">
                <View class="flex-1 min-w-0 rounded-[8px] border border-primary/30 bg-primary/10 px-2 py-2 items-center gap-0.5">
                  <Text class="text-[10px] font-semibold text-primary whitespace-nowrap">
                    {t("items.guide.step1Title")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground text-center leading-[13px]">
                    {t("items.guide.step1Desc")}
                  </Text>
                </View>
                <Text class="text-[12px] text-muted-foreground shrink-0">→</Text>
                <View class="flex-1 min-w-0 rounded-[8px] border border-border/80 bg-card px-2 py-2 items-center gap-0.5">
                  <Text class="text-[10px] font-semibold text-foreground whitespace-nowrap">
                    {t("items.guide.step2Title")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground text-center leading-[13px]">
                    {t("items.guide.step2Desc")}
                  </Text>
                </View>
                <Text class="text-[12px] text-muted-foreground shrink-0">→</Text>
                <View class="flex-1 min-w-0 rounded-[8px] border border-success/30 bg-success/10 px-2 py-2 items-center gap-0.5">
                  <Text class="text-[10px] font-semibold text-success whitespace-nowrap">
                    {t("items.guide.step3Title")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground text-center leading-[13px]">
                    {t("items.guide.step3Desc")}
                  </Text>
                </View>
              </View>

              <View class="rounded-[8px] bg-muted/60 px-2.5 py-2 gap-1">
                <Text class="text-[11px] text-foreground leading-[16px]">
                  {isPhoneTier() ? t("items.guide.entryRuleTouch") : t("items.guide.entryRule")}
                </Text>
                <Text class="text-[10px] text-muted-foreground leading-[14px]">
                  {t("items.guide.currencyRule")}
                </Text>
                <If when={!isPhoneTier()}>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("items.guide.shortcutRule")}
                  </Text>
                </If>
              </View>
            </View>

            <View
              testID="item-guide-scope"
              class="rounded-[12px] border border-border/80 bg-secondary/25 p-3.5 gap-2"
            >
              <Text class="text-[12px] font-semibold text-muted-foreground">
                {t("items.guide.scopeTitle")}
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
            testID="item-guide-footer-close"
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
