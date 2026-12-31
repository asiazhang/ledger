# ADR-0159: 分期计划支持锁定利息与扁平化「记账 · 更多」入口

- 状态：已接受
- 日期：2026-12-29
- 关联：ADR-0001（定时交易模型与单期单流水约束）、ADR-0023（订阅不可改价）、ADR-0042（设备级自动执行开关）、ADR-0063（组内收纳与固定键位带）、ADR-0116（功能开关）、ADR-0152（贷款独立成域，修订其决策 7 导航归属）

## 现行决策

### 1. `InstallmentPlan` 支持总待还锁定的消费分期利息

1. **维持与 `Loan` 的互斥边界**：本次扩展仅覆盖免息或**总待还锁定、不因提前还款减息**的消费分期（如信用卡账单分期、白条/花呗分期、消费品带息分期），不建专属 `debt` 账户、不支持 LPR 调息与提前还本减息；计息且需追踪剩余本金或拆本息落账的债务继续归 `Loan`（ADR-0152 决策 1）。
2. **存储与不可变契约**：
   - 保留 `total_amount_cents` 表示**总待还金额（本金 + 利息）**，新增迁移为 `installment_plans` 增加整数分列 `total_interest_cents`（默认 `0` 兼容存量；应用层与写入校验约束 `0 ≤ total_interest_cents < total_amount_cents`，不修改已发布的 `V003`）。
   - `CreateScheduledInput` 新增 `#[serde(default)] total_interest_cents: Option<i64>` 以保持反序列化向后兼容。
   - **创建后锁定不可改**：与 `amount_cents`、`total_amount_cents` 及 ADR-0023 不可改价原则一致，`total_interest_cents` 创建后不可编辑；编辑弹窗仅可改账户、分类、商户、备注，变更本金或利息须取消旧计划后新建。
3. **表单录入视角**：新建分期表单支持在 **「总利息 / 每期利息 / 总待还金额」** 之间等价互算，最终统一落库为整数分（`total_amount_cents` + `total_interest_cents`），不引入年化利率字段。
4. **落账与本息拆分展示不变量**：
   - **严守 ADR-0001 单期单流水**：每期执行仍只生成 **1 笔 `expense` 流水**（金额为该期总待还），不改造 `scheduled_transaction_occurrences.transaction_id` 一对一契约，确保银行卡/信用卡账单 1:1 对账。
   - **尾差拆分口径**：`total_amount_cents` 与 `total_interest_cents` 各自向下整除期数并把余数归最后一期；每期**展示本金 = 该期总金额 − 该期利息**，保证单期恒满足 `展示本金 + 展示利息 === 实际落账流水金额`，且各期合计精确等于总本金 / 总利息 / 总待还。

### 2. 移除「定时」外壳并扁平提升至「记账 · 更多」

1. **移除「定时」页签外壳，4 个平级视图归入「记账」组**：不再保留原「定时」多页签外壳页面，将 **`subscriptions`（订阅）、`installments`（分期）、`transfers`（定时转账）、`loans`（贷款）** 全部提升为 `bookkeeping` 组的一级可收纳视图（现 `app/views/scheduled/ScheduledView.tsx` 仅作按 `kind` 挂载的复用组件；修订 ADR-0152 决策 7 的「贷款归资产组」条款，以及 ADR-0063 的出厂收纳清单）。
2. **默认收纳顺序**：
   - `记账 · 更多`（`bookkeeping-more`）：**`订阅 | 分期 | 定时转账 | 贷款 | 商户`**；
   - `资产 · 更多`（`assets-more`）：**`物品 | 保单 | 实物资产 | 保司管理`**。
   - 各视图均可右键独立「移回侧栏」，仍严守 ADR-0063 每组主项 `≤ 3` 硬上限。
3. **路由兼容与返回路径**：
   - 保留旧路由 `scheduled`（含 `?tab=...`）自动重定向到对应的独立视图（缺省跳转 `subscriptions`）；
   - `loanDetail` 详情页返回目标保持为 `loans`（收纳态自动解析为 `bookkeeping-more?tab=loans`）。
   - 存量本地偏好 `sidebar_containment_lists` / `sidebar_group_orders` 由既有 `parseContainmentLists` 自然丢弃已退役的 `"scheduled"` 与原 `assets` 下的 `"loans"`，并将新成员纳入 `bookkeeping` 收纳列表，不另写一次性迁移脚本。
4. **功能开关与自动执行设置页签（ADR-0116）**：
   - 继续保留 `scheduled` 与 `loans` 两个独立开关，不拆细也不合并：`scheduled` 统一控制 `subscriptions` / `installments` / `transfers` 三个视图显隐，`loans` 独立控制 `loans` 显隐。
   - 设置页 `settings?tab=scheduled` 的页签显示名由「定时」改为 **「自动执行」**（保留内部路由 key `scheduled` 兼容跳转），且**只要 `scheduled` 或 `loans` 任一开启**即保持可见。
5. **自动执行状态提示收紧为图标 + Tooltip**：移除原全宽顶部横条 `scheduled-auto-exec-banner`；在订阅、分期、定时转账、贷款 4 个视图内改为紧凑的 **icon + tooltip** 展示自动执行开关状态，点击直达 `settings?tab=scheduled`。

## 理由

- 消费分期（如信用卡账单分期）的用户通常不愿为每笔消费单独建一个 `debt` 账户，且账单本身只给每期手续费或总待还金额；以整数分扩展 `InstallmentPlan` 既覆盖真实场景，又保住了 ADR-0001 单期单流水与 ADR-0152 贷款独立域的清晰边界。
- 贷款在用户心智中属于「每月按期记账/扣款」的记账域能力；若把贷款直接塞进「定时」页签，默认会出现「记账 · 更多 → 定时 → 贷款」三层页签嵌套。移除「定时」外壳并扁平提升后，所有周期性与债务扣款平铺在「记账 · 更多」一层即可直达，同时允许用户把高频项（如贷款或订阅）单独移回侧栏。

## 备选与否决

- **有息分期统一走 `Loan` 账户模型 / 彻底合并 `InstallmentPlan` 与 `Loan`**：前者强迫每笔消费分期建负债账户并拆两笔流水，体验过重；后者重写底层期次与交易关联模型，成本与风险过高，否决。
- **分期每期拆为两笔 `expense` 流水（本金 + 利息）**：违背 ADR-0001 单期单流水契约与 `transaction_id` 唯一外键，且破坏账单 1:1 对账，否决。
- **保留「定时」页面并将「贷款」作为第 4 个页签**：在 `记账 · 更多` 下产生三层页签嵌套，且无法单独提升某个高频视图到侧栏，否决。
- **将 `scheduled` 拆成 3 个独立功能开关 / 或合并 `loans` 进 `scheduled`**：前者引入本地偏好迁移与设置页膨胀，后者破坏存量 `"loans"` 独立开关语义，均否决。
- **保留 4 份全宽自动执行提示横条 / 或完全移除提示**：全宽横条在 4 个视图间重复占高显得喧宾夺主，完全移除则降低开关发现性；改为 icon + tooltip 兼顾清爽与可发现性。
