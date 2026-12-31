# ADR-0151: 多端同步 LWW 时钟与流序号解耦，及单库行级戳记表

- 状态：已接受（2026-12-30 原位修订：随单库行级增量同步方案迁移为主库 `sync_row_stamps` 与 `sync_state.lww_clock`）
- 日期：2026-12-21（修订：2026-12-30）
- 作者：Ledger 项目
- 关联：ADR-0091、ADR-0139（单库 `ledger.db`）、ADR-0153

## 背景

沿用本 ADR 确立的两条核心不变量（#2561 / #2568）：
1. 流/分段序号（严格递增整数）必须与跨端 LWW 全序键解耦为独立的纯 Lamport `lww_clock`；
2. 裁决某实体“是否已被更新版本覆盖”必须持久化最大 `(lww_clock, device_id)` 戳记，不能依赖会被清理的分段历史。

在 2026-12-30 退场 `sync.db` 与 `DomainCommand` 后，以上两项不变量原封不动承接到主库 `ledger.db` 的单库表上。

## 决策

1. **序号与时钟解耦**：`sync_state.next_seq` 与 `sync_peer_positions.last_seq` 专职同设备分段顺序；`sync_state.lww_clock` 专职纯 Lamport 逻辑时钟（推送打包递增、合并远端记录时取 `MAX(local, remote.lww_clock)`）。
2. **行级戳记表 `sync_row_stamps`（主库内）**：替代原 `sync.db` 中的 `sync_subject_stamps`，主键 `(entity_type, entity_id)`，存储 `(max_lww_clock, max_device_id)`。
3. **裁决与防复活**：合并远端行变更（含 `op = 'delete'` tombstone）时，直查 `sync_row_stamps`；仅当 `(remote.lww_clock, remote.device_id) > (max_lww_clock, max_device_id)` 时写入主行并整组替换附表子行，同时更新 `sync_row_stamps`。删除戳记永不清理，彻底防迟到旧包复活。
4. **冷启动引导**：新设备拉取加密快照后保留本机新 `device_id`，将其 `lww_clock` 初始化为 `MAX(快照 sync_state.lww_clock, 快照 sync_row_stamps.max_lww_clock 最大值)`。
5. **迁移边界**：不就地修改已发布的 `V042`；新表由 `V046__single_db_sync.sql` 在 `main` 上建立。

## 备选与否决

- 其余否决项维持不变（拒绝合并流序号与 LWW 时钟、拒绝引入 HLC 墙钟复杂度、拒绝在全部业务表分散新增 LWW 列）。
