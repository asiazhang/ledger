import { signal, Text, View, type ViewStyle } from "nsh";
import { Button } from "nsh/base";
import { t } from "nsh/i18n";
import { AMOUNT_PRIVACY_MASK, amountPrivacyEnabled, formatAmountFixed } from "../../money";
import { currencyByCode } from "../../state/referenceStore";
import { isPhoneTier } from "../../state/responsive";
import type { PensionEstimate, PensionProfileInput } from "../../types";
import {
  buildBreakdownLegs,
  coverageScalePct,
  formatAgeText,
  formatCountdownText,
  formatDurationMonths,
  formatPctRate,
  formatShare,
  futurePathSummaryText,
  pctValue,
  tierBadgeClass,
  tierLabel,
} from "./pensionHelpers";

export function PensionResultVisuals(props: {
  estimate: () => PensionEstimate;
  profile?: () => PensionProfileInput | null;
  allowGoalAction?: boolean;
  allowStepShortcuts?: boolean;
  onGoToStep?: (step: 1 | 2 | 3) => void;
  onGoToSavingsGoal?: () => void;
}) {
  const cny = () => currencyByCode("CNY");
  const est = () => props.estimate();
  const legs = () => buildBreakdownLegs(est());
  const coverageScaleWidth = signal(0);
  const coveragePillWidth = signal(0);

  const comparisonMax = () =>
    Math.max(
      est().projected_pre_retirement_monthly_expense_nominal_cents ?? 0,
      est().total_monthly_nominal_cents,
      est().projected_local_avg_wage_cents,
      1,
    );

  const hasCoverage = () =>
    est().basic_expense_coverage_rate !== null &&
    est().total_expense_coverage_rate !== null &&
    est().basic_expense_coverage_tier !== null &&
    est().total_expense_coverage_tier !== null;

  const currentCoverageRate = () =>
    est().personal_savings_enabled
      ? est().total_expense_coverage_rate!
      : est().basic_expense_coverage_rate!;

  const coverageMarkerPct = (rate: number) => Math.max(1, Math.min(99, coverageScalePct(rate)));

  const coverageMarkerStyle = (rate: number, widthPx: number): ViewStyle => {
    const pct = coverageMarkerPct(rate);
    const barW = coverageScaleWidth();
    if (barW > 0) {
      return {
        position: "absolute",
        left: Math.max(0, Math.min(barW - widthPx, (barW * pct) / 100 - widthPx / 2)),
        top: 0,
      };
    }
    return {
      position: "absolute",
      left: `${pct}%`,
      top: 0,
    };
  };

  const coveragePillStyle = (rate: number): ViewStyle => {
    const pct = coverageMarkerPct(rate);
    const barW = coverageScaleWidth();
    const pillW = coveragePillWidth();
    if (barW > 0 && pillW > 0) {
      const center = (barW * pct) / 100;
      return {
        position: "absolute",
        left: Math.max(0, Math.min(barW - pillW, center - pillW / 2)),
        top: 0,
      };
    }
    if (pct < 16) return { position: "absolute", left: "0%", top: 0 };
    if (pct > 84) return { position: "absolute", right: "0%", top: 0 };
    return {
      position: "absolute",
      left: `${Math.max(0, Math.min(76, pct - 10))}%`,
      top: 0,
    };
  };

  const coveragePillText = () =>
    est().personal_savings_enabled
      ? t("pension.overview.coverageMarkerTotal", {
          rate: formatPctRate(est().total_expense_coverage_rate!),
        })
      : t("pension.overview.coverageMarkerBasic", {
          rate: formatPctRate(est().basic_expense_coverage_rate!),
        });

  const surplusClass = () => {
    const s = est().monthly_surplus_pv_cents;
    if (s === null) return "text-foreground";
    if (s > 0) return "text-success";
    if (s < 0) return "text-warning";
    return "text-foreground";
  };

  const surplusText = () => {
    if (amountPrivacyEnabled()) return AMOUNT_PRIVACY_MASK;
    const s = est().monthly_surplus_pv_cents ?? 0;
    if (s > 0) return `+${formatAmountFixed(s, cny())}`;
    if (s < 0) return `-${formatAmountFixed(-s, cny())}`;
    return formatAmountFixed(0, cny());
  };

  const pvSubText = () =>
    est().already_retired
      ? t("pension.overview.kpiAlreadyRetiredSub", {
          amount: formatAmountFixed(est().total_monthly_pv_cents, cny()),
        })
      : t("pension.overview.kpiPvSub", {
          amount: formatAmountFixed(est().total_monthly_pv_cents, cny()),
        });

  const coverageSubText = () =>
    est().personal_savings_enabled && est().basic_expense_coverage_rate !== null
      ? t("pension.overview.kpiReplacementBasicSub", {
          rate: formatPctRate(est().basic_expense_coverage_rate!),
        })
      : t("pension.result.coverageBasicOnly");

  return (
    <View class="gap-3">
      <If
        when={isPhoneTier()}
        else={
          <View testID="pension-kpi-strip" class="flex-row flex-wrap gap-3">
            <View
              testID="pension-nominal-hero"
              class="flex-1 min-w-[200px] rounded-[12px] border border-border bg-card p-3.5 gap-1"
            >
              <Text class="text-[11px] text-muted-foreground">
                {t("pension.overview.kpiNominalMonthly")}
              </Text>
              <Text class="text-[22px] font-semibold text-foreground tabular-nums">
                {formatAmountFixed(est().total_monthly_nominal_cents, cny())}
              </Text>
              <Text testID="pension-pv-hero" class="text-[11px] text-muted-foreground tabular-nums">
                {pvSubText()}
              </Text>
            </View>

            <View
              testID="pension-retirement-kpi"
              class="flex-1 min-w-[200px] rounded-[12px] border border-border bg-card p-3.5 gap-1"
            >
              <Text class="text-[11px] text-muted-foreground">
                {t("pension.overview.kpiRetirementTime")}
              </Text>
              <Text class="text-[22px] font-semibold text-foreground tabular-nums">
                {est().schedule.effective_retirement_year_month}
              </Text>
              <Text class="text-[11px] text-muted-foreground">
                {formatAgeText(
                  est().schedule.effective_age_years,
                  est().schedule.effective_age_months,
                )}{" "}
                · {formatCountdownText(est().months_to_retirement, est().already_retired)}
              </Text>
            </View>

            <View
              testID="pension-coverage-kpi"
              class="flex-1 min-w-[200px] rounded-[12px] border border-border bg-card p-3.5 gap-1"
            >
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[11px] text-muted-foreground">
                  {t("pension.overview.kpiExpenseCoverageRate")}
                </Text>
                <If when={hasCoverage()}>
                  <View
                    class={`rounded-[5px] px-1.5 py-0.5 ${tierBadgeClass(est().total_expense_coverage_tier!)}`}
                  >
                    <Text class="text-[10px]">{tierLabel(est().total_expense_coverage_tier!)}</Text>
                  </View>
                </If>
              </View>
              <If
                when={hasCoverage()}
                else={
                  <View class="gap-1">
                    <Text class="text-[18px] font-semibold text-muted-foreground">
                      {t("pension.overview.kpiNotSet")}
                    </Text>
                    <If when={props.allowStepShortcuts && props.onGoToStep}>
                      <Button onPress={() => props.onGoToStep?.(3)}>
                        <Text class="text-[11px] text-primary">
                          {t("pension.actions.goToSetupStep")}
                        </Text>
                      </Button>
                    </If>
                  </View>
                }
              >
                <Text class="text-[22px] font-semibold text-foreground tabular-nums">
                  {formatPctRate(est().total_expense_coverage_rate!)}
                </Text>
                <Text class="text-[11px] text-muted-foreground">{coverageSubText()}</Text>
              </If>
            </View>

            <View
              testID="pension-balance-kpi"
              class="flex-1 min-w-[200px] rounded-[12px] border border-border bg-card p-3.5 gap-1"
            >
              <Text class="text-[11px] text-muted-foreground">
                {t("pension.overview.kpiMonthlyBalance")}
              </Text>
              <If
                when={est().monthly_surplus_pv_cents !== null}
                else={
                  <Text class="text-[18px] font-semibold text-muted-foreground">
                    {t("pension.overview.kpiNotSet")}
                  </Text>
                }
              >
                <Text class={`text-[22px] font-semibold tabular-nums ${surplusClass()}`}>
                  {surplusText}
                </Text>
                <Text class="text-[11px] text-muted-foreground tabular-nums">
                  {t("pension.overview.kpiBalanceTargetSub", {
                    amount: formatAmountFixed(
                      est().projected_pre_retirement_monthly_expense_pv_cents ?? 0,
                      cny(),
                    ),
                  })}
                </Text>
              </If>
            </View>
          </View>
        }
      >
        <View
          testID="pension-kpi-strip"
          class="rounded-[12px] border border-border bg-card p-4 gap-3"
        >
          <View testID="pension-nominal-hero" class="gap-1">
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-[12px] text-muted-foreground flex-1 min-w-0 truncate">
                {t("pension.overview.kpiNominalMonthly")}
              </Text>
              <If when={hasCoverage()}>
                <View
                  class={`rounded-[5px] px-1.5 py-0.5 shrink-0 ${tierBadgeClass(est().total_expense_coverage_tier!)}`}
                >
                  <Text class="text-[10px] whitespace-nowrap">
                    {tierLabel(est().total_expense_coverage_tier!)}
                  </Text>
                </View>
              </If>
            </View>
            <Text class="text-[26px] font-semibold text-foreground tabular-nums">
              {formatAmountFixed(est().total_monthly_nominal_cents, cny())}
            </Text>
            <Text testID="pension-pv-hero" class="text-[11px] text-muted-foreground tabular-nums">
              {pvSubText()}
            </Text>
          </View>

          <View class="border-t border-border/50 pt-2.5 flex-row gap-3">
            <View testID="pension-retirement-kpi" class="flex-1 min-w-0 gap-0.5">
              <Text class="text-[11px] text-muted-foreground">
                {t("pension.overview.kpiRetirementTime")}
              </Text>
              <Text class="text-[16px] font-semibold text-foreground tabular-nums">
                {est().schedule.effective_retirement_year_month}
              </Text>
              <Text class="text-[10px] text-muted-foreground">
                {formatAgeText(
                  est().schedule.effective_age_years,
                  est().schedule.effective_age_months,
                )}{" "}
                · {formatCountdownText(est().months_to_retirement, est().already_retired)}
              </Text>
            </View>

            <View testID="pension-coverage-kpi" class="flex-1 min-w-0 gap-0.5">
              <Text class="text-[11px] text-muted-foreground">
                {t("pension.overview.kpiExpenseCoverageRate")}
              </Text>
              <If
                when={hasCoverage()}
                else={
                  <View class="gap-0.5">
                    <Text class="text-[15px] font-semibold text-muted-foreground">
                      {t("pension.overview.kpiNotSet")}
                    </Text>
                    <If when={props.allowStepShortcuts && props.onGoToStep}>
                      <Button onPress={() => props.onGoToStep?.(3)}>
                        <Text class="text-[11px] text-primary">
                          {t("pension.actions.goToSetupStep")}
                        </Text>
                      </Button>
                    </If>
                  </View>
                }
              >
                <Text class="text-[16px] font-semibold text-foreground tabular-nums">
                  {formatPctRate(est().total_expense_coverage_rate!)}
                </Text>
                <Text class="text-[10px] text-muted-foreground">{coverageSubText()}</Text>
              </If>
            </View>
          </View>

          <View
            testID="pension-balance-kpi"
            class="border-t border-border/50 pt-2.5 flex-row items-center justify-between gap-2"
          >
            <View class="gap-0.5 flex-1 min-w-0">
              <Text class="text-[11px] text-muted-foreground">
                {t("pension.overview.kpiMonthlyBalance")}
              </Text>
              <If when={est().monthly_surplus_pv_cents !== null}>
                <Text class="text-[10px] text-muted-foreground tabular-nums">
                  {t("pension.overview.kpiBalanceTargetSub", {
                    amount: formatAmountFixed(
                      est().projected_pre_retirement_monthly_expense_pv_cents ?? 0,
                      cny(),
                    ),
                  })}
                </Text>
              </If>
            </View>
            <If
              when={est().monthly_surplus_pv_cents !== null}
              else={
                <Text class="text-[15px] font-semibold text-muted-foreground shrink-0">
                  {t("pension.overview.kpiNotSet")}
                </Text>
              }
            >
              <Text class={`text-[18px] font-semibold tabular-nums shrink-0 ${surplusClass()}`}>
                {surplusText}
              </Text>
            </If>
          </View>
        </View>
      </If>

      <View class={isPhoneTier() ? "flex-col gap-3" : "flex-row flex-wrap gap-3"}>
        <View
          testID="pension-breakdown-card"
          class={
            isPhoneTier()
              ? "rounded-[12px] border border-border bg-card p-3.5 gap-2.5"
              : "flex-1 min-w-[300px] rounded-[12px] border border-border bg-card p-4 gap-3"
          }
        >
          <Text class="text-[14px] font-semibold text-foreground">
            {t("pension.overview.breakdownVisualTitle")}
          </Text>
          <View class="h-3 w-full rounded-[6px] bg-muted flex-row overflow-hidden">
            <Each of={legs()} key={(leg) => leg.testid}>
              {(leg) => (
                <View class={leg().barClass} style={{ width: `${pctValue(leg().share, 1)}%` }} />
              )}
            </Each>
          </View>
          <View class="gap-2">
            <Each of={legs()} key={(leg) => leg.testid}>
              {(leg) => {
                const isZero = () =>
                  leg().nominalCents === 0 && leg().pvCents === 0 && leg().share === 0;
                return (
                  <View
                    testID={leg().testid}
                    class="flex-row items-center justify-between gap-2 border-b border-border/40 pb-1.5"
                  >
                    <View class="flex-row items-center gap-2 flex-1 min-w-0">
                      <View class={`w-2.5 h-2.5 rounded-full shrink-0 ${leg().dotClass}`} />
                      <Text
                        class={`text-[12px] truncate flex-1 min-w-0 ${
                          isZero() ? "text-muted-foreground" : "text-foreground"
                        }`}
                      >
                        {leg().label}
                      </Text>
                    </View>
                    <View class="items-end shrink-0">
                      <Text
                        class={`text-[12px] font-semibold tabular-nums whitespace-nowrap ${
                          isZero() ? "text-muted-foreground" : "text-foreground"
                        }`}
                      >
                        {formatAmountFixed(leg().nominalCents, cny())}
                      </Text>
                      <Text class="text-[10px] text-muted-foreground tabular-nums whitespace-nowrap">
                        {t("pension.overview.breakdownPvSub", {
                          amount: formatAmountFixed(leg().pvCents, cny()),
                        })}
                      </Text>
                    </View>
                    <View class="w-[38px] items-end shrink-0">
                      <Text class="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                        {formatShare(leg().share)}
                      </Text>
                    </View>
                  </View>
                );
              }}
            </Each>
          </View>
          <Text class="text-[11px] text-muted-foreground">
            {t("pension.result.divisorMonths")}：
            {t("pension.result.monthsUnit", { n: est().schedule.divisor_months })}
          </Text>
        </View>

        <View
          testID="pension-comparison-card"
          class={
            isPhoneTier()
              ? "rounded-[12px] border border-border bg-card p-3.5 gap-2.5"
              : "flex-1 min-w-[300px] rounded-[12px] border border-border bg-card p-4 gap-3"
          }
        >
          <Text class="text-[14px] font-semibold text-foreground">
            {t("pension.result.comparisonTitle")}
          </Text>

          <If when={est().projected_pre_retirement_monthly_expense_nominal_cents !== null}>
            <View testID="pension-compare-pre-income" class="gap-1">
              <View class="flex-row items-baseline justify-between gap-2 min-w-0">
                <Text class="text-[12px] text-muted-foreground flex-1 min-w-0">
                  {t("pension.result.comparisonPreIncome")}
                </Text>
                <Text class="text-[12px] font-semibold text-foreground tabular-nums shrink-0 whitespace-nowrap">
                  {formatAmountFixed(
                    est().projected_pre_retirement_monthly_expense_nominal_cents ?? 0,
                    cny(),
                  )}
                </Text>
              </View>
              <View class="h-3 rounded-[5px] bg-muted overflow-hidden">
                <View
                  class="h-full bg-muted-foreground/45"
                  style={{
                    width: `${pctValue(est().projected_pre_retirement_monthly_expense_nominal_cents ?? 0, comparisonMax())}%`,
                  }}
                />
              </View>
            </View>
          </If>

          <View testID="pension-compare-post-pension" class="gap-1">
            <View class="flex-row items-baseline justify-between gap-2 min-w-0">
              <Text class="text-[12px] text-muted-foreground flex-1 min-w-0">
                {t("pension.result.comparisonPostPension")}
              </Text>
              <Text class="text-[12px] font-semibold text-foreground tabular-nums shrink-0 whitespace-nowrap">
                {formatAmountFixed(est().total_monthly_nominal_cents, cny())}
              </Text>
            </View>
            <View class="h-3 rounded-[5px] bg-muted flex-row overflow-hidden">
              <View
                class="h-full bg-primary"
                style={{
                  width: `${pctValue(est().basic_pension_base_nominal_cents, comparisonMax())}%`,
                }}
              />
              <View
                class="h-full bg-success"
                style={{
                  width: `${pctValue(est().basic_pension_personal_nominal_cents, comparisonMax())}%`,
                }}
              />
              <If when={est().personal_savings_enabled}>
                <View
                  class="h-full bg-warning"
                  style={{
                    width: `${pctValue(est().personal_savings_monthly_nominal_cents, comparisonMax())}%`,
                  }}
                />
              </If>
            </View>
          </View>

          <View testID="pension-compare-local-wage" class="gap-1">
            <View class="flex-row items-baseline justify-between gap-2 min-w-0">
              <Text class="text-[12px] text-muted-foreground flex-1 min-w-0">
                {t("pension.result.comparisonLocalWage")}
              </Text>
              <Text class="text-[12px] font-semibold text-foreground tabular-nums shrink-0 whitespace-nowrap">
                {formatAmountFixed(est().projected_local_avg_wage_cents, cny())}
              </Text>
            </View>
            <View class="h-3 rounded-[5px] bg-muted overflow-hidden">
              <View
                class="h-full bg-muted-foreground/45"
                style={{
                  width: `${pctValue(est().projected_local_avg_wage_cents, comparisonMax())}%`,
                }}
              />
            </View>
          </View>
        </View>
      </View>

      <If when={hasCoverage()}>
        <View
          testID="pension-coverage-card"
          class={
            isPhoneTier()
              ? "rounded-[12px] border border-border bg-card p-3.5 gap-2.5"
              : "rounded-[12px] border border-border bg-card p-4 gap-3"
          }
        >
          <Text class="text-[14px] font-semibold text-foreground">
            {t("pension.result.coverageTitle")}
          </Text>
          <View class="gap-1">
            <If when={!amountPrivacyEnabled()}>
              <View class="relative h-[22px] w-full">
                <View
                  testID="pension-coverage-marker-label"
                  class="rounded-full bg-primary px-2 py-0.5 flex-row items-center gap-1"
                  style={coveragePillStyle(currentCoverageRate())}
                  onLayout={(e) => {
                    const next = e.bounds.size.width;
                    if (next > 0 && next !== coveragePillWidth()) coveragePillWidth.set(next);
                  }}
                >
                  <Text class="text-[10px] font-semibold text-primary-foreground tabular-nums whitespace-nowrap">
                    {coveragePillText()}
                  </Text>
                </View>
              </View>
            </If>
            <View
              testID="pension-coverage-scale"
              class="relative w-full py-1"
              onLayout={(e) => {
                const next = e.bounds.size.width;
                if (next > 0 && next !== coverageScaleWidth()) coverageScaleWidth.set(next);
              }}
            >
              <View class="h-4 w-full rounded-[6px] overflow-hidden flex-row">
                <View class="bg-destructive/25 h-full" style={{ width: "36.6%" }} />
                <View class="bg-warning/25 h-full" style={{ width: "10%" }} />
                <View class="bg-success/25 h-full" style={{ width: "20%" }} />
                <View class="bg-success/15 h-full flex-1" />
              </View>
              <If when={!amountPrivacyEnabled()}>
                <View
                  testID="pension-coverage-marker-current"
                  class="w-[3px] h-6 rounded-full bg-primary"
                  style={coverageMarkerStyle(currentCoverageRate(), 3)}
                >
                  <View
                    class="w-2.5 h-2.5 rounded-full bg-primary border border-card"
                    style={{ position: "absolute", left: -3.5, top: -3 }}
                  />
                </View>
              </If>
            </View>
            <View class="relative h-4 w-full">
              <Text
                class="text-[10px] text-muted-foreground tabular-nums"
                style={{ position: "absolute", left: "0%", top: 0 }}
              >
                0%
              </Text>
              <View
                class="items-end pr-0.5"
                style={{ position: "absolute", left: "0%", width: "36.6%", top: 0 }}
              >
                <Text class="text-[10px] text-destructive tabular-nums">55%</Text>
              </View>
              <Text
                class="text-[10px] text-warning tabular-nums pl-0.5"
                style={{ position: "absolute", left: "46.6%", top: 0 }}
              >
                70%
              </Text>
              <Text
                class="text-[10px] text-success tabular-nums pl-0.5"
                style={{ position: "absolute", left: "66.6%", top: 0 }}
              >
                100%
              </Text>
              <Text
                class="text-[10px] text-success tabular-nums"
                style={{ position: "absolute", right: "0%", top: 0 }}
              >
                150%
              </Text>
            </View>
            <View class="flex-row flex-wrap items-center justify-between gap-2 pt-1">
              <View class="flex-row items-center gap-1.5">
                <If when={!est().personal_savings_enabled}>
                  <View class="w-2 h-2 rounded-full bg-primary" />
                </If>
                <Text
                  testID="pension-coverage-basic"
                  class="text-[12px] text-foreground tabular-nums"
                >
                  {t("pension.result.coverageBasicOnly")}：
                  {formatPctRate(est().basic_expense_coverage_rate!)}
                </Text>
              </View>
              <If when={est().personal_savings_enabled}>
                <View class="flex-row items-center gap-1.5">
                  <View class="w-2 h-2 rounded-full bg-primary" />
                  <Text
                    testID="pension-coverage-total"
                    class="text-[12px] font-semibold text-primary tabular-nums"
                  >
                    {t("pension.result.coverageWithSavings")}：
                    {formatPctRate(est().total_expense_coverage_rate!)}
                  </Text>
                </View>
              </If>
            </View>
          </View>
        </View>
      </If>

      <If when={est().monthly_surplus_pv_cents !== null}>
        <View
          testID="pension-gap-card"
          class={
            isPhoneTier()
              ? "rounded-[12px] border border-border bg-card p-3.5 gap-2"
              : "rounded-[12px] border border-border bg-card p-4 gap-2"
          }
        >
          <Text class="text-[14px] font-semibold text-foreground">
            {t("pension.result.gapTitle")}
          </Text>
          <If when={est().monthly_surplus_pv_cents! > 0}>
            <Text testID="pension-gap-surplus" class="text-[13px] text-success">
              {t("pension.result.gapSurplus", {
                amount: formatAmountFixed(est().monthly_surplus_pv_cents!, cny()),
              })}
            </Text>
          </If>
          <If when={est().monthly_surplus_pv_cents! === 0}>
            <Text class="text-[13px] text-info">{t("pension.result.gapBalanced")}</Text>
          </If>
          <If when={est().monthly_surplus_pv_cents! < 0}>
            <View testID="pension-gap-shortfall" class="gap-2">
              <Text class="text-[13px] font-semibold text-warning">
                {t("pension.result.gapShortfall", {
                  amount: formatAmountFixed(-est().monthly_surplus_pv_cents!, cny()),
                })}
              </Text>
              <If
                when={
                  est().reserve_gap_pv_cents !== null && est().reserve_gap_nominal_cents !== null
                }
              >
                <Text class="text-[12px] text-muted-foreground">
                  {t("pension.result.gapReservePrompt", {
                    pv: formatAmountFixed(est().reserve_gap_pv_cents!, cny()),
                    nominal: formatAmountFixed(est().reserve_gap_nominal_cents!, cny()),
                  })}
                </Text>
              </If>
              <If when={props.allowGoalAction && props.onGoToSavingsGoal}>
                <View class="flex-row">
                  <Button
                    testID="pension-go-savings-goal"
                    class="h-8 px-3 rounded-[6px] bg-primary hover:bg-primary/90 items-center justify-center"
                    onPress={props.onGoToSavingsGoal}
                  >
                    <Text class="text-[12px] text-primary-foreground">
                      {t("pension.result.gapGoToSavingsGoal")}
                    </Text>
                  </Button>
                </View>
              </If>
            </View>
          </If>
        </View>
      </If>

      <View
        testID="pension-milestones-card"
        class={
          isPhoneTier()
            ? "rounded-[12px] border border-border bg-card p-3.5 gap-2.5"
            : "rounded-[12px] border border-border bg-card p-4 gap-3"
        }
      >
        <Text class="text-[14px] font-semibold text-foreground">
          {t("pension.overview.milestoneTitle")}
        </Text>
        <If
          when={isPhoneTier()}
          else={
            <View class="flex-row flex-wrap gap-3">
              <View class="flex-1 min-w-[200px] rounded-[8px] bg-muted/40 p-3 gap-1">
                <Text class="text-[11px] text-muted-foreground">
                  {t("pension.overview.milestoneYearsLabel")}
                </Text>
                <Text class="text-[13px] text-foreground tabular-nums">
                  {formatDurationMonths(est().current_contributed_months)} →{" "}
                  {formatDurationMonths(est().total_contributed_months_at_retirement)}
                </Text>
              </View>
              <View class="flex-1 min-w-[200px] rounded-[8px] bg-muted/40 p-3 gap-1">
                <Text class="text-[11px] text-muted-foreground">
                  {t("pension.overview.milestoneAccountLabel")}
                </Text>
                <Text class="text-[13px] text-foreground tabular-nums">
                  {formatAmountFixed(est().current_personal_account_cents, cny())} →{" "}
                  {formatAmountFixed(est().projected_personal_account_cents, cny())}
                </Text>
              </View>
              <If when={est().personal_savings_enabled}>
                <View
                  testID="pension-projected-savings"
                  class="flex-1 min-w-[200px] rounded-[8px] bg-muted/40 p-3 gap-1"
                >
                  <Text class="text-[11px] text-muted-foreground">
                    {t("pension.overview.milestoneSavingsLabel")}
                  </Text>
                  <Text class="text-[13px] text-foreground tabular-nums">
                    {formatAmountFixed(est().current_personal_savings_cents, cny())} →{" "}
                    {formatAmountFixed(est().projected_personal_savings_cents, cny())}
                  </Text>
                </View>
              </If>
            </View>
          }
        >
          <View class="gap-2">
            <View class="flex-row items-baseline justify-between gap-2 border-b border-border/40 pb-2">
              <Text class="text-[12px] text-muted-foreground shrink-0">
                {t("pension.overview.milestoneYearsLabel")}
              </Text>
              <Text class="text-[12px] font-medium text-foreground tabular-nums text-right flex-1 min-w-0">
                {formatDurationMonths(est().current_contributed_months)} →{" "}
                {formatDurationMonths(est().total_contributed_months_at_retirement)}
              </Text>
            </View>
            <View class="flex-row items-baseline justify-between gap-2 border-b border-border/40 pb-2">
              <Text class="text-[12px] text-muted-foreground shrink-0">
                {t("pension.overview.milestoneAccountLabel")}
              </Text>
              <Text class="text-[12px] font-medium text-foreground tabular-nums text-right flex-1 min-w-0">
                {formatAmountFixed(est().current_personal_account_cents, cny())} →{" "}
                {formatAmountFixed(est().projected_personal_account_cents, cny())}
              </Text>
            </View>
            <If when={est().personal_savings_enabled}>
              <View
                testID="pension-projected-savings"
                class="flex-row items-baseline justify-between gap-2 border-b border-border/40 pb-2"
              >
                <Text class="text-[12px] text-muted-foreground shrink-0">
                  {t("pension.overview.milestoneSavingsLabel")}
                </Text>
                <Text class="text-[12px] font-medium text-foreground tabular-nums text-right flex-1 min-w-0">
                  {formatAmountFixed(est().current_personal_savings_cents, cny())} →{" "}
                  {formatAmountFixed(est().projected_personal_savings_cents, cny())}
                </Text>
              </View>
            </If>
          </View>
        </If>
        <If when={props.profile?.() != null}>
          <Text class="text-[11px] text-muted-foreground">
            {futurePathSummaryText(props.profile!()!)}
          </Text>
        </If>
      </View>
    </View>
  );
}
