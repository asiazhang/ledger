<script setup lang="ts">
import { ref } from "vue";
import { NButton, NIcon } from "naive-ui";
import { AddOutline } from "@vicons/ionicons5";
import type { CreateFormKind } from "@ledger/types";
import { isLendingEntryKind } from "@/transaction/lending";
import { t } from "@ledger/i18n";
import AppPopover from "@ledger/ui-kit/AppPopover.vue";
import {
  CREATE_FAB_CLASS,
  CREATE_FAB_DIVIDER_CLASS,
  CREATE_FAB_SHEET_CLASS,
  CREATE_FAB_OPTION_CLASS,
} from "./create-fab.css.ts";

const props = defineProps<{
  kinds: readonly CreateFormKind[];
}>();

const emit = defineEmits<{
  select: [kind: CreateFormKind];
}>();

const show = ref(false);

function kindLabel(kind: CreateFormKind): string {
  return isLendingEntryKind(kind)
    ? t(`transactions.lending.${kind}`)
    : t(`transactions.kind.${kind}`);
}

function isFirstLendingOfGroup(index: number): boolean {
  const kind = props.kinds[index];
  return (
    kind !== undefined &&
    isLendingEntryKind(kind) &&
    (index === 0 || !isLendingEntryKind(props.kinds[index - 1]!))
  );
}

function pick(kind: CreateFormKind): void {
  show.value = false;
  emit("select", kind);
}
</script>

<template>
  <AppPopover trigger="click" placement="top-end" :show="show" @update:show="show = $event">
    <template #trigger>
      <NButton
        :class="CREATE_FAB_CLASS"
        circle
        type="primary"
        :aria-label="t('transactions.create.button')"
      >
        <NIcon :component="AddOutline" />
      </NButton>
    </template>
    <div :class="CREATE_FAB_SHEET_CLASS" role="menu" :aria-label="t('transactions.create.title')">
      <template v-for="(kind, index) in props.kinds" :key="kind">
        <div
          v-if="isFirstLendingOfGroup(index)"
          :class="CREATE_FAB_DIVIDER_CLASS"
          role="separator"
        />
        <NButton
          :class="CREATE_FAB_OPTION_CLASS"
          size="large"
          role="menuitem"
          block
          @click="pick(kind)"
        >
          {{ kindLabel(kind) }}
        </NButton>
      </template>
    </div>
  </AppPopover>
</template>
