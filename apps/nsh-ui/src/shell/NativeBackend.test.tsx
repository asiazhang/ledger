import { expect, open, test } from "nsh/test";
import { LedgerAccounts, LedgerBook, LedgerEncryption, LedgerRuntime } from "../../api";
import { setLocale } from "../../i18n";
import { AMOUNT_PRIVACY_MASK } from "../../money";
import { resetOverlays } from "../../overlayRegistry";
import { resetAppStore } from "../state/appStore";
import { resetBookStore } from "../state/bookStore";
import { resetEncryptionGateState } from "../state/encryptionGate";
import { resetFeatureToggles } from "../state/featureToggles";
import {
  accounts,
  currencies,
  lastEventName,
  resetReferenceStore,
  startReferencePushSync,
  stopReferencePushSync,
} from "../state/referenceStore";
import { resetRouter } from "../state/router";
import { resetShortcutState } from "../state/shortcuts";
import { resetSidebarOrder } from "../state/sidebarOrder";
import { resetStorageCache } from "../state/storage";
import { clearAllToasts } from "../state/toast";

function resetAllState() {
  resetOverlays();
  resetStorageCache();
  resetAppStore();
  resetFeatureToggles();
  resetSidebarOrder();
  resetRouter();
  resetReferenceStore();
  resetBookStore();
  resetEncryptionGateState();
  resetShortcutState();
  clearAllToasts();
  setLocale("zh-CN");
}

test("connects to real nshm backend with temp ledger, pushes events, and renders live shell", async () => {
  resetAllState();
  const tmpDir = `/tmp/ledger-nsh-ui-test-${Date.now()}`;
  const boot = (await LedgerRuntime.bootstrap(tmpDir, false)) as {
    phase: string;
    error_code: string | null;
  };
  expect(boot.phase).toBe("ready");
  expect(boot.error_code).toBe(null);

  const encStatus = (await LedgerEncryption.getEncryptionStatus()) as {
    locked: boolean;
    file_encrypted: boolean;
  };
  expect(encStatus.locked).toBe(false);
  expect(encStatus.file_encrypted).toBe(false);

  const bookInfo = (await LedgerBook.listBooks()) as {
    books: { id: string; name: string }[];
    active_id: string | null;
  };
  expect(bookInfo.books.length).toBeGreaterThanOrEqual(1);

  const stopPush = startReferencePushSync();
  const createdId = await LedgerAccounts.createAccount({
    name: "测试现金账户",
    type: "cash",
    currency_code: "CNY",
    initial_balance_cents: 50000,
  });
  expect(createdId.length).toBeGreaterThan(0);

  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && lastEventName() !== "ledger:changed") {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 25);
    });
  }
  expect(lastEventName()).toBe("ledger:changed");

  const refreshDeadline = Date.now() + 3000;
  while (Date.now() < refreshDeadline && !accounts().some((a) => a.id === createdId)) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 25);
    });
  }
  expect(accounts().some((a) => a.id === createdId)).toBe(true);
  expect(currencies().length).toBeGreaterThanOrEqual(1);
  stopPush();
  stopReferencePushSync();

  const app = await open("../../App.tsx", {
    platform: "linux",
    width: 1200,
    height: 760,
    colorScheme: "dark",
  });
  await app.waitFor("id:desktop-shell");
  await app.waitFor("id:dashboard-view");
  await app.waitFor("id:net-worth-value");

  await app.press("id:nav-item-accounts");
  expect(app.texts("id:page-title")).toEqual(["账户"]);
  await app.waitFor("id:view-accounts");

  await app.press("id:nav-item-dashboard");
  expect(app.texts("id:page-title")).toEqual(["概览"]);
  await app.waitFor("id:net-worth-value");

  await app.press("id:theme-toggle-btn");
  expect(app.texts("id:theme-toggle-btn")).toEqual(["Dark"]);
  await app.press("id:theme-toggle-btn");
  expect(app.texts("id:theme-toggle-btn")).toEqual(["Light"]);

  await app.press("id:privacy-toggle-btn");
  expect(app.texts("id:net-worth-value")).toEqual([AMOUNT_PRIVACY_MASK]);
  await app.press("id:privacy-toggle-btn");
  expect(app.shows("id:net-worth-value")).toBe(true);

  await app.press("id:nav-item-settings");
  await app.waitFor("id:shortcut-granularity");
  await app.keyboard.press("q");
  expect(app.texts("id:shortcut-granularity")).toEqual(["m/q/y: quarter"]);

  await app.press("id:book-entry");
  await app.waitFor("id:book-create-open");
  await app.keyboard.press("y");
  expect(app.texts("id:shortcut-granularity")).toEqual(["m/q/y: quarter"]);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:book-create-open"));
});
