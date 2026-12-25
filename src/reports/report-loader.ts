import { reactive, ref, type Ref } from "vue";
import { createLatestWins } from "@ledger/latest-wins";
import { useLoadable } from "@ledger/loadable";

export interface ReportSlot<T> {
  readonly data: T;
  readonly loading: boolean;
  readonly error: string | null;
  ensure: () => Promise<void>;
  retry: () => Promise<void>;
}

export function createReportSlot<T>(
  initial: T,
  keyFn: () => string,
  task: () => Promise<T>,
): ReportSlot<T> {
  const data = ref(initial) as Ref<T>;
  const { loading, error, run } = useLoadable(task);
  const wins = createLatestWins();
  let settledKey: string | null = null;
  let inFlight = 0;

  async function execute(): Promise<void> {
    const requestedKey = keyFn();
    const token = wins.begin();
    inFlight += 1;
    try {
      const result = await run();
      if (token.isStale()) return;
      if (result !== null) {
        data.value = result;
        settledKey = requestedKey;
      } else if (error.value !== null) {
        data.value = initial;
        settledKey = null;
      }
    } finally {
      inFlight -= 1;
    }
  }

  async function ensure(): Promise<void> {
    const key = keyFn();
    if (inFlight === 0 && settledKey === key && error.value === null) return;
    await execute();
  }

  async function retry(): Promise<void> {
    await execute();
  }

  return reactive({ data, loading, error, ensure, retry }) as ReportSlot<T>;
}
