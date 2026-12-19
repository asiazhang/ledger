<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { NAlert, NButton, NCard, NForm, NFormItem, NInputNumber, NSpace, NText } from "naive-ui";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import { api } from "@ledger/api";
import { t } from "@ledger/i18n";
import { errorMessage } from "@ledger/utils/errors";
import { todayStr } from "@ledger/utils/date";
import { useReferenceStore } from "@/stores/reference";
import type { ExchangeRate } from "@ledger/types";

const reference = useReferenceStore();

const rates = ref<ExchangeRate[]>([]);
const loadingRates = ref(true);
const ratesError = ref<string | null>(null);
const baseCode = ref("");
const quoteCode = ref("");
const rate = ref<number | null>(null);
const date = ref(todayStr());
const submitting = ref(false);
const submitError = ref<string | null>(null);
const savedText = ref<string | null>(null);

const currencyOptions = computed(() =>
  reference.currencies.map((c) => ({ label: `${c.code} - ${c.name}`, value: c.code })),
);

watch(
  () => reference.currencies,
  (currencies) => {
    const codes = currencies.map((c) => c.code);
    if (!baseCode.value && codes[0]) baseCode.value = codes[0];
    if (!quoteCode.value && codes.length > 0) {
      quoteCode.value = codes.find((code) => code !== baseCode.value) ?? codes[0]!;
    }
  },
  { immediate: true },
);

const futureDateError = computed(() => !!date.value && date.value > todayStr());
const sameCurrencyError = computed(
  () => !!baseCode.value && !!quoteCode.value && baseCode.value === quoteCode.value,
);
const rateError = computed(() => rate.value !== null && rate.value <= 0);
const canSubmit = computed(
  () =>
    !!baseCode.value &&
    !!quoteCode.value &&
    !sameCurrencyError.value &&
    rate.value !== null &&
    rate.value > 0 &&
    !!date.value &&
    !futureDateError.value &&
    !submitting.value,
);

function isFutureDateDisabled(timestamp: number): boolean {
  const picked = new Date(timestamp);
  picked.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return picked > today;
}

async function loadRates(): Promise<void> {
  loadingRates.value = true;
  try {
    rates.value = (await api.listExchangeRates()) ?? [];
    ratesError.value = null;
  } catch (e) {
    ratesError.value = t("settings.fxManual.loadFailed", { msg: errorMessage(e) });
  } finally {
    loadingRates.value = false;
  }
}

onMounted(() => {
  void loadRates();
});

async function save(): Promise<void> {
  if (!canSubmit.value) return;
  submitting.value = true;
  submitError.value = null;
  savedText.value = null;
  try {
    await api.createExchangeRate({
      base_code: baseCode.value,
      quote_code: quoteCode.value,
      rate: rate.value!,
      priced_at: date.value,
      source: "manual",
    });
    savedText.value = t("settings.fxManual.saved", {
      pair: `${baseCode.value} -> ${quoteCode.value}`,
      rate: rate.value,
      date: date.value,
    });
    await loadRates();
  } catch (e) {
    submitError.value = t("settings.fxManual.saveFailed", { msg: errorMessage(e) });
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <NCard :title="t('settings.fxManual.title')" size="small">
    <NSpace vertical :size="12">
      <NText depth="3">{{ t("settings.fxManual.hint") }}</NText>

      <NForm label-placement="left" :show-feedback="false" size="small">
        <NSpace vertical :size="12">
          <NFormItem :label="t('settings.fxManual.baseLabel')" required>
            <AppSelect
              v-model:value="baseCode"
              :options="currencyOptions"
              :disabled="submitting || currencyOptions.length === 0"
              style="width: 200px"
              data-testid="manual-fx-base"
            />
          </NFormItem>
          <NFormItem
            :label="t('settings.fxManual.quoteLabel')"
            required
            :validation-status="sameCurrencyError ? 'error' : undefined"
            :feedback="sameCurrencyError ? t('settings.fxManual.sameCurrency') : undefined"
            :show-feedback="sameCurrencyError"
          >
            <AppSelect
              v-model:value="quoteCode"
              :options="currencyOptions"
              :disabled="submitting || currencyOptions.length === 0"
              style="width: 200px"
              data-testid="manual-fx-quote"
            />
          </NFormItem>
          <NFormItem
            :label="t('settings.fxManual.rateLabel')"
            required
            :validation-status="rateError ? 'error' : undefined"
            :feedback="rateError ? t('settings.fxManual.rateMustBePositive') : undefined"
            :show-feedback="rateError"
          >
            <NInputNumber
              v-model:value="rate"
              :min="0"
              :placeholder="t('settings.fxManual.ratePlaceholder')"
              :disabled="submitting"
              style="width: 200px"
              data-testid="manual-fx-rate"
            />
          </NFormItem>
          <NFormItem
            :label="t('settings.fxManual.dateLabel')"
            required
            :validation-status="futureDateError ? 'error' : undefined"
            :feedback="futureDateError ? t('settings.fxManual.futureDateNotAllowed') : undefined"
            :show-feedback="futureDateError"
          >
            <AppDatePicker
              v-model:formatted-value="date"
              type="date"
              value-format="yyyy-MM-dd"
              :is-date-disabled="isFutureDateDisabled"
              :disabled="submitting"
              style="width: 200px"
              data-testid="manual-fx-date"
            />
          </NFormItem>
        </NSpace>
      </NForm>

      <NAlert v-if="ratesError" type="error" :show-icon="true">
        {{ ratesError }}
      </NAlert>
      <NAlert v-if="submitError" type="error" :show-icon="true">
        {{ submitError }}
      </NAlert>
      <NAlert v-else-if="savedText" type="success" :show-icon="true">
        {{ savedText }}
      </NAlert>

      <NSpace>
        <NButton
          size="small"
          type="primary"
          :loading="submitting"
          :disabled="!canSubmit"
          data-testid="manual-fx-save"
          @click="save"
        >
          {{ t("settings.fxManual.save") }}
        </NButton>
      </NSpace>

      <NSpace vertical :size="4">
        <NText strong>{{ t("settings.fxManual.listTitle") }}</NText>
        <NText v-if="!loadingRates && rates.length === 0 && !ratesError" depth="3">
          {{ t("settings.fxManual.emptyRates") }}
        </NText>
        <NText v-for="row in rates" :key="row.id" depth="3" data-testid="manual-fx-rate-row">
          {{ row.base_code }} -> {{ row.quote_code }}: {{ row.rate }} ({{ row.priced_at }}){{
            row.source === "manual" ? ` · ${t("settings.fxManual.manualSource")}` : ""
          }}
        </NText>
      </NSpace>
    </NSpace>
  </NCard>
</template>
