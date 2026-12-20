# 订单与组合支付

> 前置：先读 `GET /api/v1/knowledge`（基座）。

## 组合支付（`funding`）

多账户共同付款的 `expense` / `income` 合写**单行**并填 `funding` 数组（**禁拆行**，否则金额与付款账户无法同时成立）：

```json
{
  "kind": "expense",
  "amount_cents": 10000,
  "funding": [
    {"account_id": "a1", "amount_cents": 3000, "label": "定金"},
    {"account_id": "a2", "amount_cents": 7000, "label": "尾款"}
  ]
}
```

- `sum(funding.amount_cents) = amount_cents`，与 `account_id` 互斥（二选一）；出资账户不限类型，`label` 可选（≤ 50 字）。
- 退款关联分解行时省略 `funding`，由后端按出资比例自动分解（读回含 `derived: true`，尾差归顺序位最小项）；仅精确指定回退比例时显式传 `funding`。
- **对账**：分解行读回 `account_id` 为 `null`，出资项在 `fundings`（按提交顺序返回）；按 `id`、金额与 `fundings` 核对。

## 来源订单号（`source_order_no`）

- 源单订单号仅写入 `source_order_no`（同单多行共用同一单号，应用据此聚合展示；**禁写进 `note`**，避免污染搜索）。
- 适用全部交易类型；退款行填退款单号（与原订单号区分）；无单号时省略。

## 购买项（`purchases`）

多商品订单记**单条** `expense`，逐件写入 `purchases` 数组（**禁拆行**）：

```json
{
  "name": "源单商品名原文",
  "quantity": 1,
  "category_id": "cat_id",
  "unit_price_cents": 2990
}
```

- 商品名写入 `purchases[].name`，`note` 仅留整单级备注（如「京东自营」）。
- `unit_price_cents` 已知才填，**缺失留空**；优惠满减下标价之和无需等于订单实付。
- 订单级 `category_id` 取**金额最大商品**的分类；价格缺失时按件数最大商品退让。
- **对账**：读回 `purchases` 按提交顺序返回，逐条核对名称、件数与分类。
