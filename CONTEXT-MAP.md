# CONTEXT-MAP — 领域词汇表地图

Ledger 的领域词汇表按自然域拆分：本文件列出全部分域、各自位置与彼此关系。**动手前先读本地图，再按改动主题选读相关分域词汇表与相关 ADR**（决策型叙述与 MVP 取舍归 `docs/adr/`，词汇表只保留定义、反直觉边界、禁用别名与 ADR 指针）。与代码行为冲突时，以代码为准并同步修正词汇表。

## 结构约定

- 全部分域文件**集中存放于 `docs/contexts/`**，不按源码目录散布（单个自然域横跨 `src/`、`src-tauri/src/` 与 `packages/`）；地图独自留在根目录作为唯一入口。
- **术语全库唯一**：任一术语只在一份分域文件中定义，各分域间以引用替代复制。
- **跨域共享术语归核心交易域**：多域消费的概念（Transaction、Amount Model、Transaction Kind Mapping、Category、Merchant、DefaultCurrency 等）只在核心交易域定义。
- **新增术语归属**：按自然域放入对应分域；多域共享概念进核心交易域；单列小域只接纳独立且边界清晰的概念。
- **极简词汇表准绳（四不进 + 坐标收敛）**：每词条收紧为 2–5 行，只留定义、禁用别名、反直觉口径陷阱与 ADR 指针。**四不进**：① 不进 ADR 理由/流程复述；② 不进代码可查清单（文件路径、函数名、字段清单、枚举值、DDL、公式与计数）；③ 不进非业务工程实现词（测试基建、UI 交互组件、壳层更新机制、爬虫内部 helper 归各自 ADR 与守门脚本）；④ 不进尚未落地的规划（只记已实现代码事实，规划留在 ADR）。ADR 现役落点保留域、crate 与模块/函数专名，不写文件路径与行号；历史对照可在注记中保留旧坐标原文并加注现役落点；已存在但未失真的历史坐标不做一次性迁移，漂移命中时随修订收敛。导航职责收口 `AGENTS.md`，语义职责收口词汇表。
- **前端壳内按域归位（ADR-0118）**：壳内域源码按自然域在 `src/` 下分目录（与后端业务域 crate 多数同名对应）；跨域壳件留在 `src/components/`、`src/composables/`、`src/stores/`（stores 根仅存四件），通用件归 `packages/`，视图与路由留在 `src/views/` 与 `src/router/`。
- 一致性校验由 `scripts/check-docs.sh` 守门，挂入 `scripts/check.sh`。

## 分域一览

| # | 分域 | 文件 | 条目主题 |
|---|------|------|----------|
| 1 | 核心交易 | [`docs/contexts/CONTEXT-core.md`](docs/contexts/CONTEXT-core.md) | Transaction、InvolvingAccount、出资账户、出资项（Funding）、购买项（Purchase Line）、Amount Model、Transaction Kind Mapping、债权债务往来（借出/借入）、Category、Merchant、DefaultCurrency、TransactionSearch、报表下钻口径、来源列 |
| 2 | 定时计划 | [`docs/contexts/CONTEXT-scheduled-plans.md`](docs/contexts/CONTEXT-scheduled-plans.md) | ScheduledTransaction、InstallmentPlan、Subscription、SubscriptionSpend、ScheduledTransfer、Occurrence、Auto Execution |
| 3 | 投资域 | [`docs/contexts/CONTEXT-investment.md`](docs/contexts/CONTEXT-investment.md) | Holding、QuantityTolerance、时点持仓（AsOfHolding）、基金转换（Conversion）、份额调整（Split）、现金分红（Dividend）、红利再投（DividendReinvestment）、InvestedInstrument、盈亏涨跌色；PortfolioValueTrend、NetWorth、InvestableAssets、FinancialFreedom、跨账本投资汇总、投资概览、盈亏展示口径、已实现盈亏、已实现收益、累计收益、资金加权收益率、期初存量；Instrument、市场（Market）、MarketPrice、PriceHistory、价格通道（PriceChannel）、价格恒定标的、FxRateHistory、手动报价、价格刻度、InstrumentInfoSync |
| 4 | AI 导入 | [`docs/contexts/CONTEXT-ai-import.md`](docs/contexts/CONTEXT-ai-import.md) | AI API、AI 记账、AIReadbackVerification、AICleanupDeletion、AICleanupModify、ImportDedup、IdempotencyKey、BlackHoleAccount |
| 5 | 参考数据与设置 | [`docs/contexts/CONTEXT-reference-settings.md`](docs/contexts/CONTEXT-reference-settings.md) | Reference Data、ExchangeRate、信用卡档案（Credit Terms）、账户归档（Account Archive）、BalanceAdjustment、AppSettings、轻量设置项、LedgerLevelSetting、功能开关、账本（Book）、账本指纹（Book Fingerprint）、DataLocation |
| 6 | 备份与数据文件 | [`docs/contexts/CONTEXT-backup-datafiles.md`](docs/contexts/CONTEXT-backup-datafiles.md) | Backup、Restore、RestoreSafetyBackup、更新前备份（PreUpdateBackup）、ManagedBackup、BackupRetentionLimit、AutoBackup、加密模式、主口令、解锁、自动解锁 |
| 7 | 多端同步 | [`docs/contexts/CONTEXT-sync.md`](docs/contexts/CONTEXT-sync.md) | Sync、Transport、OpLog、DomainCommand、Replay、DeviceId、TotalOrder、SubjectStamp、OccurrenceKey、ParkedOp、Checkpoint、StreamPosition、SyncEnvelope、SyncBoundary、SyncDatabase |
| 8 | 物品 | [`docs/contexts/CONTEXT-item.md`](docs/contexts/CONTEXT-item.md) | Item、DailyUsageCost |
| 9 | 预算 | [`docs/contexts/CONTEXT-budget.md`](docs/contexts/CONTEXT-budget.md) | Budget、BudgetProgress、AnnualBudgetTotal、BudgetAnnualSummary |
| 10 | 保险 | [`docs/contexts/CONTEXT-insurance.md`](docs/contexts/CONTEXT-insurance.md) | Policy、Insurer、Premium、PolicyInflow、PolicyReference |
| 11 | 实物资产 | [`docs/contexts/CONTEXT-physical-asset.md`](docs/contexts/CONTEXT-physical-asset.md) | PhysicalAsset、Valuation、Disposal |
| 12 | 储蓄目标 | [`docs/contexts/CONTEXT-savings-goal.md`](docs/contexts/CONTEXT-savings-goal.md) | 储蓄目标（SavingsGoal）、关联账户、蓄水进度、达成与归档 |
| 13 | 养老规划 | [`docs/contexts/CONTEXT-pension.md`](docs/contexts/CONTEXT-pension.md) | 养老档案（PensionProfile）、基本养老金（BasicPension）、灵活就业续交（FlexibleEmploymentContribution）、个人养老储蓄（PersonalRetirementSavings）、退休前月支出预估（EstimatedPreRetirementMonthlyExpense）、支出覆盖率（ExpenseCoverageRate）、养老缺口（PensionGap） |
| 14 | 贷款 | [`docs/contexts/CONTEXT-loan.md`](docs/contexts/CONTEXT-loan.md) | 贷款（Loan）、银行口径还款、建档三路径、期次重算、对账异常与宽容删除 |

## 域间关系

关系即归属逻辑——术语按「谁定义、谁消费」归域，此处只保留归属箭头与跨域边：

- **核心交易是被所有域消费的底座**：Transaction、Amount Model、Transaction Kind Mapping、Category、Merchant、DefaultCurrency 均只在核心域定义，其余各域写入最终落为核心域交易流水或以其为基准。
- **商户（Merchant）→ 核心交易定义、三域消费**：作为参考字典（ADR-0028）由核心交易引用，供定时计划（分期/订阅，保单缴费除外，ADR-0051）与 AI 导入识别复用或即建。
- **定时计划 → 核心交易**：ScheduledTransaction 三种形态作为模板按期次（Occurrence）生成核心域流水（ADR-0001）。
- **投资域 → 核心交易 + 预算**：`buy`/`sell`/`convert`/`split`/`dividend` 消费核心域 kind 与出资账户归因（ADR-0038、ADR-0096、ADR-0099、ADR-0106、ADR-0109），折算消费 DefaultCurrency 与 FxRateHistory；FinancialFreedom 以 InvestableAssets 为分子、消费预算域 AnnualBudgetTotal 为分母（ADR-0048）；CrossBookInvestmentSummary 为账本「不跨本汇总」下的唯一跨本例外（ADR-0114）。
- **AI 导入 → 核心交易 + 参考数据 + 投资域**：经 AI API 幂等写入参考数据、投资标的（按真实代码解析，ADR-0081）与核心域流水；ImportDedup / IdempotencyKey 守去重契约，AIReadbackVerification 按 InvolvingAccount 与余额缓存对账，BlackHoleAccount 归本域。
- **参考数据与设置 → 被核心交易引用、与备份相邻**：Reference Data 被核心域以外键引用；当期汇率（ExchangeRate）服务当期折算（历史与流水走 FxRateHistory）；AppSettings 承载备份调度状态；账本与账本注册表住库外引导文件（ADR-0089）；信用卡档案与账户归档不进任何金额口径（ADR-0119、ADR-0142）。
- **备份与数据文件 ↔ 各域相邻而不交叉**：Backup/Restore 为文件级双库整库快照通道（ADR-0139），与 AI 导入、行情同步互不交叉，不迁移界面状态与设备偏好，按账本指纹归属（ADR-0144）。
- **物品（单列小域）→ 挂靠核心交易**：自包含耐用实物使用成本，创建唯一入口必挂一笔核心域 `expense` 交易（单向溯源指针，ADR-0014）。
- **预算（单列小域）→ 核心交易**：Budget 挂支出分类设永久滚动上限（ADR-0029、ADR-0052），跨域输出 AnnualBudgetTotal 供投资域财务自由度作分母（ADR-0048）。
- **保险（单列小域）→ 核心交易 + 定时计划**：Policy 为静态合同档案，缴费复用订阅生成 `expense` 保费（不挂商户），理赔等记 `income`；保司为本域独立字典（ADR-0051）。
- **多端同步 → 经写入接缝重放各域语义命令**：载荷即各域既有写入命令（ADR-0091），元数据落独立 `sync.db`（ADR-0139）；SyncEnvelope 复用备份加密模式与主口令。
- **实物资产（单列小域）→ 核心交易（只消费不产流水）**：与物品域按「是否跟踪市值」互斥分家，在持估值经 Amount 接缝计入净资产（ADR-0064）。
- **储蓄目标（单列小域）→ 核心交易 + 定时计划**：纯虚拟归集视图，已存为关联真实账户余额的本位币汇总（外币按当期汇率折算、投资含持仓市值），活跃互斥、归档快照冻结并释放占用，月存只计目标外转入的 ScheduledTransfer，与预算独立（ADR-0133 修订）。
- **养老规划（单列小域）→ 核心交易 + 参考数据与设置 + 储蓄目标（只读消费、零反向依赖）**：单账本单例配置（ADR-0146），基本养老金绝不进净资产；个人养老储蓄仅关联储蓄目标、只汇总 `active` 目标并按当期汇率折 CNY，首次建档参考近 12 个月净支出预填，有缺口时单向引导新建储蓄目标，显式保存入多端同步 OpLog。
- **贷款（单列小域）→ 核心交易 + 参考数据**：1 贷款 ↔ 1 专属债务账户，剩余本金由债务余额唯一回答；还款按银行口径同事务落 transfer 与 expense 两腿并挂来源引用，调息与提前还款只重算未还期次（ADR-0152）。
