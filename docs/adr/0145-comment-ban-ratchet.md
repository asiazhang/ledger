# ADR-0145: 代码注释零容忍禁令与注记归位

- 状态：已采纳（全仓注释基线已于 `#2212` 归零，门禁运行于零容忍模式；棘轮机制保留为休眠能力）
- 关联：`ADR-0112`、`ADR-0083`、`ADR-0087`、`ADR-0093`、`ADR-0124`、`ADR-0125`、`ADR-0130`、`.agents/skills/delete-comment/SKILL.md`、豁口跟踪 issue `#2213`

## 背景

在 agent 主导开发下，代码注释容易演化为漂移的第二事实源，且旧有的模块文件头 / `//!` 注记（曾见原 ADR-0113）既不被机器消费又易与文档脱节。清零后全部非豁免注释迁移至 **ADR 本体 + 守门脚本数据面**，确保删注释不蒸发知识。

## 决策

### 1. 禁令辖域与扫描边界

- **覆盖全部代码与配置注释**：Rust（`///`、`//!`、`//`、`/* */`）、TS/Vue/JS（含 JSDoc）、shell 行首 `#`、`Cargo.toml` / `.kache.toml` `#` 行、`package.json` `"//"` 数据键。
- **不辖范围**：Markdown 文档（`docs/`、词汇表、ADR、skill）、`node_modules` / `target` / `dist` / `.git`、`scripts/fixtures/`（掩码语料与门自用数据面）。`.mjs` 等非常规 JS 扩展名与 Vue 模板 HTML 注释靠评审兜底。

### 2. 豁免闭集（扩豁免即修订本 ADR）

仅三类语义载体豁免且门禁单列计数：
1. **`// SAFETY:` 形态**：行 trim 后以 `//`（可带 `/` 或 `!`）起头且紧跟 `SAFETY` 与冒号/括注——承载 `unsafe` 块正确性前提（仅首行豁免）。
2. **shebang 行**：shell 首行 `#!`。
3. **`compile_fail` doctest 载体（`#2207`）**：Rust `///` / `//!` 中位于 ```` ```compile_fail ```` / `~~~compile_fail` fence 起止与体内行（`rust`/`ignore`/`no_run` 不豁免）。

### 3. 注释识别口径

- **Rust 与 TS/Vue**：行掩码口径（Rust `test_support::scan::mask_non_code` 与 TS `maskNonCode` / `maskComments` 双源通过共享语料夹具防漂移；`'\u{…}'` 转义双侧一致不作字面量识别，非 ASCII 标识符紧邻原始串/非 BMP char TS 侧按 ASCII/UTF-16 近似，`keepLiterals` 仅 TS 侧提供；`#2211` 补齐同行正则字面量前导字符闭集与 `return` 启发式识别，续行除法靠评审兜底）。
- **shell / TOML / `package.json`**：单消费方门内确定性规则（行首 `#` 豁免 shebang、`"//":` 行；行尾 `#` 与折行值靠评审兜底）。

### 4. 运行模式：零容忍与休眠棘轮

- 基线文件 `scripts/fixtures/comment-baseline.json` 缺席即启用**零容忍模式**（任何新增非豁免注释即红）。若重新存在基线文件则切换回棘轮模式（格式非法仍 fail loud 红；重开棘轮须修订本 ADR）。

### 5. 存量四分类处置（优先级：决策记录 > 豁口辩护 > 失准 > 同义复述）

流程载体为 `.agents/skills/delete-comment/SKILL.md`（术语归测试基础设施域）：
- **决策记录**：代码查不到的真实理由 → 先并入对应 ADR、词汇表或守门数据面，再删注释（信息不蒸发）。
- **豁口辩护**：为权宜实现辩护 → 登记至 `#2213`（位置 + 豁口 + 修复票）后删注释，修复不与清理捆绑。
- **失准**：与代码矛盾 → 以代码为准删注释（若暴露真实需求缺口按范围外纪律报告）。
- **同义复述**：复述代码已有语义 → 直接删。

### 6. 注记住址改址

模块/crate 的职责、不变量、ADR 指针与陷阱注记，统一改住 **ADR 本体 + 守门脚本数据面**，废止文件头与 `//!` 作者注记规范。

## 随清零收口至本 ADR 的独有决策记录（#2205 / #2206）

- **vitest `clearMocks`**：每测前清空替身调用记录而不重置静态实现，覆盖共享接缝外的模块级替身。
- **vitest 测试环境分域（多 `project`）**：单根配置按运行环境互斥分三域（应用壳 jsdom、包内纯逻辑默认 node、DOM 依存包显式登记 jsdom），防双跑与漏跑；`scripts/` 守门测试归 Bun。
- **vitest 测试不挂样式插件**：前端测试装配不挂 vanilla-extract 构建插件，样式模块在测试下走纯运行时求值，主题合同经官方 adapter 断言（`ADR-0093`）。
- **前端单测 30s 墙钟预算**：默认套件单用例 30s 上限覆盖高负载微任务与过渡动画，拒绝用自动 retry 掩盖间歇失败；多迭代性能基准独立预算。
- **备份版本锁步（backup crate）**：`after_commit_hook` 以编译期 `env!("CARGO_PKG_VERSION")` 写备份元数据 `app_version`，workspace 成员升版须同步，否则元数据版本失真。
- **默认 bin 与 bin 单测排除（根包）**：第二 bin `ledger-perf` 存在下显式 `default-run` 指向主程序；`main.rs` 声明 `test = false` 免链免跑（受 `scripts/test-exec.ts` 守门），`ledger-perf` 留单测豁免。
- **updater `default-features = false`（根包，伴随 `ADR-0124`）**：default 含 `system-proxy`，在 macOS 下 `hyper-util` 只读代理地址不读例外表，会劫持行情测试对 `127.0.0.1` 的直连请求；故显式仅启 `rustls-tls` 与 `zip`（macOS `.app.tar.gz` 解包依赖此 feature）。
- **dev 依赖去符号（根包 `[profile.dev.package."*"] debug = false`）**：消除 Xcode 26 `ld` 对 kache 共享 store 还原产物追溯 DWARF/OSO 路径的告警，不影响业务 crate 断点调试。
- **release 产物瘦身（根包 `[profile.release]`，`#1999`）**：启用 strip + LTO + `codegen-units = 1` 压减 APK/二进制体积；刻意不设 `panic = "abort"`（生产代码依赖 `catch_unwind` 保护事务闭包，`ADR-0125`）；`opt-level` 保持默认 3（是否切 `"s"` 以 perf-bench 数据裁决，`#2000`）。
- **infra 保留 `tracing-subscriber` 为常规依赖**：`test_utils` 信号捕获 Layer 随 feature 编入 lib 供下游测试可见，`dev-dependencies` 无法传递进下游闭包。
- **腾讯行情 GBK 解码（market-sync，伴随 `ADR-0130`）**：以 `encoding_rs` 标准 WHATWG 实现解码并 fail-closed，不把替换字符混入权威名称。
- **kache `preserve_incremental` 机理（`.kache.toml`）**：避免 kache 剥离 `-C incremental` 致单行修改重编译退化（~3s → ~18s），把本地增量隔离在旁路同时保留 registry 共享缓存。
- **Windows 控制台抑制（根包 `main.rs`）**：`#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]` 为 release 子系统行为载体，删除该属性会令 Windows 发布版弹出控制台窗口。
- **DMABUF workaround `set_var` 安全前提（根包 `lib.rs` `run()`，`#2190`）**：由 `main()` 同步首调、早于 Tauri 创建任何线程与 async runtime，仅主线程读写进程环境。

## 备选与否决

- 否决仅靠评审劝退、借道 oxlint/clippy（无法覆盖 TOML/`package.json` 且模型不匹配豁免闭集）、`clippy::missing_docs` 以及 per-file 基线/先清后禁。
