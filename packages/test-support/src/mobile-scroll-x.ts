import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { NDataTable } from "naive-ui";
import { setFakeMedia } from "./media-mock";

export async function assertMobileTierScrollX(mountView: () => VueWrapper): Promise<void> {
  setFakeMedia({ width: 400, hover: "hover", pointer: "fine" });
  const mobile = mountView();
  await flushPromises();
  const mobileTable = mobile.findComponent(NDataTable);
  const columns = mobileTable.props("columns") as unknown as Array<{
    width?: number;
    minWidth?: number;
  }>;
  const fixedSum = columns.reduce(
    (sum, c) => sum + (typeof c.width === "number" ? c.width : (c.minWidth ?? 0)),
    0,
  );
  expect(fixedSum).toBeGreaterThan(0);
  expect(mobileTable.props("scrollX")).toBe(fixedSum);

  setFakeMedia({ width: 1280, hover: "hover", pointer: "fine" });
  const desktop = mountView();
  await flushPromises();
  expect(desktop.findComponent(NDataTable).props("scrollX")).toBeUndefined();
}

export async function assertTableScrollXAtAllTiers(
  mountView: () => VueWrapper,
  minScrollX: number,
): Promise<void> {
  for (const width of [400, 1024, 1280]) {
    setFakeMedia({ width, hover: "hover", pointer: "fine" });
    const wrapper = mountView();
    await flushPromises();
    const table = wrapper.findComponent(NDataTable);
    const columns = table.props("columns") as unknown as Array<{
      width?: number;
      minWidth?: number;
    }>;
    for (const c of columns) {
      expect(typeof c.width === "number" || typeof c.minWidth === "number").toBe(true);
    }
    const fixedSum = columns.reduce(
      (sum, c) => sum + (typeof c.width === "number" ? c.width : (c.minWidth ?? 0)),
      0,
    );
    expect(fixedSum).toBeGreaterThanOrEqual(minScrollX);
    expect(table.props("scrollX")).toBe(fixedSum);
    wrapper.unmount();
  }
}
