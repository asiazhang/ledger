<script setup lang="ts">
import { computed } from "vue";
import { NForm, NFormItem, NInput, NButton, NText, NSpace } from "naive-ui";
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

const props = defineProps<{ fixedTarget?: Transaction | null }>();

const ctx = useRefundForm({
  onCreated: () => emit("created"),
  fixedTarget: () => props.fixedTarget ?? null,
});
const reference = useReferenceStore();
const remainingText = computed(() => {
  const target = ctx.refundTarget.value;
  const remaining = ctx.remainingRefundableCents.value;
  if (!target || remaining === null) return null;
  return formatAmount(remaining, reference.getCurrency(target.currency_code));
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
  const remaining = ctx.remainingRefundableCents.value;
  if (remaining == null || remaining <= 0) return false;
  return (
    yuanToCents(ctx.amountText.value, reference.getCurrency(ctx.currencyCode.value)) !== remaining
  );
});
function fillRemaining() {
  const target = ctx.refundTarget.value;
  const remaining = ctx.remainingRefundableCents.value;
  if (!target || remaining == null) return;
  ctx.amountText.value = String(
    centsToYuan(remaining, reference.getCurrency(target.currency_code)),
  );
}
</script>

<template>
  <NForm label-placement="left" :show-feedback="false" size="small">
    <NSpace vertical :size="12">
      <NFormItem
        v-if="!fixedTarget"
        :label="t('transactions.refund.link')"
        :validation-status="ctx.targetError.value ? 'error' : undefined"
        :feedback="ctx.targetError.value ? t('transactions.refund.warnNoTarget') : undefined"
        :show-feedback="ctx.targetError.value"
      >
        <PinyinSelect
          v-model:value="ctx.refundTargetId.value"
          :options="ctx.refundTargetOptions.value"
          :status="ctx.targetError.value ? 'error' : undefined"
          :placeholder="t('transactions.refund.targetPlaceholder')"
          style="width: 280px"
        />
      </NFormItem>

      <NFormItem v-if="ctx.refundTarget.value" :label="t('transactions.refund.original')">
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
        <!-- 字段错误态（ADR-0058 / #415）：自由文本承载输入，不拦截不静默丢弃（取
             代 NInputNumber 失焦清空非法文本的旧行为）；格式错误即时红显（内置
             status 错误色），红态持续到修正 -->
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
        <!-- 币种随继承目标推导并锁定（issue #1770 / ADR-0134 决策 5） -->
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

      <!-- 任一字段错误态下禁用（红框＋提交禁用两件同发，ADR-0058 决策 1） -->
      <NButton
        type="primary"
        :loading="ctx.submitting.value"
        :disabled="ctx.hasFieldError.value || ctx.submitting.value"
        @click="ctx.submit"
      >
        {{ t("transactions.refund.submit") }}
      </NButton>
    </NSpace>
  </NForm>
</template>
