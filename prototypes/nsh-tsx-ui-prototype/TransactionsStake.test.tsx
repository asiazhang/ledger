import { expect, open, test } from "nsh/test";

const DESKTOP = { width: 1120, height: 820, platform: "linux" as const };

test("transactions stake: loads 100 rows/page and navigates pages/periods with [/] and ,/.", async () => {
  const app = await open("./TransactionsTestApp.tsx", DESKTOP);

  expect(app.texts()).toContain("第 1 / 3 页");
  expect(app.texts()).toContain("共 220 笔 · 100 笔/页");
  expect(app.texts()).toContain("手冲咖啡 #2");

  await app.keyboard.press("]");
  expect(app.texts()).toContain("第 2 / 3 页");
  expect(app.texts()).toContain("手冲咖啡 #102");

  await app.keyboard.press("]");
  expect(app.texts()).toContain("第 3 / 3 页");

  await app.keyboard.press("]");
  expect(app.texts()).toContain("第 3 / 3 页");

  await app.keyboard.press("[");
  expect(app.texts()).toContain("第 2 / 3 页");

  await app.keyboard.press(",");
  expect(app.texts()).toContain("期间：2025-11");
  expect(app.texts()).toContain("第 1 / 1 页");
  expect(app.texts()).toContain("共 30 笔 · 100 笔/页");

  await app.keyboard.press(".");
  expect(app.texts()).toContain("期间：2025-12");
  expect(app.texts()).toContain("共 220 笔 · 100 笔/页");
});

test("transactions stake: bare-key shortcuts suppressed while search input, context menu, or edit modal open", async () => {
  const app = await open("./TransactionsTestApp.tsx", DESKTOP);
  expect(app.texts()).toContain("第 1 / 3 页");

  await app.type("id:tx-search-input", "],");
  expect(app.texts()).toContain("期间：2025-12");
  expect(app.texts()).toContain("共 0 笔 · 100 笔/页");
  await app.press("id:tx-search-clear");
  expect(app.texts()).toContain("第 1 / 3 页");
  await app.press("id:tx-refresh-btn");

  await app.rightClick("text:手冲咖啡 #2");
  expect(app.texts()).toContain("编辑交易…");
  expect(app.texts()).toContain("删除交易");
  await app.keyboard.press("]");
  await app.keyboard.press(",");
  expect(app.texts()).toContain("第 1 / 3 页");
  expect(app.texts()).toContain("期间：2025-12");

  await app.keyboard.press("escape");
  expect(app.texts()).not.toContain("编辑交易…");

  await app.keyboard.press("]");
  expect(app.texts()).toContain("第 2 / 3 页");

  await app.press("id:tx-edit-first-btn");
  expect(app.texts()).toContain("编辑交易");
  await app.keyboard.press("[");
  await app.keyboard.press(",");
  expect(app.texts()).toContain("第 2 / 3 页");
  expect(app.texts()).toContain("期间：2025-12");
  await app.keyboard.press("escape");
});

test("transactions stake: context menu closes on outside click and delete refreshes list", async () => {
  const app = await open("./TransactionsTestApp.tsx", DESKTOP);
  expect(app.texts()).toContain("共 220 笔 · 100 笔/页");

  await app.rightClick("text:手冲咖啡 #2");
  expect(app.texts()).toContain("删除交易");
  await app.press("id:tx-context-menu-backdrop");
  expect(app.texts()).not.toContain("删除交易");

  await app.rightClick("text:手冲咖啡 #2");
  await app.press("id:tx-menu-delete");
  expect(app.texts()).toContain("共 219 笔 · 100 笔/页");
  expect(app.texts()).not.toContain("手冲咖啡 #2");
});

test("transactions stake: edit modal validates money, filters pinyin category, handles stacked Escape, saves & reports API errors", async () => {
  const app = await open("./TransactionsTestApp.tsx", DESKTOP);

  await app.rightClick("text:手冲咖啡 #2");
  await app.press("id:tx-menu-edit");
  expect(app.texts()).toContain("编辑交易");

  await app.press("id:tx-edit-help-btn");
  expect(app.texts()).toContain("叠层 Escape 校验");

  await app.keyboard.press("escape");
  expect(app.texts()).not.toContain("叠层 Escape 校验");
  expect(app.texts()).toContain("编辑交易");

  await app.clear("id:tx-edit-amount");
  await app.type("id:tx-edit-amount", "12.345");
  await app.keyboard.press("tab");
  expect(app.texts()).toContain("最多保留 2 位小数（分）");

  await app.clear("id:tx-edit-amount");
  await app.type("id:tx-edit-amount", "99.80");
  await app.clear("id:tx-edit-note");
  await app.type("id:tx-edit-note", "更新后备注");

  await app.press("id:tx-edit-category-input");
  await app.clear("id:tx-edit-category-input");
  await app.type("id:tx-edit-category-input", "cyms");
  expect(app.texts()).toContain("餐饮美食");
  await app.keyboard.press("enter");

  await app.press("id:tx-edit-save-btn");
  expect(app.texts()).toContain("已保存 2025-12-29 ¥99.80");
  expect(app.texts()).toContain("更新后备注");
  expect(app.texts()).toContain("支出");
  expect(app.texts().join(" ")).toContain("-¥99.80 微信零钱 餐饮美食 更新后备注");

  await app.press("id:toggle-fail-put");
  await app.press("id:tx-edit-first-btn");
  await app.clear("id:tx-edit-note");
  await app.type("id:tx-edit-note", "会失败的草稿");
  await app.press("id:tx-edit-save-btn");
  expect(app.texts()).toContain("保存失败：模拟服务端校验拒绝（api.test-reject）");
  expect(app.texts()).toContain("编辑交易");
  await app.keyboard.press("escape");
});

test("transactions stake: search filters Chinese text and theme toggles cleanly", async () => {
  const app = await open("./TransactionsTestApp.tsx", DESKTOP);

  await app.type("id:tx-search-input", "咖啡");
  expect(app.texts()).toContain("共 44 笔 · 100 笔/页");
  expect(app.texts()).toContain("手冲咖啡 #2");

  await app.press("id:tx-search-clear");
  expect(app.texts()).toContain("共 220 笔 · 100 笔/页");

  await app.press("id:theme-toggle-btn");
  expect(app.texts()).toContain("☀ 浅色");
  await app.press("id:theme-toggle-btn");
  expect(app.texts()).toContain("☾ 深色");
});

test("transactions stake: IME composition end preserves existing query and page without resetting", async () => {
  const app = await open("./TransactionsTestApp.tsx", DESKTOP);

  await app.type("id:tx-search-input", "咖啡");
  expect(app.texts()).toContain("共 44 笔 · 100 笔/页");

  await app.compose("id:tx-search-input", "kafei");
  expect(app.texts()).toContain("IME 组词中（快捷键已抑制）");

  await app.compose("id:tx-search-input", "");
  expect(app.texts()).toContain("快捷键就绪");
  expect(app.texts()).toContain("共 44 笔 · 100 笔/页");

  await app.press("id:tx-search-clear");
  expect(app.texts()).toContain("第 1 / 3 页");

  await app.press("id:tx-next-page");
  expect(app.texts()).toContain("第 2 / 3 页");

  await app.compose("id:tx-search-input", "k");
  expect(app.texts()).toContain("IME 组词中（快捷键已抑制）");

  await app.compose("id:tx-search-input", "");
  expect(app.texts()).toContain("快捷键就绪");
  expect(app.texts()).toContain("第 2 / 3 页");
});
