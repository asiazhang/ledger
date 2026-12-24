<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { NButton, NForm, NFormItem, NInputNumber, NSpace, NText } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import { api } from "@ledger/api";
import { t } from "@ledger/i18n";
import { errorMessage as extractErrorMessage } from "@ledger/utils/errors";
import { formatPrice, yuanToPrice } from "@ledger/money";
import { todayStr } from "@ledger/utils/date";
import { useReferenceStore } from "@/stores/reference";
import type { PriceQuoteTarget } from "@/investment/price-quote-target";

const props = defineProps<{
  show: boolean;
  instrument: PriceQuoteTarget | null;
}>();
const emit = defineEmits<{
  "update:show": [value: boolean];
  quoted: [message: string];
}>();

const reference = useReferenceStore();
const date = ref(todayStr());
const price = ref<number | null>(null);
const submitting = ref(false);
const error = ref<string | null>(null);

const futureDateError = computed(() => !!date.value && date.value > todayStr());
const priceUnitHint = computed(() =>
  props.instrument?.currency_code
    ? t("investments.manualPrice.priceCurrencyHint", { currency: props.instrument.currency_code })
    : t("investments.manualPrice.priceUnitHintGeneric"),
);
const pricePlaceholder = computed(() =>
  props.instrument?.currency_code
    ? t("investments.manualPrice.pricePlaceholder", { currency: props.instrument.currency_code })
    : t("investments.manualPrice.pricePlaceholderGeneric"),
);

function isFutureDateDisabled(timestamp: number): boolean {
  const picked = new Date(timestamp);
  picked.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return picked > today;
}

const canSubmit = computed(
  () =>
    price.value !== null &&
    price.value > 0 &&
    !!date.value &&
    !futureDateError.value &&
    !submitting.value,
);

watch(
  () => props.show,
  (show) => {
    if (!show) return;
    date.value = todayStr();
    price.value = null;
    error.value = null;
  },
  { immediate: true },
);

function close() {
  emit("update:show", false);
}

async function submit() {
  if (!canSubmit.value || !props.instrument) return;
  const priceCents = yuanToPrice(price.value!);
  if (priceCents === null || priceCents <= 0) {
    error.value = t("investments.manualPrice.priceMustBePositive");
    return;
  }
  submitting.value = true;
  error.value = null;
  try {
    const result = await api.recordManualPrice({
      instrument_id: props.instrument.id,
      date: date.value,
      price_cents: priceCents,
    });
    const message = result.current_price_written
      ? t("investments.manualPrice.success", {
          symbol: props.instrument.symbol,
          price: formatPrice(
            priceCents,
            reference.getCurrency(props.instrument.currency_code ?? ""),
          ),
        })
      : t("investments.manualPrice.historyOnly", { symbol: props.instrument.symbol });
    emit("quoted", message);
    close();
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <AppModal
    :show="show"
    preset="card"
    :title="t('investments.manualPrice.title', { symbol: instrument?.symbol ?? '' })"
    card-size="md"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <NSpace vertical :size="12">
      <NText depth="3">
        {{ t("investments.manualPrice.intro") }}
      </NText>
      <NForm label-placement="left" :show-feedback="false" size="small">
        <!-- 行距节奏容器：NFormItem 默认零行距，不得裸排（ADR-0079 决策 4 / issue #804） -->
        <NSpace vertical :size="12">
          <NFormItem
            :label="t('investments.manualPrice.dateLabel')"
            required
            :validation-status="futureDateError ? 'error' : undefined"
            :feedback="
              futureDateError ? t('investments.manualPrice.futureDateNotAllowed') : undefined
            "
            :show-feedback="futureDateError"
          >
            <AppDatePicker
              v-model:formatted-value="date"
              type="date"
              value-format="yyyy-MM-dd"
              :is-date-disabled="isFutureDateDisabled"
              :disabled="submitting"
              style="width: 200px"
              data-testid="manual-quote-date"
            />
          </NFormItem>
          <NFormItem
            :label="t('investments.manualPrice.priceLabel')"
            required
            :feedback="priceUnitHint"
            :show-feedback="true"
          >
            <NInputNumber
              v-model:value="price"
              :min="0"
              :precision="4"
              :placeholder="pricePlaceholder"
              :disabled="submitting"
              style="width: 200px"
              data-testid="manual-quote-price"
            />
          </NFormItem>
        </NSpace>
      </NForm>
      <NText v-if="error" type="error" data-testid="manual-quote-error">
        {{ error }}
      </NText>
      <NSpace justify="end" :size="12">
        <NButton data-testid="cancel-manual-quote" :disabled="submitting" @click="close">
          {{ t("investments.manualPrice.cancel") }}
        </NButton>
        <NButton
          type="primary"
          data-testid="submit-manual-quote"
          :loading="submitting"
          :disabled="!canSubmit"
          @click="submit"
        >
          {{ t("investments.manualPrice.submit") }}
        </NButton>
      </NSpace>
    </NSpace>
  </AppModal>
</template>
