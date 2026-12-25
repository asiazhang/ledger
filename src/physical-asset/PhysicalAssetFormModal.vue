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
import AppPopconfirm from "@ledger/ui-kit/AppPopconfirm.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import { useWindowTier } from "@ledger/window-tier";
import { t } from "@ledger/i18n";
import { errorMessage } from "@ledger/utils/errors";
import { yuanToCents, centsToYuan } from "@ledger/money";
import { useFormShared } from "@/composables/useFormShared";
import { useConfirmDiscard } from "@/composables/useConfirmDiscard";
import { useAppStore } from "@/stores/app";
import { usePhysicalAssetsStore } from "@/physical-asset/physicalAssets";
import { formHint } from "./PhysicalAssetFormModal.css";
import type { PhysicalAsset, PhysicalAssetInput, PhysicalAssetUpdateInput } from "@ledger/types";

const props = defineProps<{
  show: boolean;
  editing: PhysicalAsset | null;
}>();
const emit = defineEmits<{ "update:show": [value: boolean] }>();

const message = useMessage();
const confirmDiscard = useConfirmDiscard();
const app = useAppStore();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");
const physicalAssetsStore = usePhysicalAssetsStore();
const { reference, currencyOptions } = useFormShared();

const name = ref("");
const valuationYuan = ref("");
const valuationCurrency = ref<string | null>(null);
const purchaseDate = ref<string | null>(null);
const purchaseYuan = ref("");
const purchaseCurrency = ref<string | null>(null);
const submitting = ref(false);
const initialSnapshot = ref("");

function currentSnapshot(): string {
  return JSON.stringify({
    name: name.value,
    valuationYuan: valuationYuan.value,
    valuationCurrency: valuationCurrency.value,
    purchaseDate: purchaseDate.value,
    purchaseYuan: purchaseYuan.value,
    purchaseCurrency: purchaseCurrency.value,
  });
}

const isDirty = computed(
  () => props.show && !submitting.value && currentSnapshot() !== initialSnapshot.value,
);

const nameInputRef = ref<InputInst | null>(null);
const valuationInputRef = ref<InputInst | null>(null);
const purchaseInputRef = ref<InputInst | null>(null);

const nameError = ref<string | null>(null);
const valuationError = ref<string | null>(null);
const purchaseError = ref<string | null>(null);

const valuationFilled = computed(() => valuationYuan.value.trim() !== "");
const purchaseFilled = computed(() => purchaseYuan.value.trim() !== "");
const clearingPurchasePrice = computed(
  () => props.editing?.purchase_price_cents != null && !purchaseFilled.value,
);

function clearErrors() {
  nameError.value = null;
  valuationError.value = null;
  purchaseError.value = null;
}

watch(name, () => {
  nameError.value = null;
});
watch([valuationYuan, valuationCurrency], () => {
  valuationError.value = null;
});
watch([purchaseYuan, purchaseCurrency], () => {
  purchaseError.value = null;
});

watch(
  () => [props.show, props.editing] as const,
  () => {
    if (!props.show) return;
    clearErrors();
    const p = props.editing;
    name.value = p?.name ?? "";
    valuationYuan.value = "";
    valuationCurrency.value = app.defaultCurrency;
    purchaseDate.value = p?.purchase_date ?? null;
    const purchaseCur = reference.getCurrency(p?.purchase_currency_code ?? app.defaultCurrency);
    purchaseYuan.value =
      p?.purchase_price_cents != null
        ? String(centsToYuan(p.purchase_price_cents, purchaseCur))
        : "";
    purchaseCurrency.value = p?.purchase_currency_code ?? app.defaultCurrency;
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

function onEnterSubmit() {
  if (clearingPurchasePrice.value) return;
  void save();
}

async function save() {
  if (submitting.value) return;
  clearErrors();
  if (!name.value.trim()) {
    const msg = t("physicalAssets.form.msg.nameRequired");
    nameError.value = msg;
    message.warning(msg);
    nameInputRef.value?.focus();
    return;
  }
  let purchaseCents: number | null = null;
  if (purchaseFilled.value) {
    const purchaseCur = purchaseCurrency.value
      ? reference.getCurrency(purchaseCurrency.value)
      : undefined;
    const cents = yuanToCents(purchaseYuan.value, purchaseCur);
    if (cents === null || cents <= 0) {
      const msg = t("physicalAssets.form.msg.purchaseInvalid");
      purchaseError.value = msg;
      message.warning(msg);
      purchaseInputRef.value?.focus();
      return;
    }
    if (!purchaseCurrency.value) {
      const msg = t("physicalAssets.form.msg.purchaseCurrencyRequired");
      purchaseError.value = msg;
      message.warning(msg);
      return;
    }
    purchaseCents = cents;
  }

  let createInput: PhysicalAssetInput | null = null;
  if (!props.editing) {
    if (!valuationFilled.value) {
      const msg = t("physicalAssets.form.msg.valuationRequired");
      valuationError.value = msg;
      message.warning(msg);
      valuationInputRef.value?.focus();
      return;
    }
    const valuationCur = valuationCurrency.value
      ? reference.getCurrency(valuationCurrency.value)
      : undefined;
    const valuationCents = yuanToCents(valuationYuan.value, valuationCur);
    if (valuationCents === null || valuationCents <= 0) {
      const msg = t("physicalAssets.form.msg.valuationInvalid");
      valuationError.value = msg;
      message.warning(msg);
      valuationInputRef.value?.focus();
      return;
    }
    if (!valuationCurrency.value) {
      const msg = t("physicalAssets.form.msg.valuationCurrencyRequired");
      valuationError.value = msg;
      message.warning(msg);
      return;
    }
    createInput = {
      name: name.value.trim(),
      purchase_date: purchaseDate.value || null,
      purchase_price_cents: purchaseCents,
      purchase_currency_code: purchaseCents !== null ? purchaseCurrency.value : null,
      initial_valuation_cents: valuationCents,
      initial_valuation_currency_code: valuationCurrency.value,
      initial_valuation_date: null,
    };
  }

  submitting.value = true;
  try {
    if (props.editing) {
      const input: PhysicalAssetUpdateInput = {
        name: name.value.trim(),
        purchase_date: purchaseDate.value || null,
        purchase_price_cents: purchaseCents,
        purchase_currency_code: purchaseCents !== null ? purchaseCurrency.value : null,
      };
      await physicalAssetsStore.update(props.editing.id, input);
      message.success(t("physicalAssets.msg.updated"));
    } else if (createInput) {
      await physicalAssetsStore.create(createInput);
      message.success(t("physicalAssets.msg.created"));
    }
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
    :title="editing ? t('physicalAssets.form.titleEdit') : t('physicalAssets.form.title')"
    card-size="md"
    :is-dirty="isDirty"
    :on-confirm-discard="confirmDiscard"
    data-testid="physical-asset-form-modal"
    @update:show="onUpdateShow"
  >
    <NForm
      label-placement="left"
      :label-width="isMobileTier ? undefined : 'auto'"
      :show-feedback="false"
      size="small"
    >
      <!-- 行距由 NSpace 12 统一提供（对话框排版规范，issue #699）：NFormItem 默认零行距 -->
      <NSpace vertical :size="12">
        <NFormItem
          :label="t('physicalAssets.form.label.name')"
          required
          :validation-status="nameError ? 'error' : undefined"
          :feedback="nameError || undefined"
          :show-feedback="Boolean(nameError)"
        >
          <NInput
            ref="nameInputRef"
            v-model:value="name"
            :placeholder="t('physicalAssets.form.placeholder.name')"
            data-testid="physical-asset-name"
            @keyup.enter="onEnterSubmit"
          />
        </NFormItem>
        <!-- 编辑模式无估值字段：估值只能经「更新估值」变更（历史只追加，T2） -->
        <NFormItem
          v-if="!editing"
          :label="t('physicalAssets.form.label.valuation')"
          required
          :validation-status="valuationError ? 'error' : undefined"
          :feedback="valuationError || undefined"
          :show-feedback="Boolean(valuationError)"
        >
          <NSpace :size="8" align="center" :wrap="isMobileTier">
            <NInput
              ref="valuationInputRef"
              v-model:value="valuationYuan"
              :input-props="{ inputmode: 'decimal' }"
              :placeholder="t('physicalAssets.form.placeholder.valuation')"
              style="width: 160px"
              data-testid="physical-asset-valuation"
              @keyup.enter="onEnterSubmit"
            />
            <AppSelect
              v-model:value="valuationCurrency"
              :options="currencyOptions"
              :placeholder="t('physicalAssets.form.placeholder.currency')"
              style="width: 120px"
              data-testid="physical-asset-valuation-currency"
            />
          </NSpace>
        </NFormItem>
        <NText v-if="!editing" depth="3" :class="['form-hint', formHint]">{{
          t("physicalAssets.form.valuationHint")
        }}</NText>
        <NFormItem :label="t('physicalAssets.form.label.purchaseDate')">
          <AppDatePicker
            v-model:formatted-value="purchaseDate"
            type="date"
            value-format="yyyy-MM-dd"
            clearable
            :placeholder="t('physicalAssets.form.placeholder.purchaseDate')"
            style="width: 160px"
            data-testid="physical-asset-purchase-date"
          />
        </NFormItem>
        <NFormItem
          :label="t('physicalAssets.form.label.purchasePrice')"
          :validation-status="purchaseError ? 'error' : undefined"
          :feedback="purchaseError || undefined"
          :show-feedback="Boolean(purchaseError)"
        >
          <NSpace :size="8" align="center" :wrap="isMobileTier">
            <NInput
              ref="purchaseInputRef"
              v-model:value="purchaseYuan"
              :input-props="{ inputmode: 'decimal' }"
              :placeholder="t('physicalAssets.form.placeholder.purchasePrice')"
              style="width: 160px"
              data-testid="physical-asset-purchase-price"
              @keyup.enter="onEnterSubmit"
            />
            <AppSelect
              v-model:value="purchaseCurrency"
              :options="currencyOptions"
              :disabled="!purchaseFilled"
              :placeholder="t('physicalAssets.form.placeholder.currency')"
              style="width: 120px"
              data-testid="physical-asset-purchase-currency"
            />
          </NSpace>
        </NFormItem>
        <NText depth="3" :class="['form-hint', formHint]">{{
          t("physicalAssets.form.purchaseHint")
        }}</NText>

        <NSpace justify="end">
          <NButton :disabled="submitting" @click="close">{{
            t("physicalAssets.form.cancel")
          }}</NButton>
          <AppPopconfirm
            v-if="clearingPurchasePrice"
            :positive-text="t('physicalAssets.form.msg.clearPurchaseConfirmPositive')"
            @positive-click="save"
          >
            <template #default>{{ t("physicalAssets.form.msg.clearPurchaseConfirm") }}</template>
            <template #trigger>
              <NButton
                type="primary"
                :loading="submitting"
                :disabled="submitting"
                data-testid="physical-asset-save"
              >
                {{ t("physicalAssets.form.save") }}
              </NButton>
            </template>
          </AppPopconfirm>
          <NButton
            v-else
            type="primary"
            :loading="submitting"
            :disabled="submitting"
            data-testid="physical-asset-save"
            @click="save"
          >
            {{ t("physicalAssets.form.save") }}
          </NButton>
        </NSpace>
      </NSpace>
    </NForm>
  </AppModal>
</template>
