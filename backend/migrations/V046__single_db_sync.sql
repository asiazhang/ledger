-- V046: 单库多端同步表与变更捕获触发器（ADR-0139 / ADR-0091 / ADR-0151）

CREATE TABLE IF NOT EXISTS main.sync_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 0,
    applying INTEGER NOT NULL DEFAULT 0,
    device_id TEXT NOT NULL DEFAULT '',
    lww_clock INTEGER NOT NULL DEFAULT 0,
    dirty_seq INTEGER NOT NULL DEFAULT 0,
    next_seq INTEGER NOT NULL DEFAULT 1,
    last_pushed_seq INTEGER NOT NULL DEFAULT 0,
    last_sync_at TEXT
);

INSERT OR IGNORE INTO main.sync_state (id) VALUES (1);

CREATE TABLE IF NOT EXISTS main.sync_peer_positions (
    device_id TEXT PRIMARY KEY,
    last_seq INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS main.sync_dirty (
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    op TEXT NOT NULL CHECK (op IN ('upsert', 'delete')),
    change_seq INTEGER NOT NULL,
    PRIMARY KEY (entity_type, entity_id)
);

CREATE INDEX IF NOT EXISTS main.idx_sync_dirty_seq ON sync_dirty (change_seq);

CREATE TABLE IF NOT EXISTS main.sync_row_stamps (
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    max_lww_clock INTEGER NOT NULL,
    max_device_id TEXT NOT NULL,
    PRIMARY KEY (entity_type, entity_id)
);

CREATE TRIGGER IF NOT EXISTS main.trg_sync_transactions_ins AFTER INSERT ON transactions
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('transactions', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_transactions_upd AFTER UPDATE ON transactions
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('transactions', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_transactions_del AFTER DELETE ON transactions
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('transactions', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_accounts_ins AFTER INSERT ON accounts
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('accounts', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_accounts_upd AFTER UPDATE ON accounts
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('accounts', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_accounts_del AFTER DELETE ON accounts
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('accounts', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_categories_ins AFTER INSERT ON categories
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('categories', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_categories_upd AFTER UPDATE ON categories
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('categories', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_categories_del AFTER DELETE ON categories
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('categories', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_merchants_ins AFTER INSERT ON merchants
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('merchants', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_merchants_upd AFTER UPDATE ON merchants
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('merchants', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_merchants_del AFTER DELETE ON merchants
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('merchants', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_budgets_ins AFTER INSERT ON budgets
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('budgets', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_budgets_upd AFTER UPDATE ON budgets
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('budgets', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_budgets_del AFTER DELETE ON budgets
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('budgets', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_goals_ins AFTER INSERT ON goals
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('goals', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_goals_upd AFTER UPDATE ON goals
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('goals', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_goals_del AFTER DELETE ON goals
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('goals', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_insurers_ins AFTER INSERT ON insurers
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('insurers', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_insurers_upd AFTER UPDATE ON insurers
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('insurers', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_insurers_del AFTER DELETE ON insurers
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('insurers', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_policies_ins AFTER INSERT ON policies
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('policies', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_policies_upd AFTER UPDATE ON policies
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('policies', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_policies_del AFTER DELETE ON policies
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('policies', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_items_ins AFTER INSERT ON items
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('items', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_items_upd AFTER UPDATE ON items
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('items', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_items_del AFTER DELETE ON items
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('items', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_loans_ins AFTER INSERT ON loans
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('loans', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_loans_upd AFTER UPDATE ON loans
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('loans', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_loans_del AFTER DELETE ON loans
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('loans', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_loan_occurrences_ins AFTER INSERT ON loan_occurrences
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('loan_occurrences', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_loan_occurrences_upd AFTER UPDATE ON loan_occurrences
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('loan_occurrences', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_loan_occurrences_del AFTER DELETE ON loan_occurrences
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('loan_occurrences', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_loan_prepayments_ins AFTER INSERT ON loan_prepayments
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('loan_prepayments', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_loan_prepayments_upd AFTER UPDATE ON loan_prepayments
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('loan_prepayments', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_loan_prepayments_del AFTER DELETE ON loan_prepayments
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('loan_prepayments', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_loan_rate_changes_ins AFTER INSERT ON loan_rate_changes
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('loan_rate_changes', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_loan_rate_changes_upd AFTER UPDATE ON loan_rate_changes
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('loan_rate_changes', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_loan_rate_changes_del AFTER DELETE ON loan_rate_changes
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('loan_rate_changes', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_physical_assets_ins AFTER INSERT ON physical_assets
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('physical_assets', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_physical_assets_upd AFTER UPDATE ON physical_assets
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('physical_assets', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_physical_assets_del AFTER DELETE ON physical_assets
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('physical_assets', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_scheduled_transactions_ins AFTER INSERT ON scheduled_transactions
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('scheduled_transactions', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_scheduled_transactions_upd AFTER UPDATE ON scheduled_transactions
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('scheduled_transactions', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_scheduled_transactions_del AFTER DELETE ON scheduled_transactions
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('scheduled_transactions', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_scheduled_transaction_occurrences_ins AFTER INSERT ON scheduled_transaction_occurrences
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('scheduled_transaction_occurrences', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_scheduled_transaction_occurrences_upd AFTER UPDATE ON scheduled_transaction_occurrences
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('scheduled_transaction_occurrences', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_scheduled_transaction_occurrences_del AFTER DELETE ON scheduled_transaction_occurrences
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('scheduled_transaction_occurrences', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_currencies_ins AFTER INSERT ON currencies
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('currencies', NEW.code, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_currencies_upd AFTER UPDATE ON currencies
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('currencies', NEW.code, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_currencies_del AFTER DELETE ON currencies
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('currencies', OLD.code, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_exchange_rates_ins AFTER INSERT ON exchange_rates
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('exchange_rates', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_exchange_rates_upd AFTER UPDATE ON exchange_rates
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('exchange_rates', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_exchange_rates_del AFTER DELETE ON exchange_rates
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('exchange_rates', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_fx_rate_history_ins AFTER INSERT ON fx_rate_history
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('fx_rate_history', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_fx_rate_history_upd AFTER UPDATE ON fx_rate_history
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('fx_rate_history', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_fx_rate_history_del AFTER DELETE ON fx_rate_history
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('fx_rate_history', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_instruments_ins AFTER INSERT ON instruments
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('instruments', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_instruments_upd AFTER UPDATE ON instruments
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('instruments', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_instruments_del AFTER DELETE ON instruments
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('instruments', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_market_prices_ins AFTER INSERT ON market_prices
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('market_prices', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_market_prices_upd AFTER UPDATE ON market_prices
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('market_prices', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_market_prices_del AFTER DELETE ON market_prices
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('market_prices', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_price_history_ins AFTER INSERT ON price_history
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('price_history', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_price_history_upd AFTER UPDATE ON price_history
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('price_history', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_price_history_del AFTER DELETE ON price_history
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('price_history', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_security_lots_ins AFTER INSERT ON security_lots
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('security_lots', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_security_lots_upd AFTER UPDATE ON security_lots
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('security_lots', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_security_lots_del AFTER DELETE ON security_lots
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('security_lots', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_pension_profile_ins AFTER INSERT ON pension_profile
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('pension_profile', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_pension_profile_upd AFTER UPDATE ON pension_profile
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('pension_profile', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_pension_profile_del AFTER DELETE ON pension_profile
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('pension_profile', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_physical_asset_valuations_ins AFTER INSERT ON physical_asset_valuations
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('physical_asset_valuations', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_physical_asset_valuations_upd AFTER UPDATE ON physical_asset_valuations
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('physical_asset_valuations', NEW.id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_physical_asset_valuations_del AFTER DELETE ON physical_asset_valuations
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('physical_asset_valuations', OLD.id, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_app_settings_ins AFTER INSERT ON app_settings
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.key IN ('ledger.base_currency')
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('app_settings', NEW.key, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_app_settings_upd AFTER UPDATE ON app_settings
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.key IN ('ledger.base_currency')
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('app_settings', NEW.key, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_app_settings_del AFTER DELETE ON app_settings
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.key IN ('ledger.base_currency')
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('app_settings', OLD.key, 'delete', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_transaction_fundings_ins AFTER INSERT ON transaction_fundings
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM transactions WHERE id = NEW.transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('transactions', NEW.transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_transaction_fundings_upd AFTER UPDATE ON transaction_fundings
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM transactions WHERE id = NEW.transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('transactions', NEW.transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_transaction_fundings_del AFTER DELETE ON transaction_fundings
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM transactions WHERE id = OLD.transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('transactions', OLD.transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_transaction_purchases_ins AFTER INSERT ON transaction_purchases
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM transactions WHERE id = NEW.transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('transactions', NEW.transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_transaction_purchases_upd AFTER UPDATE ON transaction_purchases
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM transactions WHERE id = NEW.transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('transactions', NEW.transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_transaction_purchases_del AFTER DELETE ON transaction_purchases
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM transactions WHERE id = OLD.transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('transactions', OLD.transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_security_transactions_ins AFTER INSERT ON security_transactions
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM transactions WHERE id = NEW.transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('transactions', NEW.transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_security_transactions_upd AFTER UPDATE ON security_transactions
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM transactions WHERE id = NEW.transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('transactions', NEW.transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_security_transactions_del AFTER DELETE ON security_transactions
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM transactions WHERE id = OLD.transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('transactions', OLD.transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_installment_plans_ins AFTER INSERT ON installment_plans
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM scheduled_transactions WHERE id = NEW.scheduled_transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('scheduled_transactions', NEW.scheduled_transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_installment_plans_upd AFTER UPDATE ON installment_plans
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM scheduled_transactions WHERE id = NEW.scheduled_transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('scheduled_transactions', NEW.scheduled_transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_installment_plans_del AFTER DELETE ON installment_plans
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM scheduled_transactions WHERE id = OLD.scheduled_transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('scheduled_transactions', OLD.scheduled_transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_scheduled_transfer_plans_ins AFTER INSERT ON scheduled_transfer_plans
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM scheduled_transactions WHERE id = NEW.scheduled_transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('scheduled_transactions', NEW.scheduled_transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_scheduled_transfer_plans_upd AFTER UPDATE ON scheduled_transfer_plans
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM scheduled_transactions WHERE id = NEW.scheduled_transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('scheduled_transactions', NEW.scheduled_transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_scheduled_transfer_plans_del AFTER DELETE ON scheduled_transfer_plans
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM scheduled_transactions WHERE id = OLD.scheduled_transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('scheduled_transactions', OLD.scheduled_transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_subscription_plans_ins AFTER INSERT ON subscription_plans
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM scheduled_transactions WHERE id = NEW.scheduled_transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('scheduled_transactions', NEW.scheduled_transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_subscription_plans_upd AFTER UPDATE ON subscription_plans
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM scheduled_transactions WHERE id = NEW.scheduled_transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('scheduled_transactions', NEW.scheduled_transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_subscription_plans_del AFTER DELETE ON subscription_plans
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM scheduled_transactions WHERE id = OLD.scheduled_transaction_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('scheduled_transactions', OLD.scheduled_transaction_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_goal_accounts_ins AFTER INSERT ON goal_accounts
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM goals WHERE id = NEW.goal_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('goals', NEW.goal_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_goal_accounts_upd AFTER UPDATE ON goal_accounts
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM goals WHERE id = NEW.goal_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('goals', NEW.goal_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_goal_accounts_del AFTER DELETE ON goal_accounts
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM goals WHERE id = OLD.goal_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('goals', OLD.goal_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_security_lot_adjustments_ins AFTER INSERT ON security_lot_adjustments
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM security_lots WHERE id = NEW.lot_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('security_lots', NEW.lot_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_security_lot_adjustments_upd AFTER UPDATE ON security_lot_adjustments
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM security_lots WHERE id = NEW.lot_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('security_lots', NEW.lot_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_security_lot_adjustments_del AFTER DELETE ON security_lot_adjustments
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM security_lots WHERE id = OLD.lot_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('security_lots', OLD.lot_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_security_lot_conversions_ins AFTER INSERT ON security_lot_conversions
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM security_lots WHERE id = NEW.lot_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('security_lots', NEW.lot_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_security_lot_conversions_upd AFTER UPDATE ON security_lot_conversions
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM security_lots WHERE id = NEW.lot_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('security_lots', NEW.lot_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_security_lot_conversions_del AFTER DELETE ON security_lot_conversions
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM security_lots WHERE id = OLD.lot_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('security_lots', OLD.lot_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;

CREATE TRIGGER IF NOT EXISTS main.trg_sync_security_lot_sales_ins AFTER INSERT ON security_lot_sales
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM security_lots WHERE id = NEW.lot_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('security_lots', NEW.lot_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_security_lot_sales_upd AFTER UPDATE ON security_lot_sales
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM security_lots WHERE id = NEW.lot_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('security_lots', NEW.lot_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
CREATE TRIGGER IF NOT EXISTS main.trg_sync_security_lot_sales_del AFTER DELETE ON security_lot_sales
WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)
    AND EXISTS (SELECT 1 FROM security_lots WHERE id = OLD.lot_id)
BEGIN
    UPDATE sync_state SET dirty_seq = dirty_seq + 1 WHERE id = 1;
    INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq)
    VALUES ('security_lots', OLD.lot_id, 'upsert', (SELECT dirty_seq FROM sync_state WHERE id = 1))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET op = excluded.op, change_seq = excluded.change_seq;
END;
