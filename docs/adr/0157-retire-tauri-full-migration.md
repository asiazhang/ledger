# ADR-0157: 全量退役 Tauri（桌面 + Android Tauri 壳与 Vue 前端）

- 状态：已接受并落地（2026-12-27 拍板，父 spec #2706；Tauri 壳、Vue 前端 `src/`、`gen/android/` 已移除，后端 workspace 目录已更名为 `backend/`，NSH 应用根已迁至仓根 `nsh.json` + `app/` + `ext/`；2026-12-31 修订：补录 Android NSH `nsh-release` arm64 单 ABI 唯一发布轨、`nsh-latest.json` 四端平台键、自更新口径、`minSdk 24 → 26` 与 `versionCode` 规则，见 #2727 / #2728 / #2729）
- 日期：2026-12-27（2026-12-31 修订 Android 发布轨）
- 关联：ADR-0112（后端分层约束）、ADR-0124（桌面自动更新与发布矩阵，部分由本 ADR 替代）、ADR-0147（本地 HTTP API 威胁模型）、ADR-0155（NSH TSX 桌面端立项，部分由本 ADR 替代）、ADR-0156（Rust 按需测试与 Tauri 依赖解耦）、ADR-0163（移动端编译期能力裁剪）；原 ADR-0074（Android Tauri 发布）已移入 tombstone（见 `docs/adr/README.md`），其 keystore 红线与现行 Android 发布口径均由本 ADR 决策 2 / 5 承接；父 spec #2706；#2656、#2696、#2699、#2708、#2709、#2726、#2727、#2728、#2729

## 背景

桌面端 NSH TSX 版（`apps/nsh-ui/`）已完成核心迁移与 Linux 打包/自动更新闭环（#2643、#2693–#2695、#2702–#2704）。后端核心与 `ledger-app-core` 已实现零 `tauri` 依赖，仅剩 `tauri-app` 根包、`ledger-tauri-adapter`、少量测试夹具与 Vue 3 前端依赖 Tauri。

继续同时维护 Tauri 2 + Vue 3 桌面壳、Android Tauri 壳与 `apps/nsh-ui/` 双轨会产生持续的双端回归成本、WebKitGTK/DMA-BUF 兼容负担以及冗余 CI 矩阵。维护者拍板：全量退役 Tauri（桌面 + Android Tauri 壳与 Vue 前端），桌面端以 `apps/nsh-ui/` 为唯一发布轨，移动端（Android / iOS / 鸿蒙）迁移由 #2696 独立跟踪。

## 现行决策

1. **桌面 + Android 全量退役 Tauri**：
   - 桌面端以 NSH（原 `apps/nsh-ui/`，现已迁至仓根 `nsh.json` + `app/` + `ext/`，`nshm` 进程内后端 + `nsh/desktop`）为唯一发布轨，不再维护或发布 Tauri 2 + Vue 3 桌面客户端。
   - **已完成的退役边界**：旧 `src/` Vue 3 前端、未被引用的旧前端子包、`tauri-app` 壳、`ledger-tauri-adapter`、`src-tauri/gen/android/` 及对应 Tauri / APK CI 构建 job 与守门规则已全部原子移除；现行仓根结构收敛为 `nsh.json` + `app/` + `ext/` + `android/` + `backend/`。
   - **移动端现状**：Tauri Android 矩阵已退场；NSH Android 发布轨已完成接线、正式签名实跑（`v0.20.0`，#2727）与真机确认（#2728），以 `nsh-release` 的 `arm64-v8a` 单 ABI 为唯一 Android 发布轨。iOS 与鸿蒙迁移仍由 #2696 独立跟踪。

2. **保留不可逆 Android 签名资产与标识（继承原 ADR-0074 决策 2 红线）**：
   - 删除 `src-tauri/gen/android/` 与旧 Tauri APK CI 构建时，**必须保留**现有 Android 自签名 keystore 的离线备份以及对应 GitHub Secrets（`ANDROID_KEY_BASE64`、`ANDROID_KEY_PASSWORD`、`ANDROID_KEY_ALIAS`）。
   - NSH 轨在 `nsh.json` 中保持 `"id": "com.zhangheng.ledger"` 不变，继续使用上述同一组 Secrets 签名并通过 `apksigner verify`；`v0.20.0` 正式签名 APK 已验证与旧 Tauri `v0.12.0` 的包名、证书 DN（`CN=OpenLedger`）、证书 SHA-256 及公钥 SHA-256 完全一致（#2727）。
   - 旧 Tauri `filesDir` 下的存量数据由 `ext/ledger-native/src/runtime.rs` 的 `resolve_android_data_dir()` 原位零拷贝复用，确保覆盖升级连续性。

3. **迁移期保留旧目录名（后续已完成更名）**：
   - 退役 PR 当时仅将 `src-tauri/` 瘦身为纯 Rust `[workspace]`（零 `tauri` 依赖）而未混入大规模重命名 diff；后续已独立完成目录更名为 `backend/`。

4. **版本单一来源与发布轨收敛**：
   - `apps/nsh-ui/nsh.json` 纳入 `scripts/check-versions.ts` 的 `VERSION_SOURCES` 与 `.run-release.json` 的 `versionFiles`；`src-tauri/crates/app-core/Cargo.toml` 纳入 `.run-release.json` 的 `versionFiles`。
   - 过渡期内保留既有版本源（`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`）直到删除 PR（#2711）原子移除，避免切换窗口期发生版本漂移。

5. **四端发布矩阵、更新清单与 Android 规格切换**：
   - 发布轨由 Tauri `release` 矩阵切换至 `nsh-release` **四端矩阵**：Linux x64、macOS arm64、Windows x64、Android arm64（`--abi arm64-v8a` 单 ABI，不发 universal APK），复用既有 `APPLE_*` 签名公证 secrets、`ANDROID_KEY_*` 签名 secrets 与 `NSH_SIGNING_PRIVATE_KEY`。
   - 更新清单由 Tauri `latest.json` 切换至 `nsh-latest.json` + 分离签名 `latest.json.sig`（`nsh/updater` 按 manifest 同目录硬编码解析 `latest.json.sig`），平台键名固定为四端：`linux-x86_64`、`macos-aarch64`、`windows-x86_64`、`android-aarch64`（`nsh-latest.json` 平台条目本身不含 `versionCode` 字段）。
   - **Android 自更新策略**：TS 侧与桌面共用 `nsh/updater` 接口（`app/state/appUpdate.ts`），但运行时 `get_update_surface()` 返回 `managedBy: "nsh/android"` 与 `apkSelfUpdate: true`，底层走 `nsh-platform-android` 内置 `Updater.java` / `UpdateApkProvider` 完成直装 APK 下载与安装；不走桌面 `nsh/desktop` 的后台静默下载与 `installOnQuit` 口径。
   - **Android `versionCode` 与 `minSdk`**：
     - 沿用 `versionCode = major × 10⁶ + minor × 10³ + patch` 规则，在 `.github/workflows/build.yml` 中由 `nsh.json` 版本派生并经 `--build "$ANDROID_VERSION_CODE"` 注入（`v0.20.0` 已验证：`12000 → 20000`）。
     - 受 NSH Android 运行时约束，**`minSdkVersion` 由 `24`（Android 7.0）升至 `26`（Android 8.0）**；Android 7.x 设备将无法继续安装或升级。生物识别自动解锁（`passphrase_cache::supported()`，#2726）在运行时按 `Build.VERSION.SDK_INT >= 28` 门禁，Android 8.x 安全回退手动输入口令，云同步密钥 Keystore 在 API 26+ 仍可用。
   - 停发 Tauri 桌面包前须明确评估并提示旧桌面用户（仅认 `latest.json`）迁移至 `nsh-latest.json` 新版安装包。

6. **保持后端测试安全网与数据/API 契约不变**：
   - 须先将 `api_server/`、`e2e/` 与非 IPC 顶层集成测试及 `ledger-perf` 迁至零 `tauri` 夹具（#2710），再删除 `tauri-app`（#2711）。
   - 不修改 SQLite schema / migration、整数分金额口径与已发布外部 AI HTTP API 契约（`src-tauri/src/api_server` 继续仅服务外部 AI 会话通道，维持 ADR-0147 令牌与威胁模型）。

7. **与既有 ADR 的替代关系**：
   - **ADR-0155（部分替代）**：其中「同仓并行、全量验收后另立 ADR 决定切换」与「立项时不含移动端迁移」被本 ADR 的「全量退役 Tauri、`nsh-release` 为桌面与 Android 唯一发布轨」替代；`nshm` 进程内后端、禁止内部调用本地 HTTP API、验收口径与工程纪律继续有效。
   - **ADR-0124（部分替代）**：其中 Tauri bundler 矩阵、`Tauri updater` 与 `latest.json` 协议被 `nsh-release` 四端矩阵、`nsh/updater` 与 `nsh-latest.json` + `latest.json.sig` 替代；单一 `publish` job 拓扑、更新签名私钥离线备份与不可换锁红线、全询问交互语义以及 `PreUpdateBackup` 更新前安全备份原则继续有效（桌面静默下载 / `installOnQuit` 仅限 `nsh/desktop`，不适用于 Android）。
   - **原 ADR-0074（已移入 tombstone，资产红线保留）**：其中 Tauri Android 构建矩阵、`gen/android/` 与 Tauri 移动端门禁随全量退役而退场，现行 NSH Android 发布轨（`arm64-v8a` 单 ABI、`nsh-latest.json` 四端键、`minSdk 26`、`versionCode` 派生与 `Updater.java` 直装自更新）均由本 ADR 决策 5 承接；其中「自签名 keystore 不可逆、必须异地备份并保留 GitHub Secrets」与 `com.zhangheng.ledger` 标识不变红线继续有效（决策 2）。

## 备选与否决

- **长期双轨维护 Tauri 与 NSH 桌面壳**：长期承担双倍 UI 维护、双倍 CI 与 WebKitGTK 回归成本，否决。
- **桌面切 NSH 但 Android 长期维持 Tauri**：仍需保留 `tauri-app`、`ledger-tauri-adapter`、Vue 3 前端与 Gradle/Tauri 链路，无法达成全量退役与架构收敛，否决。
- **在退役 PR 中顺手将 `src-tauri/` 重命名为 `backend/`**：大规模路径变更会淹没真实删改并放大合并冲突，否决。
- **连同删除 Android keystore 或对应 Secrets**：不可逆破坏已安装用户的覆盖升级链路，否决。

## 后果

- 正面：收敛单一桌面技术栈与发布轨，彻底移除 WebKitGTK / DMA-BUF 渲染顽疾与 Tauri 构建依赖，缩短 CI 关键路径并简化版本管理。
- 代价：短期需完成 macOS Gatekeeper / notarization 与 Windows SmartScreen / 安装升级的真机抽检（与 #2656 衔接）；需向旧 Tauri 桌面用户提供手动迁移提示；Android `minSdk` 从 `24` 升至 `26` 后放弃对 Android 7.x 设备的升级支持；Android 直装自更新全链路与细分机型兼容待后续使用持续观察（#2728 注记）。
