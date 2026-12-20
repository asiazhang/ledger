# 养老规划

> 前置：先读 `GET /api/v1/knowledge`（基座）。

- **单账本单例档案**：`GET /api/v1/pension` 返回当前账本唯一的养老档案快照，首次保存前 `profile` 为 `null`；`PUT /api/v1/pension` 整条覆盖保存并递增 `version`（仅 `bound_goal_ids` 关联储蓄目标，自动去空白并去重；历史 `bound_account_ids` 载荷字段会被忽略）。档案另含 `legacy_bound_account_ids` 提示标记：旧直绑清单（旧数据或历史 op 回放）非空时置位，须提示用户手动改绑攒钱目标，用户在桌面端保存档案后清空。
- **只读测算**：`POST /api/v1/pension/estimate` 仅按请求体与当前日期做缺口测算，不落库。
- **硬编码 `CNY` 折算口径**：快照中的近 12 个月参考收支（`recent_monthly_income_reference_cents`、`recent_monthly_expense_reference_cents`）硬编码折算为 `CNY`，本位币非 `CNY` 且缺少汇率时**静默返回 `0`**；测算中 `bound`（仅绑定储蓄目标，消费储蓄目标域本位币聚合结果）与 `investable_assets` 也硬编码折算为 `CNY`，缺汇率时返回错误。
- **参考收支统计窗口差异**：仅对净额 `> 0` 的月份取均值（无有效月返 `0`）。收入窗口为 `[当月-11月, 当月]`（含当月）；支出窗口为 `[当月-12月, 当月-1月]`（不含当月）。
- **仅可绑定储蓄目标**：养老个人储蓄 `bound` 源仅通过 `bound_goal_ids` 关联储蓄目标，不再直接关联真实账户；仅汇总 `active` 状态目标，已归档目标保留绑定但贡献为 0 并在结果中标记 `archived`（不计入总储备），已删目标贡献 0 并标记 `deleted`。未估值持仓计数由储蓄目标域聚合透传。
