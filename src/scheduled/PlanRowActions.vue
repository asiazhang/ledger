<script setup lang="ts">
import { computed, ref } from "vue";
import { NButton, NSpace, type DropdownOption } from "naive-ui";
import AppPopconfirm from "@ledger/ui-kit/AppPopconfirm.vue";
import AppDropdown from "@ledger/ui-kit/AppDropdown.vue";
import { t } from "@ledger/i18n";
import { MOBILE_TOUCH_TARGET_STYLE } from "@/components/mobile-cells";
import type { ScheduledPlanRowAction } from "@ledger/scheduled-plan-list";

const props = defineProps<{
  actions: ScheduledPlanRowAction[];
  rowId: string;
  mobile?: boolean;
}>();

const visibleActions = computed(() => props.actions.filter((a) => a.available));

const menuOptions = computed<DropdownOption[]>(
  () =>
    visibleActions.value.map((a) => ({
      key: a.key,
      label: a.label,
      props: { "data-testid": `op-${a.key}-${props.rowId}` },
    })) as unknown as DropdownOption[],
);

const pendingConfirmKey = ref<string | null>(null);
const pendingConfirm = computed(
  () => visibleActions.value.find((a) => a.key === pendingConfirmKey.value && a.confirm) ?? null,
);

function onSelect(key: string | number) {
  const action = visibleActions.value.find((a) => a.key === key);
  if (!action) return;
  if (action.confirm) {
    pendingConfirmKey.value = action.key;
  } else {
    action.run();
  }
}

function onConfirmShow(show: boolean) {
  if (!show) pendingConfirmKey.value = null;
}
</script>

<template>
  <AppPopconfirm
    v-if="mobile && visibleActions.length"
    :show="pendingConfirm !== null"
    :on-positive-click="
      () => {
        pendingConfirm?.run();
        pendingConfirmKey = null;
      }
    "
    @update:show="onConfirmShow"
  >
    <template #default>{{ pendingConfirm?.confirm ?? "" }}</template>
    <template #trigger>
      <AppDropdown trigger="click" :options="menuOptions" @select="onSelect">
        <NButton
          size="small"
          quaternary
          class="row-actions-btn touch-hit-area"
          :style="MOBILE_TOUCH_TARGET_STYLE"
          :aria-label="t('scheduled.column.actions')"
          :data-testid="`row-menu-${rowId}`"
        >
          ⋯
        </NButton>
      </AppDropdown>
    </template>
  </AppPopconfirm>
  <NSpace v-else-if="visibleActions.length" :size="4">
    <template v-for="a in visibleActions" :key="a.key">
      <AppPopconfirm v-if="a.confirm" :on-positive-click="a.run">
        <template #default>{{ a.confirm }}</template>
        <template #trigger>
          <NButton size="tiny" type="error" quaternary :data-testid="`op-${a.key}-${rowId}`">
            {{ a.label }}
          </NButton>
        </template>
      </AppPopconfirm>
      <NButton v-else size="tiny" :data-testid="`op-${a.key}-${rowId}`" @click="a.run">
        {{ a.label }}
      </NButton>
    </template>
  </NSpace>
  <span v-else>—</span>
</template>
