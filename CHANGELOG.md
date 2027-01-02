# Changelog

本文件记录开源记账（OpenLedger）各版本对使用者可见的变更，格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/)，版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)规则。

## [Unreleased]

### BREAKING

- **两级信封树预算模型与约束（相对 `v0.22.0`）**：每个未删除支出分类最多保留 1 条未删除预算（数据库部分唯一索引 `idx_budgets_active_category`），同一分支（父分类、子分类与兄弟分类）的预算周期必须一致，移动分类（变更 `parent_id`）同步执行分支周期守卫。错误码 `budget.duplicate-monthly` / `budget.duplicate-yearly` 替换为 `budget.duplicate-category` 与 `budget.period-mismatch`，并新增分类移动错误码 `category.budget-period-mismatch`（ADR-0052 修订、#2860）。
- **存量冲突预算自动迁移（`V054__budget_envelope_tree.sql`）**：从 `v0.22.0` 及以前版本升级时，`V054` 按确定性规则自动清理存量冲突并建立 `idx_budgets_active_category` 唯一索引（所有被修改或软删除的行均递增 `version`、更新 `updated_at`，并经 `trg_sync_budgets_upd` 触发同步脏标传播）：
  - 同分类存在多条未删除预算时，优先保留 `monthly`（同周期按 `updated_at DESC, created_at DESC, id DESC` 留最新），其余软删除；
  - 父子分类同时存在未删除预算且周期不一致时，以父周期为准折算子预算（`monthly → yearly` 乘 12，`yearly → monthly` 取 `MAX(1, ROUND(amount / 12.0))`）；
  - 父分类无未删除预算但兄弟子预算周期不一致时，将 `yearly` 兄弟统一折算为 `monthly`（`MAX(1, ROUND(amount / 12.0))`）；
  - 同步清理内置演示账本 `demo_seed/budgets.sql` 中「教育」「金融保险」重复的年度预算，保留月度预算。
- **年度预算总额、年度汇总与财务自由度分母口径修正**：`AnnualBudgetTotal`（及 ADR-0048 `FinancialFreedom` 分母）改为按顶级分支有效预算年化求和（父有预算取父、父无预算取已设预算子分类之和，已删分类或父已删的子分类独立成顶层分支），修复此前父子并存时的双计虚高；`BudgetAnnualSummary.spent_cents` 对齐同一分支口径（父有预算覆盖父与全部直接子类，父无预算仅覆盖已设预算子类）。升级后，此前同时设有父子预算的账本其年度预算总额会下降、财务自由度百分比会相应提高。

### Added

- **预算进度树元数据与两级可折叠信封树界面**：`BudgetProgress` 新增只读字段 `parent_id`、`parent_name`、`over_allocated_cents` 与 `unallocated_pool`（与 `target_cents` 同单位，互斥返回，不改变既有 `amount_cents` / `target_cents` / `spent_cents` / `over_budget` 语义）；预算页在默认及按「分类」排序时改为两级可折叠信封树表呈现，支持自动派生只读「其他（未单列）」池、父行「超额分配」警示与无预算父分类只读汇总行（按数值/周期列排序时切回真实预算行的扁平「父 > 子」路径视图）；新建与编辑预算弹窗自动对齐并锁定同分支周期，已设预算分类标记禁用。

## [0.22.0] - 2027-01-01

### BREAKING

- **多端同步口令与检查点格式**：彻底解耦「同步口令」与本地数据库「主口令」，云端增量段与检查点快照统一为单层 `LSE1(同步口令)` 端到端加密；引导不再复用主口令或静默启用本地加密。遇到旧版内层带 SQLCipher 加密的检查点快照时将返回码化错误，请在来源设备升级并重新发布检查点后再引导（ADR-0165）。

### Added

- **通道配对二维码**：桌面端「设置 → 同步」新增配对二维码弹窗与「复制配对文本」，支持导出不含同步口令的 `ledger-sync://pair/v1` 配置；支持粘贴或从剪贴板导入配对文本并先展示预览确认卡片，若本机为空账本且通道存在检查点则顺势引导（ADR-0165）。
- **文字大小设置**：「设置 → 外观」新增独立的设备级「文字大小」选项（跟随系统 / 标准 / 较大 / 大 / 特大）与多字级预览，复用原生缩放并与界面主题正交；桌面端支持 `Mod+=` 放大、`Mod+-` 缩小、`Mod+Shift+0` 重置回跟随系统，同步修复共享基础控件与高频页面的大字号裁切问题（ADR-0164）。

### Changed

- **同步设置与凭据存储**：同步口令改用按账本独立的系统凭据存储与进程内存槽（界面展示「已保存」状态，支持清除与留空沿用）；简化同步设置界面，清理退役 v2 残留与误导性的「主口令」文案（ADR-0165）。

### Fixed

- **现金流桑基图**：按节点与连线拓扑 key 重挂载桑基图，避免数据更新时出现 `data/links` 错位告警。
- **交易列表**：仅在账户与商户名称截短或溢出时弹出 tooltip，避免未截断文本多余悬停提示。

## [0.21.1] - 2026-12-31

### Changed

- **演示账本**：调整退休规划假设使退休支出覆盖率为 63%（贴近账本实际薪资与月均支出），错开各分期与订阅起订时间并补齐历史关联期次。

### Fixed

- **演示账本**：同步内置演示账本快照至 V048（schema 47），修复打开演示账本时版本不一致报错（`book.demo-snapshot-version`）。
- **性能基准**：将 `bench-sync` 迁移至单库 `row_sync` v3 批次重放入口（`decode_batch` + `apply_batch`），修复因查询已退场 `sync_parked_ops` 导致的失败。

## [0.21.0] - 2026-12-31

### BREAKING

- **外部 AI 接入退役**：内置 AI 助手会话已完全满足记账、数据迁移与账本档案管理需求，移除「外部接入」开关与弹层、外部提示词分发（`prompts/ledger-api.md`）、启动期 Bearer 令牌及原生桥接 `getAiPrompt` / `isExternalAccessEnabled` / `setExternalAccessEnabled`；`127.0.0.1:9527` AI API 现仅接受应用内会话临时令牌（经子进程环境变量注入，绑定会话与账本指纹），外部客户端无法再凭提示词令牌接入。顶部「本地 API 状态」保留为只读诊断弹层，不展示任何令牌或提示词（ADR-0147 / ADR-0158 / ADR-0090 修订）。
- **多端同步切换为单库架构**：退场独立 `sync.db`，同步状态、脏标记与触发器合并进主账本库（`row_sync` v3）；同步信封拒绝明文读取并强制设置至少 8 位同步口令，主库启用 WAL 模式，备份不再配对 `sync.db`（#2808）。

### Added

- **应用内 AI 对话工作台**：新增本地 CLI Agent 对话工作台与服务端写入门控（默认完全放行，支持模型下拉、思考等级、上下文用量指示器与宽版布局），支持 Antigravity CLI（`agy`）、会话转录持久化与续聊失效恢复，并新增 AI 工具设置页；退出应用时静默终止运行中的 AI 会话（#2741、#2754、#2756、#2765、#2795）。
- **第三方账单来源知识库**：AI API 新增第三方账单来源知识库（`SOURCES` 注册表与 12 篇文档）（#2800）。
- **桌面自动更新**：支持后台静默下载、就绪通知一键升级与退出自动安装（#2799）。
- **Android 自动解锁**：接入 Android Keystore 与 BiometricPrompt 生物识别自动解锁（#2726、#2796）。
- **演示账本**：提供随包演示账本，便于直接浏览各模块效果（#2778）。
- **主题与图标**：新增 9 套 Paseo 单轴扁平界面主题与预览卡片；更换应用图标为透明底琥珀扣带账册 SVG 图标并优化主体比例。
- **分期与记账**：分期支持锁定总利息，扁平化「记账 · 更多」入口（#2752）。
- **说明与体验**：新增订阅年回顾；统一升级养老、攒钱、贷款图文说明弹窗并新增订阅、分期、定时转账说明弹窗；侧栏导航接入纵向弹簧竖条指示器；关于页展示构建期 git SHA（#2780、#2805）。
- **瞬显缓存**：概览与投资各页签新增内存 SWR 快照，切页瞬显并后台刷新；持仓页解耦 MWR 汇总异步回填，桌面端分页栏贴底并对齐明细页交互。

### Changed

- **NSH 运行时**：`nsh` CLI 与 `ledger-native` 的 `nsh-core` 由 `0.11.1` 升至 `0.12.0`（构建/打包显著提速、Android 包按需瘦身、动画可打断与无障碍增强，内置 TypeScript 7.1.2 类型检查；同步更新 `nsh.json` 范围声明与 CI 版本）。
- **设置页重构**：改为左侧分组侧栏消除双层水平 Tab，统一 Tab、平滑动画开关与控件规范；精简 AI 工具设置重复信息并禁止启用未安装的工具（#2781、#2782、#2806）。
- **移动端优化**：治理移动端与平板竖屏水平宽度越界并收口桌面专属入口；优化交易、预算、账户、订阅、分期、定时转账、商户、投资、攒钱、养老与盈亏页面移动端布局及弹窗交互（#2784、#2785、#2797、#2798、#2803）。
- **桌面交互与文案**：移除系统托盘菜单与最小化到托盘关闭策略；中英文文案全面迁至 `nsh/i18n`，精简自动解锁提示为跨平台生物识别表述，清理界面中的内部术语。
- **查询与渲染性能**：只读数据库演进为固定 3 连接池（#2822）；优化概览聚合快照（#2818、#2821）、净资产走势有界窗口（#2819）、投资累计盈亏汇率聚合与 MWR / 走势 / 概览查询路径（#2817）、`price_history` 覆盖索引、定时计划列表汇总消除逐行扇出（#2810）及多处表格视图派生查找缓存。

### Fixed

- **Android 与滚动**：升级 `openssl-src` 至 `400.1.1+4.1.1` 修复 Apple M4 模拟器启动 `SIGILL` 闪退；修复养老页缺失外层滚动导致下半部分无法滚动的问题。
- **同步**：迁移通道检查点查询与引导逻辑至 `row_sync` v3（#2811），移除已退场 `sync_parked_ops` 查询以恢复设置页同步状态读取。
- **界面与对比度**：统一排版间距与控件规范，提高各主题下开关、输入框与 Combo Box 边框对比度；将 `system` 主题展示文案改为「默认」；修复转账中黑洞账户显示为 UUID 前缀与截断、应用图标启动留白延迟、汇率同步反馈及移动端弹窗候选列表裁切问题。
- **AI 助手**：保留 `pi` 带斜杠模型 ID 的 provider 前缀避免切换报错；避免事件总线满后永久丢弃 AI 流式输出片段。

## [0.20.0] - 2026-12-29

### BREAKING

- **桌面端架构迁移**：由 Tauri 2 + Vue 3 切换为全新 NSH 原生桌面端。**旧版（`v0.12.0` 及以前）无法应用内自动更新**，请手动下载安装一次 `0.20.0`（后续版本恢复自动更新）；原有账本数据可直接沿用，切换期间请勿与旧版双开。
- **多端同步格式升级（v1 → v2）**：同步清单改为按设备分片，不兼容 v1；S3 通道需补充 `s3:ListBucket` 权限（限定 `prefix/book-<space>/manifests/*`），空通道首写会阻断旧端静默分脑。
- **储蓄目标**：改为虚拟多账户归集视图，不再自动新建专属账户；删除目标不再要求余额为零或级联删除账户。
- **养老规划**：个人储蓄改为仅关联储蓄目标，不再支持真实账户直绑；旧直绑记录保留提示标记（`legacy_bound_account_ids`），请手动改绑。
- **AI API**：`DELETE /api/v1/transactions/{id}` 改为返回 `200` JSON `{ deleted_id, cascaded_sell_ids }`；`/api/v1/savings-goals` 改用虚拟多账户契约（新增 `account_ids` 与本位币汇总口径，不再硬拦截关联账户归档 / 删除）。
- **AI API**：知识端点迁移至按模块加载的 `/api/v1/knowledge` 与 `/api/v1/knowledge/{module}`，紧凑契约升至 `ledger-contract-2`。

### Added

- **NSH 原生桌面端**：完成全部业务模块迁移至 NSH 原生界面（进程内后端）。
- **自动更新**：支持桌面三平台自动更新（Linux AppImage / macOS / Windows），升级前自动备份、升级后展示更新说明。
- **Android 移动端**：新增移动端界面与窄屏交易页适配，沿用原签名打包以支持覆盖升级。
- **报表**：新增结余储蓄率、消费节奏、大额排行与账户出资三页签，以及现金流桑基图、资产负债表拆解与历史净资产走势。
- **贷款**：独立成域，支持银行口径还款、事件驱动重算、进度摘要与引导说明。
- **交易**：列表新增筛选区间收支汇总栏；记一笔弹窗支持内联切换类型及 `Alt+1/2/3`、`Mod+Enter` 快捷键。
- **投资**：明细页补齐时间筛选、分页栏、快捷键与自适应高度。
- **账户 / 预算 / 储蓄目标**：账户行菜单支持快捷记一笔 / 还款；预算支持只读回顾往年支出；储蓄目标补齐空态与新建引导。
- **AI API**：扩充账本规划、档案管理与核心 / 投资域开放范围。

### Changed

- **桌面交互与视觉**：统一切换栏、数字快捷键、ESC 与顶栏图标体验，优化概览、养老向导、定时任务与数据修复面板布局及文案。
- **NSH 运行时**：升级至 `0.11.1`，修复 Wayland 弹窗卡死、图表 / 日历边界崩溃及多项 Linux 性能与内存问题。
- **设置**：项目主页改指官方网站；补齐备份恢复预检、双设备同步引导、加密安全确认弹窗与口令强度校验。

### Fixed

- **加密与安全**：修复自动解锁状态异常，拆分修改与关闭加密弹窗，加固忘记口令重置确认与口令强度校验。
- **同步**：修复退出冲刷可能提前清零待写标记及僵尸挂起操作问题，优化并发时钟一致性。
- **核心与交互**：修复概览跳转定时计划卡死、转账账户显示重叠，支持连续记账保留已选日期并优化订单号搜索性能。
- **打包与运行**：修复 Linux AppImage 打包缺少图标的问题，对齐应用 ID 与旧数据目录接管。

## [0.12.0] - 2026-12-19

### BREAKING

- **本地 HTTP API**：新增启动期随机令牌鉴权（重启轮换），全部端点须携带 Bearer 令牌且仅限本机访问，旧的无令牌调用失效；升级后请在应用内重新复制入口提示词（[#2293]，ADR-0147）。

### Added

- **养老**：新增养老规划——参保档案建档向导（独立成页、参保城市、按月累计缴费、两段式未来缴费路径）、基本养老金估算（三栏对比、支出覆盖率）、个人储蓄三段拆解与多源账本绑定、未完成配置本机自动保存恢复及方法口径说明；档案随同步确定性重放（#2216–#2221、#2248、#2251、#2255–#2259、#2262）。
- **交易**：多选批量删除（单事务）、列表低频列显隐偏好、金额算式与再记同款、记一笔聚焦回车与记住上次账户、表单防重复提交与字段级校验反馈（#2299、#2300、#2314、#2334、#2335）。
- **报表**：月度同比环比、收入分类统计与年粒度，合计口径同步收口（#2302、#2326）。
- **搜索 / AI 导入**：搜索匹配面补齐并给出全量命中金额合计；导入订单号可搜可跳、列表感知刷新（#2323、#2327）。
- **账本**：账本面板新增登记已有账本入口（#2346）。
- **定时计划**：行菜单新增「再建一份」预填新建，列表补排序计数、相对时间与状态语义色（#2303、#2348）。
- **投资**：手动标的改名 / 改市场入口与无持仓过滤（#2345）。

### Changed

- **界面**：平板竖屏（600–839px）弹窗与概览卡恢复自适应多列布局；移动端「记一笔」补齐借出 / 借入入口（[#2390]，ADR-0088 修订）。
- **同步**：S3 密钥改存系统凭据存储（钥匙串 / 凭据库 / secret-service），不再明文存于账本，配置表单不再回显密钥；存量密钥自动迁移（[#2295]）。
- **界面**：失败 / 加载 / 空态三态收口，静默吞错改为错误横幅与重试；弹窗焦点陷阱回位与 Esc、菜单锚定等可达性收口，tooltip 与使用说明统一（#2298、#2316、#2306、#2328）。
- **设置**：精简设置界面（移除侧栏管理卡、分类图标名输入等）、危险操作确认与同步表单守门、同步卡显示本机设备 ID（#2304、#2343、#2450）。
- **启动**：启动占位与解锁逃生门、空账本引导、启动补执行知情提示；桌面单实例守卫、关闭守卫与默认快捷键拦截、API 状态诊断（#2312、#2330、#2337、#2439）。
- **应用更新**：安装后持久化版本说明，冷启提示已更新（#2331）。
- **安全**：桌面壳生产 WebView 启用 CSP 并分离 dev/prod 配置（#2294）。
- **移动端**：收纳移动端筛选与新增表单、补横滑渐隐与触控轴，分类树搜索定位、已归档账户直接删除（#2389、#2344、#2399）。
- **预算**：呈现已过天数事实、行下钻与孤儿徽标（#2324）；**概览 / 数据健康**同批补事实呈现与僵尸筛选（#2325）。
- **依赖**：例行升级至 semver 范围内最新，无使用者可见变化（#2452）。

### Fixed

- **界面**：修复手机 / 平板表单挤压与窄屏适配、多表列宽与横滑、定时计划移动行操作收进菜单、平板备注图标叠字与分页溢出（#2387、#2398、#2400、#2401）。
- **投资**：修复缺料警告卡布局退化（#2250）。
- **加密**：开启加密校验通过后删除明文 .bak 副本并修正警告文案（#2321）。

## [0.11.3] - 2026-12-05

### Changed

- **性能**：交易列表与搜索页渲染及分页计数提速，消除「隐藏投资相关流水」计数全表扫描（[#2186]、[#2187]、[#2188]、[#2189]、[#2197]）。

### Fixed

- **构建**：修复发布安装包误带辅助基准二进制 `ledger-perf`，正式构建不再打入（[#2228]）。
- **界面**：修复列表区触摸板 / 滚轮滚动被吞；桌面端单主表视图改表内滚动，表头与筛选 / 分页固定（[#2222]）。
- **启动**：修复 Linux Wayland 下界面闪烁（[#2190]）。

## [0.11.2] - 2026-11-01

### Added

- **备份**：跨平台备份合并可见——同一账本多设备备份合并进同一列表、逐行标注来源设备徽标；存量备份自动归并，自动清理按设备分桶、跨端互不代删（[#1982]，ADR-0144）。

### Changed

- **构建**：发布产物瘦身，桌面二进制 69.8 → 40.2 MiB（-42.5%），Android APK 同步受益（[#1999]）。

## [0.11.1] - 2026-10-24

### Fixed

- **启动**：账本被更新版本打开过时，失败屏改为只呈现升级入口（打开发布页下载新版），库与数据原样保留，不再提供重置 / 恢复。

## [0.11.0] - 2026-10-23

### Added

- **账户**：新增账户归档——可归档 / 恢复、账户页「已归档」分组，余额与净资产口径不变；归档账户退出新建与筛选入口，绑定储蓄目标的账户不可归档（[#1952]，ADR-0142）。
- **概览**：首页新增本年度预算进度卡，与预算页年度汇总同口径，超标时转错误色（[#1980]）。
- **设置**：关于页补齐平台 / 架构、版本号与项目主页 / Issues / 许可证行，「复制版本信息」与页面所见一致（[#1957]）。
- **设置**：关于页新增软件简介（[#1959]）。

### Changed

- **概览**：首页重排——净资产与本月收支同排两列（移动档单列）、净资产卡新增下钻入口、金额与百分比统一等宽数字（[#1980]）。
- **主题**：视觉收敛——灰阶提亮至可读下限、侧栏选中态撤回强调色、屏名改为真标题（[#1980]）。

### Fixed

- **主题**：修复暗色主题下原生文本不可见与页面露白底，应用根补底色与正文色（[#1980]）。

## [0.10.0] - 2026-10-17

### Added

- **预算**：预算页新增年度汇总卡——年度预算总额、本年已支与超标判定（#1948）。
- **预算**：预算周期可配——创建可选月度 / 年度、编辑可改周期（#1946）。

### Changed

- **概览**：移除「预算进度」与「物品使用成本」两卡及数据源，物品页逐物品成本不受影响（#1950）。

## [0.9.0] - 2026-10-16

### BREAKING

- **交易 / AI 导入 / HTTP API**：多出资方上线——`expense` / `income` 可带 `funding[]`（与 `account_id` 互斥），分解行读回 `account_id` 为 `null`、出资项走 `fundings` 数组；退款按出资比例自动分解（[#1860]，ADR-0138）。

### Added

- **多端同步**：OpLog 按安全水位自动截断，挂起中的操作不截，审计历史以 Checkpoint 存档替代（[#1874]，ADR-0139）。
- **交易**：出资项落地——随主行存亡、按出资计入对应账户余额，存量行零迁移（[#1860]，ADR-0138）。
- **交易**：多出资方读侧呈现——列表标注出资账户、只读详情呈现出资项与合计，分解行不可编辑 / 退款（[#1861]，ADR-0138）。
- **交易 / AI 导入 / HTTP API**：交易新增可选来源订单号 `source_order_no`，订单行可开只读详情看合计与出资构成（[#1862]，ADR-0138）。
- **交易 / AI 导入 / HTTP API**：购买项上线——`expense` 可带 `purchases[]` 商品明细，单价仅展示、不进金额口径（[#1882]；界面呈现见 #1883 / #1884，ADR-0138）。
- **交易**：商品名进搜索命中面——按购买项名称原文命中、命中整单呈现，分页仍按交易计（[#1885]，ADR-0138 / ADR-0027 修订）。
- **数据文件**：同步元数据库 `sync.db` 落位，与主库同加密形态成对挂载（[#1869]，ADR-0139）。
- **数据文件 / 多端同步**：检查点快照与备份产物成对携带同步元数据，恢复后同步身份一致回滚（[#1870]，ADR-0139）。
- **数据文件 / 多端同步**：同步元数据拆入独立库 `sync.db`，主库只存账本数据，迁移原子可回滚（[#1871]，ADR-0139）。
- **数据文件 / 多端同步**：删除 checkpoint / 备份的无表回退分支，同步件恒为成对形态（[#1872]，ADR-0139）。
- **发布**：桌面三平台发布更新物料与签名、自动生成更新清单 latest.json（[#1428]，ADR-0124）。
- **应用更新（桌面）**：设置页新增应用更新卡片，启动静默检查、验签下载，安装前自动备份当前账本（[#1429]、[#1430]、[#1431]，ADR-0124）。

### Changed

- **交易**：翻页与周期步进的键位提示嵌入控件本体，触控档不渲染（[#1929]，ADR-0140 / ADR-0141）。
- **投资**：组合走势并入概览页签、走势页签退役，区间扩展至全部（默认近一年）；单标的走势入口移除（[#1907]、[#1911]，ADR-0019 / ADR-0131）。
- **投资**：股票 / 场内标的行情回填改周线取数，深度覆盖首笔持仓所在周（[#1911]，ADR-0019 / ADR-0122）。
- **攒钱**：界面称谓「储蓄目标」改为「攒钱」——侧边栏分组、列表标题、表单与错误文案同步（数据与账户行为不变）。
- **性能**：「隐藏投资相关流水」计数查询改写，真实库 COUNT 377ms → 12ms（[#1924]）。

### Fixed

- **净资产**：净资产计入投资账户现金，新口径 = Σ 账户余额（含投资账户现金）+ 持仓市值 + 在持实物资产估值，旧缓存升级后自动重算（[#1923]，ADR-0020 / ADR-0048）。
- **投资**：组合走势缺价 / 缺汇率时沿用上一有值周，不再整周跳过（[#1921]）。

## [0.8.0] - 2026-09-27

### BREAKING

- **投资**：错误码 `sync.secid-unroutable` 退役（[#1673]）。
- **AI 导入 / HTTP API**：`GET /api/v1/transactions` 单请求上限 100 行（缺省第一页，`total` 恒返回，超限报 400）；IPC 分页不变（[#1631]）。
- **交易搜索**：备注拼音列退役，搜索只按原文命中、下拉侧拼音可搜不变，存量库升级自动收敛（[#1728]）。

### Added

- **交易**：非本位币交易支持逐笔显式汇率 `fx_rate`，优先级「显式 > 序列命中 > 报错」（[#1549]）。
- **交易**：非本位币交易留痕所用汇率值与来源，列表与详情可读回（[#1548]）。
- **交易**：编辑非本位币交易时金额 / 币种 / 日期未变则沿用行内汇率，不再重查序列（[#1550]）。
- **交易 / HTTP API**：交易列表新增 `hide_investment_related` 参数，排除投资账户相关行（[#1810]，ADR-0136）。
- **交易**：交易页新增「隐藏投资相关流水」设备级开关，默认关、仅本机生效（[#1811]，ADR-0136）。

### Changed

- **AI 导入 / HTTP API**：创建标的无法识别的 `market` 改报 400 并附合法值清单（[#1673]）。
- **性能**：报表商户排名提速，50 万笔库聚合 p95 777ms→148ms（[#1655]）。
- **性能**：投资组合市值走势提速，50 万笔库全窗口周线 p95 8850ms→26ms（[#1654]）。

### Fixed

- **投资**：价格过期提示阈值 3→7 个自然日，QDII 持仓不再每周误报（[#1856]）。
- **投资**：汇率全量回填改为整份 ECB 文件灌库，首次同步自动补齐全部历史周点（[#1759]，ADR-0019）。
- **账户**：外币账户余额改按原币累计，纯人民币账本不变；存量错缓存可一键修复或随下次写入自动重算（[#1769]）。
## [0.7.0] - 2026-09-19

### Added

- **投资**：货币基金改按「价格恒定标的」处理——单位净值恒 1.0000（收益以份额结转体现），价格来源显示「恒定价格」、走势直出常量线，净值日期留空；同步不再为它请求行情，也不计入缺口统计与进度（[#1450]、[#1451]，ADR-0126）。
- **账户**：信用卡账户新增「信用额度」「账单日 / 还款日」档案——新建与编辑可填，列表显示已用额度百分比，编辑弹窗显示可用额度、使用率与下次账单日；额度仅为档案，不进余额与报表口径（[#1327]，ADR-0119）。
- **投资**：新增资金加权收益率（XIRR）——持仓页每标的、盈亏页账户级与全账级给出年化内部收益率（实际天数 / 365），支持区间选择，按币种分组不折算，缺价持仓不计入；期初存量（补记）持仓给未年化口径，只有存量时整项降级，有了真实流水后起算点顺延到首笔流水（[#1195]、[#1343]、[#1345]、[#1346]，ADR-0115）。
- **投资**：新增份额调整（拆股 / 送股 / 份额折算与结转）记录——份额变多、变少而现金不动，余额与已实现盈亏不变；记录可修改与删除，改删按逐批次重述审计回补（[#1049]、[#1051]）。
- **投资**：新增现金分红记录——归属某标的的现金收入（到账账户不限投资账户），不摊薄成本、不改份额；「累计收益」扩为持仓收益 + 已实现盈亏 + 累计分红三腿（[#1078]，ADR-0109）。
- **投资**：分红按标的计数、按币种分组进累计收益，可修改与软删，累计收益实时回退（[#1078]）。
- **交易**：交易列表类型筛选与只读详情新增「分红」类型，分红行只读呈现、无编辑与软删入口（[#1078]，ADR-0109）。
- **AI 导入**：导入知识新增现金分红教学，`dividend` 可用（[#1078]）。
- **AI 导入**：新增投资知识端点 `GET /api/v1/import/knowledge/investment`——投资交易 / 申赎 / 转换 / 份额调整 / 现金分红五节教学与对账口径；基础知识端点只留索引与指针（[#1123]、[#1124]，ADR-0110）。
- **投资**：「同步标的信息」新增逐标的进度条与计数（[#897]）。
- **账本**：新增多账本——可新建、改名、移除与切换，现有数据自动成为「默认账本」（[#831]、[#834]）。
- **账本**：多账本适配备份与自动解锁缓存；「更改数据位置」改为仅搬移当前账本（[#836]）。
- **账本**：新增跨账本投资汇总——把各本账本的持仓市值、持仓收益、累计收益与可投资资产合并为只读合计，本位币不一致时按当期汇率折算并标注口径，加密未解锁或未初始化的账本逐本标注「未计入」（[#1196]，ADR-0114）。
- **多端同步**：记账动作写入可同步操作日志（OpLog），重复送达不重复记账（[#855]）。
- **多端同步**：双端并发改动按确定性规则合并，定时执行幂等防双扣；无法执行的操作进挂起清单（[#856]）。
- **多端同步**：支持检查点快照，新设备凭快照引导、只重放增量即达一致（[#857]）。
- **多端同步**：内置 S3 兼容对象存储通道——自备存储桶 + 显式凭据，支持自定义 HTTPS 端点与 path-style 寻址，同步包可选加密上云（[#859]、[#1216]）。
- **多端同步**：本位币基准随同步在各设备一致生效；原「默认币种」更名为「展示币种」，仅影响本机展示（[#858]）。
- **多端同步**：定时计划、账户/分类/商户字典、预算、保险、物品与实物资产的变化随同步分发（[#860]）。
- **多端同步**：投资买入/卖出、标的字典、汇率与手动报价及 AI 导入的数据变化随同步分发（[#861]）。
- **多端同步**：设置页新增同步卡片——上次同步时间与挂起操作数、手动同步、S3 通道配置（保存前可「测试连接」并分层报错）；密文库经主口令加密上通道，明文库同步显著提示（[#862]、[#1218]、[#1219]）。
- **多端同步**：打开应用即同步、运行期每 10 分钟低频轮询、记账后约 5 秒上传；挂起明细按原因本地化（[#863]）。
- **多端同步**：Android 手机接入——共享同一套域引擎与界面，配置通道即可加入，空账本经检查点快照引导（[#864]）。
- **多端同步**：通道配置提供厂商预设下拉，选中预填端点、地域与寻址方式，加载 / 保存按端点反查回显（[#1220]）。
- **移动端**：窗口 <840 切换移动档导航壳（顶栏 + 抽屉），适配刘海与手势条安全区（[#842]）。
- **移动端**：触屏交互适配——交易行常显「⋯」菜单，悬停信息点按可达（[#843]）。
- **移动端**：交易页窄窗口收为卡片列表，新增「记一笔」悬浮按钮；搜索结果同构复用（[#846]）。
- **移动端**：Android 返回键 / 手势获得应用内语义——先关最上层弹层、无弹层则路由回退（[#845]）。
- **移动端**：概览与账户页移动档适配——栅格单列、账户列表三分列、表单纵排（[#847]）。
- **移动端**：预算与定时计划页移动档适配——列表三分列，暂停 / 恢复 / 取消以 ≥48px 触控按钮可达（[#848]）。
- **移动端**：报表、投资与收纳页 / 设置移动档适配；桌面专属管理动作在移动档隐藏（[#849]）。
- **AI 导入**：新增商户改名端点 `PUT /api/v1/merchants/{id}`（[#884]）。
- **AI 导入**：导入知识新增查询与分页纪律——服务端过滤子集检查、以 `total` 核对总数、buy/sell 关联认 `source`（[#928]）。
- **交易**：交易页筛选与分页会话内保留，切走再回原样恢复（[#893]）。
- **投资**：买入 / 卖出可选「出资账户」——现金实际流出 / 流入的账户纳入余额与资金流归因（[#935]）。
- **投资**：交易列表买入 / 卖出行展示「出资账户 → 投资账户」双链接，按账户筛选命中其出资的买卖（[#937]）。
- **多端同步**：买入 / 卖出的出资账户随同步一致重放，旧版本操作照常重放（[#939]）。
- **AI 导入**：导入知识同步出资账户教学（[#939]）。
- **AI 导入**：导入知识新增基金转换教学，`convert` 可用（[#981]）。
- **AI 导入**：导入知识新增份额调整教学，`split` 可用（[#1054]）。
- **发布**：Android arm64 APK 进入发布矩阵，随 GitHub Release 发布（[#559]）。
- **发布**：Android APK 发布签名就绪——CI 注入 keystore 签名，tag 构建缺签名 secrets 直接失败（[#560]）。
- **发布**：README「安装」节同步发布签名口径——Android 已签名，桌面三平台维持未签名 / 未公证（[#561]）。
- **报表**：报表页接入 ESC 复位（[#894]）。
- **投资**：持仓页与盈亏页标的代码可点击下钻，跳交易页按该标的过滤（含已清仓标的，是清仓标的卖出流水的唯一入口）（ADR-0107）。
- **交易**：交易列表新增标的过滤维度，支持 URL 参数下钻，基金转换任一腿命中即算（ADR-0107）。

### BREAKING

- **投资 / 交易**：删除语义修订——删除卖出会回补持仓扣减并清空卖出匹配；删除买入改为级联软删其持仓批次的在用卖出并回补持仓，「已有部分卖出的买入禁删」守卫与 `trade.partially-sold-delete` 错误码退役（[#940]，ADR-0097）。
- **数据库 schema**：基金转换（convert）所需的 kind/action 检查约束扩集、4 个转换列与转出消耗表 `security_lot_conversions` 经就地修改 V001/V002 落地。仅全新安装获得新 schema；**存量库不自动升级，需重建库**（[#977]、ADR-0099）。
- **交易**：交易列表类型筛选的单值查询参数移除——统一走集合参数 `kinds`（逗号分隔，单值亦经它）；旧单值参数被忽略、结果变宽、不报错（[#1025]）。

### Changed

- **性能**：transactions 索引清理——删除 6 个零消费者 / 语义重叠索引；账户币种锁守卫改写为双 EXISTS 查询（608MB 基准库实测最坏 ~0.8s → 微秒级）；新增保单统计部分覆盖索引（[#1300]）。
- **AI 导入**：导入知识改为分级自足——基础知识端点返回索引 + 非投资节，投资五节改从新端点按需获取（[#1123]，ADR-0110）。
- **AI 导入**：AI 菜单入口提示词对齐双形态（AI 记账 / 数据迁移），「迁移为主、直录为辅」的说法退役（[#1122]，ADR-0110）。
- **AI 导入**：导入去重内容哈希纳入出资账户；历史行（无出资账户）去重行为不变（[#939]，ADR-0096）。
- **投资**：持仓与盈亏表格数值列右对齐、等宽数字，盈亏数字改为「红涨绿跌」（[#920]）。
- **桌面**：窗口最小宽 900 → 360，窄窗口下自动进入移动档布局（[#842]，ADR-0088）。
- **桌面**：交易列表每行新增常显「⋯」操作按钮（点开与右键同一菜单）（[#843]，ADR-0088）。
- **交易**：交易页类型筛选改为多选——空选即全部类型，原单选形态退役（[#1025]）。
- **投资**：盈亏页收敛——移除「卖出明细」卡，总盈亏卡单统计布局同步收敛（ADR-0107）。
- **投资**：标的类型无效的报错补充合法值清单（stock/fund/bond/etf/other）（[#1022]）。
- **投资**：盈亏页「按年 / 按账户」两表新增「已实现收益」列（= 已实现盈亏 + 现金分红），单元格副行拆出两腿；只有分红、没有卖出的年份 / 账户不再整行缺席（[#1533]，ADR-0129）。

### Removed

- **投资**：盈亏页「卖出明细」卡退役——逐匹配的卖出批次成本 / 盈亏不再逐笔展示（ADR-0107）。

### Fixed

- **备份**：修复自动备份连续失败静默——连续失败达阈值（3 次，约 30 分钟）后设置页「自动备份」卡片提示失败次数与排查指引，一次成功备份后提示消失；单次失败不上浮界面（[#1456]）。
- **实物资产**：修复同日连续新增估值可能读回陈旧值——`new_uuid` 改为进程内严格单调的 UUID v7，所有按主键时间破平的读路径不再因同毫秒随机低位而回退（[#1489]）。
- **投资**：修复标的远程搜索与标的列表的在途请求乱序覆盖——新查询发起即作废在途，迟到旧结果不落位（投资录入表单、盈亏页标的筛选、标的页列表三处）（[#1401]）。
- **实物资产**：修复切换「在持 / 已处置」筛选后短暂显示另一筛选的资产——筛选切换即作废在途重拉并按新筛选立即重拉（[#1381]，ADR-0123 修订注）。
- **投资**：修复货币基金市值少计约七成——货基现价曾被按「万份收益」收录，改为按响应自报口径识别、现价恒 1.0000；已写错的现价自下次同步起自愈（[#1342]，ADR-0038 修订）。
- **分类**：修复编辑分类时清空父分类或图标静默不生效——更新入参支持「给 `null` 即清空」（[#1327] 范围外修复）。
- **投资**：修复已终止（清盘）基金被误报「查无基金代码」——基金查询与标的创建改按「搜索索引 ∪ 档案通道」判定存在；同批修复这类基金中断整次名称刷新（[#1212]，ADR-0039 修订）。
- **投资**：修复盈亏汇总多币种混算——总盈亏与三张汇总改为按币种分组展示（ADR-0107）。
- **投资**：修复删除卖出后对应买入被幽灵占用永久锁死、无法删除或修改（[#940]）。
- **投资**：修复投资走势对场外基金与手动报价标的不生效——单标的走势放行改由后端价格通道判定驱动（[#1060]）。
- **投资**：修复添加 / 导入的场外基金「同步标的信息」不回填历史净值——首刷判据改看有无历史序列，首次同步即补齐近两年周线（[#1059]）。
- **投资**：「同步标的信息」首刷 / 深回填单只基金期间新增页级进度明细（如「回填 110022：第 3/25 页」）（[#1061]）。

## [0.6.0] - 2026-09-08

### Added

- **保险**：保单与商户分家——保险公司改从保司字典选择，保费流水归保单引用，商户排行回归纯消费口径（[#713]）。
- **保险**：新增保司字典（全新库内置 30 家常用国内保司）与管理页（[#712]、[#714]）。
- **设置**：路径与备份文件新增「复制路径」「在访达中显示」，备份列表新增「刷新」（[#653]、[#651]）。
- **备份**：备份与恢复跟随加密语义——列表新增「加密」列，密文备份恢复需输主口令（[#572]）。
- **加密**：新增整库加密闭环——开启加密与主口令、关闭加密、修改主口令、忘记口令重置、本机记住主口令（Touch ID 自动解锁）（[#570]、[#571]、[#573]、[#574]）。
- **界面**：新增金额隐私模式，一键掩码全应用金额（[#566]）。
- **报表**：商户消费排行每行新增交易笔数（[#617]）。
- **设置**：About 页新增日志等级配置（[#611]）。
- **备份**：启动失败改由恢复屏接管，可重置空库或从备份恢复（[#601]、[#602]、[#603]）。
- **投资**：打通美股记账——新增股票实时查询端点 `GET /api/v1/stocks/{code}`，查询、建标的、刷价与净资产口径覆盖美股（[#693]、[#696]）。
- **投资**：标的创建对 stock 类型开启东财增强，校验代码并回填名称与现价（[#694]）。
- **AI 导入**：新增紧凑契约方言端点 `GET /api/v1/contract`，契约体积 ~46KB → ~17KB（[#839]）。
- **投资**：新增「添加投资标的」对话框，成为标的创建唯一入口（[#697]、[#826]）。

### BREAKING

- **数据库 schema**：保单表保司字段由商户引用换为保司引用。仅全新安装获得新形状；**存量库不自动升级，需重建库**（[#713]）。
- **数据库 schema**：标的 market 检查约束扩展至美股三市场。仅全新安装生效；**存量库不提供自动修复**（[#692]）。

### Changed

- **投资**：「同步持仓价格」升级为「同步标的信息」，覆盖库内全部标的并刷新权威名称（[#827]）。
- **加密/备份**：转换、恢复、搬迁后原位重引导；自动解锁等待有界，受阻超时回退手输（[#644]）。
- **应用更名**：应用更名为「开源记账」（OpenLedger），数据与升级路径不变（[#584]）。
- **交易**：转账/买入/卖出携带分类改为报错（[#582]）。
- **报表**：商户消费排行改为表格，可点击下钻（[#618]）。
- **设置**：备份页签卡片重排，一键备份直达（[#651]）。
- **加密**：危险确认统一为应用内弹窗；主口令最短 8 位（[#650]）。

### Removed

- **投资**：标的全量同步退役，权威名称改由按代码查询/创建带回（[#698]）。

### Fixed

- **投资**：场内 ETF 持仓纳入行情通道，照常刷现价（[#695]）。
- **界面**：修复九处弹窗表单行距贴死（[#804]）。
- **界面**：修复「移回侧栏」菜单提示文案溢出（[#647]）。

## [0.5.0] - 2026-09-05

### Added

- **搜索**：新增时间范围快捷选择（芯片＋步进器＋直达面板），与报表页同构（[#526]）。
- **界面**：新增全局忙碌条；命令 async 化后界面不再卡顿（[#500]）。
- **发布**：Windows/Linux 安装包进入发布矩阵（[#496]）。
- **设置**：新增拼音搜索数据一键修复命令（[#513]）。

### Changed

- **性能**：交易搜索 SQL 下推，50 万笔库搜索 p95 154ms→56ms（[#515]）。
- **性能**：搜索取行两段式优化，拼音搜索 p95 2932ms→155ms（[#492]）。
- **性能**：余额与净资产持久化缓存，总览读取从 ~88s 大幅下降（[#491]）。
- **性能**：新增 6 条覆盖索引，批量导入后自动重跑统计（[#490]）。

## [0.4.0] - 2026-09-04

### Added

- **报表**：新增期间筛选，三张报表卡随期间重算（[#411]）。
- **保险**：新增保单视图，支持保单档案的新建、编辑与软删除（[#360]）。
- **保险**：保单展示累计保费、现金流入与下期扣款日（[#363]）。
- **界面**：侧栏改为「记账 / 资产 / 洞察」三组（[#359]）。
- **概览**：新增「财务自由度」卡片（[#344]）。
- **定时计划**：新增自动执行，到期期次自动追补落账（[#307]、[#308]）。
- **投资**：基金申赎记账，按确认单录入金额与份额、赎回 FIFO 匹配（[#302]）。
- **投资**：输入 6 位代码自动拉取基金名称、类型与净值（[#301]）。
- **投资**：「同步持仓价格」股票与场外基金一起刷新（[#303]）。
- **投资**：无行情数据源的标的支持手动录价（[#291]）。
- **AI 导入**：新增基金查询与标的创建端点（[#304]）。
- **AI 导入**：新增标的搜索与幂等创建端点（[#294]、[#296]）。

### BREAKING

- **数据库 schema**：投资价格列刻度由「分」重定义为万分之一元，新增净值日期列。仅全新安装正确；**存量库直接升级会按 100 倍错读且缺列，不提供自动修复**（[#300]）。

### Changed

- **界面**：交易金额与月度收支图按六种交易类型语义着色（[#435]）。
- **报表**：分类下钻跳转随所选期间携带日期边界（[#412]）。
- **搜索**：金额区间筛选改按本位币分过滤（[#395]）。
- **分类**：删除名下有预算的分类明确拒绝并引导先删预算（[#355]）。
- **投资**：价格展示与录入升级为万分之一元刻度（[#300]）。
- **AI 导入**：契约注明价格例外——单价与现价以万分之一元为单位（[#298]）。
- **AI 导入**：入口提示词最小化为三步骨架（[#286]）。

### Fixed

- **稳定性**：修复写操作与行情同步期间界面永久卡死的跨线程死锁（[#364]、[#365]、[#369]）。
- **AI 导入**：修复导入后前端商户字典不自动刷新（[#331]）。
- **AI 导入**：引用不存在标的改返回 400 中文错误，批量导入降为逐行失败，AI 可自纠（[#295]）。
- **日志**：修复「打开日志目录」按钮始终报错（[#283]）。

## [0.3.0] - 2026-08-27

### Added

- **交易过滤**：交易页新增账户/日期/类型组合筛选与一键清除。
- **账户名下钻**：账户列可点击，跳转并按该账户过滤；转账行双向账户名各自可点。
- **搜索**：新增搜索视图，支持关键字、金额区间与日期范围组合筛选。
- **分页**：交易与投资标的列表改服务端分页，支持页大小切换。
- **备份**：新增文件级备份与恢复，支持保留上限与自动滚动清理。
- **导入**：批量导入按幂等键去重；新增按 id 全字段替换交易接口。
- **快捷键**：视图切换快捷键（Cmd/Ctrl+1..9）。
- **状态记忆**：持久化窗口位置/大小与各视图查看状态。

### Changed

- **外观**：主题定制——琥珀强调色、更大圆角、暗色分层；评估后决定留在 Naive UI。
- **日志**：数据库操作耗时日志上线，慢查询 warn 级。

### Fixed

- **分类**：修复界面无法显示外部新增的分类数据。
- **交易列表**：修复列宽被拉伸及备注溢出。
- **界面**：禁用 overscroll 橡皮筋，消除滚动白条。

## [0.2.0] - 2026-08-22

### Added

- **AI 导入**：新增提示词视图，可在应用内查看并一键复制 AI 导入入口提示词。

## [0.1.0] - 2026-08-22

### Added

- **账本**：首个可用版本——多币种账户、支出/收入/转账、分类管理、预算与报表。
- **投资**：投资账户与股票标的、买卖交易、FIFO 卖出匹配、东方财富全量同步。
- **AI 导入**：本地 HTTP API 供 AI 助手幂等写入账户/分类/交易，附 OpenAPI 文档。
- **计划交易**：定时交易模块（订阅/分期/转账）。
- **日志**：按天滚动日志，设置页可打开日志目录。
- **发布**：macOS DMG 构建，打 v* tag 自动发布 GitHub Release。

### Fixed

- **同步**：修复港股漏抓、进度条重置、启动崩溃、JPY 精度等问题。

<!-- 0.11.0 条目引用的 issue 链接（引用式链接，正文保持简洁） -->
[#1952]: https://github.com/asiazhang/ledger/issues/1952
[#1957]: https://github.com/asiazhang/ledger/issues/1957
[#1959]: https://github.com/asiazhang/ledger/issues/1959
[#1980]: https://github.com/asiazhang/ledger/issues/1980

[#1673]: https://github.com/asiazhang/ledger/issues/1673

[#1549]: https://github.com/asiazhang/ledger/issues/1549
[#1548]: https://github.com/asiazhang/ledger/issues/1548
[#1550]: https://github.com/asiazhang/ledger/issues/1550
[#1856]: https://github.com/asiazhang/ledger/issues/1856
[#283]: https://github.com/asiazhang/ledger/issues/283
[#286]: https://github.com/asiazhang/ledger/issues/286
[#291]: https://github.com/asiazhang/ledger/issues/291
[#294]: https://github.com/asiazhang/ledger/issues/294
[#295]: https://github.com/asiazhang/ledger/issues/295
[#296]: https://github.com/asiazhang/ledger/issues/296
[#298]: https://github.com/asiazhang/ledger/issues/298
[#300]: https://github.com/asiazhang/ledger/issues/300
[#301]: https://github.com/asiazhang/ledger/issues/301
[#302]: https://github.com/asiazhang/ledger/issues/302
[#303]: https://github.com/asiazhang/ledger/issues/303
[#304]: https://github.com/asiazhang/ledger/issues/304
[#307]: https://github.com/asiazhang/ledger/issues/307
[#308]: https://github.com/asiazhang/ledger/issues/308
[#331]: https://github.com/asiazhang/ledger/issues/331
[#344]: https://github.com/asiazhang/ledger/issues/344
[#355]: https://github.com/asiazhang/ledger/issues/355
[#359]: https://github.com/asiazhang/ledger/issues/359
[#360]: https://github.com/asiazhang/ledger/issues/360
[#363]: https://github.com/asiazhang/ledger/issues/363
[#364]: https://github.com/asiazhang/ledger/issues/364
[#365]: https://github.com/asiazhang/ledger/issues/365
[#369]: https://github.com/asiazhang/ledger/issues/369
[#395]: https://github.com/asiazhang/ledger/issues/395
[#411]: https://github.com/asiazhang/ledger/issues/411
[#412]: https://github.com/asiazhang/ledger/issues/412
[#435]: https://github.com/asiazhang/ledger/issues/435
[#490]: https://github.com/asiazhang/ledger/issues/490
[#491]: https://github.com/asiazhang/ledger/issues/491
[#492]: https://github.com/asiazhang/ledger/issues/492
[#496]: https://github.com/asiazhang/ledger/issues/496
[#500]: https://github.com/asiazhang/ledger/issues/500
[#513]: https://github.com/asiazhang/ledger/issues/513
[#515]: https://github.com/asiazhang/ledger/issues/515
[#526]: https://github.com/asiazhang/ledger/issues/526
[#559]: https://github.com/asiazhang/ledger/issues/559
[#560]: https://github.com/asiazhang/ledger/issues/560
[#561]: https://github.com/asiazhang/ledger/issues/561
[#566]: https://github.com/asiazhang/ledger/issues/566
[#582]: https://github.com/asiazhang/ledger/issues/582
[#584]: https://github.com/asiazhang/ledger/issues/584
[#570]: https://github.com/asiazhang/ledger/issues/570
[#571]: https://github.com/asiazhang/ledger/issues/571
[#572]: https://github.com/asiazhang/ledger/issues/572
[#573]: https://github.com/asiazhang/ledger/issues/573
[#574]: https://github.com/asiazhang/ledger/issues/574
[#601]: https://github.com/asiazhang/ledger/issues/601
[#602]: https://github.com/asiazhang/ledger/issues/602
[#603]: https://github.com/asiazhang/ledger/issues/603
[#611]: https://github.com/asiazhang/ledger/issues/611
[#617]: https://github.com/asiazhang/ledger/issues/617
[#618]: https://github.com/asiazhang/ledger/issues/618
[#650]: https://github.com/asiazhang/ledger/issues/650
[#647]: https://github.com/asiazhang/ledger/issues/647
[#651]: https://github.com/asiazhang/ledger/issues/651
[#653]: https://github.com/asiazhang/ledger/issues/653
[#692]: https://github.com/asiazhang/ledger/issues/692
[#693]: https://github.com/asiazhang/ledger/issues/693
[#694]: https://github.com/asiazhang/ledger/issues/694
[#695]: https://github.com/asiazhang/ledger/issues/695
[#696]: https://github.com/asiazhang/ledger/issues/696
[#697]: https://github.com/asiazhang/ledger/issues/697
[#698]: https://github.com/asiazhang/ledger/issues/698
[#826]: https://github.com/asiazhang/ledger/issues/826
[#644]: https://github.com/asiazhang/ledger/issues/644
[#712]: https://github.com/asiazhang/ledger/issues/712
[#713]: https://github.com/asiazhang/ledger/issues/713
[#714]: https://github.com/asiazhang/ledger/issues/714
[#804]: https://github.com/asiazhang/ledger/issues/804
[#827]: https://github.com/asiazhang/ledger/issues/827
[#839]: https://github.com/asiazhang/ledger/issues/839
[#842]: https://github.com/asiazhang/ledger/issues/842
[#843]: https://github.com/asiazhang/ledger/issues/843
[#846]: https://github.com/asiazhang/ledger/issues/846
[#845]: https://github.com/asiazhang/ledger/issues/845
[#847]: https://github.com/asiazhang/ledger/issues/847
[#848]: https://github.com/asiazhang/ledger/issues/848
[#855]: https://github.com/asiazhang/ledger/issues/855
[#856]: https://github.com/asiazhang/ledger/issues/856
[#857]: https://github.com/asiazhang/ledger/issues/857
[#859]: https://github.com/asiazhang/ledger/issues/859
[#858]: https://github.com/asiazhang/ledger/issues/858
[#860]: https://github.com/asiazhang/ledger/issues/860
[#861]: https://github.com/asiazhang/ledger/issues/861
[#862]: https://github.com/asiazhang/ledger/issues/862
[#863]: https://github.com/asiazhang/ledger/issues/863
[#864]: https://github.com/asiazhang/ledger/issues/864
[#834]: https://github.com/asiazhang/ledger/issues/834
[#836]: https://github.com/asiazhang/ledger/issues/836
[#831]: https://github.com/asiazhang/ledger/issues/831
[#884]: https://github.com/asiazhang/ledger/issues/884
[#893]: https://github.com/asiazhang/ledger/issues/893
[#894]: https://github.com/asiazhang/ledger/issues/894
[#849]: https://github.com/asiazhang/ledger/issues/849
[#1049]: https://github.com/asiazhang/ledger/issues/1049
[#1051]: https://github.com/asiazhang/ledger/issues/1051
[#897]: https://github.com/asiazhang/ledger/issues/897
[#920]: https://github.com/asiazhang/ledger/issues/920
[#928]: https://github.com/asiazhang/ledger/issues/928
[#935]: https://github.com/asiazhang/ledger/issues/935
[#937]: https://github.com/asiazhang/ledger/issues/937
[#939]: https://github.com/asiazhang/ledger/issues/939
[#940]: https://github.com/asiazhang/ledger/issues/940
[#977]: https://github.com/asiazhang/ledger/issues/977
[#981]: https://github.com/asiazhang/ledger/issues/981
[#1025]: https://github.com/asiazhang/ledger/issues/1025
[#1022]: https://github.com/asiazhang/ledger/issues/1022
[#1059]: https://github.com/asiazhang/ledger/issues/1059
[#1060]: https://github.com/asiazhang/ledger/issues/1060
[#1061]: https://github.com/asiazhang/ledger/issues/1061
[#1054]: https://github.com/asiazhang/ledger/issues/1054
[#1078]: https://github.com/asiazhang/ledger/issues/1078
[#1122]: https://github.com/asiazhang/ledger/issues/1122
[#1123]: https://github.com/asiazhang/ledger/issues/1123
[#1300]: https://github.com/asiazhang/ledger/issues/1300
[#1124]: https://github.com/asiazhang/ledger/issues/1124
[#1216]: https://github.com/asiazhang/ledger/issues/1216
[#1218]: https://github.com/asiazhang/ledger/issues/1218
[#1219]: https://github.com/asiazhang/ledger/issues/1219
[#1220]: https://github.com/asiazhang/ledger/issues/1220
[#1196]: https://github.com/asiazhang/ledger/issues/1196
[#1195]: https://github.com/asiazhang/ledger/issues/1195
[#1327]: https://github.com/asiazhang/ledger/issues/1327
[#1342]: https://github.com/asiazhang/ledger/issues/1342
[#1343]: https://github.com/asiazhang/ledger/issues/1343
[#1345]: https://github.com/asiazhang/ledger/issues/1345
[#1346]: https://github.com/asiazhang/ledger/issues/1346
[#1381]: https://github.com/asiazhang/ledger/issues/1381
[#1428]: https://github.com/asiazhang/ledger/issues/1428
[#1450]: https://github.com/asiazhang/ledger/issues/1450
[#1451]: https://github.com/asiazhang/ledger/issues/1451
[#1456]: https://github.com/asiazhang/ledger/issues/1456
[#1631]: https://github.com/asiazhang/ledger/issues/1631
[#1655]: https://github.com/asiazhang/ledger/issues/1655
[#1728]: https://github.com/asiazhang/ledger/issues/1728
[#1654]: https://github.com/asiazhang/ledger/issues/1654
[#1759]: https://github.com/asiazhang/ledger/issues/1759
[#1769]: https://github.com/asiazhang/ledger/issues/1769
[#1810]: https://github.com/asiazhang/ledger/issues/1810
[#1811]: https://github.com/asiazhang/ledger/issues/1811
[#1860]: https://github.com/asiazhang/ledger/issues/1860
[#1861]: https://github.com/asiazhang/ledger/issues/1861
[#1862]: https://github.com/asiazhang/ledger/issues/1862
[#1869]: https://github.com/asiazhang/ledger/issues/1869
[#1870]: https://github.com/asiazhang/ledger/issues/1870
[#1871]: https://github.com/asiazhang/ledger/issues/1871
[#1872]: https://github.com/asiazhang/ledger/issues/1872
[#1882]: https://github.com/asiazhang/ledger/issues/1882
[#1885]: https://github.com/asiazhang/ledger/issues/1885
[#1429]: https://github.com/asiazhang/ledger/issues/1429
[#1430]: https://github.com/asiazhang/ledger/issues/1430
[#1431]: https://github.com/asiazhang/ledger/issues/1431
[#1907]: https://github.com/asiazhang/ledger/issues/1907
[#1911]: https://github.com/asiazhang/ledger/issues/1911
[#1921]: https://github.com/asiazhang/ledger/issues/1921
[#1923]: https://github.com/asiazhang/ledger/issues/1923
[#1924]: https://github.com/asiazhang/ledger/issues/1924
[#1982]: https://github.com/asiazhang/ledger/issues/1982
[#1999]: https://github.com/asiazhang/ledger/issues/1999
[#2186]: https://github.com/asiazhang/ledger/issues/2186
[#2187]: https://github.com/asiazhang/ledger/issues/2187
[#2188]: https://github.com/asiazhang/ledger/issues/2188
[#2189]: https://github.com/asiazhang/ledger/issues/2189
[#2190]: https://github.com/asiazhang/ledger/issues/2190
[#2197]: https://github.com/asiazhang/ledger/issues/2197
[#2222]: https://github.com/asiazhang/ledger/issues/2222
[#2228]: https://github.com/asiazhang/ledger/issues/2228
[#2293]: https://github.com/asiazhang/ledger/issues/2293
[#2390]: https://github.com/asiazhang/ledger/issues/2390
[#2295]: https://github.com/asiazhang/ledger/issues/2295
