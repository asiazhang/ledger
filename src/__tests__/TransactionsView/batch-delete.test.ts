import { describe, expect, it } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { mockInvoke } from "@ledger/test-support/invoke-mock";
import AppDangerConfirmModal from "@ledger/ui-kit/AppDangerConfirmModal.vue";
import { bodyRows, mountView, setTxnDb, makeTxn, tablePagination } from "./common";

async function enterBatchMode(wrapper: Awaited<ReturnType<typeof mountView>>) {
  await wrapper.get('[data-testid="tx-batch-mode-toggle"]').trigger("click");
  await flushPromises();
}

async function checkRow(wrapper: Awaited<ReturnType<typeof mountView>>, rowIndex: number) {
  const row = bodyRows(wrapper)[rowIndex];
  const checkbox = row.find(".n-checkbox");
  expect(checkbox.exists(), `第 ${rowIndex} 行应有选择框`).toBe(true);
  await checkbox.trigger("click");
  await flushPromises();
}

function batchDeleteCalls() {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === "delete_transactions");
}

function stubBatchDeleteSuccess() {
  const base = mockInvoke.getMockImplementation()!;
  mockInvoke.mockImplementationOnce((cmd: string, args?: Record<string, unknown>) =>
    cmd === "delete_transactions" ? Promise.resolve() : base(cmd, args),
  );
}

describe("TransactionsView 批量删除", () => {
  it("进入多选模式勾选两行：计数与确认文案明示两笔，取消不调命令", async () => {
    const wrapper = await mountView();
    await enterBatchMode(wrapper);
    await checkRow(wrapper, 0);
    await checkRow(wrapper, 1);

    expect(wrapper.get('[data-testid="tx-batch-selected-count"]').text()).toContain("已选 2 笔");

    await wrapper.get('[data-testid="tx-batch-delete-button"]').trigger("click");
    await flushPromises();

    const modal = wrapper.findComponent(AppDangerConfirmModal);
    expect(modal.props("show")).toBe(true);
    expect(modal.props("strongWarning")).toContain("2 笔");

    const cancel = document.body.querySelector('[data-testid="danger-cancel"]');
    expect(cancel).toBeTruthy();
    cancel!.dispatchEvent(new Event("click", { bubbles: true }));
    await flushPromises();

    expect(wrapper.findComponent(AppDangerConfirmModal).props("show")).toBe(false);
    expect(batchDeleteCalls()).toHaveLength(0);
    expect(wrapper.get('[data-testid="tx-batch-selected-count"]').text()).toContain("已选 2 笔");
  });

  it("确认后单次调用 delete_transactions 携带选中 id 并刷新列表", async () => {
    const wrapper = await mountView();
    await enterBatchMode(wrapper);
    await checkRow(wrapper, 0);
    await checkRow(wrapper, 1);

    await wrapper.get('[data-testid="tx-batch-delete-button"]').trigger("click");
    await flushPromises();

    stubBatchDeleteSuccess();
    const confirm = document.body.querySelector('[data-testid="danger-confirm"]');
    expect(confirm).toBeTruthy();
    confirm!.dispatchEvent(new Event("click", { bubbles: true }));
    await flushPromises();
    await flushPromises();

    const calls = batchDeleteCalls();
    expect(calls).toHaveLength(1);
    const [, args] = calls[0] as [string, { ids: string[] }];
    expect(args.ids).toHaveLength(2);
    expect(new Set(args.ids)).toEqual(new Set(["txn-001", "txn-002"]));
    expect(wrapper.find('[data-testid="tx-batch-bar"]').exists()).toBe(false);
  });

  it("跨页选中保持：第一页勾选后翻页，计数不丢失", async () => {
    const wrapper = await mountView();
    await enterBatchMode(wrapper);
    await checkRow(wrapper, 0);
    expect(wrapper.get('[data-testid="tx-batch-selected-count"]').text()).toContain("已选 1 笔");

    tablePagination(wrapper).onChange(2);
    await flushPromises();
    await flushPromises();

    expect(wrapper.get('[data-testid="tx-batch-selected-count"]').text()).toContain("已选 1 笔");
  });

  it("购买项展开子行勾选框禁用，不误选父交易重复计数", async () => {
    const withPurchases = makeTxn(1, "acc-1", {
      purchases: [
        {
          name: "商品甲",
          category_id: null,
          quantity: 2,
          unit_price_cents: 100,
          total_cents: 200,
        },
        {
          name: "商品乙",
          category_id: null,
          quantity: 1,
          unit_price_cents: 100,
          total_cents: 100,
        },
      ],
    });
    setTxnDb([withPurchases, makeTxn(2, "acc-1")]);
    const wrapper = await mountView();
    await enterBatchMode(wrapper);

    const rows = bodyRows(wrapper);
    expect(rows.length).toBeGreaterThanOrEqual(3);
    const firstCheckbox = rows[0].find(".n-checkbox");
    const subCheckbox = rows[1].find(".n-checkbox");
    expect(firstCheckbox.classes()).not.toContain("n-checkbox--disabled");
    expect(subCheckbox.exists()).toBe(true);
    expect(subCheckbox.classes()).toContain("n-checkbox--disabled");

    await subCheckbox.trigger("click");
    await flushPromises();
    expect(wrapper.get('[data-testid="tx-batch-selected-count"]').text()).toContain("已选 0 笔");

    await firstCheckbox.trigger("click");
    await flushPromises();
    expect(wrapper.get('[data-testid="tx-batch-selected-count"]').text()).toContain("已选 1 笔");
  });
});
