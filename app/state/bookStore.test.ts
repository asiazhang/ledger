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

test("resetDemoBook refreshes reference data before emitting onBookSwitched for the active demo book", async () => {
  let categoryParent: string | null = null;
  let resetListDeferred: ReturnType<typeof createDeferred<unknown>> | null = null;
  let resetCategoriesDeferred: ReturnType<typeof createDeferred<unknown[]>> | null = null;
  let resetting = false;

  const app = await open("./BookStoreTestApp.tsx", {
    locale: "zh-Hans",
    clock: {},
    width: 640,
    height: 480,
    modules: {
      "ledger-native": {
        "LedgerRuntime.getBootStatus": () => ({ phase: "ready", error_code: null }),
        "LedgerBook.listBooks": () => {
          if (resetting && resetListDeferred) {
            return resetListDeferred.promise;
          }
          return Promise.resolve({
            active_id: "demo-1",
            books: [{ id: "demo-1", name: "演示账本", dir: "/tmp/demo-1", kind: "demo" }],
            mutable: true,
            fallback_reason: null,
          });
        },
        "LedgerBook.resetDemoBook": async () => {
          categoryParent = "finance";
          return { id: "demo-1", name: "演示账本", dir: "/tmp/demo-1", kind: "demo" };
        },
        "LedgerCurrencies.listCurrencies": async () => [],
        "LedgerAccounts.listAccounts": async () => [],
        "LedgerCategories.listCategories": () => {
          if (resetting && resetCategoriesDeferred) {
            return resetCategoriesDeferred.promise;
          }
          return Promise.resolve([
            {
              id: "fee",
              name: "投资费用",
              kind: "expense",
              parent_id: categoryParent,
              sort_order: 0,
              is_deleted: false,
            },
          ]);
        },
        "LedgerMerchants.listMerchants": async () => [],
        "LedgerInsurer.listInsurers": async () => [],
        "LedgerSettings.getBaseCurrency": async () => ({ code: "CNY" }),
        "LedgerSettings.getLogLevel": async () => ({ level: "info" }),
      },
    },
  });

  await app.waitFor("id:book-probe");
  await app.press("id:btn-init");
  await app.waitUntil(() => app.texts("id:active-book")[0] === "demo-1");

  resetting = true;
  resetListDeferred = createDeferred<unknown>();
  resetCategoriesDeferred = createDeferred<unknown[]>();

  await app.press("id:btn-reset-demo");
  await app.waitUntil(() => app.texts("id:reset-count")[0] === "1");
  expect(app.texts("id:switched-count")).toEqual(["0"]);

  resetListDeferred.resolve({
    active_id: "demo-1",
    books: [{ id: "demo-1", name: "演示账本", dir: "/tmp/demo-1", kind: "demo" }],
    mutable: true,
    fallback_reason: null,
  });
  await app.wait(20);
  expect(app.texts("id:switched-count")).toEqual(["0"]);

  resetCategoriesDeferred.resolve([
    {
      id: "fee",
      name: "投资费用",
      kind: "expense",
      parent_id: "finance",
      sort_order: 0,
      is_deleted: false,
    },
  ]);
  await app.waitUntil(() => app.texts("id:switch-done")[0] === "true");
  expect(app.texts("id:switched-count")).toEqual(["1"]);
  expect(app.texts("id:obs-categories")).toEqual(["fee:finance"]);
});
