import { cleanup, Scroll, signal, Text, View } from "nsh";
import { Button, Tab, Tabs } from "nsh/base";
import { KeepAlivePanel } from "../../components";
import { LedgerInvestment, LedgerSync } from "../../api";
import { t, type TranslationKey } from "nsh/i18n";
import type { PriceStaleness } from "../../types";
import { reportAppError } from "../../state/desktop";
import { onLedgerEvent, subscribeLedgerChanged } from "../../state/referenceStore";
import { isPhoneTier, showShortcutHints } from "../../state/responsive";
import { bindViewShortcuts, tabShortcutBindings, tabShortcutHint } from "../../state/shortcuts";
import { toastError, toastSuccess } from "../../state/toast";
import { HistoryBackfillIndicator } from "./HistoryBackfillIndicator";
import { HoldingsOverview } from "./HoldingsOverview";
import { InvestmentLedgerTab } from "./InvestmentLedgerTab";
import { InvestmentOverviewPanel } from "./InvestmentOverviewPanel";
import {
  formatInstrumentSyncMessage,
  instrumentSyncBusy,
  instrumentSyncProgress,
  investmentsActiveTab,
  updateHistoryBackfillFromPayload,
  updateInstrumentSyncProgressFromPayload,
  type InvestmentsTab,
} from "./investmentHelpers";
import {
  currentInvestmentsCacheEpoch,
  readInvestmentsCache,
  writeInvestmentsCache,
} from "./investmentSnapshot";
import { RealizedPnlPanel } from "./RealizedPnlPanel";

const TABS: { key: InvestmentsTab; labelKey: string }[] = [
  { key: "overview", labelKey: "investments.tabs.overview" },
  { key: "pnl", labelKey: "investments.tabs.pnl" },
  { key: "holdings", labelKey: "investments.tabs.holdings" },
  { key: "ledger", labelKey: "investments.tabs.ledger" },
];

export function InvestmentsView(props: { embedded?: boolean } = {}) {
  const staleness = signal<PriceStaleness | null>(readInvestmentsCache()?.staleness ?? null);
  const tabLevel = props.embedded ? 2 : 1;
  let mounted = true;
  let stalenessSeq = 0;

  const loadStaleness = async () => {
    const seq = ++stalenessSeq;
    const epoch = currentInvestmentsCacheEpoch();
    try {
      const res = (await LedgerInvestment.instrumentPriceStaleness()) as PriceStaleness;
      if (!mounted || seq !== stalenessSeq) return;
      staleness.set(res);
      writeInvestmentsCache(epoch, (cache) => {
        cache.staleness = res;
      });
    } catch {
      if (!mounted || seq !== stalenessSeq) return;
      if (staleness() === null) staleness.set(null);
    }
  };

  const runStalenessSync = async () => {
    if (instrumentSyncBusy()) return;
    instrumentSyncBusy.set(true);
    try {
      const result = await LedgerSync.syncInstrumentInfo();
      toastSuccess(formatInstrumentSyncMessage(result));
      await loadStaleness();
    } catch (err) {
      toastError(t("investments.sync.failed", { message: reportAppError(err) }));
    } finally {
      instrumentSyncBusy.set(false);
      instrumentSyncProgress.set(null);
    }
  };

  const stalenessSyncLabel = () => {
    if (!instrumentSyncBusy()) return t("investments.staleness.syncNow");
    const progress = instrumentSyncProgress();
    if (progress) {
      return t("investments.sync.progress", {
        done: progress.done,
        total: progress.total,
      });
    }
    return t("investments.browser.syncing");
  };

  void loadStaleness();
  const offProgress = onLedgerEvent((ev) => {
    if (ev.event === "ledger:history-backfill-progress") {
      updateHistoryBackfillFromPayload(ev.payload);
    } else if (ev.event === "ledger:instrument-sync-progress") {
      updateInstrumentSyncProgressFromPayload(ev.payload);
    }
  });
  const ledgerSub = subscribeLedgerChanged(
    () => {
      void loadStaleness();
    },
    {
      scopes: ["instruments", "holdings", "prices", "transactions"],
      includePricesChanged: true,
    },
  );
  const unbindShortcuts = bindViewShortcuts(
    tabShortcutBindings(tabLevel, (index) => {
      const target = TABS[index];
      if (target) investmentsActiveTab.set(target.key);
    }),
    {
      view: "investments",
    },
  );
  cleanup(() => {
    mounted = false;
    offProgress();
    ledgerSub.unsubscribe();
    unbindShortcuts();
  });

  return (
    <View testID="view-investments" class="flex-1 min-h-0 gap-3">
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
            <Button
              testID="price-staleness-sync-now"
              disabled={instrumentSyncBusy()}
              class="min-h-6 py-0.5 px-2.5 rounded-[5px] border border-warning/40 bg-warning/15 hover:bg-warning/25 items-center justify-center disabled:opacity-50"
              onPress={() => {
                void runStalenessSync();
              }}
            >
              <Text class="text-[11px] font-medium text-warning whitespace-nowrap">
                {stalenessSyncLabel()}
              </Text>
            </Button>
          </View>
          <Text testID="price-staleness-hint" class="text-[11px] text-muted-foreground">
            {t("investments.staleness.hint")}
          </Text>
        </View>
      </If>

      <HistoryBackfillIndicator />

      <View class="flex-row items-center justify-between gap-2 border-b border-border">
        <If
          when={isPhoneTier()}
          else={
            <Tabs
              orientation="horizontal"
              accessibilityLabel={t("common.nav.investments")}
              class="flex-row flex-wrap items-center gap-1"
              indicatorClass="bottom-0 h-[2px] rounded-full bg-primary"
            >
              <Each of={TABS} key={(tab) => tab.key}>
                {(tab, idx) => {
                  const item = tab();
                  const active = () => investmentsActiveTab() === item.key;
                  const hint = () => tabShortcutHint(tabLevel, idx());
                  return (
                    <Tab
                      testID={`investments-tab-${item.key}`}
                      selected={active()}
                      class={`min-h-9 py-1 px-3 rounded-t-[6px] flex-row items-center justify-center gap-1.5 ${
                        active() ? "" : "hover:bg-accent/60"
                      }`}
                      onPress={() => investmentsActiveTab.set(item.key)}
                    >
                      <View class="flex-row items-baseline gap-1.5">
                        <Text
                          class={`text-[13px] whitespace-nowrap ${
                            active() ? "text-primary font-semibold" : "text-muted-foreground"
                          }`}
                        >
                          {t(item.labelKey as TranslationKey)}
                        </Text>
                        <If when={showShortcutHints() && hint() !== null}>
                          <Text
                            class={`text-[10px] whitespace-nowrap ${
                              active() ? "text-primary/75" : "text-muted-foreground/70"
                            }`}
                          >
                            {hint()}
                          </Text>
                        </If>
                      </View>
                    </Tab>
                  );
                }}
              </Each>
            </Tabs>
          }
        >
          <Scroll horizontal class="flex-1 min-w-0">
            <Tabs
              orientation="horizontal"
              accessibilityLabel={t("common.nav.investments")}
              class="flex-row items-center gap-0.5"
              indicatorClass="bottom-0 h-[2px] rounded-full bg-primary"
            >
              <Each of={TABS} key={(tab) => tab.key}>
                {(tab) => {
                  const item = tab();
                  const active = () => investmentsActiveTab() === item.key;
                  return (
                    <Tab
                      testID={`investments-tab-${item.key}`}
                      selected={active()}
                      class="min-h-10 py-1 px-3 rounded-t-[6px] flex-row items-center justify-center shrink-0"
                      onPress={() => investmentsActiveTab.set(item.key)}
                    >
                      <Text
                        class={`text-[13px] whitespace-nowrap ${
                          active() ? "text-primary font-semibold" : "text-muted-foreground"
                        }`}
                      >
                        {t(item.labelKey as TranslationKey)}
                      </Text>
                    </Tab>
                  );
                }}
              </Each>
            </Tabs>
          </Scroll>
        </If>
      </View>

      <KeepAlivePanel active={() => investmentsActiveTab() === "overview"}>
        <Scroll class="flex-1 min-h-0">
          <View class="gap-3 pb-6">
            <InvestmentOverviewPanel />
          </View>
        </Scroll>
      </KeepAlivePanel>

      <KeepAlivePanel active={() => investmentsActiveTab() === "pnl"}>
        <Scroll class="flex-1 min-h-0">
          <View class="gap-3 pb-6">
            <RealizedPnlPanel />
          </View>
        </Scroll>
      </KeepAlivePanel>

      <KeepAlivePanel active={() => investmentsActiveTab() === "holdings"}>
        <If when={isPhoneTier()} else={<HoldingsOverview />}>
          <Scroll class="flex-1 min-h-0">
            <View class="gap-3 pb-6">
              <HoldingsOverview />
            </View>
          </Scroll>
        </If>
      </KeepAlivePanel>

      <KeepAlivePanel active={() => investmentsActiveTab() === "ledger"}>
        <InvestmentLedgerTab />
      </KeepAlivePanel>
    </View>
  );
}
