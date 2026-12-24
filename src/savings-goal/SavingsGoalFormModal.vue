<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { NButton, NForm, NFormItem, NInput, NSpace, NText, useMessage } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import { t } from "@ledger/i18n";
import { errorMessage } from "@ledger/utils/errors";
import { yuanToCents, centsToYuan } from "@ledger/money";
import { useSavingsGoalsStore } from "@/savings-goal/savingsGoals";
import { useReferenceStore } from "@/stores/reference";
import type { SavingsGoal } from "@ledger/types";

const ALLOWED_ACCOUNT_TYPES = new Set(["cash", "bank", "ewallet", "investment", "other"]);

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
const reference = useReferenceStore();

const name = ref("");
const targetYuan = ref("");
const deadline = ref<string | null>(null);
const plannedMonthlyYuan = ref("");
const selectedAccountIds = ref<string[]>([]);
const saving = ref(false);

const candidateAccounts = computed(() =>
  reference.accounts.filter(
    (a) => ALLOWED_ACCOUNT_TYPES.has(a.type) && !a.is_archived && !a.is_hidden && !a.is_deleted,
  ),
);

const staleBoundAccountIds = computed(() => {
  const candidateIds = new Set(candidateAccounts.value.map((a) => a.id));
  return (props.editing?.account_ids ?? []).filter((id) => !candidateIds.has(id));
});

const accountOptions = computed(() => {
  const candidateOptions = candidateAccounts.value.map((a) => {
    const occupier = savingsGoalsStore.activeGoalByAccountId.get(a.id);
    const occupiedByOther = occupier != null && occupier.id !== props.editing?.id;
    return {
      label: occupiedByOther
        ? `${a.name}（${t("savingsGoals.form.accountsOccupied", { name: occupier.name })}）`
        : a.name,
      value: a.id,
      disabled: occupiedByOther,
    };
  });
  const staleOptions = staleBoundAccountIds.value.map((id) => ({
    label: `${reference.accountMap.get(id)?.name ?? id}（${t("savingsGoals.form.accountsUnavailable")}）`,
    value: id,
    disabled: false,
  }));
  return [...candidateOptions, ...staleOptions];
});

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
    selectedAccountIds.value = [...(p?.account_ids ?? [])];
  },
  { immediate: true },
);

function close() {
  if (saving.value) return;
  emit("update:show", false);
}

async function save() {
  if (saving.value) return;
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

  if (
    props.editing &&
    selectedAccountIds.value.some((id) => staleBoundAccountIds.value.includes(id))
  ) {
    message.warning(t("savingsGoals.form.msg.unavailableSelected"));
    return;
  }

  const trimmedName = name.value.trim();
  const normalizedDeadline = deadline.value || null;
  const accountIds = [...selectedAccountIds.value];
  saving.value = true;
  try {
    if (props.editing) {
      await savingsGoalsStore.update(props.editing.id, {
        name: trimmedName,
        target_amount_cents: targetCents,
        deadline: normalizedDeadline,
        planned_monthly_cents: plannedCents,
        account_ids: accountIds,
      });
      message.success(t("savingsGoals.msg.updated"));
      emit("update:show", false);
      return;
    }

    const createdId = await savingsGoalsStore.create({
      name: trimmedName,
      target_amount_cents: targetCents,
      deadline: normalizedDeadline,
      planned_monthly_cents: plannedCents,
      account_ids: accountIds,
    });
    emit("created", { id: createdId, name: trimmedName });
    message.success(t("savingsGoals.msg.created"));
    emit("update:show", false);
  } catch (e) {
    message.error(errorMessage(e));
  } finally {
    saving.value = false;
  }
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
        <NFormItem :label="t('savingsGoals.form.label.accounts')">
          <AppSelect
            v-model:value="selectedAccountIds"
            multiple
            filterable
            clearable
            :options="accountOptions"
            :placeholder="t('savingsGoals.form.placeholder.accounts')"
            style="width: 100%"
            data-testid="savings-goal-accounts"
          />
        </NFormItem>
        <NFormItem :label="t('savingsGoals.form.label.plannedMonthly')">
          <NSpace vertical :size="4">
            <NInput
              v-model:value="plannedMonthlyYuan"
              :placeholder="t('savingsGoals.form.placeholder.plannedMonthly')"
              style="width: 160px"
              data-testid="savings-goal-planned-monthly"
            />
            <NText depth="3" style="font-size: 12px" data-testid="savings-goal-planned-hint">
              {{ t("savingsGoals.form.plannedMonthlyHint") }}
            </NText>
          </NSpace>
        </NFormItem>

        <NSpace justify="end">
          <NButton :disabled="saving" @click="close">{{ t("savingsGoals.form.cancel") }}</NButton>
          <NButton
            type="primary"
            :loading="saving"
            :disabled="saving"
            data-testid="savings-goal-save"
            @click="save"
          >
            {{ t("savingsGoals.form.save") }}
          </NButton>
        </NSpace>
      </NSpace>
    </NForm>
  </AppModal>
</template>
