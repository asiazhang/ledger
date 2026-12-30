import { cleanup, effect, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { LedgerInvestment, LedgerTransactions } from "../../api";
import { t } from "nsh/i18n";
import { formatAmount, formatPrice, formatQuantity } from "../../money";
import type {
  InvestmentTransactionRow,
  TransactionConvert,
  TransactionOrderSummary,
  TransactionSplit,
} from "../../types";
import {
  AppDialog,
  MODAL_WHEEL_LINE_HEIGHT_PX,
  ModalCard,
  scrollWheelLineHeight,
} from "../../components";
import { accountById, currencyByCode } from "../../state/referenceStore";
import { isPhoneTier } from "../../state/responsive";
import { formatSignedQuantity, instrumentDisplayLabel } from "./investmentHelpers";

function DetailRow(props: { label: string; value: string }) {
  return (
    <View class="flex-row items-start justify-between gap-3 py-1.5 border-b border-border/40">
      <Text class="text-[12px] text-muted-foreground shrink-0">{props.label}</Text>
      <Text class="text-[12px] text-foreground text-right flex-1 tabular-nums">{props.value}</Text>
    </View>
  );
}

export function InvestmentDetailModal(props: {
  open: () => boolean;
  row: () => InvestmentTransactionRow | null;
  onClose: () => void;
}) {
  const convert = signal<TransactionConvert | null>(null);
  const split = signal<TransactionSplit | null>(null);
  const order = signal<TransactionOrderSummary | null>(null);
  const loading = signal(false);

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  let lastKey: string | null = null;
  effect(() => {
    const isOpen = props.open();
    const r = props.row();
    const key = isOpen && r ? `${r.kind}:${r.id}` : null;
    if (key === lastKey) return;
    lastKey = key;
    queueMicrotask(() => {
      if (!mounted || lastKey !== key) return;
      convert.set(null);
      split.set(null);
      order.set(null);
      if (!isOpen || !r) return;

      const tasks: Promise<void>[] = [];
      loading.set(true);
      if (r.kind === "convert") {
        tasks.push(
          (LedgerInvestment.getTransactionConvert(r.id) as Promise<TransactionConvert>)
            .then((res) => {
              if (mounted && lastKey === key) convert.set(res);
            })
            .catch(() => {}),
        );
      } else if (r.kind === "split") {
        tasks.push(
          (LedgerInvestment.getTransactionSplit(r.id) as Promise<TransactionSplit>)
            .then((res) => {
              if (mounted && lastKey === key) split.set(res);
            })
            .catch(() => {}),
        );
      }
      if (r.source_order_no) {
        tasks.push(
          (
            LedgerTransactions.getTransactionOrderSummary(
              r.source_order_no,
            ) as Promise<TransactionOrderSummary>
          )
            .then((res) => {
              if (mounted && lastKey === key) order.set(res);
            })
            .catch(() => {}),
        );
      }
      void Promise.all(tasks).finally(() => {
        if (mounted && lastKey === key) loading.set(false);
      });
    });
  });

  const rowCurrency = () => currencyByCode(props.row()?.currency_code ?? "");
  const acctName = () => {
    const id = props.row()?.account_id;
    return id ? (accountById(id)?.name ?? "-") : "-";
  };

  return (
    <AppDialog
      name="investment-detail"
      testID="investment-detail-dialog"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="investment-detail-dialog-card" width={500} maxHeight={600}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("transactions.detail.title")}
          </Text>
          <Button
            testID="investment-detail-close"
            class="w-7 h-7 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={() => props.onClose()}
          >
            <Text class="text-[14px] text-muted-foreground">×</Text>
          </Button>
        </View>

        <Scroll
          smoothWheel
          wheelLineHeight={scrollWheelLineHeight(MODAL_WHEEL_LINE_HEIGHT_PX)}
          class={isPhoneTier() ? "flex-1 min-h-0 px-5 py-4" : "max-h-[460px] px-5 py-4"}
        >
          <If when={props.row() !== null}>
            <View class="gap-3">
              <If when={loading()}>
                <Text class="text-[12px] text-muted-foreground">加载中...</Text>
              </If>

              <If when={props.row()?.kind === "convert" && convert() !== null}>
                <View testID="convert-detail-body" class="gap-1">
                  <DetailRow
                    label={t("transactions.kind.convert")}
                    value={`${convert()!.out_symbol} → ${convert()!.in_symbol}`}
                  />
                  <DetailRow label={t("transactions.form.date")} value={props.row()!.date} />
                  <DetailRow label={t("investments.form.account")} value={acctName()} />
                  <DetailRow
                    label={t("investments.form.convertOutInstrument")}
                    value={instrumentDisplayLabel(
                      convert()!.out_symbol,
                      convert()!.out_instrument_name,
                    )}
                  />
                  <DetailRow
                    label={t("investments.form.convertOutShares")}
                    value={formatQuantity(convert()!.out_quantity)}
                  />
                  <DetailRow
                    label={t("investments.form.convertOutAmount")}
                    value={formatAmount(
                      convert()!.out_amount_cents,
                      currencyByCode(convert()!.currency_code),
                    )}
                  />
                  <DetailRow
                    label={t("investments.form.convertInInstrument")}
                    value={instrumentDisplayLabel(
                      convert()!.in_symbol,
                      convert()!.in_instrument_name,
                    )}
                  />
                  <DetailRow
                    label={t("investments.form.convertInShares")}
                    value={formatQuantity(convert()!.in_quantity)}
                  />
                  <DetailRow
                    label={t("investments.form.convertInAmount")}
                    value={formatAmount(
                      convert()!.in_amount_cents,
                      currencyByCode(convert()!.currency_code),
                    )}
                  />
                  <DetailRow
                    label={t("investments.form.fee")}
                    value={formatAmount(
                      convert()!.fee_cents,
                      currencyByCode(convert()!.currency_code),
                    )}
                  />
                  <DetailRow
                    label={t("investments.form.convertCarriedCost")}
                    value={formatAmount(
                      convert()!.carried_cost_cents,
                      currencyByCode(convert()!.currency_code),
                    )}
                  />
                  <DetailRow label={t("transactions.form.note")} value={props.row()!.note ?? "-"} />
                  <Text testID="convert-detail-hint" class="text-[12px] text-muted-foreground pt-2">
                    {t("investments.form.convertHint")}
                  </Text>
                </View>
              </If>

              <If when={props.row()?.kind === "split" && split() !== null}>
                <View testID="split-detail-body" class="gap-1">
                  <DetailRow
                    label={t("transactions.kind.split")}
                    value={instrumentDisplayLabel(split()!.symbol, split()!.instrument_name)}
                  />
                  <DetailRow
                    label={t("investments.form.splitShares")}
                    value={formatSignedQuantity(split()!.quantity, formatQuantity)}
                  />
                  <DetailRow label={t("investments.form.splitDate")} value={props.row()!.date} />
                  <DetailRow label={t("investments.form.account")} value={acctName()} />
                  <DetailRow label={t("transactions.form.note")} value={props.row()!.note ?? "-"} />
                  <Text testID="split-detail-hint" class="text-[12px] text-muted-foreground pt-2">
                    {t("investments.form.splitHint")}
                  </Text>
                </View>
              </If>

              <If when={props.row()?.kind === "dividend"}>
                <View testID="dividend-detail-body" class="gap-1">
                  <DetailRow
                    label={t("transactions.kind.dividend")}
                    value={instrumentDisplayLabel(
                      props.row()!.symbol,
                      props.row()!.instrument_name,
                    )}
                  />
                  <DetailRow
                    label={t("transactions.field.amount")}
                    value={formatAmount(props.row()!.amount_cents, rowCurrency())}
                  />
                  <DetailRow label={t("transactions.form.date")} value={props.row()!.date} />
                  <DetailRow label={t("transactions.field.account")} value={acctName()} />
                  <DetailRow label={t("transactions.form.note")} value={props.row()!.note ?? "-"} />
                  <Text
                    testID="dividend-detail-hint"
                    class="text-[12px] text-muted-foreground pt-2"
                  >
                    {t("investments.form.dividendHint")}
                  </Text>
                </View>
              </If>

              <If when={props.row()?.kind === "buy" || props.row()?.kind === "sell"}>
                <View testID="trade-detail-body" class="gap-1">
                  <DetailRow
                    label={t("investments.ledger.columns.kind")}
                    value={t(`transactions.kind.${props.row()!.kind}`)}
                  />
                  <DetailRow
                    label={t("investments.ledger.columns.instrument")}
                    value={instrumentDisplayLabel(
                      props.row()!.symbol,
                      props.row()!.instrument_name,
                    )}
                  />
                  <If when={props.row()!.trade !== null}>
                    <DetailRow
                      label={t("investments.ledger.columns.quantity")}
                      value={formatQuantity(props.row()!.trade!.quantity)}
                    />
                    <DetailRow
                      label={t("investments.ledger.columns.price")}
                      value={formatPrice(props.row()!.trade!.price_cents, rowCurrency())}
                    />
                    <DetailRow
                      label={t("investments.ledger.columns.fee")}
                      value={formatAmount(props.row()!.trade!.fee_cents, rowCurrency())}
                    />
                  </If>
                  <DetailRow
                    label={t("investments.ledger.columns.amount")}
                    value={formatAmount(props.row()!.amount_cents, rowCurrency())}
                  />
                  <DetailRow label={t("transactions.form.date")} value={props.row()!.date} />
                  <DetailRow label={t("investments.form.account")} value={acctName()} />
                  <If when={props.row()!.funding_account_id !== null}>
                    <DetailRow
                      label={t("investments.ledger.columns.fundingAccount")}
                      value={accountById(props.row()!.funding_account_id!)?.name ?? "-"}
                    />
                  </If>
                  <DetailRow label={t("transactions.form.note")} value={props.row()!.note ?? "-"} />
                </View>
              </If>

              <If when={order() !== null}>
                <View
                  testID="investment-order-summary"
                  class="rounded-[8px] border border-border bg-secondary/30 p-3 gap-1"
                >
                  <Text class="text-[12px] font-medium text-foreground">
                    订单汇总 · {order()!.source_order_no}
                  </Text>
                  <Text class="text-[11px] text-muted-foreground tabular-nums">
                    共 {order()!.row_count} 条 ·{" "}
                    {formatAmount(
                      order()!.total_amount_cents,
                      currencyByCode(order()!.currency_code ?? ""),
                    )}
                  </Text>
                </View>
              </If>
            </View>
          </If>
        </Scroll>
      </ModalCard>
    </AppDialog>
  );
}
