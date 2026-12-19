import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { NSelect } from "naive-ui";
import { useReferenceStore } from "@/stores/reference";
import EditInstrumentModal from "@/investment/EditInstrumentModal.vue";
import { makeInstrument } from "./factories";
import type { Instrument } from "@ledger/types";

const instrument: Instrument = makeInstrument({
  id: "inst-manual-1",
  symbol: "稳稳地幸福",
  type: "other",
  name: "稳稳地幸福",
  market: "unknown",
  source: "manual",
});

function bodyQuery(selector: string): HTMLElement | null {
  return document.body.querySelector(selector);
}

async function mountModal(target: Instrument = instrument, onUpdated?: (msg: string) => void) {
  const wrapper = mount(EditInstrumentModal, {
    props: { show: true, instrument: target, ...(onUpdated ? { onUpdated } : {}) },
  });
  await flushPromises();
  return wrapper;
}

async function setNameInput(value: string) {
  const input = bodyQuery('[data-testid="edit-instrument-name"]')!.querySelector(
    "input",
  )! as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await flushPromises();
}

async function clickSubmit() {
  bodyQuery('[data-testid="submit-edit-instrument"]')!.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true }),
  );
  await flushPromises();
}

beforeEach(async () => {
  wireInvokeSeam();
  await useReferenceStore().refresh();
});

describe("EditInstrumentModal 手动标的改名改市场弹窗（issue #2345）", () => {
  it("打开时名称与市场回填当前值，标题带标的代码", async () => {
    await mountModal();
    expect(document.body.textContent).toContain("编辑标的 — 稳稳地幸福");
    const input = bodyQuery('[data-testid="edit-instrument-name"]')!.querySelector(
      "input",
    )! as HTMLInputElement;
    expect(input.value).toBe("稳稳地幸福");
  });

  it("提交：以 id + 修剪后名称 + 市场调用 update_instrument_manual，emit updated 并关弹窗", async () => {
    const updated: string[] = [];
    const wrapper = await mountModal(instrument, (msg) => updated.push(msg));
    await setNameInput("  好幸福  ");
    wrapper.findComponent(NSelect).vm.$emit("update:value", "sh");
    await flushPromises();
    wireInvokeSeam({
      overrides: { update_instrument_manual: () => Promise.resolve() },
    });
    await clickSubmit();
    expect(mockInvoke).toHaveBeenCalledWith("update_instrument_manual", {
      id: "inst-manual-1",
      name: "好幸福",
      market: "sh",
    });
    expect(updated).toEqual(["已更新标的：好幸福"]);
    expect(wrapper.emitted("update:show")).toContainEqual([false]);
  });

  it("名称为空时提交禁用、不发请求", async () => {
    await mountModal();
    await setNameInput("   ");
    const submit = bodyQuery('[data-testid="submit-edit-instrument"]') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(mockInvoke).not.toHaveBeenCalledWith("update_instrument_manual", expect.anything());
  });

  it("后端拒绝（如同步来源标的）：弹窗内展示中文报错，弹窗不关、无 updated 回执", async () => {
    const updated: string[] = [];
    const wrapper = await mountModal(instrument, (msg) => updated.push(msg));
    await setNameInput("好幸福");
    wireInvokeSeam({
      overrides: {
        update_instrument_manual: () =>
          Promise.reject({
            kind: "Invalid",
            message: "同步来源标的不支持编辑：名称与市场由按代码查询/创建带回权威信息维护",
          }),
      },
    });
    await clickSubmit();
    const err = bodyQuery('[data-testid="edit-instrument-error"]')!;
    expect(err.textContent).toContain("同步来源标的不支持编辑");
    expect(err.textContent).not.toContain("[object Object]");
    expect(wrapper.emitted("update:show") ?? []).not.toContainEqual([false]);
    expect(updated).toEqual([]);
  });

  it("基金标的的市场只给未知一档（后端基金市场恒未知约束）", async () => {
    const fund = makeInstrument({
      id: "inst-fund-1",
      symbol: "000001",
      type: "fund",
      name: "某基金",
      market: "unknown",
      source: "manual",
    });
    const wrapper = await mountModal(fund);
    const options = wrapper.findComponent(NSelect).props("options") as { value: string }[];
    expect(options.map((o) => o.value)).toEqual(["unknown"]);
  });
});
