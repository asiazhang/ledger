export type ApiServerStatus =
  | { address: string; state: "starting"; locked: boolean }
  | { address: string; state: "running"; locked: boolean }
  | { address: string; state: "failed"; reason: string; locked: boolean };

export const API_SERVER_STATUS_EVENT = "ledger:api-server-status";
