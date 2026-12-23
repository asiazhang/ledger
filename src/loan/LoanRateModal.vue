<script setup lang="ts">
import { ref, watch } from "vue";
import { NButton, NForm, NFormItem, NInput, NSpace, NText, useMessage } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import { t } from "@ledger/i18n";
import { toastError } from "@ledger/loadable";
import { errorMessage } from "@ledger/utils/errors";
import { useLoansStore } from "@/loan/loans";
import { formatRatePercent } from "@/loan/loan-format";
import type { Loan } from "@ledger/types";

const props = defineProps<{
  show: boolean;
  loan: Loan | null;
  currentAnnualRateBps?: number;
}>();
const emit = defineEmits<{ "update:show": [value: boolean]; done: [] }>();

const message = useMessage();
const store = useLoansStore();
const effectiveDate = ref<string | null>(null);
const ratePercent = ref("");

watch(
  () => props.show,
  (visible) => {
    if (!visible) return;
    effectiveDate.value = null;
    ratePercent.value = "";
  },
);

async function submit(): Promise<void> {
  if (!props.loan) return;
  if (!effectiveDate.value) {
    message.warning(t("loans.validation.dateRequired"));
    return;
  }
  const parsed = Number(ratePercent.value);
  if (ratePercent.value.trim() === "" || Number.isNaN(parsed) || parsed < 0) {
    message.warning(t("loans.validation.rateInvalid"));
    return;
  }
  try {
    await store.addRateChange(props.loan.id, effectiveDate.value, Math.round(parsed * 100));
    message.success(t("loans.rateChange.msgDone"));
    emit("done");
    emit("update:show", false);
  } catch (e) {
    toastError(t("loans.rateChange.msgFailed", { msg: errorMessage(e) }));
  }
}
</script>

<template>
  <AppModal
    :show="show"
    preset="card"
    :title="t('loans.rateChange.title')"
    card-size="md"
    data-testid="loan-rate-modal"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <NForm label-placement="left" :show-feedback="false" size="small">
      <NSpace vertical :size="12">
        <NText v-if="currentAnnualRateBps !== undefined" depth="3">
          {{ t("loans.rateChange.currentRateHint") }}:
          {{ formatRatePercent(currentAnnualRateBps) }}
        </NText>
        <NFormItem :label="t('loans.rateChange.effectiveDate')">
          <AppDatePicker
            v-model:formatted-value="effectiveDate"
            type="date"
            value-format="yyyy-MM-dd"
            clearable
            style="width: 180px"
            data-testid="loan-rate-effective-date"
          />
        </NFormItem>
        <NFormItem :label="t('loans.rateChange.annualRate')">
          <NInput
            v-model:value="ratePercent"
            placeholder="3.00"
            style="width: 160px"
            data-testid="loan-rate-value"
          />
        </NFormItem>
        <NSpace justify="end">
          <NButton @click="emit('update:show', false)">{{ t("loans.actions.cancel") }}</NButton>
          <NButton type="primary" data-testid="loan-rate-submit" @click="submit">
            {{ t("loans.actions.confirm") }}
          </NButton>
        </NSpace>
      </NSpace>
    </NForm>
  </AppModal>
</template>
