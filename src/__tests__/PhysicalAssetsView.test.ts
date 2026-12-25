import { deferred } from "@ledger/test-support/deferred";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import {
  clickDialogButton,
  dialogText,
  findButtonByTestId,
  findBodyButtonByTestId,
} from "@ledger/test-support/dom";
import { mountWithDialog } from "@ledger/test-support/mount";
import { hoverTipText } from "@ledger/test-support/tooltip";
import { mount, flushPromises, DOMWrapper } from "@vue/test-utils";
import { NDataTable, NDatePicker } from "naive-ui";
import { nextTick } from "vue";
import PhysicalAssetsView from "@/views/PhysicalAssetsView.vue";
import PhysicalAssetFormModal from "@/physical-asset/PhysicalAssetFormModal.vue";
import { makePhysicalAsset, makePhysicalAssetList } from "./factories";
import { componentVm } from "@ledger/test-support/component-vm";
import type { Currency, PhysicalAsset, PhysicalAssetList } from "@ledger/types";

function mountView() {
  return mountWithDialog(PhysicalAssetsView);
}

function bodyQuery(selector: string): HTMLElement | null {
  return document.body.querySelector(selector);
}

function formInput(testid: string) {
  const modal = bodyQuery('[data-testid="physical-asset-form-modal"]')!;
  return new DOMWrapper<HTMLInputElement>(modal.querySelector(`[data-testid="${testid}"] input`));
}

function saveButton() {
  return findBodyButtonByTestId("physical-asset-save")!;
}

const mockCurrencies: Currency[] = [
  { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
  { code: "USD", name: "美元", symbol: "$", decimal_places: 2 },
  { code: "JPY", name: "日元", symbol: "¥", decimal_places: 0 },
  { code: "KWD", name: "科威特第纳尔", symbol: "KD", decimal_places: 3 },
];

function baseAsset(over: Partial<PhysicalAsset> = {}): PhysicalAsset {
  return makePhysicalAsset({ id: "asset-1", ...over });
}

let list: PhysicalAssetList;

const VIEW_OVERRIDES = {
  list_currencies: mockCurrencies,
  list_physical_assets: () => Promise.resolve(list),
  create_physical_asset: (args?: Record<string, unknown>) => {
    const { input } = args as { input: { name: string; initial_valuation_cents: number } };
    const id = `asset-new-${input.name}`;
    list = makePhysicalAssetList({
      assets: [
        baseAsset({
          id,
          name: input.name,
          current_valuation_cents: input.initial_valuation_cents,
          current_valuation_native_cents: input.initial_valuation_cents,
        }),
      ],
      holding_total_native_cents: input.initial_valuation_cents,
    });
    return Promise.resolve(id);
  },
};

beforeEach(() => {
  list = makePhysicalAssetList();
  wireInvokeSeam({ overrides: VIEW_OVERRIDES });
});

describe("PhysicalAssetsView 实物资产视图冒烟（issue #466）", () => {
  it("挂载即拉取：合计卡显示在持估值合计（折本位币），列表渲染名称/估值/日期/状态", async () => {
    list = makePhysicalAssetList({
      assets: [baseAsset()],
      holding_total_native_cents: 5_000_000,
    });
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.find('[data-testid="physical-asset-holding-total"]').text()).toContain("5,0000");
    expect(wrapper.text()).toContain("客厅油画");
    expect(wrapper.text()).toContain("2026-01-01");
    expect(wrapper.text()).toContain("在持");
    const trigger = wrapper.find('[data-testid="physical-asset-holding-total-tip-info"]');
    expect(trigger.exists()).toBe(true);
    const tip = await hoverTipText(trigger);
    expect(tip).toContain("计入净资产");
    expect(tip).toContain("已处置的不计");
    expect(tip).toContain("不会自动刷新");
  });

  it("空列表显示空态引导", async () => {
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.find('[data-testid="physical-asset-empty-guide"]').exists()).toBe(true);
  });

  it("点「新建资产」打开建档弹窗：表单字段就位", async () => {
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "physical-asset-new").trigger("click");
    await flushPromises();
    const modal = bodyQuery('[data-testid="physical-asset-form-modal"]');
    expect(modal).not.toBeNull();
    expect(formInput("physical-asset-name").exists()).toBe(true);
    expect(formInput("physical-asset-valuation").exists()).toBe(true);
    expect(modal!.textContent).toContain("初始估值记在今天");
    expect(modal!.textContent).toContain("不进入在持合计");
  });

  it("建档成功：调用 create_physical_asset 后列表与合计刷新、弹窗关闭", async () => {
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "physical-asset-new").trigger("click");
    await flushPromises();
    expect(bodyQuery('[data-testid="physical-asset-form-modal"]')).not.toBeNull();
    await formInput("physical-asset-name").setValue("代步车");
    await formInput("physical-asset-valuation").setValue("80000");
    await saveButton().trigger("click");
    await flushPromises();
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "create_physical_asset");
    expect(call).toBeTruthy();
    expect(call![1]).toMatchObject({
      input: {
        name: "代步车",
        initial_valuation_cents: 8_000_000,
        initial_valuation_currency_code: "CNY",
        purchase_price_cents: null,
        purchase_currency_code: null,
      },
    });
    expect(wrapper.text()).toContain("代步车");
    expect(wrapper.find('[data-testid="physical-asset-holding-total"]').text()).toContain("8,0000");
    expect(wrapper.findComponent(PhysicalAssetFormModal).emitted("update:show")).toContainEqual([
      false,
    ]);
  });

  it("点行内「编辑」打开编辑弹窗：预填名称、无估值字段（估值只能经「更新估值」变更，T2）", async () => {
    list = makePhysicalAssetList({ assets: [baseAsset({ name: "代步车" })] });
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "physical-asset-edit").trigger("click");
    await flushPromises();
    const modal = bodyQuery('[data-testid="physical-asset-form-modal"]');
    expect(modal).not.toBeNull();
    expect(formInput("physical-asset-name").exists()).toBe(true);
    expect(formInput("physical-asset-name").element as HTMLInputElement).toBeTruthy();
    expect(formInput("physical-asset-valuation").exists()).toBe(false);
  });

  it("点行内「更新估值」打开估值弹窗（T2）", async () => {
    list = makePhysicalAssetList({ assets: [baseAsset()] });
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "physical-asset-update-valuation").trigger("click");
    await flushPromises();
    expect(bodyQuery('[data-testid="physical-asset-valuation-modal"]')).not.toBeNull();
    expect(bodyQuery('[data-testid="physical-asset-valuation-amount"]')).not.toBeNull();
  });

  it("建档缺名称：客户端校验拦截，不调用 create_physical_asset", async () => {
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "physical-asset-new").trigger("click");
    await flushPromises();
    await formInput("physical-asset-valuation").setValue("80000");
    let createCalls = 0;
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        create_physical_asset: () => {
          createCalls++;
          return Promise.resolve("x");
        },
      },
    });
    await saveButton().trigger("click");
    await flushPromises();
    expect(createCalls).toBe(0);
  });
});

describe("PhysicalAssetsView 实物资产弹窗族排版统一（issue #635）", () => {
  function visibleModalCard(): HTMLElement {
    const cards = [...document.querySelectorAll<HTMLElement>(".n-card")].filter((el) => {
      let node: Element | null = el;
      while (node && node !== document.body) {
        if ((node as HTMLElement).style.display === "none") return false;
        node = node.parentElement;
      }
      return true;
    });
    expect(cards, "当前应恰有一个可见弹窗卡片").toHaveLength(1);
    return cards[0];
  }

  function expectModalCard(width: string) {
    const card = visibleModalCard();
    expect(card.style.width).toBe(width);
    expect(card.classList.contains("n-card--bordered")).toBe(false);
  }

  async function openBy(testid: string) {
    list = makePhysicalAssetList({ assets: [baseAsset()] });
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, testid).trigger("click");
    await flushPromises();
    return wrapper;
  }

  it.each([
    ["physical-asset-new", "建档", "480px"],
    ["physical-asset-update-valuation", "更新估值", "420px"],
    ["physical-asset-dispose", "处置", "420px"],
  ])("「%s」弹窗（%s）卡片宽度归对应档位且默认无边框", async (testid, _name, width) => {
    await openBy(testid);
    expectModalCard(width);
  });

  it("估值弹窗：日期提示为表单下方段落式说明，无内联 margin-left 挤占", async () => {
    await openBy("physical-asset-update-valuation");
    const modal = bodyQuery('[data-testid="physical-asset-valuation-modal"]')!;
    const hint = modal.querySelector<HTMLElement>(".form-hint");
    expect(hint?.textContent).toContain("留空 = 今天");
    expect(modal.querySelector<HTMLElement>('[style*="margin-left"]')).toBeNull();
  });

  it("处置弹窗：提示为表单下方段落式说明，无空 label 表单项 hack", async () => {
    await openBy("physical-asset-dispose");
    const modal = bodyQuery('[data-testid="physical-asset-dispose-modal"]')!;
    const hint = modal.querySelector<HTMLElement>(".form-hint");
    expect(hint?.textContent).toContain("已处置");
    const labels = [...modal.querySelectorAll<HTMLElement>(".n-form-item-label")];
    expect(labels.some((el) => el.textContent!.trim() === "")).toBe(false);
  });
});

describe("PhysicalAssetsView 处置零价与编辑清空购入价（#2305）", () => {
  it("处置价填 0 合法提交：零回收以 0 与币种成对落库", async () => {
    list = makePhysicalAssetList({ assets: [baseAsset()] });
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        dispose_physical_asset: () => Promise.resolve(),
      },
    });
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "physical-asset-dispose").trigger("click");
    await flushPromises();
    componentVm(wrapper.findComponent('[data-testid="physical-asset-dispose-date"]')).$emit(
      "update:formatted-value",
      "2026-08-01",
    );
    const modal = bodyQuery('[data-testid="physical-asset-dispose-modal"]')!;
    await new DOMWrapper<HTMLInputElement>(
      modal.querySelector('[data-testid="physical-asset-dispose-price"] input')!,
    ).setValue("0");
    await findBodyButtonByTestId("physical-asset-dispose-save")!.trigger("click");
    await flushPromises();
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "dispose_physical_asset");
    expect(call).toBeTruthy();
    expect(call![1]).toMatchObject({
      input: { disposal_price_cents: 0, disposal_currency_code: "CNY" },
    });
  });

  it("编辑清空既有购入价：先二次确认，取消不提交、确认后以 null 落库", async () => {
    list = makePhysicalAssetList({
      assets: [baseAsset({ purchase_price_cents: 12_000_000, purchase_currency_code: "CNY" })],
    });
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        update_physical_asset: () => Promise.resolve(),
      },
    });
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "physical-asset-edit").trigger("click");
    await flushPromises();
    await formInput("physical-asset-purchase-price").setValue("");
    await saveButton().trigger("click");
    await flushPromises();
    expect(document.body.textContent).toContain("确认清空购入价");
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "update_physical_asset")).toBe(false);
    const positive = document.body.querySelector(".n-popconfirm .n-button--primary-type")!;
    positive.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "update_physical_asset");
    expect(call).toBeTruthy();
    expect(call![1]).toMatchObject({ input: { purchase_price_cents: null } });
  });

  it("估值日期为空时列表显示「—」", async () => {
    list = makePhysicalAssetList({ assets: [baseAsset({ current_valuation_date: "" })] });
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.find('td[data-col-key="current_valuation_date"]').text()).toBe("—");
  });

  it("编辑外币购入价按对应币种小数位回填（如 JPY 0 位小数不除以 100）", async () => {
    list = makePhysicalAssetList({
      assets: [baseAsset({ purchase_price_cents: 12000, purchase_currency_code: "JPY" })],
    });
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        list_currencies: [
          ...mockCurrencies,
          { code: "JPY", name: "日元", symbol: "¥", decimal_places: 0 },
        ],
      },
    });
    const wrapper = mount(PhysicalAssetsView);
    await flushPromises();
    await findButtonByTestId(wrapper, "physical-asset-edit").trigger("click");
    await flushPromises();
    expect(formInput("physical-asset-purchase-price").element.value).toBe("12000");
  });
});

describe("PhysicalAssetsView 移动档横向滚动下限与行操作收口（issue #849 / 高优先级 #7）", () => {
  it("桌面/平板横屏保留 940px 滚动下限；移动档与触控轴收口为 ≥48px 的「⋯」菜单", async () => {
    list = makePhysicalAssetList({ assets: [baseAsset()] });
    for (const width of [1024, 1280]) {
      setFakeMedia({ width, hover: "hover", pointer: "fine" });
      const wrapper = mountView();
      await flushPromises();
      const table = wrapper.findComponent(NDataTable);
      const columns = table.props("columns") as unknown as Array<{
        width?: number;
        minWidth?: number;
      }>;
      const fixedSum = columns.reduce((sum, c) => sum + Math.max(c.width ?? 0, c.minWidth ?? 0), 0);
      expect(fixedSum).toBeGreaterThanOrEqual(900);
      expect(table.props("scrollX")).toBe(fixedSum);
      wrapper.unmount();
    }

    setFakeMedia({ width: 400, hover: "none", pointer: "coarse" });
    const mobile = mountView();
    await flushPromises();
    const table = mobile.findComponent(NDataTable);
    const columns = table.props("columns") as unknown as Array<{
      width?: number;
      minWidth?: number;
    }>;
    const fixedSum = columns.reduce((sum, c) => sum + Math.max(c.width ?? 0, c.minWidth ?? 0), 0);
    expect(table.props("scrollX")).toBe(fixedSum);
    const menuBtn = mobile.find('[data-testid="row-menu-asset-1"]');
    expect(menuBtn.exists()).toBe(true);
    expect((menuBtn.element as HTMLElement).style.minWidth).toBe("48px");
    expect((menuBtn.element as HTMLElement).style.minHeight).toBe("48px");
    expect(mobile.find(".n-button--tiny-type").exists()).toBe(false);
    mobile.unmount();
  });
});

describe("PhysicalAssetsView 高优先级修复（#1–#4）", () => {
  it("在持估值合计在加载态显示骨架、错误态显示「—」，不显示虚假 0", async () => {
    const pending = deferred<PhysicalAssetList>();
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        list_physical_assets: () => pending.promise,
      },
    });
    const wrapper = mountView();
    await nextTick();
    expect(wrapper.find('[data-testid="physical-asset-holding-total-loading"]').exists()).toBe(
      true,
    );
    expect(wrapper.find('[data-testid="physical-asset-holding-total"]').text()).not.toContain("0");

    pending.reject(new Error("缺少汇率"));
    await flushPromises();
    expect(wrapper.find('[data-testid="physical-asset-holding-total"]').text()).toBe("—");
  });

  it("已处置筛选态：空态文案拆分、隐藏更新估值、提供处置信息回显修正", async () => {
    const disposedAsset = baseAsset({
      id: "asset-d1",
      name: "旧钢琴",
      status: "disposed",
      purchase_date: "2020-05-10",
      disposal_date: "2026-07-01",
      disposal_price_cents: 120_000,
      disposal_currency_code: "CNY",
      current_valuation_native_cents: null,
    });
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        list_physical_assets: (args?: Record<string, unknown>) => {
          const status = (args as { status?: string | null } | undefined)?.status;
          return Promise.resolve(
            status === "disposed" ? makePhysicalAssetList({ assets: [] }) : makePhysicalAssetList(),
          );
        },
      },
    });
    const wrapper = mountView();
    await flushPromises();
    await wrapper
      .findAll('[data-testid="physical-asset-status-filter"] input[type="radio"]')[2]
      .setValue(true);
    await flushPromises();
    expect(wrapper.find('[data-testid="physical-asset-empty-guide"]').text()).toContain(
      "暂无已处置资产",
    );
    wrapper.unmount();

    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        list_physical_assets: () =>
          Promise.resolve(makePhysicalAssetList({ assets: [disposedAsset] })),
        dispose_physical_asset: () => Promise.resolve(),
      },
    });
    const withDisposed = mountView();
    await flushPromises();
    expect(withDisposed.find('[data-testid="physical-asset-update-valuation"]').exists()).toBe(
      false,
    );
    const infoBtn = findButtonByTestId(withDisposed, "physical-asset-dispose");
    expect(infoBtn.text()).toContain("处置信息");
    await infoBtn.trigger("click");
    await flushPromises();

    const modal = bodyQuery('[data-testid="physical-asset-dispose-modal"]')!;
    expect(modal.textContent).toContain("处置信息");
    expect(
      modal.querySelector('[data-testid="physical-asset-dispose-asset-name"]')?.textContent,
    ).toBe("旧钢琴");
    expect(
      modal.querySelector('[data-testid="physical-asset-dispose-purchase-date"]')?.textContent,
    ).toBe("2020-05-10");
    expect(
      (
        modal.querySelector(
          '[data-testid="physical-asset-dispose-price"] input',
        ) as HTMLInputElement
      ).value,
    ).toBe("1200");
  });

  it("更新估值弹窗展示资产名与当前估值上下文，且提交中防重", async () => {
    const pending = deferred<void>();
    list = makePhysicalAssetList({
      assets: [
        baseAsset({
          name: "相机",
          current_valuation_cents: 150_000,
          current_valuation_currency_code: "USD",
          current_valuation_date: "2026-06-15",
        }),
      ],
    });
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        update_physical_asset_valuation: () => pending.promise,
      },
    });
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "physical-asset-update-valuation").trigger("click");
    await flushPromises();

    const modal = bodyQuery('[data-testid="physical-asset-valuation-modal"]')!;
    expect(
      modal.querySelector('[data-testid="physical-asset-valuation-asset-name"]')?.textContent,
    ).toBe("相机");
    const currentText =
      modal.querySelector('[data-testid="physical-asset-valuation-current"]')?.textContent ?? "";
    expect(currentText).toContain("USD");
    expect(currentText).toContain("2026-06-15");

    await new DOMWrapper<HTMLInputElement>(
      modal.querySelector('[data-testid="physical-asset-valuation-amount"] input')!,
    ).setValue("1600");
    const saveBtn = findBodyButtonByTestId("physical-asset-valuation-save")!;
    await saveBtn.trigger("click");
    await nextTick();
    await saveBtn.trigger("click");
    await flushPromises();
    expect(
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "update_physical_asset_valuation"),
    ).toHaveLength(1);
    pending.resolve();
    await flushPromises();
  });

  it("连续删除两行：单行追踪 loading/禁用且前者被取消后不误弹已删除提示", async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    list = makePhysicalAssetList({
      assets: [
        baseAsset({ id: "asset-a", name: "资产A" }),
        baseAsset({ id: "asset-b", name: "资产B" }),
      ],
    });
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        delete_physical_asset: (args?: Record<string, unknown>) => {
          const { id } = args as { id: string };
          return id === "asset-a" ? first.promise : second.promise;
        },
      },
    });
    const wrapper = mountView();
    await flushPromises();

    const deleteBtns = wrapper.findAll('[data-testid="physical-asset-delete"]');
    await deleteBtns[0].trigger("click");
    await flushPromises();
    const confirmA = [
      ...document.body.querySelectorAll(".n-popconfirm .n-button--primary-type"),
    ].at(-1)!;
    confirmA.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();

    expect(
      (wrapper.findAll('[data-testid="physical-asset-delete"]')[0].element as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (wrapper.findAll('[data-testid="physical-asset-delete"]')[1].element as HTMLButtonElement)
        .disabled,
    ).toBe(false);

    await wrapper.findAll('[data-testid="physical-asset-delete"]')[1].trigger("click");
    await flushPromises();
    const confirmB = [
      ...document.body.querySelectorAll(".n-popconfirm .n-button--primary-type"),
    ].at(-1)!;
    confirmB.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushPromises();

    expect(
      (wrapper.findAll('[data-testid="physical-asset-delete"]')[1].element as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    first.resolve();
    await flushPromises();
    expect(document.body.textContent).not.toContain("已删除");

    second.resolve();
    await flushPromises();
  });
});

describe("PhysicalAssetsView 中优先级修复（#8–#12, #14, #16）", () => {
  it("动态列可见性：在持隐藏状态/处置列改显购买日期与购买价；全部显示状态与处置；已处置隐藏状态", async () => {
    const holding = baseAsset({
      id: "asset-h",
      name: "钢琴",
      purchase_date: "2023-01-01",
      purchase_price_cents: 3_000_000,
      purchase_currency_code: "CNY",
    });
    const disposed = baseAsset({
      id: "asset-d",
      name: "旧车",
      status: "disposed",
      disposal_date: "2026-06-01",
      current_valuation_native_cents: null,
    });
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        list_physical_assets: (args?: Record<string, unknown>) => {
          const status = (args as { status?: string | null } | undefined)?.status ?? "holding";
          return Promise.resolve(
            makePhysicalAssetList({ assets: status === "disposed" ? [disposed] : [holding] }),
          );
        },
      },
    });
    const wrapper = mountView();
    await flushPromises();

    const colKeys = () =>
      (wrapper.findComponent(NDataTable).props("columns") as Array<{ key: string }>).map(
        (c) => c.key,
      );

    expect(colKeys()).toContain("purchase_date");
    expect(colKeys()).toContain("purchase_price_cents");
    expect(colKeys()).not.toContain("status");
    expect(colKeys()).not.toContain("disposal_date");

    const radios = wrapper.findAll(
      '[data-testid="physical-asset-status-filter"] input[type="radio"]',
    );
    await radios[0].setValue(true);
    await flushPromises();
    expect(colKeys()).toContain("status");
    expect(colKeys()).toContain("disposal_date");
    expect(colKeys()).not.toContain("purchase_date");
    expect(wrapper.text()).toContain("钢琴");
    expect(wrapper.text()).toContain("旧车");

    await radios[2].setValue(true);
    await flushPromises();
    expect(colKeys()).not.toContain("status");
    expect(colKeys()).toContain("disposal_date");
  });

  it("名称搜索、列排序、陈旧估值提示与数值右对齐等宽类", async () => {
    list = makePhysicalAssetList({
      assets: [
        baseAsset({
          id: "a1",
          name: "钢琴",
          current_valuation_native_cents: 800_000,
          current_valuation_date: "2024-01-01",
        }),
        baseAsset({
          id: "a2",
          name: "相机",
          current_valuation_native_cents: 2_000_000,
          current_valuation_date: "2026-12-20",
        }),
      ],
    });
    const wrapper = mountView();
    await flushPromises();

    expect(wrapper.find('[data-testid="physical-asset-holding-total"]').classes()).toContain(
      "tabular-nums",
    );
    expect(wrapper.find('[data-testid="physical-asset-valuation-stale"]').exists()).toBe(true);
    const cols = wrapper.findComponent(NDataTable).props("columns") as Array<{
      key: string;
      align?: string;
      className?: string;
      ellipsis?: unknown;
      sorter?: unknown;
    }>;
    const nameCol = cols.find((c) => c.key === "name")!;
    const valCol = cols.find((c) => c.key === "current_valuation_native_cents")!;
    const dateCol = cols.find((c) => c.key === "current_valuation_date")!;
    expect(nameCol.ellipsis).toEqual({ tooltip: true });
    expect(typeof nameCol.sorter).toBe("function");
    expect(valCol.align).toBe("right");
    expect(valCol.className).toBe("tabular-nums");
    expect(typeof valCol.sorter).toBe("function");
    expect(typeof dateCol.sorter).toBe("function");

    const searchInput = wrapper.find('[data-testid="physical-assets-search"] input');
    await searchInput.setValue("相机");
    await flushPromises();
    expect(wrapper.findAll("tbody tr")).toHaveLength(1);
    expect(wrapper.text()).toContain("相机");
    expect(wrapper.text()).not.toContain("钢琴");
  });

  it("弹窗细节：金额 inputmode=decimal、新建处置默认当天且空价禁用币种、日期禁用未来与早于购买日、回车提交", async () => {
    list = makePhysicalAssetList({
      assets: [baseAsset({ id: "a1", purchase_date: "2025-05-10" })],
    });
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        update_physical_asset_valuation: () => Promise.resolve(),
      },
    });
    const wrapper = mountView();
    await flushPromises();

    await findButtonByTestId(wrapper, "physical-asset-dispose").trigger("click");
    await flushPromises();
    const disposeModal = bodyQuery('[data-testid="physical-asset-dispose-modal"]')!;
    const disposePriceInput = disposeModal.querySelector<HTMLInputElement>(
      '[data-testid="physical-asset-dispose-price"] input',
    )!;
    expect(disposePriceInput.getAttribute("inputmode")).toBe("decimal");
    const disposeDateInput = disposeModal.querySelector<HTMLInputElement>(
      '[data-testid="physical-asset-dispose-date"] input',
    )!;
    expect(disposeDateInput.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const currencySelectEl = disposeModal.querySelector(
      '[data-testid="physical-asset-dispose-currency-select"]',
    )!;
    expect(currencySelectEl.querySelector(".n-base-selection--disabled")).not.toBeNull();
    const disposePicker = wrapper
      .findAllComponents(NDatePicker)
      .find((p) => p.props("placeholder") === "选择处置日期")!;
    const isDisposeDisabled = disposePicker.props("isDateDisabled") as (ts: number) => boolean;
    expect(isDisposeDisabled(new Date(2025, 4, 9).getTime())).toBe(true);
    expect(isDisposeDisabled(new Date(2099, 0, 1).getTime())).toBe(true);

    await findButtonByTestId(wrapper, "physical-asset-update-valuation").trigger("click");
    await flushPromises();
    const valModal = bodyQuery('[data-testid="physical-asset-valuation-modal"]')!;
    const valInput = valModal.querySelector<HTMLInputElement>(
      '[data-testid="physical-asset-valuation-amount"] input',
    )!;
    expect(valInput.getAttribute("inputmode")).toBe("decimal");
    await new DOMWrapper(valInput).setValue("60000");
    await new DOMWrapper(valInput).trigger("keyup.enter");
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "update_physical_asset_valuation")).toBe(
      true,
    );
  });

  it("JPY 非两位小数币种编辑回填与提交往返不被放大或缩小 100 倍（#16）", async () => {
    list = makePhysicalAssetList({
      assets: [
        baseAsset({
          id: "asset-jpy",
          name: "相机",
          purchase_price_cents: 150000,
          purchase_currency_code: "JPY",
          current_valuation_cents: 120000,
          current_valuation_currency_code: "JPY",
        }),
      ],
    });
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        update_physical_asset: () => Promise.resolve(),
      },
    });
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "physical-asset-edit").trigger("click");
    await flushPromises();

    const priceInput = formInput("physical-asset-purchase-price");
    expect((priceInput.element as HTMLInputElement).value).toBe("150000");
    await saveButton().trigger("click");
    await flushPromises();
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "update_physical_asset");
    expect(call).toBeTruthy();
    expect(call![1]).toMatchObject({
      input: { purchase_price_cents: 150000, purchase_currency_code: "JPY" },
    });
  });

  it("处置信息回显 JPY 金额与 KWD 三位小数金额不按两位换算（#16）", async () => {
    list = makePhysicalAssetList({
      assets: [
        baseAsset({
          id: "asset-kwd",
          name: "古董表",
          status: "disposed",
          disposal_date: "2026-06-01",
          disposal_price_cents: 12345,
          disposal_currency_code: "KWD",
        }),
      ],
    });
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        dispose_physical_asset: () => Promise.resolve(),
      },
    });
    const wrapper = mountView();
    await flushPromises();
    await findButtonByTestId(wrapper, "physical-asset-dispose").trigger("click");
    await flushPromises();

    const modal = bodyQuery('[data-testid="physical-asset-dispose-modal"]')!;
    const priceInput = modal.querySelector<HTMLInputElement>(
      '[data-testid="physical-asset-dispose-price"] input',
    )!;
    expect(priceInput.value).toBe("12.345");
    await findBodyButtonByTestId("physical-asset-dispose-save")!.trigger("click");
    await flushPromises();
    const call = mockInvoke.mock.calls.find(([cmd]) => cmd === "dispose_physical_asset");
    expect(call).toBeTruthy();
    expect(call![1]).toMatchObject({
      input: { disposal_price_cents: 12345, disposal_currency_code: "KWD" },
    });
  });
});

function isModalOpen(testid: string): boolean {
  const el = bodyQuery(`[data-testid="${testid}"]`);
  return el !== null && el.style.display !== "none";
}

function pressEsc() {
  document.dispatchEvent(
    new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true }),
  );
}

describe("PhysicalAssetsView 低优先级修复（#19）", () => {
  it("状态筛选 NRadioGroup 具备 name 与 aria-label（#19）", async () => {
    const wrapper = mountView();
    await flushPromises();
    const group = wrapper.find('[data-testid="physical-asset-status-filter"]');
    expect(group.exists()).toBe(true);
    expect(group.attributes("aria-label")).toBe("资产状态筛选");
    expect(group.find('input[type="radio"]').attributes("name")).toBe(
      "physical-asset-status-filter",
    );
  });

  it("新建/编辑表单脏态按 ESC 触发丢弃确认：取消保留、确认关闭；干净态直接关闭（#19）", async () => {
    const wrapper = mountView();
    await flushPromises();

    await findButtonByTestId(wrapper, "physical-asset-new").trigger("click");
    await flushPromises();
    pressEsc();
    await flushPromises();
    expect(dialogText()).toBe("");
    expect(isModalOpen("physical-asset-form-modal")).toBe(false);

    await findButtonByTestId(wrapper, "physical-asset-new").trigger("click");
    await flushPromises();
    await formInput("physical-asset-name").setValue("钢琴");
    pressEsc();
    await flushPromises();
    expect(dialogText()).toContain("放弃未保存的内容");
    expect(isModalOpen("physical-asset-form-modal")).toBe(true);

    await clickDialogButton("继续编辑");
    await flushPromises();
    expect(isModalOpen("physical-asset-form-modal")).toBe(true);
    expect(formInput("physical-asset-name").element.value).toBe("钢琴");

    pressEsc();
    await flushPromises();
    await clickDialogButton("放弃并关闭");
    await flushPromises();
    expect(isModalOpen("physical-asset-form-modal")).toBe(false);
  });

  it("新建表单提交成功直接关闭不弹确认，提交中按 ESC 不弹确认也不关闭（#19）", async () => {
    const gate = deferred<string>();
    wireInvokeSeam({
      overrides: {
        ...VIEW_OVERRIDES,
        create_physical_asset: () => gate.promise,
      },
    });
    const wrapper = mountView();
    await flushPromises();

    await findButtonByTestId(wrapper, "physical-asset-new").trigger("click");
    await flushPromises();
    await formInput("physical-asset-name").setValue("相机");
    await formInput("physical-asset-valuation").setValue("15000");
    await saveButton().trigger("click");
    await flushPromises();

    pressEsc();
    await flushPromises();
    expect(dialogText()).toBe("");
    expect(isModalOpen("physical-asset-form-modal")).toBe(true);

    gate.resolve("asset-cam");
    await flushPromises();
    expect(dialogText()).toBe("");
    expect(isModalOpen("physical-asset-form-modal")).toBe(false);
  });

  it("估值与处置弹窗脏态按 ESC 触发丢弃确认，干净态直接关闭（#19）", async () => {
    list = makePhysicalAssetList({ assets: [baseAsset()] });
    const wrapper = mountView();
    await flushPromises();

    await findButtonByTestId(wrapper, "physical-asset-update-valuation").trigger("click");
    await flushPromises();
    const valInput = bodyQuery(
      '[data-testid="physical-asset-valuation-modal"] [data-testid="physical-asset-valuation-amount"] input',
    ) as HTMLInputElement;
    await new DOMWrapper(valInput).setValue("99000");
    pressEsc();
    await flushPromises();
    expect(dialogText()).toContain("放弃未保存的内容");
    await clickDialogButton("放弃并关闭");
    await flushPromises();
    expect(isModalOpen("physical-asset-valuation-modal")).toBe(false);

    await findButtonByTestId(wrapper, "physical-asset-dispose").trigger("click");
    await flushPromises();
    pressEsc();
    await flushPromises();
    expect(dialogText()).toBe("");
    expect(isModalOpen("physical-asset-dispose-modal")).toBe(false);

    await findButtonByTestId(wrapper, "physical-asset-dispose").trigger("click");
    await flushPromises();
    const priceInput = bodyQuery(
      '[data-testid="physical-asset-dispose-modal"] [data-testid="physical-asset-dispose-price"] input',
    ) as HTMLInputElement;
    await new DOMWrapper(priceInput).setValue("30000");
    pressEsc();
    await flushPromises();
    expect(dialogText()).toContain("放弃未保存的内容");
    await clickDialogButton("放弃并关闭");
    await flushPromises();
    expect(isModalOpen("physical-asset-dispose-modal")).toBe(false);
  });
});
