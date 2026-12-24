import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises, type VueWrapper } from "@vue/test-utils";
import { NDatePicker, NInputNumber } from "naive-ui";
import { useReferenceStore } from "@/stores/reference";
import ManualPriceModal from "@/investment/ManualPriceModal.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import { makeInstrument } from "./factories";
import { todayStr } from "@ledger/utils/date";
import type { Instrument } from "@ledger/types";

const instrument: Instrument = makeInstrument({
  id: "inst-quote-1",
  symbol: "稳稳地幸福",
  type: "other",
  name: "稳稳地幸福",
  market: "unknown",
  source: "manual",
});

async function mountModal(onQuoted?: (msg: string) => void) {
  const wrapper = mount(ManualPriceModal, {
    props: { show: true, instrument, ...(onQuoted ? { onQuoted } : {}) },
  });
  await flushPromises();
  return wrapper;
}

function bodyQuery(selector: string): HTMLElement | null {
  return document.body.querySelector(selector);
}

function submitButton(): HTMLButtonElement {
  return bodyQuery('[data-testid="submit-manual-quote"]') as HTMLButtonElement;
}

async function setPrice(wrapper: VueWrapper, value: number | null) {
  wrapper.findComponent(NInputNumber).vm.$emit("update:value", value);
  await flushPromises();
}

async function clickSubmit() {
  bodyQuery('[data-testid="submit-manual-quote"]')!.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true }),
  );
  await flushPromises();
}

beforeEach(async () => {
  wireInvokeSeam();
  await useReferenceStore().refresh();
});

describe("ManualPriceModal 手动报价弹窗（issue #291 / ADR-0036）", () => {
  it("打开时日期默认今天、价格为空；标题带标的代码；价格未填时提交禁用、不发请求", async () => {
    await mountModal();
    expect(document.body.textContent).toContain("录价 — 稳稳地幸福");
    const dateInput = bodyQuery('[data-testid="manual-quote-date"]')!.querySelector("input")!;
    expect((dateInput as HTMLInputElement).value).toBe(todayStr());
    expect(submitButton().disabled).toBe(true);
    expect(mockInvoke).not.toHaveBeenCalledWith("record_manual_price", expect.anything());
  });

  it("价格为 0 或负数时提交禁用（价格 > 0 校验，与后端同款）", async () => {
    const wrapper = await mountModal();
    await setPrice(wrapper, 0);
    expect(submitButton().disabled).toBe(true);
    await setPrice(wrapper, -1.5);
    expect(submitButton().disabled).toBe(true);
    expect(mockInvoke).not.toHaveBeenCalledWith("record_manual_price", expect.anything());
  });

  it("提交：价格换算万分之一元、日期为今天 ISO；emit quoted（现价更新回执）并关弹窗", async () => {
    const quoted: string[] = [];
    const wrapper = await mountModal((msg) => quoted.push(msg));
    await setPrice(wrapper, 1.318);
    expect(submitButton().disabled).toBe(false);
    wireInvokeSeam({
      overrides: {
        record_manual_price: () =>
          Promise.resolve({ history_written: true, current_price_written: true }),
      },
    });
    await clickSubmit();
    expect(mockInvoke).toHaveBeenCalledWith("record_manual_price", {
      input: {
        instrument_id: "inst-quote-1",
        date: todayStr(),
        price_cents: 13180,
      },
    });
    expect(quoted).toEqual(["已录价：稳稳地幸福 现价更新为 ¥1.318"]);
    expect(wrapper.emitted("update:show")).toContainEqual([false]);
  });

  it("外币标的录价回执带币种符号（formatPrice 传 Currency，#20）", async () => {
    wireInvokeSeam({
      overrides: {
        list_currencies: [
          { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
          { code: "USD", name: "美元", symbol: "$", decimal_places: 2 },
        ],
      },
    });
    await useReferenceStore().refresh();
    const quoted: string[] = [];
    const usdInstrument = { id: "inst-usd", symbol: "AAPL", currency_code: "USD" };
    const wrapper = mount(ManualPriceModal, {
      props: { show: true, instrument: usdInstrument, onQuoted: (m: string) => quoted.push(m) },
    });
    await flushPromises();
    wrapper.findComponent(NInputNumber).vm.$emit("update:value", 1.318);
    await flushPromises();
    wireInvokeSeam({
      overrides: {
        record_manual_price: () =>
          Promise.resolve({ history_written: true, current_price_written: true }),
      },
    });
    await clickSubmit();
    expect(quoted).toEqual(["已录价：AAPL 现价更新为 $1.318"]);
    wrapper.unmount();
  });

  it("回填旧价（current_price_written=false）：回执提示只沉淀历史、现价保持不变", async () => {
    const quoted: string[] = [];
    const wrapper = await mountModal((msg) => quoted.push(msg));
    await setPrice(wrapper, 0.9);
    wireInvokeSeam({
      overrides: {
        record_manual_price: () =>
          Promise.resolve({ history_written: true, current_price_written: false }),
      },
    });
    await clickSubmit();
    expect(quoted).toEqual(["已沉淀历史价格（早于最新价格点，稳稳地幸福 现价保持不变）"]);
    expect(wrapper.emitted("update:show")).toContainEqual([false]);
  });

  it("后端拒绝（如价格校验）：弹窗内展示中文报错，弹窗不关、无 quoted 回执", async () => {
    const quoted: string[] = [];
    const wrapper = await mountModal((msg) => quoted.push(msg));
    await setPrice(wrapper, 1.318);
    wireInvokeSeam({
      overrides: {
        record_manual_price: () => Promise.reject({ kind: "Invalid", message: "价格必须大于 0" }),
      },
    });
    await clickSubmit();
    const err = bodyQuery('[data-testid="manual-quote-error"]')!;
    expect(err.textContent).toContain("价格必须大于 0");
    expect(err.textContent).not.toContain("[object Object]");
    expect(wrapper.emitted("update:show") ?? []).not.toContainEqual([false]);
    expect(quoted).toEqual([]);
  });

  it("未来日期被禁用并提示原因（issue #2299）", async () => {
    const wrapper = await mountModal();
    await setPrice(wrapper, 1.318);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;
    wrapper.findComponent(AppDatePicker).vm.$emit("update:formatted-value", tomorrowStr);
    await flushPromises();
    expect(document.body.textContent).toContain("日期不能晚于今天");
    expect(submitButton().disabled).toBe(true);
    expect(mockInvoke).not.toHaveBeenCalledWith("record_manual_price", expect.anything());
    const isDisabled = wrapper.findComponent(NDatePicker).props("isDateDisabled") as (
      ts: number,
    ) => boolean;
    expect(typeof isDisabled).toBe("function");
    expect(isDisabled(tomorrow.getTime())).toBe(true);
    expect(isDisabled(Date.now())).toBe(false);
  });

  it("价格框标注币种与单位（issue #2299）", async () => {
    await mountModal();
    expect(document.body.textContent).toContain("以 CNY 计价");
    const priceInput = bodyQuery('[data-testid="manual-quote-price"]')!.querySelector("input")!;
    expect((priceInput as HTMLInputElement).placeholder).toContain("CNY");
  });

  it("日期经 AppDatePicker 封装接入（弹层注册表，ADR-0035）；不直接用裸 NDatePicker", async () => {
    const wrapper = await mountModal();
    expect(wrapper.findComponent(AppDatePicker).exists()).toBe(true);
  });
});
