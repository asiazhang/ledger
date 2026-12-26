import { expect, open, test } from "nsh/test";

test("line chart: multi-series trend, range, curve, y2 dual axis, tooltip mode", async () => {
  const app = await open("./App.tsx", { platform: "linux" });
  await app.setViewport(1120, 1400);
  await app.press("text:图表对标 (#2641)");

  expect(app.texts()).toContain("图表平价验证 · nsh/base Plot");
  expect(app.texts()).toContain("净资产趋势（多系列折线 · 对标 NetWorthTrend / PortfolioTrend）");
  expect(app.texts()).toContain("净资产（实线）");
  expect(app.texts()).toContain("账户余额");
  expect(app.texts()).toContain("投资市值");
  expect(app.texts()).toContain("实物资产");
  expect(app.texts().join(" ")).toContain("¥985,400");
  expect(app.texts().join(" ")).toContain("2026-12-26");

  await app.press("id:chart-y2-toggle");
  expect(app.texts()).toContain("双轴收益率：开");
  expect(app.texts()).toContain("累计收益率 (y2)");
  expect(app.texts()).toContain("累计收益率 %（右轴 y2）");
  expect(app.texts().join(" ")).toContain("+25.8%");

  await app.press("id:trend-range-3m");
  expect(app.texts().join(" ")).toContain("2026-12-26");
  expect(app.texts()).not.toContain("1月");

  await app.press("id:trend-curve-stepAfter");
  await app.press("id:trend-curve-linear");
  await app.press("id:trend-range-1y");

  await app.press("id:chart-tooltip-mode");
  expect(app.texts()).toContain("提示框：顶部对齐");
  await app.press("id:chart-tooltip-mode");
  expect(app.texts()).toContain("提示框：跟随指针");
});

test("privacy mask redacts axes, KPI readouts, bar end-labels, and tooltip while keeping shares", async () => {
  const app = await open("./App.tsx", { platform: "linux" });
  await app.setViewport(1120, 1400);
  await app.press("text:图表对标 (#2641)");
  await app.press("id:chart-y2-toggle");

  const beforeText = app.texts().join(" ");
  expect(beforeText).toContain("¥985,400");
  expect(beforeText).toContain("+25.8%");
  expect(beforeText).toContain("¥3,850 · 36%");
  expect(beforeText).toContain("¥22,160");

  await app.hover("id:net-worth-plot");
  await app.hover("id:category-bar-plot");

  await app.press("id:chart-privacy-toggle");
  expect(app.texts()).toContain("隐私掩码：开 (••••)");

  const afterTexts = app.texts();
  const afterJoined = afterTexts.join(" ");
  expect(afterJoined).not.toContain("¥985,400");
  expect(afterJoined).not.toContain("¥335,400");
  expect(afterJoined).not.toContain("¥498,000");
  expect(afterJoined).not.toContain("¥3,850");
  expect(afterJoined).not.toContain("¥22,160");
  expect(afterJoined).not.toContain("+25.8%");
  expect(afterJoined).toContain("••••");
  expect(afterJoined).toContain("•••• · 36%");
  expect(afterTexts.filter((t) => t === "••••").length).toBeGreaterThanOrEqual(8);

  const lineReadout = app.texts("id:line-readout-net-worth").join("");
  expect(lineReadout).toBe("••••");
  const lineRate = app.texts("id:line-readout-rate").join("");
  expect(lineRate).toBe("••••");
  const barTotal = app.texts("id:bar-readout-total").join("");
  expect(barTotal).toBe("••••");
  const barActive = app.texts("id:bar-readout-active").join("");
  expect(barActive).toBe("•••• · 14%");
  const monthlyReadout = app.texts("id:monthly-readout").join("");
  expect(monthlyReadout).toContain("••••");
  expect(monthlyReadout).not.toContain("¥");

  await app.press("id:chart-privacy-toggle");
  expect(app.texts()).toContain("隐私掩码：关");
  expect(app.texts("id:line-readout-net-worth").join("")).toBe("¥985,400");
  expect(app.texts("id:bar-readout-active").join("")).toBe("¥1,480 · 14%");

  await app.keyboard.press("p");
  expect(app.texts()).toContain("隐私掩码：开 (••••)");
  await app.keyboard.press("p");
  expect(app.texts()).toContain("隐私掩码：关");
});

test("category bar chart: drill-down via chip, breadcrumb back, kind & fill toggles, hover+press", async () => {
  const app = await open("./App.tsx", { platform: "linux" });
  await app.setViewport(1120, 1400);
  await app.press("text:图表对标 (#2641)");

  expect(app.texts()).toContain("支出分类构成（对比 + 柱尾标签 + 下钻 · 对标 ReportsView）");
  expect(app.texts()).toContain("餐饮美食");
  expect(app.texts()).toContain("居住物业");
  expect(app.shows("id:category-breadcrumb")).toBe(false);

  await app.press("id:category-drill-chip-food");
  expect(app.shows("id:category-breadcrumb")).toBe(true);
  expect(app.texts("id:chart-breadcrumb-current").join("")).toBe("餐饮美食");
  expect(app.texts()).toContain("外卖订餐");
  expect(app.texts()).toContain("堂食聚餐");
  expect(app.texts()).toContain("买菜生鲜");
  expect(app.texts()).toContain("咖啡饮品");
  expect(app.texts()).not.toContain("居住物业");

  await app.press("id:chart-breadcrumb-root");
  expect(app.shows("id:category-breadcrumb")).toBe(false);
  expect(app.texts()).toContain("居住物业");
  expect(app.texts()).not.toContain("外卖订餐");

  await app.hover("id:category-bar-plot");
  await app.press("id:category-plot-wrap");
  expect(app.shows("id:category-breadcrumb")).toBe(true);
  expect(app.texts("id:chart-breadcrumb-current").join("")).toBe("交通出行");
  expect(app.texts()).toContain("地铁公交");
  expect(app.texts()).toContain("网约打车");
  expect(app.texts()).toContain("高铁差旅");
  await app.press("id:chart-breadcrumb-root");
  expect(app.shows("id:category-breadcrumb")).toBe(false);

  await app.press("id:chart-fill-gradient");
  expect(app.texts()).toContain("本期（softBarFill 渐变）");
  await app.press("id:chart-fill-category");
  expect(app.texts()).toContain("本期");

  await app.press("id:chart-kind-income");
  expect(app.texts()).toContain("收入分类构成（对比 + 柱尾标签 + 下钻 · 对标 ReportsView）");
  expect(app.texts()).toContain("工资薪酬");
  expect(app.texts()).toContain("投资分红");
  expect(app.texts()).toContain("副业兼职");
  expect(app.texts()).not.toContain("餐饮美食");
});

test("theme toggle switches light and dark modes on charts view", async () => {
  const app = await open("./App.tsx", { platform: "linux" });
  await app.setViewport(1120, 1400);
  await app.press("text:图表对标 (#2641)");

  const initialDark = app.texts().includes("☀ 浅色");
  await app.press("id:theme-toggle-btn");
  expect(app.texts().includes("☀ 浅色")).toBe(!initialDark);
  expect(app.shows("id:net-worth-plot")).toBe(true);
  expect(app.shows("id:category-bar-plot")).toBe(true);
  expect(app.shows("id:monthly-bar-plot")).toBe(true);

  await app.press("id:theme-toggle-btn");
  expect(app.texts().includes("☀ 浅色")).toBe(initialDark);
});
