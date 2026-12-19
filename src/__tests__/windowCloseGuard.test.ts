import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { mockInvoke } from "@ledger/test-support/invoke-mock";
import { registerDirtyFormGuard, resetDirtyForms } from "@ledger/ui-kit/dirtyFormRegistry";
import {
  WINDOW_CLOSE_CONFIRMED_COMMAND,
  handleWindowCloseRequested,
  registerWindowCloseConfirmer,
} from "@/composables/windowCloseGuard";

const unregisters: Array<() => void> = [];

afterEach(() => {
  while (unregisters.length) unregisters.pop()?.();
  resetDirtyForms();
});

beforeEach(() => {
  mockInvoke.mockResolvedValue(undefined);
});

describe("窗口关闭守卫接线（issue #2337）", () => {
  it("无脏表单：直接放行关闭（调用确认关闭命令）", async () => {
    await expect(handleWindowCloseRequested()).resolves.toBe(true);
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(mockInvoke.mock.calls[0]?.[0]).toBe(WINDOW_CLOSE_CONFIRMED_COMMAND);
  });

  it("已登记脏表单 + 确认放弃：放行关闭", async () => {
    unregisters.push(registerDirtyFormGuard(() => true));
    unregisters.push(registerWindowCloseConfirmer(() => Promise.resolve(true)));
    await expect(handleWindowCloseRequested()).resolves.toBe(true);
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === WINDOW_CLOSE_CONFIRMED_COMMAND)).toBe(
      true,
    );
  });

  it("已登记脏表单 + 取消：窗口保留（不调用确认关闭命令）", async () => {
    unregisters.push(registerDirtyFormGuard(() => true));
    unregisters.push(registerWindowCloseConfirmer(() => Promise.resolve(false)));
    await expect(handleWindowCloseRequested()).resolves.toBe(false);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("脏表单注销后关闭不再询问：登记接线删除即变红的反向证明", async () => {
    const unregister = registerDirtyFormGuard(() => true);
    const confirmer = vi.fn(() => Promise.resolve(false));
    unregisters.push(registerWindowCloseConfirmer(confirmer));
    unregister();
    await expect(handleWindowCloseRequested()).resolves.toBe(true);
    expect(confirmer).not.toHaveBeenCalled();
  });

  it("脏表单存在但无确认器注册：不放行关闭（fail-closed）", async () => {
    unregisters.push(registerDirtyFormGuard(() => true));
    await expect(handleWindowCloseRequested()).resolves.toBe(false);
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});
