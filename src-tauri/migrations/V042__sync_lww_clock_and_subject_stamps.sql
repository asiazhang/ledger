-- V042：LWW 时钟与流序号解耦 + 主体戳记表（ADR-0151 / #2561 / #2568）。
--
-- 1. sync_device / sync_ops / sync_parked_ops 新增独立纯 Lamport lww_clock 列，
--    从现存本地时钟列初始化；既有 clock/logical_clock 专职同设备连续流序号。
-- 2. sync.db 新增第五张同步表 sync_subject_stamps（五表闭集，修订 ADR-0139），
--    从现存 sync_ops（entity_id 非空）按 (lww_clock, device_id) 取最大键回填；
--    截断永不删此表。
-- 3. 多端同步当前无用户，V020–V040 已随 v0.12.0 发布故走新增迁移，但不做旧
--    wire / 四表检查点兼容回填。

ALTER TABLE sync.sync_device ADD COLUMN lww_clock INTEGER NOT NULL DEFAULT 0;
UPDATE sync.sync_device SET lww_clock = logical_clock;

ALTER TABLE sync.sync_ops ADD COLUMN lww_clock INTEGER NOT NULL DEFAULT 0;
UPDATE sync.sync_ops SET lww_clock = clock;

ALTER TABLE sync.sync_parked_ops ADD COLUMN lww_clock INTEGER NOT NULL DEFAULT 0;
UPDATE sync.sync_parked_ops SET lww_clock = clock;

CREATE TABLE sync.sync_subject_stamps (
    entity TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    max_lww_clock INTEGER NOT NULL,
    max_device_id TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (entity, entity_id)
);

INSERT INTO sync.sync_subject_stamps (entity, entity_id, max_lww_clock, max_device_id, updated_at)
SELECT entity, entity_id, lww_clock, device_id, recorded_at
FROM sync.sync_ops
WHERE entity_id <> ''
ORDER BY lww_clock ASC, device_id ASC
ON CONFLICT(entity, entity_id) DO UPDATE SET
    max_lww_clock = excluded.max_lww_clock,
    max_device_id = excluded.max_device_id,
    updated_at = excluded.updated_at
WHERE excluded.max_lww_clock > sync_subject_stamps.max_lww_clock
   OR (excluded.max_lww_clock = sync_subject_stamps.max_lww_clock
       AND excluded.max_device_id > sync_subject_stamps.max_device_id);
