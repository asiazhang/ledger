import { describe, it, expect, afterEach } from "vitest";
import {
  registerDirtyFormGuard,
  registerSnapshotDirtyGuard,
  hasDirtyForm,
  resetDirtyForms,
} from "@ledger/ui-kit/dirtyFormRegistry";

afterEach(() => resetDirtyForms());

describe("共享 dirty 登记表（issue #2313，与 #2328 AppModal 共用）", () => {
  it("谓词登记后 hasDirtyForm 反映其返回值，注销后不再计入", () => {
    let dirty = false;
    const unregister = registerDirtyFormGuard(() => dirty);
    expect(hasDirtyForm()).toBe(false);
    dirty = true;
    expect(hasDirtyForm()).toBe(true);
    unregister();
    expect(hasDirtyForm()).toBe(false);
  });

  it("快照守卫：登记后字段值变化即脏，未变化不脏", async () => {
    const root = document.createElement("div");
    const input = document.createElement("input");
    input.value = "100";
    root.appendChild(input);
    document.body.appendChild(root);

    const unregister = registerSnapshotDirtyGuard(() => root);
    await new Promise((r) => setTimeout(r, 10));
    expect(hasDirtyForm()).toBe(false);

    input.value = "200";
    expect(hasDirtyForm()).toBe(true);

    unregister();
    expect(hasDirtyForm()).toBe(false);
    root.remove();
  });
});
