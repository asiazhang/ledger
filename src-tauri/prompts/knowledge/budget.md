# 预算

> 前置：先读 `GET /api/v1/knowledge`（基座）。

- **周期与唯一性**：`period` 为 `monthly`（缺省）或 `yearly`。仅支出（`expense`）分类可设预算，非支出分类返回 `budget.category-not-expense`；同一 `(category_id, period)` 只允许一条未删除预算，重复返回 `budget.duplicate-monthly` / `budget.duplicate-yearly`。
- **金额与更新**：`amount_cents` 须为正整数分（`budget.amount-positive`）；`PUT /api/v1/budgets/{id}` 仅修改金额与可选 `period`（缺省保持原值），不可变更 `category_id`，不存在返回 404（`budget.not-found`）。
- **删除语义**：`DELETE /api/v1/budgets/{id}` 软删除且**不校验存在性**——对不存在或已删除的 ID 静默返回 `204 No Content`。需要确认目标是否存在时，先调 `GET /api/v1/budgets` 核对。
- **进度与汇总口径**：
  - `GET /api/v1/budgets/progress` 按服务端本地当前日期计算当月（`monthly`）或当年（`yearly`）净支出；聚合范围含预算所属分类及其**直接子分类**（`parent_id = budget.category_id`），不含更深层级。
  - `GET /api/v1/budgets/annual-summary` 按当年汇总：`annual_budget_total_cents = Σ(monthly × 12) + Σ(yearly)`，`spent_cents` 为当年命中任一已设预算分类或其直接子分类的净支出。
