<script setup lang="ts">
import { computed } from "vue";
import { NDescriptions, NDescriptionsItem } from "naive-ui";
import { t } from "@ledger/i18n";
import { useReferenceStore } from "@/stores/reference";
import { displayAmountText, kindLabel } from "@/transaction/transaction-columns";
import type { TransactionModalRow } from "@ledger/types";

const props = defineProps<{
  row: TransactionModalRow;
}>();

const reference = useReferenceStore();

const kindText = computed(() => kindLabel(reference, props.row));
const categoryText = computed(() =>
  props.row.category_id ? reference.categoryPath(props.row.category_id) || "—" : "—",
);

function accountName(accountId: string | null | undefined): string {
  return accountId ? (reference.accountMap.get(accountId)?.name ?? "—") : "—";
}

const accountText = computed(() => {
  const row = props.row;
  if (row.fundings.length > 0) {
    const distinctAccounts = new Set(row.fundings.map((f) => f.account_id)).size;
    const marker =
      distinctAccounts > 1
        ? t("transactions.funding.accountCount", { n: distinctAccounts })
        : row.fundings.length > 1
          ? t("transactions.funding.sameAccountEntries", { n: row.fundings.length })
          : null;
    const derived = row.fundings.some((f) => f.derived)
      ? t("transactions.funding.autoDerived")
      : null;
    return [accountName(row.fundings[0].account_id), marker, derived].filter(Boolean).join(" ");
  }
  if (row.kind === "transfer" && row.to_account_id)
    return `${accountName(row.account_id)} → ${accountName(row.to_account_id)}`;
  if (row.kind === "buy" && row.funding_account_id)
    return `${accountName(row.funding_account_id)} → ${accountName(row.account_id)}`;
  if (row.kind === "sell" && row.funding_account_id)
    return `${accountName(row.account_id)} → ${accountName(row.funding_account_id)}`;
  return accountName(row.account_id);
});

const merchantText = computed(() =>
  props.row.merchant_id ? (reference.merchantMap.get(props.row.merchant_id)?.name ?? "—") : "—",
);
const amountText = computed(() => displayAmountText(reference, props.row));

const sourceText = computed(() => {
  const source = props.row.source;
  if (!source) return null;
  const sourceKindLabel = t(`transactions.source.kind.${source.kind}`);
  const name = source.display_name || sourceKindLabel;
  const withKind = source.display_name ? `${name} (${sourceKindLabel})` : name;
  return source.status
    ? `${withKind} · ${t(`transactions.source.status.${source.status}`)}`
    : withKind;
});
</script>

<template>
  <NDescriptions :column="1" size="small" label-placement="left" bordered>
    <NDescriptionsItem :label="t('transactions.field.date')">
      {{ row.date }}
    </NDescriptionsItem>
    <NDescriptionsItem :label="t('transactions.field.kind')">
      {{ kindText }}
    </NDescriptionsItem>
    <NDescriptionsItem :label="t('transactions.field.category')">
      {{ categoryText }}
    </NDescriptionsItem>
    <NDescriptionsItem :label="t('transactions.field.account')">
      {{ accountText }}
    </NDescriptionsItem>
    <NDescriptionsItem :label="t('transactions.field.amount')">
      {{ amountText }}
    </NDescriptionsItem>
    <NDescriptionsItem :label="t('transactions.field.merchant')">
      {{ merchantText }}
    </NDescriptionsItem>
    <NDescriptionsItem v-if="sourceText" :label="t('transactions.field.source')">
      {{ sourceText }}
    </NDescriptionsItem>
    <NDescriptionsItem :label="t('transactions.form.note')">
      {{ row.note ?? "—" }}
    </NDescriptionsItem>
  </NDescriptions>
</template>
