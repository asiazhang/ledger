import { signal } from "nsh";
import { createLatestWins } from "../../api";
import { errorMessage } from "../../errors";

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
): ReportSlot<T> {
  const data = signal<T>(initial);
  const loading = signal(false);
  const error = signal<string | null>(null);
  const wins = createLatestWins();
  let settledKey: string | null = null;
  let inFlight = 0;

  async function execute(): Promise<void> {
    const requestedKey = keyFn();
    inFlight += 1;
    loading.set(true);
    error.set(null);
    try {
      const outcome = await wins.run(task);
      if (outcome.stale) return;
      data.set(outcome.value);
      settledKey = requestedKey;
    } catch (err) {
      if (settledKey === null || settledKey !== requestedKey) {
        data.set(initial);
        settledKey = null;
      }
      error.set(errorMessage(err));
    } finally {
      inFlight -= 1;
      if (inFlight === 0) {
        loading.set(false);
      }
    }
  }

  async function ensure(): Promise<void> {
    const key = keyFn();
    if (inFlight === 0 && settledKey === key && error() === null) return;
    await execute();
  }

  async function retry(): Promise<void> {
    await execute();
  }

  function reset(): void {
    wins.cancel();
    settledKey = null;
    inFlight = 0;
    data.set(initial);
    loading.set(false);
    error.set(null);
  }

  return { data, loading, error, ensure, retry, reset };
}
