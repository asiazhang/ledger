import { cleanup, effect, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { LedgerInvestment, LedgerTransactions } from "../../api";
import { t } from "nsh/i18n";
import {
  PRICE_UNITS_PER_FEN,
  formatAmount,
  formatPrice,
  priceToYuan,
  yuanToCents,
  yuanToPrice,
} from "../../money";
import type {
  Instrument,
  InstrumentListResult,
  InvestmentTransactionRow,
  TransactionInput,
  TransactionTrade,
} from "../../types";
import {
  AppDialog,
  Field,
  ModalCard,
  MoneyInput,
  PinyinCombobox,
  SingleSelect,
  UnifiedPeriodPicker,
} from "../../components";
import { todayIsoDate } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { touchControlHeight } from "../../state/responsive";
import {
  accounts,
  baseCurrency,
  currencyByCode,
  fundingCandidateAccounts,
} from "../../state/referenceStore";
import { toastError, toastSuccess } from "../../state/toast";
import {
  instrumentDisplayLabel,
  parseDecimalText,
  selectableInvestmentAccounts,
} from "./investmentHelpers";

export function InvestmentTradeModal(props: {
  open: () => boolean;
  kind: () => "buy" | "sell";
  editing: () => { row: InvestmentTransactionRow; trade: TransactionTrade } | null;
  onOpenChange: (next: boolean) => void;
  onSaved: () => void;
}) {
  const accountId = signal<string | null>(null);
  const fundingAccountId = signal<string | null>(null);
  const instrumentId = signal<string | null>(null);
  const instruments = signal<Instrument[]>([]);
  const amountCents = signal<number | null>(null);
  const quantityText = signal("");
  const priceText = signal("");
  const feeCents = signal<number | null>(null);
  const date = signal<string | null>(todayIsoDate());
  const note = signal("");
  const error = signal<string | null>(null);
  const submitting = signal(false);

  const loadInstrumentOptions = async () => {
    try {
      const res = (await LedgerInvestment.listInstruments({
        page_size: 200,
      })) as InstrumentListResult;
      instruments.set(res.items);
    } catch {
      instruments.set([]);
    }
  };

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  let lastSeedKey: string | null = null;
  effect(() => {
    const isOpen = props.open();
    const edit = props.editing();
    const k = props.kind();
    const seedKey = isOpen ? `${k}:${edit?.row.id ?? "new"}` : null;
    if (seedKey === lastSeedKey) return;
    lastSeedKey = seedKey;
    if (!isOpen) return;

    queueMicrotask(() => {
      if (!mounted || lastSeedKey !== seedKey) return;
      void loadInstrumentOptions();
      error.set(null);
      submitting.set(false);
      if (edit) {
        accountId.set(edit.row.account_id);
        fundingAccountId.set(edit.row.funding_account_id);
        instrumentId.set(edit.trade.instrument_id);
        quantityText.set(String(edit.trade.quantity));
        if (edit.trade.instrument_type === "fund") {
          amountCents.set(edit.row.amount_cents);
          priceText.set("");
        } else {
          amountCents.set(null);
          priceText.set(String(priceToYuan(edit.trade.price_cents)));
        }
        feeCents.set(edit.trade.fee_cents);
        date.set(edit.row.date);
        note.set(edit.row.note ?? "");
      } else {
        const investAccounts = selectableInvestmentAccounts(accounts());
        accountId.set(investAccounts[0]?.id ?? null);
        fundingAccountId.set(null);
        instrumentId.set(null);
        amountCents.set(null);
        quantityText.set("");
        priceText.set("");
        feeCents.set(null);
        date.set(todayIsoDate());
        note.set("");
      }
    });
  });

  const selectedAccount = () => accounts().find((a) => a.id === accountId()) ?? null;
  const currencyCode = () => selectedAccount()?.currency_code ?? baseCurrency() ?? "CNY";
  const currency = () => currencyByCode(currencyCode());

  const selectedInstrument = () => {
    const id = instrumentId();
    if (!id) return null;
    return instruments().find((i) => i.id === id) ?? null;
  };

  const isFund = () => {
    const inst = selectedInstrument();
    if (inst) return inst.type === "fund";
    const edit = props.editing();
    return Boolean(
      edit && edit.trade.instrument_id === instrumentId() && edit.trade.instrument_type === "fund",
    );
  };

  const investmentAccountOptions = () =>
    selectableInvestmentAccounts(accounts()).map((a) => ({
      value: a.id,
      title: `${a.name} (${a.currency_code})`,
    }));

  const fundingOptions = () => [
    { value: "", title: t("investments.form.fundingAccountPlaceholder") },
    ...fundingCandidateAccounts()
      .filter((a) => a.currency_code === currencyCode())
      .map((a) => ({ value: a.id, title: a.name })),
  ];

  const instrumentOptions = () => {
    const opts = instruments().map((i) => ({
      value: i.id,
      title: instrumentDisplayLabel(i.symbol, i.name),
    }));
    const edit = props.editing();
    if (edit && !opts.some((o) => o.value === edit.trade.instrument_id)) {
      opts.unshift({
        value: edit.trade.instrument_id,
        title: instrumentDisplayLabel(edit.trade.symbol, edit.trade.instrument_name),
      });
    }
    return opts;
  };

  const quantityVal = () => parseDecimalText(quantityText(), 4);
  const priceVal = () => parseDecimalText(priceText(), 4);

  const derivedNavText = () => {
    if (!isFund()) return "-";
    const amt = amountCents();
    const qty = quantityVal();
    if (amt === null || qty === null || qty <= 0) return "-";
    const fee = feeCents() ?? 0;
    const base = props.kind() === "buy" ? amt - fee : amt + fee;
    if (base <= 0) return "-";
    const navUnits = Math.round((base * PRICE_UNITS_PER_FEN) / qty);
    return formatPrice(navUnits, currency());
  };

  const computedAmountCents = () => {
    const qty = quantityVal();
    const price = priceVal();
    if (qty === null || price === null) return null;
    const fee = feeCents() ?? 0;
    const gross = yuanToCents(qty * price, currency());
    if (gross === null) return null;
    return props.kind() === "buy" ? gross + fee : gross - fee;
  };

  const fundingMismatch = () => {
    const fid = fundingAccountId();
    if (!fid) return false;
    const f = accounts().find((a) => a.id === fid);
    return Boolean(f && f.currency_code !== currencyCode());
  };

  const submit = async (recordAnother: boolean) => {
    if (submitting()) return;
    const edit = props.editing();
    const activeKind = edit ? (edit.row.kind as "buy" | "sell") : props.kind();
    const acct = accountId();
    const inst = instrumentId();
    const qty = quantityVal();
    const txDate = date();

    if (!acct) {
      error.set(t("investments.form.selectAccount"));
      return;
    }
    if (!inst) {
      error.set(t("investments.form.selectInstrument"));
      return;
    }
    if (fundingMismatch()) {
      error.set(t("investments.form.fundingCurrencyMismatch"));
      return;
    }
    if (qty === null || qty <= 0) {
      error.set(t("investments.form.invalidQuantity"));
      return;
    }
    if (!txDate) {
      error.set(t("transactions.validation.dateInvalid"));
      return;
    }

    let payloadAmountCents = 0;
    let payloadPriceCents: number | null = null;
    if (isFund()) {
      const amt = amountCents();
      if (amt === null || amt <= 0) {
        error.set(t("investments.form.invalidAmount"));
        return;
      }
      payloadAmountCents = amt;
      payloadPriceCents = null;
    } else {
      const p = priceVal();
      const priceCents = p === null ? null : yuanToPrice(p);
      if (priceCents === null || priceCents <= 0) {
        error.set(t("investments.form.invalidPrice"));
        return;
      }
      payloadAmountCents = 0;
      payloadPriceCents = priceCents;
    }

    const input: TransactionInput = {
      kind: activeKind,
      amount_cents: payloadAmountCents,
      currency_code: currencyCode(),
      account_id: acct,
      to_account_id: null,
      funding_account_id: fundingAccountId(),
      category_id: null,
      merchant_id: null,
      policy_id: null,
      loan_id: null,
      refund_of_transaction_id: null,
      instrument_id: inst,
      quantity: qty,
      price_cents: payloadPriceCents,
      fee_cents: feeCents(),
      note: note().trim() || null,
      source_order_no: edit?.row.source_order_no ?? null,
      date: txDate,
    };

    submitting.set(true);
    error.set(null);
    try {
      if (edit) {
        await LedgerTransactions.updateTransaction(edit.row.id, input);
        toastSuccess(t("investments.form.saved"));
        props.onSaved();
        props.onOpenChange(false);
      } else {
        await LedgerTransactions.createTransaction(input);
        toastSuccess(
          t(
            activeKind === "buy" ? "investments.form.recordedBuy" : "investments.form.recordedSell",
          ),
        );
        props.onSaved();
        if (recordAnother) {
          instrumentId.set(null);
          amountCents.set(null);
          quantityText.set("");
          priceText.set("");
          feeCents.set(null);
          note.set("");
        } else {
          props.onOpenChange(false);
        }
      }
    } catch (err) {
      const msg = reportAppError(err);
      error.set(msg);
      toastError(
        t(edit ? "investments.form.saveFailed" : "investments.form.recordFailed", {
          message: msg,
        }),
      );
    } finally {
      submitting.set(false);
    }
  };

  const modalTitle = () => {
    const edit = props.editing();
    if (edit) return t("transactions.edit.title");
    return t("transactions.create.titleWithKind", {
      kind: t(`transactions.kind.${props.kind()}`),
    });
  };

  return (
    <AppDialog
      name="investment-trade-modal"
      testID="investment-trade-dialog"
      open={props.open}
      onOpenChange={(next) => {
        if (!submitting()) props.onOpenChange(next);
      }}
    >
      <ModalCard testID="investment-trade-dialog-card" width={500} contentClass="p-5 gap-3">
        <Text class="text-[15px] font-semibold text-card-foreground">{modalTitle()}</Text>

        <View class="gap-2.5">
          <Field label={t("investments.form.account")} required>
            <SingleSelect
              name="trade-account"
              triggerTestID="trade-account"
              items={investmentAccountOptions()}
              value={() => accountId() ?? ""}
              onChange={(v) => accountId.set(v || null)}
            />
          </Field>

          <Field
            label={t("investments.form.fundingAccount")}
            error={() => (fundingMismatch() ? t("investments.form.fundingCurrencyMismatch") : null)}
          >
            <SingleSelect
              name="trade-funding-account"
              triggerTestID="trade-funding-account"
              items={fundingOptions()}
              value={() => fundingAccountId() ?? ""}
              onChange={(v) => fundingAccountId.set(v || null)}
            />
          </Field>

          <Field label={t("investments.form.instrument")} required>
            <PinyinCombobox
              name="trade-instrument"
              inputTestID="trade-instrument"
              items={instrumentOptions()}
              value={instrumentId}
              placeholder={t("investments.form.instrumentPlaceholder")}
              cleanable
              onChange={(v) => instrumentId.set(v)}
            />
          </Field>

          <Field
            label={isFund() ? t("investments.form.shares") : t("investments.form.quantity")}
            required
          >
            <Input
              testID="trade-quantity"
              value={quantityText()}
              placeholder={
                isFund()
                  ? t("investments.form.sharesPlaceholder")
                  : t("investments.form.quantityPlaceholder")
              }
              class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] tabular-nums text-foreground placeholder:text-muted-foreground"
              onChange={(e: { value?: string; text?: string }) => {
                quantityText.set(String(e.value ?? e.text ?? ""));
              }}
            />
          </Field>

          <If
            when={isFund()}
            else={
              <View class="flex-row gap-3">
                <View class="flex-1">
                  <Field label={t("investments.form.unitPrice")} required>
                    <Input
                      testID="trade-price"
                      value={priceText()}
                      placeholder={t("investments.form.unitPricePlaceholder")}
                      class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] tabular-nums text-foreground placeholder:text-muted-foreground"
                      onChange={(e: { value?: string; text?: string }) => {
                        priceText.set(String(e.value ?? e.text ?? ""));
                      }}
                    />
                  </Field>
                </View>
                <View class="flex-1">
                  <Field label={t("investments.form.amount")}>
                    <View class="h-8 rounded-[6px] border border-border/60 bg-muted/40 px-2.5 justify-center">
                      <Text
                        testID="trade-computed-amount"
                        class="text-[13px] tabular-nums text-muted-foreground"
                      >
                        {computedAmountCents() === null
                          ? "-"
                          : formatAmount(computedAmountCents() ?? 0, currency())}
                      </Text>
                    </View>
                  </Field>
                </View>
              </View>
            }
          >
            <View class="flex-row gap-3">
              <View class="flex-1">
                <Field label={t("investments.form.amount")} required>
                  <MoneyInput
                    inputTestID="trade-amount"
                    cents={amountCents}
                    symbol={currency()?.symbol ?? "¥"}
                    minCents={1}
                    onCentsChange={(c) => amountCents.set(c)}
                  />
                </Field>
              </View>
              <View class="flex-1">
                <Field label={t("investments.form.unitPriceNav")}>
                  <View class="h-8 rounded-[6px] border border-border/60 bg-muted/40 px-2.5 justify-center">
                    <Text
                      testID="trade-derived-nav"
                      class="text-[13px] tabular-nums text-muted-foreground"
                    >
                      {derivedNavText()}
                    </Text>
                  </View>
                </Field>
              </View>
            </View>
          </If>

          <View class="flex-row gap-3">
            <View class="flex-1">
              <Field label={t("investments.form.fee")}>
                <MoneyInput
                  inputTestID="trade-fee"
                  cents={feeCents}
                  symbol={currency()?.symbol ?? "¥"}
                  minCents={0}
                  onCentsChange={(c) => feeCents.set(c)}
                />
              </Field>
            </View>
            <View class="flex-1">
              <Field label={t("investments.form.date")} required>
                <UnifiedPeriodPicker
                  name="trade-date"
                  mode="date"
                  value={date}
                  onChange={(next) => date.set(next)}
                />
              </Field>
            </View>
          </View>

          <Field label={t("investments.form.note")}>
            <Input
              testID="trade-note"
              value={note()}
              placeholder={t("investments.form.notePlaceholder")}
              class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
              onChange={(e: { value?: string; text?: string }) => {
                note.set(String(e.value ?? e.text ?? ""));
              }}
            />
          </Field>
        </View>

        <If when={error() !== null}>
          <Text testID="trade-form-error" class="text-[12px] text-destructive">
            {error() ?? ""}
          </Text>
        </If>

        <View class="flex-row items-center justify-end gap-2 pt-1">
          <Button
            testID="trade-cancel-btn"
            disabled={submitting()}
            class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
            onPress={() => props.onOpenChange(false)}
          >
            <Text class="text-[12px] text-secondary-foreground">
              {t("investments.editInstrument.cancel")}
            </Text>
          </Button>
          <If when={props.editing() === null}>
            <Button
              testID="trade-save-another-btn"
              disabled={submitting()}
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card items-center justify-center hover:bg-accent disabled:opacity-50`}
              onPress={() => {
                void submit(true);
              }}
            >
              <Text class="text-[12px] text-foreground">
                {t("transactions.form.saveAndRecordAnother")}
              </Text>
            </Button>
          </If>
          <Button
            testID="trade-submit-btn"
            disabled={submitting()}
            class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-primary items-center justify-center disabled:opacity-50`}
            onPress={() => {
              void submit(false);
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">
              {props.editing()
                ? t("investments.form.saveEdit")
                : t("investments.editInstrument.submit")}
            </Text>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}
