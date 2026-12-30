# NSH 移动端鸿蒙（HarmonyOS / OpenHarmony）支持可行性调研报告（#2700）

- **日期**：2026-12-30
- **关联**：父 spec #2696；前置参考 `docs/research/nsh-android-ndk-probe-2697-report.md`（#2697）；下游关联 #2698（共享移动端 UI 壳）、#2699（Android 平台分支与发布）；ADR-0155、ADR-0157
- **结论**：**暂不推进（短期），待条件成熟后按外部平台 `huacnlee/nsh-platform-harmonyos` 重启评估；不另立独立壳层方案，也不再“等待 `longbridge/nsh` 官方内置支持”。**
  - **`longbridge/nsh` 官方路线已拍板**：上游**不会**在主仓内置 HarmonyOS 后端，也拒绝将 GPUI 后端扩展至 OHOS，而是通过外部平台扩展点（`docs/dev/platforms.md`）由独立仓库 [`huacnlee/nsh-platform-harmonyos`](https://github.com/huacnlee/nsh-platform-harmonyos)（`@huacnlee` 维护，Apache-2.0，2026-12-30 仍在活跃提交）提供 ArkUI 原生渲染后端。
  - **核心卡点在生态成熟度、分发门槛与维护成本，而非框架无解**：当前 `nsh-platform-harmonyos` 的 `0.11.0` 适配尚未发至 crates.io（最新 release/crate 仍为 `0.10.0`），仍存在 DevEco Studio 26 签名兼容（`#98`）与 `cap-primitives` seccomp 绕过（`#99`）等活跃问题；个人开源项目在 HarmonyOS 上无法像 Android 一样通过 GitHub Release 零门槛自签直装 APK（侧载/In-House 需企业实名与 AGC 权限）；且仓库内需补齐 **85 处**平台 `cfg`（含 `target_env = "ohos"` / `target_os = "linux"` 误命中与 Android-only TLS 漏配）以及全新的 HUKS + `@ohos.userIAM.userAuth` 原生安全存储/生物识别实现。
- **验证边界声明**：本机仅安装 Rust `x86_64-unknown-linux-gnu` 目标，无 OpenHarmony NDK / DevEco Studio / 鸿蒙真机，**本文未执行 OHOS 实际交叉编译或真机运行验证**。所有上游与代码事实均核自一手来源（GitHub 仓库/Issue/PR/源码、crates.io API、Rust 官方平台文档、华为开发者文档与本仓当前源码）。

---

## 1. 上游 `nsh` 支持路线图核实

### 1.1 当前仓库与本机 `nsh` 版本基线

- issue #2700 提及的 `nsh 0.11.0` 之后，本仓与本机已升级至 **`nsh 0.11.1 (9b9260c)`**：
  - `nsh.json`：`"nsh": ">=0.11.1, <0.12"`
  - `ext/ledger-native/Cargo.toml`：`nsh-core = "=0.11.1"`
- 本机执行 `nsh run --help` 输出内置 `--target` 为：`catalyst`、`ios`、`android`、`linux`、`macos`、`windows`、`web`、`gpui`、`tui`；`nsh package --help` 输出内置 `--target` 为：`ios`、`ios-simulator`、`android`、`linux`、`macos`、`windows`、`web`、`tui`；`nsh component list` 为：`android`、`android-symbols`、`web`、`linux-linker`、`gpui`、`tui`——**均不含 HarmonyOS / OHOS**。
- **RFC 与时间表核实**：检索 `longbridge/nsh` 的 Issues / PRs 后，**无官方 HarmonyOS 支持 RFC 或发布时间表**；`huacnlee/nsh-platform-harmonyos` 亦未公布固定里程碑时间表（仅跟随 `nsh` 主版本迭代）。

### 1.2 `longbridge/nsh` 一手决策时间线（无内置计划）

| 日期 | 来源 | 结论 |
| --- | --- | --- |
| 2026-11-08 | [`longbridge/nsh#473`](https://github.com/longbridge/nsh/pull/473)、[`#474`](https://github.com/longbridge/nsh/pull/474)、[`#475`](https://github.com/longbridge/nsh/pull/475) | `@richerfu` 提交的内置 OHOS / ArkUI PR 全部关闭，改由外部平台扩展点承接。 |
| 2026-11-09 | [`longbridge/nsh#1393`](https://github.com/longbridge/nsh/pull/1393)（merged） | 合入 `core: Let platforms built outside NSH run apps`（对应主仓 [`docs/dev/platforms.md`](https://github.com/longbridge/nsh/blob/main/docs/dev/platforms.md)）；同日创建 [`huacnlee/nsh-platform-harmonyos`](https://github.com/huacnlee/nsh-platform-harmonyos)。 |
| 2026-11-12 ~ 11-16 | [`longbridge/nsh#1710`](https://github.com/longbridge/nsh/pull/1710)、[`#1676`](https://github.com/longbridge/nsh/pull/1676)（merged） | 核心层补齐外部平台 OS 匹配与非内置后端特征兼容。 |
| 2026-11-25 | [`longbridge/nsh#3161`](https://github.com/longbridge/nsh/issues/3161)（closed） | 提出 `cli: Let an app link an nshm for some targets only`（按目标平台条件链接 `nshm`），目前无维护者回复。 |
| 2026-12-15 | [`longbridge/nsh#6204`](https://github.com/longbridge/nsh/issues/6204)（closed） | 维护者 `@huacnlee` 明确回复：**HarmonyOS 保持在 `longbridge/nsh` 仓库之外**（避免增加 OHOS SDK、工具链与真机矩阵 CI 负担），请直接基于 `huacnlee/nsh-platform-harmonyos` 推进；仅当外部平台接口无法表达具体能力时，欢迎向主仓提聚焦 PR。 |
| 2026-12-24 | [`longbridge/nsh#7785`](https://github.com/longbridge/nsh/issues/7785)（closed） | 维护者 `@huacnlee` 拒绝为 OHOS 放开 `nsh-platform-gpui` 嵌入式依赖（`not planned`），重申鸿蒙支持**不应基于 GPUI**，而应使用 `nsh-platform-harmonyos` 的 ArkUI 原生 API 路线。 |

### 1.3 社区官方生态平台：`huacnlee/nsh-platform-harmonyos` 现状

- **定位与维护者**：由 `@huacnlee` 维护的独立 Apache-2.0 仓库（50 stars，创建于 2026-11-09，最近提交 **2026-12-30**），以平台 `nshm` 形式提供 `--target harmonyos`（支持 `--runtime-os harmonyos|openharmony`、`--api 20|23|26`、`--arch arm64|armv7a|x86_64`）。
- **版本对齐差距**：
  - crates.io 与 GitHub Releases 最新版本仍为 **`0.10.0`**（2026-12-17 发布，累计 1,140 downloads）；
  - `main` 分支已于 2026-12-27（`2990a71d`）升至 **`0.11.0`**，依赖 `nsh-core = "0.11"`（兼容本仓 `0.11.1`），但**尚未发布至 crates.io 或 GitHub Releases**；
  - 2026-12-30 连续合入 `nsh-extra` 服务（location `#93`、camera `#94`、photos `#95`、push `#96`）及 `cap-primitives` seccomp 补丁（`#99`），仍处于高频演进阶段。
- **平台标识与 UI 复用**：
  - 手机 / 平板：`platform.name === "harmonyos"`，`platform.os === "android"`（复刻移动端返回手势与惯例）；
  - HarmonyOS `2in1` / PC：`platform.name === "harmonyos"`，`platform.os === "linux"`；
  - 原生渲染覆盖：ArkUI 自定义节点（`OH_ArkUI_*`）、`OH_Drawing_Typography` 文本排版、滚动/刷新、输入法、导航栈、Modal/Sheet、ArkWeb、AVPlayer、`plot`、`updater`（JS bundle OTA）、无障碍（API 23/26）及 `nsh dev` / `nsh test --target harmonyos`。
- **已知活跃风险（一手 issue / commit）**：
  1. [`#98`](https://github.com/huacnlee/nsh-platform-harmonyos/issues/98)（open，2026-12-30）：DevEco Studio 26.0.1 生成的自动签名写在 `<project>/.sign/sign-config.json5`，CLI `read_preserved_signing` 仅识别旧的 `build-profile.json5`，导致 `nsh run`/`package` 产出**未签名 HAP**（无法在华为真机安装）。
  2. [`#99`](https://github.com/huacnlee/nsh-platform-harmonyos/commit/558a9b4c)（merged，2026-12-30）：HarmonyOS seccomp 拦截 `openat2` 并以 `SIGSYS` 杀死进程（上游 [`cap-std/cap-std#435`](https://github.com/cap-std/cap-std/pull/435) 仍处于 open 未合入状态），目前由 CLI 离线 patch `cap-primitives` 绕过。
  3. [`#15`](https://github.com/huacnlee/nsh-platform-harmonyos/issues/15)（open，2026-11-11）：跟踪 NSH core 中残留的 OHOS `target_os` 假设。
  4. [`#87`](https://github.com/huacnlee/nsh-platform-harmonyos/issues/87)（open，2026-12-21）：讨论外部平台如何统一扩展 `nsh-extra` 与社区模块（目前仍未定型）。

---

## 2. 技术栈逐项可行性评估

### 2.1 Rust 工具链、SQLCipher 与双加密栈

| 维度 | 依据（本仓锁定版本 / 上游一手来源） | 鸿蒙（`aarch64-unknown-linux-ohos`）可行性 | 风险与维护成本 |
| --- | --- | --- | --- |
| Rust 目标支持 | [Rust Platform Support](https://doc.rust-lang.org/nightly/rustc/platform-support/openharmony.html)：`aarch64-unknown-linux-ohos` 为 **Tier 2（with host tools）**，支持 `std`，musl 用户空间，要求 OpenHarmony SDK / NDK（`nsh-platform-harmonyos` 要求 API 20+，即 HarmonyOS 6.0+） | **可行** | 中：需独立安装与维护 OHOS NDK/SDK 与 Clang wrapper；部分依赖 `libffi`/`jemalloc` 的生态 crate 兼容性有限。 |
| `rusqlite` + `sqlcipher-src` | `backend/Cargo.lock` / `ext/ledger-native/Cargo.lock`：`rusqlite 0.43.0`（`bundled-sqlcipher-vendored-openssl`）、`libsqlite3-sys 0.40.0`、`sqlcipher-src 420.0.0`（SQLite 3.54.1） | **高概率可行，但未实测** | 中高：[`rusqlite#1673`](https://github.com/rusqlite/rusqlite/issues/1673) 验证配置好 OHOS Clang wrapper 后 `cc-rs` 可编通 `bundled`；但 **SQLCipher 4.20.0 + OpenSSL 4.1.0 联合交叉编译尚无公开一手成功报告**，正式开工前必做探针。 |
| `openssl-src` / `openssl-sys` | `openssl-src 400.1.0+4.1.0`、`openssl-sys 0.9.119`；[`alexcrichton/openssl-src-rs`](https://github.com/alexcrichton/openssl-src-rs) `src/lib.rs` **已原生映射** `aarch64-unknown-linux-ohos => "linux-aarch64"`（另含 `armv7`/`x86_64`） | **可行（交叉编译配置已存在）** | 中：与 Android 类似需留意 `RANLIB`/`AR` 环境变量配置；社区预编译 [`ohos-rs/ohos-openssl`](https://github.com/ohos-rs/ohos-openssl) 自 2024-10 后已停更，不宜依赖，应继续走 `vendored`。 |
| `aws-lc-rs` / `aws-lc-sys` | `aws-lc-rs 1.20.0`、`aws-lc-sys 0.48.0`；[`aws/aws-lc-rs#456`](https://github.com/aws/aws-lc-rs/pull/456) 与 [`#652`](https://github.com/aws/aws-lc-rs/pull/652)（均 merged）已修复 OHOS 交叉编译汇编与构建参数；open 的 [`#1280`](https://github.com/aws/aws-lc-rs/issues/1280) / [`#1293`](https://github.com/aws/aws-lc-rs/pull/1293) 仅影响**设备端原生编译** | **可行（交叉编译）** | 中：与 Android 同样存在 OpenSSL + `aws-lc-sys` **双加密栈并存**带来的冷构建耗时与 `.so` 体积问题（Android 实测 `libnsh.so` 52.5 MiB、冷构建约 21 分钟）。 |
| HTTPS TLS 根证书校验 | `reqwest 0.13.5` → `rustls-platform-verifier 0.7.1`；`aws-sdk-s3 1.167.0` → `rustls-native-certs 0.8.5`。检索 [`rustls/rustls-platform-verifier`](https://github.com/rustls/rustls-platform-verifier) 与 [`rustls/rustls-native-certs`](https://github.com/rustls/rustls-native-certs) **均无任何 OHOS/OpenHarmony 支持记录** | **不可直接用默认路径；需显式注入根证书** | 中：与 Android（#2697）同根因。当前本仓修复仅覆盖 `cfg(target_os = "android")`（`backend/crates/market-sync/Cargo.toml:23`、`backend/crates/market-sync/src/http.rs:132`、`backend/crates/sync-engine/Cargo.toml:44`、`backend/crates/sync-engine/src/transport/s3.rs:28`），漏掉 `target_env = "ohos"`。需实测鸿蒙系统 CA 目录或统一改走 `webpki-roots`。 |

### 2.2 文件系统与持久化数据目录

- **沙箱路径提供**：`nsh-platform-harmonyos` 的 `arkts/src/main/ets/core/NshHost.ets:1039-1040` 读取 `abilityContext.cacheDir` 与 `abilityContext.filesDir` 传给 Rust 层；`src/app/runtime.rs:1597-1598` 设置 `support_dir: Some(host_data_dir.clone())`、`data_dir: None`（`NshSurface::set_storage_directory` 支持覆盖）。
- **无历史包袱**：不同于 Android（需兼容已退役 Tauri APK 的 `filesDir` 覆盖升级），Ledger 从未发布过鸿蒙版，**无旧数据目录迁移风险**。
- **`seccomp` `openat2` 限制**：HarmonyOS 对应用进程启用 seccomp 禁用 `openat2`（触发 `SIGSYS`）。Ledger 后端直接走 `std::fs` 与 SQLite，不直接依赖 `cap-std`/`cap-primitives`；但若后续依赖树引入 `cap-primitives`，需关注 [`cap-std/cap-std#435`](https://github.com/cap-std/cap-std/pull/435) 合入进度或依赖 `nsh-platform-harmonyos` CLI 的自动 patch（`558a9b4c`）。
- **文件选择与导入导出**：本仓 `nsh.json` 启用 `"picker": true`、`"clipboard": true`、`"openUrl": { "schemes": ["https"] }`；`nsh-platform-harmonyos` 已具备 `clipboard`（`ohos-pasteboard-binding`）、`NativePicker.ets`、`dialogs.rs`、`assets.rs` 及 `FilePicker` 移动端暂存修复（`4426d0c1`），基本覆盖基础交互需求。

### 2.3 安全存储（密钥管理）与生物识别

- **`nsh-platform-harmonyos` 不提供通用密钥库/生物识别模块**：核查 `src/services/`（`assets`、`audio`、`camera`、`clipboard`、`desktop`、`dialogs`、`location`、`net`、`network_monitor`、`photos`、`push`、`speech`、`system`）与 `Cargo.toml` feature 列表，均无 keystore / keychain / biometrics 封装。
- **鸿蒙原生 API 可行性**：HarmonyOS NEXT 提供两套官方能力，但需 **ArkTS/N-API 桥接 + Rust FFI 配合**：
  - **HUKS（Universal Keystore Kit）C API**：`huks/native_huks_api.h` + `libhuks_ndk.z.so`（支持 `OH_Huks_GenerateKeyItem` 等 TEE 密钥生成、加解密与访问控制标签如 `OH_HUKS_TAG_USER_AUTH_TYPE`）。
  - **User Authentication Kit**：主要暴露为 **ArkTS API `@ohos.userIAM.userAuth`**（而非独立 C NDK 库），负责调起指纹/人脸/PIN 验证并获取 Auth Token，再经 N-API 交给 HUKS 会话解锁使用。
- **维护成本高**：本仓 `backend/crates/infra/src/boot/passphrase_cache.rs:21-23` 目前仅支持 macOS（`cfg!(target_os = "macos")`），`sync_secret_store.rs` 仅实现 macOS / Linux / Windows，Android 尚待 #2699 补齐。若接入鸿蒙，需**额外长期维护第四套原生安全存储与生物识别实现**（与 Android Keystore/BiometricPrompt 无法复用）。

### 2.4 本仓现存平台条件编译隐患（实盘盘点，共 85 处）

在 Rust 中，鸿蒙目标三元组 `aarch64-unknown-linux-ohos` 的 **`cfg(target_os = "linux")` 为 `true`**、`cfg(target_env = "ohos")` 为 `true`。当前本仓平台条件编译**全部未处理 `target_env = "ohos"`**：其中 **76 处**会将鸿蒙误判为桌面 Linux，另有 **9 处** Android-only TLS 修复漏掉鸿蒙：

| 文件 | 命中数 | 当前条件 | 影响 |
| --- | --- | --- | --- |
| `backend/crates/infra/Cargo.toml:39` | 1 | `cfg(target_os = "linux")` | 误引入桌面 D-Bus 依赖 `secret-service = { version = "6", features = ["crypto-rust"] }`。 |
| `backend/crates/infra/src/boot/sync_secret_store.rs:9,21,199,275` | 4 | `target_os = "linux"` | 误编 Linux `secret-service` 分支，OHOS 上无 D-Bus。 |
| `ext/ledger-native/Cargo.toml:19` | 1 | `cfg(not(any(target_os = "android", target_os = "ios")))` | 该条件对 OHOS 成立，会误将移动端鸿蒙判为桌面端并启用 `api-server`（`axum`/`tower-http`/`utoipa`/`regex`）。 |
| `ext/ledger-native/src/runtime.rs`、`support.rs`、`system.rs`、`lib.rs`、`agent.rs` | **70**（其中 `agent.rs` 占 57 处） | `target_os = "android" \| "ios"`（其中 `runtime.rs:25,46` 仅判断 `"android"`） | 误走桌面 `api_server` 启动、`data_dir`、文件/系统交互与 agent 逻辑。 |
| `backend/crates/market-sync/Cargo.toml:23`、`backend/crates/market-sync/src/http.rs:132,146` | 3 | `target_os = "android"` | 漏掉 OHOS TLS `webpki-roots` 配置，HTTPS 行情请求会失败。 |
| `backend/crates/sync-engine/Cargo.toml:44`、`backend/crates/sync-engine/src/transport/s3.rs:28,34,56,84,220` | 6 | `target_os = "android"` | 漏掉 OHOS S3 HTTPS CA 配置，云同步可能因未知 CA 失败。 |

> 前端侧：`app/state/appUpdate.ts:139-152` 的 `resolveUpdateSurface()` 消费的是 Rust `LedgerRuntime.getUpdateSurface()` 返回值，而后者直接传入 `std::env::consts::OS`（`ext/ledger-native/src/runtime.rs:330-338`）——在 OHOS 上为 `"linux"`（而非 TSX 层的 `platform.os === "android"`）。只要未设置 `APPIMAGE`，默认即落入 `"release-page"`；但仍建议显式识别 `target_env = "ohos"` 或 `platform.name === "harmonyos"` 以免误与桌面 Linux 混淆。

### 2.5 打包、签名、自动更新与分发链路

| 环节 | HarmonyOS 现实约束（一手来源） | 与 Android（ADR-0157 / #2699，原 ADR-0074 已退役）对比 |
| --- | --- | --- |
| 构建宿主机 / CI | **签名 HAP 需 DevEco Studio**（官方仅提供 macOS / Windows，**无 Linux 版**）。虽支持 `--runtime-os openharmony` 脱离 DevEco 使用 `hvigor` + OpenHarmony SDK 自签，但华为文档与 `nsh-platform-harmonyos/src/sign.rs` 明确标注：**华为 HarmonyOS 真机拒绝 OpenHarmony SDK 调试签名，仅接受华为签发证书**。 | Android NDK + Gradle/命令行工具可在 Linux CI 全自动构建并签名 APK；HarmonyOS 无法在纯 Linux CI 完成可装机发布包构建。 |
| 开发者账号与侧载分发 | 真机调试：华为开发者账号 + 实名认证 + Debug Profile（绑定 UDID）。<br>公开发布：AppGallery Connect（AGC）审核 + Release `.p12`/`.cer`/`.p7b`。<br>侧载/内部直装（**In-House 分发**）：华为官方要求**企业实名认证**并申请 In-House 分发权限，**个人开发者无法向任意用户提供免审核侧载安装包**。 | Android 支持开源项目离线维护自签 keystore，通过 GitHub Release 直接分发 APK 并覆盖升级。 |
| 应用内自更新 | `nsh-platform-harmonyos` 的 `updater` feature 仅启用 `nsh-engine/updater`（签名的 `.nshpkg` JS bundle 热更新），**无原生 HAP 自更新安装桥**（对比 Android 已内置 `Updater.java` + `UpdateApkProvider`）。且其 README 明确提醒：**依赖运行时下发代码前须核查 AppGallery 审核规则**。 | Android 具备 `nsh/updater` APK 覆盖升级路径；HarmonyOS 上应走 AppGallery 商店更新或外链发布页，不宜依赖 JS 热更绕过审核。 |
| 签名配置工具风险 | `nsh-platform-harmonyos#98`（open）：DevEco Studio 26.0.1 默认把签名写入 `.sign/sign-config.json5`，CLI 当前尚未识别。 | 存在当前开箱即阻断的真机签名缺陷。 |

---

## 3. 三种结论路径对比

| 方案 | 优点 | 缺点与成本 | 判定 |
| --- | --- | --- | --- |
| **A. 等待 `longbridge/nsh` 官方内置支持** | 理论上维护成本最低 | **前提不成立**：`longbridge/nsh` 已在 `#6204` 与 `#7785` 明确拒绝内置 HarmonyOS 与 GPUI-on-OHOS。继续等待不会有结果。 | **否决** |
| **B. 另立独立壳层方案** | 理论上可绕开第三方仓库节奏 | 需自建 ArkUI 原生节点、排版（`OH_Drawing_Typography`）、输入法、导航、滚动、N-API 桥接、ArkWeb/AVPlayer 与 DevEco 工程生成器；而 `huacnlee/nsh-platform-harmonyos` 已完成上述绝大部分工作并持续维护。重复造轮子成本远超个人开源项目承受范围。 | **否决** |
| **C. 暂不推进（短期），保留 `huacnlee/nsh-platform-harmonyos` 为唯一备选路线** | 零额外 CI/真机/签名负担；避免在 #2698/#2699 尚未落稳前分散精力；等外部生态与本仓共享移动端壳成熟后可直接复用 | 短期内无原生 HarmonyOS 客户端（鸿蒙用户暂通过其他平台或等待后续重启）。 | **采用** |

---

## 4. 最终结论与重启触发条件

**决策结论：暂不推进（将鸿蒙继续保留在 #2696 远期跟踪范围，不建实现票、不改生产代码）。**

- 不走“等待 `longbridge/nsh` 官方内置”，因为上游已明确采用仓外外部平台模式。
- 不走“另立独立壳层”，因为 [`huacnlee/nsh-platform-harmonyos`](https://github.com/huacnlee/nsh-platform-harmonyos) 是官方认可且活跃维护的 ArkUI 路线。
- 当前暂不推进的主因：**开源个人项目的分发/签名门槛（无免企业认证的侧载通道、无 Linux 版 DevEco Studio）、`nsh-platform-harmonyos` 尚未发布稳定 `0.11.x` 到 crates.io 且存留 `#98` 签名兼容性问题，以及本仓需付出的多套安全存储/生物识别 + 80+ 处 `cfg` 分支 + TLS 维护成本与当下收益不匹配**。

### 重启推进的最小触发条件

当以下条件**全部满足**时，可重开独立探针票（参照 #2697 范式）评估接入 `huacnlee/nsh-platform-harmonyos`：

1. **前置里程碑完成**：#2698（共享移动端 UI 壳）与 #2699（Android NSH APK 发布与覆盖升级）已合入并稳定运行。
2. **外部平台就绪**：`nsh-platform-harmonyos` 发布与本仓锁定 `nsh` 版本对齐的 crates.io 稳定版（当前为 `0.11.x`），且 DevEco Studio 26 `.sign/sign-config.json5` 签名兼容问题（`#98`）已修复。
3. **分发与构建条件明确**：维护者确认目标分发渠道（个人实名上架 AppGallery，或具备企业主体走 In-House），且具备 macOS/Windows DevEco Studio 环境与 HarmonyOS NEXT 真机（API 20+）。
4. **重启后第一步（技术探针范围）**：
   - 将仓库中所有 `cfg(target_os = "linux")` 与 `cfg(any(target_os = "android", target_os = "ios"))` 收口为区分“桌面 Linux”与“移动端（含 `target_env = "ohos"`）”的语义判断（见 §2.4 全清单）；
   - 实测 `sqlcipher-src 420.0.0 + openssl-src 4.1.0 + aws-lc-sys 0.48.0` 在 `aarch64-unknown-linux-ohos` 的端到端交叉编译与 HAP 体积；
   - 实测 `reqwest` 与 `aws-sdk-s3` 在鸿蒙真机上的 HTTPS 根证书校验（`webpki-roots` 方案）；
   - 单独评估是否首版不提供鸿蒙生物识别/记住主口令（回落手动输入），以控制 HUKS + User Authentication Kit 的首期研发与维护成本。

---

### 持续跟踪方式

- 维持父 spec `#2696` 中的鸿蒙条目为“暂不推进 / 观察中”，不单独设定时任务；
- 在以下事件发生时顺带复核 `huacnlee/nsh-platform-harmonyos`（crates.io 版本、`#98`、`cap-std#435`）与 `longbridge/nsh` 外部平台接口变更：
  1. 本仓升级 `nsh` 次版本（如 `0.12.x`）时；
  2. `#2698` 或 `#2699` 收口时。

---

## 5. 主要一手参考来源

- `longbridge/nsh`：
  - [`docs/dev/platforms.md`](https://github.com/longbridge/nsh/blob/main/docs/dev/platforms.md)（外部平台扩展点规范）
  - [`#473`](https://github.com/longbridge/nsh/pull/473)、[`#474`](https://github.com/longbridge/nsh/pull/474)、[`#475`](https://github.com/longbridge/nsh/pull/475)（早期内置 OHOS/ArkUI PR，已关闭）
  - [`#1393`](https://github.com/longbridge/nsh/pull/1393)（外部平台运行时支持，已合入）
  - [`#3161`](https://github.com/longbridge/nsh/issues/3161)（按目标平台链接 `nshm`）
  - [`#6204`](https://github.com/longbridge/nsh/issues/6204)（维护者拒绝内置 HarmonyOS 后端）
  - [`#7785`](https://github.com/longbridge/nsh/issues/7785)（维护者拒绝 GPUI-on-OHOS 路线）
- `huacnlee/nsh-platform-harmonyos`：
  - 仓库主页与 README：<https://github.com/huacnlee/nsh-platform-harmonyos>
  - crates.io：<https://crates.io/api/v1/crates/nsh-platform-harmonyos>（最新 `0.10.0`）
  - [`#15`](https://github.com/huacnlee/nsh-platform-harmonyos/issues/15)、[`#87`](https://github.com/huacnlee/nsh-platform-harmonyos/issues/87)、[`#98`](https://github.com/huacnlee/nsh-platform-harmonyos/issues/98)
  - Commit `2990a71d`（升级 NSH 0.11.0）、`558a9b4c`（`cap-primitives` `openat2` seccomp patch，对应 [`cap-std/cap-std#435`](https://github.com/cap-std/cap-std/pull/435)）
  - 源码：`src/app/runtime.rs`、`src/sign.rs`、`src/services/mod.rs`、`arkts/src/main/ets/core/NshHost.ets`
- Rust 与依赖生态：
  - Rust Platform Support（`aarch64-unknown-linux-ohos`，Tier 2）：<https://doc.rust-lang.org/nightly/rustc/platform-support/openharmony.html>
  - [`alexcrichton/openssl-src-rs`](https://github.com/alexcrichton/openssl-src-rs) `src/lib.rs`（OHOS target 映射）
  - [`ohos-rs/ohos-openssl`](https://github.com/ohos-rs/ohos-openssl)（预编译 OpenSSL，2024-10 后未更新）
  - [`aws/aws-lc-rs#456`](https://github.com/aws/aws-lc-rs/pull/456)、[`#652`](https://github.com/aws/aws-lc-rs/pull/652)、[`#1280`](https://github.com/aws/aws-lc-rs/issues/1280)、[`#1293`](https://github.com/aws/aws-lc-rs/pull/1293)
  - [`rusqlite/rusqlite#1673`](https://github.com/rusqlite/rusqlite/issues/1673)
  - [`rustls/rustls-platform-verifier`](https://github.com/rustls/rustls-platform-verifier)、[`rustls/rustls-native-certs`](https://github.com/rustls/rustls-native-certs)
- HarmonyOS NEXT 官方文档：
  - HUKS（Universal Keystore Kit）C API：<https://developer.huawei.com/consumer/en/doc/harmonyos-references/capi-huks>、`native_huks_api.h`：<https://developer.huawei.com/consumer/en/doc/harmonyos-references/capi-native-huks-api-h/>（注：Huawei 站点对自动化 `HEAD` 返回 403，内容经检索核实）
  - User Authentication Kit（ArkTS `@ohos.userIAM.userAuth`）：<https://developer.huawei.com/consumer/en/doc/harmonyos-references/js-apis-user-auth>
  - AppGallery Connect In-House 企业分发说明：<https://developer.huawei.com/consumer/en/doc/app/agc-help-inhouse-0000002281532696/>
- 本仓对照文件：
  - `nsh.json`、`ext/ledger-native/Cargo.toml`、`backend/crates/infra/Cargo.toml`
  - `backend/crates/infra/src/boot/passphrase_cache.rs`、`backend/crates/infra/src/boot/sync_secret_store.rs`
  - `backend/crates/market-sync/Cargo.toml`、`backend/crates/market-sync/src/http.rs`
  - `backend/crates/sync-engine/Cargo.toml`、`backend/crates/sync-engine/src/transport/s3.rs`
  - `app/state/appUpdate.ts`
  - `docs/research/nsh-android-ndk-probe-2697-report.md`
