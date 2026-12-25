<script setup lang="ts">
import { h, computed, onMounted, ref } from "vue";
import {
  NAlert,
  NCard,
  NButton,
  NDataTable,
  NInput,
  NRadioButton,
  NRadioGroup,
  NSkeleton,
  NSpace,
  NTag,
  NText,
  useMessage,
  type DataTableColumns,
} from "naive-ui";
import { toastError } from "@ledger/loadable";
import { createLatestWins } from "@ledger/latest-wins";
import { dayDiff, todayStr } from "@ledger/utils/date";
import { errorMessage } from "@ledger/utils/errors";
import { pinyinFilter } from "@ledger/utils/pinyin-filter";
import { formatAmount } from "@ledger/money";
import { t } from "@ledger/i18n";
import PhysicalAssetFormModal from "@/physical-asset/PhysicalAssetFormModal.vue";
import PhysicalAssetValuationModal from "@/physical-asset/PhysicalAssetValuationModal.vue";
import PhysicalAssetDisposeModal from "@/physical-asset/PhysicalAssetDisposeModal.vue";
import MobileRowActions, { type MobileRowAction } from "@/components/MobileRowActions.vue";
import AppPopconfirm from "@ledger/ui-kit/AppPopconfirm.vue";
import { useModalIntent } from "@ledger/modal-intent";
import { useWindowTier } from "@ledger/window-tier";
import { useInputMode } from "@/composables/useInputMode";
import {
  usePhysicalAssetsStore,
  type PhysicalAssetStatusFilter,
} from "@/physical-asset/physicalAssets";
import { useReferenceStore } from "@/stores/reference";
import { sumFixedColumnWidths } from "@ledger/utils/table";
import InfoTip from "@/components/InfoTip.vue";
import type { PhysicalAsset } from "@ledger/types";

const STALE_VALUATION_DAYS = 90;

const physicalAssetsStore = usePhysicalAssetsStore();
const message = useMessage();
const reference = useReferenceStore();

const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");
const inputMode = useInputMode();
const useCompactActions = computed(() => inputMode.value === "touch" || isMobileTier.value);
const searchQuery = ref("");

const filteredAssets = computed(() => {
  const q = searchQuery.value.trim();
  if (!q) return physicalAssetsStore.assets;
  return physicalAssetsStore.assets.filter((asset) =>
    pinyinFilter(q, { label: asset.name, value: asset.id }),
  );
});

type PhysicalAssetFormIntent = { mode: "create" } | { mode: "edit"; asset: PhysicalAsset };

const {
  intent: formIntent,
  seq: formSeq,
  open: openFormIntent,
  close: closeForm,
} = useModalIntent<PhysicalAssetFormIntent>();

interface PhysicalAssetValuationIntent {
  asset: PhysicalAsset;
}

const {
  intent: valuationIntent,
  seq: valuationSeq,
  open: openValuationIntent,
  close: closeValuation,
} = useModalIntent<PhysicalAssetValuationIntent>();

interface PhysicalAssetDisposeIntent {
  asset: PhysicalAsset;
}

const {
  intent: disposeIntent,
  seq: disposeSeq,
  open: openDisposeIntent,
  close: closeDispose,
} = useModalIntent<PhysicalAssetDisposeIntent>();

function openCreate() {
  openFormIntent({ mode: "create" });
}

function openEdit(asset: PhysicalAsset) {
  openFormIntent({ mode: "edit", asset });
}

function openUpdateValuation(asset: PhysicalAsset) {
  openValuationIntent({ asset });
}

function openDispose(asset: PhysicalAsset) {
  openDisposeIntent({ asset });
}

const deletingId = ref<string | null>(null);
const deleteWins = createLatestWins();

async function removeAsset(id: string) {
  if (deletingId.value === id) return;
  const myToken = deleteWins.begin();
  deletingId.value = id;
  try {
    await physicalAssetsStore.remove(id);
    if (!myToken.isStale()) {
      message.success(t("physicalAssets.msg.deleted"));
    }
  } catch (e) {
    if (!myToken.isStale()) {
      toastError(t("physicalAssets.msg.deleteFailed", { msg: errorMessage(e) }));
    }
  } finally {
    if (!myToken.isStale()) {
      deletingId.value = null;
    }
  }
}

async function reloadList() {
  try {
    await physicalAssetsStore.refresh();
  } catch {
    return;
  }
}

const holdingTotalLoading = computed(
  () =>
    (physicalAssetsStore.status === "idle" || physicalAssetsStore.status === "loading") &&
    physicalAssetsStore.version === 0,
);

const holdingTotalReady = computed(
  () =>
    physicalAssetsStore.status !== "error" &&
    physicalAssetsStore.version > 0 &&
    physicalAssetsStore.nativeCurrency !== "",
);

const holdingTotalText = computed(() =>
  formatAmount(
    physicalAssetsStore.holdingTotalNativeCents,
    reference.getCurrency(physicalAssetsStore.nativeCurrency),
  ),
);

function renderValuationDate(row: PhysicalAsset) {
  const dateStr = row.current_valuation_date;
  if (!dateStr) return "—";
  const daysAgo = dayDiff(todayStr(), dateStr);
  if (daysAgo === null || daysAgo < 0) return dateStr;
  const isStale = row.status === "holding" && daysAgo >= STALE_VALUATION_DAYS;
  const ageLabel =
    daysAgo === 0
      ? t("physicalAssets.valuationAge.today")
      : t("physicalAssets.valuationAge.daysAgo", { n: daysAgo });
  return h(NSpace, { size: 6, align: "center", wrap: false }, () => [
    h("span", dateStr),
    h(
      NText,
      {
        depth: isStale ? undefined : 3,
        type: isStale ? "warning" : undefined,
        style: "font-size: 12px",
        title: isStale ? t("physicalAssets.valuationAge.staleTitle", { n: daysAgo }) : undefined,
        "data-testid": isStale ? "physical-asset-valuation-stale" : undefined,
      },
      () => ageLabel,
    ),
  ]);
}

function rowActions(row: PhysicalAsset): MobileRowAction[] {
  const actions: MobileRowAction[] = [];
  if (row.status === "holding") {
    actions.push({
      key: "update-valuation",
      label: t("physicalAssets.actions.updateValuation"),
      testId: "physical-asset-update-valuation",
      run: () => openUpdateValuation(row),
    });
  }
  actions.push({
    key: "edit",
    label: t("physicalAssets.actions.edit"),
    testId: "physical-asset-edit",
    run: () => openEdit(row),
  });
  actions.push({
    key: "dispose",
    label:
      row.status === "holding"
        ? t("physicalAssets.actions.dispose")
        : t("physicalAssets.actions.disposeInfo"),
    testId: "physical-asset-dispose",
    run: () => openDispose(row),
  });
  actions.push({
    key: "delete",
    label: t("physicalAssets.actions.delete"),
    danger: true,
    disabled: deletingId.value === row.id,
    confirm: t("physicalAssets.deleteConfirm"),
    testId: "physical-asset-delete",
    run: () => {
      void removeAsset(row.id);
    },
  });
  return actions;
}

const columns = computed<DataTableColumns<PhysicalAsset>>(() => {
  const filter = physicalAssetsStore.statusFilter;
  const cols: DataTableColumns<PhysicalAsset> = [
    {
      title: () => t("physicalAssets.columns.name"),
      key: "name",
      minWidth: 160,
      ellipsis: { tooltip: true },
      sorter: (a, b) => a.name.localeCompare(b.name),
    },
    {
      title: () => t("physicalAssets.columns.valuation"),
      key: "current_valuation_native_cents",
      width: 130,
      align: "right",
      className: "tabular-nums",
      sorter: (a, b) =>
        (a.current_valuation_native_cents ?? -1) - (b.current_valuation_native_cents ?? -1),
      render: (row) =>
        row.current_valuation_native_cents !== null
          ? formatAmount(
              row.current_valuation_native_cents,
              reference.getCurrency(row.native_currency),
            )
          : "—",
    },
    {
      title: () => t("physicalAssets.columns.valuationDate"),
      key: "current_valuation_date",
      width: 180,
      sorter: (a, b) =>
        (a.current_valuation_date ?? "").localeCompare(b.current_valuation_date ?? ""),
      render: renderValuationDate,
    },
  ];

  if (filter === "holding") {
    cols.push(
      {
        title: () => t("physicalAssets.columns.purchaseDate"),
        key: "purchase_date",
        width: 120,
        render: (row) => row.purchase_date ?? "—",
      },
      {
        title: () => t("physicalAssets.columns.purchasePrice"),
        key: "purchase_price_cents",
        width: 130,
        align: "right",
        className: "tabular-nums",
        render: (row) =>
          row.purchase_price_cents !== null
            ? formatAmount(
                row.purchase_price_cents,
                reference.getCurrency(row.purchase_currency_code ?? row.native_currency),
              )
            : "—",
      },
    );
  }

  if (filter === "all") {
    cols.push({
      title: () => t("physicalAssets.columns.status"),
      key: "status",
      width: 90,
      render: (row) =>
        h(
          NTag,
          {
            size: "small",
            type: row.status === "holding" ? "success" : "default",
            bordered: false,
          },
          () =>
            row.status === "holding"
              ? t("physicalAssets.status.holding")
              : t("physicalAssets.status.disposed"),
        ),
    });
  }

  if (filter === "all" || filter === "disposed") {
    cols.push({
      title: () => t("physicalAssets.columns.disposal"),
      key: "disposal_date",
      width: 200,
      render: (row) => {
        if (row.status !== "disposed") return "—";
        if (row.disposal_price_cents === null) return row.disposal_date ?? "—";
        const amount = formatAmount(
          row.disposal_price_cents,
          reference.getCurrency(row.disposal_currency_code ?? row.native_currency),
        );
        return `${row.disposal_date ?? "—"} / ${amount}`;
      },
    });
  }

  cols.push(
    useCompactActions.value
      ? {
          title: () => t("physicalAssets.columns.actions"),
          key: "actions",
          width: 64,
          fixed: "right",
          render: (row) =>
            h(MobileRowActions, {
              actions: rowActions(row),
              rowId: row.id,
              ariaLabel: t("physicalAssets.columns.actions"),
            }),
        }
      : {
          title: () => t("physicalAssets.columns.actions"),
          key: "actions",
          width: 240,
          render: (row) =>
            h(NSpace, { size: 4, wrap: false }, () => [
              row.status === "holding"
                ? h(
                    NButton,
                    {
                      size: "tiny",
                      "data-testid": "physical-asset-update-valuation",
                      onClick: () => openUpdateValuation(row),
                    },
                    () => t("physicalAssets.actions.updateValuation"),
                  )
                : null,
              h(
                NButton,
                {
                  size: "tiny",
                  "data-testid": "physical-asset-edit",
                  onClick: () => openEdit(row),
                },
                () => t("physicalAssets.actions.edit"),
              ),
              h(
                NButton,
                {
                  size: "tiny",
                  "data-testid": "physical-asset-dispose",
                  onClick: () => openDispose(row),
                },
                () =>
                  row.status === "holding"
                    ? t("physicalAssets.actions.dispose")
                    : t("physicalAssets.actions.disposeInfo"),
              ),
              h(
                AppPopconfirm,
                { onPositiveClick: () => removeAsset(row.id) },
                {
                  default: () => t("physicalAssets.deleteConfirm"),
                  trigger: () =>
                    h(
                      NButton,
                      {
                        size: "tiny",
                        quaternary: true,
                        type: "error",
                        loading: deletingId.value === row.id,
                        disabled: deletingId.value === row.id,
                        "data-testid": "physical-asset-delete",
                      },
                      () => t("physicalAssets.actions.delete"),
                    ),
                },
              ),
            ]),
        },
  );

  return cols;
});

const tableScrollX = computed(() => sumFixedColumnWidths(columns.value));

const listTitle = computed(() => t("physicalAssets.listTitle"));
const totalLabel = computed(() => t("physicalAssets.holdingTotal"));

const emptyGuideText = computed(() => {
  if (searchQuery.value.trim() && physicalAssetsStore.assets.length > 0) {
    return t("physicalAssets.emptySearchGuide");
  }
  if (physicalAssetsStore.statusFilter === "disposed") {
    return t("physicalAssets.emptyDisposedGuide");
  }
  if (physicalAssetsStore.statusFilter === "all") {
    return t("physicalAssets.emptyAllGuide");
  }
  return t("physicalAssets.emptyGuide");
});

async function onFilterChange(value: string) {
  try {
    await physicalAssetsStore.setStatusFilter(value as PhysicalAssetStatusFilter);
  } catch {
    return;
  }
}

onMounted(() => {
  void reloadList();
});
</script>

<template>
  <div class="viewport-table-view viewport-gap-16">
    <NCard size="small">
      <NSpace justify="space-between" align="center">
        <span>
          {{ totalLabel
          }}<InfoTip
            :text="t('physicalAssets.holdingTotalTip')"
            :aria-label="t('physicalAssets.holdingTotalTipAria')"
            test-id="physical-asset-holding-total-tip"
          />：<strong class="tabular-nums" data-testid="physical-asset-holding-total">
            <NSkeleton
              v-if="holdingTotalLoading"
              text
              style="width: 96px; display: inline-block; vertical-align: middle"
              data-testid="physical-asset-holding-total-loading"
            />
            <template v-else-if="holdingTotalReady">{{ holdingTotalText }}</template>
            <template v-else>—</template>
          </strong>
        </span>
        <NButton type="primary" data-testid="physical-asset-new" @click="openCreate">
          {{ t("physicalAssets.newButton") }}
        </NButton>
      </NSpace>
    </NCard>

    <NCard :title="listTitle" size="small" class="viewport-table-card">
      <template #header-extra>
        <NSpace align="center" :size="8" :wrap="isMobileTier">
          <NInput
            v-model:value="searchQuery"
            size="small"
            clearable
            :placeholder="t('physicalAssets.searchPlaceholder')"
            style="width: 160px"
            data-testid="physical-assets-search"
          />
          <NRadioGroup
            :value="physicalAssetsStore.statusFilter"
            size="small"
            name="physical-asset-status-filter"
            :aria-label="t('physicalAssets.statusFilterAria')"
            data-testid="physical-asset-status-filter"
            @update:value="onFilterChange"
          >
            <NRadioButton value="all">
              {{ t("physicalAssets.status.all") }}
            </NRadioButton>
            <NRadioButton value="holding">
              {{ t("physicalAssets.status.holding") }}
            </NRadioButton>
            <NRadioButton value="disposed">
              {{ t("physicalAssets.status.disposed") }}
            </NRadioButton>
          </NRadioGroup>
        </NSpace>
      </template>
      <NAlert
        v-if="physicalAssetsStore.status === 'error'"
        type="warning"
        :bordered="false"
        style="margin-bottom: 12px"
      >
        <NSpace align="center" :size="8">
          <span>{{ physicalAssetsStore.error }}</span>
          <NButton
            size="tiny"
            quaternary
            type="warning"
            data-testid="physical-assets-retry"
            @click="reloadList"
          >
            {{ t("common.retry") }}
          </NButton>
        </NSpace>
      </NAlert>
      <NDataTable
        :columns="columns"
        :data="filteredAssets"
        :loading="physicalAssetsStore.status === 'loading'"
        :bordered="false"
        size="small"
        :flex-height="!isMobileTier"
        :scroll-x="tableScrollX"
      >
        <template #empty>
          <span
            v-if="physicalAssetsStore.status === 'ready'"
            data-testid="physical-asset-empty-guide"
            >{{ emptyGuideText }}</span
          >
        </template>
      </NDataTable>
    </NCard>

    <!-- 新建 / 编辑弹窗（同一建档表单双模式，编辑态无估值字段，T2）。
         显示由「意图非空」派生（无独立 show 布尔），关闭（✕ / ESC / 取消 /
         保存成功）统一经工厂清回 null 终态；序号作 key 强制重建（ADR-0072）。 -->
    <PhysicalAssetFormModal
      :key="formSeq"
      :show="formIntent !== null"
      :editing="formIntent?.mode === 'edit' ? formIntent.asset : null"
      @update:show="(v: boolean) => (v ? undefined : closeForm())"
    />
    <!-- 更新估值弹窗（T2：追加历史行，旧值保留）。显示由「意图非空」派生
         （无独立 show 布尔），关闭统一经工厂清回 null 终态；序号作 key 强制
         重建（ADR-0072）。 -->
    <PhysicalAssetValuationModal
      :key="valuationSeq"
      :show="valuationIntent !== null"
      :asset="valuationIntent?.asset ?? null"
      @update:show="(v: boolean) => (v ? undefined : closeValuation())"
    />
    <!-- 处置弹窗（T3：状态标记，处置日期必填、处置价可选纯记录）。显示由
         「意图非空」派生（无独立 show 布尔），关闭统一经工厂清回 null 终态；
         序号作 key 强制重建（ADR-0072）。 -->
    <PhysicalAssetDisposeModal
      :key="disposeSeq"
      :show="disposeIntent !== null"
      :asset="disposeIntent?.asset ?? null"
      @update:show="(v: boolean) => (v ? undefined : closeDispose())"
    />
  </div>
</template>
