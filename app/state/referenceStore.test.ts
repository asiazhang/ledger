import { expect, open, test } from "nsh/test";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("subscribeLedgerChanged coalesces bursts, filters scopes, suppresses stale echoes, and cleans up", async () => {
  let latestSeq = 0;
  let accountListCalls = 0;
  let pendingResolve:
    | ((batch: {
        seq: number;
        events: Array<{ seq: number; event: string; payload?: unknown }>;
      }) => void)
    | null = null;

  const app = await open("./ReferenceStoreTestApp.tsx", {
    locale: "zh-Hans",
    clock: {},
    width: 640,
    height: 480,
    modules: {
      "ledger-native": {
        "LedgerRuntime.latestEventSeq": () => latestSeq,
        "LedgerRuntime.waitEvents": () =>
          new Promise((resolve) => {
            pendingResolve = resolve as typeof pendingResolve;
          }),
        "LedgerCurrencies.listCurrencies": async () => [],
        "LedgerAccounts.listAccounts": async () => {
          accountListCalls += 1;
          return [];
        },
        "LedgerCategories.listCategories": async () => [],
        "LedgerMerchants.listMerchants": async () => [],
        "LedgerInsurer.listInsurers": async () => [],
        "LedgerSettings.getBaseCurrency": async () => ({ code: "CNY" }),
        "LedgerSettings.getLogLevel": async () => ({ level: "info" }),
      },
    },
  });

  const emit = async (events: Array<{ event: string; payload?: unknown; seq?: number }>) => {
    await app.waitUntil(() => pendingResolve !== null);
    const resolve = pendingResolve!;
    pendingResolve = null;
    const normalized = events.map((ev) => {
      const seq = ev.seq ?? ++latestSeq;
      if (seq > latestSeq) latestSeq = seq;
      return { seq, event: ev.event, payload: ev.payload };
    });
    resolve({ seq: latestSeq, events: normalized });
  };

  await app.waitFor("id:ref-probe");
  expect(app.texts("id:default-debounce")).toEqual(["300"]);

  await emit([
    { event: "ledger:changed", payload: { kinds: ["policies"] } },
    { event: "ledger:changed", payload: { kinds: ["items"] } },
    { event: "ledger:changed", payload: { kinds: ["policies"] } },
  ]);
  await app.waitUntil(() => app.texts("id:global-calls")[0] === "1");
  await sleep(120);
  expect(app.texts("id:scoped-calls")).toEqual(["0"]);
  expect(app.texts("id:global-calls")).toEqual(["1"]);
  expect(app.texts("id:prices-calls")).toEqual(["0"]);
  expect(app.texts("id:scheduled-calls")).toEqual(["0"]);
  expect(app.texts("id:marked-calls")).toEqual(["1"]);

  const accountsBefore = accountListCalls;
  await sleep(360);
  expect(accountListCalls).toBe(accountsBefore);

  await emit([
    { event: "ledger:changed", payload: { kinds: ["accounts"] } },
    { event: "ledger:changed", payload: { kinds: ["accounts"] } },
    { event: "ledger:changed", payload: { kinds: ["accounts"] } },
  ]);
  await app.waitUntil(() => app.texts("id:scoped-calls")[0] === "1");
  await sleep(120);
  expect(app.texts("id:scoped-calls")).toEqual(["1"]);
  expect(app.texts("id:unsub-calls")).toEqual(["1"]);

  await emit([{ event: "ledger:changed", payload: { kinds: ["*"] } }]);
  await app.waitUntil(() => app.texts("id:scoped-calls")[0] === "2");
  await app.waitUntil(() => app.texts("id:prices-calls")[0] === "1");
  await app.waitUntil(() => app.texts("id:scheduled-calls")[0] === "1");

  await emit([{ event: "ledger:changed" }]);
  await app.waitUntil(() => app.texts("id:scoped-calls")[0] === "3");

  await emit([{ event: "ledger:prices-changed" }]);
  await app.waitUntil(() => app.texts("id:prices-calls")[0] === "3");
  expect(app.texts("id:scoped-calls")).toEqual(["3"]);

  await emit([{ event: "ledger:scheduled-catch-up" }]);
  await app.waitUntil(() => app.texts("id:scheduled-calls")[0] === "3");
  expect(app.texts("id:scoped-calls")).toEqual(["3"]);

  const echoSeq = latestSeq + 1;
  latestSeq = echoSeq;
  await app.press("id:btn-mark-refreshed");
  await emit([{ seq: echoSeq, event: "ledger:changed", payload: { kinds: ["policies"] } }]);
  await sleep(120);
  expect(app.texts("id:marked-calls")).toEqual(["3"]);

  await emit([{ seq: echoSeq + 1, event: "ledger:changed", payload: { kinds: ["policies"] } }]);
  await app.waitUntil(() => app.texts("id:marked-calls")[0] === "4");

  const unsubBefore = app.texts("id:unsub-calls")[0];
  await emit([{ event: "ledger:changed", payload: { kinds: ["accounts"] } }]);
  await app.press("id:btn-unsub");
  await app.waitUntil(() => app.texts("id:scoped-calls")[0] === "4");
  await sleep(120);
  expect(app.texts("id:unsub-calls")).toEqual([unsubBefore]);
});
