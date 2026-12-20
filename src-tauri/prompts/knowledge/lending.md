# 个人间借贷

> 前置：先读 `GET /api/v1/knowledge`（基座）。

- **本金往来一律落 `transfer`**（收支报表不变；**禁记** `expense` / `income`）：

| 业务动作 | `account_id`（转出） | `to_account_id`（转入） |
| --- | --- | --- |
| 借出本金 | 资金账户 | `receivable` 账户 |
| 借入本金 | `debt` 账户 | 资金账户 |
| 对方还款（收回） | `receivable` 账户 | 资金账户 |
| 我方还款 | 资金账户 | `debt` 账户 |

- **一人一账户**：按对手方建 `receivable` / `debt` 账户，命名「借出·张三」/「借入·李四」并按自然键幂等复用；`receivable` 余额正 = 对方未还，`debt` 余额负 = 我方未还。
- **省略商户**：省略 `merchant_name` 与 `merchant_id`，对手方由账户承载。
- **利息分笔入收支**：收息 `income`、付息 `expense`，与本金 `transfer` 分开记录。
- **存量借贷**：仅设账户 `initial_balance_cents`（外借正、欠款负），无须补录历史交易。
- **核销边界**：只记真实发生的交易；坏账核销留给用户在应用内调整余额归零。

## 对账

- 调 `GET /api/v1/transactions?involving_account_id=...` 核对本金流水，并对照 `GET /api/v1/accounts/balances` 核对期末未还金额。
