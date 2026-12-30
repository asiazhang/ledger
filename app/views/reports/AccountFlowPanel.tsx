import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { t } from "nsh/i18n";
import { formatAmount } from "../../money";
import { baseCurrency, currencyByCode } from "../../state/referenceStore";
import { isPhoneTier } from "../../state/responsive";
import type { AccountFlowReport } from "../../types";

export function AccountFlowPanel(props: {
  report: () => AccountFlowReport;
  onDrilldown: (accountId: string) => void;
}) {
  const currency = () => currencyByCode(baseCurrency());
  const rows = () => props.report().rows;

  return (
    <View testID="account-flow-card" class="rounded-[12px] border border-border bg-card p-4 gap-3">
      <Text class="text-[15px] font-semibold text-card-foreground">
        {t("reports.accountFlow.title")}
      </Text>
      <Text class="text-[12px] text-muted-foreground">{t("reports.accountFlow.note")}</Text>

      <If when={rows().length > 0}>
        <Text testID="account-flow-totals" class="text-[12px] text-foreground tabular-nums">
          {t("reports.accountFlow.totals", {
            income: formatAmount(props.report().total_income_cents, currency()),
            expense: formatAmount(props.report().total_expense_cents, currency()),
          })}
        </Text>
      </If>

      <If
        when={rows().length > 0}
        else={
          <View testID="account-flow-empty" class="py-8 items-center justify-center">
            <Text class="text-[13px] text-muted-foreground">{t("reports.accountFlow.empty")}</Text>
          </View>
        }
      >
        <View testID="account-flow-table" class={isPhoneTier() ? "gap-2" : "gap-1"}>
          <If
            when={isPhoneTier()}
            else={
              <View class="gap-1">
                <View
                  testID="account-flow-table-header"
                  class="flex-row items-center px-2 py-1.5 border-b border-border gap-2"
                >
                  <Text class="flex-1 min-w-0 text-[11px] font-medium text-muted-foreground truncate">
                    {t("reports.accountFlow.columns.account")}
                  </Text>
                  <Text class="w-[90px] shrink-0 text-right text-[11px] font-medium text-muted-foreground">
                    {t("reports.accountFlow.columns.income")}
                  </Text>
                  <Text class="w-[90px] shrink-0 text-right text-[11px] font-medium text-muted-foreground">
                    {t("reports.accountFlow.columns.expense")}
                  </Text>
                  <Text class="w-[90px] shrink-0 text-right text-[11px] font-medium text-muted-foreground">
                    {t("reports.accountFlow.columns.net")}
                  </Text>
                  <Text class="w-[44px] shrink-0 text-right text-[11px] font-medium text-muted-foreground">
                    {t("reports.accountFlow.columns.count")}
                  </Text>
                </View>

                <Each of={rows()} key={(r) => r.account_id}>
                  {(row) => (
                    <Button
                      testID={`account-flow-row-${row().account_id}`}
                      class="flex-row items-center px-2 py-2 rounded-[8px] hover:bg-accent gap-2"
                      onPress={() => {
                        props.onDrilldown(row().account_id);
                      }}
                    >
                      <View class="flex-1 flex-row items-center gap-1.5 min-w-0">
                        <Text
                          testID="account-flow-name"
                          class="flex-1 min-w-0 text-[13px] text-primary font-medium truncate text-left"
                        >
                          {row().account_name}
                        </Text>
                        <If when={row().is_archived}>
                          <View class="shrink-0 px-1.5 py-0.5 rounded-[4px] bg-muted">
                            <Text class="text-[10px] text-muted-foreground">
                              {t("reports.accountFlow.archived")}
                            </Text>
                          </View>
                        </If>
                      </View>
                      <Text
                        testID="account-flow-income"
                        class="w-[90px] shrink-0 text-right text-[12px] text-foreground tabular-nums truncate"
                      >
                        {formatAmount(row().income_cents, currency())}
                      </Text>
                      <Text
                        testID="account-flow-expense"
                        class="w-[90px] shrink-0 text-right text-[12px] text-foreground tabular-nums truncate"
                      >
                        {formatAmount(row().expense_cents, currency())}
                      </Text>
                      <Text class="w-[90px] shrink-0 text-right text-[12px] text-foreground tabular-nums truncate">
                        {formatAmount(row().income_cents - row().expense_cents, currency())}
                      </Text>
                      <Text class="w-[44px] shrink-0 text-right text-[12px] text-muted-foreground tabular-nums">
                        {String(row().transaction_count)}
                      </Text>
                    </Button>
                  )}
                </Each>
              </View>
            }
          >
            <Each of={rows()} key={(r) => r.account_id}>
              {(row) => (
                <Button
                  testID={`account-flow-row-${row().account_id}`}
                  class="w-full flex-col items-stretch gap-1.5 px-3 py-2.5 rounded-[8px] border border-border/70 bg-background/50 active:bg-accent"
                  onPress={() => {
                    props.onDrilldown(row().account_id);
                  }}
                >
                  <View class="flex-row items-center justify-between gap-2 min-w-0">
                    <View class="flex-1 flex-row items-center gap-1.5 min-w-0">
                      <Text
                        testID="account-flow-name"
                        class="flex-1 min-w-0 text-[13px] text-primary font-medium truncate text-left"
                      >
                        {row().account_name}
                      </Text>
                      <If when={row().is_archived}>
                        <View class="shrink-0 px-1.5 py-0.5 rounded-[4px] bg-muted">
                          <Text class="text-[10px] text-muted-foreground">
                            {t("reports.accountFlow.archived")}
                          </Text>
                        </View>
                      </If>
                    </View>
                    <Text class="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                      {String(row().transaction_count)}
                    </Text>
                  </View>
                  <View class="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 min-w-0">
                    <View class="flex-row items-center gap-1 min-w-0">
                      <Text class="text-[11px] text-muted-foreground shrink-0">
                        {t("reports.accountFlow.columns.income")}
                      </Text>
                      <Text
                        testID="account-flow-income"
                        class="text-[12px] text-foreground tabular-nums"
                      >
                        {formatAmount(row().income_cents, currency())}
                      </Text>
                    </View>
                    <View class="flex-row items-center gap-1 min-w-0">
                      <Text class="text-[11px] text-muted-foreground shrink-0">
                        {t("reports.accountFlow.columns.expense")}
                      </Text>
                      <Text
                        testID="account-flow-expense"
                        class="text-[12px] text-foreground tabular-nums"
                      >
                        {formatAmount(row().expense_cents, currency())}
                      </Text>
                    </View>
                    <View class="flex-row items-center gap-1 min-w-0">
                      <Text class="text-[11px] text-muted-foreground shrink-0">
                        {t("reports.accountFlow.columns.net")}
                      </Text>
                      <Text class="text-[12px] font-medium text-foreground tabular-nums">
                        {formatAmount(row().income_cents - row().expense_cents, currency())}
                      </Text>
                    </View>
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
