<script setup lang="ts">
import { computed, h, ref } from "vue";
import {
  NAlert,
  NButton,
  NButtonGroup,
  NDataTable,
  NEmpty,
  NSpace,
  NSpin,
  NTag,
  useMessage,
  useThemeVars,
  type DataTableColumns,
} from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import { formatAmount } from "@ledger/money";
import { t } from "@ledger/i18n";
import { errorMessage } from "@ledger/utils/errors";
import { occurrenceStatusLabel, occurrenceStatusTagType } from "@ledger/utils/scheduled";
import { dayDiff, todayStr } from "@ledger/utils/date";
import { useWindowTier } from "@ledger/window-tier";
import { useInputMode } from "@/composables/useInputMode";
import { useRouter } from "vue-router";
import { api } from "@ledger/api";
import { useReferenceStore } from "@/stores/reference";
import type { ScheduledTransactionDetail, ScheduledTransactionOccurrence } from "@ledger/types";

const router = useRouter();
const reference = useReferenceStore();
const message = useMessage();
const themeVars = useThemeVars();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");
const inputMode = useInputMode();
const isTouch = computed(() => inputMode.value === "touch");
const occurrenceTableMaxHeight = computed<number | undefined>(() =>
  isMobileTier.value ? undefined : 400,
);

const emit = defineEmits<{
  (e: "changed"): void;
}>();

const show = ref(false);
const planId = ref<string | null>(null);
const loading = ref(false);
const loadFailed = ref(false);
const detail = ref<ScheduledTransactionDetail | null>(null);
const retryingId = ref<string | null>(null);
const expanding = ref(false);
type OccurrenceStatusFilter = "all" | "failed" | "pending";
const statusFilter = ref<OccurrenceStatusFilter>("all");

async function open(id: string) {
  planId.value = id;
  statusFilter.value = "all";
  show.value = true;
  await load();
}

async function load() {
  if (!planId.value) return;
  loading.value = true;
  loadFailed.value = false;
  try {
    detail.value = await api.getScheduledTransactionDetail(planId.value);
  } catch {
    detail.value = null;
    loadFailed.value = true;
  } finally {
    loading.value = false;
  }
}

const occurrenceRows = computed<ScheduledTransactionOccurrence[]>(() => {
  const d = detail.value;
  if (!d) return [];
  return [...d.occurrences].sort(
    (a, b) =>
      a.scheduled_date.localeCompare(b.scheduled_date) || a.created_at.localeCompare(b.created_at),
  );
});

const displayedOccurrenceRows = computed<ScheduledTransactionOccurrence[]>(() =>
  statusFilter.value === "all"
    ? occurrenceRows.value
    : occurrenceRows.value.filter((o) => o.status === statusFilter.value),
);

const failedCount = computed(
  () => occurrenceRows.value.filter((o) => o.status === "failed").length,
);
const pendingCount = computed(
  () => occurrenceRows.value.filter((o) => o.status === "pending").length,
);

const totalOccurrences = computed<number | null>(() => {
  const ext = detail.value?.extension;
  if (!ext) return null;
  return "total_occurrences" in ext ? (ext.total_occurrences ?? null) : null;
});

const canExpand = computed(() => {
  const d = detail.value;
  if (!d) return false;
  if (d.core.status !== "active") return false;
  if (totalOccurrences.value === null) return true;
  return occurrenceRows.value.length < totalOccurrences.value;
});

function canRetry(occ: ScheduledTransactionOccurrence): boolean {
  return occ.status === "failed" && detail.value?.core.status === "active";
}

function canExecutePending(occ: ScheduledTransactionOccurrence): boolean {
  return (
    occ.status === "pending" &&
    detail.value?.core.status === "active" &&
    occ.scheduled_date <= todayStr()
  );
}

async function runOccurrence(occ: ScheduledTransactionOccurrence, mode: "retry" | "execute") {
  if (retryingId.value) return;
  retryingId.value = occ.id;
  try {
    await api.executeScheduledOccurrence({ occurrence_id: occ.id });
    message.success(
      mode === "retry" ? t("scheduled.detail.retrySuccess") : t("scheduled.detail.executeSuccess"),
    );
    await load();
    emit("changed");
  } catch (e) {
    const errorKey =
      mode === "retry" ? "scheduled.detail.retryFailed" : "scheduled.detail.executeFailed";
    message.error(t(errorKey, { message: errorMessage(e) }));
  } finally {
    retryingId.value = null;
  }
}

async function retry(occ: ScheduledTransactionOccurrence) {
  if (!canRetry(occ)) return;
  await runOccurrence(occ, "retry");
}

async function executePending(occ: ScheduledTransactionOccurrence) {
  if (!canExecutePending(occ)) return;
  await runOccurrence(occ, "execute");
}

function viewTransaction(occ: ScheduledTransactionOccurrence) {
  if (!occ.transaction_id) return;
  show.value = false;
  void router.push({ name: "transactions", query: { focus: occ.transaction_id } });
}

async function expand() {
  const d = detail.value;
  if (!d || !canExpand.value || expanding.value) return;
  expanding.value = true;
  try {
    const ids = await api.expandScheduledOccurrences(d.core.id);
    await load();
    message.success(
      ids.length > 0
        ? t("scheduled.detail.expandedCount", { n: ids.length })
        : t("scheduled.detail.noMore"),
    );
  } catch (e) {
    message.error(t("scheduled.detail.expandFailed", { message: errorMessage(e) }));
  } finally {
    expanding.value = false;
  }
}

const columns = computed<DataTableColumns<ScheduledTransactionOccurrence>>(() => [
  {
    title: t("scheduled.column.date"),
    key: "scheduled_date",
    render: (occ) => {
      const diff = occ.status === "pending" ? (dayDiff(occ.scheduled_date, todayStr()) ?? 0) : 0;
      const children: (string | ReturnType<typeof h>)[] = [occ.scheduled_date];
      if (diff < 0) {
        children.push(
          h(
            "span",
            {
              style: `color: ${themeVars.value.errorColor}; margin-left: 6px;`,
              "data-testid": `occ-overdue-${occ.id}`,
            },
            t("scheduled.list.overdueDays", { n: -diff }),
          ),
        );
      }
      return h("span", { "data-testid": `occ-date-${occ.id}` }, children);
    },
  },
  {
    title: t("scheduled.column.amount"),
    key: "amount",
    align: "right",
    render: (occ) => {
      const currency = reference.getCurrency(detail.value!.core.currency_code);
      return h("span", { class: "tabular-nums" }, formatAmount(occ.amount_cents, currency));
    },
  },
  {
    title: t("scheduled.column.status"),
    key: "status",
    render: (occ) =>
      h(
        NTag,
        {
          size: "small",
          bordered: false,
          type: occurrenceStatusTagType(occ.status as ScheduledTransactionOccurrence["status"]),
          style: occ.status === "cancelled" ? { opacity: 0.65 } : undefined,
          "data-testid": `occ-status-${occ.id}`,
        },
        () => occurrenceStatusLabel(occ.status as ScheduledTransactionOccurrence["status"]),
      ),
  },
  {
    title: t("scheduled.column.actions"),
    key: "actions",
    render: (occ) => {
      if (canRetry(occ)) {
        return h(
          NButton,
          {
            size: "tiny",
            type: "primary",
            quaternary: true,
            class: isTouch.value ? "touch-hit-area" : undefined,
            loading: retryingId.value === occ.id,
            "data-testid": `occ-retry-${occ.id}`,
            onClick: () => retry(occ),
          },
          () => t("scheduled.detail.retry"),
        );
      }
      if (occ.status === "completed" && occ.transaction_id) {
        return h(
          NButton,
          {
            size: "tiny",
            type: "primary",
            quaternary: true,
            class: isTouch.value ? "touch-hit-area" : undefined,
            "data-testid": `occ-view-transaction-${occ.id}`,
            onClick: () => viewTransaction(occ),
          },
          () => t("scheduled.detail.viewTransaction"),
        );
      }
      if (canExecutePending(occ)) {
        return h(
          NButton,
          {
            size: "tiny",
            type: "primary",
            quaternary: true,
            class: isTouch.value ? "touch-hit-area" : undefined,
            loading: retryingId.value === occ.id,
            "data-testid": `occ-execute-${occ.id}`,
            onClick: () => executePending(occ),
          },
          () => t("scheduled.detail.executeNow"),
        );
      }
      return "—";
    },
  },
]);

defineExpose({ open });
</script>

<template>
  <AppModal
    v-model:show="show"
    :title="t('scheduled.detail.title')"
    preset="card"
    display-directive="if"
    card-size="lg"
  >
    <NSpin :show="loading">
      <NAlert v-if="loadFailed" type="warning" :bordered="false" data-testid="occ-load-failed">
        <NSpace align="center" :size="8">
          <span>{{ t("scheduled.detail.loadFailed") }}</span>
          <NButton
            size="small"
            quaternary
            type="warning"
            :class="isTouch ? 'touch-hit-area' : undefined"
            data-testid="occ-load-retry"
            @click="load"
          >
            {{ t("common.retry") }}
          </NButton>
        </NSpace>
      </NAlert>
      <template v-else-if="detail">
        <NSpace vertical :size="8" class="plan-summary">
          <span data-testid="occ-plan-note">{{
            detail.core.note ?? t("scheduled.detail.noNote")
          }}</span>
          <span v-if="totalOccurrences !== null" class="plan-total">
            {{ t("scheduled.detail.totalOccurrences", { n: totalOccurrences }) }}
          </span>
        </NSpace>
        <NButtonGroup size="small" style="margin-bottom: 8px">
          <NButton
            :type="statusFilter === 'all' ? 'primary' : 'default'"
            :class="isTouch ? 'touch-hit-area' : undefined"
            data-testid="occ-filter-all"
            @click="statusFilter = 'all'"
          >
            {{ t("scheduled.detail.filterAll") }} ({{ occurrenceRows.length }})
          </NButton>
          <NButton
            :type="statusFilter === 'failed' ? 'primary' : 'default'"
            :class="isTouch ? 'touch-hit-area' : undefined"
            data-testid="occ-filter-failed"
            @click="statusFilter = 'failed'"
          >
            {{ t("scheduled.occurrenceStatus.failed") }} ({{ failedCount }})
          </NButton>
          <NButton
            :type="statusFilter === 'pending' ? 'primary' : 'default'"
            :class="isTouch ? 'touch-hit-area' : undefined"
            data-testid="occ-filter-pending"
            @click="statusFilter = 'pending'"
          >
            {{ t("scheduled.occurrenceStatus.pending") }} ({{ pendingCount }})
          </NButton>
        </NButtonGroup>
        <NDataTable
          :columns="columns"
          :data="displayedOccurrenceRows"
          :bordered="false"
          size="small"
          :row-key="(occ: ScheduledTransactionOccurrence) => occ.id"
          :max-height="occurrenceTableMaxHeight"
        >
          <template #empty>
            <NEmpty :description="t('scheduled.detail.empty')" data-testid="occ-empty" />
          </template>
        </NDataTable>
        <NSpace v-if="canExpand" justify="center" :size="8" style="margin-top: 12px">
          <NButton
            size="small"
            :class="isTouch ? 'touch-hit-area' : undefined"
            :loading="expanding"
            data-testid="occ-expand"
            @click="expand"
          >
            {{ t("scheduled.detail.expandMore") }}
          </NButton>
        </NSpace>
      </template>
    </NSpin>
  </AppModal>
</template>

<style scoped>
.plan-summary {
  margin-bottom: 8px;
  font-size: 13px;
  color: var(--n-text-color-2, #666);
}
</style>
