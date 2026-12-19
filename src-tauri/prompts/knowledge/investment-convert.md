# 基金转换（`convert`）

> 先读基座 `GET /api/v1/knowledge` 与 `GET /api/v1/knowledge/investment`。

- 一笔转换 = **一条** `convert` 记录、两腿同记录、**无现金腿**（不进银行卡或投资账户现金池）。
- **禁止**落成「卖出 + 买入（黑洞出资）」两条借位记录：会虚增已实现盈亏、按市值重置成本并污染黑洞账户。

## 快照字段映射（单腿）

| 端 | 源字段 | 目标字段 |
| --- | --- | --- |
| 转出 | `product` / `share`（或 `successShare`） / `convertAmount` | `instrument_id` / `quantity` / `out_amount_cents`（×100） |
| 转入 | `tradingTarget.product` / `tradingTarget.successShare`（已扣费净份额） / `tradingTarget.successAmount` | `to_instrument_id` / `to_quantity` / `in_amount_cents`（×100） |
| 费用 | `confirmInfoList[key=fee].valueText`（剥「元」×100） | `fee_cents` |

```json
{
  "kind": "convert",
  "account_id": "inv_acc",
  "instrument_id": "from_id",
  "quantity": 684.76,
  "out_amount_cents": 100000,
  "to_instrument_id": "to_id",
  "to_quantity": 500.12,
  "in_amount_cents": 99986,
  "fee_cents": 14,
  "amount_cents": 0,
  "date": "2026-01-10",
  "idempotency_key": "file.json:10:1"
}
```

- 标的先按 6 位代码查询建行；`amount_cents` 占位 0（服务端按 FIFO 写结转成本）；**不传** `price_cents`、`to_account_id`、`funding_account_id`。

## 多腿拆单、成本与幂等

- 一笔源转换多腿按**单腿一条记录**拆分，幂等键用 `{源文件名}:{行号}:{腿序}`（勿复用同键）。
- 各腿转出份额两写择一并在同批固定、勿混用：① **逐腿直读**（快照自带每腿转出份额）；② **金额占比拆分**（只给总份额时按转出金额占比拆分、**尾差末腿**）。
- 转入成本 = 被消耗转出批次原始成本（FIFO，多腿按金额占比、尾差末腿），**不按市值重置**；对已实现盈亏贡献恒 0；手续费不进支出报表、不摊入成本。

## 对账与纠错

- **余额核对**：转换前后 `GET /api/v1/accounts/balances`（含黑洞账户）应**完全不变**。
- 持仓转出减 `quantity`、转入增 `to_quantity`；全平仓恒等式：`Σ 已实现盈亏 = Σ 卖出 − Σ 买入 − Σ 转换结转成本`。
- **禁止**经 `PUT` 把 kind 改入或改出 `convert`；存量假买卖须「软删假买/假卖 → 重建 `convert` → 重导被级联后续卖出」。
- 软删转换会级联软删关联后续卖出并回补持仓；转入批次已被后续在用转换消耗时拒绝删除，须从最后一腿往前处理。
