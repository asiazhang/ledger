# 预算

> 前置：先读 `GET /api/v1/knowledge`（基座）。

- **周期与唯一性**：`period` 为 `monthly`（缺省）或 `yearly`；仅支出（`expense`）分类可设预算，同一 `(category_id, period)` 仅允许一条未删除预算。
- **更新边界**：`PUT /api/v1/budgets/{id}` 仅改金额与可选 `period`（缺省保持原值），不可变更 `category_id`。
- **删除语义**：`DELETE /api/v1/budgets/{id}` 软删除且**不校验存在性**——对不存在或已删除的 ID 静默返回 `204 No Content`。需要确认目标是否存在时，先调 `GET /api/v1/budgets` 核对。
- **进度与汇总口径**：
  - `GET /api/v1/budgets/progress` 与 `GET /api/v1/budgets/annual-summary` 均支持可选查询参数 `year`（缺省为服务端本地当年；拒绝未来或非法年份，返回 400 `budget.year-in-future` / `budget.year-invalid`；无流水的历史年份返回 `spent_cents: 0`）。
  - 当年视角下，`GET /api/v1/budgets/progress` 按服务端本地当前日期计算当月（`monthly`）或当年（`yearly`）净支出；往年视角下，以**当前未删除预算**回顾该自然年全年净支出，`monthly` 预算按 `amount_cents × 12` 折年对照全年。`BudgetProgress.budget.amount_cents` 始终保留真实月/年预算原值，`target_cents` 为当前视角对比上限（`over_budget = spent_cents > target_cents`）。聚合范围含预算所属分类及其**直接子分类**（`parent_id = budget.category_id`），不含更深层级。
  - `GET /api/v1/budgets/annual-summary` 按目标年份汇总：`annual_budget_total_cents = Σ(monthly × 12) + Σ(yearly)`，`spent_cents` 为该年内命中任一已设预算分类或其直接子分类的净支出（按交易逐笔去重）。
