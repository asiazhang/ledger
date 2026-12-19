# 份额调整（`split`）

> 先读基座 `GET /api/v1/knowledge` 与 `GET /api/v1/knowledge/investment`。

- 一笔调整 = **一条** `split` 记录（同投资账户内单标的折算 / 结转 / 送股 / 缩股，基金与股票同构），**无现金腿**。
- **禁止**落成 `buy` / `sell` 借位：会虚增买入成本、扭曲已实现盈亏并污染黑洞账户。

```json
{
  "kind": "split",
  "account_id": "inv_acc",
  "instrument_id": "inst_id",
  "quantity": 100.5,
  "amount_cents": 0,
  "fee_cents": 0,
  "date": "2026-02-01",
  "idempotency_key": "file.json:12"
}
```

- `quantity` = **带符号份额增量** Δ（`+` 折算/结转/送股，`−` 缩股，Δ ≠ 0）；`amount_cents` 恒 0；`fee_cents` 省或 0。
- **不传** `price_cents`、`to_instrument_id`、`to_account_id`、`funding_account_id`、商户、分类、保单。
- **守卫**：`+Δ` 须已有在用持仓（零持仓无批次可重述）；`−Δ` 幅度须**严格小于**当前持仓（防零份额丢失每份成本）；账户须为投资账户。
- **成本与盈亏**：按比例重述在用批次成本（总成本不变）；对已实现盈亏贡献恒 0，不引入全平仓恒等式新项。

## 对账与纠错

- **余额核对**：调整前后 `GET /api/v1/accounts/balances`（含黑洞账户）**完全不变**；持仓数量增减 Δ，但**市值、未实现盈亏与净资产随份额变化**。
- 读回 `GET /api/v1/transactions?kinds=split` 行金额恒 0。
- **禁止**经 `PUT` 把 kind 改入或改出 `split`；批次若已被后续在用交易（卖出 / 转换 / 后一次 `split`）消耗，改/删会被拒绝，须从最后一笔往前处理。
