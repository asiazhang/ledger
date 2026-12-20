# 物品与日均成本

> 前置：先读 `GET /api/v1/knowledge`（基座）。

- **与实物资产边界**：物品（`item`）追踪耐用消费品持有期日均使用成本，不计入净资产；追踪市值并计入净资产的标的属于实物资产域，不混建。
- **两步创建流程**：禁止无交易建物品，且不提供"建物品顺便建交易"的合成入口。先通过 `POST /api/v1/transactions/batch` 录入一笔 `expense` 购买交易，再调用 `POST /api/v1/items` 传 `purchase_transaction_id` 绑定该交易（1:1 唯一）。创建时服务端会以该交易覆盖 `purchase_date`、`total_cost_cents`、`currency_code`，跨币种继承交易留痕汇率折算 `cost_native_cents`。
- **双记录语义**：购买支出既是 `expense` 流水（计入预算与收支报表），又是物品持有成本基础，两条线并行存在。
- **自包含总成本**：`total_cost_cents` 不会自动汇总多笔交易。后续维修或配件加装请直接 `PUT /api/v1/items/{id}` 手动累加 `total_cost_cents`；更新时 `purchase_transaction_id` 传 `null` 会保留既有溯源链接。
- **常见错误码**：缺少 `purchase_transaction_id` 报 `item.purchase-link-required`；指向非 `expense` 交易报 `item.purchase-tx-not-expense`；指向不存在或已软删交易报 `item.purchase-tx-not-found`（HTTP 400）；交易已被其他未删物品绑定报 `item.purchase-link-taken`。
- **日均成本与处置**：`GET /api/v1/items` 与 `GET /api/v1/items/{id}/cost`（可选 `?reference_date=YYYY-MM-DD`）返回 `used_days`、`numerator_cents`、`per_day_cents`。在用物品默认算至今天，已处置物品停算至 `disposal_date` 并扣除 `residual_value_cents`。
