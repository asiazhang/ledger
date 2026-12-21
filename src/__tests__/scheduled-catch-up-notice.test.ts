import { describe, it, expect, beforeEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import {
  captureListenHandlers,
  mockListen,
  type CapturedListener,
} from "@ledger/test-support/listen-mock";
import ScheduledCatchUpNoticeHost from "@/components/ScheduledCatchUpNoticeHost.vue";
import {
  SCHEDULED_CATCH_UP_EVENT,
  catchUpNoticeText,
  resetScheduledCatchUpNoticeForTest,
  useScheduledCatchUpNotice,
} from "@/composables/useScheduledCatchUpNotice";

const infoMock = vi.fn();
vi.mock("naive-ui", async (importOriginal) => {
  const original = await importOriginal<typeof import("naive-ui")>();
  return { ...original, useMessage: () => ({ info: infoMock }) };
});

let handlers: CapturedListener[] = [];

function fireCatchUp(payload: unknown): void {
  expect(handlers.length, "事件监听器应已在位").toBeGreaterThan(0);
  for (const handler of handlers) handler({ event: SCHEDULED_CATCH_UP_EVENT, payload });
}

beforeEach(() => {
  resetScheduledCatchUpNoticeForTest();
  handlers = captureListenHandlers();
  infoMock.mockClear();
});

describe("启动补执行知情 — 事件消费与一次性提示（issue #2330）", () => {
  it("载荷文案只认正数期次数，0 与非法载荷零噪音", () => {
    expect(catchUpNoticeText(3)).toBe("本次启动补执行 3 期");
    expect(catchUpNoticeText(0)).toBeNull();
    expect(catchUpNoticeText(-1)).toBeNull();
    expect(catchUpNoticeText("3")).toBeNull();
    expect(catchUpNoticeText(undefined)).toBeNull();
  });

  it("首次正数事件提示后消费，后续事件不再提示（删除消费接线即红）", async () => {
    const show = vi.fn();
    const notice = useScheduledCatchUpNotice(show);
    await notice.init();

    fireCatchUp(2);
    await flushPromises();

    expect(show).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith("本次启动补执行 2 期");
    expect(notice.consumed.value).toBe(true);

    fireCatchUp(5);
    await flushPromises();

    expect(show).toHaveBeenCalledTimes(1);
  });

  it("0 期次事件不弹也不消费，随后的正数事件仍会提示", async () => {
    const show = vi.fn();
    const notice = useScheduledCatchUpNotice(show);
    await notice.init();

    fireCatchUp(0);
    await flushPromises();
    expect(show).not.toHaveBeenCalled();
    expect(notice.consumed.value).toBe(false);

    fireCatchUp(1);
    await flushPromises();
    expect(show).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith("本次启动补执行 1 期");
  });

  it("宿主把首次正数事件经 toast 通道呈现且仅一次", async () => {
    mount(ScheduledCatchUpNoticeHost);
    await flushPromises();

    fireCatchUp(4);
    await flushPromises();

    expect(infoMock).toHaveBeenCalledTimes(1);
    expect(infoMock).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ duration: 8000 }),
    );

    fireCatchUp(4);
    await flushPromises();

    expect(infoMock).toHaveBeenCalledTimes(1);
  });
});

describe("宿主卸载释放监听（#2571 低12）", () => {
  it("unmount 时调用 dispose 释放底层监听（删除 dispose 接线即红）", async () => {
    const unlisten = vi.fn();
    mockListen.mockImplementation((_event, handler) => {
      handlers.push(handler);
      return Promise.resolve(unlisten);
    });
    const wrapper = mount(ScheduledCatchUpNoticeHost);
    await flushPromises();
    expect(handlers.length).toBeGreaterThan(0);
    wrapper.unmount();
    await flushPromises();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });
});
