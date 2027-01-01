import { cleanup, effect, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { t } from "nsh/i18n";
import { LedgerItem } from "../../api";
import { AppDialog, Field, ModalCard } from "../../components";
import { formatAmount } from "../../money";
import { reportAppError } from "../../state/desktop";
import { currencyByCode } from "../../state/referenceStore";
import { touchControlHeight } from "../../state/responsive";
import { toastError, toastSuccess, toastWarning } from "../../state/toast";
import type { Transaction } from "../../types";

const inputCls =
  "h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground";

export interface AddItemModalProps {
  open: () => boolean;
  target: () => Transaction | null;
  onClose: () => void;
  onCreated: () => void;
}

export function AddItemModal(props: AddItemModalProps) {
  const name = signal("");
  const note = signal("");
  const saving = signal(false);

  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  effect(() => {
    const tx = props.target();
    if (!props.open() || !tx) return;
    queueMicrotask(() => {
      if (!mounted || !props.open() || props.target() !== tx) return;
      name.set(tx.note?.trim() ?? "");
      note.set("");
    });
  });

  const submit = async () => {
    const tx = props.target();
    if (!tx || saving()) return;
    const trimmedName = name().trim();
    if (!trimmedName) {
      toastWarning(t("items.msg.nameRequired"));
      return;
    }
    saving.set(true);
    try {
      await LedgerItem.createItem({
        name: trimmedName,
        purchase_date: tx.date,
        total_cost_cents: tx.amount_cents,
        currency_code: tx.currency_code,
        note: note().trim() || null,
        purchase_transaction_id: tx.id,
      });
      toastSuccess(t("items.msg.added"));
      props.onCreated();
    } catch (err) {
      toastError(t("items.msg.addFailed", { msg: reportAppError(err) }));
    } finally {
      if (mounted) saving.set(false);
    }
  };

  return (
    <AppDialog
      name="tx-add-item"
      testID="add-item-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="add-item-modal-card" width={420} contentClass="p-5 gap-3">
        <Text class="text-[15px] font-semibold text-card-foreground">
          {t("transactions.addItem.title")}
        </Text>

        <If when={props.target() !== null}>
          <View class="rounded-[8px] border border-border/70 bg-muted/40 px-3 py-2 gap-1.5">
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-[11px] text-muted-foreground">
                {t("items.addForm.label.purchaseDate")}
              </Text>
              <Text class="text-[12px] font-medium text-foreground tabular-nums">
                {props.target()!.date}
              </Text>
            </View>
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-[11px] text-muted-foreground">
                {t("items.addForm.label.baseCost")}
              </Text>
              <Text class="text-[12px] font-semibold text-foreground tabular-nums">
                {formatAmount(
                  props.target()!.amount_cents,
                  currencyByCode(props.target()!.currency_code),
                )}
              </Text>
            </View>
          </View>
        </If>

        <Field label={t("items.addForm.label.name")}>
          <Input
            testID="add-item-name-input"
            value={name()}
            placeholder={t("items.addForm.namePlaceholder")}
            class={inputCls}
            onChange={(e: { value?: string; text?: string }) =>
              name.set(String(e.value ?? e.text ?? ""))
            }
          />
        </Field>

        <Field label={t("items.edit.label.note")}>
          <Input
            testID="add-item-note-input"
            value={note()}
            placeholder={t("items.edit.placeholder.note")}
            class={inputCls}
            onChange={(e: { value?: string; text?: string }) =>
              note.set(String(e.value ?? e.text ?? ""))
            }
          />
        </Field>

        <View class="flex-row justify-end gap-2 pt-1">
          <Button
            class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card items-center justify-center`}
            onPress={props.onClose}
          >
            <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
          </Button>
          <Button
            testID="add-item-submit-btn"
            disabled={saving()}
            class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary disabled:opacity-50 items-center justify-center`}
            onPress={() => {
              void submit();
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">
              {t("items.addForm.confirm")}
            </Text>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}
