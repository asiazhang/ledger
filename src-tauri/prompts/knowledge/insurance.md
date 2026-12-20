# 保险档案（保司与保单）

> 前置：先读 `GET /api/v1/knowledge`（基座）。

- **保司字典**：`GET /api/v1/insurers` 默认仅返在用保司，`?include_deleted=true` 含已软删记录；增改删保证在用名称唯一（`insurer.already-exists`）。
- **保单建档**：`POST /api/v1/policies` 须引用未删除 `insurer_id`；`start_date` / `end_date` 用 `YYYY-MM-DD` 且止日不得早于起日；填 `coverage_amount_cents`（> 0）时必须传已知 `coverage_currency_code`，不填保额时币种自动归一为 `null`。
- **历史保司引用**：`PUT /api/v1/policies/{id}` 若 `insurer_id` 未变更，即使原保司已软删仍可编辑；更换为已软删保司会报 `policy.insurer-not-found`。
- **软删语义**：删除保司与保单均为软删，不做在用引用拦截；既有保单或交易历史引用保留不变。
- **统计口径**：`GET /api/v1/policies/stats` 按保单返回本位币累计保费支出（`total_paid_native_cents`）、理赔/返还流入（`total_inflow_native_cents`）与 `is_expired`；`next_charge_date` **只读**反映桌面端已有活跃订阅计划的下次待执行日期，本 API 不开放定时/订阅计划管理。
