<script setup lang="ts">
import { NAlert, NForm, NFormItem, NInput, NButton, NSpace, NText } from "naive-ui";
import DateQuickChips from "@/components/DateQuickChips.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import AppTreeSelect from "@ledger/ui-kit/AppTreeSelect.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import { useExpenseIncomeForm } from "@/transaction/useExpenseIncomeForm";
import { t } from "@ledger/i18n";
import type { TransactionModalRow } from "@ledger/types";
import type { CreateFormDraft, CreatePreset } from "@/transaction/createFormDraft";

const props = defineProps<{
  kind: "expense" | "income";
  submitLabel: string;
  editing?: TransactionModalRow | null;
  prefill?: TransactionModalRow | null;
  draft?: CreateFormDraft | null;
  restoreDraft?: boolean;
  preset?: CreatePreset | null;
}>();
const emit = defineEmits<{ created: []; saved: [] }>();

const ctx = useExpenseIncomeForm(props.kind, {
  onCreated: () => emit("created"),
  onUpdated: () => emit("saved"),
  editing: () => props.editing ?? null,
  prefill: () => props.prefill ?? null,
  draft: () => props.draft ?? null,
  restoreDraft: () => props.restoreDraft ?? props.draft != null,
  preset: () => props.preset ?? null,
});
</script>

<template>
  <NForm label-placement="left" :show-feedback="false" size="small">
    <NSpace vertical :size="12">
      <NFormItem :label="t('transactions.form.amount')">
        <!-- 字段错误态（ADR-0058 / #414）：自由文本承载输入，不拦截不静默丢弃（取
             代 NInputNumber 失焦清空非法文本的旧行为）；格式错误即时红显（内置
             status 错误色，非支出语义红），红态持续到修正 -->
        <NInput
          v-model:value="ctx.amountText.value"
          :status="ctx.amountError.value ? 'error' : undefined"
          :placeholder="t('transactions.form.amountPlaceholder')"
          :input-props="{ inputmode: 'decimal' }"
          style="width: 160px"
          autofocus
          @blur="ctx.markAmountBlurred"
          @keyup.enter="ctx.submit"
        />
        <!-- 币种随所选账户推导并锁定（issue #1770 / ADR-0134 决策 5）：后端 Writer
             守卫是唯一权威，前端只读呈现（先例：投资表单 issue #1191） -->
        <AppSelect
          :value="ctx.currencyCode.value"
          :options="ctx.currencyOptions.value"
          :disabled="true"
          data-testid="category-form-currency"
          style="width: 112px; margin-left: 8px"
        />
      </NFormItem>

      <NFormItem
        :label="t('transactions.form.account')"
        :validation-status="ctx.accountError.value ? 'error' : undefined"
        :feedback="
          ctx.accountError.value ? t('settings.categories.msg.accountRequired') : undefined
        "
        :show-feedback="ctx.accountError.value"
      >
        <PinyinSelect
          v-model:value="ctx.accountId.value"
          :options="ctx.accountOptions.value"
          :status="ctx.accountError.value ? 'error' : undefined"
          :placeholder="t('transactions.form.accountPlaceholder')"
          style="width: 280px"
        />
      </NFormItem>

      <NFormItem :label="t('transactions.form.category')">
        <AppTreeSelect
          v-model:value="ctx.categoryId.value"
          :options="ctx.treeOptions.value"
          filterable
          clearable
          :placeholder="t('transactions.form.categoryPlaceholder')"
          :consistent-menu-width="false"
          style="width: 280px"
        />
      </NFormItem>

      <NFormItem :label="t('transactions.form.merchant')">
        <PinyinSelect
          v-model:value="ctx.merchantRef.value"
          :options="ctx.merchantOptions.value"
          tag
          clearable
          :placeholder="t('transactions.form.merchantPlaceholder')"
          style="width: 280px"
        />
        <NText
          v-if="ctx.pendingNewMerchantName.value"
          depth="3"
          style="font-size: 12px; margin-left: 8px"
          data-testid="category-form-new-merchant-hint"
        >
          {{ t("transactions.form.newMerchantHint", { name: ctx.pendingNewMerchantName.value }) }}
        </NText>
      </NFormItem>

      <!-- 可选保单选择器（issue #361 / ADR-0051 决策 3）：支出（保费）与收入
           （保单现金流入）可挂一张保单；其余类型（转账/买入/卖出）不出现本项。 -->
      <NFormItem :label="t('transactions.form.policy')">
        <PinyinSelect
          v-model:value="ctx.policyId.value"
          :options="ctx.policyOptions.value"
          :loading="ctx.policiesLoading.value"
          clearable
          :placeholder="t('transactions.form.policyPlaceholder')"
          style="width: 280px"
        />
      </NFormItem>
      <NSpace
        v-if="ctx.policyMerchantConflict.value"
        align="center"
        :size="8"
        data-testid="category-form-policy-merchant-hint"
      >
        <NText depth="3" style="font-size: 12px">
          {{ t("transactions.form.policyMerchantHint") }}
        </NText>
        <NButton size="tiny" quaternary type="warning" @click="ctx.clearMerchant">
          {{ t("transactions.form.clearMerchant") }}
        </NButton>
      </NSpace>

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

      <NAlert
        v-if="ctx.duplicateCount.value > 0"
        type="warning"
        :show-icon="false"
        data-testid="category-form-duplicate-fact"
      >
        {{
          t("transactions.form.sameDaySameAmountExists", {
            count: ctx.duplicateCount.value,
          })
        }}
      </NAlert>

      <!-- 任一字段错误态下禁用（红框＋提交禁用两件同发，ADR-0058 决策 1） -->
      <NSpace :size="12" data-testid="category-form-actions">
        <NButton
          type="primary"
          :loading="ctx.submitting.value"
          :disabled="ctx.hasFieldError.value || ctx.submitting.value"
          @click="ctx.submit"
        >
          {{ editing ? t("transactions.form.saveChanges") : submitLabel }}
        </NButton>
        <NButton
          v-if="!editing"
          :loading="ctx.submitting.value"
          :disabled="ctx.hasFieldError.value || ctx.submitting.value"
          @click="ctx.submitAndRecordAnother"
        >
          {{ t("transactions.form.saveAndRecordAnother") }}
        </NButton>
      </NSpace>
    </NSpace>
  </NForm>
</template>
