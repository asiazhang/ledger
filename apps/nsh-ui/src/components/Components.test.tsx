import { expect, open, test } from "nsh/test";
import { setLocale } from "nsh/i18n";
import { amountPrivacyEnabled } from "../money";
import {
  SOFT_BAR_BASE_ALPHA,
  axisAmountFormatter,
  axisRateFormatter,
  barEndLabelFormatter,
  categoryAxisLabelFormatter,
  chartPalette,
  formatAxisAmount,
  formatBarEndLabel,
  formatChartAmount,
  formatRateTick,
  formatYoyChange,
  isSubsequence,
  linearRange,
  linearTicks,
  matchPinyinLabel,
  niceAxisMax,
  pinyinInitials,
  plotA11yLabel,
  plotA11yValue,
  sharePercent,
  shiftIsoMonth,
  softAreaFill,
  softBarFill,
  stepPeriodValue,
  withAlpha,
} from "./index";

test("pinyinFilter uses native Rust pinyin initials and subsequence matching", () => {
  expect(pinyinInitials("招商银行")).toBe("zsyh");
  expect(pinyinInitials("星巴克咖啡")).toBe("xbkkf");
  expect(pinyinInitials("山姆会员商店")).toBe("smhysd");
  expect(pinyinInitials("苹果直营店")).toBe("pgzyd");
  expect(pinyinInitials("万科物业")).toBe("wkwy");
  expect(isSubsequence("smhy", "smhysd")).toBe(true);
  expect(matchPinyinLabel("zsy", "招商银行")).toBe(true);
  expect(matchPinyinLabel("cqhg", "重庆火锅")).toBe(true);
  expect(matchPinyinLabel("zqhg", "重庆火锅")).toBe(true);
  expect(matchPinyinLabel("yyhy", "音乐会员")).toBe(true);
  expect(matchPinyinLabel("ylhy", "音乐会员")).toBe(true);
  expect(matchPinyinLabel("hx", "行")).toBe(false);
  expect(matchPinyinLabel("smhy 商店", "山姆会员商店")).toBe(true);
  expect(matchPinyinLabel("costco", "山姆会员商店", ["costco"])).toBe(true);
  expect(matchPinyinLabel("beijing", "北京", ["beijing", "Beijing"])).toBe(true);
  expect(matchPinyinLabel("beijing", "哈尔滨（黑龙江）", ["harbin", "Harbin (Heilongjiang)"])).toBe(
    false,
  );
  expect(matchPinyinLabel("zzzz", "山姆会员商店")).toBe(false);
});

test("plot helpers cover palette, gradients, scales, privacy mask, and factories", () => {
  setLocale("zh-Hans");
  amountPrivacyEnabled.set(false);
  expect(chartPalette(false).primary).toBe("#b45309");
  expect(chartPalette(true).primary).toBe("#f59e0b");
  expect(withAlpha("#d03050", 0.4)).toBe("rgba(208, 48, 80, 0.4)");
  expect(softBarFill("#18a058")).toEqual({
    backgroundImage: `linear-gradient(to top, rgba(24, 160, 88, ${SOFT_BAR_BASE_ALPHA}), #18a058)`,
  });
  expect(softBarFill("#d03050", "to right", 0.35)).toEqual({
    backgroundImage: "linear-gradient(to right, rgba(208, 48, 80, 0.35), #d03050)",
  });
  expect(softAreaFill("#b45309", false).backgroundImage).toContain("0.18");
  expect(softAreaFill("#f59e0b", true).backgroundImage).toContain("0.24");

  expect(formatChartAmount(1_234_500, false)).toBe("¥1,2345");
  amountPrivacyEnabled.set(true);
  expect(formatChartAmount(1_234_500, false)).toBe("¥1,2345");
  setLocale("en");
  expect(formatChartAmount(1_234_500, false)).toBe("¥12,345");
  setLocale("zh-Hans");
  amountPrivacyEnabled.set(false);

  expect(formatAxisAmount(950_000, false)).toBe("9500");
  expect(formatAxisAmount(1_000_000, false)).toBe("1万");
  expect(formatAxisAmount(2_500_000, false)).toBe("2.5万");
  expect(formatAxisAmount(2_500_000, true)).toBe("••••");
  expect(formatRateTick(12.34, false)).toBe("+12.3%");
  expect(formatRateTick(-3.2, false)).toBe("-3.2%");
  expect(formatRateTick(12.34, true)).toBe("••••");
  expect(sharePercent(385, 705)).toBe(55);
  expect(formatBarEndLabel(385_000, 705_000, false)).toBe("¥3850 · 55%");
  expect(formatBarEndLabel(385_000, 705_000, true)).toBe("•••• · 55%");
  expect(formatYoyChange(120, 100, false)).toBe("同比 +20.0%");
  expect(formatYoyChange(120, 100, true)).toBe("同比 上升");
  expect(formatYoyChange(80, 100, true)).toBe("同比 下降");
  expect(formatYoyChange(80, 0, false)).toBe("上期无记录");

  expect(niceAxisMax(0)).toBe(10000);
  expect(niceAxisMax(385_000, 1.36)).toBeGreaterThanOrEqual(385_000 * 1.36);
  const [lo, hi] = linearRange([1_200_000, 2_500_000]);
  expect(lo).toBeLessThanOrEqual(1_200_000);
  expect(hi).toBeGreaterThanOrEqual(2_500_000);
  expect(linearTicks([0, 300], 3)).toEqual([0, 100, 200, 300]);

  const unmaskedAxis = axisAmountFormatter(false);
  const maskedAxis = axisAmountFormatter(true);
  expect(unmaskedAxis).not.toBe(maskedAxis);
  expect(unmaskedAxis(2_500_000)).toBe("2.5万");
  expect(maskedAxis(2_500_000)).toBe("••••");
  expect(axisRateFormatter(false)(5.5)).toBe("+5.5%");
  expect(axisRateFormatter(true)(5.5)).toBe("••••");
  const labelFn = barEndLabelFormatter<{ v: number }>((d) => d.v, 1000, true);
  expect(labelFn({ v: 250 })).toBe("•••• · 25%");
  const catFn = categoryAxisLabelFormatter([{ name: "餐饮" }], (d) => d.name);
  expect(catFn(0)).toBe("餐饮");
  expect(catFn(9)).toBe("");
  expect(plotA11yLabel("支出", 5)).toBe("支出，共 5 个数据点");
  expect(plotA11yValue("餐饮", "¥100")).toEqual({ text: "餐饮，¥100" });
});

test("stepPeriodValue handles date, month, quarter, and year transitions", () => {
  expect(stepPeriodValue("date", "2026-12-31", 1)).toBe("2027-01-01");
  expect(shiftIsoMonth("2026-03-31", -1)).toBe("2026-02-28");
  expect(shiftIsoMonth("2024-03-31", -1)).toBe("2024-02-29");
  expect(shiftIsoMonth("2026-01-31", 1)).toBe("2026-02-28");
  expect(stepPeriodValue("month", "2026-01", -1)).toBe("2025-12");
  expect(stepPeriodValue("quarter", "2026-Q1", -1)).toBe("2025-Q4");
  expect(stepPeriodValue("quarter", "2026-Q4", 1)).toBe("2027-Q1");
  expect(stepPeriodValue("year", "2026", -2)).toBe("2024");
});

test("MoneyInput preserves invalid draft on blur (lastSyncedCents negative case) and syncs valid changes", async () => {
  const app = await open("./ComponentsTestApp.tsx", { locale: "zh-Hans", clock: {} });

  await app.clear("id:money-input");
  await app.type("id:money-input", "12.345");
  await app.press("id:money-blur-target");
  expect(app.texts()).toContain("最多保留 2 位小数（分）");
  expect(app.value("id:money-input")).toBe("12.345");

  await app.clear("id:money-input");
  await app.type("id:money-input", "256.8");
  expect(app.texts()).not.toContain("最多保留 2 位小数（分）");
  expect(app.texts().join(" ")).toContain("cents=25680");

  await app.clear("id:money-input");
  await app.type("id:money-input", "15000");
  expect(app.texts()).toContain("单笔金额超过 ¥1,0000");

  await app.press("id:money-external-set");
  expect(app.texts().join(" ")).toContain("cents=50000");
  expect(app.value("id:money-input")).toBe("500.00");
});

test("UnifiedPeriodPicker supports 4 modes, stepper, drill-down, keyboard nav, and preserves invalid draft on blur", async () => {
  const app = await open("./ComponentsTestApp.tsx", { locale: "zh-Hans", clock: {} });

  await app.clear("id:period-input");
  await app.type("id:period-input", "2026-02-30");
  await app.keyboard.press("enter");
  expect(app.texts()).toContain("日期不存在");
  expect(app.value("id:period-input")).toBe("2026-02-30");
  await app.keyboard.press("escape");
  await app.press("id:money-blur-target");
  expect(app.texts()).toContain("日期不存在");
  expect(app.value("id:period-input")).toBe("2026-02-30");

  await app.clear("id:period-input");
  await app.type("id:period-input", "2026-03-31");
  await app.keyboard.press("enter");
  expect(app.texts()).toContain("period=2026-03-31");

  await app.press("id:period-input");
  await app.keyboard.press("pageup");
  await app.keyboard.press("enter");
  expect(app.texts()).toContain("period=2026-02-28");

  await app.clear("id:period-input");
  await app.type("id:period-input", "2026-12-20");
  await app.keyboard.press("enter");
  expect(app.texts()).toContain("period=2026-12-20");

  await app.press("text:‹");
  expect(app.texts()).toContain("period=2026-12-19");
  await app.press("text:›");
  expect(app.texts()).toContain("period=2026-12-20");

  await app.press("id:period-input");
  expect(app.texts()).toContain("«");
  expect(app.texts()).toContain("2026年");
  expect(app.texts()).toContain("12月");
  await app.press("text:12月");
  expect(app.texts()).toContain("1月");
  await app.press("text:1月");
  expect(app.texts()).toContain("一");
  expect(app.texts()).toContain("日");
  await app.keyboard.press("escape");
  expect(app.texts()).not.toContain("«");

  await app.press("id:mode-month");
  await app.clear("id:period-input");
  await app.type("id:period-input", "2026-08");
  await app.keyboard.press("enter");
  expect(app.texts()).toContain("period=2026-08");

  await app.press("id:period-input");
  await app.keyboard.press("right");
  await app.keyboard.press("enter");
  expect(app.texts()).toContain("period=2026-09");

  await app.press("id:mode-quarter");
  await app.clear("id:period-input");
  await app.type("id:period-input", "2026-Q2");
  await app.keyboard.press("enter");
  expect(app.texts()).toContain("period=2026-Q2");
  await app.press("id:period-input");
  await app.press("text:本季");
  expect(app.texts()).toContain("period=2026-Q4");

  await app.press("id:mode-year");
  await app.clear("id:period-input");
  await app.type("id:period-input", "2024");
  await app.keyboard.press("enter");
  expect(app.texts()).toContain("period=2024");
  await app.press("id:period-input");
  await app.press("text:去年");
  expect(app.texts()).toContain("period=2025");
});

test("PinyinCombobox matches real Chinese initials, rejects disabled item, and shows empty state", async () => {
  const app = await open("./ComponentsTestApp.tsx", { locale: "zh-Hans", clock: {} });

  await app.clear("id:merchant-combobox");
  await app.type("id:merchant-combobox", "smhy");
  expect(app.texts()).toContain("山姆会员商店");
  expect(app.texts()).not.toContain("星巴克咖啡");

  await app.press("text:山姆会员商店");
  expect(app.texts()).toContain("merchant=sams");

  await app.clear("id:merchant-combobox");
  await app.type("id:merchant-combobox", "pgzyd");
  expect(app.texts()).toContain("苹果直营店");
  await expect(app.press("text:苹果直营店")).rejects.toThrow(/disabled/i);
  expect(app.texts()).toContain("merchant=sams");

  await app.clear("id:merchant-combobox");
  await app.type("id:merchant-combobox", "zzzz");
  expect(app.texts()).toContain("未找到匹配商户");

  await app.keyboard.press("escape");
  await app.press("id:account-select");
  await app.press("text:支付宝");
  expect(app.texts()).toContain("account=alipay");
});

test("AppDialog and AppPopover suppress bare keys and close topmost layer first on Escape", async () => {
  const app = await open("./ComponentsTestApp.tsx", { locale: "zh-Hans", clock: {} });

  expect(app.texts()).toContain("shortcut=0");
  await app.keyboard.press("n");
  expect(app.texts()).toContain("shortcut=1");

  await app.press("id:open-dialog-btn");
  expect(app.texts()).toContain("stack=dialog:sample");
  await app.keyboard.press("n");
  expect(app.texts()).toContain("shortcut=1");

  await app.press("id:open-popover-btn");
  expect(app.texts()).toContain("内层气泡内容");
  expect(app.texts()).toContain("stack=dialog:sample,popover:inner-tip");

  await app.keyboard.press("escape");
  expect(app.texts()).not.toContain("内层气泡内容");
  expect(app.texts()).toContain("叠层弹窗");
  expect(app.texts()).toContain("stack=dialog:sample");

  await app.keyboard.press("escape");
  expect(app.texts()).not.toContain("叠层弹窗");
  expect(app.texts()).toContain("stack=empty");

  await app.keyboard.press("n");
  expect(app.texts()).toContain("shortcut=2");
});

test("PlotAxis.format and Bar.label redact immediately when privacy mask toggles", async () => {
  const app = await open("./ComponentsTestApp.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    clock: {},
  });
  await app.setViewport(1024, 960);

  const before = app.texts().join(" ");
  expect(before).toContain("¥3850 · 55%");
  expect(before).toContain("2万");
  expect(before).toContain("+15.8%");

  await app.hover("id:sample-bar-plot");
  await app.press("id:privacy-toggle");

  const afterTexts = app.texts();
  const after = afterTexts.join(" ");
  expect(after).toContain("Mask:ON");
  expect(after).not.toContain("¥3850");
  expect(after).not.toContain("¥2,5000");
  expect(after).not.toContain("2万");
  expect(after).not.toContain("+15.8%");
  expect(after).toContain("•••• · 55%");
  expect(afterTexts.filter((t) => t === "••••").length).toBeGreaterThanOrEqual(4);

  await app.press("id:privacy-toggle");
  const restored = app.texts().join(" ");
  expect(restored).toContain("Mask:OFF");
  expect(restored).toContain("¥3850 · 55%");
  expect(restored).toContain("+15.8%");
});

test("chartPalette and components update reactively when color scheme toggles", async () => {
  const app = await open("./ComponentsTestApp.tsx", { locale: "zh-Hans", clock: {} });

  const initial = app.texts("id:theme-palette-readout").join("");
  expect(initial).toMatch(/^(light:#b45309:#ffffff|dark:#f59e0b:#161618)$/);

  await app.press("id:theme-toggle");
  const toggled = app.texts("id:theme-palette-readout").join("");
  expect(toggled).not.toBe(initial);
  expect(toggled).toMatch(/^(light:#b45309:#ffffff|dark:#f59e0b:#161618)$/);

  await app.press("id:theme-toggle");
  expect(app.texts("id:theme-palette-readout").join("")).toBe(initial);
});
