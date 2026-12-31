# 贡献指南

感谢关注开源记账（OpenLedger）！本项目处于快速迭代阶段，欢迎提交 Bug 反馈、功能建议、文档改进与代码 PR。

## 开始之前

- 涉及架构、数据模型或核心业务口径的改动，建议先开 Issue 讨论确认方向，再动手实现。
- 面向 AI Agent 的仓库约定与领域导航见 [AGENTS.md](AGENTS.md)、[CONTEXT-MAP.md](CONTEXT-MAP.md) 与 [docs/adr/](docs/adr/)。
- 本项目使用 GitHub Security Advisories 处理安全漏洞，请勿在公开 Issue 中披露安全问题（详见 [SECURITY.md](SECURITY.md)）。

## 环境准备

| 工具 | 说明 |
| --- | --- |
| Rust 工具链 | 支持 `edition = "2024"`（建议最新 stable） |
| Node.js & pnpm | 版本由 [package.json](package.json) 的 `packageManager` 锁定 |
| `nsh` CLI | 版本范围由 [nsh.json](nsh.json) 声明（当前 `>=0.12.0, <0.13`，CI 固定 `v0.12.0`） |
| Bun | 运行 `./scripts/check.sh`、`./scripts/test.sh` 等守门与测试编排脚本时必需（CI 固定 `1.5.0`） |
| 系统依赖 | Linux 构建需 GTK4 等依赖，可参考 `.github/docker/backend-ci.Dockerfile` |

## 本地开发

```bash
git clone https://github.com/asiazhang/ledger.git
cd ledger
pnpm install

nsh run
```

常用构建与检查命令：

```bash
nsh check
nsh test
nsh build --release
```

提交前请运行仓库守门与测试脚本（默认按变动增量选跑）：

```bash
./scripts/check.sh
./scripts/test.sh
```

如仅修改文档，可运行：

```bash
./scripts/check-docs.sh
```

若需要执行全量静态门禁或测试，可分别传入 `--full`（如 `./scripts/check.sh --full`）。

## 代码与文档约定

- **分层边界**：后端依赖方向为 `壳 → 域 → 基础设施 → 协议`，由编译器与 `scripts/check-structure.ts` 守门。
- **金额口径**：统一以整数分表达，前端换算与展示收口于 `app/money.ts`。
- **Rust 可靠性**：`backend/` 与 `ext/ledger-native/` 均启用 workspace 级 clippy 禁令（禁止 `unwrap_used`、`expect_used`、`panic`、`todo`、`unimplemented`、`unreachable`）。
- **代码注释禁令（ADR-0145）**：全仓代码与配置（Rust / TS / TSX / shell / `Cargo.toml` / `package.json`）当前处于**零容忍注释模式**，仅豁免 `// SAFETY:`、shell shebang 与 `compile_fail` doctest。需要解释“为什么这样设计”时，请写入对应的 [docs/adr/](docs/adr/) 或领域文档，而不是添加代码注释。
- **国际化**：新增用户可见文案请同步维护 `locales/*.zh-Hans.json` 与 `locales/*.en.json`，`check-i18n-keys` 会校验键集合一致。
- **测试**：域行为写域单测、壳/API 行为写集成测试、跨模块用户旅程写 BDD（`backend/tests/e2e`）、UI 交互写 `nsh test`、守门脚本测试放 `scripts/*.test.ts`。

## 提交与 PR 规范

- 提交信息遵循 Conventional Commits 风格（如 `feat(accounts): ...`、`fix(sync): ...`、`docs(readme): ...`、`chore(ci): ...`）。
- 请保持 PR 聚焦单一主题；若涉及迁移、同步协议或对外 API 变更，请在 PR 描述中说明兼容性影响。
- PR 会触发按变动选跑的 CI 检查，确保全部通过后再请求审查。

## 许可证

向本项目提交贡献即表示你同意你的贡献在 [MIT License](LICENSE) 下发布。
