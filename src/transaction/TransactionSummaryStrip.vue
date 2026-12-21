<script setup lang="ts">
import { computed } from "vue";
import { t } from "@ledger/i18n";
import { formatAmount } from "@ledger/money";
import { kindSemanticColor } from "@ledger/theme/semantic-colors";
import type { TransactionSearchSummary } from "@ledger/types";
import { useAppStore } from "@/stores/app";
import { useReferenceStore } from "@/stores/reference";
import {
  summaryItem,
  summaryLabel,
  summaryStrip,
  summaryValue,
} from "./transaction-summary-strip.css.ts";

const props = defineProps<{
  summary: TransactionSearchSummary;
}>();

const app = useAppStore();
const reference = useReferenceStore();

const currency = computed(() => reference.getCurrency(app.defaultCurrency));
const netCents = computed(() => props.summary.income_net_cents - props.summary.expense_net_cents);
const incomeColor = computed(() => kindSemanticColor("income", app.theme));
const expenseColor = computed(() => kindSemanticColor("expense", app.theme));
const netColor = computed(() =>
  netCents.value > 0 ? incomeColor.value : netCents.value < 0 ? expenseColor.value : undefined,
);
const incomeText = computed(() => formatAmount(props.summary.income_net_cents, currency.value));
const expenseText = computed(() => formatAmount(props.summary.expense_net_cents, currency.value));
const netText = computed(() => formatAmount(netCents.value, currency.value));
</script>

<template>
  <div :class="summaryStrip" data-testid="tx-summary-strip">
    <span :class="summaryItem" data-testid="tx-summary-income">
      <span :class="summaryLabel">{{ t("transactions.summary.income") }}</span>
      <span :class="summaryValue" :style="{ color: incomeColor }">{{ incomeText }}</span>
    </span>
    <span :class="summaryItem" data-testid="tx-summary-expense">
      <span :class="summaryLabel">{{ t("transactions.summary.expense") }}</span>
      <span :class="summaryValue" :style="{ color: expenseColor }">{{ expenseText }}</span>
    </span>
    <span :class="summaryItem" data-testid="tx-summary-net">
      <span :class="summaryLabel">{{ t("transactions.summary.net") }}</span>
      <span :class="summaryValue" :style="netColor ? { color: netColor } : undefined">{{
        netText
      }}</span>
    </span>
  </div>
</template>
