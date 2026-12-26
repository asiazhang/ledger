<script setup lang="ts">
import { computed } from "vue";
import { NAlert, NForm, NFormItem, NInput, NButton, NText, NSpace } from "naive-ui";
import { t } from "@ledger/i18n";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import DateQuickChips from "@/components/DateQuickChips.vue";
import { useRefundForm } from "@/transaction/useRefundForm";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import { centsToYuan, formatAmount, yuanToCents } from "@ledger/money";
import { useReferenceStore } from "@/stores/reference";
import type { Transaction } from "@ledger/types";

const emit = defineEmits<{ created: [] }>();

const props = defineProps<{ fixedTarget: Transaction }>();

const ctx = useRefundForm({
  onCreated: () => emit("created"),
  fixedTarget: () => props.fixedTarget,
});
const reference = useReferenceStore();
const remainingText = computed(() => {
  if (ctx.refundsLoading.value || ctx.refundsError.value !== null) return null;
  return formatAmount(
    ctx.remainingRefundableCents.value,
    reference.getCurrency(ctx.refundTarget.value.currency_code),
  );
});
const amountFeedback = computed(() => {
  if (ctx.refundExceedsRemaining.value && remainingText.value != null) {
    return t("transactions.refund.exceedsRemaining", { amount: remainingText.value });
  }
  if (remainingText.value != null) {
    return t("transactions.refund.remaining", { amount: remainingText.value });
  }
  return undefined;
});
const showFillRemaining = computed(() => {
  if (ctx.refundsLoading.value || ctx.refundsError.value !== null) return false;
  const remaining = ctx.remainingRefundableCents.value;
  if (remaining <= 0) return false;
  return (
    yuanToCents(ctx.amountText.value, reference.getCurrency(ctx.currencyCode.value)) !== remaining
  );
});
function fillRemaining() {
  const remaining = ctx.remainingRefundableCents.value;
  ctx.amountText.value = String(
    centsToYuan(remaining, reference.getCurrency(ctx.refundTarget.value.currency_code)),
  );
}
</script>

<template>
  <NForm label-placement="left" :show-feedback="false" size="small">
    <NSpace vertical :size="12">
      <NAlert
        v-if="ctx.refundsError.value !== null"
        type="error"
        :show-icon="false"
        data-testid="refund-load-error"
      >
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
          <span>{{ t("transactions.refund.loadFailed", { msg: ctx.refundsError.value }) }}</span>
          <NButton size="tiny" secondary data-testid="refund-retry" @click="ctx.retryLoadRefunds">
            {{ t("transactions.refund.retry") }}
          </NButton>
        </div>
      </NAlert>

      <NFormItem :label="t('transactions.refund.original')">
        <NText depth="3" style="font-size: 12px">
          {{ ctx.refundTarget.value.date }} ·
          {{
            formatAmount(
              ctx.refundTarget.value.amount_cents,
              reference.getCurrency(ctx.refundTarget.value.currency_code),
            )
          }}
          · {{ reference.categoryPath(ctx.refundTarget.value.category_id) || "-" }} ·
          {{ reference.accountMap.get(ctx.refundTarget.value.account_id ?? "")?.name ?? "-" }}
        </NText>
      </NFormItem>

      <NFormItem
        :label="t('transactions.refund.amount')"
        :validation-status="ctx.refundExceedsRemaining.value ? 'error' : undefined"
        :show-feedback="true"
      >
        <NInput
          v-model:value="ctx.amountText.value"
          :status="ctx.amountError.value || ctx.refundExceedsRemaining.value ? 'error' : undefined"
          :placeholder="t('transactions.refund.amount')"
          :input-props="{ inputmode: 'decimal' }"
          style="width: 160px"
          autofocus
          @blur="ctx.markAmountBlurred"
          @keyup.enter="ctx.submit"
        />
        <AppSelect
          :value="ctx.currencyCode.value"
          :options="ctx.currencyOptions.value"
          disabled
          style="width: 112px; margin-left: 8px"
        />
        <template #feedback>
          <div v-if="amountFeedback" style="display: flex; align-items: center; gap: 8px">
            <span>{{ amountFeedback }}</span>
            <NButton
              v-if="showFillRemaining"
              size="tiny"
              secondary
              data-testid="refund-fill-remaining"
              @click="fillRemaining"
            >
              {{ t("transactions.refund.fillRemaining") }}
            </NButton>
          </div>
          <NText depth="3" style="font-size: 12px" data-testid="refund-stat-hint">
            {{ t("transactions.refund.statHint") }}
          </NText>
        </template>
      </NFormItem>

      <NFormItem :label="t('transactions.form.account')">
        <PinyinSelect
          v-model:value="ctx.accountId.value"
          :options="ctx.accountOptions.value"
          disabled
          :placeholder="t('transactions.refund.accountLockedPlaceholder')"
          style="width: 280px"
        />
      </NFormItem>

      <NFormItem :label="t('transactions.form.date')">
        <AppDatePicker v-model:value="ctx.date.value" type="date" style="width: 200px" />
        <DateQuickChips @select="(ts: number) => (ctx.date.value = ts)" />
      </NFormItem>

      <NFormItem :label="t('transactions.form.note')">
        <NInput
          v-model:value="ctx.note.value"
          :placeholder="t('transactions.form.notePlaceholder')"
          style="width: 280px"
          @keyup.enter="ctx.submit"
        />
      </NFormItem>

      <NButton
        type="primary"
        :loading="ctx.submitting.value"
        :disabled="ctx.submitBlocked.value"
        @click="ctx.submit"
      >
        {{ t("transactions.refund.submit") }}
      </NButton>
    </NSpace>
  </NForm>
</template>
