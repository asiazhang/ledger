import { cleanup, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { LedgerInvestment } from "../../api";
import { t } from "../../i18n";
import type { PriceStaleness } from "../../types";
import { onLedgerEvent } from "../state/referenceStore";
import { navigate } from "../state/router";
import { HistoryBackfillIndicator } from "./HistoryBackfillIndicator";
import { HoldingsOverview } from "./HoldingsOverview";
import { InstrumentBrowser } from "./InstrumentBrowser";
import { InvestmentLedgerTab } from "./InvestmentLedgerTab";
import { InvestmentOverviewPanel } from "./InvestmentOverviewPanel";
import {
  investmentsActiveTab,
  updateHistoryBackfillFromPayload,
  type InvestmentsTab,
} from "./investmentHelpers";
import { RealizedPnlPanel } from "./RealizedPnlPanel";

const TABS: { key: InvestmentsTab; labelKey: string }[] = [
  { key: "overview", labelKey: "investments.tabs.overview" },
  { key: "pnl", labelKey: "investments.tabs.pnl" },
  { key: "holdings", labelKey: "investments.tabs.holdings" },
  { key: "ledger", labelKey: "investments.tabs.ledger" },
  { key: "instruments", labelKey: "investments.tabs.instruments" },
];

export function InvestmentsView() {
  const staleness = signal<PriceStaleness | null>(null);

  const loadStaleness = async () => {
    try {
      const res = (await LedgerInvestment.instrumentPriceStaleness()) as PriceStaleness;
      staleness.set(res);
    } catch {
      staleness.set(null);
    }
  };

  void loadStaleness();
  const offLedger = onLedgerEvent((ev) => {
    if (ev.event === "ledger:history-backfill-progress") {
      updateHistoryBackfillFromPayload(ev.payload);
    } else if (ev.event === "ledger:prices-changed" || ev.event === "ledger:changed") {
      void loadStaleness();
    }
  });
  cleanup(() => offLedger());

  return (
    <Scroll class="flex-1 min-h-0">
      <View testID="view-investments" class="gap-3 pb-6">
        <If when={(staleness()?.stale_count ?? 0) > 0}>
          <View
            testID="price-staleness-alert"
            class="rounded-[10px] border border-warning/40 bg-warning/10 px-3.5 py-2.5 gap-1"
          >
            <View class="flex-row flex-wrap items-center gap-2">
              <Text class="text-[12px] text-warning flex-1">
                {t("investments.staleness.message", {
                  count: staleness()?.stale_count ?? 0,
                  days: staleness()?.threshold_days ?? 0,
                })}
              </Text>
              <If when={investmentsActiveTab() !== "instruments"}>
                <Button
                  testID="price-staleness-go-sync"
                  class="h-6 px-2.5 rounded-[5px] border border-warning/40 bg-warning/15 hover:bg-warning/25 items-center justify-center"
                  onPress={() => investmentsActiveTab.set("instruments")}
                >
                  <Text class="text-[11px] font-medium text-warning">
                    {t("investments.staleness.goSync")}
                  </Text>
                </Button>
              </If>
            </View>
            <Text testID="price-staleness-hint" class="text-[11px] text-muted-foreground">
              {t("investments.staleness.hint")}
            </Text>
          </View>
        </If>

        <HistoryBackfillIndicator />

        <View class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
          <View class="flex-row flex-wrap items-center gap-1">
            <Each of={TABS} key={(tab) => tab.key}>
              {(tab) => {
                const item = tab();
                const active = () => investmentsActiveTab() === item.key;
                return (
                  <Button
                    testID={`investments-tab-${item.key}`}
                    class={`h-8 px-3 rounded-[7px] items-center justify-center ${
                      active()
                        ? "bg-primary/12 border border-primary/40"
                        : "hover:bg-accent border border-transparent"
                    }`}
                    onPress={() => investmentsActiveTab.set(item.key)}
                  >
                    <Text
                      class={`text-[13px] whitespace-nowrap ${
                        active() ? "text-primary font-medium" : "text-muted-foreground"
                      }`}
                    >
                      {t(item.labelKey)}
                    </Text>
                  </Button>
                );
              }}
            </Each>
          </View>

          <Button
            testID="investments-go-cross-book"
            class="h-7 px-2.5 rounded-[6px] border border-border bg-secondary hover:bg-accent items-center justify-center"
            onPress={() => navigate("cross-book-summary")}
          >
            <Text class="text-[11px] text-secondary-foreground">
              {t("common.nav.cross-book-summary")}
            </Text>
          </Button>
        </View>

        <If when={investmentsActiveTab() === "overview"}>
          <InvestmentOverviewPanel />
        </If>
        <If when={investmentsActiveTab() === "pnl"}>
          <RealizedPnlPanel />
        </If>
        <If when={investmentsActiveTab() === "holdings"}>
          <HoldingsOverview />
        </If>
        <If when={investmentsActiveTab() === "ledger"}>
          <InvestmentLedgerTab />
        </If>
        <If when={investmentsActiveTab() === "instruments"}>
          <InstrumentBrowser />
        </If>
      </View>
    </Scroll>
  );
}
