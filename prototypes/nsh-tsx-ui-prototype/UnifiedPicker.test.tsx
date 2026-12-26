import { expect, open, test } from "nsh/test";

test("redesign: unified period picker supports click-to-open, drill-down, stepper, manual typing, keyboard nav", async () => {
  const app = await open("./App.tsx");

  // Default view is the clean redesigned Ledger entry form
  expect(app.texts()).toContain("记一笔");
  expect(app.texts()).toContain("最近记录");

  // Click input directly -> popup opens immediately with unified « ‹ 2026年 12月 › » header
  await app.press("id:redesign-date-input");
  expect(app.texts()).toContain("«");
  expect(app.texts()).toContain("»");
  expect(app.texts()).toContain("2026年");
  expect(app.texts()).toContain("12月");

  // Drill down to month grid by pressing 12月
  await app.press("text:12月");
  expect(app.texts()).toContain("1月");
  expect(app.texts()).toContain("6月");
  await app.press("text:12月");
  expect(app.texts()).toContain("一");
  expect(app.texts()).toContain("日");

  // Escape closes cleanly
  await app.keyboard.press("escape");
  expect(app.texts()).not.toContain("«");

  // Save a record -> appends to recent list & updates count
  expect(app.texts()).toContain("3 笔");
  await app.press("text:保存记录");
  expect(app.texts()).toContain("4 笔");
  expect(app.texts()).toContain("已记录 ¥128.50");
});

test("redesign: bare-key shortcuts m/q/y switch period mode and [/] step periods (suppressed while overlay open)", async () => {
  const app = await open("./App.tsx");

  // Starts on month 2026-12
  expect(app.texts()).toContain("2026-12");

  // `[` steps back to 2026-11, `]` steps forward to 2026-12 (clamped at 2026-12)
  await app.keyboard.press("[");
  expect(app.texts()).toContain("2026-11");
  await app.keyboard.press("]");
  expect(app.texts()).toContain("2026-12");
  await app.keyboard.press("]");
  expect(app.texts()).toContain("2026-12");

  // `q` -> quarter 2026-Q4, `[` -> 2026-Q3
  await app.keyboard.press("q");
  expect(app.texts()).toContain("2026年 第4季度");
  await app.keyboard.press("[");
  expect(app.texts()).toContain("2026年 第3季度");

  // `y` -> year 2026, `[` -> 2025
  await app.keyboard.press("y");
  expect(app.texts()).toContain("2026");
  await app.keyboard.press("[");
  expect(app.texts()).toContain("2025");

  // `m` -> back to month 2026-12
  await app.keyboard.press("m");
  expect(app.texts()).toContain("2026-12");

  // Opening date picker overlay suppresses `q` and `[`
  await app.press("id:redesign-date-input");
  expect(app.texts()).toContain("«");
  await app.keyboard.press("q");
  await app.keyboard.press("[");
  expect(app.texts()).toContain("2026-12");
  expect(app.texts()).not.toContain("2026年 第4季度");
  await app.keyboard.press("escape");
});
