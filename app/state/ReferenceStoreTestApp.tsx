import { cleanup, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import {
  REFERENCE_DEFERRED_REFRESH_MS,
  resetReferenceStore,
  startReferencePushSync,
  subscribeLedgerChanged,
} from "./referenceStore";

export function ReferenceStoreTestApp() {
  resetReferenceStore();
  startReferencePushSync();

  const scopedCalls = signal(0);
  const globalCalls = signal(0);
  const pricesCalls = signal(0);
  const scheduledCalls = signal(0);
  const markedCalls = signal(0);
  const unsubCalls = signal(0);

  const scopedSub = subscribeLedgerChanged(
    () => {
      scopedCalls.set(scopedCalls() + 1);
    },
    { scopes: ["accounts"], debounceMs: 40 },
  );
  const globalSub = subscribeLedgerChanged(
    () => {
      globalCalls.set(globalCalls() + 1);
    },
    { debounceMs: 40 },
  );
  const pricesSub = subscribeLedgerChanged(
    () => {
      pricesCalls.set(pricesCalls() + 1);
    },
    { scopes: ["holdings"], includePricesChanged: true, debounceMs: 40 },
  );
  const schedSub = subscribeLedgerChanged(
    () => {
      scheduledCalls.set(scheduledCalls() + 1);
    },
    { scopes: ["scheduled"], includeScheduledCatchUp: true, debounceMs: 40 },
  );
  const markedSub = subscribeLedgerChanged(
    () => {
      markedCalls.set(markedCalls() + 1);
    },
    { scopes: ["policies"], debounceMs: 40 },
  );
  const unsubSub = subscribeLedgerChanged(
    () => {
      unsubCalls.set(unsubCalls() + 1);
    },
    { scopes: ["accounts"], debounceMs: 40 },
  );

  cleanup(() => {
    scopedSub.unsubscribe();
    globalSub.unsubscribe();
    pricesSub.unsubscribe();
    schedSub.unsubscribe();
    markedSub.unsubscribe();
    unsubSub.unsubscribe();
  });

  return (
    <View testID="ref-probe" class="p-4 gap-2">
      <Text testID="default-debounce">{String(REFERENCE_DEFERRED_REFRESH_MS)}</Text>
      <Text testID="scoped-calls">{String(scopedCalls())}</Text>
      <Text testID="global-calls">{String(globalCalls())}</Text>
      <Text testID="prices-calls">{String(pricesCalls())}</Text>
      <Text testID="scheduled-calls">{String(scheduledCalls())}</Text>
      <Text testID="marked-calls">{String(markedCalls())}</Text>
      <Text testID="unsub-calls">{String(unsubCalls())}</Text>
      <Button testID="btn-mark-refreshed" onPress={() => markedSub.markRefreshed()}>
        <Text>mark</Text>
      </Button>
      <Button testID="btn-unsub" onPress={() => unsubSub.unsubscribe()}>
        <Text>unsub</Text>
      </Button>
    </View>
  );
}

mount(() => <ReferenceStoreTestApp />);
