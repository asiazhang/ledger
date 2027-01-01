import { cleanup, effect, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { LedgerTransactions } from "../../api";
import { AppDialog, MODAL_WHEEL_LINE_HEIGHT_PX, scrollWheelLineHeight } from "../../components";
import { t, type TranslationKey } from "nsh/i18n";
import { formatAmount } from "../../money";
import type { Transaction, TransactionOrderSummary } from "../../types";
import { KIND_META, supportsRowEdit } from "../../state/coreDomain";
import {
  isPhoneTier,
  modalCardClass,
  modalCardStyle,
  touchControlHeight,
} from "../../state/responsive";
import {
  accountById,
  categoryPath,
  currencyByCode,
  merchantById,
} from "../../state/referenceStore";

export interface TransactionDetailModalProps {
  open: () => boolean;
  transaction: () => Transaction | null;
  onClose: () => void;
  onEdit?: (tx: Transaction) => void;
  onRefund?: (tx: Transaction) => void;
  onDelete?: (tx: Transaction) => void;
  onLocate?: (tx: Transaction) => void;
}

function DetailRow(props: { label: string; value: () => string }) {
  return (
    <View class="flex-row items-start justify-between gap-3 py-1 border-b border-border/40">
      <Text class="text-[12px] text-muted-foreground shrink-0">{props.label}</Text>
      <Text class="text-[12px] text-foreground text-right flex-1">{props.value()}</Text>
    </View>
  );
}

export function TransactionDetailModal(props: TransactionDetailModalProps) {
  const orderSummary = signal<TransactionOrderSummary | null>(null);
  const orderLoading = signal(false);
  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  let lastOrderNo: string | null = null;

  effect(() => {
    const tx = props.transaction();
    const orderNo = props.open() ? (tx?.source_order_no ?? null) : null;
    if (orderNo === lastOrderNo) return;
    lastOrderNo = orderNo;
    queueMicrotask(() => {
      if (!mounted || lastOrderNo !== orderNo) return;
      orderSummary.set(null);
      if (!orderNo) return;
      orderLoading.set(true);
      void LedgerTransactions.getTransactionOrderSummary(orderNo)
        .then((res) => {
          if (mounted && lastOrderNo === orderNo) {
            orderSummary.set(res as TransactionOrderSummary);
          }
        })
        .catch(() => {
          if (mounted && lastOrderNo === orderNo) orderSummary.set(null);
        })
        .finally(() => {
          if (mounted && lastOrderNo === orderNo) orderLoading.set(false);
        });
    });
  });

  const cur = () => {
    const tx = props.transaction();
    return tx ? currencyByCode(tx.currency_code) : undefined;
  };

  return (
    <AppDialog
      name="tx-detail"
      testID="tx-detail-dialog"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <View class={modalCardClass("w-[520px]")} style={modalCardStyle(520, 620)}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between gap-2">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("transactions.detail.title")}
          </Text>
          <Button
            testID="tx-detail-close"
            class="w-7 h-7 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={() => {
              props.onClose();
            }}
          >
            <Text class="text-[14px] text-muted-foreground">×</Text>
          </Button>
        </View>

        <Scroll
          smoothWheel
          wheelLineHeight={scrollWheelLineHeight(MODAL_WHEEL_LINE_HEIGHT_PX)}
          class={isPhoneTier() ? "flex-1 min-h-0 px-5 py-4" : "max-h-[460px] px-5 py-4"}
        >
          <If when={props.transaction() !== null}>
            <View class="gap-3">
              <View class="flex-row items-center justify-between gap-2">
                <View
                  class={`rounded-full border px-2.5 h-6 flex-row items-center justify-center shrink-0 ${
                    KIND_META[props.transaction()!.kind]?.badgeClass ?? "bg-muted border-border"
                  }`}
                >
                  <Text
                    class={`text-[12px] font-medium whitespace-nowrap ${
                      KIND_META[props.transaction()!.kind]?.textClass ?? "text-foreground"
                    }`}
                  >
                    {t(
                      (KIND_META[props.transaction()!.kind]?.labelKey ??
                        "transactions.kind.expense") as TranslationKey,
                    )}
                  </Text>
                </View>
                <Text
                  class={`text-[20px] font-semibold tabular-nums ${
                    KIND_META[props.transaction()!.kind]?.textClass ?? "text-foreground"
                  }`}
                >
                  {KIND_META[props.transaction()!.kind]?.sign ?? ""}
                  {formatAmount(props.transaction()!.amount_cents, cur())}
                </Text>
              </View>

              <View class="gap-0.5">
                <DetailRow label="日期" value={() => props.transaction()?.date ?? "-"} />
                <DetailRow
                  label="账户"
                  value={() => {
                    const tx = props.transaction();
                    if (!tx) return "-";
                    const from = tx.account_id
                      ? (accountById(tx.account_id)?.name ?? tx.account_id)
                      : "多账户拆账";
                    if (tx.kind === "transfer" && tx.to_account_id) {
                      const to = accountById(tx.to_account_id)?.name ?? tx.to_account_id;
                      return `${from} → ${to}`;
                    }
                    return from;
                  }}
                />
                <DetailRow
                  label="分类"
                  value={() => categoryPath(props.transaction()?.category_id) || "-"}
                />
                <DetailRow
                  label="商户"
                  value={() => {
                    const mid = props.transaction()?.merchant_id;
                    return mid ? (merchantById(mid)?.name ?? mid) : "-";
                  }}
                />
                <DetailRow label="备注" value={() => props.transaction()?.note || "-"} />
                <If when={props.transaction()?.source !== null}>
                  <DetailRow
                    label="来源"
                    value={() => props.transaction()?.source?.display_name ?? "-"}
                  />
                </If>
                <If when={props.transaction()?.refund_of_transaction_id !== null}>
                  <DetailRow
                    label="原支出 ID"
                    value={() => props.transaction()?.refund_of_transaction_id ?? "-"}
                  />
                </If>
                <DetailRow label="交易 ID" value={() => props.transaction()?.id ?? "-"} />
              </View>

              <If when={(props.transaction()?.fundings.length ?? 0) > 0}>
                <View
                  testID="tx-detail-fundings"
                  class="rounded-[8px] border border-border bg-background/60 p-3 gap-1.5"
                >
                  <Text class="text-[12px] font-semibold text-foreground">
                    资金拆账明细（{props.transaction()?.fundings.length ?? 0}）
                  </Text>
                  <Each
                    of={props.transaction()?.fundings ?? []}
                    key={(f, i) => `${f.account_id}-${i}`}
                  >
                    {(item) => (
                      <View class="flex-row items-center justify-between gap-2">
                        <Text class="text-[12px] text-foreground">
                          {accountById(item().account_id)?.name ?? item().account_id}
                          {item().label ? ` · ${item().label}` : ""}
                        </Text>
                        <Text class="text-[12px] font-medium tabular-nums text-foreground">
                          {formatAmount(item().amount_cents, cur())}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </If>

              <If when={(props.transaction()?.purchases.length ?? 0) > 0}>
                <View
                  testID="tx-detail-purchases"
                  class="rounded-[8px] border border-border bg-background/60 p-3 gap-1.5"
                >
                  <Text class="text-[12px] font-semibold text-foreground">
                    商品明细（{props.transaction()?.purchases.length ?? 0}）
                  </Text>
                  <Each of={props.transaction()?.purchases ?? []} key={(p, i) => `${p.name}-${i}`}>
                    {(item) => (
                      <View class="flex-row items-center justify-between gap-2">
                        <Text class="text-[12px] text-foreground">
                          {item().name} × {item().quantity}
                        </Text>
                        <Text class="text-[12px] text-muted-foreground tabular-nums">
                          {item().unit_price_cents != null
                            ? formatAmount(item().unit_price_cents as number, cur())
                            : "-"}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </If>

              <If when={orderLoading() || orderSummary() !== null}>
                <View
                  testID="tx-detail-order"
                  class="rounded-[8px] border border-border bg-background/60 p-3 gap-1.5"
                >
                  <Text class="text-[12px] font-semibold text-foreground">
                    关联订单汇总（{props.transaction()?.source_order_no ?? ""}）
                  </Text>
                  <If when={orderLoading()}>
                    <Text class="text-[11px] text-muted-foreground">正在加载订单…</Text>
                  </If>
                  <If when={orderSummary() !== null}>
                    <Text class="text-[12px] text-muted-foreground">
                      共 {orderSummary()?.row_count ?? 0} 笔 · 合计{" "}
                      {formatAmount(orderSummary()?.total_amount_cents ?? 0, cur())}
                    </Text>
                  </If>
                </View>
              </If>
            </View>
          </If>
        </Scroll>

        <View class="shrink-0 px-5 py-3 border-t border-border bg-background/40 flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row items-center gap-2">
            <If when={props.onLocate !== undefined && props.transaction() !== null}>
              <Button
                testID="tx-detail-locate"
                class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-primary/50 bg-primary/10 items-center justify-center hover:bg-primary/20`}
                onPress={() => {
                  const tx = props.transaction();
                  if (tx && props.onLocate) props.onLocate(tx);
                }}
              >
                <Text class="text-[12px] text-primary whitespace-nowrap">在交易列表中定位</Text>
              </Button>
            </If>
            <If
              when={
                props.onEdit !== undefined &&
                props.transaction() !== null &&
                supportsRowEdit(props.transaction()!)
              }
            >
              <Button
                testID="tx-detail-edit"
                class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
                onPress={() => {
                  const tx = props.transaction();
                  if (tx && props.onEdit) props.onEdit(tx);
                }}
              >
                <Text class="text-[12px] text-secondary-foreground whitespace-nowrap">编辑</Text>
              </Button>
            </If>
            <If
              when={
                props.onRefund !== undefined &&
                props.transaction()?.kind === "expense" &&
                (props.transaction()?.fundings.length ?? 0) === 0
              }
            >
              <Button
                testID="tx-detail-refund"
                class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
                onPress={() => {
                  const tx = props.transaction();
                  if (tx && props.onRefund) props.onRefund(tx);
                }}
              >
                <Text class="text-[12px] text-secondary-foreground whitespace-nowrap">退款</Text>
              </Button>
            </If>
          </View>
          <View class="flex-row items-center gap-2">
            <If when={props.onDelete !== undefined && props.transaction() !== null}>
              <Button
                testID="tx-detail-delete"
                class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-destructive/40 bg-destructive/10 items-center justify-center hover:bg-destructive/20`}
                onPress={() => {
                  const tx = props.transaction();
                  if (tx && props.onDelete) props.onDelete(tx);
                }}
              >
                <Text class="text-[12px] text-destructive whitespace-nowrap">删除</Text>
              </Button>
            </If>
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] bg-primary items-center justify-center`}
              onPress={() => {
                props.onClose();
              }}
            >
              <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                关闭
              </Text>
            </Button>
          </View>
        </View>
      </View>
    </AppDialog>
  );
}
