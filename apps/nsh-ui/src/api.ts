import {
  LedgerAccounts,
  LedgerAgent,
  LedgerBackup,
  LedgerBook,
  LedgerBudget,
  LedgerCategories,
  LedgerCrossBook,
  LedgerCurrencies,
  LedgerDashboard,
  LedgerDataLocation,
  LedgerEncryption,
  LedgerFinancialFreedom,
  LedgerInsurer,
  LedgerInvestment,
  LedgerItem,
  LedgerLoan,
  LedgerMerchants,
  LedgerPension,
  LedgerPhysicalAsset,
  LedgerPolicy,
  LedgerReports,
  LedgerRuntime,
  LedgerSavingsGoal,
  LedgerScheduled,
  LedgerSettings,
  LedgerSync,
  LedgerSyncChannel,
  LedgerTransactions,
  NativeBridge,
} from "ledger-native";
import { errorCodeOf, errorMessage } from "./errors";

export {
  LedgerAccounts,
  LedgerAgent,
  LedgerBackup,
  LedgerBook,
  LedgerBudget,
  LedgerCategories,
  LedgerCrossBook,
  LedgerCurrencies,
  LedgerDashboard,
  LedgerDataLocation,
  LedgerEncryption,
  LedgerFinancialFreedom,
  LedgerInsurer,
  LedgerInvestment,
  LedgerItem,
  LedgerLoan,
  LedgerMerchants,
  LedgerPension,
  LedgerPhysicalAsset,
  LedgerPolicy,
  LedgerReports,
  LedgerRuntime,
  LedgerSavingsGoal,
  LedgerScheduled,
  LedgerSettings,
  LedgerSync,
  LedgerSyncChannel,
  LedgerTransactions,
  NativeBridge,
};

export interface NativeEvent {
  seq: number;
  event: string;
  payload: unknown;
}

export interface EventBatch {
  seq: number;
  events: NativeEvent[];
}

export interface NormalizedNativeError {
  code: string | null;
  message: string;
  raw: unknown;
}

export function normalizeNativeError(err: unknown): NormalizedNativeError {
  return {
    code: errorCodeOf(err),
    message: errorMessage(err),
    raw: err,
  };
}

export interface CancelToken {
  cancelled: () => boolean;
  cancel: () => void;
}

export function createCancelToken(): CancelToken {
  let flag = false;
  return {
    cancelled: () => flag,
    cancel: () => {
      flag = true;
    },
  };
}

export interface LatestWins {
  run: <T>(work: () => Promise<T>) => Promise<{ stale: true } | { stale: false; value: T }>;
  cancel: () => void;
  currentVersion: () => number;
}

export function createLatestWins(): LatestWins {
  let version = 0;
  return {
    run: async <T>(work: () => Promise<T>) => {
      version += 1;
      const ticket = version;
      const value = await work();
      if (ticket !== version) {
        return { stale: true };
      }
      return { stale: false, value };
    },
    cancel: () => {
      version += 1;
    },
    currentVersion: () => version,
  };
}

export type LedgerEventHandler = (event: NativeEvent) => void;

export function subscribeLedgerEvents(
  onEvent: LedgerEventHandler,
  options?: { initialSeq?: number; pollTimeoutMs?: number },
): () => void {
  let stopped = false;
  let cursor = options?.initialSeq ?? LedgerRuntime.latestEventSeq();
  const timeoutMs = options?.pollTimeoutMs ?? 15_000;

  const pump = async () => {
    while (!stopped) {
      try {
        const batch = (await LedgerRuntime.waitEvents(cursor, timeoutMs)) as EventBatch;
        if (stopped) return;
        if (batch && typeof batch.seq === "number" && batch.seq > cursor) {
          cursor = batch.seq;
        }
        if (batch && Array.isArray(batch.events)) {
          for (const item of batch.events) {
            if (stopped) return;
            onEvent(item);
          }
        }
      } catch {
        if (stopped) return;
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 250);
        });
      }
    }
  };

  void pump();
  return () => {
    stopped = true;
  };
}

export type NativeResult<T> = { ok: true; value: T } | { ok: false; error: NormalizedNativeError };

export async function callNative<T>(work: () => Promise<T>): Promise<NativeResult<T>> {
  try {
    const value = await work();
    return { ok: true, value };
  } catch (err) {
    return { ok: false, error: normalizeNativeError(err) };
  }
}
