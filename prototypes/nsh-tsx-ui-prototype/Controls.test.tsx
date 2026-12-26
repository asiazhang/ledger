import { expect, open, test } from "nsh/test";

test("date mode: manual typing, ms adapter, disabledMatcher, quick chip closes popup", async () => {
  const app = await open("./App.tsx");
  await app.press("text:控件对标 (#2637)");
  const expectedMs = new Date(2026, 11, 15).getTime();

  // Manual valid date input updates ISO + ms timestamp
  await app.clear("id:date-input");
  await app.type("id:date-input", "2026-12-15");
  await app.keyboard.press("enter");
  expect(app.texts()).toContain(`ISO=2026-12-15 · ms=${expectedMs}`);

  // Manual impossible date shows validation error
  await app.clear("id:date-input");
  await app.type("id:date-input", "2026-02-30");
  await app.keyboard.press("enter");
  expect(app.texts()).toContain("日期不存在");

  // disabledMatcher rejects date after 2026-12-28
  await app.clear("id:date-input");
  await app.type("id:date-input", "2026-12-30");
  await app.keyboard.press("enter");
  expect(app.texts()).toContain("该日期不在可选范围内");

  // Open popup, verify calendar header & preset click sets value AND closes popup in one click
  await app.press("id:date-toggle");
  expect(app.texts()).toContain("12月");
  expect(app.texts()).toContain("2026年");
  await app.press("text:昨天 >> nth=1");
  expect(app.texts()).toContain(`ISO=2026-12-25 · ms=${new Date(2026, 11, 25).getTime()}`);
  expect(app.texts()).not.toContain("方向键/Enter 选择 · Esc 关闭");

  // Reopen popup, Escape closes it cleanly, external quick chip updates value without leaving stale popover
  await app.press("id:date-toggle");
  expect(app.texts()).toContain("方向键/Enter 选择 · Esc 关闭");
  await app.keyboard.press("escape");
  expect(app.texts()).not.toContain("方向键/Enter 选择 · Esc 关闭");
  await app.press("text:本月1日 >> nth=0");
  expect(app.texts()).toContain("最近动作：快捷芯片：本月1日（已收起弹层）");
  expect(app.texts()).toContain(`ISO=2026-12-01 · ms=${new Date(2026, 11, 1).getTime()}`);
  expect(app.texts()).not.toContain("方向键/Enter 选择 · Esc 关闭");

  // Clear button clears both ISO and ms timestamp
  await app.press("id:date-clear");
  expect(app.texts()).toContain("ISO=null · ms=null");
});

test("period pickers (month/quarter/year): manual typing, keyboard nav, clear, disabled boundary", async () => {
  const app = await open("./App.tsx");
  await app.press("text:控件对标 (#2637)");

  // Month: switch mode, manual typing & disabled boundary
  await app.press("text:月 (month)");
  await app.clear("id:month-input");
  await app.type("id:month-input", "2025-08");
  await app.keyboard.press("enter");
  expect(app.texts().join(" ")).toContain("值=2025-08");

  await app.clear("id:month-input");
  await app.type("id:month-input", "2027-01");
  await app.keyboard.press("enter");
  expect(app.texts()).toContain("该期间不在可选范围内");

  // Month: keyboard navigation (open on 2025-08 -> Right moves to 9月 -> Enter commits 2025-09)
  await app.press("id:month-toggle");
  expect(app.texts()).toContain("2025 年");
  await app.keyboard.press("right");
  await app.keyboard.press("enter");
  expect(app.texts().join(" ")).toContain("值=2025-09");
  expect(app.texts()).not.toContain("2025 年");

  // Quarter: switch mode, manual typing + keyboard navigation
  await app.press("text:季 (quarter)");
  await app.clear("id:quarter-input");
  await app.type("id:quarter-input", "2026-Q2");
  await app.keyboard.press("enter");
  expect(app.texts().join(" ")).toContain("值=2026-Q2");

  await app.press("id:quarter-toggle");
  expect(app.texts()).toContain("Q1 (1-3月)");
  await app.keyboard.press("left");
  await app.keyboard.press("enter");
  expect(app.texts().join(" ")).toContain("值=2026-Q1");
  expect(app.texts()).toContain("展示：2026年 第1季度");

  // Year: switch mode, manual typing + clear
  await app.press("text:年 (year)");
  await app.clear("id:year-input");
  await app.type("id:year-input", "2024");
  await app.keyboard.press("enter");
  expect(app.texts().join(" ")).toContain("值=2024");

  await app.press("id:year-toggle");
  expect(app.texts()).toContain("2020 - 2029");
  await app.keyboard.press("right");
  await app.keyboard.press("enter");
  expect(app.texts().join(" ")).toContain("值=2025");

  await app.press("id:year-clear");
  expect(app.texts().join(" ")).toContain("值=null · 上限 2026");
});

test("pinyin combobox: initials filter, empty state, select, clear", async () => {
  const app = await open("./App.tsx");
  await app.press("text:控件对标 (#2637)");

  // Subsequence pinyin filter: "wzc" matches "外卖早餐" (wmzc)
  await app.clear("id:category-combobox");
  await app.type("id:category-combobox", "wzc");
  expect(app.texts()).toContain("外卖早餐");
  expect(app.texts()).not.toContain("餐饮美食");

  await app.press("text:外卖早餐");
  expect(app.texts().join(" ")).toContain("当前分类：外卖早餐 (breakfast)");

  // Disabled item is actually disabled in accessibility/hit-test layer
  await app.clear("id:category-combobox");
  await app.type("id:category-combobox", "bxjf");
  expect(app.texts()).toContain("保险缴费");
  await expect(app.press("text:保险缴费")).rejects.toThrow(/disabled/i);
  expect(app.texts().join(" ")).toContain("当前分类：外卖早餐 (breakfast)");

  // Empty state for non-matching query
  await app.clear("id:category-combobox");
  await app.type("id:category-combobox", "zzzz");
  expect(app.texts()).toContain("未找到匹配分类");
});

test("money input: integer cents, validation error, warning, clear on fix", async () => {
  const app = await open("./App.tsx");
  await app.press("text:控件对标 (#2637)");

  // Too many decimals -> error persists even after blurring the input
  await app.clear("id:money-input");
  await app.type("id:money-input", "12.345");
  await app.press("text:试提交校验");
  expect(app.texts()).toContain("最多保留 2 位小数（分）");

  // Negative -> error
  await app.clear("id:money-input");
  await app.type("id:money-input", "-5");
  expect(app.texts()).toContain("金额不能为负数");

  // Fix to valid amount -> error cleared, exact integer cents updated
  await app.clear("id:money-input");
  await app.type("id:money-input", "256.8");
  expect(app.texts()).not.toContain("金额不能为负数");
  expect(app.texts().join(" ")).toContain("25680 分（¥256.80）");

  // High amount -> warning
  await app.clear("id:money-input");
  await app.type("id:money-input", "15000");
  expect(app.texts()).toContain("单笔金额超过 ¥10,000，请核对");
});

test("stacked overlays: Escape closes only topmost, Overlay Suppression blocks bare-key shortcut", async () => {
  const app = await open("./App.tsx");
  await app.press("text:控件对标 (#2637)");

  // Bare-key `n` fires when no overlay is open
  expect(app.texts()).toContain("全局快捷键 n 触发次数：0");
  await app.keyboard.press("n");
  expect(app.texts()).toContain("全局快捷键 n 触发次数：1");

  // Open Dialog -> registered in overlay stack -> `n` suppressed!
  await app.press("text:打开叠层弹窗（Dialog）");
  expect(app.texts()).toContain("编辑交易（叠层 Dialog）");
  expect(app.texts()).toContain("Overlay 栈：dialog:edit-tx");
  await app.keyboard.press("n");
  expect(app.texts()).toContain("全局快捷键 n 触发次数：1");

  // Open inner Popover inside Dialog -> stack depth 2
  await app.press("text:打开说明气泡");
  expect(app.texts()).toContain("叠层说明气泡");
  expect(app.texts()).toContain("Overlay 栈：dialog:edit-tx → popover:note-help");

  // First Escape closes only the inner Popover, NOT the Dialog!
  await app.keyboard.press("escape");
  expect(app.texts()).not.toContain("叠层说明气泡");
  expect(app.texts()).toContain("编辑交易（叠层 Dialog）");
  expect(app.texts()).toContain("Overlay 栈：dialog:edit-tx");

  // Second Escape closes the Dialog -> stack empty
  await app.keyboard.press("escape");
  expect(app.texts()).not.toContain("编辑交易（叠层 Dialog）");
  expect(app.texts()).toContain("Overlay 栈：（空）");

  // Now `n` fires again!
  await app.keyboard.press("n");
  expect(app.texts()).toContain("全局快捷键 n 触发次数：2");
});

test("light/dark theme toggle updates state", async () => {
  const app = await open("./App.tsx");
  expect(app.texts()).toContain("☾ 深色");
  await app.press("text:☾ 深色");
  expect(app.texts()).toContain("☀ 浅色");
  await app.press("text:☀ 浅色");
  expect(app.texts()).toContain("☾ 深色");
});
