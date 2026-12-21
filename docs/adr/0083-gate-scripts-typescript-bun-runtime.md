# ADR-0083: 守门脚本 TypeScript 化、Bun 运行时与挂载登记单源

- 状态：已接受（改判 ADR-0047「Node，无依赖」中的运行时表述为 Bun；正文已按 #1149、#1682/#2204、#1991/#1995 现行态收敛）
- 日期：2026-09-06（现行态收敛：2026-11-21）
- 作者：Ledger 项目
- 关联：ADR-0047（命令注册守门，运行时表述由本 ADR 改判）；ADR-0049 / ADR-0087 / ADR-0112（各守门脚本与断言强度）；ADR-0145（守门注释清零与数据面收口）；#734 / #737 / #1149 / #1682 / #1991 / #1995 / #2204

## 背景

仓库守门脚本（`scripts/check-*.ts`）承载全仓关键的白名单、词法掩码与边界扫描规则。早期使用无类型 JS 靠 Node 运行，类型错误只能运行时暴露，测试文件也缺少类型检查；同时 `scripts/*.test.ts` 一度由 Vitest 在 Node 下收集却再 `spawnSync('bun')`，且质量门在 `check.sh` 与 CI workflow 中的挂载缺乏单一事实源，容易静默漏挂。

## 决策

### 1. 守门脚本全量 TypeScript 化，零 npm 运行时依赖

- 所有守门脚本以 `.ts` 编写，仅使用 `node:` 内置模块（由 Bun 内建兼容层实现），保持零 npm 运行时依赖；`@types/node` 与 `bun-types` 仅为 devDependency 服务类型检查。

### 2. 双运行时严格分治（#1991 / #1995）

- **门槛脚本与守门测试 = Bun（固定版本 1.5.0）**：脚本执行方式为 `bun scripts/check-*.ts`；全部守门测试 `scripts/*.test.ts` 的**唯一运行口径为 `bun test --parallel scripts/`**，测试文件显式 `from "bun:test"`（消除隐式 `"vitest"` 别名依赖），仍经 `spawnSync('bun', …)` 覆盖真实门槛路径。本地 `check.sh` 缺失 `bun` 时显式报错退出，绝不静默降级回 Node。
- **前端构建与前端测试 = Node@22**：`vite` / `vitest` / `vue-tsc` 等前端工具链跑在 Node；Vitest 收集范围不含 `scripts/`，前端测试与 CI `frontend-test` 分片均不依赖 `bun` 在场。
- **改判 ADR-0047**：保留「零 npm 依赖」，运行时由 Node 改判为 Bun。

### 3. 独立类型检查工程（`tsconfig.scripts.json`）

- 公共 `compilerOptions` 与根工程共用 `extends` 源 `tsconfig.base.json`（#1149），独立工程的 `types` 显式包含 `node`、`bun-types`（精确 1.5.0）与 `vitest/globals`（服务测试助手与部分测试全局）；由 `vue-tsc` 执行，挂入 `check.sh` 与 CI `frontend` job。

### 4. 质量门挂载登记单源（`scripts/gate-mounts.ts`，#1682 / #2204）

质量门「哪些门被跑、挂在哪个宿主」的单一事实源住 `scripts/gate-mounts.ts`（`GATE_MOUNTS`），而非靠 `check.sh`、CI workflow 与注释三处手写对账：
- **判定语义 = per-host 行首前缀**：宿主文件非注释行 trim 后行首匹配登记前缀，天然免疫 `echo "▶ …"` 展示行假绿，且显式表达本地与 CI 步骤间的命令形态差异。
- **本地由登记生成、CI 手写核对**（#2441）：本地执行面收口于登记表的 `command`，Bun 编排器（`scripts/check.ts`，`check.sh` 仅薄封装）按登记并发派发（cargo 门因共享 target 锁单独串行）；本地 command 直调 `node_modules/.bin` 而非 `pnpm exec`——worktree 中每次 `pnpm exec` 都触发依赖校验、并发下撞 install 临时目录竞态，CI 步骤保持 `pnpm exec` 不变。CI workflow 保持手写，由 `gate-mounts.test.ts` 按 CI 宿主前缀文本核对双向全等，本地接线由编排器 `--list`/`--only` 可观察行为测试守住——任一侧删挂载或删登记至少一条测试变红（ADR-0087）。新增守门须同步登记 `command` 与 CI 挂载（本地无额外手写行）。
- **贵门本地形态**（#2444）：`bun test scripts/` 本地按改动经脚本 import 图反向闭包定向到受影响测试文件（全量与非脚本路径变动保守全量，CI 步保持全量）；两道 `vue-tsc` 本地走 `--incremental` 并写 `tsBuildInfo` 到 `node_modules/.cache`（实测注入类型错误仍红、热跑约为全量三分之一，CI 步保持非增量全量兜底）。
- **Rust 测试受影响面**（#2446）：本地测试执行按 cargo metadata 反向依赖闭包只跑受影响包的测试二进制（覆盖守门仍全量核对目标清单，漂移不因过滤放行），clippy 同口径按 `-p` 闭包选跑；壳路径改动回退整 workspace，CI 保持全量。依赖边只取生产边（normal+build）：dev 边图实测把任一闭包撑到全工作区（21 包），仅经 dev 边受影响的测试本地漏跑、由 CI 与夜间全量兜底。

## 备选与否决

- **Node `--experimental-strip-types`**：erasable-only 子集受限且版本门槛高，否决。
- **`tsx` devDependency**：破坏守门脚本零 npm 依赖自持性，否决。
- **保持 `.js` + JSDoc**：类型表达力不足且补不上测试助手类型缺口，否决。
- **由 Vitest 收集并运行 `scripts/*.test.ts`**：造成前端测试套件强依赖 `bun` 在场，制造双运行时灰色地带，已于 #1991 淘汰。

## 后果

- 本地开发机与 CI `frontend` job 需安装固定版本 Bun（1.5.0），缺失即显式报错；CI `frontend-test` 分片零 Bun 依赖。
- 守门测试经真进程 `spawnSync` 覆盖外部退出码与输出契约，全量 `bun test --parallel scripts/` 与 `gate-mounts.test.ts` 守住质量门槛不漏挂、不漂移。
