-- V050 scheduled_transaction_occurrences(transaction_id) 部分索引（issue #2834）
--
-- 现象：fixed_vs_variable_report 按 transaction_id 关联 scheduled_transaction_occurrences
-- 归类订阅与分期支出；旧 schema 未在 transaction_id 上建索引，按 transaction_id 查期次
-- 会全表扫描 scheduled_transaction_occurrences。
--
-- 方案：新增只增不改部分覆盖索引 `idx_scheduled_occurrences_transaction`，覆盖
-- `WHERE is_deleted = 0 AND transaction_id IS NOT NULL` 的关联查询路径。
--
-- 发布边界：最新 tag 为 `v0.22.0`，本迁移为 `v0.22.0` 之后新增的只增不改迁移
-- （不修改任何已发布迁移 `<= V049`）。
--
-- 删除本迁移即红：`infra/src/db/tests/perf.rs`
-- `v050_scheduled_occurrence_transaction_index_eliminates_scan`（计划钉定，ADR-0087）。

CREATE INDEX IF NOT EXISTS idx_scheduled_occurrences_transaction
    ON scheduled_transaction_occurrences(transaction_id, scheduled_transaction_id)
    WHERE is_deleted = 0 AND transaction_id IS NOT NULL;

ANALYZE;
