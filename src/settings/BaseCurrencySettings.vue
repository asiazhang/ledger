<script setup lang="ts">
import { onMounted, ref } from "vue";
import { NCard, NSpace, NText, useMessage } from "naive-ui";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import AppDangerConfirmModal from "@ledger/ui-kit/AppDangerConfirmModal.vue";
import { api } from "@ledger/api";
import { errorMessage } from "@ledger/utils/errors";
import { useReferenceStore } from "@/stores/reference";
import { t } from "@ledger/i18n";

const reference = useReferenceStore();
const message = useMessage();

const baseCurrency = ref<string>("");
const loading = ref(true);
const saving = ref(false);
const confirmShow = ref(false);
const pendingCode = ref<string | null>(null);

onMounted(async () => {
  try {
    baseCurrency.value = (await api.getBaseCurrency()).code;
  } catch (e) {
    message.error(t("settings.appearance.baseCurrencyLoadFailed", { msg: errorMessage(e) }));
  } finally {
    loading.value = false;
  }
});

function requestSetBaseCurrency(code: string) {
  if (code === baseCurrency.value) return;
  pendingCode.value = code;
  confirmShow.value = true;
}

function cancelSetBaseCurrency() {
  confirmShow.value = false;
  pendingCode.value = null;
}

async function confirmSetBaseCurrency() {
  const code = pendingCode.value;
  if (!code) return;
  saving.value = true;
  try {
    baseCurrency.value = (await api.setBaseCurrency(code)).code;
    confirmShow.value = false;
    pendingCode.value = null;
  } catch (e) {
    message.error(t("settings.appearance.baseCurrencySaveFailed", { msg: errorMessage(e) }));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <NCard :title="t('settings.appearance.baseCurrency')" size="small">
    <NSpace vertical :size="8">
      <AppSelect
        :value="baseCurrency"
        :options="
          reference.currencies.map((c) => ({ label: `${c.code} - ${c.name}`, value: c.code }))
        "
        :loading="loading"
        :disabled="loading || saving || baseCurrency === ''"
        data-testid="base-currency-select"
        @update:value="(val: string) => requestSetBaseCurrency(val)"
        style="max-width: 280px"
      />
      <NText depth="3" style="font-size: 12px">
        {{ t("settings.appearance.baseCurrencyHint") }}
      </NText>
    </NSpace>
    <AppDangerConfirmModal
      level="warning"
      v-model:show="confirmShow"
      :title="t('settings.appearance.baseCurrencyConfirmTitle')"
      :lead="
        t('settings.appearance.baseCurrencySwitchLead', {
          from: baseCurrency,
          to: pendingCode ?? '',
        })
      "
      :strong-warning="t('settings.appearance.baseCurrencySwitchStrong')"
      :detail="t('settings.appearance.baseCurrencySwitchDetail')"
      :confirm-text="t('settings.appearance.baseCurrencySwitchOk')"
      :cancel-text="t('settings.appearance.baseCurrencySwitchCancel')"
      :submitting="saving"
      :on-confirm="confirmSetBaseCurrency"
      :on-cancel="cancelSetBaseCurrency"
    />
  </NCard>
</template>
