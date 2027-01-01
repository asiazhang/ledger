import { cleanup, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { LedgerCrossBook } from "../../api";
import { SCROLL_WHEEL_LINE_HEIGHT_PX, scrollWheelLineHeight } from "../../components";
import { t, type TranslationKey } from "nsh/i18n";
import { formatAmount } from "../../money";
import type { CrossBookBookStatus, CrossBookInvestmentSummary } from "../../types";
import { DashboardCard, InfoTip, SlotAlert, SlotSkeleton } from "../dashboard/DashboardParts";
import { reportAppError } from "../../state/desktop";
import {
  INVESTMENT_LEDGER_SCOPES,
  currencyByCode,
  subscribeLedgerChanged,
} from "../../state/referenceStore";

const TOTAL_SPECS = [
  {
    key: "marketValue",
    tipKey: "investments.concepts.marketValueTip",
    field: "market_value_cents" as const,
  },
  {
    key: "unrealizedPnl",
    tipKey: "investments.concepts.unrealizedPnlTip",
    field: "unrealized_pnl_cents" as const,
  },
  {
    key: "cumulativePnl",
    tipKey: "investments.concepts.cumulativePnlTip",
    field: "cumulative_pnl_cents" as const,
  },
  {
    key: "investableAssets",
    tipKey: "investments.concepts.investableAssetsTip",
    field: "investable_assets_cents" as const,
  },
];

function statusLabel(status: CrossBookBookStatus): string {
  return t(`crossBook.status.${status}`);
}

export function CrossBookSummaryView() {
  const summary = signal<CrossBookInvestmentSummary | null>(null);
  const loading = signal(false);
  const error = signal<string | null>(null);

  const load = async () => {
    loading.set(true);
    try {
      const res =
        (await LedgerCrossBook.crossBookInvestmentSummary()) as CrossBookInvestmentSummary;
      summary.set(res);
      error.set(null);
    } catch (err) {
      error.set(reportAppError(err));
    } finally {
      loading.set(false);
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
    },
  );
  cleanup(() => ledgerSub.unsubscribe());

  const currencyNote = () => {
    const s = summary();
    if (!s) return "";
    return s.converted
      ? t("crossBook.convertedNote", { currency: s.target_currency })
      : t("crossBook.sameCurrencyNote", { currency: s.target_currency });
  };

  const hasExcluded = () => (summary()?.books ?? []).some((b) => b.status !== "included");

  return (
    <Scroll
      smoothWheel
      wheelLineHeight={scrollWheelLineHeight(SCROLL_WHEEL_LINE_HEIGHT_PX)}
      class="flex-1 min-h-0"
    >
      <View testID="cross-book-summary" class="gap-4 pb-6">
        <If when={error() !== null}>
          <View class="gap-2">
            <SlotAlert
              testID="cross-book-error"
              message={`${t("crossBook.loadFailed")}：${error() ?? ""}`}
              onRetry={() => {
                void load();
              }}
              retryLabel={t("crossBook.retry")}
              retryTestID="cross-book-retry"
            />
          </View>
        </If>

        <If when={loading() && summary() === null}>
          <View testID="cross-book-loading">
            <SlotSkeleton rows={4} height={140} />
          </View>
        </If>

        <If when={summary() !== null}>
          <View class="gap-4">
            <If
              when={hasExcluded()}
              else={
                <View
                  testID="cross-book-note"
                  class="rounded-[10px] border border-border bg-secondary/40 px-3.5 py-2.5"
                >
                  <Text class="text-[12px] text-muted-foreground">{currencyNote()}</Text>
                </View>
              }
            >
              <View
                testID="cross-book-partial-note"
                class="rounded-[10px] border border-warning/40 bg-warning/10 px-3.5 py-2.5"
              >
                <Text class="text-[12px] text-warning">{t("crossBook.partialNote")}</Text>
              </View>
            </If>

            <View class="flex-row flex-wrap gap-3">
              <Each of={TOTAL_SPECS} key={(spec) => spec.key}>
                {(spec) => {
                  const item = spec();
                  const label = () => t(`crossBook.totals.${item.key}` as TranslationKey);
                  const tipText = () =>
                    t("investments.concepts.tipTemplate", {
                      body: t(item.tipKey as TranslationKey),
                      scope: t("investments.concepts.scopeCrossBook"),
                    });
                  return (
                    <View class="flex-1 min-w-[200px] rounded-[12px] border border-border bg-card p-4 gap-1.5">
                      <View class="flex-row items-center gap-1">
                        <Text class="text-[12px] text-muted-foreground">{label()}</Text>
                        <InfoTip
                          name={`cross-book-${item.key}`}
                          text={tipText()}
                          ariaLabel={t("investments.concepts.tipAria", { concept: label() })}
                          testID={`cross-book-${item.key}-info`}
                        />
                      </View>
                      <Text
                        testID={`summary-${item.key}`}
                        class="text-[22px] font-semibold tabular-nums text-card-foreground"
                      >
                        {formatAmount(
                          summary()![item.field],
                          currencyByCode(summary()!.target_currency),
                        )}
                      </Text>
                    </View>
                  );
                }}
              </Each>
            </View>

            <DashboardCard
              testID="cross-book-books-card"
              title={
                <Text class="text-[14px] font-semibold text-card-foreground">
                  {t("crossBook.booksTitle")}
                </Text>
              }
              extra={
                <View class="flex-row flex-wrap items-center gap-2 min-w-0 max-w-full">
                  <Text class="text-[12px] text-muted-foreground min-w-0 flex-1">
                    {currencyNote()}
                  </Text>
                  <Button
                    testID="cross-book-refresh"
                    class="h-7 px-2.5 rounded-[6px] border border-border bg-secondary hover:bg-accent shrink-0 items-center justify-center"
                    onPress={() => {
                      void load();
                    }}
                  >
                    <Text class="text-[11px] text-secondary-foreground whitespace-nowrap">
                      {t("common.retry")}
                    </Text>
                  </Button>
                </View>
              }
            >
              <View class="gap-1.5">
                <Each of={summary()?.books ?? []} key={(b) => b.id}>
                  {(b) => {
                    const book = b();
                    const included = book.status === "included";
                    return (
                      <View
                        testID={`summary-book-${book.id}`}
                        class="flex-row flex-wrap items-center justify-between gap-2 py-2 border-b border-border/40 min-w-0"
                      >
                        <View class="flex-row items-center gap-2 flex-1 min-w-0">
                          <Text class="text-[13px] font-medium text-foreground min-w-0 truncate">
                            {book.name}
                          </Text>
                          <If when={included}>
                            <View class="px-2 h-5 rounded-full bg-primary/12 border border-primary/30 shrink-0 justify-center">
                              <Text class="text-[11px] text-primary whitespace-nowrap">
                                {t("crossBook.activeTag")}
                              </Text>
                            </View>
                          </If>
                        </View>
                        <View
                          class={`px-2.5 h-5 rounded-full border shrink-0 justify-center ${
                            included
                              ? "bg-success/12 border-success/30"
                              : "bg-warning/12 border-warning/30"
                          }`}
                        >
                          <Text
                            class={`text-[11px] font-medium whitespace-nowrap ${
                              included ? "text-success" : "text-warning"
                            }`}
                          >
                            {book.status === "locked" ? "🔒 " : included ? "✓ " : ""}
                            {statusLabel(book.status)}
                          </Text>
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </DashboardCard>
          </View>
        </If>
      </View>
    </Scroll>
  );
}
