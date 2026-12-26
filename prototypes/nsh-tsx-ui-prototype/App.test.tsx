import { expect, open, test } from "nsh/test";

test("pension static view renders KPI/bars/milestones", async () => {
  const app = await open("./App.tsx");
  await app.press("text:养老总览 (#2616)");
  for (const t of [
    "养老规划",
    "退休后月均养老金（名义）",
    "¥8,432.00",
    "2048-03",
    "85 岁终身缺口",
    "基础养老金 ¥5,228.00 · 62%",
    "支出覆盖率 82% · 适中区间",
    "第 1 步 · 基本情况（日期控件验证区）",
  ]) {
    expect(app.texts()).toContain(t);
  }
});

test("month picker: open, pick month, year nav, clear, invalid", async () => {
  const app = await open("./App.tsx");
  await app.press("text:养老总览 (#2616)");
  await app.press("text:1990-06");
  expect(app.texts()).toContain("1990 年");
  await app.press("text:‹");
  expect(app.texts()).toContain("1989 年");
  await app.press("text:7月");
  expect(app.texts()).toContain("当前值：1989-07（对应 type=\"month\" value-format=\"yyyy-MM\"）");
  await app.press("text:1989-07");
  expect(app.texts()).toContain("清除");
  await app.press("text:清除");
  expect(app.texts()).toContain("当前值：（空）（对应 type=\"month\" value-format=\"yyyy-MM\"）");
  await app.press("text:试提交（验证错误态）");
  expect(app.texts()).toContain("请选择出生年月");
});

test("date picker: open, escape, chip shortcut, dialog, theme, select", async () => {
  const app = await open("./App.tsx");
  await app.press("text:养老总览 (#2616)");
  await app.press("text:计算说明");
  expect(app.texts()).toContain("计算说明（Dialog 原型）");
  await app.press("text:知道了");
  expect(app.texts()).not.toContain("计算说明（Dialog 原型）");
  await app.press("text:☾ 深色");
  expect(app.texts()).toContain("☀ 浅色");
  await app.press("text:2026-12-23");
  expect(app.texts()).toContain("12月 2026");
  await app.keyboard.press("escape");
  await app.press("text:昨天");
  expect(app.texts()).toContain("当前值：2026-12-22");
  await app.press("text:2026-12-22");
  expect(app.texts()).toContain("12月 2026");
  await app.press("text:15");
  expect(app.texts()).toContain("当前值：2026-12-15");
  await app.press("text:北京");
  expect(app.texts()).toContain("上海");
  await app.press("text:上海");
  expect(app.texts().join(" ")).toContain("城市：shanghai");
});
