<script setup lang="ts">
import { ref, watch } from "vue";
import { NButton, NForm, NFormItem, NInput, NSpace, NText, useMessage } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import { toastError } from "@ledger/loadable";
import { t } from "@ledger/i18n";
import { errorMessage } from "@ledger/utils/errors";
import { yuanToCents, centsToYuan } from "@ledger/money";
import { useSavingsGoalsStore } from "@/savings-goal/savingsGoals";
import type { SavingsGoal, SavingsGoalInput, SavingsGoalUpdateInput } from "@ledger/types";

const props = defineProps<{
  show: boolean;
  editing: SavingsGoal | null;
  prefill?: { name?: string; targetAmountCents?: number } | null;
}>();
const emit = defineEmits<{
  "update:show": [value: boolean];
  created: [payload: { id: string; name: string }];
}>();

const message = useMessage();
const savingsGoalsStore = useSavingsGoalsStore();

const name = ref("");
const targetYuan = ref("");
const deadline = ref<string | null>(null);
const plannedMonthlyYuan = ref("");

watch(
  () => [props.show, props.editing, props.prefill] as const,
  () => {
    if (!props.show) return;
    const p = props.editing;
    name.value = p?.name ?? props.prefill?.name ?? "";
    targetYuan.value = p
      ? String(centsToYuan(p.target_amount_cents))
      : props.prefill?.targetAmountCents != null
        ? String(centsToYuan(props.prefill.targetAmountCents))
        : "";
    deadline.value = p?.deadline ?? null;
    plannedMonthlyYuan.value =
      p?.planned_monthly_cents == null ? "" : String(centsToYuan(p.planned_monthly_cents));
  },
  { immediate: true },
);

function close() {
  emit("update:show", false);
}

async function save() {
  if (!name.value.trim()) {
    message.warning(t("savingsGoals.form.msg.nameRequired"));
    return;
  }
  const targetCents = yuanToCents(targetYuan.value);
  if (targetCents === null || targetCents <= 0) {
    message.warning(t("savingsGoals.form.msg.targetInvalid"));
    return;
  }
  let plannedCents: number | null = null;
  if (plannedMonthlyYuan.value.trim() !== "") {
    plannedCents = yuanToCents(plannedMonthlyYuan.value);
    if (plannedCents === null || plannedCents <= 0) {
      message.warning(t("savingsGoals.form.msg.plannedInvalid"));
      return;
    }
  }

  const trimmedName = name.value.trim();
  const normalizedDeadline = deadline.value || null;
  if (props.editing) {
    try {
      const input: SavingsGoalUpdateInput = {
        name: trimmedName,
        target_amount_cents: targetCents,
        deadline: normalizedDeadline,
        planned_monthly_cents: plannedCents,
        account_ids: props.editing.account_ids,
      };
      await savingsGoalsStore.update(props.editing.id, input);
      message.success(t("savingsGoals.msg.updated"));
      close();
    } catch (e) {
      message.error(errorMessage(e));
    }
    return;
  }

  let createdId: string;
  try {
    const input: SavingsGoalInput = {
      name: trimmedName,
      target_amount_cents: targetCents,
      deadline: normalizedDeadline,
    };
    createdId = await savingsGoalsStore.create(input);
  } catch (e) {
    message.error(errorMessage(e));
    return;
  }

  if (plannedCents !== null) {
    try {
      await savingsGoalsStore.update(createdId, {
        name: trimmedName,
        target_amount_cents: targetCents,
        deadline: normalizedDeadline,
        planned_monthly_cents: plannedCents,
        account_ids: [],
      });
      message.success(t("savingsGoals.msg.created"));
    } catch (e) {
      toastError(
        t("savingsGoals.nextSteps.plannedSaveFailed", {
          name: trimmedName,
          error: errorMessage(e),
        }),
      );
    }
  } else {
    message.success(t("savingsGoals.msg.created"));
  }
  emit("created", { id: createdId, name: trimmedName });
  close();
}

defineExpose({ save });
</script>

<template>
  <AppModal
    :show="show"
    preset="card"
    :title="editing ? t('savingsGoals.form.titleEdit') : t('savingsGoals.form.title')"
    card-size="md"
    data-testid="savings-goal-form-modal"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <NForm label-placement="left" :show-feedback="false" size="small">
      <!-- 行距由 NSpace 12 统一提供（对话框排版规范，ADR-0079 决策 4） -->
      <NSpace vertical :size="12">
        <NText depth="3" style="font-size: 12px" data-testid="savings-goal-intro">
          {{ editing ? t("savingsGoals.form.introEdit") : t("savingsGoals.form.introCreate") }}
        </NText>
        <NFormItem :label="t('savingsGoals.form.label.name')">
          <NInput
            v-model:value="name"
            :placeholder="t('savingsGoals.form.placeholder.name')"
            data-testid="savings-goal-name"
          />
        </NFormItem>
        <NFormItem :label="t('savingsGoals.form.label.target')">
          <NInput
            v-model:value="targetYuan"
            :placeholder="t('savingsGoals.form.placeholder.target')"
            style="width: 160px"
            data-testid="savings-goal-amount"
          />
        </NFormItem>
        <NFormItem :label="t('savingsGoals.form.label.deadline')">
          <AppDatePicker
            v-model:formatted-value="deadline"
            type="date"
            value-format="yyyy-MM-dd"
            clearable
            :placeholder="t('savingsGoals.form.placeholder.deadline')"
            style="width: 160px"
            data-testid="savings-goal-deadline"
          />
        </NFormItem>
        <NFormItem :label="t('savingsGoals.form.label.plannedMonthly')">
          <NInput
            v-model:value="plannedMonthlyYuan"
            :placeholder="t('savingsGoals.form.placeholder.plannedMonthly')"
            style="width: 160px"
            data-testid="savings-goal-planned-monthly"
          />
        </NFormItem>

        <NSpace justify="end">
          <NButton @click="close">{{ t("savingsGoals.form.cancel") }}</NButton>
          <NButton type="primary" data-testid="savings-goal-save" @click="save">
            {{ t("savingsGoals.form.save") }}
          </NButton>
        </NSpace>
      </NSpace>
    </NForm>
  </AppModal>
</template>
