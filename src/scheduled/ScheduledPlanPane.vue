<script setup lang="ts" generic="E">
import { computed, onMounted, ref } from "vue";
import {
  NAlert,
  NButton,
  NButtonGroup,
  NCard,
  NDataTable,
  NSpace,
  type DataTableColumns,
} from "naive-ui";
import { t } from "@ledger/i18n";
import { useWindowTier } from "@ledger/window-tier";
import type { ScheduledStatus } from "@ledger/types";
import type { ScheduledPlanRow, ScheduledPlanStatusOption } from "@ledger/scheduled-plan-list";
import { sumFixedColumnWidths } from "@ledger/utils/table";
import { H_OVERFLOW_HOST_CLASS } from "@/components/h-scroll-hint.css.ts";
import { useHOverflowFade } from "@/composables/useHOverflowFade";
import { useInputMode } from "@/composables/useInputMode";
import PlanDetailModal from "@/scheduled/PlanDetailModal.vue";
import {
  SCHEDULED_PANE_CARD_CLASS,
  SCHEDULED_PANE_FLOW_STACK_CLASS,
} from "@/scheduled/scheduled-pane-card.css";
import { usePlanFocusLanding } from "@/scheduled/usePlanFocusLanding";

const props = withDefaults(
  defineProps<{
    title: string;
    createLabel: string;
    testIdPrefix: string;
    layout?: "viewport" | "flow";
    loading: boolean;
    error: string | null;
    statusFilter: ScheduledStatus;
    statusFilterOptions: ReadonlyArray<ScheduledPlanStatusOption>;
    rows: ScheduledPlanRow<E>[];
    columns: DataTableColumns<ScheduledPlanRow<E>>;
    focusPlanId?: string | null;
  }>(),
  {
    layout: "viewport",
    focusPlanId: null,
  },
);

const emit = defineEmits<{
  (e: "create"): void;
  (e: "load"): void;
  (e: "statusFilterChange", status: ScheduledStatus): void;
  (e: "detailChanged"): void;
  (e: "focusConsumed"): void;
}>();

const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");
const { setHost: tableFadeTarget, fadeClass: tableFadeClass } = useHOverflowFade();
const inputMode = useInputMode();
const isTouch = computed(() => inputMode.value === "touch");

const planDetailRef = ref<InstanceType<typeof PlanDetailModal> | null>(null);

const tableScrollX = computed(() => sumFixedColumnWidths(props.columns));

function openDetail(planId: string) {
  void planDetailRef.value?.open(planId);
}

usePlanFocusLanding({
  focusPlanId: () => props.focusPlanId,
  openDetail,
  onConsumed: () => emit("focusConsumed"),
});

onMounted(() => {
  emit("load");
});

defineExpose({ openDetail });
</script>

<template>
  <div
    :class="
      layout === 'viewport'
        ? 'viewport-table-view viewport-gap-16'
        : SCHEDULED_PANE_FLOW_STACK_CLASS
    "
  >
    <NCard
      :title="title"
      size="small"
      :class="
        layout === 'viewport'
          ? ['viewport-table-card', SCHEDULED_PANE_CARD_CLASS]
          : SCHEDULED_PANE_CARD_CLASS
      "
    >
      <template #header-extra>
        <NSpace :size="12">
          <NButtonGroup size="small">
            <NButton
              v-for="f in statusFilterOptions"
              :key="f.key"
              :type="statusFilter === f.key ? 'primary' : 'default'"
              :data-testid="`filter-${f.key}`"
              :class="isTouch ? 'touch-hit-area' : undefined"
              @click="emit('statusFilterChange', f.key)"
            >
              {{ f.label }}
            </NButton>
          </NButtonGroup>
          <NButton
            type="primary"
            size="small"
            :class="isTouch ? 'touch-hit-area' : undefined"
            :data-testid="`${testIdPrefix}-create-open`"
            @click="emit('create')"
          >
            {{ createLabel }}
          </NButton>
        </NSpace>
      </template>
      <NAlert
        v-if="error"
        type="warning"
        :bordered="false"
        style="margin-bottom: 12px"
        :data-testid="`${testIdPrefix}-list-error`"
      >
        <NSpace align="center" :size="8">
          <span>{{ error }}</span>
          <NButton
            size="tiny"
            quaternary
            type="warning"
            :class="isTouch ? 'touch-hit-area' : undefined"
            :data-testid="`${testIdPrefix}-list-retry`"
            @click="emit('load')"
          >
            {{ t("common.retry") }}
          </NButton>
        </NSpace>
      </NAlert>
      <NDataTable
        :ref="tableFadeTarget"
        :class="[H_OVERFLOW_HOST_CLASS, tableFadeClass]"
        :columns="columns"
        :data="rows"
        :loading="loading"
        :bordered="false"
        size="small"
        :flex-height="layout === 'viewport' && !isMobileTier"
        :row-key="(row: ScheduledPlanRow<E>) => row.plan.core.id"
        :scroll-x="tableScrollX"
      />
    </NCard>

    <slot name="modals" />
    <slot name="below" />

    <PlanDetailModal ref="planDetailRef" @changed="emit('detailChanged')" />
  </div>
</template>
