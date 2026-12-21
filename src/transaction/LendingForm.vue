<script setup lang="ts">
import { computed } from "vue";
import { NForm, NFormItem, NInput, NButton, NButtonGroup, NSpace, NText } from "naive-ui";
import { t } from "@ledger/i18n";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import DateQuickChips from "@/components/DateQuickChips.vue";
import { useLendingForm } from "@/transaction/useLendingForm";
import { LENDING_FORM_DIRECTIONS, type LendingFormDirection } from "@/transaction/lending";
import type { TransactionModalRow } from "@ledger/types";
import type { CreateFormDraft } from "@/transaction/createFormDraft";

const props = defineProps<{
  initialDirection?: LendingFormDirection;
  editing?: TransactionModalRow | null;
  draft?: CreateFormDraft | null;
}>();

const emit = defineEmits<{ created: []; saved: [] }>();

const ctx = useLendingForm({
  initialDirection: props.initialDirection,
  onCreated: () => emit("created"),
  onUpdated: () => emit("saved"),
  editing: () => props.editing ?? null,
  draft: () => props.draft ?? null,
});

defineExpose({
  getDraft: (): CreateFormDraft => ({
    amountText: ctx.amountText.value,
    date: ctx.date.value,
    note: ctx.note.value,
  }),
});

const DIRECTION_HINT_KEYS: Record<LendingFormDirection, string> = {
  lend: "transactions.lending.hintLend",
  collect: "transactions.lending.hintCollect",
  borrow: "transactions.lending.hintBorrow",
  repay: "transactions.lending.hintRepay",
};
const directionHintKey = computed(() => DIRECTION_HINT_KEYS[ctx.direction.value]);
</script>

<template>
  <NForm label-placement="left" :show-feedback="false" size="small">
    <NSpace vertical :size="12">
      <NFormItem :label="t('transactions.lending.direction')" :show-feedback="true">
        <NButtonGroup size="small">
          <NButton
            v-for="d in LENDING_FORM_DIRECTIONS"
            :key="d"
            :type="ctx.direction.value === d ? 'primary' : 'default'"
            @click="ctx.setDirection(d)"
          >
            {{ t(`transactions.lending.${d}`) }}
          </NButton>
        </NButtonGroup>
        <template #feedback>
          <NText depth="3" style="font-size: 12px" data-testid="lending-direction-hint">
            {{ t(directionHintKey) }}
          </NText>
        </template>
      </NFormItem>

      <NFormItem :label="t('transactions.form.amount')" :show-feedback="true">
        <!-- 字段错误态（ADR-0058 / #415）：借贷复用 useTransferForm 金额状态，
             红态行为与转账/支出/收入形态完全一致（自由文本、即时红、不拦截） -->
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
        <!-- 币种随转出账户推导并锁定（issue #1770 / ADR-0134 决策 5）：借贷是转账
             的派生视角，同一 Writer 守卫与同一联动先例 -->
        <AppSelect
          :value="ctx.currencyCode.value"
          :options="ctx.currencyOptions.value"
          :disabled="true"
          style="width: 112px; margin-left: 8px"
        />
        <template #feedback>
          <NText depth="3" style="font-size: 12px" data-testid="lending-currency-hint">
            {{ t("transactions.lending.currencyHint") }}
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
          :options="ctx.fromAccountOptions.value"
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
        <PinyinSelect
          v-model:value="ctx.toAccountId.value"
          :options="ctx.toAccountOptions.value"
          :status="ctx.toAccountError.value || ctx.toEndCurrencyError.value ? 'error' : undefined"
          :placeholder="t('transactions.form.toAccountPlaceholder')"
          style="width: 280px"
        />
      </NFormItem>

      <!-- 商户输入（issue #875 / ADR-0092）：借贷可关联商户（与支出表单同款自由文本即建）；
           普通转账表单不暴露本输入位，但编辑时行上商户随行保留（ADR-0092 决策 5）。 -->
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
          data-testid="lending-form-new-merchant-hint"
        >
          {{ t("transactions.form.newMerchantHint", { name: ctx.pendingNewMerchantName.value }) }}
        </NText>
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
      <NSpace :size="12" data-testid="lending-form-actions">
        <NButton
          type="primary"
          :loading="ctx.submitting.value"
          :disabled="
            ctx.hasFieldError.value || ctx.toEndCurrencyError.value || ctx.submitting.value
          "
          @click="ctx.submit"
        >
          {{
            editing
              ? t("transactions.form.saveChanges")
              : t("transactions.lending.submit", {
                  dir: t(`transactions.lending.${ctx.direction.value}`),
                })
          }}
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
