import { cleanup, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { Book } from "../types";
import {
  activeBookId,
  onBookReset,
  onBookSwitched,
  refreshBooks,
  resetBookStore,
  resetDemoBook,
  switchBook,
} from "./bookStore";
import { gatePhase } from "./encryptionGate";
import { accounts, baseCurrency, categories, resetReferenceStore } from "./referenceStore";

const BOOK_B: Book = {
  id: "b2",
  name: "Book B",
  dir: "/tmp/b2",
  kind: "normal",
};

export function BookStoreTestApp() {
  resetBookStore();
  resetReferenceStore();
  gatePhase.set("ready");

  const resetCount = signal(0);
  const switchedCount = signal(0);
  const observedBookOnSwitch = signal("");
  const observedBaseCurrencyOnSwitch = signal("");
  const observedAccountIdsOnSwitch = signal("");
  const observedCategoryParentsOnSwitch = signal("");
  const switchDone = signal(false);

  const offReset = onBookReset(() => {
    resetCount.set(resetCount() + 1);
  });
  const offSwitched = onBookSwitched(() => {
    switchedCount.set(switchedCount() + 1);
    observedBookOnSwitch.set(activeBookId() ?? "");
    observedBaseCurrencyOnSwitch.set(baseCurrency());
    observedAccountIdsOnSwitch.set(
      accounts()
        .map((a) => a.id)
        .join(","),
    );
    observedCategoryParentsOnSwitch.set(
      categories()
        .map((c) => `${c.id}:${c.parent_id ?? "null"}`)
        .join(","),
    );
  });

  cleanup(() => {
    offReset();
    offSwitched();
  });

  return (
    <View testID="book-probe" class="p-4 gap-2">
      <Text testID="active-book">{activeBookId() ?? ""}</Text>
      <Text testID="reset-count">{String(resetCount())}</Text>
      <Text testID="switched-count">{String(switchedCount())}</Text>
      <Text testID="obs-book">{observedBookOnSwitch()}</Text>
      <Text testID="obs-currency">{observedBaseCurrencyOnSwitch()}</Text>
      <Text testID="obs-accounts">{observedAccountIdsOnSwitch()}</Text>
      <Text testID="obs-categories">{observedCategoryParentsOnSwitch()}</Text>
      <Text testID="switch-done">{String(switchDone())}</Text>
      <Button
        testID="btn-init"
        onPress={() => {
          void refreshBooks();
        }}
      >
        <Text>init</Text>
      </Button>
      <Button
        testID="btn-switch"
        onPress={() => {
          switchDone.set(false);
          void switchBook(BOOK_B, { skipActiveAgentCheck: true }).then(() => {
            switchDone.set(true);
          });
        }}
      >
        <Text>switch</Text>
      </Button>
      <Button
        testID="btn-reset-demo"
        onPress={() => {
          switchDone.set(false);
          void resetDemoBook().then(() => {
            switchDone.set(true);
          });
        }}
      >
        <Text>reset-demo</Text>
      </Button>
    </View>
  );
}

mount(() => <BookStoreTestApp />);
