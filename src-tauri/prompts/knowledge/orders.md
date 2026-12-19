# 订单与组合支付

> 先读基座 `GET /api/v1/knowledge`。

## 组合支付（`funding`）

一笔 `expense` / `income` 由多个账户共同付款时，一行携带 `funding` 数组，**禁止拆成多行**（拆行会导致商品金额与真实付款账户无法同时成立）。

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

- 全部 `funding` 金额之和必须恰好等于 `amount_cents`；**不带 `funding` 时必填 `account_id`**，两者互斥。
- 无账户类型闭集（信用卡、负债账户均可出资）；`label` 可选（≤ 50 字）。
- 退款关联分解行时**缺省按出资比例自动分解**（读回 `fundings` 含 `derived: true`，尾差归顺序位最小项），不要手工拆退款行；确需精确回退才显式传 `funding`。
- 读回分解行的 `account_id` 为 `null`，出资项在 `fundings`（按提交顺序稳定返回）；对账按 `id`、金额与 `fundings` 核对，勿以 `account_id` 非空为前提。

## 来源订单号（`source_order_no`）

- 来源单据的订单号写入 `source_order_no`；同一订单多行写相同单号，应用据此聚合展示。
- **单号只写 `source_order_no`，绝不写进 `note`**（污染搜索）。
- 不限交易类型；退款行写退款单号（与原订单号分开不混单）；源数据无单号就缺省，不编造。

## 购买项（`purchases`）

多商品订单一单一条 `expense`，逐件商品走 `purchases`，**不拆行**。

```json
{
  "name": "源单商品名原文",
  "quantity": 1,
  "category_id": "cat_id",
  "unit_price_cents": 2990
}
```

- **商品名只写 `purchases`，不再写进 `note`**；整单级备注（如「京东自营」）仍可写 `note`。
- **单价拿不到就留空，不猜不编造**：缺 `unit_price_cents` 合法；优惠满减下标价之和 ≠ 实付属常态，不与订单实付勾稽。
- 订单级 `category_id` 取**金额最大商品**的分类；价格缺失时按件数最大商品退让。
- 读回 `purchases` 按提交顺序稳定返回，对账逐条核对名称/件数/分类。
