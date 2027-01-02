import { cleanup, signal, Text, View } from "nsh";
import { LedgerInvestment } from "../../api";
import { t, type TranslationKey } from "nsh/i18n";
import { amountPrivacyEnabled, formatAmount } from "../../money";
import { activeTheme, pnlSemanticColor } from "../../theme";
import type { InvestmentOverview } from "../../types";
import { DashboardCard, InfoTip, SlotAlert, SlotSkeleton } from "../dashboard/DashboardParts";
import { reportAppError } from "../../state/desktop";
import {
  INVESTMENT_LEDGER_SCOPES,
  currencyByCode,
  subscribeLedgerChanged,
} from "../../state/referenceStore";
import { investmentsActiveTab, sharePercentClamped } from "./investmentHelpers";
import { InvestmentGuideButton } from "./InvestmentGuideModal";
import {
  currentInvestmentsCacheEpoch,
  readInvestmentsCache,
  writeInvestmentsCache,
} from "./investmentSnapshot";
import { PortfolioTrendPanel } from "./PortfolioTrendPanel";

export function InvestmentOverviewPanel() {
  const data = signal<InvestmentOverview | null>(readInvestmentsCache()?.overview ?? null);
  const loading = signal(false);
  const error = signal<string | null>(null);
  let mounted = true;
  let loadSeq = 0;

  const load = async () => {
    const seq = ++loadSeq;
    const epoch = currentInvestmentsCacheEpoch();
    loading.set(true);
    try {
      const res = (await LedgerInvestment.investmentOverview()) as InvestmentOverview;
      if (!mounted || seq !== loadSeq) return;
      data.set(res);
      error.set(null);
      writeInvestmentsCache(epoch, (cache) => {
        cache.overview = res;
      });
    } catch (err) {
      if (!mounted || seq !== loadSeq) return;
      error.set(reportAppError(err));
    } finally {
      if (mounted && seq === loadSeq) loading.set(false);
    }
  };

  void load();
  const ledgerSub = subscribeLedgerChanged(
    () => {
      void load();
    },
    {
      scopes: INVESTMENT_LEDGER_SCOPES,
      includePricesChanged: true,
      when: () => investmentsActiveTab() === "overview",
    },
  );
  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
  });

  const currency = () => currencyByCode(data()?.native_currency ?? "");
  const money = (cents: number) => formatAmount(cents, currency());
  const cashPct = () =>
    sharePercentClamped(data()?.investment_cash_cents ?? 0, data()?.investable_assets_cents ?? 0);
  const holdingsPct = () =>
    sharePercentClamped(
      data()?.holdings_market_value_cents ?? 0,
      data()?.investable_assets_cents ?? 0,
    );
  const showComposition = () =>
    !amountPrivacyEnabled() && (data()?.investable_assets_cents ?? 0) > 0;

  const totalItems = () => {
    const d = data();
    if (!d) return [];
    return [
      {
        testID: "overview-total-market-value",
        label: t("investments.concepts.marketValue"),
        tipKey: "investments.concepts.marketValueTip",
        pnl: false,
        cents: d.total_market_value_cents,
      },
      {
        testID: "overview-unrealized-pnl",
        label: t("investments.concepts.unrealizedPnl"),
        tipKey: "investments.concepts.unrealizedPnlTip",
        pnl: true,
        cents: d.unrealized_pnl_cents,
      },
      {
        testID: "overview-cumulative-pnl",
        label: t("investments.concepts.cumulativePnl"),
        tipKey: "investments.concepts.cumulativePnlTip",
        pnl: true,
        cents: d.cumulative_pnl_cents,
      },
    ];
  };

  return (
    <View class="gap-4 pb-4">
      <DashboardCard
        testID="investment-overview"
        title={
          <Text class="text-[14px] font-semibold text-card-foreground">
            {t("investments.overview.title")}
          </Text>
        }
        extra={<InvestmentGuideButton tab="overview" testID="overview-guide-btn" />}
      >
        <If when={error() !== null}>
          <SlotAlert
            testID="overview-error"
            message={error() ?? ""}
            onRetry={() => {
              void load();
            }}
            retryLabel={t("investments.overview.retry")}
            retryTestID="overview-retry"
          />
        </If>

        <If when={error() === null && loading() && data() === null}>
          <SlotSkeleton testID="overview-skeleton" rows={3} height={88} />
        </If>

        <If when={error() === null && data() !== null}>
          <View class="gap-3">
            <View class="gap-1">
              <View class="flex-row items-center justify-between gap-2">
                <View class="flex-row items-center gap-1">
                  <Text class="text-[12px] text-muted-foreground">
                    {t("investments.overview.investableAssets")}
                  </Text>
                  <InfoTip
                    name="overview-investable-assets"
                    text={t("investments.concepts.tipTemplate", {
                      body: t("investments.concepts.investableAssetsTip"),
                      scope: t("investments.concepts.scopeWholeLedger"),
                    })}
                    ariaLabel={t("investments.concepts.tipAria", {
                      concept: t("investments.overview.investableAssets"),
                    })}
                    testID="overview-investable-assets-info"
                  />
                </View>
                <Text testID="overview-currency" class="text-[12px] text-muted-foreground">
                  {t("investments.overview.currencyLabel", {
                    currency: data()?.native_currency ?? "",
                  })}
                </Text>
              </View>
              <Text
                testID="overview-investable-assets-value"
                class="text-[28px] font-bold tabular-nums text-card-foreground"
              >
                {money(data()?.investable_assets_cents ?? 0)}
              </Text>
            </View>

            <If when={showComposition()}>
              <View
                testID="overview-composition-bar"
                class="h-2.5 w-full rounded-full bg-secondary overflow-hidden flex-row"
              >
                <View
                  testID="overview-bar-cash"
                  class="h-full bg-info"
                  style={{ width: `${cashPct()}%` }}
                />
                <View
                  testID="overview-bar-holdings"
                  class="h-full bg-primary"
                  style={{ width: `${holdingsPct()}%` }}
                />
              </View>
            </If>

            <View class="flex-row flex-wrap items-center gap-5">
              <View class="flex-row items-center gap-1.5">
                <View class="w-2.5 h-2.5 rounded-full bg-info" />
                <Text testID="overview-cash-leg" class="text-[12px] tabular-nums text-foreground">
                  {t("investments.overview.cashLeg")} {money(data()?.investment_cash_cents ?? 0)}
                </Text>
              </View>
              <View class="flex-row items-center gap-1.5">
                <View class="w-2.5 h-2.5 rounded-full bg-primary" />
                <Text
                  testID="overview-holdings-leg"
                  class="text-[12px] tabular-nums text-foreground"
                >
                  {t("investments.overview.holdingsLeg")}{" "}
                  {money(data()?.holdings_market_value_cents ?? 0)}
                </Text>
              </View>
            </View>

            <View class="border-t border-border/60 pt-3 gap-2">
              <Text testID="overview-totals-title" class="text-[12px] text-muted-foreground">
                {t("investments.overview.totalsTitle")}
              </Text>
              <View class="flex-row flex-wrap gap-6">
                <Each of={totalItems()} key={(item) => item.testID}>
                  {(item) => {
                    const row = item();
                    const color = () =>
                      row.pnl ? pnlSemanticColor(row.cents, activeTheme()) : undefined;
                    return (
                      <View testID={row.testID} class="min-w-[140px] gap-0.5">
                        <View class="flex-row items-center gap-1">
                          <Text class="text-[12px] text-muted-foreground">{row.label}</Text>
                          <InfoTip
                            name={row.testID}
                            text={t("investments.concepts.tipTemplate", {
                              body: t(row.tipKey as TranslationKey),
                              scope: t("investments.concepts.scopeOverview"),
                            })}
                            ariaLabel={t("investments.concepts.tipAria", { concept: row.label })}
                            testID={`${row.testID}-info`}
                          />
                        </View>
                        <Text
                          testID={`${row.testID}-value`}
                          class="text-[18px] font-semibold tabular-nums text-card-foreground"
                          style={color() ? { color: color() } : undefined}
                        >
                          {money(row.cents)}
                        </Text>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </View>

            <If when={(data()?.missing_price_holding_count ?? 0) > 0}>
              <Text testID="overview-missing-price" class="text-[12px] text-muted-foreground">
                {t("investments.overview.missingPrice", {
                  count: data()?.missing_price_holding_count ?? 0,
                })}
              </Text>
            </If>

            <If when={data()?.has_investment_account === false}>
              <Text testID="overview-no-account" class="text-[12px] text-muted-foreground">
                {t("investments.overview.noAccount")}
              </Text>
            </If>
          </View>
        </If>
      </DashboardCard>

      <DashboardCard
        testID="overview-trend-card"
        title={
          <Text class="text-[14px] font-semibold text-card-foreground">
            {t("investments.trend.cardTitle")}
          </Text>
        }
      >
        <PortfolioTrendPanel />
      </DashboardCard>
    </View>
  );
}
