import { signal } from "nsh";
import { createLatestWins } from "../../api";
import { errorMessage } from "../../errors";

export interface ReportSlotCache<T> {
  read: (key: string) => T | undefined;
  write: (key: string, value: T, epoch: number) => void;
  epoch: () => number;
}

export interface ReportSlot<T> {
  readonly data: () => T;
  readonly loading: () => boolean;
  readonly error: () => string | null;
  ensure: () => Promise<void>;
  retry: () => Promise<void>;
  reset: () => void;
}

export function createReportSlot<T>(
  initial: T,
  keyFn: () => string,
  task: () => Promise<T>,
  cache?: ReportSlotCache<T>,
): ReportSlot<T> {
  const initialKey = keyFn();
  const initialCached = cache?.read(initialKey);
  const data = signal<T>(initialCached !== undefined ? initialCached : initial);
  const loading = signal(false);
  const error = signal<string | null>(null);
  const wins = createLatestWins();
  let settledKey: string | null = null;
  let hydratedKey: string | null = initialCached !== undefined ? initialKey : null;
  let inFlight = 0;
  let visibleInFlight = 0;
  let resetGen = 0;

  async function execute(silent: boolean): Promise<void> {
    const requestedKey = keyFn();
    const reqEpoch = cache?.epoch() ?? 0;
    const gen = resetGen;
    const cachedValue = cache?.read(requestedKey);
    const hasCached = cachedValue !== undefined;
    if (hasCached && settledKey !== requestedKey && hydratedKey !== requestedKey) {
      data.set(cachedValue);
      hydratedKey = requestedKey;
    } else if (!hasCached && hydratedKey !== null && hydratedKey !== requestedKey) {
      hydratedKey = null;
    }
    const showLoading = !silent;
    inFlight += 1;
    if (showLoading) {
      visibleInFlight += 1;
      loading.set(true);
    }
    error.set(null);
    try {
      const outcome = await wins.run(task);
      if (outcome.stale) return;
      if (gen !== resetGen || (cache && cache.epoch() !== reqEpoch)) return;
      data.set(outcome.value);
      settledKey = requestedKey;
      hydratedKey = requestedKey;
      cache?.write(requestedKey, outcome.value, reqEpoch);
    } catch (err) {
      if (gen !== resetGen || (cache && cache.epoch() !== reqEpoch)) return;
      if ((settledKey === null || settledKey !== requestedKey) && hydratedKey !== requestedKey) {
        data.set(initial);
        settledKey = null;
      }
      error.set(errorMessage(err));
    } finally {
      if (gen === resetGen) {
        inFlight -= 1;
        if (showLoading) {
          visibleInFlight = Math.max(0, visibleInFlight - 1);
        }
        if (visibleInFlight === 0) {
          loading.set(false);
        }
      }
    }
  }

  async function ensure(): Promise<void> {
    const key = keyFn();
    if (inFlight === 0 && settledKey === key && error() === null) return;
    const hasCached = cache?.read(key) !== undefined;
    await execute(hasCached);
  }

  async function retry(): Promise<void> {
    await execute(false);
  }

  function reset(): void {
    wins.cancel();
    resetGen += 1;
    settledKey = null;
    hydratedKey = null;
    inFlight = 0;
    visibleInFlight = 0;
    data.set(initial);
    loading.set(false);
    error.set(null);
  }

  return { data, loading, error, ensure, retry, reset };
}
