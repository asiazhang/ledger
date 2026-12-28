# NSH 移动端 Android NDK 交叉编译与打包可行性探针报告（#2697）

- **日期**：2026-12-28
- **关联**：父 spec #2696；下游 #2698（共享移动端 UI 壳）、#2699（Android 平台分支、签名与覆盖升级）；ADR-0074、ADR-0155、ADR-0157
- **结论**：**编译可行，无 Rust 硬编译阻断**。`ledger-native`（含 SQLCipher 4.20.0 + OpenSSL 4.1.0 + `aws-lc-sys` 0.48.0 + `aws-sdk-s3` + `reqwest` + `axum`）在 `aarch64-linux-android` NDK 27 下零错误通过 `cargo check`；纯 TSX 基线 `nsh package --target android --abi arm64-v8a` 端到端产出签名 APK（12.2 MB，16 KB 页对齐）。当前**不能**直接打包 `apps/nsh-ui` 的唯一硬阻断是本机 `nsh` CLI 版本（`0.11.0`）落后于仓库锁定版本（`0.11.1`）；此外发现 **3 个关键运行时/升级风险**（`data_dir` 路径变更、Android TLS 证书校验、`nsh/updater` 已有 Android 桥）及若干 `#[cfg(target_os = "android")]` 与 UI 壳适配项，供 #2698 / #2699 直接承接。

---

## 1. 实测环境与缺失工具链配置

| 项目 | 实测状态 | 备注 |
| --- | --- | --- |
| 宿主机 | macOS arm64 | `aarch64-apple-darwin` |
| Rust 目标 | **已安装** | `aarch64-linux-android`（另含 armv7 / i686 / x86_64） |
| Android SDK | **已安装** | `/opt/homebrew/share/android-commandlinetools`（`platforms`: `android-34`, `android-36`；`build-tools`: `34.0.0`, `35.0.0`） |
| Android NDK | **已安装** | `27.0.12077973`（含 `aarch64-linux-android21..35-clang`） |
| JDK | **已安装但未导出** | `/opt/homebrew/opt/openjdk@17`（17.0.21）；默认 `/usr/bin/java` 找不到 Runtime |
| 环境变量 | **缺失（需显式导出）** | 需设置 `ANDROID_HOME`、`ANDROID_SDK_ROOT`、`ANDROID_NDK_HOME`、`ANDROID_NDK_ROOT`、`JAVA_HOME` 及 `CC/CXX/AR/RANLIB/CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER` |
| `nsh` CLI | **版本不一致（阻断）** | 本机 `/Users/zhangheng/.local/bin/nsh` 为 `0.11.0 (02c8f4f)`；仓库 `apps/nsh-ui/ext/ledger-native/Cargo.toml` 与 `.github/workflows/build.yml` 均锁定 **`0.11.1`** |
| `nsh` Android 运行时组件 | **原缺失，探针已装 `0.11.0`** | `nsh component add android`（下载 141.2 MB，解压 306 MB 至 `~/.nsh/runtime/android/`）；升级至 `0.11.1` 后需重新拉取对应版本组件 |

本机 `cargo check` 使用的最小 NDK 环境变量集（API 26 与 NSH `minSdk=26` 对齐）：

```bash
export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/27.0.12077973"
export ANDROID_NDK_ROOT="$ANDROID_NDK_HOME"
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
NDK_BIN="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/darwin-x86_64/bin"
export CC_aarch64_linux_android="$NDK_BIN/aarch64-linux-android26-clang"
export CXX_aarch64_linux_android="$NDK_BIN/aarch64-linux-android26-clang++"
export AR_aarch64_linux_android="$NDK_BIN/llvm-ar"
export RANLIB_aarch64_linux_android="$NDK_BIN/llvm-ranlib"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$NDK_BIN/aarch64-linux-android26-clang"
```

---

## 2. 实测编译与打包结果

### 2.1 `ledger-native`（`aarch64-linux-android`）

命令：`cargo check --manifest-path apps/nsh-ui/ext/ledger-native/Cargo.toml --target aarch64-linux-android`

- **结果**：**退出码 0（零错误）**，耗时 **27m 08s**（冷构建，与另一 worktree 并发跑测试争抢 CPU；其中 `openssl-src` 4.1.0 + `aws-lc-sys` 0.48.0 占绝大部分时间）。
- **编译通过的关键 crate**：`openssl-src 400.1.0+4.1.0`、`sqlcipher-src 420.0.0`（SQLite 3.54.1）、`libsqlite3-sys 0.40.0`、`aws-lc-sys 0.48.0`、`aws-sdk-s3 1.167.0`、`reqwest 0.13.5`、`rustls-webpki 0.103.17`、`axum 0.8.9`、`ledger-infra`、`ledger-sync-engine`、`ledger-market-sync`、`ledger-backup`、`ledger-app-core`、`ledger-native`。
- **仅 3 条警告（非阻断）**：
  1. `src-tauri/crates/infra/src/boot/sync_secret_store.rs:5`：`dead_code`（`ACCOUNT_PREFIX`）
  2. `src-tauri/crates/infra/src/boot/sync_secret_store.rs:7`：`dead_code`（`account_for_sync`）
  3. `apps/nsh-ui/ext/ledger-native/Cargo.toml:11`：未使用依赖 `nsh-base`
- **已验证静态 C 库体积（debug 未 strip）**：

| 静态库 | 来源 | 原始大小 |
| --- | --- | --- |
| `libcrypto.a` | `openssl-src 400.1.0+4.1.0` | **37 MB** |
| `libaws_lc_0_48_0_crypto.a` | `aws-lc-sys 0.48.0` | **13 MB** |
| `libssl.a` | `openssl-src 400.1.0+4.1.0` | **11 MB** |
| `libsqlcipher.a` | `sqlcipher-src 420.0.0` | **6.6 MB** |
| **合计（含 debug 符号、未 LTO 裁剪）** | — | **67.6 MB** |

注：`target/` 总目录 1.5 GB。实际链接进 `runner` profile（`lto = "fat"`, `codegen-units = 1`, `strip = true`）后 `.so` 增量会显著小于上述 `.a` 总和，但**双加密栈并存**（OpenSSL 4.1.0 + `aws-lc-sys` 0.48.0；`ring` 未被 `aarch64-linux-android` normal 依赖引入）仍是冷构建耗时与体积的主要来源。

### 2.2 `nsh package --target android --abi arm64-v8a`

1. **直接跑 `apps/nsh-ui`（与 `nsh build --release apps/nsh-ui`）**：
   - 立即报错退出：`error ledger-native: Cargo.toml: nsh-core requires nsh =0.11.1; this is nsh 0.11.0: update nsh`。
   - 因此 **含 `ledger-native` 的完整 Release APK 链接**尚未在本机完成，需在升级 `nsh 0.11.1`（或 CI runner）后作为 #2699 首步实测补齐（含 `libnsh.so` 最终体积与符号检查）。
2. **纯 TSX 最小基线验证打包链路**：
   - **结果**：**退出码 0**，总耗时 **12m 04s**（其中 `runner` profile `lto = "fat"` 编译 `libnsh.so` 10m 14s，APK 打包与 debug 签名 2.0s）。
   - **Feature 自动裁剪**：仅保留 `js`/`net`/`svg`/`webp`，自动剔除 `shader`/`editor`/`rich-editor`/`plot`/`term`/`emoji-picker`/`highlight`/`math`/`zlib`/`crypto`/`websocket`/`updater`/`webview`/`sound`/`media`（`apps/nsh-ui` 实际使用 `plot` 与 `updater`，体积会高于基线）。
   - **产物大小**：`Baseline.apk` = **12.2 MB**（12,210,781 B）
     - `lib/arm64-v8a/libnsh.so`：24.1 MB（25,224,048 B，未压缩）
     - `classes.dex`：842 KB（862,444 B）
   - **Manifest 与 ELF 实测**：
     - `compileSdkVersion=36`、`targetSdkVersion=36`、`minSdkVersion=26`（**Android 8.0+**）
     - `native-code: 'arm64-v8a'`（**注意**：`nsh package` 默认同时打 `arm64-v8a` 与 `armeabi-v7a`，CI 必须显式传 `--abi arm64-v8a` 以守 ADR-0074 单 ABI）
     - 预置权限：`INTERNET`、`ACCESS_NETWORK_STATE`、`POST_NOTIFICATIONS`、`DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`
     - `extractNativeLibs=true`、`enableOnBackInvokedCallback=true`、`windowSoftInputMode=adjustResize (0x10)`、`supportsRtl=true`
     - Activity：`com.longbridge.nsh.AppActivity`；FileProvider：`com.longbridge.nsh.FilesProvider`
     - `llvm-readelf -l` 实测 **全部 4 个 `LOAD` 段对齐 `0x4000`（16 KB 页大小）**（生成的 `build.rs` 已内置 `-Wl,-z,max-page-size=16384`、`-Wl,-z,common-page-size=16384` 与 `-Wl,--pack-dyn-relocs=android`）。
   - **预装运行时组件体积（`~/.nsh/runtime/android/`）**：总计 306 MB，其中 `release/lib/arm64-v8a/libnsh.so` 53 MB、`armeabi-v7a` 36 MB、`x86_64` 58 MB。

---

## 3. 阻断与平台适配清单

### 3.1 高风险 / 运行时阻断（编译绿但运行必炸或破坏升级）

| # | 位置 / 依赖 | 现象与根因 | 承接票 |
| --- | --- | --- | --- |
| 1 | `nsh` CLI 版本（`0.11.0` vs `0.11.1`） | `nsh package` / `nsh build` 严格校验 `nsh-core`/`nsh-base` 版本号与 CLI 完全一致，版本错配立即拒绝构建。 | #2699 / 环境 |
| 2 | **`data_dir` 路径变更（覆盖升级致命风险）** | `nsh-core-0.11.1/src/app_dirs.rs:23-24` 明确标注 Android 上 `nsh_core::data_dir()` 默认为 **`filesDir/nsh/<app id>`**；而原 Tauri 壳使用 `context.filesDir`（`/data/user/0/com.zhangheng.ledger/files/`）。直接覆盖安装会打开空库。须在 #2699 启动引导中探测旧路径并迁移，或经 `LedgerRuntime.bootstrap(override_data_dir)` 显式对齐。 | #2699 |
| 3 | **`reqwest` 的 Android TLS 校验器未接线** | `ledger-market-sync` → `reqwest 0.13.5` → `rustls-platform-verifier 0.7.1` → `rustls-platform-verifier-android 0.2.0`。该 crate 需要配套 Android AAR/Maven 组件与 JNI 初始化，而 `nsh package` 的预置 `classes.dex` 未包含该组件，运行时 HTTPS 行情请求会失败。需改用 `webpki-roots` / `webpki-root-certs` 或调整 Android 端 `reqwest` TLS 特性。 | #2699 |
| 4 | **`aws-sdk-s3` 使用 `rustls-native-certs`** | `ledger-sync-engine` → `aws-sdk-s3 1.167.0` → `hyper-rustls 0.27.11` → `rustls-native-certs 0.8.5`。Android 上 Conscrypt CA 位于 `/system/etc/security/cacerts/` 及 Android 14+ `/apex/com.android.conscrypt/cacerts/`，`rustls-native-certs` 无法可靠读取，S3 HTTPS 同步可能因未知 CA 失败；需显式注入 `webpki-roots` 或 Android 系统根证书。 | #2699 |

### 3.2 `#[cfg(target_os = "android")]` 与后端接线清单（编译通过但行为需分支）

| 模块 / 文件 | 现状 | 建议改造 |
| --- | --- | --- |
| `apps/nsh-ui/ext/ledger-native/Cargo.toml:17` & `src-tauri/crates/app-core/Cargo.toml:10` | `api-server` 为 optional feature，但 `ledger-native` 无条件启用，将 `axum` / `tower-http` / `utoipa` / `regex` 编译进移动端。 | 将 `api-server` 移至 `[target.'cfg(not(any(target_os = "android", target_os = "ios")))'.dependencies]` 或以 feature 分离。 |
| `apps/nsh-ui/ext/ledger-native/src/runtime.rs:73,108-113,144-146` | `bootstrap` 中 `start_api_server.unwrap_or(true)` 默认拉起本地 HTTP；`get_api_server_status` / `get_ai_prompt` 未做平台门禁。 | 移动端默认不启动 `api_server`（对齐 ADR-0074），且按 #2698 确认 AI 导入页在移动端的收纳方式。 |
| `apps/nsh-ui/ext/ledger-native/src/runtime.rs:209-218` | `get_update_surface()` 检测 `APPIMAGE` 并硬编码 `"managedBy": "nsh/desktop"`。 | 新增 Android 分支；**重要发现**：`nsh-platform-android-0.11.0/src/updater.rs` **已内置 `Updater.java` APK 自更新桥**，#2699 可先评估直接复用 `nsh/updater` 而非从零自建下载器。 |
| `apps/nsh-ui/ext/ledger-native/src/runtime.rs:174-184` | `prepare_exit()` 仅由桌面窗口关闭/退出事件触发；Android 无可靠退出回调。 | 需挂接到前后台生命周期暂停事件以执行退出前同步 flush / 兜底备份。 |
| `src-tauri/crates/infra/Cargo.toml:27-43` | 仅声明 macOS / Linux / Windows 凭据与生物识别依赖，无 Android 分支。 | 补充 Android Keystore + BiometricPrompt 后端（JNI / `ndk-context`），否则无法实现记住主口令与生物识别自动解锁。 |
| `src-tauri/crates/infra/src/boot/passphrase_cache.rs:21-23` | `supported()` 硬编码 `cfg!(target_os = "macos")`，Android 返回不支持并回落 `encryption.remember-unsupported`。 | 同上，接入 Android Keystore + BiometricPrompt。 |
| `src-tauri/crates/infra/src/boot/sync_secret_store.rs:135-152` | Android 落入兜底实现（`store` 报 `sync-secret.unavailable`、`load` 返回 `Ok(None)`），且产生 2 条 `dead_code` 警告。 | 接入 Android Keystore，并给 `ACCOUNT_PREFIX` / `account_for_sync` 补 `cfg_attr` 消除警告。 |
| `src-tauri/crates/sync-engine/src/trigger/scheduler.rs:375-378` | 已有 `#[cfg(desktop)]` 与 `#[cfg(mobile)]`（均调用 `start_sync_scheduler_with`，受 `db_slot_guard.rs` 守门）。 | 无需改动；注意移动端后台休眠后定时器可能被系统冻结，需在前台恢复时补触发。 |

### 3.3 前端 TSX 桌面专用 API 与布局清单（供 #2698 承接）

- `apps/nsh-ui/App.tsx`：无条件导入 `nsh/desktop` 的 `Window`（硬编码 `defaultSize={{ width: 1200, height: 760 }}`、`minSize={{ width: 880, height: 560 }}`、`restoreBounds`），直接渲染 `<DesktopShell />` 并调用 `setupDesktopLifecycle()` / `syncDesktopTray()` / `registerGlobalShortcuts()`。
- `apps/nsh-ui/src/state/desktop.ts`：16 处使用 `nsh/desktop`（`Application`、`FileDialog`、`Tray`、`Window`、`isAvailable`）。
- `apps/nsh-ui/src/shell/Sidebar.tsx:59`、`apps/nsh-ui/src/shell/GroupMoreView.tsx:33`：使用 `Menu.popup`（`nsh/desktop`）。
- `apps/nsh-ui/src/state/appUpdate.ts:141-147`：`resolveUpdateSurface()` 仅对 `macos | windows | linux+AppImage` 返回 `"updater"`。
- `apps/nsh-ui/src/state/shortcuts.ts`、`apps/nsh-ui/src/components/UnifiedPeriodPicker.tsx:366-372`：`keymap.bind(...)` 桌面快捷键。
- 宽屏硬编码：多处 `min-w-[260px..340px]`、`w-[500px]` / `w-[680px]` 弹层与双栏并排（`DashboardView`、`RealizedPnlPanel`、`BalanceSheetPanel`、`CategoryManager`、`InvestmentTradeModal`、`InvestmentDetailModal`、`SearchView` 等）；当前仓库 `apps/nsh-ui/` **零** Safe Area / 软键盘 / 移动端分支代码。

### 3.4 与已退役 Tauri Android 配置的覆盖升级差异（对照 `c0a2154a~1`）

| 字段 | 原 Tauri APK | NSH Android APK | 影响 |
| --- | --- | --- | --- |
| `applicationId` | `com.zhangheng.ledger` | `com.zhangheng.ledger`（`apps/nsh-ui/nsh.json`） | 一致，满足覆盖升级 |
| `compileSdk` / `targetSdk` | `36` / `36` | `36` / `36` | 一致 |
| `minSdk` | `24`（Android 7.0） | **`26`（Android 8.0）** | Android 7.x 设备将无法升级，需在发布说明与 ADR-0074 中确认 |
| `versionCode` / `build` | CI 注入 `major×10⁶ + minor×10³ + patch` | `nsh.json` 当前为 `1` | CI 必须传 `--build` 覆盖，确保单调递增大于已装 Tauri APK |
| `usesCleartextTraffic` | 显式 `"false"` | 未显式写出（API 28+ 默认 `false`，API 26–27 默认 `true`） | 建议评估确认是否可在 `nsh.json` 配置 |
| 签名参数 | `keystore.properties` | `--keystore` / `--key-alias` / `--keystore-password`（或 `NSH_KEYSTORE_PASSWORD`） | 可直接复用既有 `ANDROID_*` GitHub Secrets |

---

## 4. 下一步拆解建议

建议按以下顺序推进后续子票（不阻塞 #2698 并行启动）：

1. **补齐完整 `apps/nsh-ui` Android Release 打包基准**（#2699 首步 / 或独立小票）：将本机或 CI 固定为 `nsh 0.11.1`，导出 NDK 环境变量，实测 `nsh package --target android --abi arm64-v8a` 链接 `ledger-native` 的真实 APK 体积、构建耗时（评估 CI 缓存 `target/aarch64-linux-android` 与 `openssl-src`/`aws-lc-sys`）与 `llvm-readelf` 16 KB 对齐。
2. **Android 后端可运行阻断修复**（独立可测子票，先于真机验收）：
   - `ledger-native` 按目标平台裁剪 `api-server` 默认依赖与启动逻辑；
   - 修复 `reqwest`（`rustls-platform-verifier-android` 缺 AAR）与 `aws-sdk-s3`（`rustls-native-certs` 读不到 Android CA）两处 TLS 根证书验证；
   - `bootstrap` 兼容旧 Tauri `filesDir` 数据目录（探测与迁移方案）；
   - 核对并复用 `nsh-platform-android` 内置 `Updater.java` APK 自更新桥；
   - 补齐 `sync_secret_store` / `passphrase_cache` 的 Android Keystore + BiometricPrompt 实现（及消除 2 条 `dead_code` 警告与 1 条 `nsh-base` 未使用依赖警告）。
3. **共享移动端 UI 壳与窄屏适配**（#2698）：解耦 `App.tsx` 的 `nsh/desktop` 硬依赖，引入平台壳切换、Safe Area、底部导航、卡片化列表及中文 IME / 软键盘回归。
4. **发布流水线、真机覆盖升级与 ADR 修订**（#2699）：接入 `build.yml`（复用 `ANDROID_*` Secrets、`--abi arm64-v8a`、`--build <versionCode>`），完成旧 Tauri APK → NSH APK 真机覆盖升级与性能/IME 验收后修订 ADR-0074 与 ADR-0155。
5. **可选优化（非阻断，单独评估）**：当前后端同时编入 `openssl-src`（48 MB raw `.a`）与 `aws-lc-sys`（13 MB raw `.a`），若后续 APK 体积或 CI 编译时长超出预期，可单独立单评估收敛加密栈（如 `rustls` / SQLCipher 加密后端取舍）。
