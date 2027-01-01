import { cleanup, effect, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { LedgerTransactions } from "../../api";
import { AppDialog, Field, MoneyInput, UnifiedPeriodPicker } from "../../components";
import { t } from "nsh/i18n";
import { formatAmount } from "../../money";
import type { Transaction, TransactionListResult } from "../../types";
import { todayIsoDate } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { modalCardClass, modalCardStyle, touchControlHeight } from "../../state/responsive";
import {
  accountById,
  categoryPath,
  currencyByCode,
  refreshReferenceKinds,
} from "../../state/referenceStore";
import { toastSuccess, toastWarning } from "../../state/toast";

const REFUND_PAGE_SIZE = 100;

async function fetchRefundsForTarget(targetId: string): Promise<Transaction[]> {
  const collected: Transaction[] = [];
  let page = 1;
  for (;;) {
    const res = (await LedgerTransactions.listTransactions({
      refund_of_transaction_id: targetId,
      kinds: ["refund"],
      page,
      page_size: REFUND_PAGE_SIZE,
    })) as TransactionListResult;
    collected.push(...res.items);
    if (res.items.length === 0 || collected.length >= res.total) break;
    page += 1;
  }
  return collected;
}

export interface RefundModalProps {
  open: () => boolean;
  target: () => Transaction | null;
  today?: string;
  onClose: () => void;
  onCreated: () => void;
}

export function RefundModal(props: RefundModalProps) {
  const defaultDate = props.today ?? todayIsoDate();

  const amountCents = signal<number | null>(null);
  const amountError = signal<string | null>(null);
  const date = signal<string | null>(defaultDate);
  const note = signal("");
  const loadingRefunds = signal(false);
  const loadError = signal<string | null>(null);
  const existingRefunds = signal<Transaction[]>([]);
  const submitting = signal(false);
  const submitError = signal<string | null>(null);

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  let lastTargetId: string | null = null;

  const loadExisting = async (targetId: string) => {
    loadingRefunds.set(true);
    loadError.set(null);
    try {
      const items = await fetchRefundsForTarget(targetId);
      if (!mounted || lastTargetId !== targetId) return;
      existingRefunds.set(items);
    } catch (err) {
      if (!mounted || lastTargetId !== targetId) return;
      loadError.set(reportAppError(err));
    } finally {
      if (mounted && lastTargetId === targetId) loadingRefunds.set(false);
    }
  };

  effect(() => {
    const open = props.open();
    const target = props.target();
    if (!open || !target) {
      lastTargetId = null;
      return;
    }
    if (target.id !== lastTargetId) {
      lastTargetId = target.id;
      queueMicrotask(() => {
        if (!mounted || lastTargetId !== target.id) return;
        amountCents.set(null);
        amountError.set(null);
        date.set(defaultDate);
        note.set("");
        submitError.set(null);
        existingRefunds.set([]);
        void loadExisting(target.id);
      });
    }
  });

  const targetCurrency = () => {
    const target = props.target();
    return target ? currencyByCode(target.currency_code) : undefined;
  };

  const alreadyRefundedCents = () => {
    const target = props.target();
    if (!target) return 0;
    return existingRefunds()
      .filter((tx) => tx.kind === "refund" && tx.refund_of_transaction_id === target.id)
      .reduce((sum, tx) => sum + tx.amount_cents, 0);
  };

  const remainingCents = () => {
    const target = props.target();
    if (!target) return 0;
    return Math.max(0, target.amount_cents - alreadyRefundedCents());
  };

  const exceedsRemaining = () => {
    const amt = amountCents();
    if (amt === null) return false;
    return amt > remainingCents();
  };

  const submitBlocked = () =>
    submitting() ||
    loadingRefunds() ||
    loadError() !== null ||
    amountError() !== null ||
    exceedsRemaining() ||
    remainingCents() <= 0;

  const handleSubmit = async () => {
    const target = props.target();
    if (!target || submitBlocked()) return;
    const amt = amountCents();
    if (amt === null || amt <= 0) {
      toastWarning(t("transactions.refund.warnNoAmount"));
      return;
    }
    const txDate = date();
    if (!txDate) {
      submitError.set("请选择退款日期");
      return;
    }
    submitting.set(true);
    submitError.set(null);
    try {
      await LedgerTransactions.createTransaction({
        kind: "refund",
        amount_cents: amt,
        currency_code: target.currency_code,
        account_id: target.account_id,
        to_account_id: null,
        funding_account_id: null,
        category_id: null,
        merchant_id: target.merchant_id,
        policy_id: null,
        loan_id: null,
        refund_of_transaction_id: target.id,
        note: note().trim() || null,
        date: txDate,
      });
      void refreshReferenceKinds(["accounts"]);
      toastSuccess(t("transactions.refund.created"));
      props.onCreated();
    } catch (err) {
      const msg = reportAppError(err);
      submitError.set(t("transactions.refund.failed", { msg }));
    } finally {
      submitting.set(false);
    }
  };

  return (
    <AppDialog
      name="tx-refund"
      testID="tx-refund-dialog"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <View class={`${modalCardClass("w-[460px]")} p-5 gap-3`} style={modalCardStyle(460)}>
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("transactions.refund.title")}
          </Text>
          <Button
            class="w-7 h-7 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={() => {
              props.onClose();
            }}
          >
            <Text class="text-[14px] text-muted-foreground">×</Text>
          </Button>
        </View>

        <If when={loadError() !== null}>
          <View
            testID="refund-load-error"
            class="rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 py-2 flex-row items-center justify-between gap-2"
          >
            <Text class="text-[12px] text-destructive flex-1">
              {t("transactions.refund.loadFailed", { msg: loadError() ?? "" })}
            </Text>
            <Button
              testID="refund-retry"
              class="h-7 px-2 rounded-[5px] border border-destructive/40 bg-card items-center justify-center"
              onPress={() => {
                const target = props.target();
                if (target) void loadExisting(target.id);
              }}
            >
              <Text class="text-[11px] text-destructive">{t("transactions.refund.retry")}</Text>
            </Button>
          </View>
        </If>

        <If when={props.target() !== null}>
          <View class="rounded-[8px] border border-border bg-background/60 px-3 py-2 gap-0.5">
            <Text class="text-[11px] text-muted-foreground">
              {t("transactions.refund.original")}
            </Text>
            <Text testID="refund-original-summary" class="text-[12px] text-foreground">
              {() => {
                const target = props.target();
                if (!target) return "";
                const cur = targetCurrency();
                const accName = target.account_id
                  ? (accountById(target.account_id)?.name ?? "-")
                  : "-";
                const cat = categoryPath(target.category_id) || "-";
                return `${target.date} · ${formatAmount(target.amount_cents, cur)} · ${cat} · ${accName}`;
              }}
            </Text>
          </View>
        </If>

        <Field
          label={t("transactions.refund.amount")}
          required
          error={() =>
            exceedsRemaining()
              ? t("transactions.refund.exceedsRemaining", {
                  amount: formatAmount(remainingCents(), targetCurrency()),
                })
              : amountError()
          }
        >
          <View class="flex-row items-center gap-2">
            <View class="flex-1">
              <MoneyInput
                inputTestID="refund-amount-input"
                cents={amountCents}
                symbol={targetCurrency()?.symbol ?? "¥"}
                minCents={1}
                required
                onCentsChange={(c) => {
                  amountCents.set(c);
                }}
                onErrorChange={(err) => {
                  amountError.set(err);
                }}
              />
            </View>
            <Button
              testID="refund-fill-remaining"
              disabled={loadingRefunds() || remainingCents() <= 0}
              class="h-8 px-2.5 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent disabled:opacity-40"
              onPress={() => {
                amountCents.set(remainingCents());
                amountError.set(null);
              }}
            >
              <Text class="text-[11px] text-secondary-foreground whitespace-nowrap">
                {t("transactions.refund.fillRemaining")}
              </Text>
            </Button>
          </View>
          <Text testID="refund-remaining-text" class="text-[11px] text-muted-foreground">
            {loadingRefunds()
              ? "正在加载已退款记录…"
              : t("transactions.refund.remaining", {
                  amount: formatAmount(remainingCents(), targetCurrency()),
                })}
          </Text>
        </Field>

        <Field label={t("transactions.form.date")} required>
          <UnifiedPeriodPicker
            mode="date"
            name="refund-date"
            inputTestID="refund-date-input"
            value={date}
            today={defaultDate}
            cleanable={false}
            onChange={(v) => {
              date.set(v);
            }}
          />
        </Field>

        <Field label={t("transactions.form.note")}>
          <Input
            testID="refund-note-input"
            value={note()}
            placeholder={t("transactions.form.notePlaceholder")}
            class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
            onChange={(e: { value?: string; text?: string }) => {
              note.set(String(e.value ?? e.text ?? ""));
            }}
            onSubmit={() => {
              void handleSubmit();
            }}
          />
        </Field>

        <If when={submitError() !== null}>
          <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 py-2">
            <Text class="text-[12px] text-destructive">{submitError() ?? ""}</Text>
          </View>
        </If>

        <View class="flex-row items-center justify-end gap-2 pt-1">
          <Button
            class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
            onPress={() => {
              props.onClose();
            }}
          >
            <Text class="text-[12px] text-secondary-foreground">
              {t("transactions.deleteDialog.cancel")}
            </Text>
          </Button>
          <Button
            testID="refund-submit-btn"
            disabled={submitBlocked()}
            class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-primary items-center justify-center disabled:opacity-40`}
            onPress={() => {
              void handleSubmit();
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
              {t("transactions.refund.submit")}
            </Text>
          </Button>
        </View>
      </View>
    </AppDialog>
  );
}
