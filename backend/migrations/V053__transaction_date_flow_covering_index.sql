-- V053 transactions 按日期范围流向聚合覆盖索引，并移除零生产消费的 idx_transactions_date
--
-- 现象（Perf Bench run 53267812112，ADR-0068 p95 ≤ 200ms 门禁失败）：
-- - 净值趋势 p95 418.50ms（load_account_flows_after 的 4 分支 UNION ALL 触发约 10 万次回表，avg 316.8ms）
-- - 支出节奏 p95 341.22ms（daily_sql avg 165.5ms + top_stmt avg 151.5ms）
-- - 账户流向汇总 p95 199.76ms（regular_stmt avg 187.4ms，仅差 0.24ms 贴线）
--
-- 方案：
-- 1. 新增以 date 为前导的覆盖索引 idx_transactions_date_flow_covering，覆盖上述三处
--    date 范围查询所需全部列（免回表），并将净值趋势改写为单遍流式累计、支出节奏改写为
--    延迟回表、账户流向常规分支改写为 rowid 排除分账。
-- 2. 同步删除零生产消费的旧非部分单列索引 idx_transactions_date（V001），保持
--    transactions 二级索引总数零净增（query_report_date_range 已走 idx_transactions_list_order）。
--
-- 发布边界：最新 tag 为 v0.22.0，本迁移为 v0.22.0 之后新增的迁移
-- （不修改任何已发布迁移 <= V052）。
--
-- 删除本迁移即红：infra/src/db/tests/perf.rs
-- v053_date_flow_covering_index_eliminates_table_lookup（计划钉定，ADR-0087）。

CREATE INDEX IF NOT EXISTS idx_transactions_date_flow_covering
    ON transactions(date, kind, account_id, to_account_id, funding_account_id, amount_cents, amount_native_cents)
    WHERE is_deleted = 0;

DROP INDEX IF EXISTS idx_transactions_date;

ANALYZE;
