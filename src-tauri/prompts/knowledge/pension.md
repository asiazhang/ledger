# 养老规划

> 前置：先读 `GET /api/v1/knowledge`（基座）。

- **单账本单例档案**：`GET /api/v1/pension` 返回当前账本唯一的养老档案快照，首次保存前 `profile` 为 `null`；`PUT /api/v1/pension` 整条覆盖保存并递增 `version`（`bound_account_ids` 与 `bound_goal_ids` 自动去空白并去重）。
- **只读测算**：`POST /api/v1/pension/estimate` 仅按请求体与当前日期做缺口测算，不落库。
- **硬编码 `CNY` 折算口径**：快照中的近 12 个月参考收支（`recent_monthly_income_reference_cents`、`recent_monthly_expense_reference_cents`）硬编码折算为 `CNY`，本位币非 `CNY` 且缺少汇率时**静默返回 `0`**；测算中 `bound`（绑定账户/目标）与 `investable_assets` 也硬编码折算为 `CNY`，缺汇率时返回错误。
- **参考收支统计窗口差异**：仅对净额 `> 0` 的月份取均值（无有效月返 `0`）。收入窗口为 `[当月-11月, 当月]`（含当月）；支出窗口为 `[当月-12月, 当月-1月]`（不含当月）。
- **禁止绑定储蓄目标专属账户**：储蓄目标专属账户不可填入 `bound_account_ids`，否则返回 `pension.goal-bound-account-excluded`；请改选普通账户，或直接通过 `bound_goal_ids` 绑定对应储蓄目标。`PUT` 无论 `personal_savings_source` 取何值都会校验；`estimate` 在 `personal_savings_enabled: true` 且 `personal_savings_source: "bound"` 时校验。
