# 现金分红与红利再投（`dividend`）

> 前置：先读 `GET /api/v1/knowledge` 与 `GET /api/v1/knowledge/investment`。

一笔现金分红 = **一条** `dividend` 记录（**禁落**普通 `income` 或 `sell`，否则漏算累计收益或虚增盈亏）。

```json
{
  "kind": "dividend",
  "account_id": "arr_acc",
  "instrument_id": "inst_id",
  "amount_cents": 5000,
  "currency_code": "CNY",
  "date": "2026-03-01",
  "idempotency_key": "file.json:15"
}
```

- `account_id` = **到账账户**（任意在用账户，无须投资账户或当前持仓）；`amount_cents` > 0；标的先按代码查询建行。
- **省略** `quantity`、`price_cents`、`to_instrument_id`、`to_account_id`、`funding_account_id`、分类、保单；`fee_cents` 省略或为 `0`。
- **成本与盈亏**：持仓成本与 FIFO 批次不变，已实现盈亏为 `0`；计入累计收益第三腿（`累计收益 = 未实现 + 已实现 + 累计分红`，分币种不折算）。

## 对账与纠错

- 到账账户余额增 `amount_cents`（计收入、支出不变）；`GET /api/v1/transactions?kinds=dividend` 可读回；持仓份额与成本不变。
- **PUT 约束**：保持 `kind` 为 `dividend`（**禁**改入或改出 `dividend`）；误录可就地 `PUT` 全字段替换或软删回退。

## 红利再投（DRIP）

落成**两条**记录（同一投资账户内 +X / −X 自相抵，净现金 `0`）：

1. `dividend`：`account_id` = 投资账户、`instrument_id` = 再投标的、`amount_cents` = 再投金额、`currency_code` = 投资账户币种。
2. 0 手续费 `buy`：同一投资账户与标的，**省略 `funding_account_id`**（基金同时省略 `price_cents`）。

- **禁落**单条 0 费 `buy`（漏分红腿、少算累计收益）或经黑洞中转（投资账户缺分红腿）。
