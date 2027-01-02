import { Text, View } from "nsh";
import { t, type TranslationKey } from "nsh/i18n";
import { amountPrivacyEnabled, formatAmount, formatAmountFixed } from "../../money";
import { isPhoneTier } from "../../state/responsive";
import { activeTheme, pnlSemanticColor } from "../../theme";
import { currencyByCode } from "../../state/referenceStore";
import { InfoTip, SlotAlert } from "./DashboardParts";
import type { StatCardValue } from "./dashboardHelpers";

interface StatSpec {
  id: string;
  labelKey: string;
  tipKey: string;
  value: () => StatCardValue;
  pnl: boolean;
}

export function PortfolioStatsCards(props: {
  marketValue: () => StatCardValue;
  unrealizedPnl: () => StatCardValue;
  cumulativePnl: () => StatCardValue;
  nativeCurrency: () => string | null;
  fallbackCurrency?: () => string | null;
  testIdPrefix: string;
  fixedDecimals?: boolean;
  onRetry?: () => void;
}) {
  const specs: StatSpec[] = [
    {
      id: "market-value",
      labelKey: "investments.concepts.marketValue",
      tipKey: "investments.concepts.marketValueTip",
      value: props.marketValue,
      pnl: false,
    },
    {
      id: "unrealized-pnl",
      labelKey: "investments.concepts.unrealizedPnl",
      tipKey: "investments.concepts.unrealizedPnlTip",
      value: props.unrealizedPnl,
      pnl: true,
    },
    {
      id: "cumulative-pnl",
      labelKey: "investments.concepts.cumulativePnl",
      tipKey: "investments.concepts.cumulativePnlTip",
      value: props.cumulativePnl,
      pnl: true,
    },
  ];

  const currency = () => currencyByCode(props.nativeCurrency() ?? props.fallbackCurrency?.() ?? "");
  const formatStat = (cents: number) =>
    props.fixedDecimals ? formatAmountFixed(cents, currency()) : formatAmount(cents, currency());

  const renderStat = (item: StatSpec, valueClass: string, containerClass: string) => {
    const stat = () => item.value();
    const testId = `${props.testIdPrefix}${item.id}`;
    const warning = () =>
      stat().error ??
      (stat().rateMissingCount > 0 ? t("investments.statsCards.rateMissing") : null);
    const color = () => {
      const cents = stat().cents;
      if (!item.pnl || cents === null || cents === 0 || amountPrivacyEnabled()) {
        return undefined;
      }
      return pnlSemanticColor(cents, activeTheme());
    };
    const conceptLabel = () => t(item.labelKey as TranslationKey);
    const tipLines = () => [
      t(item.tipKey as TranslationKey),
      t("investments.concepts.scopeWholeLedger"),
    ];

    return (
      <View testID={testId} class={containerClass}>
        <View class="min-h-[20px] flex-row items-center gap-1">
          <Text class="text-[12px] text-muted-foreground">{conceptLabel()}</Text>
          <InfoTip
            name={`${testId}-tip`}
            lines={tipLines()}
            ariaLabel={t("investments.concepts.tipAria", { concept: conceptLabel() })}
            testID={`${testId}-info`}
          />
        </View>

        <If
          when={warning() !== null}
          else={
            <View class="gap-0.5">
              <Text
                testID={`${testId}-value`}
                class={valueClass}
                style={color() ? { color: color() } : undefined}
              >
                {stat().cents === null ? "-" : formatStat(stat().cents ?? 0)}
              </Text>
              <If when={stat().missingPriceCount > 0}>
                <Text testID={`${testId}-missing-price`} class="text-[12px] text-muted-foreground">
                  {t("investments.statsCards.missingPrice", {
                    count: stat().missingPriceCount,
                  })}
                </Text>
              </If>
            </View>
          }
        >
          <SlotAlert
            testID={`${testId}-warning`}
            message={warning() ?? ""}
            onRetry={props.onRetry}
            retryLabel={t("investments.statsCards.retry")}
            retryTestID={`${testId}-retry`}
          />
        </If>
      </View>
    );
  };

  return (
    <If
      when={isPhoneTier()}
      else={
        <View class="flex-row flex-wrap gap-4">
          <Each of={specs} key={(spec) => spec.id}>
            {(spec) =>
              renderStat(
                spec(),
                "text-[20px] font-semibold tabular-nums text-card-foreground",
                "flex-1 min-w-[112px] gap-1",
              )
            }
          </Each>
        </View>
      }
    >
      <View class="gap-2.5 rounded-[10px] bg-muted/40 p-3">
        {renderStat(
          specs[0],
          "text-[24px] font-semibold tabular-nums text-card-foreground",
          "w-full gap-0.5",
        )}
        <View class="border-t border-border/50 pt-2.5 flex-row gap-3">
          {renderStat(
            specs[1],
            "text-[16px] font-semibold tabular-nums text-card-foreground",
            "flex-1 min-w-0 gap-0.5",
          )}
          {renderStat(
            specs[2],
            "text-[16px] font-semibold tabular-nums text-card-foreground",
            "flex-1 min-w-0 gap-0.5",
          )}
        </View>
      </View>
    </If>
  );
}
