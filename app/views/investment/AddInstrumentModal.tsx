import { cleanup, effect, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { LedgerInvestment } from "../../api";
import { errorCodeOf } from "../../errors";
import { t } from "nsh/i18n";
import { formatPrice } from "../../money";
import type {
  AddFundResult,
  AddInstrumentChannel,
  AddStockInstrumentResult,
  InstrumentType,
} from "../../types";
import { AppDialog, Field, ModalCard, SingleSelect } from "../../components";
import { reportAppError } from "../../state/desktop";
import { touchControlHeight } from "../../state/responsive";
import { baseCurrency, currencies, currencyByCode } from "../../state/referenceStore";
import { validateFundCode } from "./investmentHelpers";

export function AddInstrumentModal(props: {
  open: () => boolean;
  onOpenChange: (next: boolean) => void;
  onAdded: (message: string) => void;
}) {
  const channel = signal<string>("");
  const code = signal("");
  const customName = signal("");
  const customType = signal<string>("");
  const customCurrency = signal(baseCurrency());
  const busy = signal(false);
  const error = signal<string | null>(null);
  const notFoundGuidance = signal(false);

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  let wasOpen = false;
  effect(() => {
    const isOpen = props.open();
    if (isOpen && !wasOpen) {
      queueMicrotask(() => {
        if (!mounted || !props.open()) return;
        channel.set("");
        code.set("");
        customName.set("");
        customType.set("");
        customCurrency.set(baseCurrency() || "CNY");
        busy.set(false);
        error.set(null);
        notFoundGuidance.set(false);
      });
    }
    wasOpen = isOpen;
  });

  const channelOptions = () => [
    { value: "sh", title: t("investments.market.sh") },
    { value: "sz", title: t("investments.market.sz") },
    { value: "hk", title: t("investments.market.hk") },
    { value: "us", title: t("investments.addInstrument.channelUs") },
    { value: "fund", title: t("investments.addInstrument.channelFund") },
    { value: "custom", title: t("investments.addInstrument.channelCustom") },
  ];

  const typeOptions = () => [
    { value: "bond", title: t("investments.type.bond") },
    { value: "etf", title: t("investments.type.etf") },
    { value: "other", title: t("investments.type.other") },
  ];

  const currencyOptions = () =>
    currencies().map((c) => ({ value: c.code, title: `${c.code} · ${c.name}` }));

  const isCustom = () => channel() === "custom";
  const isFund = () => channel() === "fund";
  const fundCodeInvalid = () =>
    isFund() && code().trim() !== "" && !validateFundCode(code().trim());

  const canSubmit = () => {
    if (busy()) return false;
    const trimmed = code().trim();
    if (!channel() || !trimmed) return false;
    if (isFund()) return validateFundCode(trimmed);
    if (isCustom()) return customName().trim() !== "" && customType() !== "";
    return true;
  };

  const stockHitMessage = (result: AddStockInstrumentResult) => {
    const price =
      result.price_cents !== null
        ? t("investments.addInstrument.price", {
            price: formatPrice(result.price_cents, currencyByCode(result.currency_code)),
          })
        : t("investments.addInstrument.priceMissing");
    return t("investments.addInstrument.successStock", {
      name: result.name,
      symbol: result.symbol,
      typeLabel: t(`investments.type.${result.type}`),
      price,
    });
  };

  const fundHitMessage = (result: AddFundResult) => {
    const nav =
      result.nav_cents !== null && result.nav_date !== null
        ? t("investments.addInstrument.nav", {
            price: formatPrice(result.nav_cents, currencyByCode("CNY")),
            date: result.nav_date,
          })
        : t("investments.addInstrument.navMissing");
    return t("investments.addInstrument.successFund", {
      name: result.name,
      symbol: result.symbol,
      fundClass: result.fund_class ? ` · ${result.fund_class}` : "",
      nav,
    });
  };

  const submit = async () => {
    if (!canSubmit()) return;
    busy.set(true);
    error.set(null);
    notFoundGuidance.set(false);
    const trimmedCode = code().trim();
    try {
      if (isCustom()) {
        const input = {
          symbol: trimmedCode,
          type: customType() as InstrumentType,
          name: customName().trim(),
          currency_code: customCurrency(),
          market: null,
        };
        await LedgerInvestment.createInstrument(input);
        props.onAdded(
          t("investments.addInstrument.customSuccess", {
            name: input.name,
            symbol: input.symbol,
          }),
        );
        props.onOpenChange(false);
      } else if (isFund()) {
        const res = (await LedgerInvestment.addFundByCode(trimmedCode)) as AddFundResult;
        props.onAdded(fundHitMessage(res));
        props.onOpenChange(false);
      } else {
        const res = (await LedgerInvestment.addInstrumentByCode(
          channel() as AddInstrumentChannel,
          trimmedCode,
        )) as AddStockInstrumentResult;
        props.onAdded(stockHitMessage(res));
        props.onOpenChange(false);
      }
    } catch (err) {
      if (!isCustom() && !isFund() && errorCodeOf(err) === "sync.stock-not-found") {
        notFoundGuidance.set(true);
      }
      error.set(reportAppError(err));
    } finally {
      busy.set(false);
    }
  };

  return (
    <AppDialog
      name="add-instrument"
      testID="add-instrument-dialog"
      open={props.open}
      onOpenChange={(next) => {
        if (!busy()) props.onOpenChange(next);
      }}
    >
      <ModalCard testID="add-instrument-dialog-card" width={460} contentClass="p-5 gap-3">
        <Text class="text-[15px] font-semibold text-card-foreground">
          {t("investments.addInstrument.title")}
        </Text>
        <Text class="text-[12px] text-muted-foreground leading-[18px]">
          {t("investments.addInstrument.intro")}
        </Text>

        <Field label={t("investments.addInstrument.marketLabel")} required>
          <SingleSelect
            name="add-instrument-market"
            triggerTestID="add-instrument-market"
            items={channelOptions()}
            value={channel}
            disabled={busy()}
            placeholder={t("investments.addInstrument.marketPlaceholder")}
            onChange={(v) => {
              channel.set(v);
              error.set(null);
              notFoundGuidance.set(false);
            }}
          />
        </Field>

        <Field
          label={t("investments.addInstrument.codeLabel")}
          required
          error={() => (fundCodeInvalid() ? t("investments.addInstrument.fundCodeInvalid") : null)}
        >
          <Input
            testID="add-instrument-code"
            value={code()}
            disabled={busy()}
            placeholder={
              isCustom()
                ? t("investments.addInstrument.codePlaceholderCustom")
                : isFund()
                  ? t("investments.addInstrument.codePlaceholderFund")
                  : t("investments.addInstrument.codePlaceholderStock")
            }
            class={`h-8 rounded-[6px] border bg-background px-2.5 text-[13px] text-foreground ${
              fundCodeInvalid() ? "border-destructive" : "border-border/80"
            } placeholder:text-muted-foreground`}
            onChange={(e: { value?: string; text?: string }) => {
              code.set(String(e.value ?? e.text ?? ""));
            }}
            onSubmit={() => {
              void submit();
            }}
          />
        </Field>

        <If when={isCustom()}>
          <View class="gap-3">
            <Field label={t("investments.addInstrument.nameLabel")} required>
              <Input
                testID="add-instrument-name"
                value={customName()}
                disabled={busy()}
                placeholder={t("investments.addInstrument.namePlaceholder")}
                class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
                onChange={(e: { value?: string; text?: string }) => {
                  customName.set(String(e.value ?? e.text ?? ""));
                }}
                onSubmit={() => {
                  void submit();
                }}
              />
            </Field>
            <Field label={t("investments.addInstrument.typeLabel")} required>
              <SingleSelect
                name="add-instrument-type"
                triggerTestID="add-instrument-type"
                items={typeOptions()}
                value={customType}
                disabled={busy()}
                placeholder={t("investments.addInstrument.typePlaceholder")}
                onChange={(v) => customType.set(v)}
              />
            </Field>
            <Field label={t("investments.addInstrument.currencyLabel")}>
              <SingleSelect
                name="add-instrument-currency"
                triggerTestID="add-instrument-currency"
                items={currencyOptions()}
                value={customCurrency}
                disabled={busy()}
                onChange={(v) => customCurrency.set(v)}
              />
            </Field>
            <Text testID="add-instrument-custom-hint" class="text-[12px] text-muted-foreground">
              {t("investments.addInstrument.customHint")}
            </Text>
          </View>
        </If>

        <If when={error() !== null}>
          <Text testID="add-instrument-error" class="text-[12px] text-destructive">
            {error() ?? ""}
          </Text>
        </If>
        <If when={notFoundGuidance()}>
          <Text testID="add-instrument-not-found-hint" class="text-[12px] text-muted-foreground">
            {t("investments.addInstrument.notFoundHint")}
          </Text>
        </If>

        <View class="flex-row items-center justify-end gap-2 pt-1">
          <Button
            testID="cancel-add-instrument"
            disabled={busy()}
            class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
            onPress={() => props.onOpenChange(false)}
          >
            <Text class="text-[12px] text-secondary-foreground">
              {t("investments.addInstrument.cancel")}
            </Text>
          </Button>
          <Button
            testID="submit-add-instrument"
            disabled={!canSubmit()}
            class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-primary items-center justify-center disabled:opacity-50`}
            onPress={() => {
              void submit();
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">
              {isCustom()
                ? busy()
                  ? t("investments.addInstrument.creating")
                  : t("investments.addInstrument.create")
                : busy()
                  ? t("investments.addInstrument.querying")
                  : t("investments.addInstrument.query")}
            </Text>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}
