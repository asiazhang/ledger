-- V051 items(purchase_transaction_id) 部分索引（issue #2846）
--
-- 现象：交易列表页经 `source_display_by_transaction_ids` 按
-- `WHERE purchase_transaction_id IN (...) AND is_deleted = 0` 批量回查物品溯源展示，
-- 而 `items.purchase_transaction_id` 自 V009 建表以来无索引，每页列表均全表扫描 items。
--
-- 方案：新增部分索引 `idx_items_purchase_transaction`，谓词与查询条件对齐
-- （`purchase_transaction_id IS NOT NULL AND is_deleted = 0`），只增不改，不动已发布迁移。
--
-- 发布边界：最新 tag 为 `v0.22.0`，本迁移为 `v0.22.0` 之后新增的迁移
-- （不修改任何已发布迁移 `<= V050`）。
--
-- 删除本迁移即红：`infra/src/db/tests/perf.rs`
-- `v051_items_purchase_transaction_index_used_by_source_display`（ADR-0087）。

CREATE INDEX IF NOT EXISTS idx_items_purchase_transaction
    ON items(purchase_transaction_id)
    WHERE purchase_transaction_id IS NOT NULL AND is_deleted = 0;

ANALYZE;
