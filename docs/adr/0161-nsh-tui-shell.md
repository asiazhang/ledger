# ADR-0161: 交互式终端界面（TUI）收口于 `apps/nsh-ui/` 同工程壳层

- 状态：已接受
- 日期：2026-12-30
- 关联：ADR-0088（移动端适配）、ADR-0105（交易写入协议与接缝）、ADR-0125（异步运行时与锁预算）、ADR-0146（养老规划域）、ADR-0155（NSH TSX UI 架构）、ADR-0157（全量退役 Tauri）、ADR-0160（单轴扁平主题）
- 坐标注记（#2764 仓根迁移后）：本文旧坐标 `apps/nsh-ui/` 的现役落点为仓根 `app/`（`nsh.json`、`ext/`、`locales/`、`assets/` 置于仓根）；`src/tui/` → `app/tui/`，`src/state/`、`src/api.ts`、`src/money.ts`、`src/errors.ts` → `app/` 下同名路径，`theme.json` → `app/theme.json`，`ext/ledger-native/` → `/ext/ledger-native/`。决策实质不变。

## 背景

`nsh 0.11.1` 原生支持 `--target tui`（底层基于 `ratatui` 字符网格渲染，`idiom` 为 `"terminal"`，`os()` 为宿主系统），可将 TSX 应用直接运行与打包为终端交互界面。用户希望在命令行中获得一个精简、键盘优先的 Ledger 使用入口，覆盖核心日常记账与养老规划。

同时存在几项已核实的约束：

- `apps/nsh-ui/` 采用 `nsh init --template mixed` 结构，`ext/ledger-native/` 进程内直调 `ledger-app-core`，且 `CONTEXT-MAP.md` 约定前端源码统一收口在 `apps/nsh-ui/`。
- NSH TUI 的内置诊断快捷键占用 `Ctrl+H` 前缀（`C-h p` 切换性能栏、`C-h e` 切换日志面板），与现有 `PRIVACY_TOGGLE_ALT_SHORTCUT`（`ctrl+h`）直接冲突。
- 现有 `responsive.ts` 以 `windowSize().width < 840` 判定移动端；在 `80×24` 终端与默认 `8×16` points/cell 下逻辑宽度为 `640`，若不先按终端形态分流会误入 `MobileShell`。
- `LedgerRuntime.bootstrap` 与 `bootstrapAndProbe` 已支持 `{ startApiServer: false }`；`PensionView` 与 `PensionAlertsStrip` 不依赖 `nsh/base/plot`，适合纯字符网格呈现。
- `scripts/check-frontend-structure.ts` 要求 `apps/nsh-ui/src/` 下的新目录使用 kebab-case（如 `src/tui/`）。

## 决策

1. **交互形态与统一术语（TUI）**：
   - 首期仅交付基于 `nsh --target tui`（`ratatui`）的**交互式终端界面（统一称 TUI）**，不包含 `ledger tx add` 这类非交互参数式 CLI 子命令。
2. **同工程增设 `TuiShell`（复用单一核心来源）**：
   - 在现有 `apps/nsh-ui/` 内新建 `src/tui/` 与 `TuiShell`，直接复用 `ext/ledger-native/`、`src/state/`、`src/api.ts`、`src/money.ts`、`locales/`（`nsh/i18n`）、`src/errors.ts` 与 `theme.json`，不另建平行目录 `apps/nsh-tui/`。
   - 入口分流时**先判 `platform.idiom === "terminal"`** 进入 `TuiShell`，再走桌面/移动断点判断，并绕开 `nsh/desktop`（`Window`、`Application`、`FileDialog`、`Menu`）。
3. **数据共享与运行时边界**：
   - TUI 默认直连现有桌面端同一数据目录（`nsh_core::data_dir()` 对应的 `ledger.db` 与 `data_location.json`），不另建隔离库。
   - 终端模式下调用 `bootstrapAndProbe({ startApiServer: false })`，默认不启动 `api_server`，避免无谓端口占用与会话令牌暴露。
   - 与桌面端并存时暂不引入额外锁文件，沿用 SQLite 既有 5s `busy_timeout` 与 `ledger:changed` 失效推送；`nsh.json` 中 `"singleInstance": true` 在 `--target tui` 下是否真与桌面端互斥，待安装 `tui` runtime 后以真机实测为准再决定是否拆离配置。
   - 依赖系统文件选择器的低频能力（如解锁页从备份恢复、导出路径选择）在 TUI 首期不自造终端文件浏览器，仅提供掩码主口令解锁/重试/退出并提示低频恢复操作回桌面端完成。
4. **首期简化功能范围与读写边界**：
   - **启动门控与多账本**：主口令解锁（EncryptionGate）、启动失败提示、切换已有账本（不含新建/删除账本或迁移数据目录）。
   - **精简总览（只读）**：净资产、本期收支/结余、账户余额速览；纯文本/数字呈现，不引入 `nsh/base/plot` 图表。
   - **交易流水（增/删/改）**：浏览、关键字搜索、基础筛选，以及单腿 `expense` / `income` / `transfer` 快速新增、编辑与删除（删除前统一二次确认，严守整数分口径与既有交易写入接缝）。列表中遇到资金拆账（`fundings`）、商品明细（`purchases`）、退款（`refund`）、投资交易或带业务来源引用的交易时，**允许完整查看详情，禁止 TUI 简化表单直接编辑**，提示回桌面端修改以守住多腿与溯源不变量。
   - **账户（只读）**：账户列表、余额与归档状态。
   - **预算（只读）**：当期进度概览。
   - **养老规划（完整试算 + 字段保真编辑保存）**：完整展示试算结果、覆盖率刻度、养老缺口、风险提示与方法说明；编辑表单复用 `pensionHelpers.ts`（含「未完成配置」本地草稿、`profileToInput` 与校验常量）及 `cityAvgWages.ts` 参保城市社平快填、灵活就业续交选项，**字段完整保真**以防止在终端保存时静默丢失桌面端已配置参数（显式保存照常写入多端同步 OpLog）。关联储蓄目标仅支持多选绑定既有 `active` 目标；缺口处仅提示文本，暂不提供新建储蓄目标跳转。
   - **参考数据与基础设置**：分类/商户在记账时选用并提供只读简表；隐私掩码、切换账本、退出。
   - **首期暂缓**：报表复杂图表与 Sankey、投资持仓与行情、跨账本汇总、定时计划/分期/转账模板、贷款、保单/保司、实物资产、物品、AI Agent 工作台、备份管理与复杂设置。
5. **终端布局与键盘优先模型**：
   - 采用**顶栏（账本名 + 隐私掩码标识 + 主导航 Tab）+ 单屏内容区 + 底栏（当前视图快捷键提示 / 状态消息）**的紧凑布局，保证 `80×24` 窄终端完整可用；宽屏（如 `>= 100` 列）仅自动放宽列宽或分栏，不复刻桌面端侧栏。
   - 主视图用数字键 `1`–`6` 直切（总览 / 流水 / 账户 / 预算 / 养老 / 切换与设置）；纯键盘可完备操作、鼠标点击辅助。
   - 沿用既有语义键位（`/` 搜索、`m/q/y` 或 `,/.` 期间切换、`[`/`]` 翻页、`Esc` 返回/关弹层），并在 TUI 模式下**明确避让 `Ctrl+H`**，避免与 NSH TUI 内置 `C-h p` / `C-h e` 冲突。
6. **文档落盘边界**：
   - 严守 `CONTEXT-MAP.md`「四不进」约束：TUI 壳层属工程实现与交互决策，不向领域词汇表写入工程实现词。

## 备选与否决

- **同步建设非交互 CLI 子命令体系**：与 `nsh --target tui` 交互体验分属两套协议与参数设计，首期聚焦单一入口，否决。
- **新建平行工程 `apps/nsh-tui/`**：需复制或拆分 `ledger-native`、前端状态、金额口径与守门配置，违背同仓前端收口 `apps/nsh-ui/` 约定，否决。
- **直接复用桌面端全部视图仅做窄屏响应式降级**：依赖大量 `nsh/base/plot` 图表与复杂弹窗/桌面 API，在 `80×24` 字符网格体验差且维护成本高，否决。
- **TUI 交易简化表单允许覆盖复杂交易，或养老表单删减字段**：会分别破坏交易多腿/溯源不变量及单例 `PensionProfile` 的同步保真性，否决。
- **TUI 默认启动 `api_server`**：首期不含 AI 工作台，无谓增加端口竞争与本地会话令牌暴露面，否决。
- **在 TUI 中自造终端文件浏览器**：解锁恢复与路径导出属低频操作，引入终端文件浏览实现复杂度高，首期直接提示回桌面端完成，否决。
- **在未安装 `tui` runtime 前预先改写 `singleInstance` 或增加自建锁文件**：是否真与桌面端互斥属待验证运行时事实，先保持零猜测变更，待实测后决策。

## 后果

- 正面：最小改动复用全量 Rust 后端与前端单一来源（金额、错误、i18n、主题、同步）；终端与桌面无缝共享账本数据；核心记账与养老规划均可在纯键盘终端高效闭环，且避免破坏复杂交易与养老同步字段。
- 代价：需维护一套精简的终端视图层（`src/tui/`）及独立避让 `Ctrl+H` 的终端键位；暂不覆盖复杂域与文件级操作；实施与验收前需先安装 `nsh` `tui` runtime 并实测 `singleInstance`、中文宽字符排版与 IME 表现。
