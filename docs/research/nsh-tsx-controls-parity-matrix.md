# NSH TSX 控件与 Naive UI 同等效果对标矩阵（#2637）

- 日期：2026-12-26（Asia/Shanghai）
- 框架基线：`nsh 0.11.0 (02c8f4f)`，运行环境：Linux Wayland / Hyprland / GTK4
- 原型目录：`prototypes/nsh-tsx-ui-prototype/`（分支 `research-nsh-replace-tuari-tsx-ui`，**不改动 `main` 生产 Vue 代码**）
- 验证命令：`nsh check`（0 errors）+ `nsh test`（**11/11 通过**，`App.test.tsx` 3/3 + `Controls.test.tsx` 6/6 + `UnifiedPicker.test.tsx` 2/2）+ `nsh test --target linux`（真实 GTK4 窗口截图验证）+ 维护者真机交互验收通过
- 对照基线：`AppDatePicker.vue`、`QuickTimeRange.vue`、`PinyinSelect.vue` + `pinyin-filter.ts`、`overlayRegistry.ts`、`packages/theme`、`packages/money`

## 0. 核心结论（回答 #2637）

**在判据 B（功能平价 + 原生观感可接受）下，全部核心高频表单/筛选控件均可达成与 Naive UI 同等的交互效果与接近的 Ledger 视觉观感；但皮肤层与部分表单解析/键盘行为须应用层自建，且不存在开箱即用的“Naive 平替组件库”。**

可复用件已沉淀于 `prototypes/nsh-tsx-ui-prototype/`，可直接支撑下游立桩票 #2638（交易列表虚拟化 + 编辑表单）：

| 模块 | 路径 | 复用价值 |
|---|---|---|
| 设计令牌（对齐 `packages/theme`） | `theme.json` | 亮 `#B45309` / 暗 `#F59E0B`、`#0E0E10`–`#1C1C1E`、语义色与圆角直接复用 |
| Overlay 抑制登记表 | `overlayRegistry.ts` | 完整平移 `packages/ui-kit/src/overlayRegistry.ts`（含反应式 `signal` 栈与 `closeTopOverlay`） |
| 日期/期间解析与时间戳适配 | `dateUtils.ts` | `msToIsoDate` / `isoDateToMs` + 四型 `parseManualPeriod` |
| **统一精炼四型日期/期间选择器（推荐基线）** | `controls/UnifiedPeriodPicker.tsx` | 全四型共用同一张 `264px` 弹层卡片（`« ‹ 2026年 12月 › »`、点输入即开、悬停显示清除、自绘日历图标、`‹`/`›` 步进、下钻切月/年、键盘导航） |
| 初始对比版日期/期间选择器 | `controls/PeriodPicker.tsx` | 对比 `nsh/base DatePicker` 默认弹层与复合外壳差异 |
| 真实「记一笔」界面切片（含快捷键） | `LedgerEntryView.tsx` | 32px 紧凑桌面风、`m`/`q`/`y` 切模式 + `[`/`]` 翻期（`when: "notEditing"` + `!hasOpenOverlay()`） |
| 拼音检索 Combobox & Select | `controls/PinyinCombobox.tsx` + `pinyinFilter.ts` | `filterable={false}` 接管为「多词 AND + 子串 + 拼音首字母子序列」 |
| 整数分金额输入 & 校验字段 | `controls/MoneyInput.tsx` + `money.ts` + `controls/Field.tsx` | 无浮点漂移整数分解析、prefix/suffix、error/warning 态 |

## 1. 控件对标矩阵

状态口径：
- **交互平价**：`pass`（完整复刻契约并通过自动化测试）/ `partial`（核心可用但有已知缺口）/ `hard gap`（引擎限制无法在用户态补齐）
- **视觉平价**：`screenshot verified`（已由真实 GTK4 窗口截图肉眼核验）/ `pending manual display capture`（受限于 `app.screenshot()` 不捕获独立 GTK4 `xdg_popup` 顶层窗口，未把无头测试充当视觉通过）/ `hard gap`

| 控件 / 能力 | NSH 方案 | 交互平价 | 视觉平价 | 估算皮肤/封装工时 | 能否达到 Naive 同等效果 & 引擎/GTK4 限制 |
|---|---|---|---|---|---|
| **`date` 日期选择器**（ISO/ms 适配、清除、`disabledMatcher`、`presets`、手打 `YYYY-MM-DD`） | `nsh/base DatePicker` + 兄弟 `<Input>` 复合外壳 | `pass` | 触发器/边框/芯片：`screenshot verified`；展开日历浮层：`pending manual display capture` | ~0.5 天（含外观令牌与测试） | **可达成**。`msToIsoDate`/`isoDateToMs` 轻松对齐 `AppDatePicker`；内置 `presets` 点选即关。限制：若将 `<Input>` 放进 `trigger` 会与弹层切换抢焦点，故须拆为「Input + ▾触发器按钮」复合外壳；`app.screenshot()` 不包含 GTK4 独立 `xdg_popup` 日历窗口。 |
| **`month` 月选择器**（手打 `YYYY-MM`、方向键/PgUp/PgDn/Enter、边界禁用、清除、错误态） | 自研 `Popover` + `<Input>` + `keymap.bind(..., { overFocused: true })` | `pass` | 触发器/焦点环/快捷芯片：`screenshot verified`；展开月格浮层：`pending manual display capture` | ~0.5 天（四型共用一套） | **可达成**。键盘导航（Arrow/PageUp/PageDown/Enter/Esc）、焦点环、边界禁用均已通过自动化测试。限制：`nsh/base` 无内置按月/季/年日历，必须自建。 |
| **`quarter` 季度选择器**（手打 `YYYY-Q1~Q4`、2×2 键盘导航、展示格式化、边界禁用） | 同上 `PeriodPicker` (`mode="quarter"`) | `pass` | 触发器/展示文案/芯片：`screenshot verified`；展开季格浮层：`pending manual display capture` | 共用 ~0.1 天 | **可达成**。对齐 `QuickTimeRange` 动态 `month \| quarter \| year` 契约。 |
| **`year` 年选择器**（手打 `YYYY`、十年翻页、4 列键盘导航、边界禁用） | 同上 `PeriodPicker` (`mode="year"`) | `pass` | 触发器/展示文案/芯片：`screenshot verified`；展开年格浮层：`pending manual display capture` | 共用 ~0.1 天 | **可达成**。 |
| **外部快捷芯片与开弹层互斥** | 弹层外芯片显式置 `open(false)` + 弹层内 `presets` | `pass` | `screenshot verified`（芯片与触发器同行布局） | ~0.1 天 | **可达成（含重要交互差异）**：NSH `DatePicker` 打开时铺设全窗隐形 backdrop，点击外部芯片会**先收起弹层而不穿透触发芯片**（防误触）；一次点击改值+关弹层须走 `presets`。 |
| **拼音可搜 `Combobox`（对标 `PinyinSelect`）** | `nsh/base Combobox` + `filterable={false}` + `pinyinFilter` | `pass` | 触发器/输入焦点环：`screenshot verified`；展开下拉列表：`pending manual display capture` | ~0.5 天（不含 `pinyin-pro` 打包接线） | **可达成**。子序列拼音（如 `wzc`→`外卖早餐`）、禁用项拦截（hit-test + a11y 层均禁点）、空态、清除均通过。限制：本原型无 `node_modules`，使用静态字典；生产需打包纯 JS `pinyin-pro` 或由 Rust/nshm/API 预计算首字母。 |
| **单选 `Select`** | `nsh/base Select` | `pass` | 触发器：`screenshot verified`；展开下拉：`pending manual display capture` | ~0.2 天 | **可达成**。样式完全可控。 |
| **整数分金额输入（`MoneyInput`）** | 自研 `<Input>` + `money.ts` | `pass` | `screenshot verified`（红框、错误文案、无效草稿失焦不回滚均已肉眼核验） | ~0.4 天 | **可达成**。`nsh/base NumberInput` **无 `precision` / `parse` / `format` 钩子**，不能直接承担分/元无浮点漂移录入，必须用 `<Input>` 自解析。 |
| **整数步进输入（`NumberInput`）** | `nsh/base NumberInput`（`controlsRight`） | `pass` | `screenshot verified`（外观与 Naive UI 高度接近） | ~0.2 天 | **可达成**。适合人数、期数、计数等纯整数场景。 |
| **字段校验态（`Field`）** | 自研 `Field`（label / `*` / error / warning / helper / badge） | `pass` | `screenshot verified`（红/黄/灰层级清晰） | ~0.2 天 | **可达成**。`nsh/base` 无表单校验引擎，属应用层胶水。 |
| **叠层弹层（`Dialog` → 内嵌 `Popover` / `PeriodPicker`）+ Esc 序** | `nsh/base Dialog` + `Popover` | `pass` | `screenshot verified`（`08-dark-stacked-dialog.png` 中 `Dialog` + backdrop + 内嵌气泡均真实入镜） | ~0.3 天 | **可达成**。`Escape` 严格逐层关闭最顶层，不穿透关闭底层 `Dialog`。 |
| **Overlay Suppression 登记表** | `overlayRegistry.ts` + `keymap.bind("n", ..., { when: "notEditing" })` | `pass` | `screenshot verified`（`Overlay 栈：dialog:edit-tx → popover:note-help` 实时显示） | ~0.2 天 | **可达成**。开弹层即抑制裸键 `n`，关闭全部弹层后立即恢复。 |
| **亮/暗主题令牌切换** | `theme.json` + `setColorScheme()` | `pass` | `screenshot verified`（`01-dark-overview.png` / `02-light-overview.png`） | ~0.3 天 | **可达成**。`appearance: "system"` 正确跟随系统深色，切换后背景/卡片/边框/文字/主色即时全量翻转。 |

## 2. 本次实测抓到的真实坑与引擎边界

1. **GTK4 `app.screenshot()` 不捕获独立 `xdg_popup` 顶层窗口（验证边界，非组件渲染失效）**
   - 证据：在 `nsh test --target linux` 中，`id:date-toggle` 点击后 `app.texts().includes("12月 2026")` 返回 `true`（GTK4 节点与可访问性树已打开），触发器边框变琥珀色 focus 态，但主窗口截图不含弹出层；而 `<Dialog>` 内嵌的 `<Popover>` 渲染在主窗口 overlay 层内，**完整出现在 `08-dark-stacked-dialog.png`**。
   - 结论：浮动弹窗像素对标需人工在真实窗口下用系统截图工具核验（见 §3）。
2. **Solid 响应式 `effect` 失焦覆写草稿陷阱（两次实测复现，已修）**
   - 在 `PeriodPicker` 和 `MoneyInput` 中，若写 `effect(() => { if (!editing()) draft.set(props.value()) })`：
     - `PeriodPicker`：`onSubmit` 中先设 `editing(false)` 再读 `draft()` 校验，触发 `effect` 先把非法输入覆写回旧值，导致错误态丢失。
     - `MoneyInput`：真实 GTK4 截图中发现失焦后 `12.345` 被覆写回 `12.34`（尽管红框和错误文案仍在！）。
   - 统一修法：记录 `lastSyncedValue` / `lastSyncedCents`，仅当**外部值真正变化**且当前非编辑态时才同步 `draft`。这是 Vue 迁移到 Solid/NSH 模型的高频易错点，#2638 编写表单时应作为约定。
3. **`nsh/base NumberInput` 缺乏小数精度/自定义 `format`/`parse`**
   - 适合整数步进（件数/期数），**不适合**本仓整数分金额输入；金额输入应复用 `controls/MoneyInput.tsx`。
4. **`nsh/base` 弹出层全窗 backdrop 会吞掉外部首次点击**
   - 点击弹层外区域（包括旁边的快捷芯片）先关闭弹层、不穿透触发外部按钮。这是正确的防误触语义；若需单次点击切换日期，须把常用项同时放入 `DatePicker.presets`。
5. **键盘导航接线方式**
   - 自建 `Popover` 打开时，仅挂 `onKeyDown` 在未主动点击网格内部时可能收不到按键；配合 `effect` 中 `keymap.bind(..., { overFocused: true })`（随弹层打开绑定、关闭即解绑）可确保 `ArrowLeft/Right/Up/Down`、`PageUp/PageDown`、`Enter` 即开即用。
6. **测试入口事实**
   - `Input` 从 `"nsh/base"` 导出，**不是** `"nsh"`；`CalendarEntry` 不携带 `disabled` 布尔字段，`renderItem` 如需视觉置灰需应用层自行调用 matcher 判断。

## 3. 待人工补截的浮层视觉项与操作指令

主窗口控件（亮/暗总览、四型触发器、快捷芯片、Combobox/Select 触发器、金额错误态保留非法输入 `12.345`、NumberInput、叠层 Dialog + 内嵌气泡）均已通过 `nsh test --target linux` 真实 GTK4 截图肉眼核验。以下 **4 个独立浮层（`xdg_popup`）展开态**因 `app.screenshot()` 抓拍范围限制标记为 `pending manual display capture`：

- `DatePicker` 日历浮层展开态（含 `presets` 侧栏、禁用日置灰）
- `PeriodPicker` 月/季/年网格浮层展开态（含键盘焦点环高亮格）
- `PinyinCombobox` 下拉分组列表展开态（含拼音提示词与 `✓` 选中态）
- 与当前 Tauri/Vue/Naive UI 实机的并排像素对比截图

复现与抓拍命令（在仓库工作树内执行）：

```bash
cd prototypes/nsh-tsx-ui-prototype
nsh run --target linux --window-size 1020x820
# 手动分别点开：交易日期▾ / 月度期间▾ / 季度期间▾ / 年度期间▾ / 分类Combobox
# 使用系统截图工具（如 Omarchy 截图快捷键或 grim -g ...）连同 xdg_popup 一并抓取，
# 与当前 Tauri 应用同场景（亮/暗双态）并排对照。
```

## 4. 给 #2638（立桩票）的工时与路线建议

- 本次实测表明：**控件皮肤与交互语义层的重建工时可控**（高频表单核心套件约 2–3 人日即可达到本原型水平，显著低于早年 Rust 模式从零造轮子）；真正的迁移动力/成本大头在 **DataTable 双轴虚拟化 + 50 万笔库 HTTP API 接缝 + 业务表单条件分支密度 + `pinyin-pro` 打包接线**。
- 建议 #2638 直接复用 `prototypes/nsh-tsx-ui-prototype/` 下的 `theme.json`、`overlayRegistry.ts`、`dateUtils.ts`、`money.ts`、`controls/{UnifiedPeriodPicker,Field,MoneyInput,PinyinCombobox}.tsx`，并将 §2 第 2 条 `lastSynced*` 约定纳入表单编写规范。
- 2026-12-26 真机交互补充验收：初版对比 `nsh/base DatePicker` 默认布局存在割裂感（点输入框不弹日历、常驻双图标、缺年快翻）；重设计为统一自绘 `UnifiedPeriodPicker` + 32px 紧凑桌面风 `LedgerEntryView` + `m/q/y` 切模式与 `[/]` 翻期快捷键（均受 `when: "notEditing"` 与 `!hasOpenOverlay()` 守门）后，维护者已在真实 GTK4 窗口核验通过。
- #2637 结论更新：**可直接按判据 B 进入 #2638 立桩验证**（优先复用 `UnifiedPeriodPicker` 而非硬仿 `nsh/base DatePicker` 默认日历布局）。

## 5. 既定视觉与交互规范（精炼原生桌面风，后续沿用）

维护者于 2026-12-26 确认：NSH TSX 后续界面**不硬仿 Naive UI 默认皮**，统一按本次真机验收通过的「精炼原生桌面风」执行（参照实现：`LedgerEntryView.tsx` + `controls/UnifiedPeriodPicker.tsx` + `theme.json`）。

1. **尺寸与层次**：
   - 标准控件高度 **`32px`（`h-8`）**、圆角 **`6px`（`rounded-[6px]`）**；卡片圆角 `12px`、浮层卡片圆角 `10px`。
   - 靠**微弱表面明暗层级**区分容器（`background` → `card` → `popover`），弱化高对比描边（常态 `border-border/70~80`，聚焦用 `border-primary/70`，避免刺眼粗亮框）。
   - 令牌源头唯一：`theme.json` 对齐 `packages/theme`（亮主色 `#B45309`、暗主色 `#F59E0B`、暗面 `#0E0E10`/`#161618`/`#1C1C1E`、语义色支出/收入/转账一致）。
2. **去噪音原则**：
   - 业务表单不常驻技术 badge 或调试读数（如 `ISO=... ms=...`）；校验错误仅在非法或提交后内联显示。
   - 右端图标克制：有值且 **hover / focus / open 时**才显现清除 `×`；图标优先用 `<View>` 极简绘制（避免依赖系统字体符号造成豆腐块）。
3. **日期与期间控件契约（复用 `UnifiedPeriodPicker`）**：
   - 点击输入框任意位置即展开浮层，同时支持直接键入 + `Enter` 提交。
   - 支持 **`‹` / `›` 单步箭头**（无需开弹窗快速翻天/翻月/翻季/翻年）。
   - **`date` / `month` / `quarter` / `year` 四型共用同一张 `264px` 浮层卡片**：顶栏统一 `« ‹ 年/月 › »`（支持点击年/月下钻）、周一至周日 7×6 等宽网格、今日圆点标识、底栏左放快捷项（今天/昨天/本月/本季/今年）、右放清除。
   - 四型均支持 `ArrowLeft/Right/Up/Down`、`PageUp/PageDown`、`Enter`、`Escape` 键盘操作。
4. **快捷键与弹层纪律**：
   - 全局/视图级裸键快捷键统一走 `keymap.bind(..., { when: "notEditing" })` + `!hasOpenOverlay()` 守门，并在组件 `cleanup` 时解绑：
     - 期间模式切换：`m`（月）/ `q`（季）/ `y`（年）
     - 周期步进：`[`（上期）/ `]`（下期）
     - 界面配低调键帽提示（`M`/`Q`/`Y`、`[ / ] 翻期`）。
   - 任何浮层/弹窗开合均须登记进 `overlayRegistry.ts`，保证 `Escape` 逐层关闭最顶层。
5. **Solid/NSH 表单响应性约定**：
   - 输入草稿同步统一采用 `lastSynced*` 守门（仅在**外部值真实变化且非编辑态**时回填 `draft`），防止失焦/提交时 `effect` 把非法草稿覆写回旧值。
