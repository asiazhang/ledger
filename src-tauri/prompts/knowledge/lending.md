# 个人间借贷

> 先读基座 `GET /api/v1/knowledge`。

- **本金往来一律落 `transfer`**，不增减收支报表；**禁止**把「借给某人 / 借入」记成 `expense` / `income`。

| 业务动作 | `account_id`（转出） | `to_account_id`（转入） |
| --- | --- | --- |
| 借出本金 | 资金账户 | `receivable` 账户 |
| 借入本金 | `debt` 账户 | 资金账户 |
| 对方还款（收回） | `receivable` 账户 | 资金账户 |
| 我方还款 | 资金账户 | `debt` 账户 |

- **一人一账户**：按对手方建 `receivable` / `debt` 账户，命名约定「借出·张三」/「借入·李四」并按自然键幂等复用。`receivable` 余额为正 = 对方未还，`debt` 余额为负 = 我方未还。
- **借贷行不带商户**（不输出 `merchant_name` / `merchant_id`），对手方由账户承载。
- **利息单独进收支**：收息 `income`、付息 `expense`，与本金 `transfer` 分笔记录。
- 建账既有借贷用账户 `initial_balance_cents`（外借正、欠款负），**不伪造历史交易补账**。
- **不代做坏账核销**：对方确定不还时由用户在应用内调整余额归零，AI 只记录真实发生的交易。
- 对账沿用普通转账口径：`GET /api/v1/transactions?involving_account_id=...` 与 `GET /api/v1/accounts/balances`。
