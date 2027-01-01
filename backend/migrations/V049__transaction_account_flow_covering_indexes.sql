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
-- 方案：新增 4 张覆盖索引消除回表，并同步删除已被完全替代的 4 条旧索引，
-- 保持表上总索引数零增加（净减少写放大与加密页维护成本）：
-- - 新增 `idx_transactions_account_flow_covering` 替代 `idx_transactions_account_flow`
-- - 新增 `idx_transactions_to_account_flow_covering` 替代 `idx_transactions_to_account_flow`
-- - 新增 `idx_transactions_funding_flow_covering` 替代 `idx_transactions_funding`
-- - 新增 `idx_transaction_fundings_account_covering` 替代 `idx_transaction_fundings_account`
--
-- 注：`idx_transactions_account_flow` 与 `idx_transactions_to_account_flow` 原本就是
-- `WHERE is_deleted = 0` 部分索引，且全仓非测试 SQL 无按账户聚合 `amount_native_cents`
-- 或 `INDEXED BY` 这 4 条旧索引；所有生产 `funding_account_id` 过滤查询亦均带 `is_deleted = 0`。
--
-- 发布边界：最新 tag 为 `v0.22.0`，本迁移为 `v0.22.0` 之后新增的迁移
-- （不修改任何已发布迁移 `<= V048`）。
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

DROP INDEX IF EXISTS idx_transactions_account_flow;
DROP INDEX IF EXISTS idx_transactions_to_account_flow;
DROP INDEX IF EXISTS idx_transactions_funding;
DROP INDEX IF EXISTS idx_transaction_fundings_account;

ANALYZE;
