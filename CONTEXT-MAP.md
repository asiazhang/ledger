# CONTEXT-MAP — 领域词汇表地图

Ledger 的领域词汇表按自然域拆分。**动手前按改动主题选读相关分域词汇表与对应 ADR**；与代码冲突时以代码为准并同步修正。

## 结构约定

- 全部分域文件集中存放于 `docs/contexts/`，本文件为唯一入口；术语全库唯一，跨域共享术语只在核心交易域定义。
- **极简准绳（四不进）**：每词条 2–5 行，只留定义、禁用别名、反直觉口径陷阱与 ADR 指针。① 不复述 ADR 理由与过程；② 不列代码可查字段/枚举/公式/计数/路径；③ 不收非业务工程实现；④ 不提前写未落地规划。
- **前端归位（ADR-0157）**：桌面/移动前端源码统一在仓根 `app/`（`nsh.json`、`ext/`、`locales/`、`assets/` 同在仓根）。
- 一致性由 `scripts/check-docs.sh` 守门。

## 分域一览

| # | 分域 | 文件 | 条目主题 |
|---|------|------|----------|
| 1 | 核心交易 | [`docs/contexts/CONTEXT-core.md`](docs/contexts/CONTEXT-core.md) | Transaction、InvolvingAccount、出资账户、出资项（Funding）、购买项（Purchase Line）、Amount Model、Transaction Kind Mapping、债权债务往来、Category、Merchant、DefaultCurrency、TransactionSearch、报表下钻口径、来源列 |
| 2 | 定时计划 | [`docs/contexts/CONTEXT-scheduled-plans.md`](docs/contexts/CONTEXT-scheduled-plans.md) | ScheduledTransaction、InstallmentPlan、Subscription、SubscriptionSpend、ScheduledTransfer、Occurrence、Auto Execution |
| 3 | 投资域 | [`docs/contexts/CONTEXT-investment.md`](docs/contexts/CONTEXT-investment.md) | Holding、QuantityTolerance、时点持仓、Conversion、Split、Dividend、DividendReinvestment、InvestedInstrument、盈亏涨跌色；PortfolioValueTrend、NetWorth、InvestableAssets、FinancialFreedom、跨账本投资汇总、投资概览、盈亏展示口径、RealizedPnl、RealizedGain、CumulativePnl、MoneyWeightedReturn、OpeningBalance；Instrument、Market、MarketPrice、PriceHistory、PriceChannel、价格恒定标的、FxRateHistory、手动报价、PriceScale、InstrumentInfoSync |
| 4 | AI 导入 | [`docs/contexts/CONTEXT-ai-import.md`](docs/contexts/CONTEXT-ai-import.md) | AI API、AI 工具、模型白名单、思考等级、会话临时令牌、终止会话运行态、写入门控、AI 记账、AIReadbackVerification、AICleanupDeletion、AICleanupModify、ImportDedup、IdempotencyKey、BlackHoleAccount |
| 5 | 参考数据与设置 | [`docs/contexts/CONTEXT-reference-settings.md`](docs/contexts/CONTEXT-reference-settings.md) | Reference Data、ExchangeRate、信用卡档案、账户归档、BalanceAdjustment、AppSettings、轻量设置项、界面主题、文字大小、LedgerLevelSetting、功能开关、账本（Book）、演示账本、账本指纹、DataLocation |
| 6 | 备份与数据文件 | [`docs/contexts/CONTEXT-backup-datafiles.md`](docs/contexts/CONTEXT-backup-datafiles.md) | Backup、Restore、RestoreSafetyBackup、PreUpdateBackup、ManagedBackup、BackupRetentionLimit、AutoBackup、加密模式、主口令、解锁、自动解锁 |
| 7 | 多端同步 | [`docs/contexts/CONTEXT-sync.md`](docs/contexts/CONTEXT-sync.md) | Sync、Transport、ChannelSecret、SyncPassphrase、DeviceId、TotalOrder、OccurrenceKey、Checkpoint、SyncEnvelope、SyncBoundary |
| 8 | 物品 | [`docs/contexts/CONTEXT-item.md`](docs/contexts/CONTEXT-item.md) | Item、DailyUsageCost |
| 9 | 预算 | [`docs/contexts/CONTEXT-budget.md`](docs/contexts/CONTEXT-budget.md) | Budget、BudgetProgress、AnnualBudgetTotal、BudgetAnnualSummary |
| 10 | 保险 | [`docs/contexts/CONTEXT-insurance.md`](docs/contexts/CONTEXT-insurance.md) | Policy、Insurer、Premium、PolicyInflow、PolicyReference |
| 11 | 实物资产 | [`docs/contexts/CONTEXT-physical-asset.md`](docs/contexts/CONTEXT-physical-asset.md) | PhysicalAsset、Valuation、Disposal |
| 12 | 储蓄目标 | [`docs/contexts/CONTEXT-savings-goal.md`](docs/contexts/CONTEXT-savings-goal.md) | SavingsGoal、关联账户、蓄水进度、达成与归档 |
| 13 | 养老规划 | [`docs/contexts/CONTEXT-pension.md`](docs/contexts/CONTEXT-pension.md) | PensionProfile、BasicPension、FlexibleEmploymentContribution、PersonalRetirementSavings、EstimatedPreRetirementMonthlyExpense、ExpenseCoverageRate、PensionGap |
| 14 | 贷款 | [`docs/contexts/CONTEXT-loan.md`](docs/contexts/CONTEXT-loan.md) | Loan、银行口径还款、建档三路径、期次重算、对账异常与宽容删除 |

## 域间关系

- **核心交易为全库底座**：各域写入最终落为核心域交易流水或以其口径为基准。
- **商户（核心交易）** → 被定时计划（保单缴费除外，ADR-0051）与 AI 导入复用或即建（ADR-0028）。
- **定时计划 → 核心交易**：三类模板按期次生成流水（ADR-0001）。
- **投资域 → 核心交易 + 预算**：投资 kind 消费核心域模型与出资账户（ADR-0038/0096/0099/0106/0109）；`FinancialFreedom` 以 `AnnualBudgetTotal` 为分母（ADR-0048）；跨账本投资汇总是唯一跨本例外（ADR-0114）。
- **AI 导入 → 核心交易 + 参考数据 + 投资域**：经 AI API 幂等写入流水、参考数据与标的（ADR-0081/0090）；`BlackHoleAccount` 归本域。
- **参考数据与设置 ↔ 核心交易 / 备份**：提供外键字典、当期汇率与 `AppSettings`；账本注册表住库外引导文件（ADR-0089）；信用卡档案与归档不进金额口径（ADR-0119/0142）。
- **备份与数据文件 ↔ 各域正交**：单库 `ledger.db` 文件级快照（ADR-0007/0139），按账本指纹归属（ADR-0144），不含设备偏好。
- **多端同步 → 单库行级增量复制**：基于 `ledger.db` 触发器捕获与 `row_sync` v3 按设备分片同步（ADR-0091/0139/0151/0153），强制独立同步口令加密（与本地库主口令解耦）。
- **物品 → 核心交易**：创建必挂一笔 `expense` 单向溯源指针（ADR-0014）。
- **预算 → 核心交易**：永久滚动上限（ADR-0029/0052），向投资域输出 `AnnualBudgetTotal`。
- **保险 → 核心交易 + 定时计划**：静态档案；缴费复用订阅（不挂商户），理赔记 `income`（ADR-0051）。
- **实物资产 → 核心交易**：与物品互斥，只消费不产流水，在持估值计入净资产（ADR-0064）。
- **储蓄目标 → 核心交易 + 定时计划**：纯虚拟多账户归集，活跃互斥、归档冻结快照并释放占用，与预算独立（ADR-0133）。
- **养老规划 → 核心交易 + 参考数据 + 储蓄目标（只读）**：单例档案，基本养老金不进净资产，个人储蓄仅关联活跃储蓄目标（ADR-0146）。
- **贷款 → 核心交易 + 参考数据**：1 贷款 ↔ 1 专属债务账户，银行口径双腿还款，只重算未还期次（ADR-0152）。
