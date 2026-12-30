import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import {
  AppDialog,
  MODAL_WHEEL_LINE_HEIGHT_PX,
  ModalCard,
  scrollWheelLineHeight,
} from "../../components";
import { t, type TranslationKey } from "nsh/i18n";
import { formatAmount } from "../../money";
import { currencyByCode } from "../../state/referenceStore";
import { isPhoneTier } from "../../state/responsive";
import type { PensionEstimate } from "../../types";
import { formatAgeText, getArchivedBoundNames, getDeletedBoundNames } from "./pensionHelpers";

export function PensionMethodologyModal(props: { open: () => boolean; onClose: () => void }) {
  const items = [
    "pension.methodology.formulaBasic",
    "pension.methodology.formulaSavings",
    "pension.methodology.formulaPv",
    "pension.overview.nominalVsPvHint",
    "pension.netWorthIsolation",
    "pension.disclaimer",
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
      <ModalCard testID="pension-methodology-modal-card" width={480}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("pension.methodology.title")}
          </Text>
          <Button
            class="w-7 h-7 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={props.onClose}
          >
            <Text class="text-[14px] text-muted-foreground">×</Text>
          </Button>
        </View>
        <Scroll
          smoothWheel
          wheelLineHeight={scrollWheelLineHeight(MODAL_WHEEL_LINE_HEIGHT_PX)}
          class={isPhoneTier() ? "flex-1 min-h-0 px-5 py-4" : "min-h-0 px-5 py-4"}
        >
          <View class="gap-1.5">
            <Each of={items} key={(k) => k}>
              {(key) => (
                <View class="rounded-[8px] border border-border/70 bg-secondary/30 px-3 py-2">
                  <Text class="text-[12px] text-foreground leading-[18px]">
                    {t(key() as TranslationKey)}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </Scroll>
        <View class="shrink-0 px-5 py-3 border-t border-border flex-row justify-end">
          <Button
            class="h-8 px-4 rounded-[6px] bg-primary items-center justify-center"
            onPress={props.onClose}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">{t("common.close")}</Text>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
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
              <Text class="text-[11px] text-destructive">{t("pension.actions.goToSetupStep")}</Text>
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
  );
}
