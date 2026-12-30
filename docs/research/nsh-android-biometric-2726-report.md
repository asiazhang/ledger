# Android Keystore 与生物识别自动解锁评估与方案记录（#2726）

- **日期**：2026-12-30
- **关联**：父 spec #2696；前序 #2699 / #2697 探针报告；ADR-0075（SQLite 加密模式与生物门）
- **结论**：原 issue 中「`nsh` 预置 `classes.dex` 无 Java 回调桥，Rust 无法调用」的前提已不准确。虽然上游 `longbridge/nsh#4396` 已明确拒绝内置 Keystore/Keychain 模块，但 **`nsh 0.11.1` 已原生支持 `android.libraries`（`.jar` / `.aar` / `.dex`）**，打包时经 `d8` 合入 `classes2.dex`+，并支持 `android.permissions` 与 `android.application` 组件声明。采用「极简零依赖 Java 桥 + NSH `android.libraries` + `ledger-infra` JNI（`jni 0.22` + `ndk-context`）」落地。

## 1. 上游能力与替代方案对比

| 方案 | 可行性 | 结论 |
| --- | --- | --- |
| 等待上游 `nsh` 内置 Secret/Keystore API | **不可行** | `longbridge/nsh#4396` 已关闭（`wontfix`），NSH 聚焦 GUI，不提供内置安全存储或官方扩展。 |
| 仅用 Rust + `nsh::proxy`（零 Java 文件） | **仅 Keystore 可行，生物识别不可行** | `KeyStore`/`Cipher` 可纯 JNI 调用；但 `BiometricPrompt.AuthenticationCallback` 是 `abstract class` 而非 `interface`，`java.lang.reflect.Proxy` 无法代理抽象类；Android NDK 也无公开 Keystore/Biometric C API。 |
| `KeyguardManager.createConfirmDeviceCredentialIntent` | 可免 Java 子类，但**不符合目标** | 仅校验设备 PIN/图案/密码（多数机型不直接唤起指纹/人脸），且已在 API 29 废弃。 |
| `androidx.biometric:biometric` AAR | **不兼容当前宿主 Activity** | `nsh-platform-android` 的 `AppActivity` 继承 `android.app.Activity`（非 `FragmentActivity`），`androidx.biometric.BiometricPrompt` 无法直接挂载，且引入大量传递 AAR 依赖。 |
| 第三方 crate（如 `robius-authentication`） | 可行，但**本质仍在编 Java** | 其 `build.rs` 仍调用 JDK `javac` + `d8.jar` 编译内置 `AuthenticationCallback.java` 再经 `InMemoryDexClassLoader` 动态加载，额外增加维护面与动态加载审查成本。 |
| **自研极简 Java 桥 + `android.libraries`（采用）** | **可行且最小** | 零 Maven/AAR 依赖、兼容 `AppActivity`、无动态 dex 加载、源码透明可审计。 |

## 2. 落地设计

1. **Java 桥**（源码入仓、CI 现编 `.jar`，不提交二进制）：
   - `android/java/src/com/zhangheng/ledger/security/LedgerKeystoreBridge.java`：
     - 使用 `AndroidKeyStore` 生成 AES-256-GCM 密钥（alias `com.zhangheng.ledger.secret_key.v1`），`setRandomizedEncryptionRequired(true)`、`setUserAuthenticationRequired(false)`，并以 `account` UTF-8 字节作为 AES-GCM AAD 绑定防密文文件互换。
     - 密文以 `[version=1][ivLen][iv][ciphertext+tag]` 原子写入 `getNoBackupFilesDir()/ledger_secrets/<sha256(account)>.bin`，避免云备份与路径穿越风险。
     - 封装 API 28+ 框架层 `android.hardware.biometrics.BiometricPrompt` 与 `AuthenticationCallback`；通过 `Application.ActivityLifecycleCallbacks` + `WeakReference<Activity>` 获取当前前台 `Activity`；带 30s 有界等待（对齐 `AUTO_UNLOCK_TIMEOUT_MS` / ADR-0075 `#644`）与主线程防死锁守卫。
     - 提供 `hasSecret`，无缓存时跳过生物识别弹窗。
   - `android/java/src/com/zhangheng/ledger/security/LedgerLifecycleProvider.java`：
     - 经 `nsh.json` 的 `android.application` 注册非导出 `ContentProvider`，确保冷启动首个 `Activity.onResume()` 之前即完成生命周期监听注册，避免冷启动自动解锁拿到空 `Activity`。
   - `scripts/build-android-keystore-jar.sh`：调用 `javac --release 11 -Xlint:all -Werror` + `jar cf` 输出 `android/libs/ledger-keystore.jar`（已加入 `.gitignore`），并在 `.github/workflows/build.yml` 的 Android job 打包前执行。
2. **Rust `ledger-infra` Android 后端**：
   - 新增 `backend/crates/infra/src/boot/android_keystore.rs`（`#[cfg(target_os = "android")]`），复用 `backend/Cargo.lock` 既有 `jni = "0.22"` 与 `ndk-context = "0.1.1"`；通过 `Context.getClassLoader().loadClass(...)` 加载桥接类并缓存 `Global<JClass>`（避免 Rust 工作线程 `FindClass` 找不到应用类）。
   - `passphrase_cache.rs` 接入 Android 分支；`sync_secret_store.rs` 接入 Android Keystore 并消除 #2697 记录的 2 条 `dead_code` 警告。
   - 前端 `UnlockScreen.tsx` 与 `ext/ledger-native/src/system.rs` 契约零改动（复用 `CacheLoad::{Found, NotFound, Cancelled}` 与既有错误码）。
3. **关键策略取舍**：
   - **保持 `minSdk=26`**：运行时按 `Build.VERSION.SDK_INT >= 28` 决定 `passphrase_cache::supported()`（Android 8.x 安全回退手输），`sync_secret_store` 在 API 26+ 仍可使用 Keystore。
   - **对齐 ADR-0075**：首版使用 `setUserAuthenticationRequired(false)` + 读取前 `BiometricPrompt` 应用层生物门，与 macOS `#866 方案 A` 语义一致（重录生物特征不使缓存失效、规避厂商 ROM 上 `CryptoObject` / `StrongBox` 兼容差异）。
   - **权限**：`nsh.json` 声明 `android.permissions: ["USE_BIOMETRIC"]`。

## 3. 验证状态与待办

- **本机验证（无 JDK / Android SDK / NDK / 真机）**：
  - 宿主 `ledger-infra` 单测覆盖 `map_android_biometry_code` 与 `android_storage_key` 命名空间隔离。
  - 静态守门（`./scripts/check.sh`）与桌面 `nsh check` / `nsh test` 验证 `nsh.json` 变更不影响桌面端。
- **待 CI 与真机补完**：
  - CI Android 构建：`javac --release 11 -Xlint:all -Werror`、`aarch64-linux-android` 交叉编译与 `nsh package --target android --abi arm64-v8a`（含 `d8` 合入 `classes2.dex`）。
  - 真机验收：启用加密并勾选记住密码 → 重启/重开应用触发 `BiometricPrompt` 自动解锁 → 取消/失败回落手输且不泄露缓存。
