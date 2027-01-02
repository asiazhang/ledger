import { cleanup, effect, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { LedgerInvestment } from "../../api";
import { t } from "nsh/i18n";
import { MARKET_TYPES, type Instrument, type MarketType } from "../../types";
import { AppDialog, Field, ModalCard, SingleSelect } from "../../components";
import { reportAppError } from "../../state/desktop";
import { touchControlHeight } from "../../state/responsive";

export function EditInstrumentModal(props: {
  open: () => boolean;
  instrument: () => Instrument | null;
  onOpenChange: (next: boolean) => void;
  onUpdated: (message: string) => void;
}) {
  const name = signal("");
  const market = signal<string>("unknown");
  const busy = signal(false);
  const error = signal<string | null>(null);

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  let lastId: string | null = null;
  effect(() => {
    const isOpen = props.open();
    const inst = props.instrument();
    const key = isOpen && inst ? inst.id : null;
    if (key === lastId) return;
    lastId = key;
    if (inst && isOpen) {
      queueMicrotask(() => {
        if (!mounted || lastId !== key) return;
        name.set(inst.name ?? "");
        market.set(inst.market);
        busy.set(false);
        error.set(null);
      });
    }
  });

  const marketOptions = () => {
    const inst = props.instrument();
    const list: MarketType[] = inst?.type === "fund" ? ["unknown"] : MARKET_TYPES;
    return list.map((value) => ({ value, title: t(`investments.market.${value}`) }));
  };

  const canSubmit = () => name().trim() !== "" && !busy();

  const submit = async () => {
    const inst = props.instrument();
    if (!inst || !canSubmit()) return;
    const trimmedName = name().trim();
    busy.set(true);
    error.set(null);
    try {
      await LedgerInvestment.updateInstrumentManual(inst.id, trimmedName, market());
      props.onUpdated(t("investments.browser.editSuccess", { name: trimmedName }));
      props.onOpenChange(false);
    } catch (err) {
      error.set(reportAppError(err));
    } finally {
      busy.set(false);
    }
  };

  return (
    <AppDialog
      name="edit-instrument"
      testID="edit-instrument-dialog"
      open={props.open}
      onOpenChange={(next) => {
        if (!busy()) props.onOpenChange(next);
      }}
    >
      <ModalCard testID="edit-instrument-dialog-card" width={420} contentClass="p-5 gap-3">
        <Text class="text-[15px] font-semibold text-card-foreground">
          {t("investments.editInstrument.title", {
            symbol: props.instrument()?.symbol ?? "",
          })}
        </Text>

        <Field label={t("investments.editInstrument.nameLabel")} required>
          <Input
            testID="edit-instrument-name"
            value={name()}
            disabled={busy()}
            placeholder={t("investments.editInstrument.namePlaceholder")}
            class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
            onChange={(e: { value?: string; text?: string }) => {
              name.set(String(e.value ?? e.text ?? ""));
            }}
            onSubmit={() => {
              void submit();
            }}
          />
        </Field>

        <Field label={t("investments.editInstrument.marketLabel")} required>
          <SingleSelect
            name="edit-instrument-market"
            triggerTestID="edit-instrument-market"
            items={marketOptions()}
            value={market}
            disabled={busy()}
            onChange={(v) => market.set(v)}
          />
        </Field>

        <If when={error() !== null}>
          <Text testID="edit-instrument-error" class="text-[12px] text-destructive">
            {error() ?? ""}
          </Text>
        </If>

        <View class="flex-row items-center justify-end gap-2 pt-1">
          <Button
            testID="cancel-edit-instrument"
            disabled={busy()}
            class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
            onPress={() => props.onOpenChange(false)}
          >
            <Text class="text-[12px] text-secondary-foreground">
              {t("investments.editInstrument.cancel")}
            </Text>
          </Button>
          <Button
            testID="submit-edit-instrument"
            disabled={!canSubmit()}
            class={`${touchControlHeight("h-8")} px-4 rounded-[6px] bg-primary items-center justify-center disabled:opacity-50`}
            onPress={() => {
              void submit();
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">
              {t("investments.editInstrument.submit")}
            </Text>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}
