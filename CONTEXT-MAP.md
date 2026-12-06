# CONTEXT-MAP — 领域词汇表地图

Ledger 的领域词汇表按自然域拆分：本文件列出全部分域、各自位置与彼此关系。**动手前先读本地图，再按改动主题选读相关分域词汇表与相关 ADR**（决策型叙述与 MVP 取舍归 `docs/adr/`，词汇表只保留定义、边界与 ADR 指针）。与代码行为冲突时，以代码为准并同步修正词汇表。

## 结构约定

- 全部分域文件**集中存放于 `docs/contexts/`**，不按源码目录散布（单个自然域横跨 `src/`、`src-tauri/src/` 与 `packages/`）；地图独自留在根目录作为唯一入口。
- **术语全库唯一**：任一术语只在一份分域文件中定义，各分域间以引用替代复制。
- **跨域共享术语归核心交易域**：多域消费的概念（Transaction、Amount Model、Transaction Kind Mapping、Category、Merchant、DefaultCurrency 等）只在核心交易域定义。
- **新增术语归属**：按自然域放入对应分域；多域共享概念进核心交易域；单列小域只接纳独立且边界清晰的概念。
- **代码可查事实不进文档（三层标尺 + ADR 坐标收敛）**：**甲类删**（文件路径、函数名、参数名、字段清单、DDL、正则、代码可推导公式等）；**乙类留**（作为术语本体的表/视图/事件/信号/接缝/列名专名，不复述结构）；**丙类留**（闭集性、口径归属、边界与动机等纯语义）。ADR 现役落点保留域、crate 与模块/函数专名，不写文件路径与行号；历史对照可在注记中保留旧坐标原文并加注现役落点；已存在但未失真的历史坐标不做一次性迁移，漂移命中时随修订收敛。导航职责收口 `AGENTS.md`，语义职责收口词汇表。
- **前端壳内按域归位（ADR-0118）**：壳内域源码按自然域在 `src/` 下分目录（与后端业务域 crate 多数同名对应）；跨域壳件留在 `src/components/`、`src/composables/`、`src/stores/`（stores 根仅存四件），通用件归 `packages/`，视图与路由留在 `src/views/` 与 `src/router/`。
- 一致性校验由 `scripts/check-docs.sh` 守门，挂入 `scripts/check.sh`。

## 分域一览

| # | 分域 | 文件 | 条目主题 |
|---|------|------|----------|
| 1 | 核心交易 | [`docs/contexts/CONTEXT-core.md`](docs/contexts/CONTEXT-core.md) | Transaction、写入协议（Write Protocol）、TransactionInput 装配器、InvolvingAccount、受影响账户、出资账户、出资项（Funding）、来源订单号（Source Order No）、购买项（Purchase Line）、Amount Model、Transaction Kind Mapping、债权债务往来（借出/借入）、Category、Merchant、DefaultCurrency、TransactionSearch、耗时日志、慢查询、错误码、数字分组、失效信号 |
| 2 | 定时计划 | [`docs/contexts/CONTEXT-scheduled-plans.md`](docs/contexts/CONTEXT-scheduled-plans.md) | ScheduledTransaction 及三种业务形态（InstallmentPlan / Subscription / ScheduledTransfer）、SubscriptionSpend、Occurrence、Plan Lifecycle、Timing、Counterparty（已废弃）、Recurrence Rule、Failure Policy、Auto Execution（自动执行·追补） |
| 3 | 投资域（三卷：交易与持仓 / 资产与收益 / 标的与价格） | [`docs/contexts/CONTEXT-investment.md`](docs/contexts/CONTEXT-investment.md)、[`docs/contexts/CONTEXT-investment-aggregates.md`](docs/contexts/CONTEXT-investment-aggregates.md)、[`docs/contexts/CONTEXT-investment-prices.md`](docs/contexts/CONTEXT-investment-prices.md) | Holding、QuantityTolerance、时点持仓（AsOfHolding）、Investment、Unwind、共享守卫（SharedGuard）、基金转换（Conversion）、份额调整（Split）、现金分红（Dividend）、红利再投（DividendReinvestment）、投资明细页签、TransactionTrade、TransactionConvert、InvestedInstrument；PortfolioValueTrend、NetWorth、InvestableAssets、FinancialFreedom、跨账本投资汇总（CrossBookInvestmentSummary）、投资概览（InvestmentOverview）、盈亏展示口径、已实现盈亏（RealizedPnl）、已实现收益（RealizedGain）、累计收益（CumulativePnl）、资金加权收益率（MoneyWeightedReturn）、期初存量（OpeningBalance）；Instrument、市场（Market）、MarketPrice、PriceHistory、价格通道（PriceChannel）、价格恒定标的、FxRateHistory、自建标的、手动报价、行情接入（QuoteAdoption）、行情批量取数（BulkQuoteFetch）、取数单元、源畸形、取数尾部契约、通道束（SyncFetchChannels）、周点落库、价格刻度、InstrumentSync（已退役）、InstrumentInfoSync、价格历史后台补全、价格过期提示、价格失效信号 |
| 4 | AI 导入 | [`docs/contexts/CONTEXT-ai-import.md`](docs/contexts/CONTEXT-ai-import.md) | AI API、AI 记账、AIReadbackVerification、AICleanupDeletion、AICleanupModify、ImportDedup、IdempotencyKey、BlackHoleAccount、AIPrompt、知识索引、分域知识节 |
| 5 | 参考数据与设置 | [`docs/contexts/CONTEXT-reference-settings.md`](docs/contexts/CONTEXT-reference-settings.md) | Reference Data、ExchangeRate（当期汇率）、信用卡档案（Credit Terms）、账户归档（Account Archive）、BalanceAdjustment、Appearance、界面语言、应用名称、金额隐私模式、AppSettings、轻量设置项、功能开关、LedgerLevelSetting、日志等级、账本（Book）、账本指纹（Book Fingerprint）、DataLocation |
| 6 | 备份与数据文件 | [`docs/contexts/CONTEXT-backup-datafiles.md`](docs/contexts/CONTEXT-backup-datafiles.md) | Backup、Restore、RestoreSafetyBackup、更新前备份（PreUpdateBackup）、BackupDirectory、BackupRetentionLimit、BackupPruning、ManagedBackup、ManualBackup、BackupTrigger、AutoBackup、加密模式、形态转换、主口令、口令强度、解锁、自动解锁、启动失败恢复、Schema 漂移守卫、原位重引导、DirtyMarker |
| 7 | 界面状态与交互 | [`docs/contexts/CONTEXT-ui-interaction.md`](docs/contexts/CONTEXT-ui-interaction.md) | TransactionFilter、客户端切片分页、数据期间边界、时间范围快捷选择、ModalIntent、TransactionModalState、RowContextMenu、字段错误态、Loadable、最新胜出、GlobalBusyBar、ScheduledPlanList、形态转换编排、WindowState、ViewState、会话内保留、视图偏好、侧栏分组、组内收纳、窗口分级、输入轴、导航抽屉、记一笔悬浮按钮、系统返回语义、桌面专属管理动作、ViewShortcut、CreateShortcut、翻页快捷键、周期步进快捷键、Overlay Suppression、弹层关闭语义、对话框排版、盈亏涨跌色、表格列形态、ESC 键语义、原生右键菜单、界面文本不可选、拼音可搜下拉、报表年份筛选（已退役）、分类下钻、商户排行下钻、持仓下钻、来源列、实体定位参数、样式方案、Design Tokens |
| 8 | 物品 | [`docs/contexts/CONTEXT-item.md`](docs/contexts/CONTEXT-item.md) | Item、source_transaction_id、DailyUsageCost、创建语义 |
| 9 | 预算 | [`docs/contexts/CONTEXT-budget.md`](docs/contexts/CONTEXT-budget.md) | Budget（ADR-0052）、BudgetPeriod、BudgetProgress（ADR-0029）、AnnualBudgetTotal、BudgetAnnualSummary |
| 10 | 保险 | [`docs/contexts/CONTEXT-insurance.md`](docs/contexts/CONTEXT-insurance.md) | Policy（保单）、Insurer（保险公司）、Premium（保费）、PolicyInflow（保单现金流入）、PolicyReference（保单引用）、保单视角统计（ADR-0051、ADR-0082） |
| 11 | 实物资产 | [`docs/contexts/CONTEXT-physical-asset.md`](docs/contexts/CONTEXT-physical-asset.md) | PhysicalAsset（实物资产）、Valuation（估值）、ValuationHistory（估值历史）、Disposal（处置）（ADR-0064） |
| 12 | 测试基础设施 | [`docs/contexts/CONTEXT-testing.md`](docs/contexts/CONTEXT-testing.md) | 测试三层与权威层、壳三件套、接线证明、错误码契约代表（ADR-0087）；invoke 测试接缝、defaults 表、overrides 表、未命中报错、参考数据预热、清理四件套、mock 调用记录清理、媒体查询测试接缝、消息替身稳定实例、测试环境分域、测试不挂样式插件、单测墙钟预算、通道线格式替身、源码扫描掩码器具、守门挂载登记、守门接线测试；注释禁令四分类（ADR-0145）；测试暂存目录、进程级现场隔离、独立测试二进制、读快照探针、文件库测试模板、op 写失败注入、目录级测试薄壳、组件测试数据工厂、行为等价判据（ADR-0085）；断言强度、零击杀测试、存活变异体、等价变异体（ADR-0137）、双断言、矩阵、存在性断言；测试世界、步骤输入工厂、步骤动词、快照分组、公开写入口（ADR-0086）；性能基准、计数型渲染守门、替身后端、浏览器开发模式（ADR-0143） |
| 13 | 多端同步 | [`docs/contexts/CONTEXT-sync.md`](docs/contexts/CONTEXT-sync.md) | Sync、Transport、OpLog、DomainCommand、Replay、重放注册表（Replay Registry）、DeviceId、TotalOrder、OccurrenceKey、ParkedOp、Checkpoint、StreamPosition（位点）、SyncEnvelope、SyncBoundary（ADR-0091）、SyncDatabase（ADR-0139）、SyncTrigger、SyncRound、SessionEnvelope |
| 14 | 应用更新 | [`docs/contexts/CONTEXT-app-update.md`](docs/contexts/CONTEXT-app-update.md) | 自动更新（Auto Update）、更新检查、更新清单、更新工件、更新签名（ADR-0124） |
| 15 | 储蓄目标 | [`docs/contexts/CONTEXT-savings-goal.md`](docs/contexts/CONTEXT-savings-goal.md) | 储蓄目标（SavingsGoal）、目标账户、蓄水进度、预计达成时间（ETA）、所需月存、达成与归档（ADR-0133） |
| 16 | 养老规划 | [`docs/contexts/CONTEXT-pension.md`](docs/contexts/CONTEXT-pension.md) | 养老档案（PensionProfile）、养老估算（PensionEstimate）、基本养老金（BasicPension）、个人养老储蓄（PersonalPensionSavings）、退休替代率（ReplacementRate）、养老缺口（PensionGap）（ADR-0146） |

## 域间关系

关系即归属逻辑——术语按「谁定义、谁消费」归域，此处只保留归属箭头与跨域边：

- **核心交易是被所有域消费的底座**：Transaction、Amount Model、Transaction Kind Mapping、Category、Merchant、DefaultCurrency 及失效信号家族术语均只在核心域定义，其余各域写入最终落为核心域交易流水或以其为基准。
- **商户（Merchant）→ 核心交易定义、三域消费**：作为参考字典（ADR-0028）由核心交易引用，供定时计划（分期/订阅，保单缴费除外，ADR-0082）与 AI 导入识别复用或即建。
- **定时计划 → 核心交易**：ScheduledTransaction 三种形态作为模板按期次（Occurrence）生成核心域流水（ADR-0024）。
- **投资域 → 核心交易 + 预算**：`buy`/`sell`/`convert`/`split`/`dividend` 消费核心域 kind 与出资账户归因（ADR-0038、ADR-0096、ADR-0099、ADR-0106、ADR-0109），折算消费 DefaultCurrency 与 FxRateHistory；FinancialFreedom 以 InvestableAssets 为分子、消费预算域 AnnualBudgetTotal 为分母（ADR-0048）；CrossBookInvestmentSummary 为账本「不跨本汇总」下的唯一跨本例外（ADR-0114）。
- **AI 导入 → 核心交易 + 参考数据 + 投资域**：经 AI API 幂等写入参考数据、投资标的（按真实代码解析，ADR-0081）与核心域流水；ImportDedup / IdempotencyKey 守去重契约，AIReadbackVerification 按 InvolvingAccount 与余额缓存对账，BlackHoleAccount 归本域。
- **参考数据与设置 → 被核心交易引用、与备份相邻**：Reference Data 被核心域以外键引用；当期汇率（ExchangeRate）服务当期折算（历史与流水走 FxRateHistory）；AppSettings 承载备份调度状态（AutoBackup / DirtyMarker）；账本与账本注册表住库外引导文件（ADR-0089）；信用卡档案与账户归档不进任何金额口径（ADR-0119、ADR-0142）。
- **备份与数据文件 ↔ 各域相邻而不交叉**：Backup/Restore 为文件级双库整库快照通道（ADR-0139），与 AI 导入、行情同步互不交叉，不迁移界面状态与设备偏好，按账本指纹归属（ADR-0144）。
- **界面状态与交互 → 只读消费各域**：纯界面层状态不持业务数据，跨域边一律只读（参考数据就绪、定时计划操作、来源列反查、拼音可搜下拉与交易搜索同源 ADR-0027、功能开关收窄入口不改收纳清单 ADR-0116）。
- **物品（单列小域）→ 挂靠核心交易**：自包含耐用实物使用成本，创建唯一入口必挂一笔核心域 `expense` 交易（单向溯源指针，ADR-0025）。
- **预算（单列小域）→ 核心交易**：Budget 挂支出分类设永久滚动上限（ADR-0029、ADR-0052），跨域输出 AnnualBudgetTotal 供投资域财务自由度作分母（ADR-0048）。
- **保险（单列小域）→ 核心交易 + 定时计划**：Policy 为静态合同档案，缴费复用订阅生成 `expense` 保费（不挂商户），理赔等记 `income`；保司为本域独立字典（ADR-0051、ADR-0082）。
- **测试基础设施 → 替身与步骤层消费各域**：只定义替身接线、清理、造数与断言判据（ADR-0085、ADR-0086、ADR-0087），不持各域业务语义。
- **多端同步 → 经写入接缝重放各域语义命令**：载荷即各域既有写入命令（ADR-0091），元数据落独立 `sync.db`（ADR-0139）；SyncEnvelope 复用备份加密模式与主口令。
- **实物资产（单列小域）→ 核心交易（只消费不产流水）**：与物品域按「是否跟踪市值」互斥分家，在持估值经 Amount 接缝计入净资产（ADR-0064）。
- **应用更新（单列小域）→ 壳层机制，与备份域相邻**：不持账本语义（ADR-0111），安装前触发备份域更新前备份，偏好落轻量设置项（ADR-0124）。
- **储蓄目标（单列小域）→ 核心交易 + 定时计划**：进度即专属 `other` 账户余额，蓄水/取出走既有 `transfer` / `expense`，月存复用 ScheduledTransfer，与预算独立（ADR-0133）。
- **养老规划（单列小域）→ 核心交易 + 参考数据与设置 + 投资域 + 预算 + 储蓄目标（只读消费、零反向依赖）**：单账本单例配置（ADR-0146），基本养老金绝不进净资产；个人养老储蓄以三互斥模式只读聚合账户、储蓄目标与可投资资产并按当期汇率折算 CNY，可选参考年度预算折月并单向引导新建储蓄目标，显式保存入多端同步 OpLog。
