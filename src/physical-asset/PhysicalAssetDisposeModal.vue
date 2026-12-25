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
import { centsToYuan, formatAmount, yuanToCents } from "@ledger/money";
import { useFormShared } from "@/composables/useFormShared";
import { useConfirmDiscard } from "@/composables/useConfirmDiscard";
import { useAppStore } from "@/stores/app";
import { usePhysicalAssetsStore } from "@/physical-asset/physicalAssets";
import type { PhysicalAsset, PhysicalAssetDisposeInput } from "@ledger/types";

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

const disposalDate = ref<string | null>(null);
const priceYuan = ref("");
const currency = ref<string | null>(null);
const submitting = ref(false);
const initialSnapshot = ref("");

function currentSnapshot(): string {
  return JSON.stringify({
    disposalDate: disposalDate.value,
    priceYuan: priceYuan.value,
    currency: currency.value,
  });
}

const isDirty = computed(
  () => props.show && !submitting.value && currentSnapshot() !== initialSnapshot.value,
);

const priceInputRef = ref<InputInst | null>(null);
const dateError = ref<string | null>(null);
const priceError = ref<string | null>(null);

const isEditingDisposed = computed(() => props.asset?.status === "disposed");
const priceFilled = computed(() => priceYuan.value.trim() !== "");

watch(disposalDate, () => {
  dateError.value = null;
});
watch([priceYuan, currency], () => {
  priceError.value = null;
});

function isDisposalDateDisabled(timestamp: number): boolean {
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
    dateError.value = null;
    priceError.value = null;
    const asset = props.asset;
    const editingDisposed = asset?.status === "disposed";
    disposalDate.value = editingDisposed ? asset.disposal_date : todayStr();
    const disposalCur = reference.getCurrency(
      (editingDisposed ? asset.disposal_currency_code : null) ??
        asset?.current_valuation_currency_code ??
        app.defaultCurrency,
    );
    priceYuan.value =
      editingDisposed && asset.disposal_price_cents != null
        ? String(centsToYuan(asset.disposal_price_cents, disposalCur))
        : "";
    currency.value =
      (editingDisposed ? asset.disposal_currency_code : null) ??
      asset?.current_valuation_currency_code ??
      app.defaultCurrency;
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
  dateError.value = null;
  priceError.value = null;
  if (!disposalDate.value) {
    const msg = t("physicalAssets.dispose.msg.dateRequired");
    dateError.value = msg;
    message.warning(msg);
    return;
  }
  let priceCents: number | null = null;
  if (priceFilled.value) {
    const cur = currency.value ? reference.getCurrency(currency.value) : undefined;
    const cents = yuanToCents(priceYuan.value, cur);
    if (cents === null || cents < 0) {
      const msg = t("physicalAssets.dispose.msg.priceInvalid");
      priceError.value = msg;
      message.warning(msg);
      priceInputRef.value?.focus();
      return;
    }
    priceCents = cents;
    if (!currency.value) {
      const msg = t("physicalAssets.dispose.msg.currencyRequired");
      priceError.value = msg;
      message.warning(msg);
      return;
    }
  }
  const input: PhysicalAssetDisposeInput = {
    disposal_date: disposalDate.value,
    disposal_price_cents: priceCents,
    disposal_currency_code: priceCents !== null ? currency.value : null,
  };
  submitting.value = true;
  try {
    await physicalAssetsStore.dispose(asset.id, input);
    message.success(
      isEditingDisposed.value
        ? t("physicalAssets.msg.disposeUpdated")
        : t("physicalAssets.msg.disposed"),
    );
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
    :title="
      isEditingDisposed ? t('physicalAssets.dispose.titleInfo') : t('physicalAssets.dispose.title')
    "
    card-size="sm"
    :is-dirty="isDirty"
    :on-confirm-discard="confirmDiscard"
    data-testid="physical-asset-dispose-modal"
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
          <NFormItem :label="t('physicalAssets.dispose.label.asset')">
            <NText strong data-testid="physical-asset-dispose-asset-name">{{ asset.name }}</NText>
          </NFormItem>
          <NFormItem :label="t('physicalAssets.dispose.label.currentValuation')">
            <NText data-testid="physical-asset-dispose-current">{{ currentValuationText }}</NText>
          </NFormItem>
          <NFormItem :label="t('physicalAssets.dispose.label.purchaseDate')">
            <NText data-testid="physical-asset-dispose-purchase-date">{{
              asset.purchase_date ?? "—"
            }}</NText>
          </NFormItem>
        </template>
        <NFormItem
          :label="t('physicalAssets.dispose.label.date')"
          required
          :validation-status="dateError ? 'error' : undefined"
          :feedback="dateError || undefined"
          :show-feedback="Boolean(dateError)"
        >
          <AppDatePicker
            v-model:formatted-value="disposalDate"
            :is-date-disabled="isDisposalDateDisabled"
            type="date"
            value-format="yyyy-MM-dd"
            :placeholder="t('physicalAssets.dispose.placeholder.date')"
            style="width: 160px"
            data-testid="physical-asset-dispose-date"
          />
        </NFormItem>
        <NFormItem
          :label="t('physicalAssets.dispose.label.price')"
          :validation-status="priceError ? 'error' : undefined"
          :feedback="priceError || undefined"
          :show-feedback="Boolean(priceError)"
        >
          <NSpace :size="8" align="center" :wrap="isMobileTier">
            <NInput
              ref="priceInputRef"
              v-model:value="priceYuan"
              :input-props="{ inputmode: 'decimal' }"
              :placeholder="t('physicalAssets.dispose.placeholder.price')"
              style="width: 160px"
              data-testid="physical-asset-dispose-price"
              @keyup.enter="save"
            />
            <AppSelect
              v-model:value="currency"
              :options="currencyOptions"
              :disabled="!priceFilled"
              :placeholder="t('physicalAssets.form.placeholder.currency')"
              style="width: 120px"
              data-testid="physical-asset-dispose-currency-select"
            />
          </NSpace>
        </NFormItem>
        <!-- 辅助说明统一段落式（spec #630 / #635）：废除空 label 表单项 hack -->
        <NText depth="3" class="form-hint">
          {{ t("physicalAssets.dispose.dateHint") }}
        </NText>
        <NText depth="3" class="form-hint">
          {{ t("physicalAssets.dispose.zeroHint") }}
        </NText>

        <NSpace justify="end">
          <NButton :disabled="submitting" @click="close">{{
            t("physicalAssets.form.cancel")
          }}</NButton>
          <NButton
            type="primary"
            :loading="submitting"
            :disabled="submitting"
            data-testid="physical-asset-dispose-save"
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
