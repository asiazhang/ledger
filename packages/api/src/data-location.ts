import type { DataLocationChangeOutcome, DataLocationInfo } from "@ledger/types";
import { invoke } from "./invoke";

export const dataLocationApi = {
  getDataLocationInfo: () => invoke<DataLocationInfo>("get_data_location_info"),
  submitDataLocationChange: (targetDir: string, adoptExisting: boolean) =>
    invoke<DataLocationChangeOutcome>("submit_data_location_change", {
      targetDir,
      adoptExisting,
    }),
  restoreDefaultDataLocation: (adoptExisting: boolean) =>
    invoke<DataLocationChangeOutcome>("restore_default_data_location", { adoptExisting }),
};
