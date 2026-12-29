-- V045: 分期计划支持锁定总利息（ADR-0159）
-- total_amount_cents 保持表示总待还金额（本金 + 利息）；
-- total_interest_cents 存储锁定总利息/手续费（整数分，默认 0 兼容存量）。
-- 跨列约束 0 <= total_interest_cents < total_amount_cents 由应用写入层校验（SQLite ALTER TABLE 不支持跨列 CHECK）。
-- 发布边界：基线在 v0.20.0 tag 之后，本迁移为未发布的新增文件（V044 后续）。

ALTER TABLE installment_plans ADD COLUMN total_interest_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_interest_cents >= 0);
