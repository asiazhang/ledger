<script setup lang="ts">
import { computed, ref } from "vue";
import { NButton, useThemeVars, type DropdownOption } from "naive-ui";
import AppPopconfirm from "@ledger/ui-kit/AppPopconfirm.vue";
import AppDropdown from "@ledger/ui-kit/AppDropdown.vue";
import { MOBILE_TOUCH_TARGET_STYLE } from "@/components/mobile-cells";

export interface MobileRowAction {
  key: string;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  confirm?: string;
  testId?: string;
  run: () => void;
}

const props = defineProps<{
  actions: MobileRowAction[];
  rowId: string;
  ariaLabel: string;
}>();

const themeVars = useThemeVars();

const menuOptions = computed<DropdownOption[]>(() => {
  const options: DropdownOption[] = [];
  for (const a of props.actions) {
    if (a.danger && options.length > 0) {
      options.push({ key: `divider-${props.rowId}-${a.key}`, type: "divider" });
    }
    options.push({
      key: a.key,
      label: a.label,
      disabled: a.disabled,
      props: {
        ...(a.testId ? { "data-testid": a.testId } : {}),
        ...(a.danger ? { style: `color: ${themeVars.value.errorColor}` } : {}),
      },
    } as DropdownOption);
  }
  return options;
});

const pendingConfirmKey = ref<string | null>(null);
const pendingConfirm = computed(
  () => props.actions.find((a) => a.key === pendingConfirmKey.value && a.confirm) ?? null,
);

function onSelect(key: string | number) {
  const action = props.actions.find((a) => a.key === key);
  if (!action || action.disabled) return;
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
    v-if="actions.length"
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
          :aria-label="ariaLabel"
          :data-testid="`row-menu-${rowId}`"
        >
          ⋯
        </NButton>
      </AppDropdown>
    </template>
  </AppPopconfirm>
  <span v-else>—</span>
</template>
