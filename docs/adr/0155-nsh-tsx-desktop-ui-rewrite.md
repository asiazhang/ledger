# ADR-0155: 桌面端 UI 立项以 NSH TSX 并行重写（`nshm` 进程内后端 + 精炼原生桌面风）

- 状态：部分替代（2026-12-27：并行过渡与切换条件由 [ADR-0157](0157-retire-tauri-full-migration.md) 替代，拍板全量退役 Tauri 并以 NSH 为唯一桌面发布轨；2026-12-31 同步：仓根布局已由 `apps/nsh-ui/` 迁至仓根 `nsh.json` + `app/` + `ext/`，Android 发布轨亦已切至 NSH `nsh-release` arm64 单 ABI，见 ADR-0157；其余 `nshm` 进程内后端、零内部 HTTP API 与工程纪律决策继续有效）
- 日期：2026-12-26
- 关联：ADR-0044（失效信号推送）、ADR-0050（错误本地化契约）、ADR-0112（后端分层约束）、ADR-0124（桌面端自动更新，部分被 ADR-0157 替代）、ADR-0125（异步运行时与锁预算）、ADR-0145（注释禁令）、ADR-0147（本地 HTTP API 威胁模型）、ADR-0157（全量退役 Tauri 与四端 NSH 发布轨，承接原 ADR-0074 红线）；父 spec #2643；移动端 #2696 / #2699 / #2729；前期验证 #2637（PR #2639）、#2638（PR #2640）、#2641（PR #2642）

## 背景

当前桌面端基于 Tauri 2 + Vue 3 + Naive UI，长期受制于 Linux WebKitGTK / DMA-BUF 渲染与兼容性问题。2026-12-26 前已完成三轮基于 `nsh 0.11.0` 的隔离实证（未设任何 DMA-BUF 规避变量）：

- **控件与皮肤（#2637）**：四型统一日期/期间选择器 `UnifiedPeriodPicker`、拼音 `Combobox`、整数分 `MoneyInput`、叠层弹层与 Overlay Suppression 均达功能平价并获维护者真机验收。
- **大数据列表与表单（#2638）**：双轴虚拟化 `DataTable` + 交易编辑弹窗实连 50 万笔 `ledger-perf.db`，单页 100 笔（~70 KB JSON）解析仅 `0.8–1.2 ms`、渲染 `1–2 ms`、`VmRSS` 稳定在 `203–211 MB`。（注：该立桩以本地 HTTP API 充当临时数据源仅用于验证渲染与解析开销，正式架构不经由内部 HTTP API。）
- **数据可视化（#2641）**：`nsh/base/plot` 覆盖现有全部 8 个 Chart.js 组件（含多系列折线、双轴 `y2Scale`、柔光渐变柱、柱尾标签、下钻与隐私掩码），7 张真实 GTK4 截图验收通过，无 `hard gap`。

同时，NSH 仍为 `0.x` 版本且 `nsh/base` 是无样式行为层，无法与原组件库逐像素一致；若以像素平价立项必将失败。另一方面，仓库本地 HTTP API（`api_server`，ADR-0147）的威胁模型与启动期内存令牌面向**外部 AI 会话通道**，不应被复用为桌面 UI 的内部协议。基于上述事实，正式立项启动桌面端 NSH TSX 重写，并按 NSH 最佳实践收口为单一 `nshm` Rust 进程内后端。

## 决策

1. **同仓并行演进**：在仓库内新建并行目录 `apps/nsh-ui/`，复用现有 Rust 后端核心与无 DOM 依赖共享逻辑包；全量视图达标并完成终验切换前，维持 `src/` Vue 3 + Tauri 2 生产主线，不冻结缺陷修复与必要演进。
2. **NSH 最佳实践后端接缝（`mixed` 模板 + 单一 `nshm` Rust 后端模块，内部零 HTTP API）**：
   - 采用 `nsh init --template mixed` 结构：TSX UI 运行于 QuickJS，后端以本地 `nshm` crate（`apps/nsh-ui/ext/<name>-native/`，经 `nsh.json` `"dependencies"` 路径引入）实现。
   - 全部桌面 UI 内部读写、查询、报表、投资、SQLCipher 主口令与加密解锁、多账本切换/引导层、文件级备份/恢复与同步控制，统一经 `#[native_module]` `async fn` **进程内直调**现有 `backend/crates/*` 域 crate；耗时/阻塞 I/O 与 SQLite 操作放后台线程，严禁阻塞 UI 主线程；持久化数据目录统一走 `nsh_core::data_dir()`（禁放 `cache_dir()`）；类型声明依赖 `nsh check` 自动生成至 `.nsh/types`。
   - **禁止桌面 UI 内部调用本地 HTTP API（`api_server`）**，且 `apps/nsh-ui/nsh.json` 不授予回环 `capabilities.network` 权限。
   - `api_server` 仅保留给应用内本地 CLI Agent 会话（外部手动接入已于 2026-12-30 退役），继续由 Rust 后端在桌面端托管并复用同一份 `EncryptionGate`、`BootFailureGate` 与连接槽位，维持 ADR-0147 会话临时令牌与 Host/Origin 校验。
   - 系统托盘、文件对话框、通知、全局快捷键、窗口状态与自动更新等 OS 壳能力走 `nsh/desktop`。
   - **共享核心解耦**（已由 ADR-0156/0157 完成，Tauri 已退役）：原含 `tauri` 运行时依赖的 4 个 crate（`ledger-infra`、`ledger-backup`、`ledger-market-sync`、`ledger-sync-engine`）及启动引导、钩子接线、读写入口仪式与锁定/启动失败门编排已全部收口至壳无关 `ledger-app-core`。
3. **验收口径（判据 B）与视觉规范**：以「功能平价 + 精炼原生桌面观感」为唯一验收标准，不硬仿旧组件库默认皮。统一沿用 `theme.json`、`32px` 紧凑控件、表面明暗层级、`m/q/y` 与 `[/]` 快捷键规范以及 `overlayRegistry` 抑制纪律。
4. **平台节奏与非目标**：
   - 桌面端 **Linux（Wayland / GTK4）优先验收**，同步保持 macOS / Windows 兼容性抽检。
   - **移动端迁移（立项时非目标，现已切轨）**：#2643 立项时不涵盖移动端；后续由 #2696 / #2699 推进并落地，Android 发布轨现已切至 NSH `nsh-release` arm64 单 ABI（见 [ADR-0157](0157-retire-tauri-full-migration.md) 决策 5）。
   - **不改账本契约**：迁移期间不改变 schema、迁移文件、金额整数分口径与已发布 AI API 契约。
5. **工程纪律与升级预算**：
   - 纳入仓库门禁（`check-comment-gate`、`oxfmt`/`oxlint`、`check-docs.sh`）并严格执行 ADR-0145 注释零容忍禁令。
   - 固化已验证踩坑与 NSH 规范：`nsh-core` 版本与 CLI 严格对齐、最小能力授权（不授回环 `capabilities.network`）、输入草稿 `lastSynced*` 守门、`PlotAxis.format`/`Bar.label` 闭包外读取信号、响应式 `() => colorScheme() === "dark"`、`keymap.bind` 小写键名（`"escape"`）及 `fixed` 浮层定位。
   - 按 NSH `0.x` 演进节奏，预留每次 minor 升级约 `0.5–1` 人日维护预算。

## 备选与否决

- **以像素平价（判据 A）推进重写**：Linux GTK4 原生渲染与无样式 `nsh/base` 决定了无法开箱与 Naive UI 逐像素一致，硬仿成本极高，否决。
- **混合接缝（内部常规 CRUD 走本地 HTTP API + 少数边界走窄 `nshm` 桥）**：会将面向外部 AI 会话通道的 Bearer 令牌与回环攻击面（ADR-0147）耦合进 UI 内部协议，且同时维护 HTTP 与 `nshm` 两套业务协议、重复处理锁门与错误映射，违背 NSH `mixed` 最佳实践，否决。
- **完全纯 HTTP API、零 `nshm`**：不仅与上述问题相同，还迫使加密主口令/解锁、文件级备份恢复与多账本引导层等高敏本地边界扩入 HTTP 面，否决。
- **原地冻结 Vue 主线或另建独立仓库**：冻结会阻断生产缺陷修复，独立仓库增加契约与后端同步成本，否决。
- **沿用存档分支 `archive/nsh-20261121` 的 Rust rsx 模式**：TSX（`nsh 0.11.0+`）已补齐组件与主题机制且开发效率更高，不重启已冻结的 Rust 界面分支，否决。

## 后果

- 正面：可根治 WebKitGTK / DMA-BUF 顽疾并获得原生性能与渲染一致性；内部通信单一路径、零回环 HTTP 面、自动生成 TS 类型且与外部 AI API 职责彻底解耦；并行目录隔离切换风险，随时可停损回退。
- 代价：预计基础迁移工时约 `5–7` 人周（基座 `5–8` 人日 + 图表 `3.5–4.5` 人日 + 全量业务页 `4–6` 人周），另计 4 个含 `tauri` 运行时依赖 crate 与壳编排解耦及 `nshm` 接线成本，并承担短期双端维护与 NSH `0.x` 升级税。
- 退出与切换条件：已完成切换并由 [ADR-0157](0157-retire-tauri-full-migration.md) 落实全量退役 Tauri（`src/` Vue 3 前端、`src-tauri/` 壳均已移除，NSH 工程已迁至仓根 `nsh.json` + `app/` + `ext/`）；原 ADR-0074（Tauri Android 发布）已移入 tombstone，其 keystore 红线与现行 NSH Android 发布轨结论均收口于 ADR-0157。
