-- V048 price_history 走势查询覆盖索引
--
-- 现象：在 52k 行 price_history 加密库（SQLCipher）下，
-- `portfolio_value_trend(1y)`（按 `trade_date` 排序读 4 列）与
-- `net_worth_trend` / `dashboard_net_worth_snapshot`（按 `(instrument_id, trade_date)`
-- 排序读 4 列）因既有单列/双列索引非覆盖索引，需大量随机回表并重复解密堆页。
--
-- 方案：新增两张只增不改覆盖索引，消除走势与净值快照查询的堆表回表：
-- - `idx_price_history_trade_date_covering` 服务 `portfolio_value_trend`
--   （`week_start` 为存储生成列，SQLite 不将其视作普通覆盖列，故 `trend.rs` 改在 Rust 侧经
--   `week_monday` 派生周键，使查询严格走 4 列覆盖索引零回表）
-- - `idx_price_history_instrument_date_covering` 服务 `net_worth_trend` / `dashboard_net_worth_snapshot`
--
-- 发布边界：最新 tag 为 `v0.20.0`（bdcfe18e），本迁移为 `v0.20.0` 之后新增的
-- 只增不改迁移（不修改任何已发布迁移，不删除既有索引）。
--
-- 删除本迁移即红：`infra/src/db/tests/perf.rs`
-- `v048_price_history_covering_indexes_eliminate_table_lookup`（计划钉定，ADR-0087）。

CREATE INDEX IF NOT EXISTS idx_price_history_trade_date_covering
    ON price_history(trade_date, instrument_id, price_cents, currency_code);

CREATE INDEX IF NOT EXISTS idx_price_history_instrument_date_covering
    ON price_history(instrument_id, trade_date, price_cents, currency_code);

ANALYZE;
