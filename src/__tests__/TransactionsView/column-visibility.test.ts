import { describe, it, expect } from "vitest";
import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { NCheckbox, NSelect } from "naive-ui";
import { fireProp } from "@ledger/test-support/component-vm";
import { VIEW_STATE_KEYS } from "@ledger/utils/view-state";
import { setTxnDb, mountView, makeTxn } from "./common";

function seedRows() {
  setTxnDb([
    makeTxn(1, "acc-1", {
      merchant_id: "mch-1",
      source: {
        kind: "policy",
        entity_id: "pol-1",
        display_name: "重疾险",
        status: null,
      },
    }),
    makeTxn(2, "acc-2", {}),
  ]);
}

function headerTexts(wrapper: VueWrapper): string[] {
  return wrapper.findAll(".n-data-table-th").map((th) => th.text().trim());
}

async function openColumnMenu(wrapper: VueWrapper) {
  if (wrapper.findAllComponents(NCheckbox).length > 0) return;
  const toggle = wrapper.find('[data-testid="column-visibility-toggle"]');
  expect(toggle.exists(), "列显隐入口应在筛选栏").toBe(true);
  await toggle.trigger("click");
  await flushPromises();
}

function columnCheckbox(wrapper: VueWrapper, label: string) {
  const hit = wrapper.findAllComponents(NCheckbox).find((c) => c.text().trim() === label);
  expect(hit, `列显隐菜单应有「${label}」项`).toBeTruthy();
  return hit!;
}

async function setColumnVisible(wrapper: VueWrapper, label: string, visible: boolean) {
  await openColumnMenu(wrapper);
  fireProp(columnCheckbox(wrapper, label), "onUpdate:checked", visible);
  await flushPromises();
}

function clearButton(wrapper: VueWrapper) {
  return wrapper.findAll("button").find((b) => b.text().includes("清除筛选"))!;
}

describe("列显隐菜单（issue #2334：仅低频列商户/来源，设备偏好）", () => {
  it("入口在筛选栏：菜单只开放商户/来源两项，主列不出现，默认全显", async () => {
    seedRows();
    const wrapper = await mountView();
    expect(headerTexts(wrapper)).toContain("商户");
    expect(headerTexts(wrapper)).toContain("来源");
    await openColumnMenu(wrapper);
    const labels = wrapper.findAllComponents(NCheckbox).map((c) => c.text().trim());
    expect(labels).toEqual(["商户", "来源"]);
    expect(columnCheckbox(wrapper, "商户").props("checked")).toBe(true);
    expect(columnCheckbox(wrapper, "来源").props("checked")).toBe(true);
  });

  it("取消勾选商户：表头与商户列消失，来源与主列仍在（删除列接线即红）", async () => {
    seedRows();
    const wrapper = await mountView();
    await setColumnVisible(wrapper, "商户", false);
    const headers = headerTexts(wrapper);
    expect(headers).not.toContain("商户");
    expect(headers).toContain("来源");
    expect(headers).toContain("日期");
    expect(headers).toContain("金额");
    expect(headers.some((h) => h.includes("备注"))).toBe(true);
    expect(wrapper.text()).not.toContain("京东");
    expect(localStorage.getItem(VIEW_STATE_KEYS.transactionHiddenColumns)).toBe('["merchant_id"]');
  });

  it("取消勾选来源：表头与来源列消失，商户仍在", async () => {
    seedRows();
    const wrapper = await mountView();
    await setColumnVisible(wrapper, "来源", false);
    const headers = headerTexts(wrapper);
    expect(headers).not.toContain("来源");
    expect(headers).toContain("商户");
    expect(headers).toContain("日期");
    expect(headers).toContain("金额");
    expect(
      JSON.parse(localStorage.getItem(VIEW_STATE_KEYS.transactionHiddenColumns) as string),
    ).toEqual(["source"]);
  });

  it("刷新恢复：隐藏商户后重挂视图仍隐藏且菜单回显未勾选", async () => {
    seedRows();
    const first = await mountView();
    await setColumnVisible(first, "商户", false);
    first.unmount();
    const second = await mountView();
    expect(headerTexts(second)).not.toContain("商户");
    expect(headerTexts(second)).toContain("来源");
    await openColumnMenu(second);
    expect(columnCheckbox(second, "商户").props("checked")).toBe(false);
  });

  it("恢复勾选商户：列回到场且空集删存储记录", async () => {
    seedRows();
    const wrapper = await mountView();
    await setColumnVisible(wrapper, "商户", false);
    expect(headerTexts(wrapper)).not.toContain("商户");
    await setColumnVisible(wrapper, "商户", true);
    expect(headerTexts(wrapper)).toContain("商户");
    expect(localStorage.getItem(VIEW_STATE_KEYS.transactionHiddenColumns)).toBeNull();
  });

  it("清除筛选不丢列偏好：过滤复位照常，商户列仍隐藏、存储不被清", async () => {
    seedRows();
    const wrapper = await mountView();
    await setColumnVisible(wrapper, "商户", false);
    wrapper.findAllComponents(NSelect)[0].vm.$emit("update:value", "acc-1");
    await flushPromises();
    expect(clearButton(wrapper).attributes("disabled")).toBeUndefined();
    await clearButton(wrapper).trigger("click");
    await flushPromises();
    expect(headerTexts(wrapper)).not.toContain("商户");
    expect(headerTexts(wrapper)).toContain("来源");
    expect(localStorage.getItem(VIEW_STATE_KEYS.transactionHiddenColumns)).toBe('["merchant_id"]');
    await openColumnMenu(wrapper);
    expect(columnCheckbox(wrapper, "商户").props("checked")).toBe(false);
  });
});
