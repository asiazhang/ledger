import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

describe("移动端 FAB 空距与触控目标（issue #2313 样式接线）", () => {
  it("交易页移动档底部预留 FAB 空距（72px + 安全区）且模板挂载空距节点", () => {
    const css = read("../views/TransactionsView.css.ts");
    expect(css).toContain("fabSafeSpacer");
    expect(css).toContain("72px");
    expect(css).toContain("safe-area-inset-bottom");
    const view = read("../views/TransactionsView.vue");
    expect(view).toContain("mobile-fab-safe-spacer");
    expect(view).toContain("fabSafeSpacer");
  });

  it("筛选行清除/筛选切换/开关标签走统一触控类", () => {
    const css = read("../transaction/transaction-list-chrome.css.ts");
    expect(css).toContain("touchTarget");
    expect(css).toContain('minHeight: "44px"');
    expect(css).toContain("switchLabelTouch");
    const filterBar = read("../transaction/TransactionFilterBar.vue");
    expect(filterBar).toContain('data-testid="mobile-filter-toggle"');
    expect(filterBar).toContain("touch-hit-area");
    expect(filterBar).toContain("switchLabelTouch");
  });

  it("交易卡菜单按钮粗指针下最小 44px", () => {
    const css = read("../assets/global.css");
    expect(css).toContain(".transaction-card-menu");
    expect(css).toContain("min-height: 44px");
  });

  it("抽屉本体底部安全区内边距", () => {
    const shell = read("../components/MobileNavShell.vue");
    expect(shell).toContain("mobile-drawer-footer");
    expect(shell).toContain("env(safe-area-inset-bottom");
  });
});
