import { cleanup, effect, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { LedgerInvestment } from "../../api";
import { t } from "nsh/i18n";
import { formatPrice, yuanToPrice } from "../../money";
import type { ManualPriceResult } from "../../types";
import { AppDialog, Field, ModalCard, UnifiedPeriodPicker } from "../../components";
import { todayIsoDate } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { touchControlHeight } from "../../state/responsive";
import { currencyByCode } from "../../state/referenceStore";
import { parseDecimalText } from "./investmentHelpers";

export interface PriceQuoteTarget {
  id: string;
  symbol: string;
  currency_code: string;
}

export function ManualPriceModal(props: {
  open: () => boolean;
  instrument: () => PriceQuoteTarget | null;
  onOpenChange: (next: boolean) => void;
  onQuoted: (message: string) => void;
}) {
  const date = signal<string | null>(todayIsoDate());
  const priceText = signal("");
  const busy = signal(false);
  const error = signal<string | null>(null);

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  let lastKey: string | null = null;
  effect(() => {
    const isOpen = props.open();
    const target = props.instrument();
    const key = isOpen && target ? target.id : null;
    if (key === lastKey) return;
    lastKey = key;
    if (isOpen && target) {
      queueMicrotask(() => {
        if (!mounted || lastKey !== key) return;
        date.set(todayIsoDate());
        priceText.set("");
        busy.set(false);
        error.set(null);
      });
    }
  });

  const futureDateError = () => {
    const d = date();
    return Boolean(d && d > todayIsoDate());
  };

  const parsedPrice = () => parseDecimalText(priceText(), 4);
  const canSubmit = () =>
    Boolean(date()) && !futureDateError() && parsedPrice() !== null && !busy();

  const priceHint = () => {
    const code = props.instrument()?.currency_code;
    return code
      ? t("investments.manualPrice.priceCurrencyHint", { currency: code })
      : t("investments.manualPrice.priceUnitHintGeneric");
  };

  const submit = async () => {
    const target = props.instrument();
    const d = date();
    const p = parsedPrice();
    if (!target || !d || p === null || futureDateError() || busy()) return;
    const priceCents = yuanToPrice(p);
    if (priceCents === null || priceCents <= 0) {
      error.set(t("investments.manualPrice.priceMustBePositive"));
      return;
    }
    busy.set(true);
    error.set(null);
    try {
      const result = (await LedgerInvestment.recordManualPrice({
        instrument_id: target.id,
        date: d,
        price_cents: priceCents,
      })) as ManualPriceResult;
      const msg = result.current_price_written
        ? t("investments.manualPrice.success", {
            symbol: target.symbol,
            price: formatPrice(priceCents, currencyByCode(target.currency_code)),
          })
        : t("investments.manualPrice.historyOnly", { symbol: target.symbol });
      props.onQuoted(msg);
      props.onOpenChange(false);
    } catch (err) {
      error.set(reportAppError(err));
    } finally {
      busy.set(false);
    }
  };

  return (
    <AppDialog
      name="manual-price"
      testID="manual-price-dialog"
      open={props.open}
      onOpenChange={(next) => {
        if (!busy()) props.onOpenChange(next);
      }}
    >
      <ModalCard testID="manual-price-dialog-card" width={420} contentClass="p-5 gap-3">
        <Text class="text-[15px] font-semibold text-card-foreground">
          {t("investments.manualPrice.title", {
            symbol: props.instrument()?.symbol ?? "",
          })}
        </Text>
        <Text class="text-[12px] text-muted-foreground leading-[18px]">
          {t("investments.manualPrice.intro")}
        </Text>

        <Field
          label={t("investments.manualPrice.dateLabel")}
          required
          error={() =>
            futureDateError() ? t("investments.manualPrice.futureDateNotAllowed") : null
          }
        >
          <UnifiedPeriodPicker
            name="manual-quote-date"
            mode="date"
            value={date}
            onChange={(next) => date.set(next)}
          />
        </Field>

        <Field label={t("investments.manualPrice.priceLabel")} required helper={priceHint}>
          <Input
            testID="manual-quote-price"
            value={priceText()}
            disabled={busy()}
            placeholder={
              props.instrument()?.currency_code
                ? t("investments.manualPrice.pricePlaceholder", {
                    currency: props.instrument()?.currency_code ?? "",
                  })
                : t("investments.manualPrice.pricePlaceholderGeneric")
            }
            class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] tabular-nums text-foreground placeholder:text-muted-foreground"
            onChange={(e: { value?: string; text?: string }) => {
              priceText.set(String(e.value ?? e.text ?? ""));
            }}
            onSubmit={() => {
              void submit();
            }}
          />
        </Field>

        <If when={error() !== null}>
          <Text testID="manual-quote-error" class="text-[12px] text-destructive">
            {error() ?? ""}
          </Text>
        </If>

        <View class="flex-row items-center justify-end gap-2 pt-1">
          <Button
            testID="cancel-manual-quote"
            disabled={busy()}
            class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
            onPress={() => props.onOpenChange(false)}
          >
            <Text class="text-[12px] text-secondary-foreground">
              {t("investments.manualPrice.cancel")}
            </Text>
          </Button>
          <Button
            testID="submit-manual-quote"
            disabled={!canSubmit()}
            class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-primary items-center justify-center disabled:opacity-50`}
            onPress={() => {
              void submit();
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">
              {t("investments.manualPrice.submit")}
            </Text>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}
