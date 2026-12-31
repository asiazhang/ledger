# ADR-0087: 测试三层权威、共享工厂器具、按需执行调度与 BDD 步骤深度层

- 状态：已接受（已吸收原 ADR-0084、ADR-0085、ADR-0086、原 ADR-0137 本地变异守则与原 ADR-0156 按需测试/调度规则）
- 日期：2026-09-07（2026-12-31 合并原 ADR-0156 现行规则并替换已退役前端 `invoke` 测试接缝）
- 关联：ADR-0050（错误码契约）、ADR-0067（缓存对拍）、ADR-0083（守门 Bun 运行时）、ADR-0112（后端分层与测试豁免）、ADR-0139（跨库原子性文件库要求）、ADR-0157（全量退役 Tauri）；#2438（夜间全量定时兜底）、#2669 / #2710

## 现行决策

1. **Rust 测试三层唯一权威（失败时修复落在哪层即归哪层，禁止跨层重复覆盖）**：
   - **域单测**：域语义与计算不变量的唯一权威（折算、余额矩阵、清理副作用、错误枚举）；
   - **API 集成测试**（禁用「HTTP 集成测试」）：只断言壳三件套（解包、状态码、错误码）、壳层接线与**接线证明**（请求进写接缝产生可读存在性出现/消失的一步证明，不展开数值细节）；错误码 HTTP 形态由三代表（400 无参 / 400 带参 / 404）锁定；
   - **e2e BDD**：跨模块用户旅程、迁移全链路（产品无单一编排函数）与门禁交互；不展开中间域计算精确值；造数走域公开写入口（无公开入口且依赖库内状态直置者逐条登记 `E2E_REGISTERED_EXCEPTIONS`），未发布迁移或跨库同步旅程由 e2e 承担。
2. **Rust 测试工厂与 BDD 层严格互斥（原 ADR-0084 / 0086 / 0156）**：
   - 测试工厂双层（#2669 / #2710）：无接线层住 `backend/crates/test-support/`（包 `ledger-test-support`，仅依赖 `ledger-infra`，只许出现在 `[dev-dependencies]`）收编 **≥2 域或编译单元消费**且无跨层钩子的器具（无接线建库 `open_bare`/`open_file_bare`/`open_file_scratch_bare`——模板还原与文件库，**跨库 ATTACH 原子性与读快照探针必须用文件库，`:memory:` 不提供多库原子性**、种子 `seed_*`、`FIXED_NOW`、词法掩码、进程隔离 `isolate_home`、读快照探针、zip 元信息合并、op 写失败注入、CHECK 字面量提取与标量读取、`block_on` 转发 `ledger-infra` test-utils 定义点；种子账本 DML 只住该测试 crate，不回 `ledger-infra` test-utils，ADR-0112 禁令不变）；全接线层住 `backend/crates/integration-test-support/`（`open`/`open_file`/`open_file_scratch` 先 `install_test_wiring()` 再转调无接线层，及依赖同步引擎/账户域的 `channel`、`assert_balance_cache_matches_realtime` 与 s3 gated stub）；各域测试只直引 `ledger-test-support` 与真实依赖 crate 并显式注册自身真实依赖的 hook，禁止以域测试反依赖壳层全接线兜底；`seed_account` 显式传 `id`、`FIXED_NOW` 仅用于簿记戳、域时刻由调用方显式传；
   - BDD 共享层分「L1 纯步骤输入工厂 + L2 公开写入口步骤动词」，由公开入口生成 id 并经名称注册表解析，**绝不消费 `test_support` 工厂/种子/默认值**（防一次默认值修改同时打红两层）；world 快照按域聚为**七分组**（交易 / 计划 / 资产 / 物品 / 保单 / 报表 / 引导，保持「一屏记得住」上限，新快照必归既有组）。
3. **前端测试接缝（NSH UI，`nsh test`）**：
   - 桌面/移动前端测试统一走仓根 `nsh test`（入口在 `app/`），模块替身经 `createMockModules` 注入（原 Vue/Tauri 时代 `invoke` 测试接缝与 `flushPromises` 约定已随 ADR-0157 退役）。
4. **Rust 按需测试与并发调度（吸收原 ADR-0156）**：
   - **声明式域映射**：单一映射表 `scripts/backend-test-scope.ts` 供 CI 与本地 `./scripts/test.sh` 共用，配完整性守门（新增 crate、`backend/tests/*` target、`tests/e2e/features/*.feature` 未登记即红）；命中共享底座、未登记路径或多域大改时自动回退全量；`main` push 与每日夜间 `schedule`（#2438）永不缩减测试范围。
   - **执行调度（不用 `cargo-nextest`）**：复用 `scripts/test-exec.ts` 维持「每测试二进制一进程」，保住 `open_in_memory_initialized()` 的进程内 `OnceLock<TemplateBlob>` 内存模板缓存；按 CPU 核数感知调度并将 `e2e` 等重型任务优先派发重叠执行；`tests/e2e.rs` 经 `LedgerWorld::filter_run` 支持按 `.feature` 按需过滤。
   - **CI 成本与慢测试红线**：不加付费 larger runner；CI 不引入 `rustc-wrapper` 类缓存（本地编译加速归口 huacnlee cargo fork）；`.github/docker/backend-ci.Dockerfile` 预装与 `build.yml` 同版本的 `bun`；测试态 SQLCipher/PBKDF2 允许安全降级 `kdf_iter`（生产不可达），并固定保留生产默认 `256_000` 冒烟用例。
5. **本地按需变异测试守则（原 ADR-0137）**：仅本地按需运行，**不设 CI 定时变异流水线**（实测连续 16 次失败、单批超 180 分钟超时且全量预计 ~124h）；现仅保留 Rust 侧 `cargo mutants`，且必须显式传 `--workspace --test-workspace=true`（缺省仅测根包会静默跳过 `crates/` 成员，#1935）；前端变异测试已整体退役（#2224）。

## 备选与否决

- **API/BDD 复刻域计算或直调 `*_internal` / 两层共享测试种子 / builder 链与 `Default` 种子 / 契约代表扩为全错误码清单**：分别造成多处漂移与同红、隐藏外键与可读性退化、或制造第二份错误枚举测试，全部否决。
- **e2e world 快照与 `CONTEXT-MAP` 一一对应（8–11 组）**：超出单屏记忆上限，否决。
- **引入 `cargo-nextest` 作为默认执行器**：每用例起独立进程会使 `OnceLock<TemplateBlob>` 失效 ~2,000 次并重复跑完整迁移，否决。
- **整包迁入单个 `ledger-test-support` 或将 `seed.rs` 下沉 `ledger-infra` `test-utils`**：分别无法打破依赖环或违反 `check-infra-dml` 分层约束，否决。
- **保留前端变异测试（Stryker 或 `@mizchi/mutator` 替代）**：Stryker 类型检查器与根 `tsconfig` 导出收窄冲突且维护成本高于收益，替代品 `@mizchi/mutator` 原型在耗时、误报与多包类型检查上均不可用，故退役前端变异测试且不引入 `0.x` 替代（#2224）。
