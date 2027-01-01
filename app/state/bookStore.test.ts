import { expect, open, test } from "nsh/test";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

test("switchBook runs refreshBooks and refreshReferenceData concurrently and emits onBookSwitched only after both settle", async () => {
  let activeId = "b1";
  let listBooksDeferred: ReturnType<typeof createDeferred<unknown>> | null = null;
  let refAccountsDeferred: ReturnType<typeof createDeferred<unknown[]>> | null = null;
  let listBooksCalledDuringSwitch = false;
  let refAccountsCalledDuringSwitch = false;
  let switching = false;

  const app = await open("./BookStoreTestApp.tsx", {
    locale: "zh-Hans",
    clock: {},
    width: 640,
    height: 480,
    modules: {
      "ledger-native": {
        "LedgerRuntime.getBootStatus": () => ({ phase: "ready", error_code: null }),
        "LedgerRuntime.restartApp": async () => ({ phase: "ready" }),
        "LedgerBook.listBooks": () => {
          if (switching && listBooksDeferred) {
            listBooksCalledDuringSwitch = true;
            return listBooksDeferred.promise;
          }
          return Promise.resolve({
            active_id: activeId,
            books: [
              { id: "b1", name: "Book A", dir: "/tmp/b1" },
              { id: "b2", name: "Book B", dir: "/tmp/b2" },
            ],
            mutable: true,
            fallback_reason: null,
          });
        },
        "LedgerBook.switchBook": async (id: string) => {
          activeId = id;
        },
        "LedgerCurrencies.listCurrencies": async () => [],
        "LedgerAccounts.listAccounts": () => {
          if (switching && refAccountsDeferred) {
            refAccountsCalledDuringSwitch = true;
            return refAccountsDeferred.promise;
          }
          return Promise.resolve([
            {
              id: activeId === "b2" ? "acc-b2" : "acc-b1",
              name: activeId === "b2" ? "B Account" : "A Account",
              type: "bank",
              currency_code: activeId === "b2" ? "USD" : "CNY",
              is_archived: false,
              is_hidden: false,
            },
          ]);
        },
        "LedgerCategories.listCategories": async () => [],
        "LedgerMerchants.listMerchants": async () => [],
        "LedgerInsurer.listInsurers": async () => [],
        "LedgerSettings.getBaseCurrency": async () => ({
          code: activeId === "b2" ? "USD" : "CNY",
        }),
        "LedgerSettings.getLogLevel": async () => ({ level: "info" }),
      },
    },
  });

  await app.waitFor("id:book-probe");
  await app.press("id:btn-init");
  await app.waitUntil(() => app.texts("id:active-book")[0] === "b1");

  switching = true;
  listBooksDeferred = createDeferred<unknown>();
  refAccountsDeferred = createDeferred<unknown[]>();

  await app.press("id:btn-switch");
  await app.waitUntil(() => listBooksCalledDuringSwitch && refAccountsCalledDuringSwitch);
  expect(app.texts("id:switched-count")).toEqual(["0"]);
  expect(app.texts("id:reset-count")).toEqual(["1"]);

  listBooksDeferred.resolve({
    active_id: "b2",
    books: [
      { id: "b1", name: "Book A", dir: "/tmp/b1" },
      { id: "b2", name: "Book B", dir: "/tmp/b2" },
    ],
    mutable: true,
    fallback_reason: null,
  });
  await app.waitUntil(() => app.texts("id:active-book")[0] === "b2");
  expect(app.texts("id:switched-count")).toEqual(["0"]);
  expect(app.texts("id:reset-count")).toEqual(["1"]);

  refAccountsDeferred.resolve([
    {
      id: "acc-b2",
      name: "B Account",
      type: "bank",
      currency_code: "USD",
      is_archived: false,
      is_hidden: false,
    },
  ]);
  await app.waitUntil(() => app.texts("id:switch-done")[0] === "true");
  expect(app.texts("id:switched-count")).toEqual(["1"]);
  expect(app.texts("id:obs-book")).toEqual(["b2"]);
  expect(app.texts("id:obs-currency")).toEqual(["USD"]);
  expect(app.texts("id:obs-accounts")).toEqual(["acc-b2"]);
});
