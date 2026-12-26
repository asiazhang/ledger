import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const cssSource = readFileSync(
  resolve(process.cwd(), "src/scheduled/scheduled-pane-card.css.ts"),
  "utf8",
);

describe("scheduled-pane-card 窄屏卡片头样式契约（#2569 / #2606）", () => {
  it("卡片头允许整块折行且标题禁止压成单字竖排", () => {
    expect(cssSource).toContain('flexWrap: "wrap"');
    expect(cssSource).toContain('whiteSpace: "nowrap"');
    expect(cssSource).toContain('flex: "1 0 auto"');
  });

  it("header-extra 与筛选按钮组限制最大宽度并允许横向滚动避免溢出", () => {
    expect(cssSource).toContain(".n-card-header__extra");
    expect(cssSource).toContain('maxWidth: "100%"');
    expect(cssSource).toContain(".n-button-group");
    expect(cssSource).toContain('overflowX: "auto"');
  });

  it("ScheduledPlanPane 挂载共享类名且三薄壳面板均复用 ScheduledPlanPane", () => {
    const paneSfc = readFileSync(
      resolve(process.cwd(), "src/scheduled/ScheduledPlanPane.vue"),
      "utf8",
    );
    expect(paneSfc).toContain("SCHEDULED_PANE_CARD_CLASS");

    for (const file of [
      "src/scheduled/SubscriptionsPane.vue",
      "src/scheduled/InstallmentsPane.vue",
      "src/scheduled/TransfersPane.vue",
    ]) {
      const sfc = readFileSync(resolve(process.cwd(), file), "utf8");
      expect(sfc, file).toContain("ScheduledPlanPane");
    }
  });
});
