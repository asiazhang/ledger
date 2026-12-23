<script setup lang="ts">
import { h, ref, computed, onMounted, watch } from "vue";
import {
  NAlert,
  NButton,
  NCard,
  NCheckbox,
  NDataTable,
  NForm,
  NFormItem,
  NInput,
  NSpace,
  NTag,
  useMessage,
  type DataTableColumn,
  type PaginationProps,
} from "naive-ui";
import { PAGE_SIZE_OPTIONS } from "@ledger/utils/pagination";
import AppPopconfirm from "@ledger/ui-kit/AppPopconfirm.vue";
import InsurerEditModal from "@/policy/InsurerEditModal.vue";
import { api } from "@ledger/api";
import { useReferenceStore } from "@/stores/reference";
import { usePoliciesStore } from "@/policy/policies";
import { useModalIntent } from "@ledger/modal-intent";
import { matchLabel } from "@ledger/utils/pinyin-filter";
import { errorMessage } from "@ledger/utils/errors";
import { t } from "@ledger/i18n";
import { useWindowTier } from "@ledger/window-tier";
import type { Insurer, InsurerInput } from "@ledger/types";

const reference = useReferenceStore();
const policiesStore = usePoliciesStore();
const message = useMessage();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const rows = computed<Insurer[]>(() => reference.insurers);

const showDeleted = ref(false);

const deletedRows = computed<Insurer[]>(() => [...reference.deletedInsurers.values()]);

const searchTerm = ref("");

const policyCountByInsurer = computed(() => {
  const counts = new Map<string, number>();
  for (const p of policiesStore.policies)
    counts.set(p.insurer_id, (counts.get(p.insurer_id) ?? 0) + 1);
  return counts;
});

const currentPage = ref(1);
const pageSize = ref(10);
const pagination = computed<PaginationProps>(() => ({
  page: currentPage.value,
  pageSize: pageSize.value,
  showSizePicker: true,
  showQuickJumper: true,
  pageSizes: PAGE_SIZE_OPTIONS,
  onChange: (p: number) => {
    currentPage.value = p;
  },
  onUpdatePageSize: (size: number) => {
    pageSize.value = size;
    currentPage.value = 1;
  },
}));

watch([searchTerm, showDeleted], () => {
  currentPage.value = 1;
});

onMounted(() => {
  void policiesStore.refresh().catch(() => {});
});

const displayRows = computed<Insurer[]>(() => {
  const base = showDeleted.value ? [...rows.value, ...deletedRows.value] : rows.value;
  return base.filter((i) => matchLabel(searchTerm.value, i.name));
});

const name = ref("");

const adding = ref(false);

async function addInsurer() {
  if (adding.value) return;
  const trimmed = name.value.trim();
  if (!trimmed) {
    message.warning(t("policies.insurers.msg.nameRequired"));
    return;
  }
  const input: InsurerInput = { name: trimmed };
  adding.value = true;
  try {
    await api.createInsurer(input);
    message.success(t("policies.insurers.msg.added"));
    name.value = "";
  } catch (e) {
    message.error(t("policies.insurers.msg.addFailed", { msg: errorMessage(e) }));
  } finally {
    adding.value = false;
  }
}

interface InsurerEditIntent {
  insurer: Insurer;
}

const {
  intent: editIntent,
  seq: editSeq,
  open: openEditIntent,
  close: closeEdit,
} = useModalIntent<InsurerEditIntent>();

function openEdit(insurer: Insurer) {
  openEditIntent({ insurer });
}

const deleting = ref(false);

async function removeInsurer(id: string) {
  if (deleting.value) return;
  deleting.value = true;
  try {
    await api.deleteInsurer(id);
    message.success(t("policies.insurers.msg.deleted"));
  } catch (e) {
    message.error(t("policies.insurers.msg.deleteFailed", { msg: errorMessage(e) }));
  } finally {
    deleting.value = false;
  }
}

const columns: DataTableColumn<Insurer>[] = [
  {
    title: () => t("policies.insurers.columns.name"),
    key: "name",
    ellipsis: { tooltip: true },
    render: (i) =>
      i.is_deleted
        ? h(NSpace, { size: "small", align: "center", wrap: false }, () => [
            h("span", i.name),
            h(NTag, { size: "small", bordered: false }, () => t("policies.insurers.deletedTag")),
          ])
        : i.name,
  },
  {
    title: () => t("policies.insurers.columns.policyCount"),
    key: "policy_count",
    width: 100,
    align: "right",
    className: "tabular-nums",
    sorter: (a, b) =>
      (policyCountByInsurer.value.get(a.id) ?? 0) - (policyCountByInsurer.value.get(b.id) ?? 0),
    render: (i) => String(policyCountByInsurer.value.get(i.id) ?? 0),
  },
  {
    title: () => t("policies.insurers.columns.actions"),
    key: "actions",
    width: 140,
    render: (i) =>
      i.is_deleted
        ? null
        : h(NSpace, { size: "small" }, () => [
            h(
              NButton,
              { size: "tiny", quaternary: true, type: "primary", onClick: () => openEdit(i) },
              () => t("policies.insurers.rowActions.edit"),
            ),
            h(
              AppPopconfirm,
              {
                onPositiveClick: () => removeInsurer(i.id),
                positiveButtonProps: { loading: deleting.value, disabled: deleting.value },
              },
              {
                default: () => t("policies.insurers.deleteConfirm"),
                trigger: () =>
                  h(NButton, { size: "tiny", type: "error", quaternary: true }, () =>
                    t("policies.insurers.rowActions.delete"),
                  ),
              },
            ),
          ]),
  },
];
</script>

<template>
  <div class="viewport-table-view viewport-gap-16">
    <NCard :title="t('policies.insurers.addTitle')" size="small">
      <NForm label-placement="left" :show-feedback="false" inline size="small">
        <NFormItem :label="t('policies.insurers.form.name')">
          <NInput
            v-model:value="name"
            :placeholder="t('policies.insurers.form.namePlaceholder')"
            :style="{ width: isMobileTier ? '100%' : '160px' }"
            @keyup.enter="addInsurer"
          />
        </NFormItem>
        <NButton type="primary" :loading="adding" :disabled="adding" @click="addInsurer">{{
          t("policies.insurers.form.add")
        }}</NButton>
      </NForm>
    </NCard>

    <NCard :title="t('policies.insurers.listTitle')" size="small" class="viewport-table-card">
      <NAlert
        v-if="reference.status === 'error'"
        type="warning"
        :bordered="false"
        style="margin-bottom: 12px"
      >
        <NSpace align="center" :size="8">
          <span>{{ reference.error }}</span>
          <NButton
            size="tiny"
            quaternary
            type="warning"
            data-testid="insurers-retry"
            @click="() => void reference.refresh().catch(() => {})"
          >
            {{ t("common.retry") }}
          </NButton>
        </NSpace>
      </NAlert>
      <div class="viewport-table-card-body">
        <NSpace align="center">
          <NInput
            v-model:value="searchTerm"
            clearable
            :placeholder="t('policies.insurers.searchPlaceholder')"
            style="width: 240px"
          />
          <NCheckbox v-model:checked="showDeleted">
            {{ t("policies.insurers.showDeleted") }}
          </NCheckbox>
        </NSpace>
        <div class="viewport-table-slot">
          <NDataTable
            :columns="columns"
            :data="displayRows"
            :loading="reference.status === 'loading'"
            :pagination="pagination"
            :bordered="false"
            size="small"
            :flex-height="!isMobileTier"
            :row-key="(i: Insurer) => i.id"
          >
            <template #empty>
              <span v-if="searchTerm.trim()" data-testid="insurer-empty-search-guide">
                {{ t("policies.insurers.emptySearchGuide", { term: searchTerm.trim() }) }}
              </span>
              <span v-else data-testid="insurer-empty-guide">
                {{ t("policies.insurers.emptyGuide") }}
              </span>
            </template>
          </NDataTable>
        </div>
      </div>
    </NCard>

    <!-- 保司编辑弹窗。显示由「意图非空」派生（无独立 show 布尔），关闭（✕ / ESC /
         取消 / 保存成功）统一经工厂清回 null 终态；序号作 key 强制重建（ADR-0072）。 -->
    <InsurerEditModal
      :key="editSeq"
      :show="editIntent !== null"
      :insurer="editIntent?.insurer ?? null"
      @update:show="(v: boolean) => (v ? undefined : closeEdit())"
    />
  </div>
</template>
