import type { ItemDailyCost, ItemDisposeInput, ItemInput, ItemWithDailyCost } from "@ledger/types";
import { invoke } from "./invoke";

export const itemApi = {
  listItems: () => invoke<ItemWithDailyCost[]>("list_items"),
  calculateItemCost: (id: string, referenceDate?: string | null) =>
    invoke<ItemDailyCost>("calculate_item_cost", { id, referenceDate: referenceDate ?? null }),
  createItem: (input: ItemInput) => invoke<string>("create_item", { input }),
  updateItem: (id: string, input: ItemInput) => invoke<void>("update_item", { id, input }),
  disposeItem: (id: string, input: ItemDisposeInput) => invoke<void>("dispose_item", { id, input }),
  deleteItem: (id: string) => invoke<void>("delete_item", { id }),
};
