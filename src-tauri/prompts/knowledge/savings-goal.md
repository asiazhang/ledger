# 储蓄目标

> 前置：先读 `GET /api/v1/knowledge`（基座）。

- `GET /api/v1/savings-goals` 是唯一列表读口，返回每个目标档案与进度（`saved_cents`、`remaining_cents`、`achieved`、`pace_*`、`eta_*`、`required_monthly_cents`、`pace_delta_cents`、`unpriced_holdings_count`、`excluded_account_ids`）。档案含 `account_ids` 与归档快照 `archived_saved_cents`。
- 目标是虚拟视图，不自动新建账户。创建时同一请求传 `account_ids`（0 至多个真实账户）与 `planned_monthly_cents` 原子落库；直接对关联账户记流水存钱。
- 可关联类型限 `cash`、`bank`、`ewallet`、`investment`、`other` 且未归档、未删、非黑洞。名称为空返 `savings-goal.name-required`，目标额非正返 `savings-goal.target-amount-positive`，计划月存非正返 `savings-goal.planned-monthly-positive`，账户不可关联返 `savings-goal.account-type-not-allowed`，被其他活跃目标占用返 `savings-goal.account-already-bound`。
- 已存为本位币汇总：各关联账户余额（投资账户加实时持仓市值，未估值数见 `unpriced_holdings_count`）按当期汇率折本位币。已归档/已删关联账户不计入并列于 `excluded_account_ids`，须提示用户调整。
- 手填 `planned_monthly_cents` 优先（`pace_source: "manual"`）；未填时只汇总目标外转入的生效定时转账（折本位币），目标内互转不计（`pace_source: "plan"`）。定时计划不经 API 读写。
- `PUT /api/v1/savings-goals/{id}` 全量替换名称、目标额、截止日、计划月存与 `account_ids`；改名不联动真实账户。
- 归档：`POST /api/v1/savings-goals/{id}/archive` 记余额快照并释放互斥占用，进度以快照为准；`/unarchive` 恢复，原账户被占用返 `savings-goal.unarchive-account-conflict`。关联账户可经 `/api/v1/accounts/{id}` 正常归档或删除。
- 删除目标仅软删目标与关联，不要求余额为零，不删关联账户。

