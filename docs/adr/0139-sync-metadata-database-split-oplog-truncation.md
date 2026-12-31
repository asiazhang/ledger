# ADR-0139: 退场独立 sync.db，回归单库 ledger.db 与轻量 sync_dirty 变更捕获

- 状态：已接受（2026-12-30 原位修订：由“拆库 `sync.db` + OpLog 截断”演进为“单库 `ledger.db` + `sync_dirty` 推完即清”；保留 V036–V045 已发布迁移只增不改）
- 日期：2026-09-28（修订：2026-12-30）
- 作者：Ledger 项目
- 关联：ADR-0091、ADR-0125（解除 WAL 互锁）、ADR-0120、ADR-0151、ADR-0153、ADR-0089、ADR-0087

## 背景

原 V036 拆库（`sync.db`）的动因是 `sync_ops` 永不截断且全员无条件记录 OpLog，导致主库膨胀约 1/3。但独立 `sync.db` 带来三项硬代价：① 演示账本与单机账本（以及仅备份/拷贝 `ledger.db` 的场景）因缺少 `sync.db` 直接在 `attach_sync_db` 报 `db.sync-mount-failed` 无法打开；② 跨库 `ATTACH` 事务把主库锁死在 rollback journal（禁 WAL）；③ 备份、恢复、加密与 `schema_guard` 均被迫维护双库成对逻辑。

产品目标已明确为**个人/家庭多端同步**且当前无存量同步用户，因此不再保留独立 `sync.db` 与无界增长的 `sync_ops`。

## 决策

### 1. 回归单库 `ledger.db`，停止创建与挂载 `sync.db`

- 平时建连（`open_connection_in` / `open_connection_readonly_in`）不再 `ATTACH` 任何 `sync.db`，单机账本、演示账本与独立拷贝的 `ledger.db` 均直接可用；
- `schema_guard` 与文件级 `Backup` / 加密同态转换全部收敛回单库 `ledger.db`。

### 2. 已发布迁移兼容窗（V001–V045 只增不改）

- `V036`、`V042` 已随 `v0.20.0` 发布，禁止就地修改；
- 新增 `V046__single_db_sync.sql` 在 `main` 上建立四张轻量同步表（`sync_state`、`sync_peer_positions`、`sync_dirty`、`sync_row_stamps`）与变更触发器；
- `init_db` 仅在 `user_version < 46` 的升级/建库窗口内临时 `ATTACH DATABASE ':memory:' AS sync`（若同目录存在旧 `sync.db` 则临时挂载）以平滑跑完 `V036`–`V045`，到达 `V046` 后立即 `DETACH`，此后不再依赖 `sync.db`。

### 3. 轻量 `sync_dirty` 替代 `sync_ops`（推完即清、单机零开销）

- 仅当 `sync_state.enabled = 1 AND sync_state.applying = 0`（`V046__single_db_sync.sql`，使用持久列 `sync_state.applying` 而非临时表）时，`AFTER INSERT/UPDATE/DELETE` 触发器将变动写入 `sync_dirty(entity_type, entity_id, op, change_seq)`（主键 `(entity_type, entity_id)` 天然合并同批多次修改，序号源自 `sync_state.dirty_seq`）；
- 附表（`transaction_fundings`、`transaction_purchases`、`security_transactions`、`installment_plans`、`scheduled_transfer_plans`、`subscription_plans`、`goal_accounts`、`security_lot_*`）触发器反标顶层聚合根；
- 派生缓存表（`account_balance_cache`、`net_worth_cache`）不挂触发器；`app_settings` 仅白名单键触发；
- 分段成功上传并更新本设备 `stream-*.json`（`row_sync` v3，见 ADR-0153）后，经 `clear_entries_through` 按 `(entity_type, entity_id, change_seq <= entry.change_seq)` 精确清理已推脏行，本地零历史 OpLog 膨胀。

### 4. 单库 Checkpoint 与已启用的 WAL

- Checkpoint 退回单文件加密快照 `checkpoint/<device_id>/cp-{generation:06}.enc`（压缩后 `LSE1` 加密）；
- 已解除与 ADR-0125 的非 WAL 互锁，`backend/crates/infra/src/db/connection.rs` 现已启用 `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;`。

## 否决（防重复提案）

- **延续独立 `sync.db` 与强制挂载报错**：破坏演示账本与单文件容灾体验，并锁死非 WAL，否决；
- **就地修改已发布的 `V036` / `V042` 迁移**：违反发布边界，导致已安装客户端升级路径分叉，否决；
- **在主库内保留无界 `sync_ops` 历史日志**：无必要且抬高单库与备份体积，由 `sync_dirty` + `sync_row_stamps` 取代；
- **依赖缺失 `sync.db` 时静默补建双库**：仍保留双库复杂度和 WAL 限制，不如直接回归单库。

## 后果

- 彻底消除 `db.sync-mount-failed` 与双库成对维护面；
- 主库不再背负 `sync_ops` 体积膨胀，单机与演示账本几乎零同步开销；
- 为 ADR-0125 开启 WAL 扫清前置阻塞。
