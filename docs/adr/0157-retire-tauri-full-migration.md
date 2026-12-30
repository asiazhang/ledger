# ADR-0157: 全量退役 Tauri（桌面 + Android Tauri 壳与 Vue 前端）

- 状态：已接受并落地（2026-12-27 拍板，父 spec #2706；Tauri 壳、Vue 前端、`gen/android/` 已移除，后端 workspace 目录已更名为 `backend/`）
- 日期：2026-12-27
- 关联：ADR-0112（后端分层约束）、ADR-0124（桌面自动更新与发布矩阵，部分由本 ADR 替代）、ADR-0147（本地 HTTP API 威胁模型）、ADR-0155（NSH TSX 桌面端并行重写，部分由本 ADR 替代）、ADR-0156（Rust 按需测试与 Tauri 依赖解耦）；原 ADR-0074（Android Tauri 发布）已移入 tombstone，其 keystore 红线由本 ADR 决策 2 承接；父 spec #2706；#2656、#2696、#2699、#2708、#2709

## 背景

桌面端 NSH TSX 版（`apps/nsh-ui/`）已完成核心迁移与 Linux 打包/自动更新闭环（#2643、#2693–#2695、#2702–#2704）。后端核心与 `ledger-app-core` 已实现零 `tauri` 依赖，仅剩 `tauri-app` 根包、`ledger-tauri-adapter`、少量测试夹具与 Vue 3 前端依赖 Tauri。

继续同时维护 Tauri 2 + Vue 3 桌面壳、Android Tauri 壳与 `apps/nsh-ui/` 双轨会产生持续的双端回归成本、WebKitGTK/DMA-BUF 兼容负担以及冗余 CI 矩阵。维护者拍板：全量退役 Tauri（桌面 + Android Tauri 壳与 Vue 前端），桌面端以 `apps/nsh-ui/` 为唯一发布轨，移动端（Android / iOS / 鸿蒙）迁移由 #2696 独立跟踪。

## 现行决策

1. **桌面 + Android 全量退役 Tauri**：
   - 桌面端以 `apps/nsh-ui/`（`nshm` 进程内后端 + `nsh/desktop`）为唯一发布轨，不再维护或发布 Tauri 2 + Vue 3 桌面客户端。
   - 退役并待分步原子删除（#2710–#2711）：Vue 3 前端、未被引用的旧前端子包、`tauri-app` 壳、`ledger-tauri-adapter`、`src-tauri/gen/android/` 及对应 Tauri / APK CI 构建 job 与守门规则。
   - **移动端迁移不在 #2706 范围内**：Android / iOS / 鸿蒙向 NSH TSX 的迁移由 #2696 独立跟踪；Android 发布在 #2699 完成前暂停发版。

2. **保留不可逆 Android 签名资产（继承原 ADR-0074 决策 2 红线）**：
   - 删除 `src-tauri/gen/android/` 与 CI APK 构建时，**必须保留**现有 Android 自签名 keystore 的离线备份以及对应 GitHub Secrets（`ANDROID_KEY_BASE64`、`ANDROID_KEY_PASSWORD`、`ANDROID_KEY_ALIAS`）。
   - 该签名链不可逆，供 #2699 实现 NSH Android 发布时覆盖升级已安装用户。

3. **迁移期保留旧目录名（后续已完成更名）**：
   - 退役 PR 当时仅将 `src-tauri/` 瘦身为纯 Rust `[workspace]`（零 `tauri` 依赖）而未混入大规模重命名 diff；后续已独立完成目录更名为 `backend/`。

4. **版本单一来源与发布轨收敛**：
   - `apps/nsh-ui/nsh.json` 纳入 `scripts/check-versions.ts` 的 `VERSION_SOURCES` 与 `.run-release.json` 的 `versionFiles`；`src-tauri/crates/app-core/Cargo.toml` 纳入 `.run-release.json` 的 `versionFiles`。
   - 过渡期内保留既有版本源（`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`）直到删除 PR（#2711）原子移除，避免切换窗口期发生版本漂移。

5. **桌面发布矩阵与更新清单切换**：
   - 桌面发布轨由 Tauri `release` 矩阵切换至 `nsh-release` 三端矩阵（Linux x64、macOS arm64、Windows x64，见 #2709），复用既有 `APPLE_*` 签名公证 secrets 与 `NSH_SIGNING_PRIVATE_KEY`。
   - 更新清单由 Tauri `latest.json` 切换至 `nsh-latest.json` + 分离签名 `latest.json.sig`（`nsh/updater` 按 manifest 同目录硬编码解析 `latest.json.sig`），平台键名固定为 `linux-x86_64`、`macos-aarch64`、`windows-x86_64`。
   - 停发 Tauri 桌面包前须明确评估并提示旧桌面用户（仅认 `latest.json`）迁移至 `nsh-latest.json` 新版安装包。

6. **保持后端测试安全网与数据/API 契约不变**：
   - 须先将 `api_server/`、`e2e/` 与非 IPC 顶层集成测试及 `ledger-perf` 迁至零 `tauri` 夹具（#2710），再删除 `tauri-app`（#2711）。
   - 不修改 SQLite schema / migration、整数分金额口径与已发布外部 AI HTTP API 契约（`src-tauri/src/api_server` 继续仅服务外部 AI 会话通道，维持 ADR-0147 令牌与威胁模型）。

7. **与既有 ADR 的替代关系**：
   - **ADR-0155（部分替代）**：其中「同仓并行、全量验收后另立 ADR 决定切换」被本 ADR 的「全量退役 Tauri、`apps/nsh-ui/` 为唯一桌面发布轨」替代；`nshm` 进程内后端、禁止内部调用本地 HTTP API、验收口径与工程纪律继续有效。
   - **ADR-0124（部分替代）**：其中 Tauri bundler 矩阵、`Tauri updater` 与 `latest.json` 协议被 `nsh-release` 三端矩阵、`nsh/updater` 与 `nsh-latest.json` + `latest.json.sig` 替代；单一 `publish` job 拓扑、更新签名私钥离线备份与不可换锁红线、全询问交互语义以及 `PreUpdateBackup` 更新前安全备份原则继续有效。
   - **原 ADR-0074（已移入 tombstone，资产红线保留）**：其中 Tauri Android 构建矩阵、`gen/android/` 与 Tauri 移动端门禁随全量退役而退场，移动端迁移由 #2696 跟踪；其中「自签名 keystore 不可逆、必须异地备份并保留 GitHub Secrets」红线继续有效（供 #2699 覆盖升级）。

## 备选与否决

- **长期双轨维护 Tauri 与 NSH 桌面壳**：长期承担双倍 UI 维护、双倍 CI 与 WebKitGTK 回归成本，否决。
- **桌面切 NSH 但 Android 长期维持 Tauri**：仍需保留 `tauri-app`、`ledger-tauri-adapter`、Vue 3 前端与 Gradle/Tauri 链路，无法达成全量退役与架构收敛，否决。
- **在退役 PR 中顺手将 `src-tauri/` 重命名为 `backend/`**：大规模路径变更会淹没真实删改并放大合并冲突，否决。
- **连同删除 Android keystore 或对应 Secrets**：不可逆破坏已安装用户的覆盖升级链路，否决。

## 后果

- 正面：收敛单一桌面技术栈与发布轨，彻底移除 WebKitGTK / DMA-BUF 渲染顽疾与 Tauri 构建依赖，缩短 CI 关键路径并简化版本管理。
- 代价：短期需完成 macOS Gatekeeper / notarization 与 Windows SmartScreen / 安装升级的真机抽检（与 #2656 衔接）；需向旧 Tauri 桌面用户提供手动迁移提示；Android 直装 APK 在 #2699 落地前暂停发版。
