# NSH（TSX 路线）替代 Tauri 可行性评估——能否达成 Vue + Naive UI 同等效果

- 评估日期：2026-12-23（Asia/Shanghai）
- 性质：研究评估，不改代码、不改 ADR。触发问题：NSH 能否替代 Tauri；作者主张「优先用 TSX 写界面」，TSX 能否达成与 Vue + Naive UI 相同的效果。
- 证据标注：
  - **【本仓·实测】** 当前 `main` 与存档 tag `archive/nsh-20261121` 的代码与 ADR（`git show` 核验）。
  - **【一手】** nsh.dev 官方文档与 longbridge/nsh 仓库（2026-12-23 时点，框架 v0.11.0）。
- 对照基线：当前产品形态 Tauri 2 + Vue 3 + naive-ui 2.45（`package.json`），前端约 14.6 万行（`src/` + `packages/` 的 .vue/.ts）。

## 0. 结论摘要

1. **技术上能替代，但「效果」分两层，结论相反**：
   - 功能与交互体验层（表单、表格、弹层、滚动、主题、IME、快捷键）：TSX 路线**能复刻**，且原生输入法/滚动/无障碍上限不输 Web；
   - 视觉像素层（与 Naive UI 控件逐像素同观感）：**不能开箱达成**——原生端没有 DOM，`nsh/base` 是无样式行为层（相当于 Radix，不是 Naive），皮肤层（look）必须自建；Linux 上控件是 GTK4 原生形态，与 Web 控件必然长得不一样。
2. **上次试验不理想的原因，TSX 只能解决一半**（见 §1）：上次走的是被明确选定的 Rust 模式、且当时框架缺日期选择器/下拉、视觉系统无主权。此后框架到 0.11、`nsh/base` 补齐组件、主题令牌机制成熟，TSX 写法对 Vue 开发者也更顺手；但「皮肤要自建、控件原生化」是 NSH 的底层模型，换 TSX 不改变。
3. **TSX 新增的代价**：UI 逻辑跑在 QuickJS，无法像上次 Rust 模式那样直调域 crate——需经 nshm 暴露 Rust 模块或走已有的 HTTP API，这一条正是上次 ADR-0145 否决 TSX 的理由，至今仍成立，只是从「否决项」降为「需设计的接缝」。
4. **建议**：不直接立项全量迁移；先做限时立桩（§6）：用最难的交易列表 + 交易编辑表单两面验证视觉差距与工时，再按判据裁决。若验收标准是「与 Naive 逐像素一致」，直接判定不通过、不必立桩；若标准是「功能平价 + 原生观感可接受 + 绕开 WebKitGTK 硬伤」，值得立桩。

## 1. 本仓上次试验考古【本仓·实测】

存档点：tag `archive/nsh-20261121`（tip `b146ea54`），该分支未合并入 `main`，`main` 此后继续演进 Vue 栈至今（v0.12.0）。

上次的实际路线（ADR-0145 终局态，tag 内 `docs/adr/0145-native-shell-frontend-replacement.md`）：

- **Rust 模式**（无 QuickJS VM），UI 以 Rust rsx 视图重写，`src-app/` 约 572 个 .rs、8.7 万行；逐视图迁移 26/26、功能平价收口、布局对齐收口（ADR-0148 曾据此退役 Web 参照前端）——即工程上做成了，但用户体感判为「不理想」后该分支冻结为存档，`main` 未切轨。
- **保真口径当时就已降格**：ADR-0145 决策 3 定为「布局靠拢 Web 版、控件形态 GTK 原生、交互语义不变」——逐像素一致从未是验收标准，这是体感落差的结构性来源之一。
- **视觉四病灶**（ADR-0147）：字号裸调 643 处 13 种取值、无 `nsh.json` 导致主题落在出厂默认 shadcn `neutral`、控件尺寸无规格、圆角间距随意——皮肤层缺位被量化确认后才补主题令牌表 + `DESIGN.md` 规约。
- **组件缺件自研**：NSH 当时缺日期选择器与下拉选择，本仓自写 `date_select.rs`、`combo_select.rs`、`select.rs`、`pinyin_select.rs`、`modal.rs`、`popconfirm.rs`、`overlay.rs` 等整套封装（对应 Web 侧 `App*` 封装族）。
- **TSX 被显式否决**：ADR-0145 否决方案原文——「NSH TSX 模式渐进迁移（QuickJS + 热更新）：换了壳却保留 JS 运行时税，UI 逻辑无法直调域 crate，否决。」

与今日 TSX 路线对比，上次的三个痛点中两个已变化、一个未变：

| 痛点 | 上次（0.6.1 知识基线） | 现在（0.11.0） |
|---|---|---|
| 组件缺件（日期/下拉/表格） | 缺，自研整套 | `nsh/base` 已含 DatePicker/Calendar、Select/Combobox、双轴虚拟化 DataTable、虚拟化 Tree、Toast/Menu/Dialog 族【一手】 |
| 皮肤层 | 无主权（neutral 默认） | 主题令牌（shadcn cssVars，亮暗双态）+ Tailwind 类机制原生可用【一手】 |
| 控件原生观感 ≠ Web 观感 | GTK 原生 | **未变**——TSX 同样渲染到原生视图（Linux GTK4），这是模型决定的【一手】 |

## 2. NSH 是什么：没有 DOM 的原生渲染【一手】

- 各平台用系统原生视图与文本系统：Linux GTK4 + Pango、macOS AppKit/CoreText、Windows Win32/Direct2D/DirectWrite；只有 Web 目标用 HTML 元素（且布局仍由 Rust 引擎计算、投影为绝对定位元素，浏览器不参与布局）。来源：https://nsh.dev/docs/ 、https://nsh.dev/docs/web/
- TSX 元素是原生视图镜像：`<View>`/`<Text>`/`<Image>`/`<Scroll>`/`<Input>`/`<List>`/`<Canvas>`/`<WebView>`。硬约束：小写标签是构建错误、裸字符串放进 `<View>` 不显示（文本必须进 `<Text>`）、JSX 直调渲染器无虚拟 DOM。来源：https://nsh.dev/docs/jsx-and-components/
- 运行时：TS 代码跑 QuickJS，反应式图/布局（Taffy flex/grid/block）/渲染在 Rust 引擎；组件函数只运行一次，信号做细粒度更新（Solid 模型）。来源：https://nsh.dev/docs/reactivity/
- 官方对比 Tauri 的迁移章节明说代价：现有 Web UI 用 NSH 元素重写、「DOM 代码与依赖浏览器的 npm 组件库不能沿用」。来源：https://nsh.dev/docs/comparison/
- 「优先 TSX」语境：`nsh init` 默认模板即 TSX 模式，Rust 是通过 nshm 引入的重活扩展点；纯 TSX 应用不需要 Rust 工具链。来源：https://nsh.dev/docs/getting-started/ 、https://nsh.dev/docs/cli/

**对本仓的直接含义**：Vue + Naive UI 的代码、vanilla-extract 样式、Chart.js 全部不能沿用（DOM 依赖）；`packages/*` 中纯逻辑包（money、i18n 数据、api 客户端）中无 DOM 依赖的 browser-build 部分可能复用。唯一的 DOM 逃生舱是 `<WebView>` 内嵌旧页面——那等于在 NSH 里供养一个 Tauri 式页面，失去原生收益。来源：https://nsh.dev/docs/project-structure/ 、https://nsh.dev/docs/web-view-and-video.md

## 3. 样式与主题：词汇像 CSS/Tailwind，机制不是 CSS【一手】

- 写法只有两种：`style` 对象（camelCase、pt 单位）与 Tailwind 4 工具类字符串（在 Rust 核心解析成样式规则，原生端不生成 CSS）。来源：https://nsh.dev/docs/styling/ 、https://nsh.dev/docs/tailwind.md
- 能力面贴近 CSS：阴影/渐变/filter/transform/zIndex/transition（含 spring）、`hover/active/focus/disabled/selected/dark:` 等变体、响应式断点与容器查询。明确不支持：`::before/::after` 伪元素、`peer-*` 变体、任意属性选择器。
- **没有外部 stylesheet**：主题入口是 `nsh.json` 的令牌 JSON（shadcn 语义名 light/dark 双值，如 `bg-primary`、`rounded-(--radius)`），运行时可 `setTheme`/`token()` 换肤。
- 弹层机制完备：`<Overlay>` 不被父级裁剪（点外/Esc 关、后挂载者在上），`Dialog/Sheet/Popover/Menu/Tooltip` 建在其上；滚动为原生 `<Scroll>` + 可自绘 `<Scrollbar>`。

映射到本仓：`packages/theme` 的令牌体系可平移为主题 JSON（ADR-0147 在 Rust 模式下已验证此路）；但 vanilla-extract 的 `.css.ts` 文件、CSS 变量套路、伪元素装饰在 TSX 侧无对应物，需改写。

## 4. 组件生态：行为层齐全，皮肤与业务件自建【一手】

NSH 三层结构：Primitives（原生视图）→ `nsh/base`（**无样式**行为层：控件状态/焦点/键盘/无障碍）→ Component library（「your app's, or the community's」——官方明说第三层由应用/社区自建）。来源：https://nsh.dev/docs/architecture.md 、https://nsh.dev/modules/nsh-base/

- `nsh/base` 清单已覆盖桌面业务主流：Button、Checkbox/Radio/Switch、Select/Combobox、Calendar/TimeField/DatePicker、NumberInput、Tabs、Pagination、Tree（虚拟化）、DataTable（双轴虚拟化、列宽拖拽/移动/固定、`onSortChange` 回报应用排序）、Dialog/AlertDialog/Popover/ContextMenu/Toast、Plot 图表原语等。但每个组件都无外观——触发器、行、轨道、拇指、弹层表面全由应用用 `class`/`style` 逐个零件搭。
- 官方自己的成型外观是仓库内部示例 `examples/nsh-gallery-ui/`（20+ 个 look 文件，README 明说不作为发布的组件库）。这是官方生态的直接证据：要达到 Naive 级开箱外观，需自建同量级样式层。来源：https://github.com/longbridge/nsh/blob/main/examples/nsh-gallery-ui/README.md
- 无现成件、必须自建的业务层：表单校验引擎（官方示例 `Form.tsx` 是手写 Field 组件：label/错误态/prefix-suffix/摇晃动画）、表格的远程排序分页与单元格渲染、`v-model` 风格双向绑定、Chart.js 图表（用 Plot 原语或 Canvas 自绘）。

本仓当前 Naive 用量（`rg` 实测）：NDataTable 31、NForm/NFormItem 约 258、NInput/NInputNumber 约 129、NCard 91、NTabs 26、NEmpty/NSpin/NSkeleton 约 75、连同自研 `App*` 封装族——这批「行为 + 皮肤 + 业务件」三件套在 NSH 侧需拆成 base 行为件 + 自建 look + 自建业务胶水三部分重写。

## 5. 与 Tauri 的能力与成熟度【一手】

| 维度 | NSH【一手】 | Tauri（现状） |
|---|---|---|
| 桌面能力 | 多窗口共享同一引擎状态、托盘、通知、原生文件对话框、全局快捷键（Linux 走 portal）、`nsh package` 打包（mac 签名/Windows 安装器/Linux AppImage·Flatpak·deb·rpm）、内置签名更新器 | 插件生态成熟 equivalents 齐全 |
| Linux 短板 | AppImage 仍依赖系统 GTK 4.14+；窗口应用菜单在 Linux 尚未显示 | WebKitGTK 依赖与 DMA-BUF 硬伤（本仓 #2010/#2012 的迁移动机，ADR-0145 硬伤清单） |
| 签名 | Windows exe 不自动签名（自备 signtool）；mac 公证需 Apple 工具补步 | 类似 |
| 调用域代码 | TSX 经 nshm 调 Rust 模块（类型由 Rust 签名生成），或标准模块（仅 11 个、非 Node 兼容层） | JS↔Rust IPC 命令序列化 |
| 成熟度 | v0.11.0（2026-12-23），仍 0.x 连续 breaking，Apache-2.0，单公司（Longbridge）主导；性能数字为厂商自测 | Tauri 2.x 成熟稳定 |

来源：https://nsh.dev/modules/nsh-desktop/ 、https://nsh.dev/docs/packaging/ 、https://nsh.dev/docs/app-updates.md 、https://github.com/longbridge/nsh/releases/tag/v0.11.0

## 6. 编程模型差异（Vue 迁移的真实摩擦点）【一手】

NSH 自称 Solid 模型而非 Vue/React 模型（https://nsh.dev/docs/reactivity/）：

- 组件只运行一次；组件体内读一次信号不会更新（`const n = count()` 永远是初始值），props 解构同理——官方文档单列「常见错误」。
- 对象/数组按 `===` 比较，就地 mutate 不通知（`todos().push(x)` 是官方反例），必须 set 新引用——与 Vue 深响应式直觉相反，是最易误判的一条。
- `v-if/v-for` → `<If>`/`<Each>`；`computed/watch` → `computed/effect/resource`（await 后不追踪、反对 effect 同步另一信号）；无生命周期钩子，用 `effect`+`cleanup`；模板 ref → 元素专属 Ref 的命令式 API（`focus/scrollTo/measure`）；`v-model` 需手工 `value`+`onChange`。
- 事件是元素级的 `onPress/onChange/onKeyPress/onLayout` 等，非 DOM 事件冒泡模型。

## 7. 立桩建议（若决定验证）

判据前置（二选一，先裁决再立桩）：

- **判据 A（像素平价）**：以 Naive 截图为金标准逐像素对齐。预测结论：必然不通过（Linux GTK 原生控件 + 无样式 base 层），不必立桩，直接维持 Tauri。
- **判据 B（功能平价 + 原生观感）**：布局骨架对齐、`App*` 交互语义平价（快捷键/弹层关闭/Overlay Suppression/IME），控件观感接受原生化。按此判据立桩：

立桩范围（两面最难场景，限时、独立于主仓演进）：

1. 交易列表页：DataTable 虚拟化（100 行/页翻页、周期步进快捷键、行右键菜单、中文 IME 搜索框）——复刻上次立桩靶标（#2015），同库同判据与 WebKitGTK 硬伤清单对表；
2. 交易编辑表单弹窗：表单校验错误态、金额输入、DatePicker、分类树选择/拼音可搜 Combobox、弹层叠加与主题切换。

立桩须回答的接缝问题（TSX 路线新增）：

3. 域代码调用方式：nshm 暴露域 crate 入口 vs 已有 HTTP API 直连，测延迟与序列化税；
4. 皮肤层工时：以 `nsh-gallery-ui` 为量级参照，估算本仓 `App*` 封装族（约十件）的 look 重建工时；
5. 0.x 升级税：按 0.6→0.11 的 breaking 节奏计入年度维护预算。

## 8. 原型实测（2026-12-24，NSH 0.11.0，`prototypes/nsh-tsx-ui-prototype/`）

已有 TSX 原型（`App.tsx` 510 行，原 `App.test.tsx` 仍是模板 Tap 计数器、与原型脱节）覆盖「PensionView 已配置态骨架 + PensionSetup 第 1 步片段 + AppDatePicker 用法」。本次以 `nsh/test` 无头驱动补写真实交互测试（现 3/3 通过、`nsh check` 无类型错误），并逐项对表 Vue 原版（`PensionView.vue` 331 行、`PensionResultVisuals.vue` 892 行、`PensionAlertsStrip.vue` 220 行、`PensionSetupView.vue` 两处 month 用法、`AppDatePicker.vue` 全仓用量）。

### 8.1 实测逮到的原型 bug（均为原型写法错误，非框架缺陷；已修）

1. **月选择器改不了年份**：`cur()` 有值时读值年份、盖过 `year` 信号，点 ‹/› 年份不动。修法：打开弹层时把展示年份同步为值年份、月份格 `onPress` 内现算年月（格子在打开时生成，外层闭包值会过期）。
2. **主题按钮永不翻转**：`dark` 信号从未 `set`，每次点击都 `setColorScheme("dark")`。修法：点击时同步翻转信号再设色方案。
3. 外部快捷芯片在日历弹层开着时改值、弹层不关（测试中表现为遮挡后续点击）——芯片应置于弹层外或关弹层，属原型交互编排问题。

### 8.2 养老静态视图：骨架满足，「同等效果」不满足

| Vue 原版要素 | TSX 原型 |
|---|---|
| 已配置态：提示条、KPI、里程碑、对比条、拆分条、覆盖标尺 | ✅ 假数渲染、条宽百分比、主题令牌双态、深浅切换实测通过 |
| KPI 四卡（含未配置时 CTA、tier 标签、PV 副值条件分支） | ⚠️ 三卡简化，无 null 分支/标签/CTA |
| 拆分条逐腿行（金额+现值+占比）、对比条后退休行堆叠分段 | ⚠️ 图例合并一行；且第三腿误标「过渡性」（Vue 第三腿是个人储蓄占比） |
| 覆盖标尺双标记（基本/总覆盖两徽标）+ 双行指标 | ⚠️ 单标记 82% |
| 缺口卡（盈余/缺口告警 + 去建目标 CTA 条件） | ⚠️ 里程碑卡里一个不可点的 Tag |
| 详情折叠面板（6~9 行指标 + InfoTip） | ❌ 无 |
| AlertsStrip 六类条件告警 + 跳步修复按钮 | ❌ 只一条写死提示 |
| 空态引导 / 加载 / 错误重试 / estimateError / 移动档布局 / 双语 i18n / 免责声明 | ❌ 均无（纯界面原型边界内可接受，但不能据此判「同等效果」） |
| MethodologyModal 三节内容 | 机制 ✅（Dialog 开关/Esc 实测），内容为占位两行 |

结论：**布局骨架与静态条形可视化在 TSX 下成立**（手写条/标尺/卡片与 Vue 同量级代码）；Vue 的条件分支密度（同一卡片 ¥/未设置/标签/CTA 三态）全靠应用层重写，工作量在业务胶水而非渲染原语。

### 8.3 日期控件：`type=date` 满足 `AppDatePicker` 场景；`type=month` 需自研且已证可做

全仓 `AppDatePicker` 用量只有 `date`（timestamp 或 `yyyy-MM-dd` formatted）与 `month`（仅养老两处 `yyyy-MM`）两型，另有 `clearable`、`disabled`、`is-date-disabled`（QuickTimeRange/ManualPrice）与外置 `DateQuickChips`。

| 场景要素 | TSX 对应 | 实测 |
|---|---|---|
| 日期弹层、星期/月份表头本地化、Esc 关 | `nsh/base DatePicker` + `renderItem` | ✅ 开弹层见「12月 2026」与周头，Esc 关，点选 15 日值变 `2026-12-15` |
| `clearable` | `cleanable`（× 钮 + Delete/Backspace） | ✅ 类型在库；原型未加 `clearButton` 样式 |
| 快捷芯片（今天/昨天/本月1日） | 弹层内 `presets` + 外置芯片 | ✅ 外置芯片改值实测；弹层内仅配「今天」，昨天/本月1日靠外置件 |
| `is-date-disabled` | `disabledMatcher`（before/after/区间/函数） | 类型具备，原型未演示 |
| `type=month`（`yyyy-MM`、clearable、error status） | 框架只有按日 DatePicker；手写 Popover 月格 | ⚠️ 可做：开/选月/跨年选月/清除/提交后错误态实测通过；但有两处结构性缺口（见下） |
| 手打输入（Naive 触发器内文本框可键入 `yyyy-MM-dd`/`yyyy-MM` 并解析） | DatePicker 触发器由应用自绘 `View/Text`，无输入框；月格同理 | ❌ 键入路径不存在，只能点选 |
| 月选择器键盘操作（方向键/年月导航/焦点环） | 手写 Popover 无 | ❌ 只有鼠标点选；日期选择器本体键盘由框架管 |
| Overlay Suppression 注册（开弹层时抑制全局快捷键） | `onOpenChange` 自行接登记表 | 未验（原型无全局快捷键）；框架弹层本身接管键盘，属应用胶水 |
| `v-model:value` 毫秒时间戳 | ISO 字符串值 | 接缝需 ms↔ISO 换算（`formatted-value` 用法已是字符串、天然对齐） |

### 8.4 本节判据

- 养老静态视图：**判据 B（功能平价 + 原生观感）下骨架通过、细节未完工；判据 A（像素平价）下不通过**——与 §0 预判一致。视觉像素本机未能取证（无 Xvfb/`$DISPLAY`，GTK 截图不可得；TUI 截图在 110 列被裁剪，不具代表性），布局存活仅由无头文本/点击测试证实。
- 日期：`date` 型可直接以 `nsh/base DatePicker` 承担 `AppDatePicker` 大多数场景；`month` 型必须自建（与上次 Rust 模式自研 `date_select.rs` 同位），手写版核心交互可过，但手打输入与键盘导航是与 Naive 的真实差距，需在立桩时决定是否补齐（触发器加 `Input` 自解析）。

## 9. 主要来源

- 本仓：tag `archive/nsh-20261121` 内 ADR-0145 / ADR-0147 / ADR-0148、`docs/research/nsh-stake-acceptance-checklist.md`、`docs/research/nsh-testing-capabilities.md`、`docs/research/spotish-ui-design-study.md`；当前 `main` 的 `package.json` 与 Naive 用量统计。
- 官方：https://nsh.dev/docs/ （Introduction、JSX and components、Reactivity、Styling、Tailwind、Layout、Scrolling、Forms and keyboard、Project structure、Comparison、Packaging、App Updates、CLI、Web）、https://nsh.dev/modules/nsh-base/ 、https://nsh.dev/modules/nsh-desktop/ 、https://github.com/longbridge/nsh （examples/gallery、examples/nsh-gallery-ui、releases v0.11.0）。
