import { invoke as tauriInvoke, type InvokeArgs } from "@tauri-apps/api/core";
import { trackBusy } from "./globalBusy";

export const invoke = <T>(cmd: string, args?: InvokeArgs): Promise<T> =>
  args === undefined ? trackBusy(tauriInvoke<T>(cmd)) : trackBusy(tauriInvoke<T>(cmd, args));
