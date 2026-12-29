import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { currentLocale, t } from "../i18n";
import { formatAmount } from "../money";
import { activeBook, books } from "../state/bookStore";
import { CLOSABLE_FEATURES, isFeatureClosed, setFeatureClosed } from "../state/featureToggles";
import { setWindowClosePolicy, windowClosePolicy } from "../state/desktop";
import {
  accounts,
  baseCurrency,
  categories,
  currencies,
  currencyByCode,
  lastEventName,
  merchants,
  referenceError,
  referenceStatus,
  referenceVersion,
  refreshReferenceData,
} from "../state/referenceStore";
import { ReportsView } from "../reports/ReportsView";
import { viewLabel, type RouteName } from "../state/router";
import { activeGranularity, lastShortcutAction, pageIndex, periodOffset } from "../state/shortcuts";
import { toastInfo } from "../state/toast";

function StatCard(props: { label: string; value: () => string; testID?: string }) {
  return (
    <View class="flex-1 min-w-[140px] rounded-[10px] border border-border bg-card p-3.5 gap-1">
      <Text class="text-[12px] text-muted-foreground">{props.label}</Text>
      <Text testID={props.testID} class="text-[18px] font-semibold text-card-foreground">
        {props.value()}
      </Text>
    </View>
  );
}

export function ViewPlaceholder(props: { routeName: RouteName; embedded?: boolean }) {
  const sampleCurrency = () =>
    currencyByCode(baseCurrency()) ?? {
      code: "CNY",
      name: "人民币",
      symbol: "¥",
      decimal_places: 2,
    };

  return (
    <If
      when={props.routeName === "reports"}
      else={
        <Scroll class="flex-1 min-h-0">
          <View testID={`view-${props.routeName}`} class="gap-4 pb-6">
            <View class="rounded-[12px] border border-border bg-card p-5 gap-3">
              <View class="flex-row items-center justify-between gap-2">
                <View class="gap-0.5">
                  <Text class="text-[15px] font-semibold text-card-foreground">
                    {viewLabel(props.routeName)}
                  </Text>
                  <Text class="text-[12px] text-muted-foreground">
                    {activeBook()?.name ?? t("books.entry.label")} · {baseCurrency()} ·{" "}
                    {referenceStatus()} (v{referenceVersion()})
                  </Text>
                </View>
                <Button
                  testID="refresh-ref-btn"
                  class="h-8 px-3 rounded-[8px] border border-border bg-secondary items-center justify-center hover:bg-accent"
                  onPress={() => {
                    void refreshReferenceData();
                    toastInfo(t("common.retry"));
                  }}
                >
                  <Text class="text-[12px] text-secondary-foreground">{t("common.retry")}</Text>
                </Button>
              </View>

              <If when={referenceError() !== null}>
                <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 py-2">
                  <Text class="text-[12px] text-destructive">{referenceError() ?? ""}</Text>
                </View>
              </If>

              <View class="flex-row flex-wrap gap-3">
                <StatCard
                  testID="stat-sample-amount"
                  label={currentLocale() === "en-US" ? "Sample Amount" : "示例金额"}
                  value={() => formatAmount(1285000, sampleCurrency())}
                />
                <StatCard
                  testID="stat-accounts"
                  label={t("common.nav.accounts")}
                  value={() => String(accounts().length)}
                />
                <StatCard
                  testID="stat-categories"
                  label={currentLocale() === "en-US" ? "Categories" : "分类"}
                  value={() => String(categories().length)}
                />
                <StatCard
                  testID="stat-merchants"
                  label={t("common.nav.merchants")}
                  value={() => String(merchants().length)}
                />
                <StatCard
                  testID="stat-currencies"
                  label={baseCurrency()}
                  value={() => String(currencies().length)}
                />
              </View>
            </View>

            <View class="rounded-[12px] border border-border bg-card p-4 gap-2">
              <Text class="text-[13px] font-semibold text-card-foreground">
                {t("common.app.name")}
              </Text>
              <View class="flex-row flex-wrap gap-3">
                <Text testID="shortcut-granularity" class="text-[12px] text-muted-foreground">
                  m/q/y: {activeGranularity()}
                </Text>
                <Text testID="shortcut-period-offset" class="text-[12px] text-muted-foreground">
                  ,/./offset: {periodOffset()}
                </Text>
                <Text testID="shortcut-page-index" class="text-[12px] text-muted-foreground">
                  [/]/page: {pageIndex()}
                </Text>
                <Text testID="shortcut-last-action" class="text-[12px] text-muted-foreground">
                  last: {lastShortcutAction() ?? "-"}
                </Text>
                <Text testID="push-last-event" class="text-[12px] text-muted-foreground">
                  event: {lastEventName() ?? "-"}
                </Text>
                <Text testID="book-count" class="text-[12px] text-muted-foreground">
                  books: {books().length}
                </Text>
              </View>
            </View>

            <If when={props.routeName === "settings" && !props.embedded}>
              <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="text-[13px] font-semibold text-card-foreground">
                    {t("common.nav.settings")}
                  </Text>
                  <Button
                    testID="close-policy-toggle-btn"
                    class="h-7 px-2.5 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent"
                    onPress={() => {
                      setWindowClosePolicy(windowClosePolicy() === "quit" ? "tray" : "quit");
                    }}
                  >
                    <Text class="text-[11px] text-secondary-foreground">
                      close: {windowClosePolicy()}
                    </Text>
                  </Button>
                </View>
                <View class="flex-row flex-wrap gap-2">
                  <Each of={CLOSABLE_FEATURES} key={(id) => id}>
                    {(id) => {
                      const closed = () => isFeatureClosed(id());
                      return (
                        <Button
                          testID={`feature-toggle-${id()}`}
                          class={`h-7 px-2.5 rounded-[6px] border items-center justify-center ${
                            closed()
                              ? "border-border bg-secondary opacity-60"
                              : "border-primary/40 bg-primary/10"
                          }`}
                          onPress={() => {
                            setFeatureClosed(id(), !closed());
                          }}
                        >
                          <Text
                            class={`text-[12px] ${
                              closed() ? "text-muted-foreground" : "text-primary font-medium"
                            }`}
                          >
                            {viewLabel(id())}
                          </Text>
                        </Button>
                      );
                    }}
                  </Each>
                </View>
              </View>
            </If>
          </View>
        </Scroll>
      }
    >
      <ReportsView embedded={props.embedded} />
    </If>
  );
}
