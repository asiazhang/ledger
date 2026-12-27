# ADR-0074: Android 发布——GitHub Release 直装 APK、单 ABI 与平台硬伤门禁

- 状态：已替代（2026-12-27：Tauri Android 构建矩阵、`gen/android/` 与 Tauri 移动端门禁由 [ADR-0157](0157-retire-tauri-full-migration.md) 随全量退役退场，移动端迁移由 #2696 跟踪；其中「自签名 keystore 不可逆、必须异地备份并保留 GitHub Secrets」红线继续有效，供 #2699 覆盖升级）
- 日期：2026-09-05（收敛：2026-12-07）
- 关联：ADR-0047（命令注册扫描不允许属性隔断）、ADR-0088（移动端 UI 适配）、ADR-0124（桌面自动更新与发布矩阵）、ADR-0157（全量退役 Tauri）

## 现行决策

1. **仅发 Android arm64 单 ABI 直装 APK，iOS 暂缓**：并入 `build.yml` 矩阵与同一 `publish` job 汇总单一 GitHub Release（不建独立 workflow 防竞态建 Release）；无付费 Apple 开发者账号前不做 iOS 或无意义的编译绿灯；单发 `aarch64-linux-android` 省去 3 倍体积与交叉编译成本；提交 `gen/android` 承载图标与签名定制。
2. **不可逆资产与版本号**：自签名 keystore 必须先异地备份与存密再启用发布（丢失即永久失去已装设备升级链路）；`versionCode = major×10⁶ + minor×10³ + patch` 由 CI 从 tag 派生注入。
3. **三处移动端硬伤的门禁纪律（只门禁组装面、不动命令扫描面）**：
   - `tauri-plugin-window-state` 2.4.1 在 Android 被整箱 cfg 剔除，Cargo 依赖与插件注册处必须标 `#[cfg(desktop)]` 否则必炸；
   - `api_server` 启动用 `#[cfg(desktop)]` 门禁，**绝不把 `#[cfg(desktop)]` 加在 `#[tauri::command]` 上**（会触发 ADR-0047 `build.rs` 扫描 panic）；
   - 启动失败兜底在移动端走日志退出，**严禁调桌面 `blocking_show` 对话框**（在 Android 主线程直接死锁）。

## 备选与否决

- **独立 `mobile.yml` / 通用四 ABI APK / Play 渠道签名**：分别重引 Release 竞态、增加 3 份无用 `.so` 体积、或绑定非直装渠道，否决。
- **手工维护 `versionCode` / iOS 仅编不发**：前者极易遗漏破环单调性，后者空耗 macOS runner 维护一整套无设备可验工程，否决。
