import { expect, test } from "nsh/test";
import {
  COMPACT_WHEEL_LINE_HEIGHT_PX,
  MODAL_WHEEL_LINE_HEIGHT_PX,
  SCROLL_WHEEL_LINE_HEIGHT_PX,
  scrollWheelLineHeight,
} from "./scrollWheel";

test("scrollWheelLineHeight overrides line height only on linux", () => {
  expect(scrollWheelLineHeight(SCROLL_WHEEL_LINE_HEIGHT_PX, "linux")).toBe(192);
  expect(scrollWheelLineHeight(MODAL_WHEEL_LINE_HEIGHT_PX, "linux")).toBe(128);
  expect(scrollWheelLineHeight(COMPACT_WHEEL_LINE_HEIGHT_PX, "linux")).toBe(80);
  expect(scrollWheelLineHeight(SCROLL_WHEEL_LINE_HEIGHT_PX, "windows")).toBe(0);
  expect(scrollWheelLineHeight(SCROLL_WHEEL_LINE_HEIGHT_PX, "macos")).toBe(0);
  expect(scrollWheelLineHeight(SCROLL_WHEEL_LINE_HEIGHT_PX, "android")).toBe(0);
  expect(scrollWheelLineHeight(SCROLL_WHEEL_LINE_HEIGHT_PX, "ios")).toBe(0);
  expect(scrollWheelLineHeight(SCROLL_WHEEL_LINE_HEIGHT_PX, "web")).toBe(0);
});
