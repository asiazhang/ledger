import { describe, expect, it } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { visibleModalText } from "@ledger/test-support/dom";
import { makeFunding } from "../factories";
import {
  makeTxn,
  mountView,
  routeMock,
  setTxnDb,
  shownModal,
  SHELL_DEFAULTS,
  SHELL_OVERRIDES,
} from "./common";
import type { Transaction } from "@ledger/types";

async function mountWithDeepLink(rows: Transaction[]) {
  setTxnDb([]);
  const seam = wireInvokeSeam({
    defaults: SHELL_DEFAULTS,
    overrides: {
      ...SHELL_OVERRIDES,
      get_transaction: (args?: { id?: string }) => {
        const row = rows.find((r) => r.id === args?.id);
        return row ? Promise.resolve(row) : Promise.reject(new Error("交易不存在"));
      },
    },
    refreshReferenceStores: true,
  });
  await seam.ready;
  return mountView();
}

function getTransactionCalls() {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === "get_transaction");
}

describe("TransactionsView focus 深链（#2574）", () => {
  it("合法 focus id 不在当前列表内仍按 id 取数打开只读详情（普通流水落 DetailBasics）", async () => {
    routeMock.query = { focus: "txn-900" };
    const wrapper = await mountWithDeepLink([
      makeTxn(900, "acc-1", { kind: "expense", note: "深链订阅流水", amount_cents: 3000 }),
    ]);
    expect(getTransactionCalls()).toEqual([["get_transaction", { id: "txn-900" }]]);
    expect(shownModal(wrapper)).toBeTruthy();
    const text = visibleModalText();
    expect(text).toContain("深链订阅流水");
    expect(text).toContain("现金");
  });

  it("带出资分解的交易经 focus 打开既有出资详情弹窗", async () => {
    routeMock.query = { focus: "txn-901" };
    const wrapper = await mountWithDeepLink([
      makeTxn(901, null, {
        kind: "expense",
        note: "深链出资流水",
        amount_cents: 5000,
        account_id: null,
        fundings: [
          makeFunding({ account_id: "acc-1", amount_cents: 2000 }),
          makeFunding({ account_id: "acc-2", amount_cents: 3000 }),
        ],
      }),
    ]);
    expect(shownModal(wrapper)).toBeTruthy();
    expect(visibleModalText()).toContain("深链出资流水");
  });

  it("无效 focus id 静默降级：不开弹窗、不重复取数", async () => {
    routeMock.query = { focus: "txn-ghost" };
    const wrapper = await mountWithDeepLink([]);
    expect(getTransactionCalls()).toHaveLength(1);
    expect(shownModal(wrapper)).toBeFalsy();
    await flushPromises();
    expect(getTransactionCalls()).toHaveLength(1);
    expect(shownModal(wrapper)).toBeFalsy();
  });

  it("读一次语义：消费后 query 换新 focus 值不重新取数开窗", async () => {
    routeMock.query = { focus: "txn-ghost" };
    const wrapper = await mountWithDeepLink([
      makeTxn(902, "acc-1", { kind: "expense", note: "迟到深链流水" }),
    ]);
    expect(shownModal(wrapper)).toBeFalsy();
    routeMock.query = { focus: "txn-902" };
    await flushPromises();
    expect(getTransactionCalls()).toHaveLength(1);
    expect(shownModal(wrapper)).toBeFalsy();
  });
});
