# Dependency Upgrades

依赖版本升级与工具链 bump 的操作纪律。触发条件见 `AGENTS.md` 的「按需文档导航」。

本文件只写**口径与纪律**，不复述可查事实：当前版本以 `package.json` / `src-tauri/Cargo.toml` / 锁文件为真源，先例以 git 历史为真源。

## 口径：什么是「升到最新」

**「最新」= 最新 stable，不含预发布。** 三层分级，按顺序做、分开提交，保证可二分定位：

1. **锁文件刷新（必做）**：`pnpm update` + `cargo update`。把 semver 范围内可解析的最新版本落进锁文件。
2. **manifest 说明符写实（可选、纯维护）**：`^` 下限陈旧时写实到当前实际解析版本。**这不改变任何解析版本**，只让声明反映现实。
3. **跨 major 升级（逐个审）**：每个 major 单独体检，单独提交、单独回退点。

不抬 patch/minor 的 manifest 下限来「制造」升级——`#495` 先例只在跨 major 时改声明（`pinia ^3→^4`、`jsdom ^29→^30`），`typescript` 一行原封不动。若某包被传递依赖钉死（如 `@types/node` 被 `eval` 钉在 22.20.1），**原地不动**——抬下限改不动锁文件，只会让 manifest 说谎。

## 跨 major 体检

升 major 前必须**实测**，不接受「应该兼容」：

- 读上游官方迁移/破坏性变更清单，逐条对照本仓**实际用法**（配置文件、测试文件、导入面），标注「适用 / 不适用」并留证据。
- 适用项若导致存量代码变红，**修复单独一个提交**，与「依赖升级」本身分开——保持 PR 可二分。
- 有真实可跑的探针就实跑，别只做静态分析。「静态分析看着等效」不是证据。

## 刻意 hold 的写法

包被刻意留在旧 major 时，**必须在下节「现役 hold 台账」登记可验证依据**，不能只写结论（注释禁令 ADR-0145 落地后 manifest 不再承载说明文字，hold 依据的唯一住址是本文件）：

- 具体失败模式（报错原文、退出码），不是「不兼容」三个字；
- 上游追踪 issue 号与状态；
- 解除条件（等什么、等到什么程度）。

反面教材：把 hold 写成「暂不支持」——下一个人（或 AI）会重新踩一遍。同理，**不用别名方案**（`typescript → npm:@typescript/typescript6` 之类）绕过 hold：那是把不确定性藏进依赖树，会让 `pnpm outdated` 与审计看不清真实状态。

### 现役 hold 台账

- **typescript 刻意留在 `^6.0.3`**（6.x 最新，2026-12-21 复探，#2523；既往探针 #2286 / #2395）
  - 卡点：typescript `latest` 仍为 7.1.2（2026-12-17 发布），无新 7.1.x，6.0.3 仍是 6.x 最新；7.1.2 `exports` 无 `./lib/tsc`，vue-tsc 3.4.4（2026-12-20 发布）相对 3.4.3 仅 `@volar/typescript` 2.4.34→2.4.35、`@vue/language-core` 3.4.3→3.4.4，`index.js` 逐字节相同，仍硬编码 `require.resolve('typescript/lib/tsc')`，且 `@volar/typescript@2.4.35` peer 仍为 `typescript <7`；替代 bridge（`6.0.3-bridge.23.tsgo.7.0.2`）引擎旧且须别名绕行（禁止，不用别名/override 绕过）。新路径 `@vue/content-mapper` 仅预发布（上游 PR vuejs/language-tools#6170 仍 OPEN draft，`latest` 仍为 `4.0.0-alpha.0`、`alpha` 通道已到 `4.0.0-alpha.15`（2026-12-19）），不合「最新 = stable」口径、不用 alpha 通道依赖写进 manifest，且命令行须带 `--runExternalCode`（#5381/#6156 已关闭）。上游定性（2026-12-21 查）：vuejs/language-tools#6124 以 NOT_PLANNED 关闭、#5381/#6156 已关，维护者口径为 vue-tsc 3.x 不会原生支持 TS7，过渡方案为 typescript-native-bridge，长期由 PR #6170 的 `@vue/content-mapper`（v4）取代并弃用 vue-tsc——解除条件①的「vue-tsc stable 跑通 7.1.x」分支上游已基本封死，现实路径只剩 `@vue/content-mapper` 发布 stable 一条，不再等待 vue-tsc 新版。
  - 实测（基线 6.0.3 + vue-tsc 3.3.14 两工程退出 0）：7.1.2 + vue-tsc 3.4.3 两工程退出 1（`ERR_PACKAGE_PATH_NOT_EXPORTED`），`pnpm peers check` 退出 1；2026-12-21 隔离临时目录最小 `.vue` 工程（7.1.2 + vue-tsc 3.4.4 + vue 3.5.48，未触碰本仓）`vue-tsc --noEmit` 退出 1（`ERR_PACKAGE_PATH_NOT_EXPORTED: './lib/tsc'`，`resolveTscPath`，index.js:100），`pnpm peers check` 报 `@volar/*@2.4.35` unmet peer `<7`，与 2026-12-18 全仓探针失败模式一致；7.1.2 + `@vue/content-mapper@4.0.0-alpha.14` 守门脚本工程退出 0，根工程退出 2、多出 27 例 TS2322（集中在 `AppSelect`/`PinyinSelect` 的 fallthrough attrs，加 `include` 限定自有源码不变）；对 `.vue` 故意错误可检出并映射源行，漏带 `--runExternalCode` 时 TS18068 硬红。
  - 解除条件（四项全绿才升）：① `@vue/content-mapper` 发布 stable（`latest` dist-tag 脱离 alpha），或上游有等价转正信号；② 两工程（根工程 + `tsconfig.scripts.json`）退出 0 且错误集与基线等价——27 例 fallthrough attrs TS2322（`AppSelect`/`PinyinSelect`）经上游修复或显式 props 另票收口；③ 负向探针复跑：`.vue` 故意错误可检出并映射源行、漏带 `--runExternalCode` 时 TS18068 硬红；④ `rg vue-tsc` 枚举全部迁移面并一次改齐（含两道类型检查门与 `tsconfig.json` 的 `contentMappers` 注册）。

## 工具链与 CI 固定值

- 工具链 bump 与依赖版本升级**分开做**：工具链牵动 CI 固定值与 ADR-0083 约定，混在一起会让回退粒度失真（`packageManager` 精确锁定、CI `bun-version` 一致性与 `--frozen-lockfile` 由 `scripts/check-versions.ts` 守门）。
- 升级或精简前端构建/状态依赖后，以 `src/stores/sidebar-order.ts` 单测作为快速金丝雀，验证存储与装配无回归。

## 易碎件：补丁依赖

`patches/` 下的补丁**绑定到具体版本**。升级对应依赖会让补丁失效，**必须重做并验证**：patch 应用失败时 `pnpm install` 会报错，但补丁「应用成功但语义已变」是静默的——需按补丁注释里的原始问题重新验证行为。当前受管补丁见 `pnpm-workspace.yaml` 的 `patchedDependencies`。

## 验证

`scripts/check.sh` **不跑测试**，只跑类型检查、lint、fmt 与各守门脚本。依赖升级必须额外跑：

- `pnpm test`（前端全量）
- `cargo test --workspace --lib --test '*'`（Rust 三层：域单测 + API 集成测试 + e2e BDD；glob 全量命中集成 target，与 build.yml 的 backend job 同一形态；`--workspace` 覆盖全部成员 crate）

并把结果与**升级前基线**对比（改动前先跑一遍基线，别拿升级后的数字自证）。

**打包盲区**：发布构建 workflow 仅 tag 或手动 dispatch 触发，PR 上不打包——DMG / APK 在 PR 阶段结构上无法验证。本机能出的产物尽力跑一次（`pnpm run tauri build`），其余在 PR 正文**显式声明未验证**，不得沉默略过。

## CHANGELOG

用户可见变化（运行时依赖、产物互通性）**必记**。纯 devDependency 与传递依赖刷新按 Keep a Changelog 字面纪律本可不记；本仓沿用 `#495` 先例记一条极简条目，保留审计痕迹。

## 提交与交付

- 先例：`#495`，单 PR + 分层 commit（前端小版本 / 前端大版本 / 后端 crate）+ 验证证据 + 可二分定位。
- 走标准链路：issue 认领 → 独立 worktree → 提交 → PR（`Closes #N`）→ 不自行合并。
- 不引入 Dependabot / Renovate：本仓 PR 须走 issue 认领 + worktree + 三层测试，机器人会持续产出不合流程的 PR。节奏靠人工——定期 `pnpm outdated` + `cargo update --dry-run` 并开 issue。
