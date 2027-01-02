-- V054 两级信封树预算约束与存量冲突清理（ADR-0052 修订 / #2861）
--
-- 发布边界：最新 tag 为 v0.22.0，本迁移相对 v0.22.0 属 BREAKING 变更
-- （不修改任何已发布迁移 <= V048）。
--
-- 清理规则（确定性、幂等，被修改/软删行均递增 version、更新 updated_at
-- 并经 trg_sync_budgets_upd 写入 sync_dirty）：
-- 1. 同分类多条未删除预算：保留 monthly 优先，同周期按 updated_at DESC,
--    created_at DESC, id DESC 留最新一条，其余置 is_deleted = 1。
-- 2. 父子分类同时存在未删除预算且周期不一致：以父周期为准折算子预算
--    （monthly -> yearly: * 12；yearly -> monthly: MAX(1, ROUND(/ 12.0))）。
-- 3. 父分类无未删除预算但兄弟子预算周期不一致：统一折算为 monthly。
-- 4. 建立部分唯一索引 idx_budgets_active_category(category_id) WHERE is_deleted = 0。
--
-- 删除 idx_budgets_active_category 即红：infra/src/db/tests/migrations.rs
-- v054_unique_index_rejects_duplicate_active_category_budget（ADR-0087）。

UPDATE budgets
SET is_deleted = 1,
    version = version + 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE is_deleted = 0
  AND id IN (
      SELECT id FROM (
          SELECT id,
                 ROW_NUMBER() OVER (
                     PARTITION BY category_id
                     ORDER BY CASE WHEN period = 'monthly' THEN 0 ELSE 1 END,
                              updated_at DESC,
                              created_at DESC,
                              id DESC
                 ) AS rn
          FROM budgets
          WHERE is_deleted = 0
      )
      WHERE rn > 1
  );

UPDATE budgets
SET period = CASE
        WHEN period = 'monthly' THEN 'yearly'
        ELSE 'monthly'
    END,
    amount_cents = CASE
        WHEN period = 'monthly' THEN amount_cents * 12
        ELSE MAX(1, CAST(ROUND(amount_cents / 12.0) AS INTEGER))
    END,
    version = version + 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE is_deleted = 0
  AND EXISTS (
      SELECT 1
      FROM categories c
      JOIN categories p ON p.id = c.parent_id AND p.is_deleted = 0
      JOIN budgets bp ON bp.category_id = c.parent_id AND bp.is_deleted = 0
      WHERE c.id = budgets.category_id
        AND c.is_deleted = 0
        AND c.parent_id IS NOT NULL
        AND c.parent_id != c.id
        AND bp.period != budgets.period
  );

UPDATE budgets
SET period = 'monthly',
    amount_cents = MAX(1, CAST(ROUND(amount_cents / 12.0) AS INTEGER)),
    version = version + 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE is_deleted = 0
  AND period = 'yearly'
  AND EXISTS (
      SELECT 1
      FROM categories c
      JOIN categories p ON p.id = c.parent_id AND p.is_deleted = 0
      JOIN categories cs ON cs.parent_id = c.parent_id AND cs.id != c.id AND cs.is_deleted = 0
      JOIN budgets bs ON bs.category_id = cs.id AND bs.is_deleted = 0 AND bs.period = 'monthly'
      WHERE c.id = budgets.category_id
        AND c.is_deleted = 0
        AND c.parent_id IS NOT NULL
        AND c.parent_id != c.id
        AND NOT EXISTS (
            SELECT 1
            FROM budgets bp
            WHERE bp.category_id = c.parent_id
              AND bp.is_deleted = 0
        )
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_budgets_active_category
    ON budgets(category_id)
    WHERE is_deleted = 0;
