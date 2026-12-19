<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { NButton, NForm, NFormItem, NInput, NSpace, NText } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import { api } from "@ledger/api";
import { t } from "@ledger/i18n";
import { errorMessage as extractErrorMessage } from "@ledger/utils/errors";
import { MARKET_TYPES } from "@ledger/types";
import type { Instrument, MarketType } from "@ledger/types";

const props = defineProps<{
  show: boolean;
  instrument: Instrument | null;
}>();
const emit = defineEmits<{
  "update:show": [value: boolean];
  updated: [message: string];
}>();

const name = ref("");
const market = ref<MarketType>("unknown");
const submitting = ref(false);
const error = ref<string | null>(null);

const marketOptions = computed(() =>
  (props.instrument?.type === "fund" ? (["unknown"] as MarketType[]) : MARKET_TYPES).map(
    (value) => ({ label: t(`investments.market.${value}`), value }),
  ),
);
const canSubmit = computed(() => name.value.trim() !== "" && !submitting.value);

watch(
  () => props.show,
  (show) => {
    if (!show || !props.instrument) return;
    name.value = props.instrument.name ?? "";
    market.value = props.instrument.market;
    submitting.value = false;
    error.value = null;
  },
  { immediate: true },
);

function close() {
  emit("update:show", false);
}

async function submit() {
  if (!canSubmit.value || !props.instrument) return;
  submitting.value = true;
  error.value = null;
  const trimmedName = name.value.trim();
  try {
    await api.updateInstrumentManual(props.instrument.id, trimmedName, market.value);
    emit("updated", t("investments.browser.editSuccess", { name: trimmedName }));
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
    :title="t('investments.editInstrument.title', { symbol: instrument?.symbol ?? '' })"
    card-size="md"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <NSpace vertical :size="12">
      <NForm label-placement="left" :show-feedback="false" size="small">
        <NSpace vertical :size="12">
          <NFormItem :label="t('investments.editInstrument.nameLabel')" required>
            <NInput
              v-model:value="name"
              :placeholder="t('investments.editInstrument.namePlaceholder')"
              :maxlength="64"
              :disabled="submitting"
              style="width: 200px"
              data-testid="edit-instrument-name"
              @keyup.enter="submit"
            />
          </NFormItem>
          <NFormItem :label="t('investments.editInstrument.marketLabel')" required>
            <AppSelect
              v-model:value="market"
              :options="marketOptions"
              :disabled="submitting"
              style="width: 200px"
              data-testid="edit-instrument-market"
            />
          </NFormItem>
        </NSpace>
      </NForm>
      <NText v-if="error" type="error" data-testid="edit-instrument-error">
        {{ error }}
      </NText>
      <NSpace justify="end" :size="12">
        <NButton data-testid="cancel-edit-instrument" :disabled="submitting" @click="close">
          {{ t("investments.editInstrument.cancel") }}
        </NButton>
        <NButton
          type="primary"
          data-testid="submit-edit-instrument"
          :loading="submitting"
          :disabled="!canSubmit"
          @click="submit"
        >
          {{ t("investments.editInstrument.submit") }}
        </NButton>
      </NSpace>
    </NSpace>
  </AppModal>
</template>
