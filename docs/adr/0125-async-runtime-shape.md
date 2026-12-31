# ADR-0125: 异步运行时、双连接槽位与锁预算治理

- 状态：已采纳（合并原 ADR-0069 / ADR-0117）
- 关联：`ADR-0120`、`ADR-0139`

## 背景

桌面端要求界面操作无明显迟滞，同时需要保护 SQLite 写一致性、防阻塞 Tokio 调度器，并与同步元数据跨库事务模型严格对齐。

## 关键决策

### 1. 专用写线程、同质固定只读连接池（`N = 3`）与成对切换

- **读写分离与共享只读队列**：写连接独占 `db-write` 线程；文件库维护 `N = 3` 条独立只读 `Connection` 槽位（`READ_POOL_SIZE = 3`），各绑专属读工作线程（`db-read-0`、`db-read-1`、`db-read-2`），全部读线程从同一共享读队列（`Mutex<QueueState>` + `Condvar`）拉取作业，避免慢报表查询队头阻塞轻量读且不引入命令白名单分流；单连接内存测试库（`DbState::open_in_memory`）保持 `N = 1` 共享单槽，零死锁兼容既有测试。
- **并发只读建连（无原始 hex 密钥缓存）**：`open_readonly_pool*` 在 `N > 1` 时通过 `std::thread::scope` 并行初始化全部只读连接（加密库并发执行各自 `256_000` 次 KDF 与口令校验），每条只读连接均独立安装 `5s busy_timeout`、`PRAGMA foreign_keys = ON` 与 `perf_trace::install_perf_trace`，不传递或缓存原始 hex 密钥，读路径严禁触发 keychain 或生物识别认证。
- **多槽原子切换与每槽信任隔离**：`DbState::swap_pair`、`placeholderize_read_conn` 与 `replace_read_conn_slots` 必须校验池大小一致、按 `write → read[0..N]` 固定锁序一次锁定全部非别名槽位完成原子替换并逐槽递增 `swap-epoch`；每个读工作线程维护独立的 `SlotWatch` 与 `ConnectionTrust`，panic 回滚失败仅标记受影响槽位不可信，换连后观察到新 epoch 即重置不可信标记。禁止拆成独立 facade job 或让任意读槽停留在旧代次库文件。
- **WAL 模式已开启（单库 `ledger.db`）**：原与 `ADR-0139` 双向互锁的非 WAL 限制来自 `main` + `attached sync.db` 跨库单事务原子性；随着 `ADR-0139` 回归单库 `ledger.db` + 轻量 `sync_dirty`，文件库写连接在鉴权通过后启用 `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;`，所有覆盖/重置/搬迁/恢复替换 `ledger.db` 的单点统一经 `fs_util::remove_sqlite_sidecars` 清理伴生 `-wal`/`-shm` 文件。

### 2. 只读连接安全与 fail-closed

- 只读连接缺失时直接返回码化错误（fail-closed），严禁静默回退到写连接执行查询；只读路径严禁触发 keychain 或生物识别认证。
- 仅保留 2 个显式触发的延迟写后读命令（`query_dashboard_overview`、`audit_balance_cache`）；`search_transactions` 冗余写已于 `#1726` / `#1727` 移除。

### 3. 写锁入口、Panic 隔离与锁持有预算

- 所有写路径收口 `write_locked` 与 `write_entry_segmented_async`；槽位守卫内运行 `catch_unwind`，若持锁期间 panic，立即执行回滚并标记槽位 taint，拒绝后续复用。
- 运行期启用 1s 锁持有探测告警，并通过 `register_lock_hold_budget` 为已知正当慢路径声明上限——`backup.` 前缀拥有 30s 预算（因 `#1765` 中 `VACUUM INTO` 实测可达 ~2.8s）。

### 4. 后台车道、Job 门控与运行时边界

- **门控状态机**：`db::job_gate` 维护 `Queued → Waiting → Running`，仅允许在 `Waiting` 阶段放弃任务，绝不中途打断 `Running` 数据库操作。
- **行情与日常车道**：异步行情同步使用 `ScopedSession`，结合 `tokio::sync::Mutex` 自适应限流与 1-overlap 取消防重；日常后台任务经 `lane::start_daily_lane` 隔离。
- **S3 Bridge 运行时隔离（`#1405`）**：S3 同步桥接的 Tokio runtime 在专用线程闭包内创建与销毁，避免与主 async runtime 生命周期纠缠；同时警惕 `#1403` 教训——配置/开关变更必须核实生产分支而非仅过测试分支。

## 备选与否决

- 否决 `spawn_blocking` 直连共享 SQLite（不可观测、易耗尽线程池）以及允许运行中强行取消 DB job（破坏事务完整性）；原单读线程方案在概览页并发读场景下存在队头阻塞，已演进为同质固定只读连接池（`N = 3`）；否决动态扩缩容与命令名快/慢白名单路由（复杂度高且易漏分类），并暂不引入 SQLCipher 原始 hex 密钥派生/缓存（并行 KDF 已消除串行倍率惩罚）。
