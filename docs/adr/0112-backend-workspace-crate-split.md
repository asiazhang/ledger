# ADR-0112: 后端 Workspace Crate 拆分与内部边界

- 状态：已采纳（合并原 ADR-0056 / ADR-0059 / ADR-0060 / ADR-0071 / ADR-0111 / ADR-0113）
- 关联：`ADR-0087`、`ADR-0145`、`scripts/check-structure.ts`、`scripts/check-infra-dml.ts`、`scripts/check-panic-gate.ts`

## 背景与架构边界

后端拆分为 Cargo workspace（`crates/*`），强制执行单向依赖分层 **Shell（`src-tauri`）→ Domain（业务域 crate）→ Infra（`ledger-infra`）→ Protocol（`sync-protocol`）**。`CRATES` 策略内核与 root `mod` 投影由 `scripts/check-structure.ts` 守门，任何违例在静态检查阶段即报错。

## 关键决策

### 1. 基础设施（`ledger-infra`）的两项可守门承诺

- **零域依赖与零账本 DML**：`ledger-infra` 不得依赖任何业务域 crate，也不得执行账本表 DML（仅允许 `sync-meta` 元数据与日志操作，由 `scripts/check-infra-dml.ts` 守门）。仅被壳层消费的机制直接归入壳层 `shell_support`，不在 `infra` 造抽象。
- **单调 UUIDv7 与 Web 依赖隔离**：主键生成强制单调递增 UUIDv7（`#1489`）；`axum::IntoResponse` 等协议适配受 `http` feature gate 控制，防止非 HTTP 消费者引入无用依赖。

### 2. 业务域 crate 四区隔离与实体归属

- **四区严格单向**：按消费者界面划分为 `write / read → seams → shared`，强制 **`write ⊥ read`** 正交。根目录单文件必须显式归区，禁止默认回落 `shared`；禁止遗留模块别名转发与 `[package.metadata]`；取消模块级 `//!` 文档头（统一归口 `ADR-0145`）。
- **实体归属启发式**：新实体与逻辑优先归属其**核心写入生命周期所在域**，不因查询便利或前端菜单分布而跨界归域。

### 3. 测试位置、双实例陷阱与 Workspace Lint

- **测试豁免边界**：外部 `tests.rs` / `tests/` 免除分层引用限制，内联 `#[cfg(test)]` **不免除**（白名单优于黑名单，事实投影与策略显式分离）。
- **`test_utils` 同 crate 约束（`#1088`）**：若测试辅助库反向 dev-depends 业务 crate 形成依赖环，Cargo 会编译出两份不兼容的同源类型实例。共享测试工具需贴近同 crate 或保持严格无环。
- **Workspace 统一校验**：各 crate 显式继承 `[lints] workspace = true`，测试与 lint 命令必须携带 `--workspace` / `--all-targets`。

### 4. Panic 构造守门与编译器怪癖

- `[workspace.lints.clippy]` 启用 6 条 restriction lint 禁绝生产路径 panic / unwrap（`scripts/check-panic-gate.ts`）。
- 两处不可消解的编译器限制按局部收口处理：① 集成测试链接 `lib` 时不带 `cfg(test)`，测试夹具文件需显式文件级 `allow`；② 上游 `tauri-macros` 在 async command 展开生成的 `unreachable!()` 不透传条目级 `allow`。

### 5. 决策 5：写路径副作用反转与编译期防线

- **按需反转**：协议定义留在下层 `sync-protocol`；写路径 7 处副作用挂接点按「下层定义注册点、上层注册实现、壳层启动时接线」反转。不为消除合法下层依赖而引入端口/事件反转。
- **`#2204` `compile_fail` doctest 载体陷阱**：Cargo 仅对 `lib` target 执行 doctest，且在存在 dev-dependency 环的域 crate 中会触发双实例编译失败；因此编译期负向防线仅落在无环的 `sync-protocol` 与 `scripts/check-structure.ts` 源码守门中，不放入业务域 crate。

## 备选与否决

- 否决基于 trait 对象的全局注册中心、域内联 `#[cfg(test)]` 豁免、`legacy_exports` 渐进别名过渡以及 `[package.metadata]` 元数据驱动，均因增加隐式耦合或无法消除双实例冲突而被替换。
