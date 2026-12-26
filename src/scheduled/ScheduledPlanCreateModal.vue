<script setup lang="ts">
import { computed, watch } from "vue";
import {
  NButton,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NSpace,
  NText,
  useMessage,
} from "naive-ui";
import { t } from "@ledger/i18n";
import { useModalIntent } from "@ledger/modal-intent";
import { useWindowTier } from "@ledger/window-tier";
import { scheduledRecurrenceUnitOptions } from "@ledger/scheduled-plan-list";
import type { ScheduledKind, ScheduledTransactionWithExt } from "@ledger/types";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import AppTreeSelect from "@ledger/ui-kit/AppTreeSelect.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import {
  useScheduledPlanForm,
  type ScheduledPlanForm,
  type ScheduledPlanSubmitSpec,
} from "@/scheduled/useScheduledPlanForm";

interface ScheduledPlanCreateIntent {
  type: "create";
  duplicate?: boolean;
}

const props = withDefaults(
  defineProps<{
    kind: ScheduledKind;
    title: string;
    submitLabel: string;
    testIdPrefix: string;
    notePlaceholder: string;
    accountLabel?: string;
    accountPlaceholder?: string;
    accountErrorText?: string;
    accountTestId?: string;
    currencyTestId?: string;
    recurrenceTestId?: string;
    showCategoryAndMerchant?: boolean;
    customAmount?: boolean;
    resolveSubmitSpec?: (form: ScheduledPlanForm) => ScheduledPlanSubmitSpec | null;
    onPrefill?: (plan: ScheduledTransactionWithExt, form: ScheduledPlanForm) => void;
    onReset?: () => void;
  }>(),
  {
    accountLabel: undefined,
    accountPlaceholder: undefined,
    accountErrorText: undefined,
    accountTestId: undefined,
    currencyTestId: undefined,
    recurrenceTestId: undefined,
    showCategoryAndMerchant: true,
    customAmount: false,
    resolveSubmitSpec: undefined,
    onPrefill: undefined,
    onReset: undefined,
  },
);

const emit = defineEmits<{
  (e: "created"): void;
  (e: "accountChange", accountId: string | null): void;
}>();

const message = useMessage();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const {
  intent: createIntent,
  open: openCreateIntent,
  close: closeCreateIntent,
} = useModalIntent<ScheduledPlanCreateIntent>();

const form = useScheduledPlanForm({
  onSubmitted: () => {
    closeCreate();
    emit("created");
  },
});

watch(
  () => form.draft.accountId.value,
  (id) => emit("accountChange", id),
);

const recurrenceOptions = computed(scheduledRecurrenceUnitOptions);

const resolvedAccountLabel = computed(() => props.accountLabel ?? t("scheduled.form.account"));
const resolvedAccountPlaceholder = computed(
  () => props.accountPlaceholder ?? t("scheduled.form.accountPlaceholder"),
);
const resolvedAccountErrorText = computed(
  () => props.accountErrorText ?? t("scheduled.form.selectAccount"),
);
const resolvedAccountTestId = computed(
  () => props.accountTestId ?? `${props.testIdPrefix}-account`,
);

function resetDraft() {
  form.reset();
  props.onReset?.();
}

function openCreate() {
  resetDraft();
  openCreateIntent({ type: "create" });
}

function openDuplicate(plan: ScheduledTransactionWithExt) {
  form.prefillFromPlan(plan);
  props.onPrefill?.(plan, form);
  openCreateIntent({ type: "create", duplicate: true });
}

function closeCreate() {
  closeCreateIntent();
  resetDraft();
}

async function submit() {
  if (form.submitting.value) return;
  form.amount.resolveInput();
  form.validation.markSaveAttempted();
  if (form.validation.hasFieldError.value) return;

  if (props.resolveSubmitSpec) {
    const spec = props.resolveSubmitSpec(form);
    if (!spec) return;
    await form.submitCreate(spec);
    return;
  }

  const cents = form.amount.cents.value;
  if (cents === null || cents <= 0) {
    message.warning(t("scheduled.form.amountPositive"));
    return;
  }
  await form.submitCreate({ kind: props.kind, amountCents: cents });
}

defineExpose({ openCreate, openDuplicate });
</script>

<template>
  <AppModal
    :show="createIntent !== null"
    :title="title"
    preset="card"
    display-directive="if"
    card-size="md"
    @update:show="(v: boolean) => (v ? undefined : closeCreate())"
  >
    <NForm :label-placement="isMobileTier ? 'top' : 'left'" :show-feedback="false" size="small">
      <NSpace vertical :size="12">
        <slot name="before-note" :form="form" :is-mobile-tier="isMobileTier" />
        <NFormItem :label="t('scheduled.form.note')">
          <NInput
            v-model:value="form.draft.note.value"
            :data-testid="`${testIdPrefix}-note`"
            :placeholder="notePlaceholder"
            :style="isMobileTier ? { width: '100%' } : { width: '280px' }"
          />
        </NFormItem>
        <span v-if="createIntent?.duplicate" :data-testid="`${testIdPrefix}-duplicate-hint`">
          <NText depth="3" style="font-size: 12px">
            {{ t("scheduled.form.duplicateNoteHint") }}
          </NText>
        </span>
        <NFormItem
          :label="resolvedAccountLabel"
          required
          :validation-status="form.validation.accountError.value ? 'error' : undefined"
          :feedback="form.validation.accountError.value ? resolvedAccountErrorText : undefined"
          :show-feedback="form.validation.accountError.value"
        >
          <PinyinSelect
            v-model:value="form.draft.accountId.value"
            :options="form.options.accountOptions.value"
            :status="form.validation.accountError.value ? 'error' : undefined"
            :placeholder="resolvedAccountPlaceholder"
            :style="isMobileTier ? { width: '100%' } : { width: '200px' }"
            :data-testid="resolvedAccountTestId"
          />
        </NFormItem>
        <slot name="after-account" :form="form" :is-mobile-tier="isMobileTier" />
        <NFormItem v-if="showCategoryAndMerchant" :label="t('scheduled.form.category')">
          <AppTreeSelect
            v-model:value="form.draft.categoryId.value"
            :options="form.options.categoryTreeOptions.value"
            :placeholder="t('scheduled.form.categoryPlaceholder')"
            filterable
            clearable
            :consistent-menu-width="false"
            :style="isMobileTier ? { width: '100%' } : { width: '220px' }"
          />
        </NFormItem>
        <NFormItem v-if="showCategoryAndMerchant" :label="t('scheduled.form.merchant')">
          <PinyinSelect
            v-model:value="form.draft.merchantRef.value"
            :options="form.options.merchantOptions.value"
            tag
            clearable
            :placeholder="t('scheduled.form.merchantPlaceholder')"
            :style="isMobileTier ? { width: '100%' } : { width: '220px' }"
            :data-testid="`${testIdPrefix}-merchant`"
          />
        </NFormItem>
        <NFormItem v-if="!customAmount" :label="t('scheduled.form.amount')" required>
          <NInput
            v-model:value="form.amount.text.value"
            :status="form.amount.status.value"
            :data-testid="`${testIdPrefix}-amount`"
            :placeholder="t('scheduled.form.amountPerPeriodPlaceholder')"
            :style="isMobileTier ? { width: '100%' } : { width: '160px' }"
            @blur="form.amount.markBlurred"
          />
          <AppSelect
            :value="form.draft.currencyCode.value"
            :disabled="true"
            :options="form.options.currencyOptions.value"
            :data-testid="currencyTestId"
            :style="isMobileTier ? { width: '100%' } : { width: '130px', marginLeft: '8px' }"
          />
        </NFormItem>
        <NFormItem :label="t('scheduled.form.recurrence')">
          <NSpace :size="8" align="center" :wrap="false">
            <span>{{ t("scheduled.form.every") }}</span>
            <NInputNumber
              v-model:value="form.draft.recurrenceInterval.value"
              :min="1"
              :precision="0"
              style="width: 90px"
            />
            <AppSelect
              v-model:value="form.draft.recurrenceType.value"
              :options="recurrenceOptions"
              :data-testid="recurrenceTestId"
              style="width: 100px"
            />
          </NSpace>
        </NFormItem>
        <NText
          depth="3"
          style="font-size: 12px"
          :data-testid="`${testIdPrefix}-recurrence-example`"
        >
          {{ form.draft.recurrenceExample.value }}
        </NText>
        <slot name="after-recurrence" :form="form" :is-mobile-tier="isMobileTier" />
        <NFormItem :label="t('scheduled.form.startDate')">
          <AppDatePicker
            v-model:formatted-value="form.draft.startDate.value"
            type="date"
            value-format="yyyy-MM-dd"
            :style="isMobileTier ? { width: '100%' } : { width: '200px' }"
          />
        </NFormItem>
        <NSpace justify="end">
          <NButton
            :data-testid="`${testIdPrefix}-create-cancel`"
            :disabled="form.submitting.value"
            @click="closeCreate"
          >
            {{ t("scheduled.form.cancel") }}
          </NButton>
          <NButton
            type="primary"
            :data-testid="`${testIdPrefix}-create`"
            :loading="form.submitting.value"
            :disabled="form.submitting.value"
            @click="submit"
          >
            {{ submitLabel }}
          </NButton>
        </NSpace>
      </NSpace>
    </NForm>
  </AppModal>
</template>
