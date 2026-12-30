import { platform } from "nsh";

export const SCROLL_WHEEL_LINE_HEIGHT_PX = 120;
export const MODAL_WHEEL_LINE_HEIGHT_PX = 96;
export const COMPACT_WHEEL_LINE_HEIGHT_PX = 64;

export function scrollWheelLineHeight(heightPx: number, os: string = platform.os): number {
  return os === "linux" ? heightPx : 0;
}
