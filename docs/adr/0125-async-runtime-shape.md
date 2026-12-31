# ADR-0125: 异步运行时、双连接槽位与锁预算治理

- 状态：已采纳（合并原 ADR-0069 / ADR-0117）
- 关联：`ADR-0120`、`ADR-0139`

## 背景

桌面端要求界面操作无明显迟滞，同时需要保护 SQLite 写一致性、防阻塞 Tokio 调度器，并与同步元数据跨库事务模型严格对齐。

## 关键决策

### 1. 专用双 DB 线程与 `DbSlotPair` 成对切换

- **读写分离的线程所有权**：写连接与专用只读连接各驻独立后台线程并配置 `5s busy_timeout`，通过 `DbSlotPair` 托管。解锁、恢复、迁移路径、加密等切换操作必须执行**成对原子替换**并校验 `swap-epoch`，禁止拆成独立 facade job 或让读写指向不同代次库文件。
- **WAL 模式已开启（单库 `ledger.db`）**：原与 `ADR-0139` 双向互锁的非 WAL 限制来自 `main` + `attached sync.db` 跨库单事务原子性；随着 `ADR-0139` 回归单库 `ledger.db` + 轻量 `sync_dirty`，文件库写连接在鉴权通过后启用 `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;`，所有覆盖/重置/搬迁/恢复替换 `ledger.db` 的单点统一经 `fs_util::remove_sqlite_sidecars` 清理伴生 `-wal`/`-shm` 文件。

### 2. 只读连接安全与 fail-closed

- 只读连接缺失时直接返回码化错误（fail-closed），严禁静默回退到写连接执行查询；只读路径严禁触发 keychain 或生物识别认证。
- 仅保留 2 个显式触发的延迟写后读命令（`dashboard_overview`、`audit_balance_cache`）；`search_transactions` 冗余写已于 `#1726` / `#1727` 移除。

### 3. 写锁入口、Panic 隔离与锁持有预算

- 所有写路径收口 `write_locked` 与 `write_entry_segmented_async`；槽位守卫内运行 `catch_unwind`，若持锁期间 panic，立即执行回滚并标记槽位 taint，拒绝后续复用。
- 运行期启用 1s 锁持有探测告警，并通过 `register_lock_hold_budget` 为已知正当慢路径声明上限——`backup.` 前缀拥有 30s 预算（因 `#1765` 中 `VACUUM INTO` 实测可达 ~2.8s）。

### 4. 后台车道、Job 门控与运行时边界

- **门控状态机**：`db_slot_guard` 与 `db::job_gate` 维护 `Queued → Waiting → Running`，仅允许在 `Waiting` 阶段放弃任务，绝不中途打断 `Running` 数据库操作。
- **行情与日常车道**：异步行情同步使用 `ScopedSession` 与同步结构守卫 `add_fund_by_code_with`，结合 `tokio::sync::Mutex` 自适应限流与 1-overlap 取消防重；日常后台任务经 `lane::start_daily_lane` 隔离；阻塞客户端调用走 `blocking_client_guard`。
- **S3 Bridge 运行时隔离（`#1405`）**：S3 同步桥接的 Tokio runtime 在专用线程闭包内创建与销毁，避免与主 async runtime 生命周期纠缠；同时警惕 `#1403` 教训——配置/开关变更必须核实生产分支而非仅过测试分支。

## 备选与否决

- 否决 `spawn_blocking` 直连共享 SQLite（不可观测、易耗尽线程池）以及允许运行中强行取消 DB job（破坏事务完整性）；WAL + 读池原否决前提（`ADR-0139` 跨库原子性）已随单库同步解除，改归独立阶段验证。
