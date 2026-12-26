import { computed, ref } from "vue";
import type { ComputedRef, Ref } from "vue";
import { useMessage } from "naive-ui";
import { centsToYuan } from "@ledger/money";
import { amountExpressionBackfill, judgeAmountText } from "@ledger/utils/field-error";
import { errorMessage } from "@ledger/utils/errors";
import { useFieldErrors } from "@ledger/field-errors";
import {
  useAccountCurrency,
  useFormShared,
  usePinnedAccountOptions,
  utcMidnightTimestamp,
} from "@/composables/useFormShared";
import { useMerchantField } from "@/merchants/useMerchantField";
import type { TransactionModalRow } from "@ledger/types";
import type { CreateFormDraft, CreatePreset } from "@/transaction/createFormDraft";

export interface EntryBaseOptions {
  editing?: () => TransactionModalRow | null;
  prefill?: () => TransactionModalRow | null;
  draft?: () => CreateFormDraft | null;
  restoreDraft?: () => boolean;
  preset?: () => CreatePreset | null;
}

export interface RunSubmitOptions {
  recordAnother: boolean;
  zeroAmountWarning: string;
  hasExtraError?: () => boolean;
  persist: (ctx: { amount: number; editing: TransactionModalRow | null }) => Promise<void>;
  onCreatedSuccess?: () => void;
  onUpdatedSuccess?: () => void;
  onAfterCreateClose?: () => void;
  formatError: (editing: TransactionModalRow | null, msg: string) => string;
}

export interface EntryBaseCore {
  reference: ReturnType<typeof useFormShared>["reference"];
  selectableAccountOptions: ReturnType<typeof useFormShared>["accountOptions"];
  currencyOptions: ReturnType<typeof useFormShared>["currencyOptions"];
  message: ReturnType<typeof useMessage>;
  amountText: Ref<string>;
  errors: ReturnType<typeof useFieldErrors<"amount">>;
  note: Ref<string>;
  date: Ref<number>;
  submitting: Ref<boolean>;
  saveAttempted: Ref<boolean>;
  editingTx: TransactionModalRow | null;
  prefillTx: TransactionModalRow | null;
  draftTx: CreateFormDraft | null;
  shouldRestoreDraft: boolean;
  rawSharedDraft: CreateFormDraft | null;
  markAmountBlurred: () => void;
  clearAfterCreate: () => void;
  resetBaseForm: () => void;
  runSubmit: (opts: RunSubmitOptions) => Promise<void>;
  hydrateAmountNoteDate: (source: TransactionModalRow, includeDate: boolean) => void;
}

export function useTransactionEntryCore(options?: EntryBaseOptions): EntryBaseCore {
  const { reference, accountOptions: selectableAccountOptions, currencyOptions } = useFormShared();
  const message = useMessage();

  const editingTx = options?.editing?.() ?? null;
  const rawSharedDraft = editingTx ? null : (options?.draft?.() ?? null);
  const shouldRestoreDraft =
    rawSharedDraft !== null && (options?.restoreDraft ? options.restoreDraft() : true);
  const draftTx = shouldRestoreDraft ? rawSharedDraft : null;
  const prefillTx = editingTx || draftTx ? null : (options?.prefill?.() ?? null);

  function bindDraftField<K extends "amountText" | "date" | "note">(
    key: K,
    fallback: CreateFormDraft[K],
  ): Ref<CreateFormDraft[K]> {
    if (!rawSharedDraft) return ref(fallback) as Ref<CreateFormDraft[K]>;
    return computed({
      get: () => rawSharedDraft[key],
      set: (value) => {
        rawSharedDraft[key] = value;
      },
    });
  }

  const amountText = bindDraftField("amountText", "");
  const date = bindDraftField("date", Date.now());
  const note = bindDraftField("note", "");

  const errors = useFieldErrors({
    amount: { text: amountText, judge: judgeAmountText },
  });

  const submitting = ref(false);
  const saveAttempted = ref(false);

  function hydrateAmountNoteDate(source: TransactionModalRow, includeDate: boolean): void {
    amountText.value = String(
      centsToYuan(source.amount_cents, reference.getCurrency(source.currency_code)),
    );
    note.value = source.note ?? "";
    if (includeDate) {
      date.value = utcMidnightTimestamp(source.date);
    }
  }

  function resolveAmountInput(): void {
    const backfilled = amountExpressionBackfill(amountText.value);
    if (backfilled !== null) amountText.value = backfilled;
  }

  function markAmountBlurred(): void {
    resolveAmountInput();
    errors.fields.amount.markBlurred();
  }

  function clearAfterCreate(): void {
    amountText.value = "";
    errors.reset();
    saveAttempted.value = false;
    note.value = "";
  }

  function resetBaseForm(): void {
    clearAfterCreate();
    date.value = Date.now();
  }

  async function runSubmit(opts: RunSubmitOptions): Promise<void> {
    if (submitting.value) return;
    resolveAmountInput();
    saveAttempted.value = true;
    errors.markSaveAttempted();
    if (errors.hasError.value) return;
    if (opts.hasExtraError?.()) return;
    const amount = errors.fields.amount.value.value;
    if (amount == null) return;
    if (amount <= 0) {
      message.warning(opts.zeroAmountWarning);
      return;
    }
    submitting.value = true;
    const editing = options?.editing?.() ?? null;
    try {
      await opts.persist({ amount, editing });
      if (editing) {
        opts.onUpdatedSuccess?.();
      } else {
        opts.onCreatedSuccess?.();
        clearAfterCreate();
        if (!opts.recordAnother) {
          opts.onAfterCreateClose?.();
        }
      }
    } catch (e) {
      message.error(opts.formatError(editing, errorMessage(e)));
    } finally {
      submitting.value = false;
    }
  }

  return {
    reference,
    selectableAccountOptions,
    currencyOptions,
    message,
    amountText,
    errors,
    note,
    date,
    submitting,
    saveAttempted,
    editingTx,
    prefillTx,
    draftTx,
    shouldRestoreDraft,
    rawSharedDraft,
    markAmountBlurred,
    clearAfterCreate,
    resetBaseForm,
    runSubmit,
    hydrateAmountNoteDate,
  };
}

export interface EntryBaseWithAccountOptions extends EntryBaseOptions {
  shareAccountDraft?: boolean;
  shareMerchantDraft?: boolean;
}

export interface EntryBaseWithAccount extends EntryBaseCore {
  accountId: Ref<string | null>;
  accountOptions: ReturnType<typeof usePinnedAccountOptions>;
  currencyCode: ComputedRef<string>;
  merchantRef: Ref<string | null>;
  merchantOptions: ReturnType<typeof useMerchantField>["merchantOptions"];
  pendingNewMerchantName: ReturnType<typeof useMerchantField>["pendingNewMerchantName"];
  resolveMerchantId: ReturnType<typeof useMerchantField>["resolveMerchantId"];
  hasDraftAccount: boolean;
  hasDraftMerchant: boolean;
}

export function useTransactionEntryBase(
  options?: EntryBaseWithAccountOptions,
): EntryBaseWithAccount {
  const core = useTransactionEntryCore(options);
  const { rawSharedDraft } = core;

  function bindOptionalDraftString(
    enabled: boolean,
    key: "accountId" | "merchantRef",
  ): Ref<string | null> {
    if (!enabled || !rawSharedDraft) return ref<string | null>(null);
    return computed({
      get: () => rawSharedDraft[key] ?? null,
      set: (value) => {
        rawSharedDraft[key] = value;
      },
    });
  }

  const accountId = bindOptionalDraftString(Boolean(options?.shareAccountDraft), "accountId");
  const accountOptions = usePinnedAccountOptions(accountId, core.selectableAccountOptions);
  const currencyCode = useAccountCurrency(accountId);
  const externalMerchantRef =
    options?.shareMerchantDraft && rawSharedDraft
      ? bindOptionalDraftString(true, "merchantRef")
      : undefined;
  const merchant = useMerchantField(core.editingTx?.merchant_id ?? null, externalMerchantRef);

  const hasDraftAccount = Boolean(
    core.shouldRestoreDraft && rawSharedDraft?.accountId !== undefined,
  );
  const hasDraftMerchant = Boolean(
    core.shouldRestoreDraft && rawSharedDraft?.merchantRef !== undefined,
  );

  return {
    ...core,
    accountId,
    accountOptions,
    currencyCode,
    merchantRef: merchant.merchantRef,
    merchantOptions: merchant.merchantOptions,
    pendingNewMerchantName: merchant.pendingNewMerchantName,
    resolveMerchantId: merchant.resolveMerchantId,
    hasDraftAccount,
    hasDraftMerchant,
  };
}
