<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { NButton, NButtonGroup } from "naive-ui";
import { t } from "@ledger/i18n";
import { useReferenceStore } from "@/stores/reference";
import type { CreateFormKind, TransactionModalRow, TransactionTrade } from "@ledger/types";
import CategoryForm from "@/categories/CategoryForm.vue";
import TransferForm from "@/transaction/TransferForm.vue";
import LendingForm from "@/transaction/LendingForm.vue";
import InvestmentForm from "@/investment/InvestmentForm.vue";
import { isLendingEntryKind, resolveLendingDirection } from "@/transaction/lending";
import type { CreateFormDraft } from "@/transaction/createFormDraft";

const props = defineProps<{
  kind?: CreateFormKind;
  editing?: TransactionModalRow | null;
  prefill?: TransactionModalRow | null;
  trade?: TransactionTrade | null;
}>();

const emit = defineEmits<{ created: []; saved: []; kindChange: [kind: CreateFormKind] }>();

const reference = useReferenceStore();

type CreateSegment = "expense" | "income" | "transfer" | "lending";

const CREATE_SEGMENTS: CreateSegment[] = ["expense", "income", "transfer", "lending"];

function segmentOf(kind: CreateFormKind | null): CreateSegment | null {
  if (kind === "expense" || kind === "income" || kind === "transfer") return kind;
  if (kind === "lend" || kind === "borrow") return "lending";
  return null;
}

function segmentLabel(segment: CreateSegment): string {
  return segment === "lending"
    ? t("transactions.create.lendingKind")
    : t(`transactions.kind.${segment}`);
}

const internalKind = ref<CreateFormKind | null>(props.kind ?? null);
const lendingKind = ref<CreateFormKind>("lend");
const createDraft = ref<CreateFormDraft | null>(null);
const activeFormRef = ref<{ getDraft?: () => CreateFormDraft } | null>(null);

watch(
  () => props.kind,
  (kind) => {
    if (kind) internalKind.value = kind;
  },
);

const effectiveKind = computed<CreateFormKind | null>(() =>
  props.editing
    ? (props.editing.kind as CreateFormKind)
    : (internalKind.value ?? props.kind ?? null),
);

const activeSegment = computed(() => segmentOf(effectiveKind.value));

const showSwitcher = computed(() => !props.editing && activeSegment.value !== null);

function switchSegment(segment: CreateSegment) {
  const currentKind = effectiveKind.value;
  const currentSegment = activeSegment.value;
  if (currentKind === null || currentSegment === null || currentSegment === segment) return;
  if (isLendingEntryKind(currentKind)) lendingKind.value = currentKind;
  const snapshot = activeFormRef.value?.getDraft?.();
  const bothCategory =
    (currentSegment === "expense" || currentSegment === "income") &&
    (segment === "expense" || segment === "income");
  createDraft.value = snapshot
    ? {
        amountText: snapshot.amountText,
        date: snapshot.date,
        note: snapshot.note,
        ...(bothCategory
          ? {
              accountId: snapshot.accountId ?? null,
              merchantRef: snapshot.merchantRef ?? null,
              policyId: snapshot.policyId ?? null,
            }
          : {}),
      }
    : null;
  const targetKind: CreateFormKind = segment === "lending" ? lendingKind.value : segment;
  internalKind.value = targetKind;
  emit("kindChange", targetKind);
}

const editingLendingDirection = computed(() =>
  props.editing
    ? resolveLendingDirection(props.editing, (id) => reference.accountMap.get(id)?.type)
    : null,
);

function isLendingEntry(kind: CreateFormKind | null): kind is "lend" | "borrow" {
  return kind != null && isLendingEntryKind(kind);
}
</script>

<template>
  <div>
    <NButtonGroup
      v-if="showSwitcher"
      size="small"
      data-testid="create-kind-switcher"
      style="margin-bottom: 12px"
    >
      <NButton
        v-for="segment in CREATE_SEGMENTS"
        :key="segment"
        :type="activeSegment === segment ? 'primary' : 'default'"
        @click="switchSegment(segment)"
      >
        {{ segmentLabel(segment) }}
      </NButton>
    </NButtonGroup>
    <CategoryForm
      v-if="effectiveKind === 'expense'"
      ref="activeFormRef"
      kind="expense"
      :submit-label="t('transactions.form.submitExpense')"
      :editing="editing ?? null"
      :prefill="prefill ?? null"
      :draft="createDraft"
      @created="emit('created')"
      @saved="emit('saved')"
    />
    <CategoryForm
      v-if="effectiveKind === 'income'"
      ref="activeFormRef"
      kind="income"
      :submit-label="t('transactions.form.submitIncome')"
      :editing="editing ?? null"
      :prefill="prefill ?? null"
      :draft="createDraft"
      @created="emit('created')"
      @saved="emit('saved')"
    />
    <TransferForm
      v-if="effectiveKind === 'transfer' && !editingLendingDirection"
      ref="activeFormRef"
      :editing="editing ?? null"
      :prefill="prefill ?? null"
      :draft="createDraft"
      @created="emit('created')"
      @saved="emit('saved')"
    />
    <LendingForm
      v-else-if="isLendingEntry(effectiveKind)"
      ref="activeFormRef"
      :initial-direction="effectiveKind"
      :draft="createDraft"
      @created="emit('created')"
    />
    <LendingForm
      v-else-if="effectiveKind === 'transfer' && editingLendingDirection"
      ref="activeFormRef"
      :editing="editing ?? null"
      :initial-direction="editingLendingDirection"
      @saved="emit('saved')"
    />
    <InvestmentForm
      v-if="effectiveKind === 'buy'"
      kind="buy"
      :submit-label="t('transactions.form.submitBuy')"
      :editing="editing ?? null"
      :trade="trade ?? null"
      @created="emit('created')"
      @saved="emit('saved')"
    />
    <InvestmentForm
      v-if="effectiveKind === 'sell'"
      kind="sell"
      :submit-label="t('transactions.form.submitSell')"
      :editing="editing ?? null"
      :trade="trade ?? null"
      @created="emit('created')"
      @saved="emit('saved')"
    />
  </div>
</template>
