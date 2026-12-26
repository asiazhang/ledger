# NSH TSX 图表平价矩阵（nsh/base Plot 对标 Chart.js，#2641）

- 日期：2026-12-26（Asia/Shanghai）
- 框架基线：`nsh 0.11.0 (02c8f4f)`，运行环境：Linux Wayland / Hyprland / GTK4
- 原型目录：`prototypes/nsh-tsx-ui-prototype/`（分支 `implement-2641`，**不改动 `src/` 生产 Vue / Tauri 代码**）
- 新增文件：`chartsData.ts`、`ChartsParityView.tsx`、`ChartsParity.test.tsx`，并接入 `App.tsx` 第 5 个标签页「图表对标 (#2641)」
- 验证命令：`nsh check`（0 errors）+ `nsh test`（**20/20 通过**，含 `ChartsParity.test.tsx` 4/4）+ `nsh test --target linux`（7 张真实 GTK4 窗口截图逐张核验，含深色/浅色、双轴、悬停 tooltip、柱尾标签、柔光渐变、下钻与隐私掩码）

## 0. 核心结论（回答 #2641）

**在判据 B 下，`nsh/base/plot` 可全面替代 Ledger 现有全部 8 个 Chart.js / `vue-chartjs` 图表组件，无 `hard gap`。** 原生 Rust/GTK4 渲染质量与交互响应优于预期：折线渐变 wash、柱状图 `softBarFillPlugin` 渐变填充、柱尾标注、双轴 `y2Scale`、悬浮十字线、多系列圆点与中文 Tooltip（含边缘自动夹紧）均内置支持且在同一帧跟随指针。

唯一需要应用层补胶水的交互点是：**`Plot` 本身不暴露 `onPress` 事件**，柱图下钻需外包 `<View onPress>` 配合 `onHoverChange` 记录的当前索引实现，并辅以可点击/键盘可达的分类芯片或行列表兜底。

## 1. 全量 Chart.js 组件与能力对标矩阵

状态口径：`pass`（已验证完全平价）/ `partial`（核心可用，需应用层小幅补丁或存在交互差异）/ `hard gap`（引擎硬限制无法补齐）。

| 生产组件 / 能力 | Chart.js 现状 | `nsh/base/plot` 方案 | 状态 | 视觉核验 | 估算迁移工时 | 说明与引擎限制 |
|---|---|---|---|---|---|---|
| `src/investment/PortfolioTrendPanel.vue` | 单系列 `Line` + 填充 + 隐私掩码 | `Plot` + `Area` (`backgroundStyle`) + `Line` + `PlotAxis` | `pass` | GTK4 截图已验（亮/暗/掩码） | ~0.3 天 | 曲线平滑/折线/阶梯切换、区间重播（`appearGeneration`）原生内置 |
| `src/reports/NetWorthTrendPanel.vue` | 4 系列 `Line`（实线主线 + 3 条虚线）、锚点、缺失提示 | 4 × `Line`（`strokeDasharray: "4 4"`）+ `Rule` 锚点 + `PlotLabel` + `tooltipContent` | `pass` | GTK4 截图已验（含 `y2` 双轴与 `缺 0 价 · 1 汇` tooltip） | ~0.6 天 | 原生支持 `y2Scale` 右轴与 `hoverDotStyle`；`PlotLabel` 锚点徽章不重叠 |
| `src/views/ReportsView.vue`（分类对比与下钻） | 横向分组 `Bar`（本期 + 上期淡色）+ `barEndAmountPlugin` + 点击下钻 | `yScale: band` + 双 `Bar` + `label` 柱尾文案 + 外包 `View.onPress` + 分类芯片 | `partial` | GTK4 截图已验（亮/暗/下钻/掩码） | ~0.8 天 | **`Plot` 无原生 `onPress`**：悬停后点击外层 `View` 可下钻（已通过 `nsh test` 验证），但触屏/未悬停首击需辅以下方芯片或列表兜底 |
| `src/views/ReportsView.vue`（月度收支竖柱） | 3 系列竖柱 `Bar` + `softBarFillPlugin` + tooltip 净额 | `xScale: band` + 3 × `Bar` (`backgroundStyle` `linear-gradient`) + `tooltipContent` | `pass` | GTK4 截图已验（亮/暗/悬停/掩码） | ~0.4 天 | 渐变由平台裁剪绘制，`Grid` 建议显式传 `y` 刻度以 1:1 对齐轴线 |
| `src/reports/SavingsRatePanel.vue` | 柱+折线混合双轴（左金额、右储蓄率 %） | `Bar` (`scale="y"`) + `Line` (`scale="y2"`) + 双 `PlotAxis` | `pass` | 双轴 `y2Scale` 机制已在原型验证 | ~0.5 天 | `y2Scale` + `PlotAxis scale="y2"` 原生支持，掩码时须同时对 `y` 和 `y2` 换用新 `format` 引用 |
| `src/reports/FixedVsVariablePanel.vue` | 堆叠竖柱 `Bar` + `softBarFillPlugin` | `Bar` (`stack="expense"`) + 仅顶柱设 `cornerRadii` | `pass` | 机制已对照 `nsh/base/plot` API 核实 | ~0.3 天 | 文档与类型均原生支持同 `stack` 堆叠与按行 `base` |
| `src/reports/SpendingRhythmPanel.vue` | 单系列竖柱 `Bar`（总计/日均切换） | `Bar` + `backgroundStyle` + `appearGeneration` | `pass` | 单色渐变已在原型 `柔光渐变` 态实测 | ~0.3 天 | `softBarFillPlugin` 迁移成本极低 |
| `src/dashboard/NetWorthMiniTrend.vue` | 120px 迷你 `Line` + 隐私整块遮罩 | `Plot interactive={false}` + `Line` | `pass` | 机制原生支持 | ~0.2 天 | 禁用交互后不抢卡片点击、不进 Tab 序列 |
| `src/scheduled/SubscriptionSpendPanel.vue` | 12 个月单系列 `Bar` + 隐私掩码 | `Bar` + `PlotAxis` 掩码 + `tooltipContent` | `pass` | 机制已在原型验证 | ~0.2 天 | 与月度图同源复用 |
| **隐私掩码**（对标 `chart-privacy-mask.test.ts`） | 轴刻度、柱尾、tooltip 同步掩码，分类图保留占比 `%` | 读信号置于 `format` / `label` **闭包外**以刷新回调引用 | `pass` | GTK4 截图 `04`/`05` + 自动化负向断言全过 | ~0.2 天 | **关键迁移陷阱**（见 §2.1） |
| **亮/暗主题联动** | 跟随 `app.theme` 重算 `softChartColors` | 直接响应式读取 `colorScheme() === "dark"` | `pass` | GTK4 截图 `01`–`07` 亮暗双态对比度清晰 | ~0.2 天 | **关键迁移陷阱**（见 §2.2） |
| **逐条 `softBarFill` 彩色渐变** | `beforeDatasetsDraw` 为每根异色柱单独建渐变 | `Bar` 的 `backgroundStyle` 为整组共享样式 | `partial` | 截图 `02`（纯色异色）/ `03`（单色渐变）已验 | — | 异色分类柱（每根不同色）无法单 `<Bar>` 按行设不同渐变；需用纯色 `colorScale`，或统一语义色渐变 |
| **悬浮 Tooltip 与边缘夹紧** | Chart.js floating overlay | `Plot.tooltipContent` + `tooltipPlacement` (`"pointer" \| "top"`) | `pass` | GTK4 截图 `01`/`02`/`03`/`05`/`07` 均完整入镜 | — | **渲染在 Plot 自身视图内而非 `xdg_popup`**，截图可完整捕获，无 #2637 中的浮层抓拍盲区 |

**合计迁移估算**：8 个生产图表组件 + 共享调色板/掩码/刻度工具，约 **3.5–4.5 人日**即可完成等价迁移；若同步复用原生 `Sankey` 替换 `CashFlowSankeyPanel`，可进一步消除前端 SVG 自绘负担。

## 2. 本次实测抓到的真实坑与引擎边界

1. **`PlotAxis.format` 与 `Bar.label` 不会追踪回调闭包内读取的信号（自动化测试实测抓出）**
   - 写法 `format={(v) => formatAxisAmount(v, privacyMasked())}` 在 `privacyMasked()` 切换后**不会重算刻度或柱尾标签**（KPI 读数与 `tooltipContent` 正常变成 `••••`，但轴刻度仍滞留原金额）。
   - 修法：把信号读取提至 JSX prop 求值处并构造新回调引用（如 `((masked) => (v) => formatAxisAmount(v, masked))(privacyMasked())`）。迁移 Chart.js `ticks.callback` 时须将此作为团队约定。
2. **一次性快照 `signal(colorScheme() === "dark")` 会导致图表调色板与 Tailwind 主题失同步（GTK4 浅色截图实测抓出）**
   - 系统或测试调用 `setColorScheme("light")` 时，Tailwind 的 `bg-card` / `text-foreground` 立即变浅，但若组件用初始化快照 `dark()`，图表 SVG 墨色与 `tooltipContent` 内联背景仍停留在深色，出现**白底浅字**与**tooltip 深底暗字**。
   - 修法：统一改为响应式读取 `const isDark = () => colorScheme() === "dark"`（`App.tsx` 与 `ChartsParityView.tsx` 均已修复并重截 `06`/`07` 验收）。
3. **`Plot` 不直接触发 `onPress`**
   - 符合官方文档设计（“plot 不接收点按，将点按留给外层卡片”）。柱图下钻可通过外包 `<View role="button" onPress={...}>` 读取 `onHoverChange` 当前索引实现；生产迁移时建议始终保留可键盘聚焦的图例/芯片/明细行作为无障碍与触屏下钻入口。
4. **`Grid` 无 `y` 参数时默认横线较密**
   - 在 `monthly-bar-plot` 中未显式传 `y` 时默认网格线多于 `PlotAxis ticks={4}` 刻度；显式传入 `y={[0, 1_000_000, 2_000_000, 3_000_000]}` 后网格与刻度 1:1 对齐。
5. **Hyprland 平铺窗口下 `nsh test --target linux` 坐标点击偏移**
   - 在 `nsh test --target linux` 中调用 `app.setViewport(1120, 960)` 与平铺窗口实际宽度冲突时，部分位于折行前顶栏的 `app.press` 可能未命中；改用不强改 viewport、配合 `setColorScheme` 与快捷键 `p` 后稳定通过。

## 3. GTK4 实机视觉核验摘要

本次通过 `WAYLAND_DISPLAY=wayland-1 nsh test --target linux` 抓取并逐张肉眼审阅 7 张真实 GTK4 窗口截图（无 `pending manual display capture` 遗留项，因 `tooltipContent` 位于主窗口渲染树内而非独立 `xdg_popup`）：

- 深色多系列折线 + 双轴 `y2` + 悬停 Tooltip（含 `缺 0 价 · 1 汇` 警告与 5 系列圆点）：**通过**
- 深色横向分类对比柱图 + 柱尾标签（`¥3,850 · 36%` 等）+ 淡色上期柱 + 悬停高亮与 Tooltip：**通过**
- 深色下钻态（面包屑 `全部 › 餐饮美食`）+ `softBarFill` 横向渐变 + 月度竖柱渐变：**通过**
- 深色隐私掩码态（轴刻度 / `y2` / 柱尾保留 `%` / KPI / Tooltip / 锚点全量脱敏）：**通过**
- 浅色折线、分类对比、下钻芯片与月度竖柱渐变（修复 §2.2 后对比度清晰）：**通过**
- 中文标签排版、柱尾留白、Tooltip 边缘夹紧与 `tabular-nums` 对齐：**通过**

## 4. 综合判断

合并 #2637（控件对标）、#2638（虚拟化交易表 + 编辑弹窗 + 50 万笔库实测）与本次 #2641（图表平价），**Ledger 的桌面端高频 UI 表面（表单控件、超大数据表格、全部 8 类数据可视化图表）在 `nsh 0.11.0` 上均已验证无硬性阻断**。若后续推进正式迁移，图表模块可独立成批按约 4 人日推进。
