# 储蓄目标

> 前置：先读 `GET /api/v1/knowledge`（基座）。

- `GET /api/v1/savings-goals` 是唯一列表读口，返回每个目标的档案与蓄水进度（`saved_cents`、`remaining_cents`、`achieved`、`pace_monthly_cents`、`pace_source`、`eta_months`、`eta_month`、`required_monthly_cents`、`pace_delta_cents`）。
- 创建目标会自动新建一个本位币同名 `other` 专属账户并绑定（不支持绑定已有账户）。存钱/取钱直接对该 `account_id` 记 `transfer` 流水。
- 创建请求体不含 `planned_monthly_cents`（初始为 `null`）；如需手动设置月存计划，调用 `PUT /api/v1/savings-goals/{id}` 传入 `planned_monthly_cents`。
- 若桌面端已存在转入该目标专属账户的生效定时转账计划，`pace_monthly_cents` 只读优先采用计划折算值（`pace_source: "plan"`），否则回退手动 `planned_monthly_cents`（`pace_source: "manual"`）；定时计划本身不经 API 读写。
- 修改目标名称会同步裁剪空白并重命名绑定账户；名称为空返回 `savings-goal.name-required`，目标金额非正返回 `savings-goal.target-amount-positive`，计划月存非正返回 `savings-goal.planned-monthly-positive`。
- 归档/恢复请走 `POST /api/v1/savings-goals/{id}/archive` 与 `/unarchive`；通过 `/api/v1/accounts/{id}` 归档或删除目标专属账户会被拦截（`account.goal-bound-cannot-archive` / `savings-goal.account-in-use`）。
- 删除目标前专属账户余额必须为 0（否则返回 `savings-goal.delete-balance-nonzero`）；删除会同时软删目标与专属账户。
