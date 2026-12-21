<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { t } from "@ledger/i18n";
import { NTabs, NTabPane, NIcon, NAlert, NButton } from "naive-ui";
import { CalendarOutline, PulseOutline, SyncOutline } from "@vicons/ionicons5";
import SubscriptionsPane from "@/scheduled/SubscriptionsPane.vue";
import InstallmentsPane from "@/scheduled/InstallmentsPane.vue";
import TransfersPane from "@/scheduled/TransfersPane.vue";
import { useFocusParam } from "@/composables/useFocusParam";
import type { ScheduledFormTab } from "@/components/source-jump";
import { api } from "@ledger/api";
import type { ScheduledKind } from "@ledger/types";
import { useAppStore } from "@/stores/app";

const KIND_TO_TAB: Record<ScheduledKind, ScheduledTab> = {
  subscription: "subscriptions",
  installment: "installments",
  scheduled_transfer: "transfers",
};

const TABS: readonly ScheduledFormTab[] = ["subscriptions", "installments", "transfers"];
type ScheduledTab = ScheduledFormTab;

const props = defineProps<{ embedded?: boolean }>();

const route = useRoute();
const router = useRouter();
const appStore = useAppStore();

function goScheduledSettings() {
  void router.push({ name: "settings", query: { tab: "scheduled" } });
}

function isScheduledTab(v: unknown): v is ScheduledTab {
  return typeof v === "string" && (TABS as readonly string[]).includes(v);
}

const localTab = ref<ScheduledTab>("subscriptions");

if (props.embedded) {
  const landingTab = route.query.scheduledTab;
  if (isScheduledTab(landingTab)) localTab.value = landingTab;
}

const pendingFocusPlanId = ref<string | null>(null);
const focusParam = useFocusParam({
  query: () => route.query,
  onFocus: (planId) => {
    void (async () => {
      try {
        const plans = await api.listScheduledTransactions();
        const plan = plans.find((p) => p.core.id === planId);
        if (plan) {
          const tab = KIND_TO_TAB[plan.core.kind];
          if (props.embedded) {
            localTab.value = tab;
            await nextTick();
          } else if (route.query.tab !== tab) {
            await router.replace({ query: { ...route.query, tab } });
          }
        }
      } catch {}
      pendingFocusPlanId.value = planId;
    })();
  },
});
focusParam.consume();

function onPlanFocusConsumed() {
  pendingFocusPlanId.value = null;
}

const activeTab = computed<ScheduledTab>(() => {
  if (props.embedded) return localTab.value;
  return isScheduledTab(route.query.tab) ? route.query.tab : "subscriptions";
});

function onTabChange(key: string | number) {
  const tab = String(key);
  if (!isScheduledTab(tab) || tab === activeTab.value) return;
  if (props.embedded) {
    localTab.value = tab;
    return;
  }
  void router.replace({ query: { ...route.query, tab } });
}
</script>

<template>
  <NAlert
    :type="appStore.autoExecutionEnabled ? 'info' : 'warning'"
    :bordered="false"
    class="auto-exec-banner"
    data-testid="scheduled-auto-exec-banner"
  >
    <div class="auto-exec-row">
      <span>
        {{
          appStore.autoExecutionEnabled
            ? t("scheduled.autoExec.enabled")
            : t("scheduled.autoExec.disabled")
        }}
      </span>
      <NButton
        size="tiny"
        text
        type="primary"
        data-testid="scheduled-auto-exec-settings-link"
        @click="goScheduledSettings"
      >
        {{ t("scheduled.autoExec.settingsLink") }}
      </NButton>
    </div>
  </NAlert>
  <NTabs type="line" :value="activeTab" @update:value="onTabChange">
    <NTabPane name="subscriptions">
      <template #tab
        ><span class="pane-tab"
          ><NIcon :component="CalendarOutline" />{{ t("scheduled.tab.subscriptions") }}</span
        ></template
      >
      <SubscriptionsPane
        :focus-plan-id="pendingFocusPlanId"
        @focus-consumed="onPlanFocusConsumed"
      />
    </NTabPane>
    <NTabPane name="installments">
      <template #tab
        ><span class="pane-tab"
          ><NIcon :component="PulseOutline" />{{ t("scheduled.tab.installments") }}</span
        ></template
      >
      <InstallmentsPane :focus-plan-id="pendingFocusPlanId" @focus-consumed="onPlanFocusConsumed" />
    </NTabPane>
    <NTabPane name="transfers">
      <template #tab
        ><span class="pane-tab"
          ><NIcon :component="SyncOutline" />{{ t("scheduled.tab.transfers") }}</span
        ></template
      >
      <TransfersPane :focus-plan-id="pendingFocusPlanId" @focus-consumed="onPlanFocusConsumed" />
    </NTabPane>
  </NTabs>
</template>

<style scoped>
.pane-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.auto-exec-banner {
  margin-bottom: 12px;
}

.auto-exec-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 13px;
}
</style>
