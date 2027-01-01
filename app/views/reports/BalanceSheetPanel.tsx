import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { t } from "nsh/i18n";
import { formatAmount } from "../../money";
import { currencyByCode } from "../../state/referenceStore";
import { navigate } from "../../state/router";
import type { BalanceSheetBucket, BalanceSheetReport } from "../../types";

function hasItems(bucket: BalanceSheetBucket): boolean {
  return bucket.accounts.length > 0 || bucket.physical_assets.length > 0;
}

export function BalanceSheetPanel(props: {
  report: () => BalanceSheetReport | null;
  loading: () => boolean;
  error: () => string | null;
  onRetry: () => void;
}) {
  const fmt = (cents: number, code: string) => formatAmount(cents, currencyByCode(code));

  const assetBuckets = () =>
    (props.report()?.buckets ?? []).filter((b) => b.side === "asset" && hasItems(b));

  const liabilityBuckets = () =>
    (props.report()?.buckets ?? []).filter((b) => b.side === "liability" && hasItems(b));

  const renderBucket = (bucket: BalanceSheetBucket, nativeCurrency: string) => (
    <View
      testID={`balance-sheet-bucket-${bucket.key}`}
      class="rounded-[10px] border border-border/80 bg-background/50 p-3 gap-2"
    >
      <View class="flex-row items-center justify-between pb-1 border-b border-border/60">
        <Text class="text-[12px] font-semibold text-foreground">
          {t(`reports.balanceSheet.buckets.${bucket.key}`)}
        </Text>
        <Text class="text-[12px] font-semibold text-foreground tabular-nums">
          {fmt(bucket.total_native_cents, nativeCurrency)}
        </Text>
      </View>

      <Each of={bucket.accounts} key={(item) => item.account_id}>
        {(item) => (
          <View
            testID={`balance-sheet-account-${item().account_id}`}
            class="flex-row items-start justify-between gap-2 py-0.5"
          >
            <View class="flex-1 min-w-0 gap-0.5">
              <View class="flex-row flex-wrap items-center gap-1.5">
                <Button
                  class="hover:opacity-80"
                  onPress={() => {
                    navigate("transactions", { account: item().account_id });
                  }}
                >
                  <Text class="text-[13px] text-primary font-medium truncate">
                    {item().account_name}
                  </Text>
                </Button>
                <If when={item().is_archived}>
                  <View
                    testID="balance-sheet-archived-badge"
                    class="px-1.5 py-0.5 rounded-[4px] bg-muted"
                  >
                    <Text class="text-[10px] text-muted-foreground">
                      {t("reports.balanceSheet.archived")}
                    </Text>
                  </View>
                </If>
                <If when={item().is_hidden}>
                  <View
                    testID="balance-sheet-hidden-badge"
                    class="px-1.5 py-0.5 rounded-[4px] bg-primary/15"
                  >
                    <Text class="text-[10px] text-primary">
                      {t("reports.balanceSheet.hiddenHolding")}
                    </Text>
                  </View>
                </If>
              </View>
              <If
                when={item().holdings_native_cents !== 0}
                else={
                  <If when={item().currency_code !== nativeCurrency}>
                    <Text class="text-[11px] text-muted-foreground tabular-nums">
                      {fmt(item().balance_cents, item().currency_code)}
                    </Text>
                  </If>
                }
              >
                <Text class="text-[11px] text-muted-foreground tabular-nums">
                  {`${t("reports.balanceSheet.cashSub", {
                    amount: fmt(item().native_balance_cents, nativeCurrency),
                  })} · ${t("reports.balanceSheet.holdingsSub", {
                    amount: fmt(item().holdings_native_cents, nativeCurrency),
                  })}`}
                </Text>
              </If>
            </View>
            <Text class="text-[13px] text-foreground tabular-nums font-medium">
              {fmt(item().total_native_cents, nativeCurrency)}
            </Text>
          </View>
        )}
      </Each>

      <Each of={bucket.physical_assets} key={(asset) => asset.asset_id}>
        {(asset) => (
          <View
            testID={`balance-sheet-asset-${asset().asset_id}`}
            class="flex-row items-start justify-between gap-2 py-0.5"
          >
            <View class="flex-1 min-w-0 gap-0.5">
              <Text class="text-[13px] text-foreground font-medium truncate">{asset().name}</Text>
              <Text class="text-[11px] text-muted-foreground tabular-nums">
                {`${t("reports.balanceSheet.valuationDate", { date: asset().valuation_date })}${
                  asset().currency_code !== nativeCurrency
                    ? ` · ${fmt(asset().valuation_cents, asset().currency_code)}`
                    : ""
                }`}
              </Text>
            </View>
            <Text class="text-[13px] text-foreground tabular-nums font-medium">
              {fmt(asset().native_valuation_cents, nativeCurrency)}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );

  return (
    <View testID="balance-sheet-card" class="rounded-[12px] border border-border bg-card p-4 gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="flex-row items-center gap-2">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("reports.balanceSheet.title")}
          </Text>
          <View
            testID="balance-sheet-as-of-tag"
            class="px-2 py-0.5 rounded-[5px] bg-primary/15 border border-primary/30"
          >
            <Text class="text-[11px] text-primary font-medium">
              {t("reports.balanceSheet.asOfTag")}
            </Text>
          </View>
        </View>
        <If when={props.report() !== null}>
          <Text
            testID="balance-sheet-as-of-date"
            class="text-[12px] text-muted-foreground tabular-nums"
          >
            {t("reports.balanceSheet.asOfDate", { date: props.report()?.as_of_date ?? "" })}
          </Text>
        </If>
      </View>

      <Text class="text-[12px] text-muted-foreground">{t("reports.balanceSheet.tooltip")}</Text>

      <If when={props.error() !== null}>
        <View
          testID="balance-sheet-error"
          class="rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 py-2.5 flex-row items-center justify-between gap-3"
        >
          <Text class="text-[12px] text-destructive flex-1">
            {t("reports.balanceSheet.loadError", { message: props.error() ?? "" })}
          </Text>
          <Button
            testID="balance-sheet-retry"
            class="h-7 px-2.5 rounded-[6px] border border-border bg-card items-center justify-center hover:bg-accent"
            onPress={() => {
              props.onRetry();
            }}
          >
            <Text class="text-[11px] text-foreground">{t("reports.balanceSheet.retry")}</Text>
          </Button>
        </View>
      </If>

      <If when={props.error() === null && props.loading() && props.report() === null}>
        <View class="py-8 items-center justify-center">
          <Text class="text-[13px] text-muted-foreground">{t("common.globalBusyBar.label")}</Text>
        </View>
      </If>

      <If when={props.error() === null && props.report() !== null}>
        <View class="gap-3">
          <View
            testID="balance-sheet-summary"
            class="flex-row flex-wrap items-center gap-4 rounded-[10px] border border-border bg-background/60 px-4 py-3"
          >
            <View class="gap-0.5 min-w-[110px]">
              <Text class="text-[11px] text-muted-foreground">
                {t("reports.balanceSheet.totalAssets")}
              </Text>
              <Text
                testID="balance-sheet-total-assets"
                class="text-[18px] font-semibold text-foreground tabular-nums"
              >
                {fmt(
                  props.report()?.total_assets_cents ?? 0,
                  props.report()?.native_currency ?? "",
                )}
              </Text>
            </View>
            <Text class="text-[18px] text-muted-foreground">−</Text>
            <View class="gap-0.5 min-w-[110px]">
              <Text class="text-[11px] text-muted-foreground">
                {t("reports.balanceSheet.totalLiabilities")}
              </Text>
              <Text
                testID="balance-sheet-total-liabilities"
                class="text-[18px] font-semibold text-foreground tabular-nums"
              >
                {fmt(
                  props.report()?.total_liabilities_cents ?? 0,
                  props.report()?.native_currency ?? "",
                )}
              </Text>
            </View>
            <Text class="text-[18px] text-muted-foreground">=</Text>
            <View class="gap-0.5 min-w-[110px]">
              <Text class="text-[11px] text-muted-foreground">
                {t("reports.balanceSheet.netWorth")}
              </Text>
              <Text
                testID="balance-sheet-net-worth"
                class="text-[18px] font-semibold text-primary tabular-nums"
              >
                {fmt(props.report()?.net_worth_cents ?? 0, props.report()?.native_currency ?? "")}
              </Text>
            </View>
          </View>

          <If when={(props.report()?.hidden_holdings_native_cents ?? 0) !== 0}>
            <View
              testID="balance-sheet-hidden-holding-note"
              class="rounded-[8px] border border-primary/30 bg-primary/10 px-3 py-2"
            >
              <Text class="text-[12px] text-foreground">
                {t("reports.balanceSheet.hiddenHoldingNote", {
                  amount: fmt(
                    props.report()?.hidden_holdings_native_cents ?? 0,
                    props.report()?.native_currency ?? "",
                  ),
                })}
              </Text>
            </View>
          </If>

          <If when={(props.report()?.unpriced_holding_count ?? 0) > 0}>
            <View
              testID="balance-sheet-unpriced-notice"
              class="rounded-[8px] border border-warning/40 bg-warning/10 px-3 py-2"
            >
              <Text class="text-[12px] text-warning">
                {t("reports.balanceSheet.unpricedNotice", {
                  count: props.report()?.unpriced_holding_count ?? 0,
                })}
              </Text>
            </View>
          </If>

          <View class="flex-row flex-wrap gap-3">
            <View testID="balance-sheet-assets-side" class="flex-1 min-w-[280px] gap-2">
              <View class="flex-row items-center justify-between px-1">
                <Text class="text-[13px] font-semibold text-foreground">
                  {t("reports.balanceSheet.assetsSide")}
                </Text>
                <Text class="text-[13px] font-semibold text-foreground tabular-nums">
                  {fmt(
                    props.report()?.total_assets_cents ?? 0,
                    props.report()?.native_currency ?? "",
                  )}
                </Text>
              </View>
              <If
                when={assetBuckets().length > 0}
                else={
                  <View class="rounded-[10px] border border-border/60 py-6 items-center justify-center">
                    <Text class="text-[12px] text-muted-foreground">
                      {t("reports.balanceSheet.emptySide")}
                    </Text>
                  </View>
                }
              >
                <Each of={assetBuckets()} key={(b) => b.key}>
                  {(b) => renderBucket(b(), props.report()?.native_currency ?? "")}
                </Each>
              </If>
            </View>

            <View testID="balance-sheet-liabilities-side" class="flex-1 min-w-[280px] gap-2">
              <View class="flex-row items-center justify-between px-1">
                <Text class="text-[13px] font-semibold text-foreground">
                  {t("reports.balanceSheet.liabilitiesSide")}
                </Text>
                <Text class="text-[13px] font-semibold text-foreground tabular-nums">
                  {fmt(
                    -(props.report()?.total_liabilities_cents ?? 0),
                    props.report()?.native_currency ?? "",
                  )}
                </Text>
              </View>
              <If
                when={liabilityBuckets().length > 0}
                else={
                  <View class="rounded-[10px] border border-border/60 py-6 items-center justify-center">
                    <Text class="text-[12px] text-muted-foreground">
                      {t("reports.balanceSheet.emptySide")}
                    </Text>
                  </View>
                }
              >
                <Each of={liabilityBuckets()} key={(b) => b.key}>
                  {(b) => renderBucket(b(), props.report()?.native_currency ?? "")}
                </Each>
              </If>
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}
