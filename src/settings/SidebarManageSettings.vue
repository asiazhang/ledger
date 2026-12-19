<script setup lang="ts">
import { computed } from "vue";
import { NButton, NCard, NSpace, NText } from "naive-ui";
import { useSidebarOrderStore, isGroupFull, type SidebarGroupId } from "@/stores/sidebar-order";
import { t } from "@ledger/i18n";
import { viewLabel } from "@ledger/i18n/view-label";
import type { ContainableViewName } from "@/stores/sidebar-order";

const sidebarOrder = useSidebarOrderStore();

const groups = computed(() =>
  sidebarOrder.sidebarGroups.map((g) => ({
    id: g.id as SidebarGroupId,
    main: [...g.views],
    contained: [...sidebarOrder.sidebarContainment[g.id]],
    full: isGroupFull(g.views),
  })),
);

function move(name: ContainableViewName, action: "up" | "down"): void {
  sidebarOrder.applySidebarSort(name, action);
}
</script>

<template>
  <NCard :title="t('settings.appearance.sidebarManageTitle')" size="small">
    <NSpace vertical :size="16">
      <NText depth="3">{{ t("settings.appearance.sidebarManageHint") }}</NText>
      <div v-for="g in groups" :key="g.id" data-testid="sidebar-manage-group">
        <NText strong>{{ t(`common.sidebarGroup.${g.id}`) }}</NText>
        <NSpace vertical :size="6" style="margin-top: 8px">
          <NSpace
            v-for="(name, idx) in g.main"
            :key="name"
            align="center"
            :size="8"
            data-testid="sidebar-manage-main-row"
          >
            <NText style="min-width: 96px">{{ viewLabel(name) }}</NText>
            <NButton
              size="tiny"
              :data-testid="`sidebar-manage-up-${name}`"
              :disabled="idx === 0"
              @click="move(name, 'up')"
            >
              {{ t("common.sidebarSort.up") }}
            </NButton>
            <NButton
              size="tiny"
              :data-testid="`sidebar-manage-down-${name}`"
              :disabled="idx === g.main.length - 1"
              @click="move(name, 'down')"
            >
              {{ t("common.sidebarSort.down") }}
            </NButton>
            <NButton
              size="tiny"
              :data-testid="`sidebar-manage-into-${name}`"
              @click="sidebarOrder.applyMoveIntoMore(name)"
            >
              {{ t("common.sidebarContainment.intoMore") }}
            </NButton>
          </NSpace>
          <NSpace
            v-for="name in g.contained"
            :key="name"
            align="center"
            :size="8"
            data-testid="sidebar-manage-contained-row"
          >
            <NText depth="3" style="min-width: 96px">{{ viewLabel(name) }}</NText>
            <NButton
              size="tiny"
              :data-testid="`sidebar-manage-back-${name}`"
              :disabled="g.full"
              :title="g.full ? t('common.sidebarContainment.backBlockedFull') : undefined"
              @click="sidebarOrder.applyMoveBackToSidebar(name)"
            >
              {{ t("common.sidebarContainment.backToSidebar") }}
            </NButton>
            <NText v-if="g.full" depth="3" style="font-size: 12px">
              {{ t("common.sidebarContainment.backBlockedFull") }}
            </NText>
          </NSpace>
        </NSpace>
      </div>
      <NSpace justify="end">
        <NButton
          size="small"
          data-testid="sidebar-manage-reset"
          @click="sidebarOrder.resetSidebarOrder()"
        >
          {{ t("common.sidebarSort.reset") }}
        </NButton>
      </NSpace>
    </NSpace>
  </NCard>
</template>
