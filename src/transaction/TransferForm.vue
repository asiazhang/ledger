<script setup lang="ts">
import { NForm, NFormItem, NInput, NButton, NSpace, NText } from "naive-ui";
import { t } from "@ledger/i18n";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import DateQuickChips from "@/components/DateQuickChips.vue";
import { useTransferForm } from "@/transaction/useTransferForm";
import type { TransactionModalRow } from "@ledger/types";
import type { CreateFormDraft, CreatePreset } from "@/transaction/createFormDraft";

const props = defineProps<{
  editing?: TransactionModalRow | null;
  prefill?: TransactionModalRow | null;
  draft?: CreateFormDraft | null;
  preset?: CreatePreset | null;
}>();

const emit = defineEmits<{ created: []; saved: [] }>();

const ctx = useTransferForm({
  onCreated: () => emit("created"),
  onUpdated: () => emit("saved"),
  editing: () => props.editing ?? null,
  prefill: () => props.prefill ?? null,
  draft: () => props.draft ?? null,
  preset: () => props.preset ?? null,
});

defineExpose({
  getDraft: (): CreateFormDraft => ({
    amountText: ctx.amountText.value,
    date: ctx.date.value,
    note: ctx.note.value,
  }),
});
</script>

<template>
  <NForm label-placement="left" :show-feedback="false" size="small">
    <NSpace vertical :size="12">
      <NFormItem :label="t('transactions.form.amount')" :show-feedback="true">
        <!-- 字段错误态（ADR-0058 / #415）：自由文本承载输入，不拦截不静默丢弃（取
             代 NInputNumber 失焦清空非法文本的旧行为）；格式错误即时红显（内置
             status 错误色），红态持续到修正。借贷变体（LendingForm）同款接线 -->
        <NInput
          v-model:value="ctx.amountText.value"
          :status="ctx.amountError.value ? 'error' : undefined"
          :placeholder="t('transactions.form.amount')"
          :input-props="{ inputmode: 'decimal' }"
          style="width: 160px"
          autofocus
          @blur="ctx.markAmountBlurred"
          @keyup.enter="ctx.submit"
        />
        <!-- 币种随转出账户推导并锁定（issue #1770 / ADR-0134 决策 5）：后端 Writer
             守卫是唯一权威，前端只读呈现（先例：投资表单 issue #1191） -->
        <AppSelect
          :value="ctx.currencyCode.value"
          :options="ctx.currencyOptions.value"
          :disabled="true"
          data-testid="transfer-form-currency"
          style="width: 112px; margin-left: 8px"
        />
        <template #feedback>
          <NText depth="3" style="font-size: 12px" data-testid="transfer-currency-hint">
            {{ t("transactions.form.transferCurrencyHint") }}
          </NText>
        </template>
      </NFormItem>

      <NFormItem
        :label="t('transactions.form.fromAccount')"
        :validation-status="ctx.fromAccountError.value ? 'error' : undefined"
        :feedback="
          ctx.fromAccountError.value ? t('transactions.form.warnSelectFromAccount') : undefined
        "
        :show-feedback="ctx.fromAccountError.value"
      >
        <PinyinSelect
          v-model:value="ctx.accountId.value"
          :options="ctx.accountOptions.value"
          :status="ctx.fromAccountError.value ? 'error' : undefined"
          :placeholder="t('transactions.form.fromAccountPlaceholder')"
          style="width: 280px"
        />
      </NFormItem>

      <NFormItem
        :label="t('transactions.form.toAccount')"
        :validation-status="
          ctx.toAccountError.value || ctx.toEndCurrencyError.value ? 'error' : undefined
        "
        :feedback="
          ctx.sameAccountError.value
            ? t('transactions.form.warnSameAccount')
            : ctx.toEndCurrencyError.value
              ? t('transactions.form.warnCurrencyMismatch')
              : ctx.toAccountError.value
                ? t('transactions.form.warnSelectToAccount')
                : undefined
        "
        :show-feedback="ctx.toAccountError.value || ctx.toEndCurrencyError.value"
      >
        <!-- 候选与转出账户同币种（跨币种转账不做，ADR-0134 决策 4）；存量脏行
             回填两端币种不同时红显（字段错误态即时阻止提交，ADR-0134 决策 5） -->
        <PinyinSelect
          v-model:value="ctx.toAccountId.value"
          :options="ctx.toAccountOptions.value"
          :status="ctx.toAccountError.value || ctx.toEndCurrencyError.value ? 'error' : undefined"
          :placeholder="t('transactions.form.toAccountPlaceholder')"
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

      <!-- 任一字段错误态下禁用（红框＋提交禁用两件同发，ADR-0058 决策 1）；
           两端币种不一致的红态同享禁用（ADR-0134 决策 5） -->
      <NSpace :size="12" data-testid="transfer-form-actions">
        <NButton
          type="primary"
          :loading="ctx.submitting.value"
          :disabled="
            ctx.hasFieldError.value || ctx.toEndCurrencyError.value || ctx.submitting.value
          "
          @click="ctx.submit"
        >
          {{ editing ? t("transactions.form.saveChanges") : t("transactions.form.submitTransfer") }}
        </NButton>
        <NButton
          v-if="!editing"
          :loading="ctx.submitting.value"
          :disabled="
            ctx.hasFieldError.value || ctx.toEndCurrencyError.value || ctx.submitting.value
          "
          @click="ctx.submitAndRecordAnother"
        >
          {{ t("transactions.form.saveAndRecordAnother") }}
        </NButton>
      </NSpace>
    </NSpace>
  </NForm>
</template>
