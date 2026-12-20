# 实物资产

> 前置：先读 `GET /api/v1/knowledge`（基座）。

- **边界划分**：本模块仅管理大件实物估值档案（不关联消费流水，按最新估值计入持有总值），与 `item`（必须关联消费流水的物品及日均成本）相互独立。
- **查询与既有口径**：`GET /api/v1/physical-assets` 缺省按 `status=holding` 过滤；`holding_total_native_cents` 始终汇总全部未删除 `holding` 资产折合本位币估值，即使传入 `?status=disposed` 也不变为 0；`disposed` 资产的 `current_valuation_native_cents` 恒为 `null`。
- **处置与估值口径**：`POST /api/v1/physical-assets/{id}/dispose` 中 `disposal_price_cents` 可选且允许为 `0`。不拦截已 `disposed` 资产的估值追加与重复处置——重复处置覆盖处置字段；处置后追加估值仍写入，但不影响 `current_valuation_native_cents: null` 与 `holding_total_native_cents`。
- **删除语义**：`DELETE /api/v1/physical-assets/{id}` 执行软删除。
