import { Text, View } from "nsh";
import { t } from "../../i18n";
import { formatAmount } from "../../money";
import { activeTheme, pnlSemanticColor } from "../../theme";
import { currencyByCode } from "../state/referenceStore";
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
  testIdPrefix: string;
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

  const currency = () => currencyByCode(props.nativeCurrency() ?? "");

  return (
    <View class="flex-row flex-wrap gap-4">
      <Each of={specs} key={(spec) => spec.id}>
        {(spec) => {
          const item = spec();
          const stat = () => item.value();
          const testId = `${props.testIdPrefix}${item.id}`;
          const warning = () =>
            stat().error ??
            (stat().rateMissingCount > 0 ? t("investments.statsCards.rateMissing") : null);
          const color = () => {
            const cents = stat().cents;
            if (!item.pnl || cents === null) return undefined;
            return pnlSemanticColor(cents, activeTheme());
          };
          const conceptLabel = () => t(item.labelKey);
          const tipText = () =>
            t("investments.concepts.tipTemplate", {
              body: t(item.tipKey),
              scope: t("investments.concepts.scopeWholeLedger"),
            });

          return (
            <View testID={testId} class="flex-1 min-w-[180px] gap-1">
              <View class="flex-row items-center gap-1">
                <Text class="text-[12px] text-muted-foreground">{conceptLabel()}</Text>
                <InfoTip
                  name={`${testId}-tip`}
                  text={tipText()}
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
                      class="text-[20px] font-semibold tabular-nums text-card-foreground"
                      style={color() ? { color: color() } : undefined}
                    >
                      {stat().cents === null ? "-" : formatAmount(stat().cents ?? 0, currency())}
                    </Text>
                    <If when={stat().missingPriceCount > 0}>
                      <Text
                        testID={`${testId}-missing-price`}
                        class="text-[12px] text-muted-foreground"
                      >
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
        }}
      </Each>
    </View>
  );
}
