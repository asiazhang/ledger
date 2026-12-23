<script setup lang="ts">
import { errorMessage } from "@ledger/utils/errors";
import { h, computed, nextTick, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  NAlert,
  NCard,
  NButton,
  NDataTable,
  NInput,
  NRadioButton,
  NRadioGroup,
  NSpace,
  NTag,
  useMessage,
  type DataTableColumns,
} from "naive-ui";
import { formatAmount } from "@ledger/money";
import { dayDiff, todayStr } from "@ledger/utils/date";
import { policyStatAmountText } from "@/policy/policy-stats";
import type { Policy, PolicyStats } from "@ledger/types";
import AppPopconfirm from "@ledger/ui-kit/AppPopconfirm.vue";
import PolicyFormModal from "@/policy/PolicyFormModal.vue";
import { useModalIntent } from "@ledger/modal-intent";
import { useFocusParam } from "@/composables/useFocusParam";
import { useWindowTier } from "@ledger/window-tier";
import { sumFixedColumnWidths } from "@ledger/utils/table";
import { useReferenceStore } from "@/stores/reference";
import { usePoliciesStore } from "@/policy/policies";
import { t } from "@ledger/i18n";
import { withInfoTipTitle } from "@/components/info-tip-title";
import { matchLabel } from "@ledger/utils/pinyin-filter";
import NoteCopyButton from "@ledger/ui-kit/NoteCopyButton.vue";
import { useHOverflowFade } from "@/composables/useHOverflowFade";
import { H_OVERFLOW_HOST_CLASS } from "@/components/h-scroll-hint.css.ts";

const reference = useReferenceStore();
const policiesStore = usePoliciesStore();
const message = useMessage();
const route = useRoute();
const router = useRouter();

const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

type PolicyFormIntent = { mode: "create" } | { mode: "edit"; policy: Policy };

const {
  intent: formIntent,
  seq: formSeq,
  open: openFormIntent,
  close: closeForm,
} = useModalIntent<PolicyFormIntent>();

function openCreate() {
  openFormIntent({ mode: "create" });
}

function openEdit(row: Policy) {
  openFormIntent({ mode: "edit", policy: row });
}

const deleting = ref(false);

async function removePolicy(id: string) {
  if (deleting.value) return;
  deleting.value = true;
  try {
    await policiesStore.remove(id);
    message.success(t("policies.msg.deleted"));
  } catch (e) {
    message.error(t("policies.msg.deleteFailed", { msg: errorMessage(e) }));
  } finally {
    deleting.value = false;
  }
}

function isExpired(row: Policy): boolean {
  return row.end_date !== null && row.end_date < todayStr();
}

function expiredState(row: Policy): boolean {
  return policiesStore.statsById.get(row.id)?.is_expired ?? isExpired(row);
}

const searchTerm = ref("");
const statusFilter = ref<"all" | "active" | "expired">("all");

const displayedPolicies = computed(() => {
  const term = searchTerm.value.trim();
  return policiesStore.policies.filter((p) => {
    if (statusFilter.value === "expired" && !expiredState(p)) return false;
    if (statusFilter.value === "active" && expiredState(p)) return false;
    if (!term) return true;
    const insurerName = reference.insurerMap.get(p.insurer_id)?.name ?? "";
    return (
      matchLabel(term, p.product_name) ||
      matchLabel(term, insurerName) ||
      p.policy_number.toLowerCase().includes(term.toLowerCase())
    );
  });
});

const expiringSoonCount = computed(
  () =>
    policiesStore.policies.filter((p) => {
      if (expiredState(p)) return false;
      const days = daysUntilExpiry(p);
      return days !== null && days >= 0 && days <= 30;
    }).length,
);

function goInsurers() {
  void router.push({ name: "insurers" });
}

function compareNullableNumber(a: number | null | undefined, b: number | null | undefined): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

function daysUntilExpiry(row: Policy): number | null {
  return row.end_date ? dayDiff(row.end_date, todayStr()) : null;
}

function expiryTag(row: Policy) {
  if (expiredState(row)) {
    return h(NTag, { size: "small", type: "default", bordered: false }, () =>
      t("policies.expiry.expired"),
    );
  }
  const days = daysUntilExpiry(row);
  if (days !== null && days >= 0 && days <= 30) {
    return h(NTag, { size: "small", type: "warning", bordered: false }, () =>
      days === 0 ? t("policies.expiry.expiringToday") : t("policies.expiry.daysLeft", { n: days }),
    );
  }
  return h(NTag, { size: "small", type: "success", bordered: false }, () =>
    t("policies.expiry.active"),
  );
}

function periodText(row: Policy): string {
  return row.end_date
    ? t("policies.period.range", { start: row.start_date, end: row.end_date })
    : t("policies.period.lifetime", { start: row.start_date });
}

function coverageText(row: Policy): string {
  if (row.coverage_amount_cents === null || row.coverage_currency_code === null) return "—";
  const currency = reference.getCurrency(row.coverage_currency_code);
  return formatAmount(row.coverage_amount_cents, currency);
}

function statsAmountText(row: Policy, pick: (s: PolicyStats) => number): string {
  return policyStatAmountText(policiesStore.statsById.get(row.id), pick);
}

const columns: DataTableColumns<Policy> = [
  {
    title: () => t("policies.columns.insurer"),
    key: "insurer_id",
    minWidth: 140,
    ellipsis: { tooltip: true },
    render: (row) => reference.insurerMap.get(row.insurer_id)?.name ?? "—",
  },
  {
    title: () => t("policies.columns.productName"),
    key: "product_name",
    minWidth: 160,
    ellipsis: { tooltip: true },
  },
  {
    title: () => t("policies.columns.policyNumber"),
    key: "policy_number",
    width: 190,
    ellipsis: { tooltip: true },
    render: (row) =>
      h("span", { style: "display: inline-flex; align-items: center; gap: 4px" }, [
        h("span", row.policy_number),
        h(NoteCopyButton, { note: row.policy_number }),
      ]),
  },
  {
    title: () => t("policies.columns.period"),
    key: "period",
    width: 220,
    render: (row) => periodText(row),
  },
  {
    title: () => t("policies.columns.expiry"),
    key: "expiry",
    width: 110,
    sorter: (a, b) => (a.end_date ?? "9999-12-31").localeCompare(b.end_date ?? "9999-12-31"),
    render: (row) => expiryTag(row),
  },
  {
    title: () =>
      withInfoTipTitle(t("policies.columns.coverage"), {
        text: t("policies.columns.coverageTip"),
        ariaLabel: t("policies.columns.coverageTipAria"),
        testId: "policy-coverage",
      }),
    key: "coverage_amount_cents",
    width: 120,
    align: "right",
    className: "tabular-nums",
    sorter: (a, b) => (a.coverage_amount_cents ?? -1) - (b.coverage_amount_cents ?? -1),
    render: (row) => coverageText(row),
  },
  {
    title: () =>
      withInfoTipTitle(t("policies.columns.paid"), {
        text: t("policies.columns.paidTip"),
        ariaLabel: t("policies.columns.paidTipAria"),
        testId: "policy-paid",
      }),
    key: "total_paid_native_cents",
    width: 110,
    align: "right",
    className: "tabular-nums",
    sorter: (a, b) =>
      compareNullableNumber(
        policiesStore.statsById.get(a.id)?.total_paid_native_cents,
        policiesStore.statsById.get(b.id)?.total_paid_native_cents,
      ),
    render: (row) => statsAmountText(row, (s) => s.total_paid_native_cents),
  },
  {
    title: () =>
      withInfoTipTitle(t("policies.columns.inflow"), {
        text: t("policies.columns.inflowTip"),
        ariaLabel: t("policies.columns.inflowTipAria"),
        testId: "policy-inflow",
      }),
    key: "total_inflow_native_cents",
    width: 110,
    align: "right",
    className: "tabular-nums",
    sorter: (a, b) =>
      compareNullableNumber(
        policiesStore.statsById.get(a.id)?.total_inflow_native_cents,
        policiesStore.statsById.get(b.id)?.total_inflow_native_cents,
      ),
    render: (row) => statsAmountText(row, (s) => s.total_inflow_native_cents),
  },
  {
    title: () => t("policies.columns.nextCharge"),
    key: "next_charge_date",
    width: 110,
    sorter: (a, b) =>
      (policiesStore.statsById.get(a.id)?.next_charge_date ?? "9999-12-31").localeCompare(
        policiesStore.statsById.get(b.id)?.next_charge_date ?? "9999-12-31",
      ),
    render: (row) => policiesStore.statsById.get(row.id)?.next_charge_date ?? "—",
  },
  {
    title: () => t("policies.columns.actions"),
    key: "actions",
    width: 140,
    render: (row) =>
      h(NSpace, { size: 4, wrap: false }, () => [
        h(
          NButton,
          {
            size: "tiny",
            quaternary: true,
            "data-testid": `policy-edit-${row.id}`,
            onClick: () => openEdit(row),
          },
          () => t("policies.rowActions.edit"),
        ),
        h(
          AppPopconfirm,
          {
            onPositiveClick: () => removePolicy(row.id),
            positiveButtonProps: { loading: deleting.value, disabled: deleting.value },
          },
          {
            default: () => t("policies.deleteConfirm"),
            trigger: () =>
              h(
                NButton,
                {
                  size: "tiny",
                  type: "error",
                  quaternary: true,
                  "data-testid": `policy-delete-${row.id}`,
                },
                () => t("policies.rowActions.delete"),
              ),
          },
        ),
      ]),
  },
];

const tableScrollX = sumFixedColumnWidths(columns);

const highlightedPolicyId = ref<string | null>(null);

const tableRef = ref<{ $el?: HTMLElement } | null>(null);
const { setHost: tableFadeTarget, fadeClass: tableFadeClass } = useHOverflowFade();

function setTableRef(el: unknown) {
  tableRef.value = el as { $el?: HTMLElement } | null;
  tableFadeTarget(el);
}

const focusParam = useFocusParam({
  query: () => route.query,
  onFocus: (policyId) => {
    highlightedPolicyId.value = policyId;
  },
});

function rowProps(row: Policy): Record<string, unknown> {
  return {
    "data-policy-id": row.id,
    class: row.id === highlightedPolicyId.value ? "policy-row-focus" : undefined,
  };
}

async function scrollToHighlighted(): Promise<void> {
  if (!highlightedPolicyId.value) return;
  for (let hop = 0; hop < 5; hop += 1) {
    await nextTick();
    const root = tableRef.value?.$el as HTMLElement | undefined;
    const anchor = root
      ? Array.from(root.querySelectorAll<HTMLElement>("[data-policy-id]")).find(
          (el) => el.dataset.policyId === highlightedPolicyId.value,
        )
      : undefined;
    if (anchor) {
      anchor.scrollIntoView({ block: "center" });
      return;
    }
  }
}

const listTitle = computed(() => t("policies.listTitle"));

async function reloadList() {
  try {
    await policiesStore.refresh();
  } catch {
    return;
  }
  await scrollToHighlighted();
}

onMounted(() => {
  focusParam.consume();
  void reloadList();
});
</script>

<template>
  <div class="viewport-table-view viewport-gap-16">
    <NCard size="small">
      <NSpace justify="space-between" align="center">
        <NSpace align="center" :size="12">
          <NInput
            v-model:value="searchTerm"
            clearable
            :placeholder="t('policies.searchPlaceholder')"
            style="width: 240px"
            data-testid="policy-search"
          />
          <NRadioGroup v-model:value="statusFilter" size="small" data-testid="policy-status-filter">
            <NRadioButton value="all">{{ t("policies.statusFilter.all") }}</NRadioButton>
            <NRadioButton value="active">{{ t("policies.statusFilter.active") }}</NRadioButton>
            <NRadioButton value="expired">{{ t("policies.statusFilter.expired") }}</NRadioButton>
          </NRadioGroup>
          <span data-testid="policy-summary">
            {{
              t("policies.summaryLine", {
                count: policiesStore.policies.length,
                expiring: expiringSoonCount,
              })
            }}
          </span>
        </NSpace>
        <NSpace align="center" :size="8">
          <NButton secondary data-testid="policy-manage-insurers" @click="goInsurers">
            {{ t("policies.manageInsurers") }}
          </NButton>
          <NButton type="primary" data-testid="policy-new" @click="openCreate">
            {{ t("policies.newButton") }}
          </NButton>
        </NSpace>
      </NSpace>
    </NCard>

    <NCard :title="listTitle" size="small" class="viewport-table-card">
      <NAlert
        v-if="policiesStore.status === 'error'"
        type="warning"
        :bordered="false"
        style="margin-bottom: 12px"
      >
        <NSpace align="center" :size="8">
          <span>{{ policiesStore.error }}</span>
          <NButton
            size="tiny"
            quaternary
            type="warning"
            data-testid="policies-retry"
            @click="reloadList"
          >
            {{ t("common.retry") }}
          </NButton>
        </NSpace>
      </NAlert>
      <NDataTable
        :ref="setTableRef"
        :class="[H_OVERFLOW_HOST_CLASS, tableFadeClass]"
        :columns="columns"
        :data="displayedPolicies"
        :loading="policiesStore.status === 'loading'"
        :row-props="rowProps"
        :bordered="false"
        size="small"
        :flex-height="!isMobileTier"
        :scroll-x="tableScrollX"
      >
        <template #empty>
          <span
            v-if="policiesStore.status === 'ready' && policiesStore.policies.length === 0"
            data-testid="policy-empty-guide"
            >{{ t("policies.emptyGuide") }}</span
          >
        </template>
      </NDataTable>
    </NCard>

    <!-- 新建/编辑弹窗（同一表单组件双模式，遮罩点击不关：AppModal 默认语义，
         ADR-0035）。显示由「意图非空」派生（无独立 show 布尔），关闭（✕ /
         ESC / 取消 / 保存成功）统一经工厂清回 null 终态；序号作 key 强制重建
         （ADR-0072）。 -->
    <PolicyFormModal
      :key="formSeq"
      :show="formIntent !== null"
      :editing="formIntent?.mode === 'edit' ? formIntent.policy : null"
      @update:show="(v: boolean) => (v ? undefined : closeForm())"
    />
  </div>
</template>

<style>
tr.policy-row-focus > td {
  background-color: rgba(245, 158, 11, 0.16);
}
</style>
