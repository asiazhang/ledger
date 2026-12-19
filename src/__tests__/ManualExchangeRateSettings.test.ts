import { describe, it, expect } from "vitest";
import { mockInvoke, wireInvokeSeam, lastInvokeArgs } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { NInputNumber, NSelect } from "naive-ui";
import ManualExchangeRateSettings from "@/settings/ManualExchangeRateSettings.vue";
import { todayStr } from "@ledger/utils/date";
import type { Currency, ExchangeRate } from "@ledger/types";

const CURRENCIES: Currency[] = [
  { code: "USD", name: "美元", symbol: "$", decimal_places: 2 },
  { code: "CNY", name: "人民币", symbol: "¥", decimal_places: 2 },
  { code: "EUR", name: "欧元", symbol: "€", decimal_places: 2 },
];

function rateRow(overrides: Partial<ExchangeRate> = {}): ExchangeRate {
  return {
    id: "fx-1",
    base_code: "USD",
    quote_code: "CNY",
    rate: 7.1,
    priced_at: "2026-06-01",
    source: "ecb",
    updated_at: "2026-06-01T00:00:00Z",
    version: 1,
    device_id: "test",
    ...overrides,
  };
}

async function mountCard(rates: ExchangeRate[]) {
  const seam = wireInvokeSeam({
    refreshReferenceStores: true,
    defaults: {
      list_currencies: CURRENCIES,
      list_exchange_rates: rates,
      create_exchange_rate: "fx-new",
    },
  });
  await seam.ready;
  const wrapper = mount(ManualExchangeRateSettings);
  await flushPromises();
  return wrapper;
}

function selects(wrapper: ReturnType<typeof mount>) {
  return wrapper.findAllComponents(NSelect);
}

function saveButton(wrapper: ReturnType<typeof mount>) {
  return wrapper.find('[data-testid="manual-fx-save"]');
}

describe("ManualExchangeRateSettings.vue — 设置页手动录入汇率（issue #2347）", () => {
  it("渲染手动录入卡片：文案标明只落当前汇率、不进周历史，并附现有汇率列表", async () => {
    const wrapper = await mountCard([
      rateRow(),
      rateRow({ id: "fx-2", base_code: "EUR", quote_code: "CNY", rate: 7.8, source: "manual" }),
    ]);
    expect(wrapper.text()).toContain("手动录入汇率");
    expect(wrapper.text()).toContain("只落当前汇率");
    expect(wrapper.text()).toContain("不会进入 fx_rate_history 周历史");
    const rows = wrapper.findAll('[data-testid="manual-fx-rate-row"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.text()).toContain("USD -> CNY");
    expect(rows[0]!.text()).toContain("7.1");
    expect(rows[0]!.text()).toContain("2026-06-01");
    expect(rows[0]!.text()).not.toContain("手动");
    expect(rows[1]!.text()).toContain("EUR -> CNY");
    expect(rows[1]!.text()).toContain("手动");
  });

  it("无汇率记录时列表区呈现空态文案", async () => {
    const wrapper = await mountCard([]);
    expect(wrapper.text()).toContain("暂无汇率记录");
    expect(wrapper.findAll('[data-testid="manual-fx-rate-row"]')).toHaveLength(0);
  });

  it("挂载拉取现有汇率列表（list_exchange_rates）", async () => {
    await mountCard([rateRow()]);
    expect(mockInvoke.mock.calls.some(([c]) => c === "list_exchange_rates")).toBe(true);
  });

  it('保存：以 source="manual" 调 create_exchange_rate，成功后回显并刷新列表', async () => {
    const rates: ExchangeRate[] = [];
    const seam = wireInvokeSeam({
      refreshReferenceStores: true,
      defaults: { list_currencies: CURRENCIES, list_exchange_rates: rates },
      overrides: {
        create_exchange_rate: (args) => {
          const input = (args as { input: Record<string, unknown> }).input;
          rates.push(
            rateRow({
              id: "fx-new",
              base_code: String(input.base_code),
              quote_code: String(input.quote_code),
              rate: Number(input.rate),
              priced_at: String(input.priced_at),
              source: "manual",
            }),
          );
          return "fx-new";
        },
      },
    });
    await seam.ready;
    const wrapper = mount(ManualExchangeRateSettings);
    await flushPromises();

    await wrapper.findComponent(NInputNumber).vm.$emit("update:value", 7.12);
    await flushPromises();
    await saveButton(wrapper).trigger("click");
    await flushPromises();

    expect(lastInvokeArgs("create_exchange_rate")).toEqual({
      input: {
        base_code: "USD",
        quote_code: "CNY",
        rate: 7.12,
        priced_at: todayStr(),
        source: "manual",
      },
    });
    expect(wrapper.text()).toContain("已保存 USD -> CNY = 7.12");
    const rows = wrapper.findAll('[data-testid="manual-fx-rate-row"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("7.12");
    expect(rows[0]!.text()).toContain("手动");
  });

  it("币种对相同：呈现校验文案且保存按钮禁用，不调 create_exchange_rate", async () => {
    const wrapper = await mountCard([]);
    await wrapper.findComponent(NInputNumber).vm.$emit("update:value", 7.12);
    await flushPromises();
    selects(wrapper)[1]!.vm.$emit("update:value", "USD");
    await flushPromises();
    expect(wrapper.text()).toContain("原币种与目标币种不能相同");
    expect(saveButton(wrapper).attributes("disabled")).toBeDefined();
    await saveButton(wrapper).trigger("click");
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([c]) => c === "create_exchange_rate")).toBe(false);
  });

  it("汇率非正：呈现校验文案且不可保存", async () => {
    const wrapper = await mountCard([]);
    await wrapper.findComponent(NInputNumber).vm.$emit("update:value", 0);
    await flushPromises();
    expect(wrapper.text()).toContain("汇率必须大于 0");
    expect(saveButton(wrapper).attributes("disabled")).toBeDefined();
  });

  it("保存失败：错误按码本地化呈现，附保存失败前缀", async () => {
    const seam = wireInvokeSeam({
      refreshReferenceStores: true,
      defaults: { list_currencies: CURRENCIES, list_exchange_rates: [] },
      overrides: {
        create_exchange_rate: () =>
          Promise.reject({
            kind: "Invalid",
            code: "fx.rate-positive",
            message: "后端原文（与模板不同文）：rate<=0",
          }),
      },
    });
    await seam.ready;
    const wrapper = mount(ManualExchangeRateSettings);
    await flushPromises();
    await wrapper.findComponent(NInputNumber).vm.$emit("update:value", 7.12);
    await flushPromises();
    await saveButton(wrapper).trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("保存汇率失败");
    expect(wrapper.text()).toContain("汇率必须大于 0");
    expect(wrapper.text()).not.toContain("rate<=0");
  });

  it("汇率列表读取失败：呈现读取失败文案，表单仍在场", async () => {
    const seam = wireInvokeSeam({
      refreshReferenceStores: true,
      defaults: { list_currencies: CURRENCIES },
      overrides: {
        list_exchange_rates: () => Promise.reject(new Error("boom")),
      },
    });
    await seam.ready;
    const wrapper = mount(ManualExchangeRateSettings);
    await flushPromises();
    expect(wrapper.text()).toContain("读取汇率列表失败");
    expect(wrapper.text()).toContain("手动录入汇率");
  });
});
