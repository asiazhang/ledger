# 实物资产

> 前置：先读 `GET /api/v1/knowledge`（基座）。

- 边界划分：本模块仅管理大件实物估值档案（不关联消费流水，按最新估值计入持有总值），与 `item`（必须关联消费流水的物品及日均成本）相互独立。
- `GET /api/v1/physical-assets` 支持可选 `?status=holding|disposed`（缺省 `holding`；非法值返回 `physical-asset.status-invalid`）。
- 既有口径：`holding_total_native_cents` 始终汇总全部未删除的 `holding` 资产折合本位币估值，即使传入 `?status=disposed` 也不变为 0。
- `disposed` 资产的 `current_valuation_native_cents` 恒为 `null`。
- `POST /api/v1/physical-assets`：购买价可选（填写则须 `> 0` 且带有效币种）；`initial_valuation_cents` 必填且 `> 0`（`physical-asset.valuation-required` / `physical-asset.valuation-positive`），`initial_valuation_currency_code` 必填；`initial_valuation_date` 缺省今日，拒绝未来日期（`physical-asset.valuation-date-future`）。
- `POST /api/v1/physical-assets/{id}/valuations`：追加一条估值记录，`amount_cents > 0`、币种必填、日期缺省今日且拒绝未来日期。
- `POST /api/v1/physical-assets/{id}/dispose`：`disposal_date` 必填（不得为未来，也不得早于购买日期）；`disposal_price_cents` 可选且允许为 `0`（`>= 0`）。
- 既有口径：不拦截已 `disposed` 资产的估值追加与重复处置（重复处置覆盖处置字段；处置后追加估值仍写入但不影响 `current_valuation_native_cents: null` 与 `holding_total_native_cents`）。
- `DELETE /api/v1/physical-assets/{id}` 执行软删除；不存在或已删除返回 404 `physical-asset.not-found`。
