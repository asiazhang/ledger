import { computed, ref } from "vue";
import type { ComputedRef, Ref } from "vue";
import { useMessage } from "naive-ui";
import { centsToYuan } from "@ledger/money";
import { toastError } from "@ledger/loadable";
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
import type { CreateFormDraft } from "@/transaction/createFormDraft";

export interface EntryBaseOptions {
  editing?: () => TransactionModalRow | null;
  prefill?: () => TransactionModalRow | null;
  draft?: () => CreateFormDraft | null;
  restoreDraft?: () => boolean;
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

export interface OptionalDraftField {
  value: Ref<string | null>;
  hasDraft: boolean;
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
  bindOptionalDraftString: (
    key: "accountId" | "merchantRef" | "policyId",
    enabled?: boolean,
  ) => OptionalDraftField;
  markAmountBlurred: () => void;
  clearAfterCreate: () => void;
  resetBaseForm: () => void;
  runSubmit: (opts: RunSubmitOptions) => Promise<void>;
  hydrateFromSource: (
    source: TransactionModalRow,
    opts?: { includeDate?: boolean; includeNote?: boolean },
  ) => void;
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

  function bindOptionalDraftString(
    key: "accountId" | "merchantRef" | "policyId",
    enabled = true,
  ): OptionalDraftField {
    const value: Ref<string | null> =
      enabled && rawSharedDraft
        ? computed({
            get: () => rawSharedDraft[key] ?? null,
            set: (next) => {
              rawSharedDraft[key] = next;
            },
          })
        : ref<string | null>(null);
    return {
      value,
      hasDraft: Boolean(enabled && shouldRestoreDraft && rawSharedDraft?.[key] !== undefined),
    };
  }

  const amountText = bindDraftField("amountText", "");
  const date = bindDraftField("date", Date.now());
  const note = bindDraftField("note", "");

  const errors = useFieldErrors({
    amount: { text: amountText, judge: judgeAmountText },
  });

  const submitting = ref(false);
  const saveAttempted = ref(false);

  function hydrateFromSource(
    source: TransactionModalRow,
    opts?: { includeDate?: boolean; includeNote?: boolean },
  ): void {
    amountText.value = String(
      centsToYuan(source.amount_cents, reference.getCurrency(source.currency_code)),
    );
    if (opts?.includeNote ?? true) {
      note.value = source.note ?? "";
    }
    if (opts?.includeDate) {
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
      toastError(opts.formatError(editing, errorMessage(e)));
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
    bindOptionalDraftString,
    markAmountBlurred,
    clearAfterCreate,
    resetBaseForm,
    runSubmit,
    hydrateFromSource,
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
  const accountField = core.bindOptionalDraftString(
    "accountId",
    Boolean(options?.shareAccountDraft),
  );
  const merchantField = core.bindOptionalDraftString(
    "merchantRef",
    Boolean(options?.shareMerchantDraft),
  );
  const accountOptions = usePinnedAccountOptions(accountField.value, core.selectableAccountOptions);
  const currencyCode = useAccountCurrency(accountField.value);
  const merchant = useMerchantField(
    core.editingTx?.merchant_id ?? null,
    options?.shareMerchantDraft ? merchantField.value : undefined,
  );

  return {
    ...core,
    accountId: accountField.value,
    accountOptions,
    currencyCode,
    merchantRef: merchant.merchantRef,
    merchantOptions: merchant.merchantOptions,
    pendingNewMerchantName: merchant.pendingNewMerchantName,
    resolveMerchantId: merchant.resolveMerchantId,
    hasDraftAccount: accountField.hasDraft,
    hasDraftMerchant: merchantField.hasDraft,
  };
}
