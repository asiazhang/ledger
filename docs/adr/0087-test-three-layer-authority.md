# ADR-0087: 测试三层权威、共享工厂器具与 BDD 步骤深度层

- 状态：已接受（已吸收原 ADR-0084、ADR-0085、ADR-0086 及原 ADR-0137 本地变异守则）
- 日期：2026-09-07（合并收敛：2026-12-07）
- 关联：ADR-0050（错误码契约）、ADR-0067（缓存对拍）、ADR-0083（守门 Bun 运行时）、ADR-0112（后端分层与测试豁免）、ADR-0139（跨库原子性文件库要求）、ADR-0156（`test_support` 双层拆分规划）

## 现行决策

1. **Rust 测试三层唯一权威（失败时修复落在哪层即归哪层，禁止跨层重复覆盖）**：
   - **域单测**：域语义与计算不变量的唯一权威（折算、余额矩阵、清理副作用、错误枚举）；
   - **API 集成测试**（禁用「HTTP 集成测试」）：只断言壳三件套（解包、状态码、错误码）、壳层接线与**接线证明**（请求进写接缝产生可读存在性出现/消失的一步证明，不展开数值细节）；错误码 HTTP 形态由三代表（400 无参 / 400 带参 / 404）锁定；
   - **e2e BDD**：跨模块用户旅程、迁移全链路（产品无单一编排函数）与门禁交互；不展开中间域计算精确值；造数走域公开写入口（无公开入口且依赖库内状态直置者逐条登记 `E2E_REGISTERED_EXCEPTIONS`），未发布迁移或跨库同步旅程由 e2e 承担。
2. **Rust 测试工厂与 BDD 层严格互斥（原 ADR-0084 / 0086）**：
   - 测试工厂双层（ADR-0156 / #2669）：无接线层住 `crates/test-support/`（包 `ledger-test-support`，仅依赖 `ledger-infra`，只许出现在 `[dev-dependencies]`）收编 **≥2 域或编译单元消费**且无跨层钩子的器具（无接线建库 `open_bare`/`open_file_bare`/`open_file_scratch_bare`——模板还原与文件库，**跨库 ATTACH 原子性与读快照探针必须用文件库，`:memory:` 不提供多库原子性**、种子 `seed_*`、`FIXED_NOW`、词法掩码、进程隔离 `isolate_home`、读快照探针、zip 元信息合并、op 写失败注入、CHECK 字面量提取与标量读取、`block_on` 转发 `ledger-infra` test-utils 定义点；种子账本 DML 只住该测试 crate，不回 `ledger-infra` test-utils，ADR-0112 禁令不变）；全接线层留根包 `src/test_support/`（`open`/`open_file`/`open_file_scratch` 先 `install_test_wiring()` 再转调无接线层，及依赖同步引擎/账户域的 `channel`、`assert_balance_cache_matches_realtime` 与 s3 gated stub——其域内消费者 `ledger-sync-engine` 的 `tauri-app` dev-dependency 为结构守门登记的唯一例外）；各域测试只直引 `ledger-test-support` 与真实依赖 crate 并显式注册自身真实依赖的 hook，禁止以域测试反依赖壳层全接线兜底；`seed_account` 显式传 `id`、`FIXED_NOW` 仅用于簿记戳、域时刻由调用方显式传；
   - BDD 共享层分「L1 纯步骤输入工厂 + L2 公开写入口步骤动词」，由公开入口生成 id 并经名称注册表解析，**绝不消费 `test_support` 工厂/种子/默认值**（防一次默认值修改同时打红两层）；world 快照按域聚为**七分组**（交易 / 计划 / 资产 / 物品 / 保单 / 报表 / 引导，保持「一屏记得住」上限，新快照必归既有组）。
3. **前端 `invoke` 测试接缝唯一化（原 ADR-0085）**：
   - 唯一入口内部一次完成替身挂载与每测清理（`overrides 表 → defaults 表 → 参考数据预热兜底 → 未命中 reject`；参考 store 预载 opt-in 默认关）；全局壳层每测自动执行清理四件套与稳定消息实例复位，未布线调用一律按含命令名错误拒绝；不包装 `flushPromises`，目录共享辅助保持薄壳只放本目录特有夹具。
4. **本地按需变异测试守则（原 ADR-0137）**：仅本地按需运行，**不设 CI 定时变异流水线**（实测连续 16 次失败、单批超 180 分钟超时且全量预计 ~124h）；现仅保留 Rust 侧 `cargo mutants`，且必须显式传 `--workspace --test-workspace=true`（缺省仅测根包会静默跳过 `crates/` 成员，#1935）；前端变异测试已整体退役（#2224）。

## 备选与否决

- **API/BDD 复刻域计算或直调 `*_internal` / 两层共享测试种子 / builder 链与 `Default` 种子 / 契约代表扩为全错误码清单**：分别造成多处漂移与同红、隐藏外键与可读性退化、或制造第二份错误枚举测试，全部否决。
- **e2e world 快照与 `CONTEXT-MAP` 一一对应（8–11 组）/ 包装 `flushPromises` / 前端默认开启 store 预载**：分别超出单屏记忆上限、增无意义间接层、或破坏机械替换等价性，否决。
- **保留前端变异测试（Stryker 或 `@mizchi/mutator` 替代）**：Stryker 类型检查器与根 `tsconfig` 导出收窄冲突且维护成本高于收益，替代品 `@mizchi/mutator` 原型在耗时、误报与多包类型检查上均不可用，故退役前端变异测试且不引入 `0.x` 替代（#2224）。
