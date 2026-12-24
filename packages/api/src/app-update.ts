import type { UpdateCheckOutcome, UpdateDownloadOutcome, UpdateSurface } from "@ledger/types";
import { invoke } from "./invoke";

export const appUpdateApi = {
  checkForUpdates: () => invoke<UpdateCheckOutcome>("check_for_updates"),
  setAutoUpdateEnabled: (enabled: boolean) => invoke<void>("set_auto_update_enabled", { enabled }),
  getUpdateSurface: () => invoke<UpdateSurface>("get_update_surface"),
  downloadUpdate: () => invoke<UpdateDownloadOutcome>("download_update"),
  installUpdate: () => invoke<void>("install_update"),
};
