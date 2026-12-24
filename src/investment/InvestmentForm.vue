<script setup lang="ts">
import { computed } from "vue";
import { NForm, NFormItem, NInput, NInputNumber, NButton, NSpace, NText } from "naive-ui";
import { useWindowTier } from "@ledger/window-tier";
import DateQuickChips from "@/components/DateQuickChips.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import { t } from "@ledger/i18n";
import { useInvestmentForm } from "@/investment/useInvestmentForm";
import type { TransactionModalRow, TransactionTrade } from "@ledger/types";

const props = defineProps<{
  kind: "buy" | "sell";
  submitLabel: string;
  editing?: TransactionModalRow | null;
  trade?: TransactionTrade | null;
}>();
const emit = defineEmits<{ created: []; saved: [] }>();

const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const ctx = useInvestmentForm(props.kind, {
  onCreated: () => emit("created"),
  onUpdated: () => emit("saved"),
  editing: () => props.editing ?? null,
  trade: () => props.trade ?? null,
});

function amountFeedback(): string | undefined {
  const error = ctx.amountError.value;
  if (!error) return undefined;
  if (error === "empty")
    return t(
      props.kind === "buy" ? "investments.form.inputBuyAmount" : "investments.form.inputSellAmount",
    );
  if (error === "over-precision") return t("investments.form.amountTooManyDecimals");
  return t("investments.form.invalidAmount");
}

function quantityFeedback(): string | undefined {
  const error = ctx.quantityError.value;
  if (!error) return undefined;
  if (error === "empty")
    return t(
      ctx.isFundInstrument.value
        ? "investments.form.inputShares"
        : props.kind === "buy"
          ? "investments.form.inputBuyQuantity"
          : "investments.form.inputSellQuantity",
    );
  if (error === "over-precision") return t("investments.form.quantityTooManyDecimals");
  return t("investments.form.invalidQuantity");
}

function priceFeedback(): string | undefined {
  const error = ctx.priceError.value;
  if (!error) return undefined;
  if (error === "empty")
    return t(
      props.kind === "buy" ? "investments.form.inputBuyPrice" : "investments.form.inputSellPrice",
    );
  if (error === "over-precision") return t("investments.form.priceTooManyDecimals");
  return t("investments.form.invalidPrice");
}
</script>

<template>
  <NForm
    label-placement="left"
    :label-width="isMobileTier ? undefined : 'auto'"
    :show-feedback="false"
    size="small"
  >
    <NSpace vertical :size="12">
      <NFormItem
        :label="t('investments.form.amount')"
        :validation-status="ctx.amountError.value ? 'error' : undefined"
        :feedback="amountFeedback()"
        :show-feedback="true"
      >
        <NInput
          v-if="ctx.isFundInstrument.value"
          v-model:value="ctx.amountText.value"
          :status="ctx.amountError.value ? 'error' : undefined"
          :placeholder="t('investments.form.amountPlaceholder')"
          :input-props="{ inputmode: 'decimal' }"
          style="width: 160px"
          @blur="ctx.markAmountBlurred"
          @keyup.enter="ctx.submit"
        />
        <NInputNumber
          v-else
          :value="ctx.investmentAmount.value"
          :disabled="true"
          :precision="2"
          :placeholder="t('investments.form.amountAuto')"
          style="width: 160px"
        />
        <AppSelect
          :value="ctx.currencyCode.value"
          :options="ctx.currencyOptions.value"
          :disabled="true"
          data-testid="investment-currency"
          style="width: 112px; margin-left: 8px"
        />
        <template #feedback>
          <NText depth="3" style="font-size: 12px">{{
            amountFeedback() ?? t("investments.form.amountHint")
          }}</NText>
        </template>
      </NFormItem>

      <NFormItem
        :label="t('investments.form.account')"
        :validation-status="ctx.accountError.value ? 'error' : undefined"
        :feedback="ctx.accountError.value ? t('investments.form.selectAccount') : undefined"
        :show-feedback="ctx.accountError.value"
      >
        <PinyinSelect
          v-model:value="ctx.accountId.value"
          :options="ctx.investmentAccountOptions.value"
          :status="ctx.accountError.value ? 'error' : undefined"
          :placeholder="t('investments.form.accountPlaceholder')"
          data-testid="investment-account"
          style="width: 240px"
        />
      </NFormItem>

      <!-- 可选出资账户（issue #936 / #938 / ADR-0096，buy/sell 对称）：候选准入闭集与
           同币种过滤收口 composable（后端行为层准入是唯一权威）；默认空 = 维持余额买卖
           语义（结算账户 = 投资账户），编辑回填随全字段替换提交不被静默丢失。
           本组件仅 buy/sell 两形态挂载，出资账户行无条件渲染 -->
      <NFormItem
        :label="t('investments.form.fundingAccount')"
        :validation-status="ctx.fundingCurrencyMismatch.value ? 'error' : undefined"
        :show-feedback="true"
      >
        <PinyinSelect
          v-model:value="ctx.fundingAccountId.value"
          :options="ctx.fundingAccountOptions.value"
          :status="ctx.fundingCurrencyMismatch.value ? 'error' : undefined"
          :placeholder="t('investments.form.fundingAccountPlaceholder')"
          data-testid="investment-funding-account"
          clearable
          style="width: 240px"
        />
        <template #feedback>
          <NText depth="3" style="font-size: 12px">{{
            ctx.fundingCurrencyMismatch.value
              ? t("investments.form.fundingCurrencyMismatch")
              : t("investments.concepts.fundingAccountTip")
          }}</NText>
        </template>
      </NFormItem>

      <NFormItem
        :label="t('investments.form.instrument')"
        :validation-status="ctx.instrumentError.value ? 'error' : undefined"
        :feedback="ctx.instrumentError.value ? t('investments.form.selectInstrument') : undefined"
        :show-feedback="ctx.instrumentError.value"
      >
        <!-- 远程搜索标的（字典同步全市场后不可前端全量驻留）：拼音过滤由后端
             list_instruments 以统一模糊语义（ADR-0027）完成，本组件的本地
             filter 在 remote 下不生效，仅收口 filterable 保持实体下拉载体一致。 -->
        <PinyinSelect
          v-model:value="ctx.instrumentId.value"
          :options="ctx.instrumentOptions.value"
          :status="ctx.instrumentError.value ? 'error' : undefined"
          :placeholder="t('investments.form.instrumentPlaceholder')"
          remote
          clearable
          :loading="ctx.searchingInstruments.value"
          virtual-scroll
          style="width: 240px"
          @keyup.enter="ctx.submit"
          @search="ctx.searchInstruments"
        >
          <template #empty>{{ t("investments.form.instrumentEmpty") }}</template>
        </PinyinSelect>
      </NFormItem>

      <NFormItem
        :label="
          ctx.isFundInstrument.value ? t('investments.form.shares') : t('investments.form.quantity')
        "
        :validation-status="ctx.quantityError.value ? 'error' : undefined"
        :show-feedback="true"
      >
        <!-- 字段错误态（ADR-0058 / #416）：数量/份额自由文本承载输入，不拦截不静默丢弃
             （取代 NInputNumber precision 钳制的旧行为）；格式错误（含超四位小数）即时
             红显（内置 status 错误色），红态持续到修正 -->
        <NInput
          v-model:value="ctx.quantityText.value"
          :status="ctx.quantityError.value ? 'error' : undefined"
          :placeholder="
            ctx.isFundInstrument.value
              ? t('investments.form.sharesPlaceholder')
              : t('investments.form.quantityPlaceholder')
          "
          :input-props="{ inputmode: 'decimal' }"
          autofocus
          style="width: 160px"
          @blur="ctx.markQuantityBlurred"
          @keyup.enter="ctx.submit"
        />
        <template #feedback>
          <NText depth="3" style="font-size: 12px">{{
            quantityFeedback() ?? t("investments.form.quantityHint")
          }}</NText>
        </template>
      </NFormItem>

      <NFormItem
        :label="
          ctx.isFundInstrument.value
            ? t('investments.form.unitPriceNav')
            : t('investments.form.unitPrice')
        "
        :validation-status="ctx.priceError.value ? 'error' : undefined"
        :show-feedback="true"
      >
        <!-- 基金：单价由（金额 ∓ 手续费）÷ 份额反算，只读展示 4 位小数净值（净值
             以万分之一元刻度无损保真，ADR-0038）；其余类型单价为权威输入 -->
        <NInputNumber
          v-if="ctx.isFundInstrument.value"
          :value="ctx.derivedPrice.value"
          :disabled="true"
          :precision="4"
          :placeholder="t('investments.form.derivedPricePlaceholder')"
          style="width: 160px"
        />
        <!-- 字段错误态（ADR-0058 / #416）：单价同数量接线；精度口径为万分之一元刻度
             （至多四位小数，价格刻度 ADR-0038）；基金形态无此输入面（反算只读），
             错误态不装配 -->
        <NInput
          v-else
          v-model:value="ctx.priceText.value"
          :status="ctx.priceError.value ? 'error' : undefined"
          :placeholder="t('investments.form.unitPricePlaceholder')"
          :input-props="{ inputmode: 'decimal' }"
          style="width: 160px"
          @blur="ctx.markPriceBlurred"
          @keyup.enter="ctx.submit"
        />
        <template #feedback>
          <NText depth="3" style="font-size: 12px">{{
            priceFeedback() ?? t("investments.form.unitPriceHint")
          }}</NText>
        </template>
      </NFormItem>

      <NFormItem :label="t('investments.form.fee')">
        <NInputNumber
          v-model:value="ctx.fee.value"
          :min="0"
          :precision="2"
          :placeholder="t('investments.form.feePlaceholder')"
          style="width: 160px"
        />
      </NFormItem>

      <NFormItem :label="t('investments.form.date')">
        <AppDatePicker v-model:value="ctx.date.value" type="date" style="width: 200px" />
        <DateQuickChips @select="(ts: number) => (ctx.date.value = ts)" />
      </NFormItem>

      <NFormItem :label="t('investments.form.note')">
        <NInput
          v-model:value="ctx.note.value"
          :placeholder="t('investments.form.notePlaceholder')"
          style="width: 240px"
          @keyup.enter="ctx.submit"
        />
      </NFormItem>

      <NSpace :size="12">
        <NButton
          type="primary"
          :loading="ctx.submitting.value"
          :disabled="ctx.hasFieldError.value || ctx.submitting.value"
          @click="ctx.submit"
        >
          {{ editing ? t("investments.form.saveEdit") : submitLabel }}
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
