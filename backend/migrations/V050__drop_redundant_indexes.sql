-- V050 清理冗余索引：price_history 左前缀旧索引与 6 条零消费 *_sync 索引（issue #2834）
--
-- 核查结论：
-- 1. scheduled_transaction_occurrences 早在 V003 已存在 UNIQUE 部分索引
--    `idx_scheduled_occurrences_txn(transaction_id) WHERE transaction_id IS NOT NULL`，
--    fixed_vs_variable_report 跨期退款关联直接命中该索引，无需再增建索引。
-- 2. price_history 两条非唯一、非部分旧索引为 V048 覆盖索引的严格左前缀：
--    - `idx_price_history_instrument_date(instrument_id, trade_date)`
--      ← 被 `idx_price_history_instrument_date_covering(instrument_id, trade_date, price_cents, currency_code)` 完全覆盖
--    - `idx_price_history_trade_date(trade_date)`
--      ← 被 `idx_price_history_trade_date_covering(trade_date, instrument_id, price_cents, currency_code)` 完全覆盖
--    全仓无 INDEXED BY 依赖，删除后全部 price_history 查询仍走覆盖索引免回表。
-- 3. 6 条历史 `(updated_at, device_id)` 同步索引在全仓非测试代码中零消费（同步已迁至 V046 单库变更日志，
--    dashboard::net_worth::current_fingerprint 因需 SUM(version) 也未命中这些索引；延续 V025 删除
--    `idx_transactions_sync` 先例）：
--    - `idx_accounts_sync`
--    - `idx_categories_sync`
--    - `idx_budgets_sync`
--    - `idx_security_lots_sync`
--    - `idx_scheduled_transactions_sync`
--    - `idx_scheduled_occurrences_sync`
--
-- 发布边界：最新 tag 为 `v0.22.0`，本迁移为 `v0.22.0` 之后新增的迁移
-- （不修改任何已发布迁移 `<= V049`）。
--
-- 删除本迁移即红：`infra/src/db/tests/perf.rs`
-- `v050_drops_redundant_indexes_and_keeps_occurrence_txn_unique_index`（ADR-0087）。

DROP INDEX IF EXISTS idx_price_history_instrument_date;
DROP INDEX IF EXISTS idx_price_history_trade_date;
DROP INDEX IF EXISTS idx_accounts_sync;
DROP INDEX IF EXISTS idx_categories_sync;
DROP INDEX IF EXISTS idx_budgets_sync;
DROP INDEX IF EXISTS idx_security_lots_sync;
DROP INDEX IF EXISTS idx_scheduled_transactions_sync;
DROP INDEX IF EXISTS idx_scheduled_occurrences_sync;

ANALYZE;
