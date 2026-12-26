import { computed, ref } from "vue";
import type { TreeSelectOption } from "naive-ui";
import { useMessage } from "naive-ui";
import { api } from "@ledger/api";
import { t } from "@ledger/i18n";
import { useModalIntent } from "@ledger/modal-intent";
import type { ScheduledTransactionOccurrence } from "@ledger/types";
import type { ScheduledPlanRow } from "@ledger/scheduled-plan-list";
import { errorMessage } from "@ledger/utils/errors";
import { useFormShared, usePinnedAccountOptions } from "@/composables/useFormShared";
import { resolveMerchantRef } from "@/merchants/resolve-merchant";
import { useReferenceStore } from "@/stores/reference";

export interface SubscriptionEditExt {
  next: ScheduledTransactionOccurrence | null;
}

export type SubscriptionEditRow = ScheduledPlanRow<SubscriptionEditExt>;

interface SubscriptionEditIntent {
  row: SubscriptionEditRow;
}

export interface UseSubscriptionEditFormOptions {
  onSaved?: () => void | Promise<void>;
}

export function useSubscriptionEditForm(options: UseSubscriptionEditFormOptions = {}) {
  const { onSaved } = options;
  const reference = useReferenceStore();
  const { accountOptions: selectableAccountOptions } = useFormShared();
  const message = useMessage();

  const { intent, seq, open: openIntent, close } = useModalIntent<SubscriptionEditIntent>();

  const note = ref("");
  const accountId = ref<string | null>(null);
  const categoryId = ref<string | null>(null);
  const merchantRef = ref<string | null>(null);
  const currentMerchantId = ref<string | null>(null);
  const submitting = ref(false);

  const pinnedAccountOptions = usePinnedAccountOptions(accountId, selectableAccountOptions);

  const accountOptions = computed(() => {
    const target = intent.value?.row;
    if (!target) return pinnedAccountOptions.value;
    const currency = target.plan.core.currency_code;
    const originalId = target.plan.core.account_id;
    return pinnedAccountOptions.value.filter((o) => {
      if (o.value === originalId) return true;
      const acc = reference.accountMap.get(o.value);
      return !acc || acc.currency_code === currency;
    });
  });

  const categoryTreeOptions = computed(
    () => reference.treeCategoryOptions("expense") as unknown as TreeSelectOption[],
  );

  const merchantOptions = computed<{ label: string; value: string }[]>(() => {
    const base = reference.merchants.map((m) => ({ label: m.name, value: m.id }));
    const current = currentMerchantId.value;
    if (current && !reference.merchants.some((m) => m.id === current)) {
      const deleted = reference.deletedMerchants.get(current);
      base.unshift({
        label: deleted
          ? `${deleted.name}${t("scheduled.form.deletedMerchant")}`
          : t("scheduled.form.deletedMerchant"),
        value: current,
      });
    }
    return base;
  });

  function open(row: SubscriptionEditRow) {
    note.value = row.plan.core.note ?? "";
    accountId.value = row.plan.core.account_id;
    categoryId.value = row.plan.core.category_id;
    currentMerchantId.value = row.plan.merchant_id;
    merchantRef.value = row.plan.merchant_id;
    openIntent({ row });
  }

  async function save() {
    const target = intent.value;
    if (!target || submitting.value) return;
    if (!accountId.value) {
      message.warning(t("scheduled.form.selectAccount"));
      return;
    }
    submitting.value = true;
    try {
      await api.updateScheduledSubscription({
        id: target.row.plan.core.id,
        account_id: accountId.value,
        category_id: categoryId.value,
        merchant_id: await resolveMerchantRef(merchantRef.value, currentMerchantId.value),
        note: note.value.trim() || null,
      });
      message.success(t("scheduled.toast.saved"));
      close();
      await onSaved?.();
    } catch (e) {
      message.error(t("scheduled.toast.saveFailed", { message: errorMessage(e) }));
    } finally {
      submitting.value = false;
    }
  }

  return {
    intent,
    seq,
    note,
    accountId,
    categoryId,
    merchantRef,
    currentMerchantId,
    submitting,
    accountOptions,
    categoryTreeOptions,
    merchantOptions,
    open,
    close,
    save,
  };
}
