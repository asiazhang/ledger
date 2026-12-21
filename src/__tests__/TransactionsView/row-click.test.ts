import {
  makeTxn,
  mountView,
  setTxnDb,
  bodyRows,
  shownModal,
  closeShownModal,
  pushMock,
  routeMock,
} from "./common";
import { describe, it, expect } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { makePurchase } from "../factories";

describe("桌面交易行单击打开（issue #2300）", () => {
  it("单击支出行打开编辑弹窗（与移动卡片 activateCard 语义一致）", async () => {
    setTxnDb([makeTxn(1, "acc-1", { kind: "expense" })]);
    const wrapper = await mountView();
    await bodyRows(wrapper)[0].trigger("click");
    await flushPromises();
    expect(shownModal(wrapper)?.props("title")).toBe("编辑交易");
  });

  it("单击购买项行打开详情弹窗", async () => {
    setTxnDb([
      makeTxn(1, "acc-1", {
        kind: "expense",
        purchases: [makePurchase({ name: "猫粮", quantity: 1 })],
      }),
    ]);
    const wrapper = await mountView();
    await bodyRows(wrapper)[0].trigger("click");
    await flushPromises();
    expect(shownModal(wrapper)?.props("title")).toBe("交易详情");
  });

  it("单击购买项续行（purchaseIndex>0）代理主行打开详情弹窗（#2495）", async () => {
    setTxnDb([
      makeTxn(1, "acc-1", {
        kind: "expense",
        purchases: [
          makePurchase({ name: "猫粮", quantity: 1 }),
          makePurchase({ name: "洗衣液", quantity: 1 }),
        ],
      }),
    ]);
    const wrapper = await mountView();
    expect(bodyRows(wrapper).length).toBe(2);
    await bodyRows(wrapper)[1].trigger("click");
    await flushPromises();
    expect(shownModal(wrapper)?.props("title")).toBe("交易详情");
  });

  it("单击退款行不打开弹窗（激活语义 none，与移动卡片一致）", async () => {
    setTxnDb([makeTxn(1, "acc-1", { kind: "refund", refund_of_transaction_id: "txn-x" })]);
    const wrapper = await mountView();
    await bodyRows(wrapper)[0].trigger("click");
    await flushPromises();
    expect(shownModal(wrapper)).toBeUndefined();
  });

  it("单击行内账户下钻链接只下钻、不打开编辑弹窗", async () => {
    setTxnDb([makeTxn(1, "acc-1", { kind: "expense" })]);
    const wrapper = await mountView();
    const link = wrapper.find('button[data-tx-action="account-drill"]');
    expect(link.exists()).toBe(true);
    await link.trigger("click");
    await flushPromises();
    expect(pushMock).toHaveBeenLastCalledWith({
      name: "transactions",
      query: { account: "acc-1" },
    });
    expect(shownModal(wrapper)).toBeUndefined();
  });

  it("单击「⋯」行菜单按钮只开菜单、不打开编辑弹窗", async () => {
    setTxnDb([makeTxn(1, "acc-1", { kind: "expense" })]);
    const wrapper = await mountView();
    await wrapper.findAll(".row-actions-btn")[0].trigger("click");
    await flushPromises();
    expect(shownModal(wrapper)).toBeUndefined();
  });
});

describe("交易页空态动作（issue #2300）", () => {
  it("首访空态（无筛选）内联「记一笔」按钮，点击打开记一笔弹窗", async () => {
    setTxnDb([]);
    const wrapper = await mountView();
    const btn = wrapper.get('[data-testid="transactions-empty-create"]');
    expect(btn.text()).toContain("记一笔");
    await btn.trigger("click");
    await flushPromises();
    expect(shownModal(wrapper)?.props("title")).toBe("记一笔 · 支出");
    await closeShownModal(wrapper);
  });

  it("筛选无结果空态不渲染「记一笔」，保留清除筛选", async () => {
    setTxnDb([]);
    routeMock.query = { account: "acc-1" };
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="transactions-empty-create"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("没有符合条件的交易");
    expect(wrapper.findAll("button").some((b) => b.text() === "清除筛选")).toBe(true);
  });
});
