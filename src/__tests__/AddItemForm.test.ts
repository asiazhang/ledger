import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { findButton, findButtonByTestId } from "@ledger/test-support/dom";
import { makeTransaction } from "./factories";
import { mount, flushPromises } from "@vue/test-utils";
import { NInput, NMessageProvider } from "naive-ui";
import { h } from "vue";
import AddItemForm from "@/item/AddItemForm.vue";
import { formatAmount } from "@ledger/money";
import { refCurrencies } from "@ledger/test-support/reference-stubs";
import type { Transaction } from "@ledger/types";

const cny = refCurrencies[0];

function createCalls() {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === "create_item");
}

async function mountForm(txn: Transaction) {
  const wrapper = mount(NMessageProvider, {
    slots: { default: () => h(AddItemForm, { transaction: txn }) },
  });
  await flushPromises();
  return wrapper;
}

const BASE_DEFAULTS = { list_items: [] };

beforeEach(() => {
  wireInvokeSeam({
    defaults: BASE_DEFAULTS,
    overrides: { create_item: () => Promise.resolve("item-new") },
  });
});

describe("AddItemForm（加入物品确认弹窗，issue #119）", () => {
  it("预填：日期/成本/币种从交易只读带出（formatAmount），名称默认取交易备注", async () => {
    const wrapper = await mountForm(
      makeTransaction({
        id: "txn-1",
        amount_cents: 599_900,
        amount_native_cents: 599_900,
        note: "iPhone 15",
        date: "2026-01-15",
      }),
    );
    expect(wrapper.text()).toContain("购买日期");
    expect(wrapper.text()).toContain("2026-01-15");
    expect(wrapper.text()).toContain(formatAmount(599_900, cny));
    expect(wrapper.text()).toContain("CNY");
    const nameInput = wrapper.find('input[placeholder="默认取交易备注，可微调"]');
    expect((nameInput.element as HTMLInputElement).value).toBe("iPhone 15");
  });

  it("备注为空时名称默认留空", async () => {
    const wrapper = await mountForm(
      makeTransaction({
        id: "txn-1",
        amount_cents: 599_900,
        amount_native_cents: 599_900,
        note: null,
        date: "2026-01-15",
      }),
    );
    const nameInput = wrapper.find('input[placeholder="默认取交易备注，可微调"]');
    expect((nameInput.element as HTMLInputElement).value).toBe("");
  });

  it("确认创建：create_item 收到溯源必填的完整入参，emit created", async () => {
    const wrapper = await mountForm(
      makeTransaction({
        id: "txn-1",
        amount_cents: 599_900,
        amount_native_cents: 599_900,
        note: "iPhone 15",
        date: "2026-01-15",
      }),
    );
    const nameInput = wrapper.find('input[placeholder="默认取交易备注，可微调"]');
    await nameInput.setValue("iPhone 15 国行");
    await findButtonByTestId(wrapper, "add-item-confirm").trigger("click");
    await flushPromises();
    expect(createCalls()).toHaveLength(1);
    const [, args] = createCalls()[0] as [string, { input: Record<string, unknown> }];
    expect(args.input).toEqual({
      name: "iPhone 15 国行",
      purchase_date: "2026-01-15",
      total_cost_cents: 599_900,
      currency_code: "CNY",
      note: null,
      purchase_transaction_id: "txn-1",
    });
    expect(wrapper.findComponent(AddItemForm).emitted("created")).toHaveLength(1);
  });

  it("后端校验失败（重复创建/非 expense）：不 emit created（弹窗保持打开，错误经 message 可见）", async () => {
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        create_item: () =>
          Promise.reject(new Error("该购买交易已创建过物品，不能重复创建（溯源唯一）: txn-1")),
      },
    });
    const wrapper = await mountForm(
      makeTransaction({
        id: "txn-1",
        amount_cents: 599_900,
        amount_native_cents: 599_900,
        note: "iPhone 15",
        date: "2026-01-15",
      }),
    );
    await findButtonByTestId(wrapper, "add-item-confirm").trigger("click");
    await flushPromises();
    expect(createCalls()).toHaveLength(1);
    expect(wrapper.findComponent(AddItemForm).emitted("created")).toBeUndefined();
  });

  it("名称为空（备注为空且未填）时不提交且标红提示", async () => {
    const wrapper = await mountForm(
      makeTransaction({
        id: "txn-1",
        amount_cents: 599_900,
        amount_native_cents: 599_900,
        note: null,
        date: "2026-01-15",
      }),
    );
    const nameInput = wrapper.find('input[placeholder="默认取交易备注，可微调"]');
    expect((nameInput.element as HTMLElement).style.width).not.toBe("280px");
    await findButtonByTestId(wrapper, "add-item-confirm").trigger("click");
    await flushPromises();
    expect(createCalls()).toHaveLength(0);
    expect(wrapper.findComponent(AddItemForm).emitted("created")).toBeUndefined();
    const nameComp = wrapper
      .findAllComponents(NInput)
      .find((c) => c.props("placeholder") === "默认取交易备注，可微调")!;
    expect(nameComp.props("status")).toBe("error");
  });

  it("防重入：创建在途时再次点击确认不再重复提交（只发一次 create_item）", async () => {
    let resolveCreate!: (v: string) => void;
    wireInvokeSeam({
      defaults: BASE_DEFAULTS,
      overrides: {
        create_item: () =>
          new Promise<string>((resolve) => {
            resolveCreate = resolve;
          }),
      },
    });
    const wrapper = await mountForm(
      makeTransaction({
        id: "txn-1",
        amount_cents: 599_900,
        amount_native_cents: 599_900,
        note: "iPhone 15",
        date: "2026-01-15",
      }),
    );
    const confirm = findButtonByTestId(wrapper, "add-item-confirm");
    await confirm.trigger("click");
    await confirm.trigger("click");
    await flushPromises();
    expect(createCalls()).toHaveLength(1);
    resolveCreate("item-new");
    await flushPromises();
    expect(createCalls()).toHaveLength(1);
    expect(wrapper.findComponent(AddItemForm).emitted("created")).toHaveLength(1);
  });

  it("点击取消 emit cancel（弹窗由视图关闭，不触发提交）", async () => {
    const wrapper = await mountForm(
      makeTransaction({
        id: "txn-1",
        amount_cents: 599_900,
        amount_native_cents: 599_900,
        note: "iPhone 15",
        date: "2026-01-15",
      }),
    );
    const cancelBtn = findButton(wrapper, "取消", { exact: true })!;
    await cancelBtn.trigger("click");
    await flushPromises();
    expect(wrapper.findComponent(AddItemForm).emitted("cancel")).toHaveLength(1);
    expect(createCalls()).toHaveLength(0);
  });

  it("名称框满宽且为空提交时字段错误红显（#14/#16）", async () => {
    const wrapper = await mountForm(
      makeTransaction({
        id: "txn-1",
        amount_cents: 599_900,
        amount_native_cents: 599_900,
        note: "",
        date: "2026-01-15",
      }),
    );
    const nameInput = wrapper.find('input[placeholder="默认取交易备注，可微调"]');
    const root = (nameInput.element as HTMLElement).closest(".n-input") as HTMLElement;
    expect(root.getAttribute("style") ?? "").toContain("width: 100%");
    const confirmBtn = findButtonByTestId(wrapper, "add-item-confirm");
    await confirmBtn.trigger("click");
    await flushPromises();
    expect(root.classList.contains("n-input--error-status")).toBe(true);
    expect(createCalls()).toHaveLength(0);
  });
});
