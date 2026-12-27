import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { t } from "../../i18n";
import { amountPrivacyEnabled, AMOUNT_PRIVACY_MASK, formatAmount } from "../../money";
import { baseCurrency, currencyByCode } from "../state/referenceStore";
import { withAlpha } from "../components/plot";
import { formatMerchantShare, merchantTableRows } from "./chartHelpers";
import { MERCHANT_TOP_N_OPTIONS } from "./reportsSession";
import type { MerchantSharesReport } from "../../types";

export function MerchantRankingPanel(props: {
  report: () => MerchantSharesReport;
  topN: () => number;
  onTopNChange: (n: number) => void;
  onDrilldown: (merchantId: string) => void;
}) {
  const rows = () => merchantTableRows(props.report().rows, props.report().total_cents);
  const currency = () => currencyByCode(baseCurrency());
  const formatShare = (pct: number) =>
    amountPrivacyEnabled() ? AMOUNT_PRIVACY_MASK : formatMerchantShare(pct);

  return (
    <View testID="merchant-card" class="rounded-[12px] border border-border bg-card p-4 gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <Text class="text-[15px] font-semibold text-card-foreground">
          {t("reports.merchant.title")}
        </Text>
        <View
          testID="merchant-topn"
          class="flex-row items-center rounded-[7px] border border-border bg-background p-0.5 gap-0.5"
        >
          <Each of={MERCHANT_TOP_N_OPTIONS} key={(n) => String(n)}>
            {(n) => {
              const active = () => props.topN() === n();
              return (
                <Button
                  testID={`merchant-topn-${n()}`}
                  class={`h-6 px-2.5 rounded-[5px] items-center justify-center ${
                    active() ? "bg-primary/15 border border-primary/40" : "hover:bg-accent"
                  }`}
                  onPress={() => {
                    props.onTopNChange(n());
                  }}
                >
                  <Text
                    class={`text-[11px] ${
                      active() ? "text-primary font-semibold" : "text-muted-foreground"
                    }`}
                  >
                    {t("reports.merchant.topOption", { n: n() })}
                  </Text>
                </Button>
              );
            }}
          </Each>
        </View>
      </View>

      <Text class="text-[12px] text-muted-foreground">{t("reports.merchant.note")}</Text>

      <If
        when={rows().length > 0}
        else={
          <View testID="merchant-empty" class="py-8 items-center justify-center">
            <Text class="text-[13px] text-muted-foreground">{t("reports.merchant.empty")}</Text>
          </View>
        }
      >
        <View testID="merchant-table" class="gap-1">
          <View class="flex-row items-center px-2 py-1.5 border-b border-border gap-3">
            <Text class="w-[150px] text-[11px] font-medium text-muted-foreground">
              {t("reports.merchant.columns.name")}
            </Text>
            <Text class="flex-1 text-[11px] font-medium text-muted-foreground">
              {t("reports.merchant.columns.bar")}
            </Text>
            <Text class="w-[100px] text-right text-[11px] font-medium text-muted-foreground">
              {t("reports.merchant.columns.amount")}
            </Text>
            <Text class="w-[64px] text-right text-[11px] font-medium text-muted-foreground">
              {t("reports.merchant.columns.share")}
            </Text>
            <Text class="w-[52px] text-right text-[11px] font-medium text-muted-foreground">
              {t("reports.merchant.columns.count")}
            </Text>
          </View>

          <Each of={rows()} key={(r) => r.merchant_id}>
            {(row) => (
              <Button
                testID={`merchant-row-${row().merchant_id}`}
                class="flex-row items-center px-2 py-2 rounded-[8px] hover:bg-accent gap-3"
                onPress={() => {
                  props.onDrilldown(row().merchant_id);
                }}
              >
                <Text
                  testID="merchant-name"
                  class="w-[150px] text-[13px] text-primary font-medium truncate text-left"
                >
                  {row().name}
                </Text>
                <View class="flex-1 h-2.5 rounded-full bg-muted overflow-hidden">
                  <View
                    testID="merchant-bar"
                    style={{
                      width: `${Math.max(0, Math.min(100, row().barPct))}%`,
                      height: 10,
                      borderRadius: 5,
                      backgroundImage: `linear-gradient(to right, ${withAlpha(row().color, 0.4)}, ${row().color})`,
                    }}
                  />
                </View>
                <Text
                  testID="merchant-amount"
                  class="w-[100px] text-right text-[12px] text-foreground tabular-nums"
                >
                  {formatAmount(row().amount_cents, currency())}
                </Text>
                <Text
                  testID="merchant-share"
                  class="w-[64px] text-right text-[12px] text-muted-foreground tabular-nums"
                >
                  {formatShare(row().sharePct)}
                </Text>
                <Text
                  testID="merchant-count"
                  class="w-[52px] text-right text-[12px] text-muted-foreground tabular-nums"
                >
                  {String(row().transactionCount)}
                </Text>
              </Button>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}
