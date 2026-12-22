-- V043: 贷款（Loan）独立域 schema（spec #2580 / ADR-0152 / ticket #2581）
-- 贷款是独立单列小域：1 笔贷款绑定 1 个专属 debt 账户，剩余本金唯一由该
-- debt 账户的负余额回答。本迁移刻意不在 loans 表存任何剩余本金列（不存在
-- remaining_principal 类持久化真相源，与 debt 余额双写必然漂移）。
-- 利率刻度：annual_rate_bps 为整数万分之一（1 bp = 0.01%），全程整数分与
-- 整数 bp，禁止浮点持久化；月利率 = annual_rate_bps / 120000，纯引擎按
-- round-half-up 取整到分，最后一期本金吸收全部累积舍入尾差。
-- repayment_day 存原始 1..=31 值；每期到期日仅派生日做月末钳制（31 日在
-- 小月派生 28/29/30、次月恢复原值），绝不回写存储、绝不顺延周末节假日
-- （对齐 ADR-0001 / ADR-0119）。
-- 活跃贷款 1:1 唯一索引限定 is_deleted=0 且 status='active'：已结清或软删
-- 的贷款释放 debt 账户绑定，同一 debt 账户之后可再绑新贷款；应用层守卫须
-- 与本索引同口径同码（#2582）。
-- loan_rate_changes 与 loan_prepayments 为可撤销的只追加事件表：携带软删
-- 与版本/设备戳全套同步列，外键 RESTRICT（事件依附贷款档案存续，软删贷款
-- 不删事件行）。loan_occurrences 携带全部同步列（状态要流转），
-- idempotency_key 为确定性幂等键字符串，全局唯一。
-- transactions.loan_id 照 V013 先例直挂：保留软删贷款的历史引用不置空
-- （对齐 ADR-0051 PolicyReference 语义），外键 RESTRICT。
-- 发布边界：基线在 v0.12.0 tag 之后 44 个提交，本迁移为未发布的新增文件，
-- 不走已发布迁移就地修改路径。

CREATE TABLE IF NOT EXISTS loans (
    id                              TEXT PRIMARY KEY,
    name                            TEXT NOT NULL,
    debt_account_id                 TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    default_payment_account_id      TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    interest_category_id            TEXT NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    repayment_method                TEXT NOT NULL CHECK(repayment_method IN ('equal_payment', 'equal_principal', 'interest_only')),
    initial_principal_cents         INTEGER NOT NULL CHECK(initial_principal_cents > 0),
    annual_rate_bps                 INTEGER NOT NULL CHECK(annual_rate_bps >= 0),
    total_periods                   INTEGER NOT NULL CHECK(total_periods >= 1),
    repayment_day                   INTEGER NOT NULL CHECK(repayment_day BETWEEN 1 AND 31),
    first_repayment_date            TEXT NOT NULL,
    status                          TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'paid_off')),
    is_deleted                      INTEGER NOT NULL DEFAULT 0 CHECK(is_deleted IN (0, 1)),
    version                         INTEGER NOT NULL DEFAULT 1,
    device_id                       TEXT NOT NULL,
    created_at                      TEXT NOT NULL,
    updated_at                      TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_loans_active_debt_account
    ON loans(debt_account_id) WHERE is_deleted = 0 AND status = 'active';

CREATE INDEX IF NOT EXISTS idx_loans_status
    ON loans(status, is_deleted);

CREATE TABLE IF NOT EXISTS loan_rate_changes (
    id                TEXT PRIMARY KEY,
    loan_id           TEXT NOT NULL REFERENCES loans(id) ON DELETE RESTRICT,
    effective_date    TEXT NOT NULL,
    annual_rate_bps   INTEGER NOT NULL CHECK(annual_rate_bps >= 0),
    note              TEXT,
    is_deleted        INTEGER NOT NULL DEFAULT 0 CHECK(is_deleted IN (0, 1)),
    version           INTEGER NOT NULL DEFAULT 1,
    device_id         TEXT NOT NULL,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_loan_rate_changes_loan
    ON loan_rate_changes(loan_id, effective_date);

CREATE TABLE IF NOT EXISTS loan_prepayments (
    id                      TEXT PRIMARY KEY,
    loan_id                 TEXT NOT NULL REFERENCES loans(id) ON DELETE RESTRICT,
    prepayment_date         TEXT NOT NULL,
    kind                    TEXT NOT NULL CHECK(kind IN ('partial', 'full_settlement')),
    principal_cents         INTEGER NOT NULL CHECK(principal_cents >= 0),
    accrued_interest_cents  INTEGER NOT NULL DEFAULT 0 CHECK(accrued_interest_cents >= 0),
    fee_cents               INTEGER NOT NULL DEFAULT 0 CHECK(fee_cents >= 0),
    strategy                TEXT CHECK(strategy IS NULL OR strategy IN ('shorten_term', 'reduce_payment')),
    payment_tx_id           TEXT REFERENCES transactions(id) ON DELETE RESTRICT,
    interest_tx_id          TEXT REFERENCES transactions(id) ON DELETE RESTRICT,
    fee_tx_id               TEXT REFERENCES transactions(id) ON DELETE RESTRICT,
    is_deleted              INTEGER NOT NULL DEFAULT 0 CHECK(is_deleted IN (0, 1)),
    version                 INTEGER NOT NULL DEFAULT 1,
    device_id               TEXT NOT NULL,
    created_at              TEXT NOT NULL,
    updated_at              TEXT NOT NULL,
    CHECK((kind = 'partial' AND strategy IS NOT NULL) OR (kind = 'full_settlement' AND strategy IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_loan_prepayments_loan
    ON loan_prepayments(loan_id, prepayment_date);

CREATE TABLE IF NOT EXISTS loan_occurrences (
    id                        TEXT PRIMARY KEY,
    loan_id                   TEXT NOT NULL REFERENCES loans(id) ON DELETE RESTRICT,
    period_number             INTEGER NOT NULL CHECK(period_number >= 1),
    due_date                  TEXT NOT NULL,
    planned_payment_cents     INTEGER NOT NULL CHECK(planned_payment_cents >= 0),
    planned_principal_cents   INTEGER NOT NULL CHECK(planned_principal_cents >= 0),
    planned_interest_cents    INTEGER NOT NULL CHECK(planned_interest_cents >= 0),
    status                    TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'paid', 'cancelled')),
    payment_tx_id             TEXT REFERENCES transactions(id) ON DELETE RESTRICT,
    interest_tx_id            TEXT REFERENCES transactions(id) ON DELETE RESTRICT,
    idempotency_key           TEXT NOT NULL UNIQUE,
    is_deleted                INTEGER NOT NULL DEFAULT 0 CHECK(is_deleted IN (0, 1)),
    version                   INTEGER NOT NULL DEFAULT 1,
    device_id                 TEXT NOT NULL,
    created_at                TEXT NOT NULL,
    updated_at                TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_loan_occurrences_period
    ON loan_occurrences(loan_id, period_number) WHERE is_deleted = 0;

CREATE INDEX IF NOT EXISTS idx_loan_occurrences_loan_status
    ON loan_occurrences(loan_id, status, due_date);

CREATE INDEX IF NOT EXISTS idx_loan_occurrences_due
    ON loan_occurrences(due_date) WHERE is_deleted = 0;

ALTER TABLE transactions ADD COLUMN loan_id TEXT REFERENCES loans(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_transactions_loan
    ON transactions(loan_id) WHERE loan_id IS NOT NULL AND is_deleted = 0;
