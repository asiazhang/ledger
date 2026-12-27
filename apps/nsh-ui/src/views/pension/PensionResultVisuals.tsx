import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { vt as t } from "../viewText";
import { AMOUNT_PRIVACY_MASK, amountPrivacyEnabled, formatAmount } from "../../../money";
import { currencyByCode } from "../../state/referenceStore";
import type { PensionEstimate, PensionProfileInput } from "../../../types";
import {
  buildBreakdownLegs,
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

  const surplusClass = () => {
    const s = est().monthly_surplus_pv_cents;
    if (s === null) return "text-foreground";
    if (s > 0) return "text-success";
    if (s < 0) return "text-warning";
    return "text-foreground";
  };

  return (
    <View class="gap-3">
      <View testID="pension-kpi-strip" class="flex-row flex-wrap gap-3">
        <View
          testID="pension-nominal-hero"
          class="flex-1 min-w-[200px] rounded-[12px] border border-border bg-card p-3.5 gap-1"
        >
          <Text class="text-[11px] text-muted-foreground">
            {t("pension.overview.kpiNominalMonthly")}
          </Text>
          <Text class="text-[22px] font-semibold text-foreground tabular-nums">
            {formatAmount(est().total_monthly_nominal_cents, cny())}
          </Text>
          <Text testID="pension-pv-hero" class="text-[11px] text-muted-foreground tabular-nums">
            {est().already_retired
              ? t("pension.overview.kpiAlreadyRetiredSub", {
                  amount: formatAmount(est().total_monthly_pv_cents, cny()),
                })
              : t("pension.overview.kpiPvSub", {
                  amount: formatAmount(est().total_monthly_pv_cents, cny()),
                })}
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
            {formatAgeText(est().schedule.effective_age_years, est().schedule.effective_age_months)}{" "}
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
            <Text class="text-[11px] text-muted-foreground">
              {est().personal_savings_enabled && est().basic_expense_coverage_rate !== null
                ? t("pension.overview.kpiReplacementBasicSub", {
                    rate: formatPctRate(est().basic_expense_coverage_rate!),
                  })
                : t("pension.result.coverageBasicOnly")}
            </Text>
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
              {() => {
                if (amountPrivacyEnabled()) return AMOUNT_PRIVACY_MASK;
                const s = est().monthly_surplus_pv_cents ?? 0;
                if (s > 0) return `+${formatAmount(s, cny())}`;
                if (s < 0) return `-${formatAmount(-s, cny())}`;
                return formatAmount(0, cny());
              }}
            </Text>
            <Text class="text-[11px] text-muted-foreground tabular-nums">
              {t("pension.overview.kpiBalanceTargetSub", {
                amount: formatAmount(
                  est().projected_pre_retirement_monthly_expense_pv_cents ?? 0,
                  cny(),
                ),
              })}
            </Text>
          </If>
        </View>
      </View>

      <View class="flex-row flex-wrap gap-3">
        <View
          testID="pension-breakdown-card"
          class="flex-1 min-w-[300px] rounded-[12px] border border-border bg-card p-4 gap-3"
        >
          <Text class="text-[14px] font-semibold text-foreground">
            {t("pension.overview.breakdownVisualTitle")}
          </Text>
          <View class="h-3.5 w-full rounded-[6px] bg-muted flex-row overflow-hidden">
            <Each of={legs()} key={(leg) => leg.testid}>
              {(leg) => (
                <View class={leg().barClass} style={{ width: `${pctValue(leg().share, 1)}%` }} />
              )}
            </Each>
          </View>
          <View class="gap-2">
            <Each of={legs()} key={(leg) => leg.testid}>
              {(leg) => (
                <View
                  testID={leg().testid}
                  class="flex-row items-center justify-between gap-2 border-b border-border/40 pb-1.5"
                >
                  <View class="flex-row items-center gap-2 flex-1">
                    <View class={`w-2.5 h-2.5 rounded-full ${leg().dotClass}`} />
                    <Text class="text-[12px] text-foreground">{leg().label}</Text>
                  </View>
                  <View class="items-end">
                    <Text class="text-[12px] font-semibold text-foreground tabular-nums">
                      {formatAmount(leg().nominalCents, cny())}
                    </Text>
                    <Text class="text-[10px] text-muted-foreground tabular-nums">
                      {t("pension.overview.breakdownPvSub", {
                        amount: formatAmount(leg().pvCents, cny()),
                      })}
                    </Text>
                  </View>
                  <View class="w-[52px] items-end">
                    <Text class="text-[11px] text-muted-foreground tabular-nums">
                      {formatShare(leg().share)}
                    </Text>
                  </View>
                </View>
              )}
            </Each>
          </View>
          <Text class="text-[11px] text-muted-foreground">
            {t("pension.result.divisorMonths")}：
            {t("pension.result.monthsUnit", { n: est().schedule.divisor_months })}
          </Text>
        </View>

        <View
          testID="pension-comparison-card"
          class="flex-1 min-w-[300px] rounded-[12px] border border-border bg-card p-4 gap-3"
        >
          <Text class="text-[14px] font-semibold text-foreground">
            {t("pension.result.comparisonTitle")}
          </Text>

          <If when={est().projected_pre_retirement_monthly_expense_nominal_cents !== null}>
            <View testID="pension-compare-pre-income" class="gap-1">
              <View class="flex-row justify-between">
                <Text class="text-[12px] text-muted-foreground">
                  {t("pension.result.comparisonPreIncome")}
                </Text>
                <Text class="text-[12px] font-semibold text-foreground tabular-nums">
                  {formatAmount(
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
            <View class="flex-row justify-between">
              <Text class="text-[12px] text-muted-foreground">
                {t("pension.result.comparisonPostPension")}
              </Text>
              <Text class="text-[12px] font-semibold text-foreground tabular-nums">
                {formatAmount(est().total_monthly_nominal_cents, cny())}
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
            <View class="flex-row justify-between">
              <Text class="text-[12px] text-muted-foreground">
                {t("pension.result.comparisonLocalWage")}
              </Text>
              <Text class="text-[12px] font-semibold text-foreground tabular-nums">
                {formatAmount(est().projected_local_avg_wage_cents, cny())}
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
          class="rounded-[12px] border border-border bg-card p-4 gap-3"
        >
          <Text class="text-[14px] font-semibold text-foreground">
            {t("pension.result.coverageTitle")}
          </Text>
          <View class="gap-1.5">
            <View class="h-5 w-full rounded-[6px] overflow-hidden flex-row">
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
            </View>
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <Text
                testID="pension-coverage-basic"
                class="text-[12px] text-foreground tabular-nums"
              >
                {t("pension.result.coverageBasicOnly")}：
                {formatPctRate(est().basic_expense_coverage_rate!)}
              </Text>
              <If when={est().personal_savings_enabled}>
                <Text
                  testID="pension-coverage-total"
                  class="text-[12px] font-semibold text-primary tabular-nums"
                >
                  {t("pension.result.coverageWithSavings")}：
                  {formatPctRate(est().total_expense_coverage_rate!)}
                </Text>
              </If>
            </View>
          </View>
        </View>
      </If>

      <If when={est().monthly_surplus_pv_cents !== null}>
        <View
          testID="pension-gap-card"
          class="rounded-[12px] border border-border bg-card p-4 gap-2"
        >
          <Text class="text-[14px] font-semibold text-foreground">
            {t("pension.result.gapTitle")}
          </Text>
          <If when={est().monthly_surplus_pv_cents! > 0}>
            <Text testID="pension-gap-surplus" class="text-[13px] text-success">
              {t("pension.result.gapSurplus", {
                amount: formatAmount(est().monthly_surplus_pv_cents!, cny()),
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
                  amount: formatAmount(-est().monthly_surplus_pv_cents!, cny()),
                })}
              </Text>
              <If
                when={
                  est().reserve_gap_pv_cents !== null && est().reserve_gap_nominal_cents !== null
                }
              >
                <Text class="text-[12px] text-muted-foreground">
                  {t("pension.result.gapReservePrompt", {
                    pv: formatAmount(est().reserve_gap_pv_cents!, cny()),
                    nominal: formatAmount(est().reserve_gap_nominal_cents!, cny()),
                  })}
                </Text>
              </If>
              <If when={props.allowGoalAction && props.onGoToSavingsGoal}>
                <View class="flex-row">
                  <Button
                    testID="pension-go-savings-goal"
                    class="h-8 px-3 rounded-[8px] bg-primary hover:bg-primary/90 items-center justify-center"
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
        class="rounded-[12px] border border-border bg-card p-4 gap-3"
      >
        <Text class="text-[14px] font-semibold text-foreground">
          {t("pension.overview.milestoneTitle")}
        </Text>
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
              {formatAmount(est().current_personal_account_cents, cny())} →{" "}
              {formatAmount(est().projected_personal_account_cents, cny())}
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
                {formatAmount(est().current_personal_savings_cents, cny())} →{" "}
                {formatAmount(est().projected_personal_savings_cents, cny())}
              </Text>
            </View>
          </If>
        </View>
        <If when={props.profile?.() != null}>
          <Text class="text-[11px] text-muted-foreground">
            {futurePathSummaryText(props.profile!()!)}
          </Text>
        </If>
      </View>
    </View>
  );
}
