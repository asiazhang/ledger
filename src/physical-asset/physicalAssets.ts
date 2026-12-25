import { defineStore } from "pinia";
import { ref } from "vue";
import { api } from "@ledger/api";
import { createPushFirstList } from "@/composables/push-first-list";
import type {
  PhysicalAsset,
  PhysicalAssetDisposeInput,
  PhysicalAssetInput,
  PhysicalAssetList,
  PhysicalAssetUpdateInput,
  PhysicalAssetValuationInput,
} from "@ledger/types";

export type PhysicalAssetStatusFilter = "all" | "holding" | "disposed";

function compareAssets(a: PhysicalAsset, b: PhysicalAsset): number {
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

async function fetchPhysicalAssetList(
  filter: PhysicalAssetStatusFilter,
): Promise<PhysicalAssetList> {
  if (filter !== "all") {
    return api.listPhysicalAssets(filter);
  }
  const [holding, disposed] = await Promise.all([
    api.listPhysicalAssets("holding"),
    api.listPhysicalAssets("disposed"),
  ]);
  return {
    assets: [...holding.assets, ...disposed.assets].sort(compareAssets),
    holding_total_native_cents: holding.holding_total_native_cents,
    native_currency: holding.native_currency,
  };
}

export const usePhysicalAssetsStore = defineStore("physicalAssets", () => {
  const assets = ref<PhysicalAsset[]>([]);
  const holdingTotalNativeCents = ref(0);
  const nativeCurrency = ref("");
  const statusFilter = ref<PhysicalAssetStatusFilter>("holding");

  const { status, error, version, refresh, invalidate } = createPushFirstList(
    () => fetchPhysicalAssetList(statusFilter.value),
    (list) => {
      assets.value = list.assets;
      holdingTotalNativeCents.value = list.holding_total_native_cents;
      nativeCurrency.value = list.native_currency;
    },
  );

  async function setStatusFilter(filter: PhysicalAssetStatusFilter): Promise<void> {
    if (statusFilter.value === filter) return;
    statusFilter.value = filter;
    invalidate();
    await refresh();
  }

  async function create(input: PhysicalAssetInput): Promise<string> {
    const id = await api.createPhysicalAsset(input);
    if (statusFilter.value === "disposed") {
      statusFilter.value = "holding";
      invalidate();
    }
    await refresh().catch(() => {});
    return id;
  }

  async function update(id: string, input: PhysicalAssetUpdateInput): Promise<void> {
    await api.updatePhysicalAsset(id, input);
    await refresh().catch(() => {});
  }

  async function updateValuation(id: string, input: PhysicalAssetValuationInput): Promise<void> {
    await api.updatePhysicalAssetValuation(id, input);
    await refresh().catch(() => {});
  }

  async function dispose(id: string, input: PhysicalAssetDisposeInput): Promise<void> {
    await api.disposePhysicalAsset(id, input);
    await refresh().catch(() => {});
  }

  async function remove(id: string): Promise<void> {
    await api.deletePhysicalAsset(id);
    await refresh().catch(() => {});
  }

  return {
    assets,
    holdingTotalNativeCents,
    nativeCurrency,
    status,
    error,
    version,
    statusFilter,
    refresh,
    setStatusFilter,
    create,
    update,
    updateValuation,
    dispose,
    remove,
  };
});
