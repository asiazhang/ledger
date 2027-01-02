# 预算

> 前置：`GET /api/v1/knowledge`。

- **唯一与周期（两级信封树）**：`period` 为 `monthly`（缺省）或 `yearly`，仅支出分类可设；同一 `category_id` 限 1 条未删预算（`budget.duplicate-category`）；同分支（父/子/兄弟）周期须一致（`budget.period-mismatch`）；允许超额分配（`Σ子 > 父`）。
- **更新与删除**：`PUT /api/v1/budgets/{id}` 仅改金额与可选 `period`，不可改 `category_id`。`DELETE` 软删除且不校验存在性，缺失 ID 静默返回 `204`。
- **进度与汇总**：
  - `GET /api/v1/budgets/progress` 与 `/annual-summary` 支持可选 `year`（缺省当年；未来/非法返 400 `budget.year-in-future` / `budget.year-invalid`；无流水返 `spent_cents: 0`）。
  - `progress` 当年按当月/当年计算净支出，往年以当前未删预算回顾全年，`monthly` 按 `amount_cents × 12` 对照（`amount_cents` 留原值，`target_cents` 为上限，`over_budget = spent_cents > target_cents`），聚合含直接子分类。
  - `progress` 仅含真实预算行，附：`parent_id`/`parent_name`（已删父的子与孤立预算为 `null`）；父有子且 `Σ子 > 父` 附 `over_allocated_cents`；父有子且 `父 > Σ子` 附 `unallocated_pool`（`target = 父 − Σ子`，`spent = 父自身 + 未设预算子类`）。均与 `target_cents` 同单位。
  - `annual-summary` 按顶级分支有效预算年化求和（父有预算取父，无预算取 `Σ子`，孤立/已删父子独立），零双计；`spent_cents` 对齐同口径（父有预算含父+全部直接子类，无预算仅含已设预算子类）。
