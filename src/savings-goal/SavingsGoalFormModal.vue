<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { NAlert, NButton, NForm, NFormItem, NInput, NSpace, NText, useMessage } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import { t } from "@ledger/i18n";
import { errorMessage } from "@ledger/utils/errors";
import { yuanToCents, centsToYuan } from "@ledger/money";
import { useFieldErrors } from "@ledger/field-errors";
import { judgeAmountText, judgeRequiredText } from "@ledger/utils/field-error";
import { useWindowTier } from "@ledger/window-tier";
import { useAppDialog } from "@/composables/useAppDialog";
import { useAppStore } from "@/stores/app";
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

const router = useRouter();
const message = useMessage();
const savingsGoalsStore = useSavingsGoalsStore();
const reference = useReferenceStore();
const app = useAppStore();
const dialog = useAppDialog();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");
const currencySymbol = computed(
  () => reference.getCurrency(app.defaultCurrency)?.symbol ?? app.defaultCurrency,
);

const name = ref("");
const targetYuan = ref("");
const deadline = ref<string | null>(null);
const plannedMonthlyYuan = ref("");
const selectedAccountIds = ref<string[]>([]);
const saving = ref(false);

const fieldErrors = useFieldErrors({
  name: {
    text: name,
    judge: (text) => judgeRequiredText(text),
  },
  target: {
    text: targetYuan,
    judge: (text) => {
      if (text.trim() === "") return { kind: "empty" };
      const judged = judgeAmountText(text);
      return judged.kind === "ok" && judged.yuan <= 0 ? { kind: "parse-error" } : judged;
    },
  },
  plannedMonthly: {
    text: plannedMonthlyYuan,
    judge: (text) => {
      if (text.trim() === "") return { kind: "ok", yuan: 0 };
      const judged = judgeAmountText(text);
      return judged.kind === "ok" && judged.yuan <= 0 ? { kind: "parse-error" } : judged;
    },
  },
});

const selectedStaleIds = computed(() =>
  selectedAccountIds.value.filter((id) => staleBoundAccountIds.value.includes(id)),
);

const staleNames = computed(() =>
  selectedStaleIds.value.map((id) => reference.accountMap.get(id)?.name ?? id).join("、"),
);

function removeStaleAccounts() {
  const stale = new Set(selectedStaleIds.value);
  selectedAccountIds.value = selectedAccountIds.value.filter((id) => !stale.has(id));
}

const formSnapshot = ref("");

function mainSnapshot(): string {
  return JSON.stringify([
    name.value,
    targetYuan.value,
    deadline.value,
    plannedMonthlyYuan.value,
    selectedAccountIds.value,
  ]);
}

const isDirty = computed(
  () => props.show && Boolean(formSnapshot.value) && mainSnapshot() !== formSnapshot.value,
);

function confirmDiscard(): Promise<boolean> {
  return new Promise((resolve) => {
    dialog.warning({
      title: t("common.systemBack.dirtyTitle"),
      content: t("common.systemBack.dirtyContent"),
      positiveText: t("common.systemBack.dirtyConfirm"),
      negativeText: t("common.systemBack.dirtyCancel"),
      maskClosable: false,
      onPositiveClick: () => resolve(true),
      onNegativeClick: () => resolve(false),
      onClose: () => resolve(false),
    });
  });
}

async function cancel() {
  if (saving.value) return;
  if (isDirty.value && !(await confirmDiscard())) return;
  close();
}

const candidateAccounts = computed(() =>
  reference.accounts.filter(
    (a) => ALLOWED_ACCOUNT_TYPES.has(a.type) && !a.is_archived && !a.is_hidden && !a.is_deleted,
  ),
);

const staleBoundAccountIds = computed(() => {
  const candidateIds = new Set(candidateAccounts.value.map((a) => a.id));
  return (props.editing?.account_ids ?? []).filter((id) => !candidateIds.has(id));
});

function accountOptionLabel(a: {
  name: string;
  type: string;
  currency_code?: string | null;
}): string {
  const meta = [t(`accounts.type.${a.type}`), a.currency_code || null].filter(Boolean).join(" · ");
  return meta ? `${a.name} · ${meta}` : a.name;
}

const accountOptions = computed(() => {
  const candidateOptions = candidateAccounts.value.map((a) => {
    const occupier = savingsGoalsStore.activeGoalByAccountId.get(a.id);
    const occupiedByOther = occupier != null && occupier.id !== props.editing?.id;
    const base = accountOptionLabel(a);
    return {
      label: occupiedByOther
        ? `${base}（${t("savingsGoals.form.accountsOccupied", { name: occupier.name })}）`
        : base,
      value: a.id,
      disabled: occupiedByOther,
    };
  });
  const staleOptions = staleBoundAccountIds.value.map((id) => {
    const bound = reference.accountMap.get(id);
    const base = bound ? accountOptionLabel(bound) : id;
    return {
      label: `${base}（${t("savingsGoals.form.accountsUnavailable")}）`,
      value: id,
      disabled: false,
    };
  });
  return [...candidateOptions, ...staleOptions];
});

function goToAccounts() {
  emit("update:show", false);
  void router?.push({ name: "accounts" });
}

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
    fieldErrors.reset();
    formSnapshot.value = mainSnapshot();
  },
  { immediate: true },
);

function close() {
  if (saving.value) return;
  emit("update:show", false);
}

let saveInFlight = false;

async function save() {
  if (saveInFlight) return;
  saveInFlight = true;
  try {
    await saveInternal();
  } finally {
    saveInFlight = false;
  }
}

async function saveInternal() {
  if (saving.value) return;
  fieldErrors.markSaveAttempted();
  if (!name.value.trim()) {
    message.warning(t("savingsGoals.form.msg.nameRequired"));
    return;
  }
  const targetCents = yuanToCents(targetYuan.value);
  if (fieldErrors.fields.target.error.value || targetCents === null || targetCents <= 0) {
    message.warning(t("savingsGoals.form.msg.targetInvalid"));
    return;
  }
  let plannedCents: number | null = null;
  if (plannedMonthlyYuan.value.trim() !== "") {
    plannedCents = yuanToCents(plannedMonthlyYuan.value);
    if (
      fieldErrors.fields.plannedMonthly.error.value ||
      plannedCents === null ||
      plannedCents <= 0
    ) {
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
    :is-dirty="isDirty"
    :on-confirm-discard="confirmDiscard"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <NForm
      label-placement="left"
      :label-width="isMobileTier ? undefined : 'auto'"
      :show-feedback="false"
      size="small"
      @submit.prevent="save"
    >
      <!-- 行距由 NSpace 12 统一提供（对话框排版规范，ADR-0079 决策 4） -->
      <NSpace vertical :size="12">
        <NText depth="3" style="font-size: 12px" data-testid="savings-goal-intro">
          {{ editing ? t("savingsGoals.form.introEdit") : t("savingsGoals.form.introCreate") }}
        </NText>
        <NFormItem :label="t('savingsGoals.form.label.name')">
          <NInput
            v-model:value="name"
            :status="fieldErrors.fields.name.error.value ? 'error' : undefined"
            :placeholder="t('savingsGoals.form.placeholder.name')"
            data-testid="savings-goal-name"
            @blur="fieldErrors.fields.name.markBlurred()"
          />
        </NFormItem>
        <NFormItem :label="t('savingsGoals.form.label.target')">
          <NInput
            v-model:value="targetYuan"
            :status="fieldErrors.fields.target.error.value ? 'error' : undefined"
            :input-props="{ inputmode: 'decimal' }"
            :placeholder="t('savingsGoals.form.placeholder.target')"
            style="width: 160px"
            data-testid="savings-goal-amount"
            @blur="fieldErrors.fields.target.markBlurred()"
          >
            <template #prefix>{{ currencySymbol }}</template>
          </NInput>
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
          <NSpace vertical :size="4" style="width: 100%">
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
            <NText
              v-if="accountOptions.length === 0"
              depth="3"
              style="font-size: 12px"
              data-testid="savings-goal-no-accounts-hint"
            >
              {{ t("savingsGoals.form.noAccountsHint") }}
              <NButton
                size="tiny"
                quaternary
                type="primary"
                data-testid="savings-goal-go-accounts"
                @click="goToAccounts"
              >
                {{ t("savingsGoals.form.goCreateAccount") }}
              </NButton>
            </NText>
          </NSpace>
        </NFormItem>
        <NAlert
          v-if="selectedStaleIds.length > 0"
          type="warning"
          :bordered="false"
          data-testid="savings-goal-stale-alert"
        >
          <NSpace vertical :size="8">
            <span>{{ t("savingsGoals.form.staleAccountsAlert", { names: staleNames }) }}</span>
            <NSpace justify="start">
              <NButton
                size="tiny"
                type="warning"
                ghost
                data-testid="savings-goal-remove-stale"
                @click="removeStaleAccounts"
              >
                {{ t("savingsGoals.form.removeStaleAccounts") }}
              </NButton>
            </NSpace>
          </NSpace>
        </NAlert>
        <NFormItem :label="t('savingsGoals.form.label.plannedMonthly')">
          <div style="width: 100%">
            <NSpace vertical :size="4">
              <NInput
                v-model:value="plannedMonthlyYuan"
                :status="fieldErrors.fields.plannedMonthly.error.value ? 'error' : undefined"
                :input-props="{ inputmode: 'decimal' }"
                :placeholder="t('savingsGoals.form.placeholder.plannedMonthly')"
                style="width: 100%"
                data-testid="savings-goal-planned-monthly"
                @blur="fieldErrors.fields.plannedMonthly.markBlurred()"
              >
                <template #prefix>{{ currencySymbol }}</template>
              </NInput>
              <NText depth="3" style="font-size: 12px" data-testid="savings-goal-planned-hint">
                {{ t("savingsGoals.form.plannedMonthlyHint") }}
              </NText>
            </NSpace>
          </div>
        </NFormItem>

        <NSpace justify="end">
          <NButton :disabled="saving" @click="cancel">{{ t("savingsGoals.form.cancel") }}</NButton>
          <NButton
            type="primary"
            attr-type="submit"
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
