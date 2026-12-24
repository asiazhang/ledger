import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { nextTick } from "vue";
import { NSelect } from "naive-ui";
import { useReferenceStore } from "@/stores/reference";
import AddInstrumentModal from "@/investment/AddInstrumentModal.vue";
import type { Currency } from "@ledger/types";

const mockCurrencies: Currency[] = [
  { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
  { code: "USD", name: "美元", symbol: "$", decimal_places: 2 },
];

const BASE_OVERRIDES = { list_currencies: mockCurrencies };

const stockHit = {
  instrument_id: "inst-1",
  symbol: "159915",
  name: "创业板ETF",
  type: "etf",
  market: "sz",
  currency_code: "CNY",
  price_cents: 23450,
  price_date: "2026-09-04",
  price_written: true,
};

const fundHit = {
  instrument_id: "inst-fund",
  symbol: "000001",
  name: "华夏成长混合",
  fund_class: "",
  nav_cents: 13180,
  nav_date: "2026-08-28",
  price_written: true,
};

function stockNotFound(code: string) {
  return Promise.reject({
    kind: "Invalid",
    code: "sync.stock-not-found",
    message: `查无股票代码 ${code}，请核对后重试`,
    params: [code],
  });
}

async function mountModal(onAdded?: (msg: string) => void) {
  const wrapper = mount(AddInstrumentModal, {
    props: { show: true, ...(onAdded ? { onAdded } : {}) },
  });
  await flushPromises();
  return wrapper;
}

function bodyQuery(selector: string): HTMLElement | null {
  return document.body.querySelector(selector);
}

async function setInput(testid: string, value: string) {
  const input = bodyQuery(`[data-testid="${testid}"]`)!.querySelector("input")!;
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await nextTick();
  await flushPromises();
}

async function clickBody(testid: string) {
  bodyQuery(`[data-testid="${testid}"]`)!.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true }),
  );
  await nextTick();
  await flushPromises();
}

type MountedModal = Awaited<ReturnType<typeof mountModal>>;

async function selectMarket(wrapper: MountedModal, value: string) {
  wrapper.findAllComponents(NSelect)[0].vm.$emit("update:value", value);
  await nextTick();
  await flushPromises();
}

function submitButton(): HTMLButtonElement {
  return bodyQuery('[data-testid="submit-add-instrument"]') as HTMLButtonElement;
}

beforeEach(async () => {
  wireInvokeSeam({ overrides: BASE_OVERRIDES });
  await useReferenceStore().refresh();
});

describe("AddInstrumentModal 添加投资标的弹窗（issue #826 / spec #690）", () => {
  it("市场必选：未选市场时提交禁用；选市场+输代码后启用", async () => {
    const wrapper = await mountModal();
    expect(submitButton().disabled).toBe(true);
    await setInput("add-instrument-code", "600519");
    expect(submitButton().disabled).toBe(true);
    await selectMarket(wrapper, "sh");
    expect(submitButton().disabled).toBe(false);
  });

  it("沪市通道提交：调用 add_instrument_by_code（market=sh），成功回执回显识别类型与现价并关弹窗", async () => {
    const added: string[] = [];
    const wrapper = await mountModal((msg) => added.push(msg));
    await selectMarket(wrapper, "sh");
    await setInput("add-instrument-code", "600519");
    wireInvokeSeam({
      overrides: {
        ...BASE_OVERRIDES,
        add_instrument_by_code: () => Promise.resolve(stockHit),
      },
    });
    await clickBody("submit-add-instrument");
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("add_instrument_by_code", {
      market: "sh",
      code: "600519",
    });
    expect(added[0]).toContain("创业板ETF");
    expect(added[0]).toContain("ETF");
    expect(added[0]).toContain("¥2.345");
    expect(added).toHaveLength(1);
    expect(wrapper.emitted("update:show")).toContainEqual([false]);
  });

  it("外币股票命中回执带对应币种符号（USD 结果走 currency_code，#20）", async () => {
    const added: string[] = [];
    const wrapper = await mountModal((msg) => added.push(msg));
    await selectMarket(wrapper, "us");
    await setInput("add-instrument-code", "AAPL");
    wireInvokeSeam({
      overrides: {
        ...BASE_OVERRIDES,
        add_instrument_by_code: () =>
          Promise.resolve({ ...stockHit, currency_code: "USD", symbol: "AAPL", name: "苹果" }),
      },
    });
    await clickBody("submit-add-instrument");
    await flushPromises();
    expect(added[0]).toContain("$");
    expect(added[0]).not.toContain("¥");
    wrapper.unmount();
  });

  it("场外基金通道提交：走既有 add_fund_by_code（语义不变），成功回执回显基金形态", async () => {
    const added: string[] = [];
    const wrapper = await mountModal((msg) => added.push(msg));
    await selectMarket(wrapper, "fund");
    await setInput("add-instrument-code", "000001");
    wireInvokeSeam({
      overrides: {
        ...BASE_OVERRIDES,
        add_fund_by_code: () => Promise.resolve(fundHit),
      },
    });
    await clickBody("submit-add-instrument");
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("add_fund_by_code", { code: "000001" });
    expect(added[0]).toContain("华夏成长混合");
    expect(added[0]).toContain("¥1.318");
    expect(added[0]).not.toContain("· ）");
    expect(wrapper.emitted("update:show")).toContainEqual([false]);
  });

  it("基金通道非 6 位代码：前端提前拦截，提交禁用不发请求", async () => {
    const wrapper = await mountModal();
    await selectMarket(wrapper, "fund");
    await setInput("add-instrument-code", "12345");
    expect(submitButton().disabled).toBe(true);
    expect(mockInvoke).not.toHaveBeenCalledWith("add_fund_by_code", expect.anything());
  });

  it("基金代码格式不符时框内提示 6 位数字原因（issue #2299）", async () => {
    const wrapper = await mountModal();
    await selectMarket(wrapper, "fund");
    await setInput("add-instrument-code", "12345");
    expect(document.body.textContent).toContain("基金代码为 6 位数字");
    await setInput("add-instrument-code", "000001");
    expect(document.body.textContent).not.toContain("基金代码为 6 位数字");
    expect(submitButton().disabled).toBe(false);
  });

  it("自定义标的通道：选中即展开建档表单（零网络请求），按钮切为「创建」", async () => {
    const wrapper = await mountModal();
    await selectMarket(wrapper, "custom");
    expect(bodyQuery('[data-testid="add-instrument-name"]')).not.toBeNull();
    expect(bodyQuery('[data-testid="add-instrument-type"]')).not.toBeNull();
    expect(bodyQuery('[data-testid="add-instrument-currency"]')).not.toBeNull();
    expect(submitButton().textContent).toContain("创建");
    await setInput("add-instrument-code", "HW-VR");
    expect(submitButton().disabled).toBe(true);
    await setInput("add-instrument-name", "华为虚拟股");
    expect(submitButton().disabled).toBe(true);
    expect(mockInvoke).not.toHaveBeenCalledWith("add_instrument_by_code", expect.anything());
    expect(mockInvoke).not.toHaveBeenCalledWith("add_fund_by_code", expect.anything());
    expect(mockInvoke).not.toHaveBeenCalledWith("create_instrument", expect.anything());
  });

  it("自定义标的通道类型白名单恰三选（债券/ETF/其他）：无股票、无基金", async () => {
    const wrapper = await mountModal();
    await selectMarket(wrapper, "custom");
    const typeSelect = wrapper.findAllComponents(NSelect)[1];
    const options = typeSelect.props("options") as { label: string; value: string }[];
    expect(options.map((o) => o.value)).toEqual(["bond", "etf", "other"]);
    expect(options.map((o) => o.label)).toEqual(["债券", "ETF", "其他"]);
  });

  it("自定义标的通道提交：代码自由文本即可（无 6 位约束），create_instrument 市场 null 落 unknown", async () => {
    const added: string[] = [];
    const wrapper = await mountModal((msg) => added.push(msg));
    await selectMarket(wrapper, "custom");
    await setInput("add-instrument-code", "HW-VR");
    await setInput("add-instrument-name", "华为虚拟股");
    wrapper.findAllComponents(NSelect)[1].vm.$emit("update:value", "other");
    await nextTick();
    wireInvokeSeam({
      overrides: {
        ...BASE_OVERRIDES,
        create_instrument: Promise.resolve("inst-new"),
      },
    });
    expect(submitButton().disabled).toBe(false);
    await clickBody("submit-add-instrument");
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("create_instrument", {
      input: {
        symbol: "HW-VR",
        type: "other",
        name: "华为虚拟股",
        currency_code: "CNY",
        market: null,
      },
    });
    expect(added[0]).toContain("华为虚拟股");
    expect(wrapper.emitted("update:show")).toContainEqual([false]);
  });

  it("股票通道未命中：只报错+引导切换自定义标的通道，不展开建档表单、弹窗不关", async () => {
    const added: string[] = [];
    const wrapper = await mountModal((msg) => added.push(msg));
    await selectMarket(wrapper, "us");
    await setInput("add-instrument-code", "NOPE");
    wireInvokeSeam({
      overrides: {
        ...BASE_OVERRIDES,
        add_instrument_by_code: () => stockNotFound("NOPE"),
      },
    });
    await clickBody("submit-add-instrument");
    await flushPromises();
    expect(bodyQuery('[data-testid="add-instrument-error"]')!.textContent).toContain(
      "查无股票代码",
    );
    expect(bodyQuery('[data-testid="add-instrument-not-found-hint"]')!.textContent).toContain(
      "自定义标的",
    );
    expect(bodyQuery('[data-testid="add-instrument-name"]')).toBeNull();
    expect(wrapper.emitted("update:show") ?? []).not.toContainEqual([false]);
    expect(added).toEqual([]);
  });

  it("行情临时不可达：报错但无引导文案（临时故障非数据源未覆盖）", async () => {
    const wrapper = await mountModal();
    await selectMarket(wrapper, "sh");
    await setInput("add-instrument-code", "600519");
    wireInvokeSeam({
      overrides: {
        ...BASE_OVERRIDES,
        add_instrument_by_code: () => Promise.reject({ kind: "Io", message: "行情源临时不可达" }),
      },
    });
    await clickBody("submit-add-instrument");
    await flushPromises();
    expect(bodyQuery('[data-testid="add-instrument-error"]')!.textContent).toContain(
      "行情源临时不可达",
    );
    expect(bodyQuery('[data-testid="add-instrument-not-found-hint"]')).toBeNull();
    expect(bodyQuery('[data-testid="add-instrument-name"]')).toBeNull();
  });

  it("基金通道未命中：报错但无引导（fund 唯一创建入口仍为按代码即拉）", async () => {
    const wrapper = await mountModal();
    await selectMarket(wrapper, "fund");
    await setInput("add-instrument-code", "999999");
    wireInvokeSeam({
      overrides: {
        ...BASE_OVERRIDES,
        add_fund_by_code: () =>
          Promise.reject({
            kind: "Invalid",
            code: "sync.fund-not-found",
            message: "查无基金代码 999999，请核对后重试",
            params: ["999999"],
          }),
      },
    });
    await clickBody("submit-add-instrument");
    await flushPromises();
    expect(bodyQuery('[data-testid="add-instrument-error"]')!.textContent).toContain(
      "查无基金代码",
    );
    expect(bodyQuery('[data-testid="add-instrument-not-found-hint"]')).toBeNull();
    expect(bodyQuery('[data-testid="add-instrument-name"]')).toBeNull();
  });

  it("通道切换：自定义标的 ↔ 股票通道，建档表单随通道收放、报错清空", async () => {
    const wrapper = await mountModal();
    await selectMarket(wrapper, "custom");
    expect(bodyQuery('[data-testid="add-instrument-name"]')).not.toBeNull();
    await selectMarket(wrapper, "sh");
    expect(bodyQuery('[data-testid="add-instrument-name"]')).toBeNull();
    expect(bodyQuery('[data-testid="add-instrument-custom-hint"]')).toBeNull();
    await selectMarket(wrapper, "custom");
    expect(bodyQuery('[data-testid="add-instrument-name"]')).not.toBeNull();
    expect(bodyQuery('[data-testid="add-instrument-custom-hint"]')).not.toBeNull();
  });
});
