import { computed, signal, Text, View } from "nsh";
import { Button, type DataTableSort } from "nsh/base";
import { t } from "nsh/i18n";
import {
  compareNullableNumber,
  compareNullableText,
  nextTableSort,
  sortRows,
} from "../../components";
import { formatAmount } from "../../money";
import { baseCurrency, currencyByCode } from "../../state/referenceStore";
import { isPhoneTier } from "../../state/responsive";
import { withAlpha } from "../../components/plot";
import { formatMerchantShare, merchantTableRows } from "./chartHelpers";
import { ReportSortHeader } from "./ReportSortHeader";
import { MERCHANT_TOP_N_OPTIONS } from "./reportsSession";
import type { MerchantSharesReport } from "../../types";

export function MerchantRankingPanel(props: {
  report: () => MerchantSharesReport;
  topN: () => number;
  onTopNChange: (n: number) => void;
  onDrilldown: (merchantId: string) => void;
}) {
  const tableSort = signal<DataTableSort | null>({ key: "amount", direction: "descending" });
  const handleSort = (key: string, defaultDir: "ascending" | "descending") => {
    tableSort.set(nextTableSort(tableSort(), key, defaultDir));
  };
  const baseRows = computed(() =>
    merchantTableRows(props.report().rows, props.report().total_cents),
  );
  const rows = computed(() =>
    sortRows(baseRows(), tableSort(), {
      name: (a, b, dir) => compareNullableText(a.name, b.name, dir),
      amount: (a, b, dir) => compareNullableNumber(a.amount_cents, b.amount_cents, dir),
      share: (a, b, dir) => compareNullableNumber(a.sharePct, b.sharePct, dir),
      count: (a, b, dir) => compareNullableNumber(a.transactionCount, b.transactionCount, dir),
    }),
  );
  const currency = () => currencyByCode(baseCurrency());
  const formatShare = (pct: number) => formatMerchantShare(pct);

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
        <View testID="merchant-table" class={isPhoneTier() ? "gap-2" : "gap-1"}>
          <If
            when={isPhoneTier()}
            else={
              <View class="gap-1">
                <View
                  testID="merchant-table-header"
                  class="flex-row items-center px-2 py-1.5 border-b border-border gap-2"
                >
                  <ReportSortHeader
                    testID="merchant-sort-name"
                    label={t("reports.merchant.columns.name")}
                    columnKey="name"
                    sort={tableSort}
                    onSort={handleSort}
                    defaultDirection="ascending"
                    class="w-[136px] shrink-0"
                  />
                  <Text class="flex-1 min-w-0 text-[11px] font-medium text-muted-foreground truncate">
                    {t("reports.merchant.columns.bar")}
                  </Text>
                  <ReportSortHeader
                    testID="merchant-sort-amount"
                    label={t("reports.merchant.columns.amount")}
                    columnKey="amount"
                    sort={tableSort}
                    onSort={handleSort}
                    align="end"
                    class="w-[92px] shrink-0"
                  />
                  <ReportSortHeader
                    testID="merchant-sort-share"
                    label={t("reports.merchant.columns.share")}
                    columnKey="share"
                    sort={tableSort}
                    onSort={handleSort}
                    align="end"
                    class="w-[56px] shrink-0"
                  />
                  <ReportSortHeader
                    testID="merchant-sort-count"
                    label={t("reports.merchant.columns.count")}
                    columnKey="count"
                    sort={tableSort}
                    onSort={handleSort}
                    align="end"
                    class="w-[44px] shrink-0"
                  />
                </View>

                <Each of={rows()} key={(r) => r.merchant_id}>
                  {(row) => (
                    <Button
                      testID={`merchant-row-${row().merchant_id}`}
                      class="flex-row items-center px-2 py-2 rounded-[8px] hover:bg-accent gap-2"
                      onPress={() => {
                        props.onDrilldown(row().merchant_id);
                      }}
                    >
                      <Text
                        testID="merchant-name"
                        class="w-[136px] shrink-0 text-[13px] text-primary font-medium truncate text-left"
                      >
                        {row().name}
                      </Text>
                      <View class="flex-1 min-w-0 h-2.5 rounded-full bg-muted overflow-hidden">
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
                        class="w-[92px] shrink-0 text-right text-[12px] text-foreground tabular-nums truncate"
                      >
                        {formatAmount(row().amount_cents, currency())}
                      </Text>
                      <Text
                        testID="merchant-share"
                        class="w-[56px] shrink-0 text-right text-[12px] text-muted-foreground tabular-nums"
                      >
                        {formatShare(row().sharePct)}
                      </Text>
                      <Text
                        testID="merchant-count"
                        class="w-[44px] shrink-0 text-right text-[12px] text-muted-foreground tabular-nums"
                      >
                        {String(row().transactionCount)}
                      </Text>
                    </Button>
                  )}
                </Each>
              </View>
            }
          >
            <Each of={rows()} key={(r) => r.merchant_id}>
              {(row) => (
                <Button
                  testID={`merchant-row-${row().merchant_id}`}
                  class="w-full flex-col items-stretch gap-1.5 px-3 py-2.5 rounded-[8px] border border-border/70 bg-background/50 active:bg-accent"
                  onPress={() => {
                    props.onDrilldown(row().merchant_id);
                  }}
                >
                  <View class="flex-row items-center justify-between gap-2 min-w-0">
                    <Text
                      testID="merchant-name"
                      class="flex-1 min-w-0 text-[13px] text-primary font-medium truncate text-left"
                    >
                      {row().name}
                    </Text>
                    <Text
                      testID="merchant-amount"
                      class="shrink-0 text-[13px] font-semibold text-foreground tabular-nums"
                    >
                      {formatAmount(row().amount_cents, currency())}
                    </Text>
                  </View>
                  <View class="flex-row items-center gap-2 min-w-0">
                    <View class="flex-1 min-w-0 h-2 rounded-full bg-muted overflow-hidden">
                      <View
                        testID="merchant-bar"
                        style={{
                          width: `${Math.max(0, Math.min(100, row().barPct))}%`,
                          height: 8,
                          borderRadius: 4,
                          backgroundImage: `linear-gradient(to right, ${withAlpha(row().color, 0.4)}, ${row().color})`,
                        }}
                      />
                    </View>
                    <Text
                      testID="merchant-share"
                      class="shrink-0 text-[11px] text-muted-foreground tabular-nums"
                    >
                      {formatShare(row().sharePct)}
                    </Text>
                    <Text
                      testID="merchant-count"
                      class="shrink-0 text-[11px] text-muted-foreground tabular-nums"
                    >
                      {String(row().transactionCount)}
                    </Text>
                  </View>
                </Button>
              )}
            </Each>
          </If>
        </View>
      </If>
    </View>
  );
}
