# AGENTS.md

给 AI 编程助手的仓库级指导：保留无法机械化守门的稳定原则、工作流与按需文档导航；schema、路由、命令清单和实现细节以代码、脚本及专项文档为准。

## 按需文档导航

`docs/contexts/` 与 `docs/adr/` 均为**按需参考文档**，非每次改动的前置必读；仅在涉及对应主题时查阅。“受影响域”指修改代码所在域、调用到的域、数据模型所属域与用户可见行为所属域。

- **业务规则、领域术语或跨域改动**：`CONTEXT-MAP.md`、受影响域 `docs/contexts/CONTEXT-*.md` 与对应 `docs/adr/`。
- **后端分层与 crate 边界**：ADR-0112、`scripts/check-structure.ts`。
- **金额口径或交易写入接缝**：`docs/contexts/CONTEXT-core.md`。
- **前端状态、界面交互或弹层**：`docs/contexts/CONTEXT-reference-settings.md`、UI/弹层相关 `docs/adr/`、`scripts/check-frontend-structure.ts`、`scripts/check-nsh-ui-guards.ts`。
- **schema、migration 或数据模型**：`docs/model/README.md`、`backend/migrations/`（同步核对发布边界）。
- **编写或修改领域文档、模型文档或 ADR**：`docs/agents/domain.md`（坐标标尺见 `CONTEXT-MAP.md`「结构约定」）。
- **AI 导入 / HTTP 端点**：仅 AI 导入改动读 `docs/contexts/CONTEXT-ai-import.md` 与 ADR-0147/0158；一般 HTTP 端点以实际路由、OpenAPI 契约和 API 集成测试为准。
- **Issue、PR、triage 或依赖关系**：`docs/agents/issue-tracker.md`、`docs/agents/triage-labels.md`。
- **依赖升级、工具链 bump 或发布**：升级读 `docs/agents/dependency-upgrades.md`；发布走 `/run-release`。
- **测试规范与守门清单**：测试与守门相关 `docs/adr/`（ADR-0087 / ADR-0145）、守门挂载登记 `scripts/gate-mounts.ts`（规则以脚本当前行为为准）。

代码行为与词汇表不一致时，按可验证行为修正词汇表；与 ADR 冲突时，先显式报告并确认决策，再修改 ADR 或实现。

## 设计原则与体验取舍

- **性能优先**：用户使用必须快速、丝滑流畅，基本感受不到迟滞感。并发、锁、超时、缓存与加载的取舍按此标尺裁定——等待成功优于即刻失败，且不等可感知失败出现就先行评估方向性方案（先例：#1720 维持 5s `busy_timeout`、#1729 WAL 评估）。
- **最小干扰原则**：非必要不主动弹出对话框打断用户；状态提醒与可选项优先走徽标、行内提示或设置页入口，把确认动作留给用户主动发起的操作（先例：#2854 移除更新弹窗）。
- **键盘优先原则**：桌面端大部分操作支持纯键盘完成，不依赖鼠标；新增或调整交互时同步保持焦点流、快捷键与 `Escape`/回车语义完整。

## 架构与数据契约

- **后端分层语义**（依赖方向 **壳 → 域 → 基础设施 → 协议** 与 crate/区级结构由编译器及 `scripts/check-structure.ts` 守门）：新代码不得扩大壳层业务语义；基础设施（`ledger-infra`）不定义账本数据口径与规则，仅被壳层消费的机制直接归壳层（`backend/crates/app-core/`）；写路径副作用挂载点按「下层定义注册点、上层注册实现、壳层启动时接线」反转，不为消除合法依赖引入端口/事件反转（ADR-0112 决策 5）。
- **金额与交易写入**：金额以整数分表达，换算与展示口径收口 `app/money.ts` 与 Amount 接缝；交易写入改动须保持 Writer、行为编排、定时执行、批量导入和投资路径既有接缝契约一致，新增路径前先核对各入口。
- **余额缓存与读事务闭包**：写路径须在既有事务内触发受影响账户整体重算，缓存行缺失报码化错误、不静默回退（ADR-0067；单写者与禁增量由 `scripts/check-invariants.ts` 守门）；同屏跨语句一致口径的多语句读闭包经 `ensure_transaction` 收进同一读事务，验收带读快照探针测试（删除接线即红）。
- **前端归口与通信边界**：参考数据、设备偏好、后端设置与运行时状态遵循各自领域的单一来源与归口规则（既有限制由 `scripts/check-nsh-ui-guards.ts`、`scripts/check-nsh-ui-isolation.ts` 与 `scripts/check-frontend-structure.ts` 守门）；新增 HTTP-only 端点走 API 契约与 API 集成测试，不扩大无关 IPC 调用面。

## 测试、工作流与发布

- **Rust 测试三层权威与前端测试**：域行为归域单测、壳行为归 API 集成测试、跨模块用户旅程归 e2e BDD；NSH UI 测试归 `nsh test`（仓根执行，入口在 `app/`），守门脚本测试归 `bun test scripts/`，BDD world 只保存跨步骤读写的状态（判据与接线证明见 ADR-0087）。
- **全入口核对与同根因排查**：改动引入「所有入口都必须遵循」的约束时，用 `rg` 枚举全部调用点并逐一核对，交付报告附核对清单；修复缺陷后，用 `rg` 检索同一根因的其他实例并逐一核对。
- **接线型验收判据**：拆票或补判据时，接线 / 时机 / 入口型 ticket 须含「删除即变红」负向条目（断言对准用户可观察结果，不对准线程或函数调用形状；本机 CI 不构建分支以源码扫描守门替代）；领域逻辑型不加。
- **编译加速归口 huacnlee cargo fork（仅本机）**：本机以 fork 的共享构建目录承担跨 worktree 复用与增量保留；仓库不配置 kache 与编译加速 wrapper（`.kache.toml`、`KACHE_BASE_DIR` 已移除，CI 从未使用），未装 fork 的机器与 CI 走原版 cargo。
- **`/implement` 工作流**：有对应 GitHub issue 时先认领（见 `docs/agents/issue-tracker.md`），再建独立 git worktree 并在其中完成编辑、验证与提交——编辑锚点一律取自 worktree 内读取，不复用主仓锚点；开工与提交前各在主仓跑一次 `git status --porcelain`，发现非预期脏改先停下报告；提交前通读完整 diff；默认以本地分支提交为交付终点（不自动推送、不合并 `main`、不主动创建 PR，交付时汇报分支、commit 与验证结果）；仅在用户显式要求时推送分支并创建 PR（不自行合并）；worktree 缺前端依赖时先运行 `pnpm install`。
- **只读与研究纪律**：只读审查不修改、不提交；研究任务是否写入文档，以用户要求和对应 skill 为准。
- **发布边界判断**：修改迁移、AI API 契约、数据模型或准备发布前，先判断当前提交相对最新 tag 的发布边界；无可用 tag 时先报告无法判断，不擅自当作已发布或未发布。已发布 AI API 契约与数据模型在 `0.x` 阶段默认只增不改，确需破坏性变更时须在 `CHANGELOG.md` 对应版本或 `Unreleased` 下增加 `BREAKING` 条目并附迁移说明；已发布迁移的就地修改须在迁移文件头部注明对应 `CHANGELOG.md` 条目，并在 `CHANGELOG.md` 对应版本或 `Unreleased` 下增加 BREAKING 条目。

## 范围外发现

实施中遇到 ticket 范围外的问题，按性质分流：

- **用户可见缺陷**（数据错误、功能失效、安全风险等真实缺陷）：直接修掉；连续发现多个时继续逐个处理、一次性报告。
- **设计或范围问题**（决定该不该改、要不要顺带重构）：停下报告，等确认后再动。
- **既有技术债**（重构、命名、结构归位等整理类工作）：单独立 GitHub issue，交付报告列出编号，不顺手修。

范围外修复统一要求：每个修复单独提交、提交信息写明根因，交付报告显式标注「范围外修复」并列出证据。判据：修掉后行为是否变得更正确——是则修，只是更整齐则立单；归属拿不准时按设计或范围问题停下报告。

## 完成标准

1. 受影响域、入口与分层已识别，改动落在正确接缝；适用测试、文案/错误翻译与文档同步已完成。
2. 代码或脚本改动已运行 `./scripts/check.sh`（默认按变动选跑，选择器 `scripts/change-scope.ts`、门级触发登记 `scripts/gate-mounts.ts`，无变动时无门入选直接通过；门由 Bun 编排器并发执行（cargo 门串行车道，单门耗时与失败汇总输出，`--only <gate-id>` 只跑单门供内层循环；`bun-test-scripts` 按改动 import 图定向、`tsc -p tsconfig.scripts.json` 走增量缓存）；无法归类自动全量，判定有疑义用 `--full`。仍只含静态门，不含 cargo test）；Rust 侧或 NSH UI 代码改动另须运行 `./scripts/test.sh`（默认按受影响包定向执行，`--package`/`--filter` 可再缩窄，`nsh-ui` 桶变动时跑 `nsh test`；无变动桶时打印跳过，全量用 `--full`）；仅文档改动已运行 `./scripts/check-docs.sh`。全量兜底由 CI 每日夜间定时运行（`build.yml` schedule），失败自动落告警 issue（#2438）；子代理开工前不要先跑全量，交付前跑一次默认增量即可。
3. 未解决的 ADR 冲突、无法运行的检查或未提交的改动已明确报告。
