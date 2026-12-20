-- V040：储蓄目标虚拟多账户归集（spec #2484 / ADR-0133 修订）。
--
-- V032 的 goals.account_id（NOT NULL UNIQUE 专属账户）整表重建去掉，新增
-- goal_accounts 关联表（1 目标 : N 账户）与 goals.archived_saved_cents
-- 归档余额快照列。存量 goals.account_id 行原样迁入 goal_accounts，专属
-- other 账户与全部流水零改动。活跃互斥由应用层校验（归档目标保留关联行
-- 作历史名单，不能进唯一索引）；同目标重复关联由主键挡住。
-- 迁移期外键已关（init_db 规程），DROP goals 不触发关联表级联。

CREATE TABLE goal_accounts (
    goal_id     TEXT NOT NULL REFERENCES goals(id) ON DELETE RESTRICT,
    account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    created_at  TEXT NOT NULL,
    PRIMARY KEY (goal_id, account_id)
);

INSERT INTO goal_accounts (goal_id, account_id, created_at)
SELECT id, account_id, created_at FROM goals ORDER BY rowid;

CREATE TABLE goals_new (
    id                    TEXT PRIMARY KEY,
    name                  TEXT NOT NULL,
    target_amount_cents   INTEGER NOT NULL,
    deadline              TEXT,
    status                TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
    planned_monthly_cents INTEGER,
    archived_saved_cents  INTEGER,
    is_deleted            INTEGER NOT NULL DEFAULT 0 CHECK(is_deleted IN (0, 1)),
    version               INTEGER NOT NULL DEFAULT 1,
    device_id             TEXT NOT NULL,
    created_at            TEXT NOT NULL,
    updated_at            TEXT NOT NULL
);

INSERT INTO goals_new (
    id, name, target_amount_cents, deadline, status, planned_monthly_cents,
    is_deleted, version, device_id, created_at, updated_at
)
SELECT
    id, name, target_amount_cents, deadline, status, planned_monthly_cents,
    is_deleted, version, device_id, created_at, updated_at
FROM goals ORDER BY rowid;

DROP TABLE goals;

ALTER TABLE goals_new RENAME TO goals;

UPDATE goals SET archived_saved_cents = COALESCE((
    SELECT SUM(c.balance_cents) FROM goal_accounts ga
    JOIN account_balance_cache c ON c.account_id = ga.account_id
    WHERE ga.goal_id = goals.id
), 0)
WHERE status = 'archived' AND archived_saved_cents IS NULL;

CREATE INDEX idx_goal_accounts_account ON goal_accounts(account_id);
CREATE INDEX idx_goals_status ON goals(status, is_deleted);
