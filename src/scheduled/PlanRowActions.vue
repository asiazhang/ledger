<script setup lang="ts">
import { computed, ref } from "vue";
import { NButton, NSpace, useThemeVars, type DropdownOption } from "naive-ui";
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

const themeVars = useThemeVars();

const visibleActions = computed(() => props.actions.filter((a) => a.available));

const menuOptions = computed<DropdownOption[]>(() => {
  const options: DropdownOption[] = [];
  for (const a of visibleActions.value) {
    if (a.danger && options.length > 0) {
      options.push({ key: `divider-cancel-${props.rowId}`, type: "divider" });
    }
    options.push({
      key: a.key,
      label: a.label,
      disabled: a.busy,
      props: {
        "data-testid": `op-${a.key}-${props.rowId}`,
        ...(a.danger ? { style: `color: ${themeVars.value.errorColor}` } : {}),
      },
    } as DropdownOption);
  }
  return options;
});

function actionType(a: ScheduledPlanRowAction): "error" | "warning" | "default" | undefined {
  if (a.danger) return "error";
  if (a.key === "pause") return "warning";
  return undefined;
}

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
          <NButton
            size="tiny"
            :type="actionType(a)"
            quaternary
            :disabled="a.busy"
            :loading="a.busy"
            :data-testid="`op-${a.key}-${rowId}`"
          >
            {{ a.label }}
          </NButton>
        </template>
      </AppPopconfirm>
      <NButton
        v-else
        size="tiny"
        :type="actionType(a)"
        :disabled="a.busy"
        :loading="a.busy"
        :data-testid="`op-${a.key}-${rowId}`"
        @click="a.run"
      >
        {{ a.label }}
      </NButton>
    </template>
  </NSpace>
  <span v-else>—</span>
</template>
