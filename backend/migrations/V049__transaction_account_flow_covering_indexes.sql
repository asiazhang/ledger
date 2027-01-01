-- V049 transactions / transaction_fundings 流向聚合覆盖索引（issue #2831）
--
-- 现象：`Measure::AccountFlow`（`transaction/src/amount/measure.rs` 与 `accounts/src/balance.rs`）
-- 读取 `transactions` 的 `amount_cents` / `funding_account_id` 以及 `transaction_fundings` 的
-- `account_id` / `transaction_id` / `amount_cents`。既有索引：
-- - `idx_transactions_account_flow(account_id, kind, amount_native_cents)` 缺 `amount_cents` 与 `funding_account_id`
-- - `idx_transactions_to_account_flow(to_account_id, kind, amount_native_cents)` 缺 `amount_cents`
-- - `idx_transactions_funding(funding_account_id)` 缺 `kind`、`amount_cents` 与 `is_deleted = 0` 条件
-- - `idx_transaction_fundings_account(account_id)` 缺 `transaction_id` 与 `amount_cents`
-- 余额重算必须回表读取堆页，在加密库与批量写场景下显著放大耗时。
--
-- 方案：新增 4 张只增不改覆盖索引消除回表，保留既有索引避免破坏依赖 `amount_native_cents`
-- 或存在性守卫的既有查询计划：
-- - `idx_transactions_account_flow_covering`
-- - `idx_transactions_to_account_flow_covering`
-- - `idx_transactions_funding_flow_covering`
-- - `idx_transaction_fundings_account_covering`
--
-- 发布边界：最新 tag 为 `v0.22.0`，本迁移为 `v0.22.0` 之后新增的只增不改迁移
-- （不修改任何已发布迁移 `<= V048`，不删除既有索引）。
--
-- 删除本迁移即红：`infra/src/db/tests/perf.rs`
-- `v049_account_flow_covering_indexes_eliminate_table_lookup`（计划钉定，ADR-0087）。

CREATE INDEX IF NOT EXISTS idx_transactions_account_flow_covering
    ON transactions(account_id, kind, amount_cents, funding_account_id)
    WHERE is_deleted = 0;

CREATE INDEX IF NOT EXISTS idx_transactions_to_account_flow_covering
    ON transactions(to_account_id, kind, amount_cents)
    WHERE is_deleted = 0;

CREATE INDEX IF NOT EXISTS idx_transactions_funding_flow_covering
    ON transactions(funding_account_id, kind, amount_cents)
    WHERE funding_account_id IS NOT NULL AND is_deleted = 0;

CREATE INDEX IF NOT EXISTS idx_transaction_fundings_account_covering
    ON transaction_fundings(account_id, transaction_id, amount_cents);

ANALYZE;
