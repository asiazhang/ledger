import type {
  ParkedOpInfo,
  SyncBootstrapOutcome,
  SyncChannelConfig,
  SyncChannelConfigInput,
  SyncCheckpointInfo,
  SyncCheckpointPublished,
  SyncRoundReport,
  SyncStatus,
} from "@ledger/types";
import { invoke } from "./invoke";

export const syncApi = {
  getSyncStatus: () => invoke<SyncStatus>("get_sync_status"),
  syncNow: (passphrase?: string) =>
    invoke<SyncRoundReport>("sync_now", { passphrase: passphrase || null }),
  getParkedOps: () => invoke<ParkedOpInfo[]>("get_parked_ops"),
  getSyncChannelConfig: () => invoke<SyncChannelConfig>("get_sync_channel_config"),
  setSyncChannelConfig: (config: SyncChannelConfigInput) =>
    invoke<void>("set_sync_channel_config", { config }),
  testSyncChannelConnection: (config: SyncChannelConfigInput) =>
    invoke<void>("test_sync_channel_connection", { config }),
  getSyncChannelCheckpoint: () => invoke<SyncCheckpointInfo | null>("get_sync_channel_checkpoint"),
  publishSyncCheckpoint: (passphrase?: string) =>
    invoke<SyncCheckpointPublished>("publish_sync_checkpoint", { passphrase: passphrase || null }),
  bootstrapSyncFromChannel: (passphrase?: string) =>
    invoke<SyncBootstrapOutcome>("bootstrap_sync_from_channel", { passphrase: passphrase || null }),
};
