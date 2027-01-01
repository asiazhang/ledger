import { cleanup, effect, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { t } from "nsh/i18n";
import { LedgerTransactions } from "../../api";
import { AppDialog, ModalCard } from "../../components";
import { formatAmount } from "../../money";
import { reportAppError } from "../../state/desktop";
import {
  accountById,
  categoryPath,
  currencyByCode,
  insurerById,
  subscribeLedgerChanged,
} from "../../state/referenceStore";
import { isPhoneTier, touchControlHeight } from "../../state/responsive";
import type { Policy, PolicyStats, Transaction, TransactionListResult } from "../../types";
import {
  daysUntilPolicyExpiry,
  isPolicyExpired,
  policyPeriodProgress,
  policyStatAmountText,
} from "./policyHelpers";

export interface PolicyDetailModalProps {
  open: () => boolean;
  policy: () => Policy | null;
  stats: () => PolicyStats | undefined;
  onClose: () => void;
}

export function PolicyDetailModal(props: PolicyDetailModalProps) {
  const txItems = signal<Transaction[]>([]);
  const txTotal = signal(0);
  const loading = signal(false);
  const loadError = signal<string | null>(null);

  let mounted = true;
  let activePolicyId: string | null = null;
  let requestSeq = 0;

  const fetchTransactions = async (policyId: string) => {
    const seq = ++requestSeq;
    loading.set(true);
    loadError.set(null);
    try {
      const res = (await LedgerTransactions.listTransactions({
        policy_id: policyId,
        page: 1,
        page_size: 200,
      })) as TransactionListResult;
      if (!mounted || seq !== requestSeq || activePolicyId !== policyId) return;
      txItems.set(res.items ?? []);
      txTotal.set(res.total ?? res.items?.length ?? 0);
    } catch (err) {
      if (!mounted || seq !== requestSeq || activePolicyId !== policyId) return;
      loadError.set(reportAppError(err));
    } finally {
      if (mounted && seq === requestSeq && activePolicyId === policyId) {
        loading.set(false);
      }
    }
  };

  const ledgerSub = subscribeLedgerChanged(
    () => {
      if (props.open() && activePolicyId) {
        void fetchTransactions(activePolicyId);
      }
    },
    { scopes: ["transactions", "policies"] },
  );

  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
  });

  effect(() => {
    const p = props.open() ? props.policy() : null;
    const pid = p?.id ?? null;
    if (pid === activePolicyId) return;
    activePolicyId = pid;
    requestSeq += 1;
    queueMicrotask(() => {
      if (!mounted) return;
      if (!pid) {
        txItems.set([]);
        txTotal.set(0);
        loadError.set(null);
        loading.set(false);
        return;
      }
      void fetchTransactions(pid);
    });
  });

  const expiryMeta = () => {
    const p = props.policy();
    if (!p) return { label: "—", cls: "bg-muted text-muted-foreground" };
    const exp = isPolicyExpired(p, props.stats());
    const days = daysUntilPolicyExpiry(p);
    const soon = !exp && days !== null && days >= 0 && days <= 30;
    const label = exp
      ? t("policies.expiry.expired")
      : soon
        ? days === 0
          ? t("policies.expiry.expiringToday")
          : t("policies.expiry.daysLeft", { n: days ?? 0 })
        : t("policies.expiry.active");
    const cls = exp
      ? "bg-muted text-muted-foreground"
      : soon
        ? "bg-warning/15 text-warning"
        : "bg-success/15 text-success";
    return { label, cls };
  };

  const coverageText = () => {
    const p = props.policy();
    if (!p || p.coverage_amount_cents === null || p.coverage_currency_code === null) {
      return "—";
    }
    return formatAmount(p.coverage_amount_cents, currencyByCode(p.coverage_currency_code));
  };

  const periodText = () => {
    const p = props.policy();
    if (!p) return "—";
    return p.end_date
      ? t("policies.period.range", { start: p.start_date, end: p.end_date })
      : t("policies.period.lifetime", { start: p.start_date });
  };

  const progress = () => {
    const p = props.policy();
    return p ? policyPeriodProgress(p, props.stats()) : null;
  };

  const progressBarCls = () => {
    const prog = progress();
    if (!prog) return "";
    if (prog.expired) return "bg-muted-foreground/50";
    if (prog.expiringSoon) return "bg-warning";
    return "bg-success";
  };

  const txAmountText = (tx: Transaction) => {
    const formatted = formatAmount(tx.amount_cents, currencyByCode(tx.currency_code));
    if (tx.kind === "expense") return `-${formatted}`;
    if (tx.kind === "income") return `+${formatted}`;
    return formatted;
  };

  const txAccountLabel = (tx: Transaction) => {
    if (tx.account_id) {
      const acc = accountById(tx.account_id);
      if (acc) return acc.name;
    }
    return "—";
  };

  const txCategoryLabel = (tx: Transaction) => {
    if (!tx.category_id) return null;
    const label = categoryPath(tx.category_id);
    return label || null;
  };

  return (
    <AppDialog
      name="policy-detail"
      testID="policy-detail-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard
        testID="policy-detail-modal-card"
        width={620}
        contentClass="p-5 gap-3 max-h-[680px]"
      >
        <View class="flex-row items-start justify-between gap-3">
          <View class="flex-1 min-w-0 gap-1">
            <View class="flex-row items-center gap-2 flex-wrap">
              <Text class="text-[16px] font-semibold text-card-foreground">
                {props.policy()?.product_name ?? "—"}
              </Text>
              <View class={`rounded-[5px] px-1.5 py-0.5 ${expiryMeta().cls}`}>
                <Text class="text-[11px]">{expiryMeta().label}</Text>
              </View>
            </View>
            <Text class="text-[12px] text-muted-foreground">
              {`${insurerById(props.policy()?.insurer_id ?? "")?.name ?? "—"} · ${props.policy()?.policy_number ?? "—"}`}
            </Text>
          </View>
          <Button
            testID="policy-detail-close-btn"
            class={`${touchControlHeight("h-7")} px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center`}
            onPress={props.onClose}
          >
            <Text class="text-[12px] text-foreground">{t("common.close")}</Text>
          </Button>
        </View>

        <View class="rounded-[10px] border border-border bg-background/60 p-3 gap-2">
          <View class="flex-row items-center justify-between gap-2">
            <Text class="text-[12px] text-muted-foreground">{t("policies.columns.period")}</Text>
            <Text class="text-[12px] text-foreground">{periodText()}</Text>
          </View>
          <If when={progress() !== null}>
            <View
              testID="policy-detail-period-progress"
              class="h-[4px] w-full rounded-full bg-muted overflow-hidden"
            >
              <View
                class={`h-full rounded-full ${progressBarCls()}`}
                style={{ width: `${Math.round((progress()?.ratio ?? 0) * 100)}%` }}
              />
            </View>
          </If>
          <View class={isPhoneTier() ? "flex-col gap-2 pt-1" : "flex-row gap-2 pt-1"}>
            <View class="flex-1 rounded-[8px] border border-border/70 bg-card px-2.5 py-2 gap-0.5">
              <Text class="text-[11px] text-muted-foreground">
                {t("policies.columns.coverage")}
              </Text>
              <Text class="text-[13px] font-medium text-foreground">{coverageText()}</Text>
            </View>
            <View class="flex-1 rounded-[8px] border border-border/70 bg-card px-2.5 py-2 gap-0.5">
              <Text class="text-[11px] text-muted-foreground">{t("policies.columns.paid")}</Text>
              <Text class="text-[13px] font-medium text-foreground">
                {policyStatAmountText(props.stats(), (s) => s.total_paid_native_cents)}
              </Text>
            </View>
            <View class="flex-1 rounded-[8px] border border-border/70 bg-card px-2.5 py-2 gap-0.5">
              <Text class="text-[11px] text-muted-foreground">{t("policies.columns.inflow")}</Text>
              <Text class="text-[13px] font-medium text-success">
                {policyStatAmountText(props.stats(), (s) => s.total_inflow_native_cents)}
              </Text>
            </View>
          </View>
          <If when={props.stats()?.next_charge_date != null}>
            <View class="flex-row items-center justify-between gap-2 pt-0.5">
              <Text class="text-[11px] text-muted-foreground">
                {t("policies.detail.nextChargeDate")}
              </Text>
              <Text class="text-[11px] text-foreground">{props.stats()?.next_charge_date}</Text>
            </View>
          </If>
          <If when={Boolean(props.policy()?.note)}>
            <View class="flex-row items-start justify-between gap-2 pt-0.5">
              <Text class="text-[11px] text-muted-foreground shrink-0">
                {t("policies.form.note")}
              </Text>
              <Text class="text-[11px] text-foreground text-right flex-1">
                {props.policy()?.note ?? ""}
              </Text>
            </View>
          </If>
        </View>

        <View class="flex-1 min-h-[160px] gap-2">
          <View class="flex-row items-center justify-between">
            <Text class="text-[13px] font-semibold text-foreground">
              {t("policies.detail.transactionsTitle")}
            </Text>
            <Text testID="policy-detail-tx-count" class="text-[11px] text-muted-foreground">
              {t("policies.detail.transactionsCount", { count: txTotal() })}
            </Text>
          </View>

          <If when={loadError() !== null}>
            <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-2.5 flex-row items-center justify-between gap-2">
              <Text class="text-[12px] text-warning flex-1">{loadError()}</Text>
              <Button
                class="h-7 px-2.5 rounded-[6px] border border-border bg-card items-center justify-center"
                onPress={() => {
                  if (activePolicyId) void fetchTransactions(activePolicyId);
                }}
              >
                <Text class="text-[11px] text-foreground">{t("common.retry")}</Text>
              </Button>
            </View>
          </If>

          <If when={loading()}>
            <View class="py-8 items-center justify-center">
              <Text class="text-[12px] text-muted-foreground">{t("policies.detail.loading")}</Text>
            </View>
          </If>

          <If when={!loading() && loadError() === null && txItems().length === 0}>
            <View class="rounded-[8px] border border-dashed border-border py-8 px-4 items-center justify-center">
              <Text
                testID="policy-detail-empty-tx"
                class="text-[12px] text-muted-foreground text-center"
              >
                {t("policies.detail.emptyTransactions")}
              </Text>
            </View>
          </If>

          <If when={!loading() && txItems().length > 0}>
            <Scroll class="max-h-[260px] rounded-[8px] border border-border bg-card">
              <View class="w-full">
                <Each of={txItems()} key={(tx) => tx.id}>
                  {(tx) => {
                    const isExpense = () => tx().kind === "expense";
                    return (
                      <View
                        testID={`policy-detail-tx-row-${tx().id}`}
                        class="flex-row items-center justify-between gap-3 px-3 py-2 border-b border-border/40"
                      >
                        <View class="flex-1 min-w-0 gap-0.5">
                          <View class="flex-row items-center gap-2 flex-wrap">
                            <Text class="text-[12px] text-muted-foreground">{tx().date}</Text>
                            <View
                              class={`rounded-[4px] px-1.5 py-0.5 ${
                                isExpense() ? "bg-muted" : "bg-success/15"
                              }`}
                            >
                              <Text
                                class={`text-[10px] ${
                                  isExpense() ? "text-foreground" : "text-success"
                                }`}
                              >
                                {isExpense()
                                  ? t("policies.detail.kindPremium")
                                  : t("policies.detail.kindInflow")}
                              </Text>
                            </View>
                            <Text class="text-[12px] text-foreground">{txAccountLabel(tx())}</Text>
                            <If when={txCategoryLabel(tx()) !== null}>
                              <Text class="text-[11px] text-muted-foreground">
                                {txCategoryLabel(tx()) ?? ""}
                              </Text>
                            </If>
                          </View>
                          <If when={Boolean(tx().note)}>
                            <Text class="text-[11px] text-muted-foreground">{tx().note ?? ""}</Text>
                          </If>
                        </View>
                        <Text
                          class={`text-[13px] font-medium shrink-0 ${
                            isExpense() ? "text-foreground" : "text-success"
                          }`}
                        >
                          {txAmountText(tx())}
                        </Text>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </Scroll>
          </If>
        </View>
      </ModalCard>
    </AppDialog>
  );
}
