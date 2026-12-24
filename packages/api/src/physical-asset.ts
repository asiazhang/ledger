import type {
  PhysicalAsset,
  PhysicalAssetDisposeInput,
  PhysicalAssetInput,
  PhysicalAssetList,
  PhysicalAssetUpdateInput,
  PhysicalAssetValuationInput,
} from "@ledger/types";
import { invoke } from "./invoke";

export const physicalAssetApi = {
  listPhysicalAssets: (status?: string) =>
    invoke<PhysicalAssetList>("list_physical_assets", { status: status ?? null }),
  getPhysicalAsset: (id: string) => invoke<PhysicalAsset>("get_physical_asset", { id }),
  createPhysicalAsset: (input: PhysicalAssetInput) =>
    invoke<string>("create_physical_asset", { input }),
  updatePhysicalAsset: (id: string, input: PhysicalAssetUpdateInput) =>
    invoke<void>("update_physical_asset", { id, input }),
  updatePhysicalAssetValuation: (id: string, input: PhysicalAssetValuationInput) =>
    invoke<void>("update_physical_asset_valuation", { id, input }),
  disposePhysicalAsset: (id: string, input: PhysicalAssetDisposeInput) =>
    invoke<void>("dispose_physical_asset", { id, input }),
  deletePhysicalAsset: (id: string) => invoke<void>("delete_physical_asset", { id }),
};
