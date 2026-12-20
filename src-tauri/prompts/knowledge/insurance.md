# 保险档案（保司与保单）

> 前置：先读 `GET /api/v1/knowledge`（基座）。

- **保司字典**：`GET /api/v1/insurers` 默认仅返在用保司，`?include_deleted=true` 含已软删记录。
- **保额币种归一**：`POST` / `PUT /api/v1/policies` 不填 `coverage_amount_cents` 时，`coverage_currency_code` 自动归一为 `null`。
- **历史保司引用**：`PUT /api/v1/policies/{id}` 若 `insurer_id` 未变更，即使原保司已软删仍可编辑；不可更换为已软删保司。
- **软删语义**：删除保司与保单均为软删，不做在用引用拦截；既有保单或交易历史引用保留不变。
- **统计口径**：`GET /api/v1/policies/stats` 按保单返回本位币累计保费支出（`total_paid_native_cents`）、理赔/返还流入（`total_inflow_native_cents`）与 `is_expired`；`next_charge_date` **只读**反映桌面端已有活跃订阅计划的下次待执行日期，本 API 不开放定时/订阅计划管理。
