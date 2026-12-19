import { describe, expect, it } from "vitest";
import { effectScope } from "vue";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import {
  useIsPhoneTier,
  useIsTabletPortraitTier,
  useWindowTier,
  TABLET_PORTRAIT_MIN_WIDTH_PX,
  WINDOW_TIER_BREAKPOINT_PX,
  type WindowTier,
} from "../useWindowTier";

function tierAt(width: number): WindowTier {
  setFakeMedia({ width });
  return effectScope().run(() => useWindowTier())!.value;
}

describe("useWindowTier 信号 → 档位纯映射（断点两侧边界）", () => {
  it("恰好落在断点上为桌面档（≥ 断点即桌面档）", () => {
    expect(tierAt(WINDOW_TIER_BREAKPOINT_PX)).toBe("desktop");
  });

  it("断点下一像素为移动档（< 断点即移动档）", () => {
    expect(tierAt(WINDOW_TIER_BREAKPOINT_PX - 1)).toBe("mobile");
  });

  it.each([
    ["宽视口（默认桌面环境）", 1280],
    ["超宽视口", 2560],
  ])("%s → 桌面档", (_label, width) => {
    expect(tierAt(width)).toBe("desktop");
  });

  it.each([
    ["手机竖屏下限", 360],
    ["手机竖屏上限附近", 412],
  ])("%s → 移动档", (_label, width) => {
    expect(tierAt(width)).toBe("mobile");
  });
});

describe("平板竖屏内容信号（600–839）", () => {
  function tabletAt(width: number): boolean {
    setFakeMedia({ width });
    return effectScope().run(() => useIsTabletPortraitTier())!.value;
  }

  it("下限恰好命中、上限内命中", () => {
    expect(TABLET_PORTRAIT_MIN_WIDTH_PX).toBe(600);
    expect(tabletAt(600)).toBe(true);
    expect(tabletAt(768)).toBe(true);
    expect(tabletAt(WINDOW_TIER_BREAKPOINT_PX - 1)).toBe(true);
  });

  it("手机宽度与桌面断点不命中且导航档位不变", () => {
    expect(tabletAt(599)).toBe(false);
    expect(tabletAt(390)).toBe(false);
    expect(tabletAt(WINDOW_TIER_BREAKPOINT_PX)).toBe(false);
    expect(tierAt(768)).toBe("mobile");
    expect(tierAt(WINDOW_TIER_BREAKPOINT_PX)).toBe("desktop");
  });

  it("手机档信号恰为移动档内非平板区间", () => {
    const phoneAt = (width: number): boolean => {
      setFakeMedia({ width });
      return effectScope().run(() => useIsPhoneTier())!.value;
    };
    expect(phoneAt(390)).toBe(true);
    expect(phoneAt(599)).toBe(true);
    expect(phoneAt(600)).toBe(false);
    expect(phoneAt(768)).toBe(false);
    expect(phoneAt(1280)).toBe(false);
  });

  it("实时换档随宽度进出平板区间", () => {
    setFakeMedia({ width: 390 });
    const signal = effectScope().run(() => useIsTabletPortraitTier())!;
    expect(signal.value).toBe(false);
    setFakeMedia({ width: 768 });
    expect(signal.value).toBe(true);
    setFakeMedia({ width: 1280 });
    expect(signal.value).toBe(false);
  });
});

describe("useWindowTier 实时换档（媒体查询 change 驱动）", () => {
  it("同一实例随重编程宽度在两档间往返翻转", () => {
    setFakeMedia({ width: 1280 });
    const tier = effectScope().run(() => useWindowTier())!;
    expect(tier.value).toBe("desktop");

    setFakeMedia({ width: 360 });
    expect(tier.value).toBe("mobile");

    setFakeMedia({ width: WINDOW_TIER_BREAKPOINT_PX });
    expect(tier.value).toBe("desktop");

    setFakeMedia({ width: WINDOW_TIER_BREAKPOINT_PX - 1 });
    expect(tier.value).toBe("mobile");
  });
});
