# ADR-0157: 全量退役 Tauri 并收口至 NSH 唯一发布轨（桌面 + Android）

- 状态：已接受并落地（2026-12-27 拍板，父 spec #2706；2026-12-31 修订：吸收原 ADR-0155 现行 `nshm` 进程内后端与工程纪律，并更新仓根布局路径与 Android NSH 发布轨；2027-01-01 修订：明确 `v0.20` 不兼容旧 Tauri `v0.12.x` Android 数据目录并清理 `resolve_android_data_dir()`，#2852）
- 日期：2026-12-27（2027-01-01 修订）
- 关联：ADR-0112（后端分层约束）、ADR-0124（桌面自动更新与发布矩阵）、ADR-0125（异步运行时与锁预算）、ADR-0145（注释禁令）、ADR-0147（本地 HTTP API 威胁模型）、ADR-0160（单轴扁平主题与移除托盘）、ADR-0163（移动端编译期能力裁剪）；原 ADR-0074（Android Tauri 发布）与原 ADR-0155（NSH TSX 并行重写立项）已移入 tombstone（见 `docs/adr/README.md`）；父 spec #2706；#2643、#2656、#2696、#2699、#2708、#2709、#2726–#2729、#2764、#2852

## 背景

桌面端 NSH TSX 版已完成核心迁移与 Linux 打包/自动更新闭环（#2643、#2693–#2695、#2702–#2704）。继续同时维护 Tauri 2 + Vue 3 桌面壳、Android Tauri 壳与 NSH 双轨会产生持续的双端回归成本、WebKitGTK/DMA-BUF 兼容负担以及冗余 CI 矩阵。维护者拍板全量退役 Tauri（桌面 + Android Tauri 壳与 Vue 前端），统一收敛至 NSH 发布轨。

## 现行决策

1. **全量退役 Tauri 与仓根布局收敛**：
   - 桌面端与 Android 统一以 NSH（仓根 `nsh.json` + `app/` + `ext/ledger-native/` + `locales/` + `assets/`，`nshm` 进程内后端 + `nsh/desktop`）为唯一发布轨，不再维护或发布 Tauri 2 + Vue 3 桌面客户端。
   - **已完成的退役边界**：旧 `src/` Vue 3 前端、旧前端子包、`tauri-app` 壳、`ledger-tauri-adapter`、`src-tauri/gen/android/` 及对应 Tauri / APK CI 构建 job 与守门规则已全部移除；原 `src-tauri/` 已更名为 `backend/`，原 `apps/nsh-ui/` 已迁回仓根（#2764）。
   - **移动端现状**：Tauri Android 矩阵已退场；NSH Android 发布轨已完成接线、正式签名实跑（`v0.20.0`，#2727）与真机确认（#2728），以 `nsh-release` 的 `arm64-v8a` 单 ABI 为唯一 Android 发布轨。iOS 与鸿蒙迁移由 #2696 独立跟踪。

2. **`nshm` 进程内后端与零内部 HTTP API（吸收原 ADR-0155）**：
   - 采用 `nsh` `mixed` 模板结构：TSX UI 运行于 QuickJS，后端以本地 `nshm` crate（`ext/ledger-native/`，经 `nsh.json` `"dependencies"` 路径引入）实现；类型声明由 `nsh check` 自动生成至 `.nsh/types`。
   - 全部应用内部读写、查询、报表、投资、SQLCipher 主口令与加密解锁、多账本切换/引导层、文件级备份/恢复与同步控制，统一经 `#[native_module]` `async fn` **进程内直调** `ledger-app-core` 与 `backend/crates/*`；耗时/阻塞 I/O 与 SQLite 操作放后台线程，严禁阻塞 UI 主线程；持久化数据目录统一走 `nsh_core::data_dir()`（禁放 `cache_dir()`）。
   - **禁止应用内部调用本地 HTTP API（`api_server`）**，`nsh.json` 不授予回环 `capabilities.network` 权限（`scripts/check-nsh-ui-isolation.ts` 守门）。`backend/crates/app-core/src/api_server/` 仅服务应用内本地 CLI Agent 会话（ADR-0147 / ADR-0158），复用同一份 `EncryptionGate`、`BootFailureGate` 与连接槽位。
   - **UI 验收口径与工程纪律**：以「功能平价 + 精炼原生观感」为标准（不硬仿旧组件库像素）；纳入 `check-comment-gate`（ADR-0145）、`oxfmt`/`oxlint`、`check-docs.sh` 守门；`nsh-core` 版本与 CLI 严格对齐；按 NSH `0.x` 节奏预留每次 minor 升级维护预算。

3. **保留不可逆 Android 签名资产与标识（继承原 ADR-0074 决策 2 红线）**：
   - 删除 `src-tauri/gen/android/` 与旧 Tauri APK CI 构建时，**必须保留**现有 Android 自签名 keystore 的离线备份以及对应 GitHub Secrets（`ANDROID_KEY_BASE64`、`ANDROID_KEY_PASSWORD`、`ANDROID_KEY_ALIAS`）。
   - `nsh.json` 保持 `"id": "com.zhangheng.ledger"` 不变，继续使用上述同一组 Secrets 签名并通过 `apksigner verify`；`v0.20.0` 正式签名 APK 已验证与旧 Tauri `v0.12.0` 的包名、证书 DN（`CN=OpenLedger`）、证书 SHA-256 及公钥 SHA-256 完全一致（#2727）。
   - **Android 旧数据目录决策（2027-01-01 修订，#2852）**：`v0.20` 视为新版本，不兼容旧 Tauri `v0.12.x` 数据目录（实测为 `Context.getDataDir()` 而非 `files/`）及 WebView 偏好迁移；已清理 `ext/ledger-native/src/runtime.rs` 中失效的 `resolve_android_data_dir()`，统一直接使用 `nsh_core::data_dir()`。

4. **版本单一来源与发布轨收敛**：
   - `nsh.json` 与 `backend/crates/app-core/Cargo.toml` 为现行版本源，由 `scripts/check-versions.ts` 与 `.run-release.json` 统一校对；旧 `package.json` 版本字段、`tauri.conf.json`、`src-tauri/Cargo.toml` 已随 #2711 原子移除。

5. **四端发布矩阵、更新清单与 Android 规格切换**：
   - 发布轨为 `nsh-release` **四端矩阵**：Linux x64、macOS arm64、Windows x64、Android arm64（`--abi arm64-v8a` 单 ABI，不发 universal APK），复用既有 `APPLE_*` 签名公证 secrets、`ANDROID_KEY_*` 签名 secrets 与 `NSH_SIGNING_PRIVATE_KEY`。
   - 更新清单为 `nsh-latest.json` + 分离签名 `latest.json.sig`（`nsh/updater` 按 manifest 同目录硬编码解析 `latest.json.sig`），平台键名固定为四端：`linux-x86_64`、`macos-aarch64`、`windows-x86_64`、`android-aarch64`（`nsh-latest.json` 平台条目不含 `versionCode` 字段）。
   - **Android 自更新策略**：TS 侧与桌面共用 `nsh/updater` 接口（`app/state/appUpdate.ts`），但运行时 `get_update_surface()` 返回 `managedBy: "nsh/android"` 与 `apkSelfUpdate: true`，底层走 `nsh-platform-android` 内置 `Updater.java` / `UpdateApkProvider` 完成直装 APK 下载与安装；不走桌面 `nsh/desktop` 的后台静默下载与 `installOnQuit` 口径（见 ADR-0124）。
   - **Android `versionCode` 与 `minSdk`**：
     - 沿用 `versionCode = major × 10⁶ + minor × 10³ + patch` 规则，在 `.github/workflows/build.yml` 中由 `nsh.json` 版本派生并经 `--build "$ANDROID_VERSION_CODE"` 注入（`v0.20.0` 已验证：`12000 → 20000`）。
     - 受 NSH Android 运行时约束，**`minSdkVersion` 由 `24`（Android 7.0）升至 `26`（Android 8.0）**；Android 7.x 设备将无法继续安装或升级。生物识别自动解锁（`passphrase_cache::supported()`，#2726）在运行时按 `Build.VERSION.SDK_INT >= 28` 门禁，Android 8.x 安全回退手动输入口令，云同步密钥 Keystore 在 API 26+ 仍可用。

6. **保持数据/API 契约与后端测试安全网**：
   - 不因壳迁移改变 SQLite schema / migration、整数分金额口径与已发布外部 AI HTTP API 契约。
   - `api_server/`、`e2e/` 与非 IPC 顶层集成测试及 `ledger-perf` 已全部基于零 `tauri` 夹具运行（见 ADR-0087）。

## 备选与否决

- **长期双轨维护 Tauri 与 NSH / 桌面切 NSH 但 Android 维持 Tauri**：长期承担双倍 UI 维护、双倍 CI 与 WebKitGTK 回归成本，否决。
- **混合接缝（内部常规 CRUD 走本地 HTTP API）或纯 HTTP 零 `nshm`**：将面向外部 AI 会话通道的令牌与回环攻击面（ADR-0147）耦合进 UI 内部协议，并迫使加密解锁/备份恢复等本地高敏边界扩入 HTTP 面，否决。
- **以像素平价硬仿旧 Vue/Naive UI 组件库**：GTK4 原生渲染与无样式 `nsh/base` 决定了逐像素对齐成本极高，否决。
- **沿用存档分支 `archive/nsh-20261121` 的 Rust rsx 模式**：TSX 模式已补齐组件与主题机制且开发效率更高，否决。
- **连同删除 Android keystore 或对应 Secrets**：不可逆破坏已安装用户的覆盖升级链路，否决。

## 后果

- 正面：收敛单一跨端技术栈与发布轨，彻底移除 WebKitGTK / DMA-BUF 渲染顽疾与 Tauri 构建依赖；内部通信单一路径、零回环 HTTP 面、自动生成 TS 类型。
- 代价：macOS Gatekeeper / notarization 与 Windows SmartScreen 真机抽检持续跟踪（#2656）；Android `minSdk` 升至 `26` 后放弃对 Android 7.x 设备的升级支持；Android `v0.12.x`（Tauri）覆盖升级至 `v0.20+`（NSH）不迁移旧数据目录与 WebView 偏好（#2852）；Android 直装自更新与细分机型兼容待后续观察（#2728）。
