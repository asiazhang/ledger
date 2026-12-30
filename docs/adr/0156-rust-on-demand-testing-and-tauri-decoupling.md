# ADR-0156: Rust 按需测试、执行调度增强与 Tauri 依赖彻底解耦

- 状态：部分替代（2026-12-26 定案并实施；其中 `ledger-tauri-adapter` 与 `tauri-app` 解耦过渡层已随 [ADR-0157](0157-retire-tauri-full-migration.md) 全量退役 Tauri 移除，原 `src-tauri/` 目录已更名为 `backend/`；按需测试映射、调度增强、`ledger-test-support` 双层拆分与慢测试减重决策继续有效）
- 日期：2026-12-26
- 关联：ADR-0083（守门脚本 Bun 运行时）、ADR-0087（测试三层权威与共享测试支持）、ADR-0112（后端分层与 crate 边界）、ADR-0125（异步运行时与锁预算）、ADR-0155（NSH TSX 桌面端并行重写与 `nshm` 进程内后端）、#2438（夜间全量定时兜底）、#2446（`affected-packages.ts`）、#2645（`nsh-ui` 后端接缝盘点）

## 背景与实测基线（2026-12-26）

公开仓库（`ubuntu-latest` 托管 runner：4 vCPU / 16 GB RAM）近期成功运行（run `51923536058`，push to `main`；夜间 schedule run `51309048869`）显示，`backend` job 端到端已从 2026-09 旧基线 ~271s 涨至 **487s（8m07s）**：

| 阶段 | 2026-09 旧基线 | 2026-12-26 实测 | 关键观察 |
|---|---|---|---|
| 容器初始化 | 19–31s | 21s（schedule 33s） | 预构建镜像稳态 |
| `Swatinem/rust-cache@v2` 恢复 | 30–42s | 73s（schedule 88s） | `backend` 缓存膨胀至 **~2.1 GB**（`backend-lint` 仅 **~639 MB**） |
| 编译（`cargo test --workspace --lib --test '*'`） | 82–116s | 121s（2m01s） | `Cargo.toml` 实际已是 `[profile.dev.package."*"] debug = false` |
| 测试执行（CI 串行跑 38 个 target） | 102–121s | **261s（4m21s）** | `commands` **94.67s**（75 tests）+ `e2e` **90.23s**（44 feature / 472 场景）占 **71%**；`sync-engine` 29.29s、`infra` 8.54s、`backup` 7.73s，其余 ~30s |

现有按需测试与依赖结构存在四个根因卡点：

1. **CI 未接入按需与并发调度**：`build.yml` 未消费 `affected-packages.ts` 与 `test-exec.ts`，`backend` 全量串行跑、`backend-lint` 全量 clippy；`scripts/change-scope.ts` 与 `scripts/gate-mounts.ts` 位于 `FULL_ONLY_PATHS`，纯选跑脚本改动也会触发 8m+ Rust 全量测试。
2. **20/21 个域 crate 反向 `[dev-dependencies]` 依赖根包 `tauri-app`**：493 处引用 `tauri_app_lib::test_support`、120 处绕道引用 `tauri_app_lib::ledger_*` 重导出，导致改任一域 crate 都无法脱离 `tauri-app`、`tauri` 与全量 21 个 crate 独立编译和测试。
3. **严格传递反向依赖闭包退化为全量**：每个域 crate 均被 `ledger-sync-engine`（17 依赖）与 `tauri-app`（21 依赖）直接依赖；按严格反向闭包计算时，改任一域 crate 都会拉起 `sync-engine` 与 `tauri-app` 全量测试。
4. **4 个域/基础设施 crate 运行期仍直接依赖 `tauri`**：`ledger-infra`、`ledger-backup`、`ledger-market-sync`、`ledger-sync-engine` 的 9 个非测试源文件绑定 `tauri`，既污染所有域 crate 的测试编译图，也阻碍 ADR-0155 / #2648 的 `nshm` 进程内后端零 Tauri 直连。

## 现行决策

1. **保留成本与全量兜底红线（延续 spec #1086 约束 ①②③）**：
   - 不加付费 larger runner；
   - `main` push 与每日夜间 `schedule`（#2438）全量路径不缩减测试范围（`e2e` 不永久挪出全量）；
   - CI 不引入 `rustc-wrapper` 类缓存方案（本地编译加速仍归 kache）；
   - 优先在单 job 内通过并发、按需与减重压低耗时，实测后仍确有必要时再评估拆多 job。

2. **PR 按需测试改为「分层 + 声明式域映射」**：
   - 新增单一声明式映射表 `scripts/backend-test-scope.ts` 供 CI 与本地 `./scripts/test.sh` 共用，并配 bun 完整性守门测试：每个 workspace crate、`backend/tests/*` target、`tests/e2e/features/*.feature` 必须有显式归属（或标为 `full-only`），新增未登记即红。
   - PR 改动单域 crate 时，按映射运行该域及直接业务依赖者单测、对应 `.feature` 与对应 `api_server` 子集；命中共享底座（`ledger-infra`、`migrations/`、`sync-protocol`、`backend/crates/app-core/`、`ledger-test-support`、`Cargo.toml`/`Cargo.lock`）、未登记路径或多域大改时自动回退全量。
   - `main` push 与每日夜间 `schedule` 保持全量运行。

3. **继续复用并增强 `scripts/test-exec.ts`（不引入 `cargo-nextest`）**：
   - 保留「每测试二进制一个进程」的模型，保住 `ledger-infra::db::open_in_memory_initialized()` 内的 `OnceLock<TemplateBlob>` 内存模板库缓存（避免每用例重建 43 条迁移）。
   - 增强 `test-exec.ts` 接入 CI 并统一本地/CI 口径：按 CPU 核数感知调度（兼顾 4C 与 2C 场景避免超订），不再对 `commands` / `sync-engine` 等巨型二进制一刀切强锁 `RUST_TEST_THREADS=1`，并将 `e2e` 作为重型任务优先派发与其它测试重叠执行（消除尾部串行等待）。
   - `tests/e2e.rs` 复用既有 `LedgerWorld::filter_run` 增加按 `.feature` 文件名的按需过滤能力（全量路径不过滤）。

4. **`test_support` 双层拆分，解开 20 个域 crate 的反向 `[dev-dependencies]` 环**：
   - 新建基础测试支持 crate **`ledger-test-support`**（仅依赖 `ledger-infra`，严禁进入产品依赖），收编 `FIXED_NOW`、`ScratchDir`/`ScratchFile`、`seed_*`、`isolate_home`、`snapshot_probe`、`scan`、`zip_meta`、`op_write_failure` 与无跨层钩子的 `open_bare()`。
   - 含跨层依赖的 `s3.rs`、`channel.rs`、`assert.rs` 与全接线 `install_test_wiring()` 留在上层（现已收口 `backend/crates/integration-test-support/`）。
   - 20 个域 crate 移除对旧根包的 `[dev-dependencies]`，按需注册自身测试真实需要的 hook，并清理绕道重导出引用。

5. **从域与基础设施 crate 彻底清零 `tauri` 依赖，收口至独立 `ledger-tauri-adapter`**：
   - 从 `ledger-infra`、`ledger-backup`、`ledger-market-sync`、`ledger-sync-engine` 的 `Cargo.toml` 中彻底移除 `tauri` 依赖（**不保留** optional feature）。
   - `run_db`（原 `tauri::async_runtime::spawn_blocking`）、`start_daily_lane`（原 `tauri::async_runtime::spawn`）迁至 `tokio` 运行时。
   - 新建壳层 crate **`ledger-tauri-adapter`**（归 `LAYER.SHELL`，登记 `scripts/check-structure.ts`），以 newtype（如 `TauriEmitter(AppHandle<R>)`）集中承载 `SignalEmitter`、`EventSink`、行情/回填/汇率进度 emitter、`post_emit_with` 及各运行时上下文的 `AppHandle` 包装，仅供 `tauri-app`（过渡期桌面与原 Android 轨）消费；后续 `ledger-tauri-adapter` 与 `tauri-app` 均已随 ADR-0157 全量退役移除，`ledger-app-core`、`nshm` 与全部域/基础设施 crate 均为零 `tauri` 依赖。
   - `ledger_test_support::block_on` 改用轻量 `tokio::runtime::Builder::new_current_thread()`，将 `ledger-market-sync`（141 处）与 `ledger-infra`（46 处）测试中直调的 `tauri::async_runtime::block_on` 统一迁移。

6. **慢测试画像与安全减重**：
   - 先对 `commands`（94.67s）、`e2e`（90.23s）、`sync-engine`（29.29s）、`backup`（7.73s）、`infra`（8.54s）做单用例耗时画像，排查 `commands/sync_channel.rs` 的 `credential_test_lock` 与 `sleep`/`recv_timeout` 等待。
   - 确认 SQLCipher/PBKDF2 KDF 为主因后，在仅测试编译可见、生产不可达的前提下降低测试态 `kdf_iter`（如 `2_000`），并固定保留少数显式使用生产默认 `256_000` 的冒烟用例。

7. **CI 基建与局部守门收敛**：
   - `.github/docker/backend-ci.Dockerfile` 仅预装与 `build.yml` 同版本的 **`bun`**（不预装 `cargo-nextest`），供 `backend` job 直接运行与本地同源的选择与调度脚本。
   - `backend-lint` 复用 `affected-packages.ts` 的 `clippyArgvForPaths` 做 PR 定向 clippy。
   - 收缩 `FULL_ONLY_PATHS`：`scripts/change-scope.ts` 与 `scripts/gate-mounts.ts` 改动触发全量静态门（`gates` + `frontend`），仅当同时触及 `backend/`、`apps/nsh-ui/ext/` 或 `.github/workflows/build.yml` 时才拉起 Rust `backend`。
   - 专项排查 `backend` 的 `rust-cache` ~2.1 GB 体积构成后再决定缓存分层调整（避免盲改 key 触发无效冷编），并同步刷新 `build.yml` 过期基线与 `debug = false` 注释。

## 备选与否决

- **引入 `cargo-nextest` 作为默认执行器**：否决。`nextest` 每用例起独立 OS 进程，会使 `open_in_memory_initialized()` 的进程内 `OnceLock<TemplateBlob>` 失效 ~2,000 次（被迫重跑 43 条 SQLite 迁移 ~2,000 遍），并放大进程启动与 `isolate_home()` 临时目录开销；CI 现行 `cargo test` 本身已开启多线程 `libtest`，在 2C/4C 上对 CPU 密集型测试无显著额外核收益。
- **在 4 个 crate 内保留 optional `tauri-runtime = ["dep:tauri"]` feature（原 #2645 §4.1 草案）**：否决。保留 optional feature 仍会使域 crate 的 `Cargo.toml`/`Cargo.lock` 悬挂 `tauri` 并在 `clippy --all-features` 中触发编译，不如独立 `ledger-tauri-adapter` 彻底清零干净。
- **将旧 `test_support/` 整包迁入单个 `ledger-test-support` crate**：否决。`s3.rs`、`channel.rs` 与 `install_test_wiring()` 依赖 `ledger-sync-engine` 等上层域 crate，整包迁移无法打破依赖环。
- **将 `seed.rs` 下沉进 `ledger-infra` `test-utils`**：否决。违反 ADR-0112 对 `ledger-infra` 禁含账本数据表 DML 的分层约束（`check-infra-dml`）。
- **严格维持传递反向依赖闭包作为 PR 按需算法**：否决。因 `ledger-sync-engine` 与 `tauri-app` 汇聚依赖全量域 crate，严格反向闭包对任意域改动均退化为几乎全量测试。

## 实施里程碑（待拆票）

1. **观测与误触发止血**：排查 `rust-cache` 2.1 GB 膨胀、慢测试单用例画像、收缩 `FULL_ONLY_PATHS`、刷新 `build.yml` 过期注释与基线。
2. **Tauri 依赖彻底解耦**：新建 `ledger-tauri-adapter`，从 4 个 crate 清零 `tauri` 依赖并迁 `tokio`，清理测试内 187 处 `tauri::async_runtime::block_on`。
3. **`test_support` 双层拆分**：新建 `ledger-test-support`，20 个域 crate 移除 `tauri-app` dev-dep 并清理 120 处 `tauri_app_lib::ledger_*` 绕道引用，同步更新守门路径规则。
4. **声明式按需测试与并发调度**：新增 `scripts/backend-test-scope.ts` 与完整性守门、`e2e` `.feature` 过滤、增强 `test-exec.ts` 接入 CI（镜像补 `bun`）与 `backend-lint` 定向 clippy。
5. **慢测试根因减重**：测试态 KDF 安全降级（保留默认 `256_000` 冒烟）、治理 `credential_test_lock` 与 `sleep`/`recv_timeout` 等待。
