-- V047 持仓批次 instrument_id 前导活跃覆盖索引（issue #2817）
--
-- 现象：`INVESTED_EXISTS`（`investment/src/predicates.rs`）按
-- `l.instrument_id = i.id AND l.remaining_quantity > 0 AND l.account_id IN (SELECT id FROM accounts WHERE is_deleted = 0)`
-- 判定标的当前是否在持，在 `list_instruments`、`staleness` 与 `market-sync` 补数队列中执行。
-- 既有 `idx_security_lots_active_covering` 首列为 `account_id` 而非 `instrument_id`，
-- `EXPLAIN QUERY PLAN` 退化为 `SCAN l EXISTS USING COVERING INDEX idx_security_lots_active_covering`
-- 嵌套循环扫描（样本库 259 标的、1,577 批次实测 COUNT 6.96ms + SELECT 7.54ms = 14.50ms）。
--
-- 方案：新增以 `instrument_id` 打头、`account_id` 覆盖账户过滤的部分覆盖索引
-- （`WHERE remaining_quantity > 0`），使 `INVESTED_EXISTS` 直接以
-- `SEARCH l EXISTS USING INDEX idx_security_lots_instrument_active_covering (instrument_id=? AND account_id=?)`
-- 完成零回表双键等值探测（无 `SCAN l`）。
--
-- 发布边界：最新 tag 为 `v0.20.0`（bdcfe18e），本迁移为 `v0.20.0` 之后新增的
-- 只增不改迁移（不修改任何已发布迁移，不删除既有索引）。
--
-- 删除本迁移即红：`infra/src/db/tests/perf.rs`
-- `v047_invested_exists_uses_instrument_active_covering_index`（计划钉定，ADR-0087）。
--
-- 迁移尾部刷新统计（V016/V025/V030/V031/V038 先例），确保 planner 基于最新 stat1
-- 选择新索引。

CREATE INDEX IF NOT EXISTS idx_security_lots_instrument_active_covering
    ON security_lots(instrument_id, account_id)
    WHERE remaining_quantity > 0;

ANALYZE;
