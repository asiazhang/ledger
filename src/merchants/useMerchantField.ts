import { computed, ref } from "vue";
import type { Ref } from "vue";
import { useReferenceStore } from "@/stores/reference";
import { resolveMerchantRef } from "@/merchants/resolve-merchant";
import { t } from "@ledger/i18n";

export function useMerchantField(
  editingMerchantId: string | null = null,
  externalRef?: Ref<string | null>,
) {
  const reference = useReferenceStore();

  const merchantRef = externalRef ?? ref<string | null>(null);

  const merchantOptions = computed<{ label: string; value: string }[]>(() => {
    const base = reference.merchants.map((m) => ({ label: m.name, value: m.id }));
    if (editingMerchantId && !reference.merchants.some((m) => m.id === editingMerchantId)) {
      const deleted = reference.deletedMerchants.get(editingMerchantId);
      base.unshift({
        label: deleted
          ? `${deleted.name}${t("transactions.form.merchantDeleted")}`
          : t("transactions.form.merchantDeleted"),
        value: editingMerchantId,
      });
    }
    return base;
  });

  const pendingNewMerchantName = computed<string | null>(() => {
    const selected = merchantRef.value;
    if (!selected || selected === editingMerchantId) return null;
    if (reference.merchants.some((m) => m.id === selected)) return null;
    if (reference.deletedMerchants.has(selected)) return null;
    const name = selected.trim();
    if (!name || reference.merchantByName.has(name)) return null;
    return name;
  });

  async function resolveMerchantId(): Promise<string | null> {
    return resolveMerchantRef(merchantRef.value, editingMerchantId);
  }

  return { merchantRef, merchantOptions, pendingNewMerchantName, resolveMerchantId };
}
