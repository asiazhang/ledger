<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  NButton,
  NForm,
  NFormItem,
  NInput,
  NSpace,
  NText,
  useMessage,
  type InputInst,
} from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import { useWindowTier } from "@ledger/window-tier";
import { t } from "@ledger/i18n";
import { toLocalDateISO, todayStr } from "@ledger/utils/date";
import { errorMessage } from "@ledger/utils/errors";
import { formatAmount, yuanToCents } from "@ledger/money";
import { useFormShared } from "@/composables/useFormShared";
import { useConfirmDiscard } from "@/composables/useConfirmDiscard";
import { useAppStore } from "@/stores/app";
import { usePhysicalAssetsStore } from "@/physical-asset/physicalAssets";
import type { PhysicalAsset, PhysicalAssetValuationInput } from "@ledger/types";

const props = defineProps<{
  show: boolean;
  asset: PhysicalAsset | null;
}>();
const emit = defineEmits<{ "update:show": [value: boolean] }>();

const message = useMessage();
const confirmDiscard = useConfirmDiscard();
const app = useAppStore();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");
const physicalAssetsStore = usePhysicalAssetsStore();
const { reference, currencyOptions } = useFormShared();

const amountYuan = ref("");
const currency = ref<string | null>(null);
const valuationDate = ref<string | null>(null);
const submitting = ref(false);
const initialSnapshot = ref("");

function currentSnapshot(): string {
  return JSON.stringify({
    amountYuan: amountYuan.value,
    currency: currency.value,
    valuationDate: valuationDate.value,
  });
}

const isDirty = computed(
  () => props.show && !submitting.value && currentSnapshot() !== initialSnapshot.value,
);

const amountInputRef = ref<InputInst | null>(null);
const amountError = ref<string | null>(null);

watch([amountYuan, currency], () => {
  amountError.value = null;
});

function isValuationDateDisabled(timestamp: number): boolean {
  const picked = toLocalDateISO(timestamp);
  if (picked > todayStr()) return true;
  const purchaseDate = props.asset?.purchase_date;
  return Boolean(purchaseDate && picked < purchaseDate);
}

const currentValuationText = computed(() => {
  const asset = props.asset;
  if (!asset) return "";
  const formatted = formatAmount(
    asset.current_valuation_cents,
    reference.getCurrency(asset.current_valuation_currency_code),
  );
  const withCode = `${formatted} (${asset.current_valuation_currency_code})`;
  return asset.current_valuation_date ? `${withCode} · ${asset.current_valuation_date}` : withCode;
});

watch(
  () => [props.show, props.asset] as const,
  () => {
    if (!props.show) return;
    amountError.value = null;
    amountYuan.value = "";
    currency.value = props.asset?.current_valuation_currency_code ?? app.defaultCurrency;
    valuationDate.value = null;
    initialSnapshot.value = currentSnapshot();
  },
  { immediate: true },
);

function close() {
  if (submitting.value) return;
  emit("update:show", false);
}

function onUpdateShow(v: boolean) {
  if (!v && submitting.value) return;
  emit("update:show", v);
}

async function save() {
  if (submitting.value) return;
  const asset = props.asset;
  if (!asset) return;
  amountError.value = null;
  const cur = currency.value ? reference.getCurrency(currency.value) : undefined;
  const cents = yuanToCents(amountYuan.value, cur);
  if (amountYuan.value.trim() === "" || cents === null) {
    const msg = t("physicalAssets.valuation.msg.amountRequired");
    amountError.value = msg;
    message.warning(msg);
    amountInputRef.value?.focus();
    return;
  }
  if (cents <= 0) {
    const msg = t("physicalAssets.valuation.msg.amountInvalid");
    amountError.value = msg;
    message.warning(msg);
    amountInputRef.value?.focus();
    return;
  }
  if (!currency.value) {
    const msg = t("physicalAssets.valuation.msg.currencyRequired");
    amountError.value = msg;
    message.warning(msg);
    return;
  }
  const input: PhysicalAssetValuationInput = {
    amount_cents: cents,
    currency_code: currency.value,
    valuation_date: valuationDate.value || null,
  };
  submitting.value = true;
  try {
    await physicalAssetsStore.updateValuation(asset.id, input);
    message.success(t("physicalAssets.msg.valuationUpdated"));
    submitting.value = false;
    close();
  } catch (e) {
    message.error(t("physicalAssets.msg.saveFailed", { msg: errorMessage(e) }));
  } finally {
    submitting.value = false;
  }
}

defineExpose({ save });
</script>

<template>
  <AppModal
    :show="show"
    preset="card"
    :title="t('physicalAssets.valuation.title')"
    card-size="sm"
    :is-dirty="isDirty"
    :on-confirm-discard="confirmDiscard"
    data-testid="physical-asset-valuation-modal"
    @update:show="onUpdateShow"
  >
    <NForm
      label-placement="left"
      :label-width="isMobileTier ? undefined : 'auto'"
      :show-feedback="false"
      size="small"
    >
      <!-- 行距节奏容器：NFormItem 默认零行距，表单项与按钮行同包（ADR-0079 决策 4 / issue #804） -->
      <NSpace vertical :size="12">
        <template v-if="asset">
          <NFormItem :label="t('physicalAssets.valuation.label.asset')">
            <NText strong data-testid="physical-asset-valuation-asset-name">{{ asset.name }}</NText>
          </NFormItem>
          <NFormItem :label="t('physicalAssets.valuation.label.currentValuation')">
            <NText data-testid="physical-asset-valuation-current">{{ currentValuationText }}</NText>
          </NFormItem>
        </template>
        <NFormItem
          :label="t('physicalAssets.valuation.label.amount')"
          required
          :validation-status="amountError ? 'error' : undefined"
          :feedback="amountError || undefined"
          :show-feedback="Boolean(amountError)"
        >
          <NSpace :size="8" align="center" :wrap="isMobileTier">
            <NInput
              ref="amountInputRef"
              v-model:value="amountYuan"
              :input-props="{ inputmode: 'decimal' }"
              :placeholder="t('physicalAssets.valuation.placeholder.amount')"
              style="width: 160px"
              data-testid="physical-asset-valuation-amount"
              @keyup.enter="save"
            />
            <AppSelect
              v-model:value="currency"
              :options="currencyOptions"
              :placeholder="t('physicalAssets.form.placeholder.currency')"
              style="width: 120px"
              data-testid="physical-asset-valuation-currency-select"
            />
          </NSpace>
        </NFormItem>
        <NFormItem :label="t('physicalAssets.valuation.label.date')">
          <AppDatePicker
            v-model:formatted-value="valuationDate"
            :is-date-disabled="isValuationDateDisabled"
            type="date"
            value-format="yyyy-MM-dd"
            clearable
            :placeholder="t('physicalAssets.valuation.placeholder.date')"
            style="width: 160px"
            data-testid="physical-asset-valuation-date"
          />
        </NFormItem>
        <!-- 辅助说明统一段落式（spec #630 / #635）：不再内联挤在日期表单项旁 -->
        <NText depth="3" class="form-hint">
          {{ t("physicalAssets.valuation.dateHint") }}
        </NText>

        <NSpace justify="end">
          <NButton :disabled="submitting" @click="close">{{
            t("physicalAssets.form.cancel")
          }}</NButton>
          <NButton
            type="primary"
            :loading="submitting"
            :disabled="submitting"
            data-testid="physical-asset-valuation-save"
            @click="save"
          >
            {{ t("physicalAssets.form.save") }}
          </NButton>
        </NSpace>
      </NSpace>
    </NForm>
  </AppModal>
</template>

<style scoped>
.form-hint {
  display: block;
  font-size: 12px;
  margin: 0;
}
</style>
