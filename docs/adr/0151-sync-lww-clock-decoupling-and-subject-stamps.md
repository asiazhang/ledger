# ADR-0151: 多端同步 LWW 时钟与流序号解耦，及截断后主体戳记表

- 状态：已接受（待实施；合并裁决 #2561 与 #2568，修订 ADR-0091 与 ADR-0139）
- 日期：2026-12-21
- 作者：Ledger 项目
- 关联：ADR-0091（修订其全序键语义）、ADR-0139（修订其 `sync.db` 四表闭集为五表闭集）、ADR-0101（`subject()` 标签单源）；issue #2561、#2568、#2564

## 背景

`sync-engine` 多端仿真与 proptest（#2528 / PR #2564）暴露了同一全序机制下的两个永久静默分叉缺陷（双端 `parked` 全空、无报错、`account_balance_cache` 与业务表长期不一致）：

1. **非 Lamport 时钟导致顺序编辑逆序（#2561）**：`sync-protocol` 中 `device::logical_clock` 仅本地自增，重放外来 op 时从不合并对方时钟；同时 `op.clock` 又身兼两职——既作同设备连续流序号（驱动 `position::advance` 连续前缀、`channel` 分段命名与安全水位截断），又作跨设备 LWW 全序键 `(clock, device_id)`。高时钟端 A 的状态同步到低时钟端 B 后，B 顺序编辑得到更小的 `(clock, dev_b)`，A 按 `Superseded` 丢弃、B 本地保留。
2. **截断删除 LWW 证据导致并发低键 op 迟到覆盖胜者（#2568）**：`has_later_subject` 仅扫描 `sync_ops`；当某端的高键 op 经 ADR-0139 检查点安全水位截断（`delete_stream_before`）从 `sync_ops` 删除后，并发低键 op 迟到时无法感知已截断的更高全序键，直接回放覆盖胜者。

另外，`bootstrap_from_checkpoint` 重建完 `sync.db` 后以新设备 `logical_clock = 0` 覆写 `sync_device`，若无独立 Lamport 时钟初始化，新引导端首笔编辑也会触发同类因果逆序。

前置事实：多端同步功能当前尚无存量用户，**无需考虑 wire 格式或检查点快照的向后兼容性**；但 `V020`–`V040` 已随 `v0.12.0` 发布，schema 变更仍须通过新增迁移落地以守住桌面端主库既有迁移链。

## 决策

### 1. 流序号与 LWW 全序键解耦（解决 #2561）

- **`clock` 专职同设备连续流序号**：保留既有 `sync_device.logical_clock`、`sync_ops.clock`、`sync_parked_ops.clock` 与 `SyncOp.clock` 的严格连续递增语义（1, 2, 3, ...），`position` 连续前缀、`channel` manifest/分段命名与安全水位截断**零改动**。
- **新增独立纯 Lamport `lww_clock`**：在 `sync_device`、`sync_ops`、`sync_parked_ops` 与 `SyncOp` wire 结构新增 `lww_clock: i64`。
- **全序键切换**：`engine::total_order`、`order_key` 与 `has_later_subject` 统一改按 `(lww_clock, device_id)` 比较；同设备内两时钟同调单增，自然保持流内顺序。

### 2. 新增第五张表：主体戳记表 `sync_subject_stamps`（解决 #2568）

- **修订 ADR-0139 闭集**：`sync.db`（`SYNC_TABLES`）由四表闭集扩为**五表闭集**，新增 `sync_subject_stamps(entity, entity_id, max_lww_clock, max_device_id, updated_at)`，主键 `(entity, entity_id)`。
- **作用边界**：仅记录 `subject()` 返回 `Some(entity_id)` 的命令；无实体指向的命令（如 `PhysicalAssetCommand::UpdateValuation`）维持不参与同实体 LWW 的契约。
- **裁决单源**：`has_later_subject` 改为按 `(entity, entity_id)` 主键直查 `sync_subject_stamps`，比较 `(max_lww_clock, max_device_id) > (op.lww_clock, op.device_id)`，不再扫描 `sync_ops`。
- **保留策略**：OpLog 截断永不删除 `sync_subject_stamps`（含软删实体的戳记，防迟到低键 Create/Update 复活已删行）；v1 永不清理，行规模随「曾触达的不同实体总数」而非「编辑操作总数」增长。

### 3. 状态维护时机与原子边界

所有更新须与 op 落库同处 ADR-0139 跨库单一事务内：

| 路径 | `sync_device.logical_clock` | `sync_device.lww_clock` | `sync_subject_stamps`（仅 `subject() == Some`） |
|---|---|---|---|
| `record_local` | `+1` | `+1` | 单调 UPSERT |
| `replay_one` → `Applied` / `Deduped` | 不变 | `MAX(local, op.lww_clock)` | 单调 UPSERT |
| `replay_one` → `Superseded` | 不变 | `MAX(local, op.lww_clock)` | 不变（既有键更大） |
| `replay_one` → `Parked`（含 `schema_ahead` / `undecodable` / 重放失败） | 不变 | 不变（防异常/损坏 op 拉高时钟） | 不变 |
| `replay_one` → `Skipped`（已知或 `clock <= position`） | 不变 | 不变 | 不变 |

- **引导初始化**：`bootstrap_from_checkpoint` 重建五表后，保留新设备自身 `device_id` 与连续 `logical_clock`，并将其 `lww_clock` 初始化为 `MAX(原本地 lww_clock, 快照 sync_device.lww_clock, 快照 sync_subject_stamps.max_lww_clock 最大值, 快照 sync_ops.lww_clock 最大值)`。
- **快照随行**：`sync_subject_stamps` 纳入 `SYNC_TABLES`，经 `VACUUM sync INTO` 自动随检查点与双库备份迁移。

### 4. 迁移与无兼容负担边界

- 新增迁移（`V042` 起步）完成加列、建 `sync_subject_stamps` 表及从现存 `sync_ops` 的最简 `INSERT ... SELECT` 初始化；**不就地修改已发布的 `V020`–`V040`**。
- 不为旧 `SyncOp` JSON 添加 `serde(default)` 兼容层，不为旧四表检查点写降级回填逻辑。

## 备选与否决

- **直接对 `clock` 做 Lamport 合并并重写位点为非连续集合**：破坏 `position` 连续前缀、`channel` 分段命名与安全水位截断的全部不变量，改动面远超收益，否决。
- **采用 HLC 混合逻辑时钟 `(wall_ms, counter, device_id)`**：额外引入墙上时钟漂移与序列化复杂度；纯 Lamport 已严格保证因果序（`A → B ⇒ lww(A) < lww(B)`），满足 #2561 与 #2568 全部要求，否决。
- **部分截断（保留每实体最新一条胜者 op 行于 `sync_ops`）**：永久残留全量 JSON payload，打破 `MIN(clock)` / 前缀截断模型，否决。
- **在主库 15+ 张业务表各加 LWW 戳记列**：污染主库、违背 ADR-0139 双库边界，且仍需额外处理硬删行与单例设置实体，否决。
- **让 `Parked` / `undecodable` op 也推进 `lww_clock`**：损坏或不可解析 op 可能将时钟拉高至极大值，破坏后续合并秩序，否决。

## 后果与实施清单

- **实施 PR 需同步修订 `CONTEXT-sync.md`**（本 ADR 落地前词汇表按「四不进」不预写规划）：
  - `TotalOrder`：全序键改为 `(Lamport 逻辑时钟, DeviceId)`，明确与同设备连续流序号解耦；并将「败者仍保留在 OpLog 中可审计」对齐 ADR-0139 截断边界（「败者在截断前保留在 OpLog 中可审计」）。
  - 新增 `SubjectStamp`（主体戳记）：定义每实体已裁决最大全序键、跨 OpLog 截断与检查点引导存活（避用「主体水位」，以免与 `Checkpoint` 安全水位混淆）。
- **测试验收**（对应 #2561 与 #2568）：
  - `simulation` 中 `probe_sequential_edit_from_lower_clock_device_permanently_diverges` 翻转为断言收敛一致；
  - 新增「并发低键 op 迟到已截断高键 op 所在端 → 高键胜者不回退」确定性探针，以及「检查点引导后新端首笔编辑不输给快照历史实体」测试；
  - 彻底移除 `simulation` 的 `write_would_invert_causal_clock` 过滤后，回归种子 `cc 3016...` 与 proptest 全套绿；
  - `has_later_subject` 接线具备负向验证（绕开 `sync_subject_stamps` 回到只查 `sync_ops` 即变红）。
- **可选顺带清理**：`has_later_subject` 切换至主键直查后，`sync_ops` 上原 `idx_sync_ops_entity_id` 索引无其余读路径依赖，可在实施 PR 核对后移除。
