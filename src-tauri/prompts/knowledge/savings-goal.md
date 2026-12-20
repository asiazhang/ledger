# 储蓄目标

> 前置：先读 `GET /api/v1/knowledge`（基座）。

- `GET /api/v1/savings-goals` 是唯一列表读口，返回每个目标档案与进度（`saved_cents`、`remaining_cents`、`achieved`、`pace_*`、`eta_*`、`required_monthly_cents`、`pace_delta_cents`、`unpriced_holdings_count`、`excluded_account_ids`）。档案含 `account_ids` 与归档快照 `archived_saved_cents`。
- 目标是虚拟视图，不自动新建账户。创建时同一请求传 `account_ids`（0 至多个真实账户）与 `planned_monthly_cents` 原子落库；直接对关联账户记流水存钱。
- 可关联类型限 `cash`、`bank`、`ewallet`、`investment`、`other` 且未归档、未删、非黑洞。空名/非正目标额/非正月存/不可关联/被占用分别返 `savings-goal.name-required`/`target-amount-positive`/`planned-monthly-positive`/`account-type-not-allowed`/`account-already-bound`。
- 已存为本位币汇总（投资户加市值，未估值见 `unpriced_holdings_count`）；已归档/已删关联户不计入并列 `excluded_account_ids`，提示用户调整。
- 手填 `planned_monthly_cents` 优先（`pace_source: "manual"`）；未填时只汇总目标外转入的生效定时转账（折本位币），目标内互转不计（`pace_source: "plan"`）。定时计划不经 API 读写。
- `PUT /api/v1/savings-goals/{id}` 全量替换名称、目标额、截止日、计划月存与 `account_ids`；改名不联动真实账户。
- 归档：`POST /api/v1/savings-goals/{id}/archive` 记快照并释放占用；状态重复调 archive/unarchive 返 `already-archived`/`already-active`（全码 `savings-goal.*`）；`/unarchive` 原账户被占用返 `savings-goal.unarchive-account-conflict`，关联账户可经 accounts 接口归档/删除。
- 删除仅软删目标与关联，不要求余额为零、不删账户；不存在（含二次删除）返 404 `savings-goal.not-found`。

