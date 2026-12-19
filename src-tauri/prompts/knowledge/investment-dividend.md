# 现金分红与红利再投（`dividend`）

> 先读基座 `GET /api/v1/knowledge` 与 `GET /api/v1/knowledge/investment`。

- 一笔现金分红 = **一条** `dividend` 记录；**禁止**落成普通 `income`（投资域不可见、漏算累计收益）或 `sell`（虚增卖出与盈亏）。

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

- `account_id` = **到账账户**（任意在用账户，不要求投资账户或当前有持仓）；`amount_cents` > 0；标的先按代码查询建行。
- **不传** `quantity`、`price_cents`、`fee_cents`（省或 0）、`to_instrument_id`、`to_account_id`、`funding_account_id`、商户、分类、保单。
- **成本与盈亏**：不摊薄持仓成本、不碰 FIFO 批次、不产生已实现盈亏；计入累计收益第三腿（`累计收益 = 未实现 + 已实现 + 累计分红`，分币种不折算）。

## 对账与纠错

- 到账账户余额按 `amount_cents` 增加（计入收入、不进支出）；读回 `GET /api/v1/transactions?kinds=dividend` 可见；持仓份额与成本不变。
- **禁止**经 `PUT` 把 kind 改入或改出 `dividend`；误录可就地 `PUT` 全字段替换或软删回退。

## 红利再投（DRIP）

落成**两条**记录（不新增 kind），同一投资账户内 +X / −X 自相抵（外部资金不动、净现金 0）：

1. `dividend`：`account_id` = 投资账户、`instrument_id` = 再投标的、`amount_cents` = 再投金额、`currency_code` = 投资账户币种。
2. 0 手续费 `buy`：同一投资账户与标的、**不传 `funding_account_id`**（基金按申赎口径不传 `price_cents`）。

- **禁止**落成单条 0 费 `buy`（漏分红腿、累计收益少算）。
- **禁止**落成「分红入黑洞 + 黑洞出资买入」（投资账户流水缺分红腿）。
