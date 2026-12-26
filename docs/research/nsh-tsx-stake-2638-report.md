# NSH TSX 立桩报告：交易列表虚拟化 + 编辑表单（#2638）

- 日期：2026-12-26（Asia/Shanghai）
- 框架基线：`nsh 0.11.0 (02c8f4f)`，运行环境：Linux Wayland / Hyprland / GTK4（**未设置任何 DMA-BUF 规避环境变量**）
- 原型路径：`prototypes/nsh-tsx-ui-prototype/`（分支 `implement-2638`，基于 `research-nsh-replace-tuari-tsx-ui` / PR #2639，**不改动 `main` 生产 Vue/Tauri 代码与 `src-tauri/`**）
- 数据集：确定性 50 万笔 `ledger-perf.db`（`--seed 42 --transactions 500000 --end-date 2025-12-31`，体积 `583 MB`，含 `494,982` 笔未删除交易、`2025-12` 月份 `8,661` 笔、`132` 个分类、`52` 个账户）
- 验证命令：`nsh check`（0 errors）+ `nsh test`（**16/16 passed**）+ `nsh test --target linux`（实连本地 HTTP API 与 500k 库并完成 GTK4 截图检查）

## 0. 核心结论（判据 B）

**建议：在判据 B（功能平价 + 原生观感可接受）下「通过（Go）」，且接缝继续采用本地 HTTP API，不需要引入 `nshm` Rust 桥。**

重要前提澄清：**UI 不会一次性接收或渲染 50 万行数据**——HTTP API 单页硬上限为 `100` 行（本立桩固定 `100 笔/页`），单页 JSON 载荷约 `70 KB`。因此 JSON 解析与 `DataTable` 渲染开销只与单页行数（100 行）线性相关；50 万笔库影响的只是后端 SQLite 查询耗时。

## 1. 交付范围与验收核对

- **交易列表**（`TransactionsStakeView.tsx`）：
  - 复用 `nsh/base DataTable` 双轴虚拟化，固定 `100 笔/页`，支持分页按钮、`[ / ]` 上下页、`, / .` 上下期（复用 `UnifiedPeriodPicker` 三周期 `月/季/年`）。
  - 行右键菜单（编辑交易 / 查看 ID 与摘要 / 删除交易）以独立 `fixed` 叠层绘制并登记至 `overlayRegistry`，支持 `escape` 与外部点击关闭（关闭时调用 `tableRef.clearMenuTarget()`）。
  - 搜索框接入 `onCompositionChange({ composing, text })` 跟踪中文 IME 组词状态：组词期间抑制裸键快捷键并延后触发 `/api/v1/transactions/search`，提交后再发起请求。
- **交易编辑弹窗**（`controls/TransactionEditModal.tsx`）：
  - 复用 #2637 控件：`Field`、`MoneyInput`（整数分 + `lastSyncedCents` 约定）、`UnifiedPeriodPicker (mode="date")`、`PinyinCombobox`（由 `GET /api/v1/categories` 动态构建）、`SingleSelect`（账户 / 转入账户）。
  - 叠层 `Dialog` 内嵌说明 `Popover`，`escape` 严格逐层关闭最顶层。
  - `PUT /api/v1/transactions/{id}` 失败时在弹窗内联显示码化错误且保留用户草稿；成功则即时同步列表行。
- **测试覆盖**（`TransactionsStake.test.tsx`，5 例新增 + 11 例 #2637 既有 = **16/16 通过**）：
  - 100 行/页加载、`[`/`]` 翻页边界与 `,`/`.` 翻期。
  - 裸键抑制负向断言（搜索框输入 `],`、右键菜单打开、编辑弹窗打开时均不触发翻页/翻期，关闭后恢复）。
  - 右键菜单外部点击关闭与删除刷新。
  - 编辑弹窗叠层 `escape` 序、金额 `12.345` 校验、拼音首字母 `cyms` 筛选回车选中 `餐饮美食`、保存回写列表、模拟 `PUT` 拒绝保留弹窗与错误信息。
  - 中文关键词 `咖啡` 搜索与亮/暗主题切换。

## 2. 性能与资源实测

### 2.1 HTTP API 分层耗时（debug 构建 `perf_api_serve`，Bearer 鉴权，Node `fetch` 基准）

| 场景 | 命中/行数 | HTTP 总耗时（ms） | JSON 解析（ms） | 响应体积 |
|---|---:|---|---:|---:|
| `GET /api/v1/categories` | 132 | `4.31` | `0.17` | `36.9 KB` |
| `GET /api/v1/accounts` | 52 | `3.18` | `0.06` | `18.9 KB` |
| `GET /api/v1/transactions?from=2025-12-01&to=2025-12-31`（连翻 20 页） | 8,661 | min `32.18` / avg `34.89` / p95 `36.41` / max `37.95` | avg `0.20` / p95 `0.32` | `70.6 KB` |
| `GET /api/v1/transactions`（无日期过滤 495k，连翻 20 页） | 494,982 | min `420.79` / avg `431.16` / p95 `459.72` / max `462.03` | avg `0.23` / p95 `0.34` | `70.6 KB` |
| `GET /api/v1/transactions?page=4000`（深偏移） | 494,982 | `528.75` | `0.13` | `70.2 KB` |
| `GET /api/v1/transactions/search?query=咖啡`（限 `2025-12`） | 296 | `61.86` | `0.17` | `71.0 KB` |
| `GET /api/v1/transactions/search?query=咖啡`（全库 5 次） | 18,568 | min `396.70` / avg `405.60` / p95 `415.58` | avg `0.16` / p95 `0.23` | `71.1 KB` |
| `GET /api/v1/transactions/search?query=不存在的关键词xyz` | 0 | `211.27` | — | `125 B` |
| `GET /api/v1/transactions/{id}` | 1 | `2.12` | `0.01` | `705 B` |

注：`PUT /api/v1/transactions/{id}` 未在临时服务上执行（`ledger-perf.db` 的伴生 `sync.db` 缺 `sync_device` 表，不改动 `src-tauri/` 或基准库），已由 `TransactionsStake.test.tsx` 验证成功回写与失败保稿语义。

### 2.2 NSH 实机端到端耗时与 `VmRSS`（GTK4 Linux / QuickJS，实连 500k 本地 HTTP API）

| 指标 | 实测值 | 说明 |
|---|---|---|
| 单月列表 `100 笔/页`（应用内读数） | `HTTP 59.2–118.3 ms` · `JSON 0.8–1.2 ms` · `69.9 KB` · `渲染 1–2 ms` | 体感顺畅无顿挫 |
| 单月搜索 `咖啡`（296 命中，应用内读数） | `HTTP 94.4 ms` · `JSON 0.8 ms` · `69.4 KB` · `渲染 1 ms` | 体感即时 |
| `nsh test --target linux` 连按 20 次 `[`/`]` 墙钟 | min `275 ms` / avg `289.3 ms` / p95 `294 ms` / max `294 ms` | 含测试驱动按键派发与静默等待开销（非纯帧耗） |
| `nsh-linux-host` `VmRSS`（1120×820） | 初始加载 `203.1 MB` → 20 次翻页后 `210.9 MB`（`+7.7 MB`） | 无明显泄漏 |
| `perf_api_serve`（debug）`VmRSS` | 空闲 `19.7 MB` → 翻页/搜索后 `43.9 MB` | 仅作对比 |

### 2.3 HTTP API vs `nshm` 结论

- **维持本地 HTTP API，不建 `nshm` 桥**。
- QuickJS 内解析 100 行（~70 KB）JSON 仅 `0.8–1.1 ms`，`DataTable` 更新仅 `1–2 ms`；即便在未过滤 495k 行的最慢场景（`431 ms`），>99% 耗时也在后端 SQLite 查询（全集 `COUNT(*)` + `summary` 聚合 + `OFFSET`，且本轮为未优化 debug 构建）。换成 `nshm` 最多节省 1–2 ms，无法改善后端查询慢路径。

## 3. 渲染、IME 与实测踩坑

1. **免环境变量 GTK4 渲染**：在 Linux Wayland / Hyprland 下未设 `WEBKIT_DISABLE_DMABUF_RENDERER` 或任何 GTK 规避变量，亮/暗双态列表、搜索、编辑弹窗及叠层说明气泡均正常渲染并完成真实截图审查。
2. **截图审查抓到的布局问题（已修）**：初版 `类型` 列宽度 `72` 在单元格水平内边距下导致两字中文徽章（`支出`/`退款`/`买入`）竖排换行；已扩至 `84` 并改用 `flex-row shrink-0 whitespace-nowrap`。编辑弹窗金额字段去掉了与 `MoneyInput` 重复的辅助文案。
3. **NSH 0.11.0 实测踩坑（均纳入迁移预算）**：
   - `capabilities.network` 必须为对象形式 `{"hosts": ["127.0.0.1", "localhost"]}`，不能写字符串数组，否则 `fetch` 被能力门拒绝。
   - `keymap.bind` 特殊键须全小写（`"escape"`，非 `"Escape"`）；自建右键菜单应仅在打开期间通过 `effect` 绑定 `"escape"`（`overFocused: true`），避免与 `Dialog`/`Popover` 原生 `closeOnEscape` 双重触发。
   - 自建全屏 backdrop 与浮层菜单若混用 `fixed` 与 `absolute`，`fixed` 会遮住 `absolute`（即使后者设了更高 `zIndex`）；须统一为 `fixed` 并保持遮罩在前、菜单在后。
   - `DataTable` 为真双轴虚拟化（仅挂载视口内行列），测试/自动化断言桌面宽列需显式传桌面视口尺寸。
   - `Text` 不支持 React Native 风格的 `numberOfLines` prop，单行截断/禁换行走 Tailwind 类（如 `whitespace-nowrap`）。
4. **中文 IME 状态**：
   - API 层：`InputHostProps` 原生暴露 `onCompositionChange?: (e: { composing: boolean; text: string }) => void`，本立桩已用于抑制快捷键与延后搜索请求。
   - 真实输入法候选框（fcitx5/ibus）手工打字验感仍标记为 **`pending manual display capture`**（自动化驱动无法模拟真实 IME 候选窗）。

## 4. 遗留风险与工作量估算

- **硬缺口**：当前无阻断判据 B 的引擎硬缺口。
- **迁移前待核项**：
  1. 人工在真机 GTK4 窗口补做 fcitx5/ibus 中文 IME 候选窗实打验证（搜索框与弹窗备注框），以及 macOS/Windows 观感核对。
  2. 生产级中文拼音索引（打包纯 JS `pinyin-pro` 或由后端/API 预计算首字母）。
  3. 后端自身优化（独立于 NSH）：如需要无日期过滤的全库秒翻，需在 release 构建下复测并评估跳过非必要的全量 `summary` 或改用游标分页。
- **工时与维护成本估算**：
  - 核心皮肤与控件基座（`theme.json`、`overlayRegistry`、`UnifiedPeriodPicker`、`MoneyInput`、`PinyinCombobox`、`Field`、`DataTable` 外壳、`TransactionEditModal`）：**约 5–8 人日**。
  - 全量业务页面迁移：**约 4–6 人周**（取决于投资/贷款/同步等复杂表单分支）。
  - NSH `0.x` 持续升级成本：**每次 minor 升级约 0.5–1 人日**（能力声明 schema、键盘键名、浮层层级语义等仍可能微调）。
