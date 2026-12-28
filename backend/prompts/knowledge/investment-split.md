# 份额调整（`split`）

> 前置：先读 `GET /api/v1/knowledge` 与 `GET /api/v1/knowledge/investment`。

一笔折算 / 结转 / 送股 / 缩股 = **一条** `split` 记录（基金与股票同构，**无现金腿**；**禁落** `buy` / `sell` 借位，否则虚增成本、扭曲盈亏并污染黑洞账户）。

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

- `quantity` = **带符号份额增量** Δ（`+` 折算/结转/送股，`−` 缩股，Δ ≠ 0）。
- **省略** `to_instrument_id`、`to_account_id`、`funding_account_id`、分类、保单。
- **守卫**：投资账户；`+Δ` 须已有在用持仓；`−Δ` 幅度严格小于当前持仓（保留非零份额与每份成本）。
- **成本与盈亏**：按比例重述在用批次成本（总成本不变）；对已实现盈亏贡献恒 `0`，全平仓恒等式保持不变。

## 对账与纠错

- **余额不变**：调整前后 `GET /api/v1/accounts/balances`（含黑洞账户）完全一致；持仓增减 Δ（市值、未实现盈亏与净资产随份额变化）。
- `GET /api/v1/transactions?kinds=split` 行金额恒 `0`；单笔明细调 `GET /api/v1/transactions/{id}/split`（非 `split` 返回 `404` `trade.split-detail-not-found`）。
- **PUT 约束**：保持 `kind` 为 `split`（**禁**改入或改出 `split`）；批次若已被后续在用卖出 / 转换 / `split` 消耗，按时间倒序从最后一笔往前改/删。
