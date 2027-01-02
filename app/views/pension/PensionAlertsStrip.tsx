import { Canvas, Scroll, Text, View, type CanvasRenderingContext2D } from "nsh";
import { Button } from "nsh/base";
import { AppDialog, ModalCard, withAlpha } from "../../components";
import { t, type TranslationKey } from "nsh/i18n";
import { formatAmount, formatAmountFixed } from "../../money";
import { currencyByCode } from "../../state/referenceStore";
import { isPhoneTier, touchControlHeight } from "../../state/responsive";
import { themeToken } from "../../theme";
import type { PensionEstimate } from "../../types";
import {
  coverageScalePct,
  formatAgeText,
  formatPctRate,
  getArchivedBoundNames,
  getDeletedBoundNames,
} from "./pensionHelpers";

function drawTimelineChart(cx: CanvasRenderingContext2D, w: number, h: number): void {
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
  const midX = padX + usableW * 0.5;
  const endX = padX + usableW;
  const peakY = topY + 2;
  const startY = baseY - (baseY - topY) * 0.22;
  const endY = baseY - (baseY - topY) * 0.14;

  cx.beginPath();
  cx.moveTo(padX, baseY);
  cx.lineTo(endX, baseY);
  cx.strokeStyle = border;
  cx.lineWidth = 1.5;
  cx.stroke();

  cx.beginPath();
  cx.moveTo(padX, baseY);
  cx.lineTo(padX, startY);
  cx.quadraticCurveTo(padX + (midX - padX) * 0.58, startY - 6, midX, peakY);
  cx.lineTo(midX, baseY);
  cx.closePath();
  cx.fillStyle = withAlpha(primary, 0.14);
  cx.fill();

  cx.beginPath();
  cx.moveTo(padX, startY);
  cx.quadraticCurveTo(padX + (midX - padX) * 0.58, startY - 6, midX, peakY);
  cx.strokeStyle = primary;
  cx.lineWidth = 2.5;
  cx.lineCap = "round";
  cx.stroke();

  cx.beginPath();
  cx.moveTo(midX, baseY);
  cx.lineTo(midX, peakY);
  cx.quadraticCurveTo(midX + (endX - midX) * 0.52, peakY + 8, endX, endY);
  cx.lineTo(endX, baseY);
  cx.closePath();
  cx.fillStyle = withAlpha(success, 0.14);
  cx.fill();

  cx.beginPath();
  cx.moveTo(midX, peakY);
  cx.quadraticCurveTo(midX + (endX - midX) * 0.52, peakY + 8, endX, endY);
  cx.strokeStyle = success;
  cx.lineWidth = 2.5;
  cx.lineCap = "round";
  cx.stroke();

  cx.beginPath();
  cx.moveTo(midX, topY - 4);
  cx.lineTo(midX, baseY);
  cx.strokeStyle = withAlpha(primary, 0.35);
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
  drawDot(midX, peakY, primary, 4.5);
  drawDot(endX, endY, success, 3.5);
}

const SAMPLE_NOMINAL_CENTS = 2_374_700;
const SAMPLE_PV_CENTS = 1_377_500;

export function PensionMethodologyModal(props: {
  open: () => boolean;
  onClose: () => void;
  estimate?: () => PensionEstimate | null;
}) {
  const cny = () => currencyByCode("CNY");
  const liveEst = () => props.estimate?.() ?? null;

  const savingsIsZero = () => {
    const est = liveEst();
    return (
      est !== null &&
      (!est.personal_savings_enabled || est.personal_savings_monthly_nominal_cents === 0)
    );
  };

  const nominalCents = () => liveEst()?.total_monthly_nominal_cents ?? SAMPLE_NOMINAL_CENTS;
  const pvCents = () => liveEst()?.total_monthly_pv_cents ?? SAMPLE_PV_CENTS;
  const coverageRate = () => liveEst()?.total_expense_coverage_rate ?? null;

  const unsupportedKeys: TranslationKey[] = [
    "pension.methodology.unsupportedItems.enterpriseAnnuity",
    "pension.methodology.unsupportedItems.residentPension",
    "pension.methodology.unsupportedItems.transitionalPension",
    "pension.methodology.unsupportedItems.monteCarlo",
  ];

  return (
    <AppDialog
      name="pension-methodology"
      testID="pension-methodology-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="pension-methodology-modal-card" width={540}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between">
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("pension.methodology.title")}
          </Text>
          <Button
            class="w-8 h-8 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={props.onClose}
          >
            <Text class="text-[16px] text-muted-foreground">×</Text>
          </Button>
        </View>
        <Scroll class={isPhoneTier() ? "flex-1 min-h-0 px-4 py-3.5" : "max-h-[540px] px-5 py-4"}>
          <View class="gap-3.5 pb-2">
            <View
              testID="pension-methodology-sources"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-3"
            >
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
                  {t("pension.methodology.sourcesTitle")}
                </Text>
                <View class="px-2 h-5 rounded-full bg-secondary flex-row items-center shrink-0">
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                    {t("pension.methodology.sourcesSampleTag")}
                  </Text>
                </View>
              </View>

              <View class="h-3 w-full rounded-full bg-muted flex-row overflow-hidden">
                <View class="h-full bg-primary" style={{ width: "45%" }} />
                <View class="h-full bg-success" style={{ width: "35%" }} />
                <View class="h-full bg-warning" style={{ width: "20%" }} />
              </View>

              <View class="gap-2">
                <View class="flex-row items-start gap-2.5">
                  <View class="w-2.5 h-2.5 rounded-full bg-primary mt-1 shrink-0" />
                  <View class="flex-1 min-w-0 gap-0.5">
                    <Text class="text-[12px] font-semibold text-foreground">
                      {t("pension.result.baseLeg")}
                    </Text>
                    <Text class="text-[11px] text-muted-foreground leading-[16px]">
                      {t("pension.methodology.baseFormula")}
                    </Text>
                  </View>
                </View>

                <View class="flex-row items-start gap-2.5">
                  <View class="w-2.5 h-2.5 rounded-full bg-success mt-1 shrink-0" />
                  <View class="flex-1 min-w-0 gap-0.5">
                    <Text class="text-[12px] font-semibold text-foreground">
                      {t("pension.result.personalLeg")}
                    </Text>
                    <Text class="text-[11px] text-muted-foreground leading-[16px]">
                      {t("pension.methodology.personalFormula")}
                    </Text>
                    <Text class="text-[10px] text-muted-foreground/85 leading-[14px]">
                      {t("pension.methodology.divisorNote")}
                    </Text>
                  </View>
                </View>

                <View class="flex-row items-start gap-2.5">
                  <View class="w-2.5 h-2.5 rounded-full bg-warning mt-1 shrink-0" />
                  <View class="flex-1 min-w-0 gap-0.5">
                    <Text class="text-[12px] font-semibold text-foreground">
                      {t("pension.result.personalSavingsLeg")}
                    </Text>
                    <Text class="text-[11px] text-muted-foreground leading-[16px]">
                      {t("pension.methodology.savingsFormula")}
                    </Text>
                    <If when={savingsIsZero()}>
                      <Text class="text-[10px] text-muted-foreground/85 leading-[14px]">
                        {t("pension.methodology.savingsZeroHint")}
                      </Text>
                    </If>
                  </View>
                </View>
              </View>
            </View>

            <View
              testID="pension-methodology-timeline"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("pension.methodology.timelineTitle")}
              </Text>

              <View class="w-full" style={{ height: 84 }}>
                <Canvas
                  class="w-full h-full"
                  draw={(cx, size) => {
                    drawTimelineChart(cx, size.width, size.height);
                  }}
                />
              </View>

              <View class="flex-row items-center justify-between -mt-2 px-1">
                <Text class="text-[10px] text-primary font-medium">
                  {t("pension.methodology.nodeNow")}
                </Text>
                <Text class="text-[10px] text-primary font-semibold">
                  {t("pension.methodology.nodeRetire")}
                </Text>
                <Text class="text-[10px] text-success font-medium">
                  {t("pension.methodology.nodeExpectancy")}
                </Text>
              </View>

              <View class="flex-row gap-2.5 pt-1">
                <View class="flex-1 min-w-0 rounded-[8px] bg-primary/10 px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-primary">
                    {t("pension.methodology.phaseAccumulate")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("pension.methodology.phaseAccumulateDesc")}
                  </Text>
                </View>
                <View class="flex-1 min-w-0 rounded-[8px] bg-success/10 px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-success">
                    {t("pension.methodology.phasePayout")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("pension.methodology.phasePayoutDesc")}
                  </Text>
                </View>
              </View>
            </View>

            <View
              testID="pension-methodology-pv"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
                  {t("pension.methodology.pvTitle")}
                </Text>
                <View class="px-2 h-5 rounded-full bg-secondary flex-row items-center shrink-0">
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                    {liveEst() !== null
                      ? t("pension.methodology.pvSourceLive")
                      : t("pension.methodology.pvSourceSample")}
                  </Text>
                </View>
              </View>

              <View class="flex-row items-center gap-2">
                <View class="flex-1 min-w-0 rounded-[8px] bg-muted/60 px-2.5 py-2.5 gap-0.5">
                  <Text class="text-[10px] text-muted-foreground">
                    {t("pension.methodology.nominalLabel")}
                  </Text>
                  <Text class="text-[15px] font-semibold tabular-nums text-foreground whitespace-nowrap">
                    {formatAmountFixed(nominalCents(), cny())}
                  </Text>
                </View>
                <View class="items-center gap-0.5 shrink-0 px-0.5">
                  <Text class="text-[14px] text-primary leading-[14px]">→</Text>
                  <Text class="text-[9px] text-muted-foreground whitespace-nowrap">
                    {t("pension.methodology.pvArrow")}
                  </Text>
                </View>
                <View class="flex-1 min-w-0 rounded-[8px] border border-primary/30 bg-primary/10 px-2.5 py-2.5 gap-0.5">
                  <Text class="text-[10px] text-primary">{t("pension.methodology.pvLabel")}</Text>
                  <Text class="text-[15px] font-semibold tabular-nums text-primary whitespace-nowrap">
                    {formatAmountFixed(pvCents(), cny())}
                  </Text>
                </View>
              </View>

              <View class="rounded-[6px] bg-secondary/50 px-2.5 py-1.5">
                <Text class="text-[11px] text-foreground text-center">
                  {t("pension.methodology.coverageFormula")}
                </Text>
              </View>
            </View>

            <View
              testID="pension-methodology-coverage"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[13px] font-semibold text-foreground">
                  {t("pension.methodology.coverageScaleTitle")}
                </Text>
                <If when={coverageRate() !== null}>
                  <Text class="text-[11px] font-semibold text-primary tabular-nums">
                    {t("pension.methodology.coverageCurrent", {
                      rate: formatPctRate(coverageRate()!),
                    })}
                  </Text>
                </If>
              </View>

              <View class="gap-1">
                <View class="h-5 w-full rounded-[6px] overflow-hidden flex-row relative">
                  <View
                    class="bg-destructive/25 items-center justify-center"
                    style={{ width: "36.6%" }}
                  >
                    <Text class="text-[10px] text-destructive">55%</Text>
                  </View>
                  <View class="bg-warning/25 items-center justify-center" style={{ width: "10%" }}>
                    <Text class="text-[10px] text-warning">70%</Text>
                  </View>
                  <View class="bg-success/25 items-center justify-center" style={{ width: "20%" }}>
                    <Text class="text-[10px] text-success">100%</Text>
                  </View>
                  <View class="bg-success/15 flex-1 items-center justify-center">
                    <Text class="text-[10px] text-success">150%</Text>
                  </View>
                  <If when={coverageRate() !== null}>
                    <View
                      class="w-[3px] h-5 bg-foreground rounded-full"
                      style={{
                        position: "absolute",
                        left: `${Math.max(1, Math.min(98, coverageScalePct(coverageRate()!)))}%`,
                        top: 0,
                      }}
                    />
                  </If>
                </View>

                <View class="flex-row flex-wrap items-center gap-3 pt-0.5">
                  <View class="flex-row items-center gap-1">
                    <View class="w-2 h-2 rounded-full bg-destructive" />
                    <Text class="text-[10px] text-muted-foreground">
                      {t("pension.methodology.tierTightShort")}
                    </Text>
                  </View>
                  <View class="flex-row items-center gap-1">
                    <View class="w-2 h-2 rounded-full bg-warning" />
                    <Text class="text-[10px] text-muted-foreground">
                      {t("pension.methodology.tierBalancedShort")}
                    </Text>
                  </View>
                  <View class="flex-row items-center gap-1">
                    <View class="w-2 h-2 rounded-full bg-success" />
                    <Text class="text-[10px] text-muted-foreground">
                      {t("pension.methodology.tierComfortableShort")}
                    </Text>
                  </View>
                </View>
              </View>
            </View>

            <View
              testID="pension-methodology-scope"
              class="rounded-[12px] border border-border/80 bg-secondary/25 p-3.5 gap-2"
            >
              <Text class="text-[12px] font-semibold text-muted-foreground">
                {t("pension.methodology.unsupportedTitle")}
              </Text>
              <View class="gap-1.5">
                <Each of={unsupportedKeys} key={(k) => k}>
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
              <View class="border-t border-border/50 pt-2 gap-0.5">
                <Text class="text-[11px] text-muted-foreground leading-[16px]">
                  {t("pension.netWorthIsolation")}
                </Text>
                <Text class="text-[11px] text-muted-foreground leading-[16px]">
                  {t("pension.methodology.natureBody")}
                </Text>
              </View>
            </View>
          </View>
        </Scroll>
        <View class="shrink-0 px-4 py-3 border-t border-border flex-row justify-end">
          <Button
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

export function hasPensionAlerts(est: PensionEstimate): boolean {
  return (
    est.insufficient_contribution_years ||
    est.flexible_employment_monthly_cents_at_switch !== null ||
    est.life_expectancy_not_greater_than_retirement ||
    getArchivedBoundNames(est).length > 0 ||
    getDeletedBoundNames(est).length > 0 ||
    est.unpriced_holdings_count > 0
  );
}

export function PensionAlertsStrip(props: {
  estimate: () => PensionEstimate;
  showFixActions?: boolean;
  onGoToStep?: (step: 1 | 2 | 3) => void;
}) {
  const cny = () => currencyByCode("CNY");
  const archived = () => getArchivedBoundNames(props.estimate());
  const deleted = () => getDeletedBoundNames(props.estimate());

  return (
    <If when={hasPensionAlerts(props.estimate())}>
      <View testID="pension-alerts-strip" class="gap-2">
        <If when={props.estimate().insufficient_contribution_years}>
          <View
            testID="pension-insufficient-years-alert"
            class="rounded-[8px] border border-warning/40 bg-warning/10 p-3 flex-row items-center justify-between gap-2"
          >
            <View class="flex-1 gap-1">
              <Text class="text-[12px] font-semibold text-warning">
                {t("pension.result.insufficientYears", {
                  shortfall: props.estimate().shortfall_months,
                })}
              </Text>
              <If when={props.estimate().delayed_fulfillment !== null}>
                <Text class="text-[12px] text-warning">
                  {t("pension.result.delayedFulfillmentHint", {
                    ym: props.estimate().delayed_fulfillment!.delayed_retirement_year_month,
                    age: formatAgeText(
                      props.estimate().delayed_fulfillment!.delayed_retirement_age_years,
                      props.estimate().delayed_fulfillment!.delayed_retirement_age_months,
                    ),
                    nominal: formatAmount(
                      props.estimate().delayed_fulfillment!.basic_pension_nominal_cents,
                      cny(),
                    ),
                    pv: formatAmount(
                      props.estimate().delayed_fulfillment!.basic_pension_pv_cents,
                      cny(),
                    ),
                  })}
                </Text>
              </If>
            </View>
            <If when={props.showFixActions && props.onGoToStep}>
              <Button
                class="h-7 px-2.5 rounded-[6px] border border-warning/40 bg-card items-center justify-center"
                onPress={() => props.onGoToStep?.(1)}
              >
                <Text class="text-[11px] text-warning">{t("pension.actions.goToSetupStep")}</Text>
              </Button>
            </If>
          </View>
        </If>

        <If when={props.estimate().flexible_employment_monthly_cents_at_switch !== null}>
          <View
            testID="pension-flexible-monthly-hint"
            class="rounded-[8px] border border-info/40 bg-info/10 p-3"
          >
            <Text class="text-[12px] text-foreground">
              {t("pension.result.flexibleMonthlyHint", {
                amount: formatAmount(
                  props.estimate().flexible_employment_monthly_cents_at_switch ?? 0,
                  cny(),
                ),
              })}
            </Text>
          </View>
        </If>

        <If when={props.estimate().life_expectancy_not_greater_than_retirement}>
          <View
            testID="pension-life-expectancy-alert"
            class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-3 flex-row items-center justify-between gap-2"
          >
            <Text class="text-[12px] text-destructive flex-1">
              {t("pension.result.lifeExpectancyInvalid")}
            </Text>
            <If when={props.showFixActions && props.onGoToStep}>
              <Button
                class="h-7 px-2.5 rounded-[6px] border border-destructive/40 bg-card items-center justify-center"
                onPress={() => props.onGoToStep?.(3)}
              >
                <Text class="text-[11px] text-destructive">
                  {t("pension.actions.goToSetupStep")}
                </Text>
              </Button>
            </If>
          </View>
        </If>

        <If when={archived().length > 0}>
          <View
            testID="pension-archived-bound-alert"
            class="rounded-[8px] border border-warning/40 bg-warning/10 p-3"
          >
            <Text class="text-[12px] text-warning">
              {t("pension.result.archivedBoundWarning", { names: archived().join("、") })}
            </Text>
          </View>
        </If>

        <If when={deleted().length > 0}>
          <View
            testID="pension-deleted-bound-alert"
            class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-3"
          >
            <Text class="text-[12px] text-destructive">
              {t("pension.result.deletedBoundWarning", { names: deleted().join("、") })}
            </Text>
          </View>
        </If>

        <If when={props.estimate().unpriced_holdings_count > 0}>
          <View
            testID="pension-unpriced-alert"
            class="rounded-[8px] border border-warning/40 bg-warning/10 p-3"
          >
            <Text class="text-[12px] text-warning">
              {t("pension.result.unpricedHoldingsHint", {
                count: props.estimate().unpriced_holdings_count,
              })}
            </Text>
          </View>
        </If>
      </View>
    </If>
  );
}
