# 信用卡档案

> 前置：先读 `GET /api/v1/knowledge`（基座）。

- `credit` 涵盖信用卡、花呗、白条：余额为负表示欠款；消费记 `expense`、还款记 `transfer`（复用普通交易类型）。
- 三个档案字段（`credit_limit_cents` > 0、`statement_day` 1–31、`due_day` 1–31）仅作档案元数据；**欠款金额永远看账户余额**。
- 仅 `credit` 账户携带此三字段：已知随创建写入，**未知留空**。
- 账单日与还款日允许跨月（无先后约束）。
