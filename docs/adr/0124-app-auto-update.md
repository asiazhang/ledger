# ADR-0124: 跨平台发布矩阵与桌面端自动更新

- 状态：已接受（2026-12-31 合并原 Tauri 退场与 2026-12-30 桌面静默升级修订，正文直接反映现行 `nsh-release` / `nsh/updater` 口径）
- 日期：2026-09-16（合并收敛：2026-12-07；桌面静默升级修订：2026-12-30；清理 Tauri 残留：2026-12-31）
- 关联：ADR-0007 / 0016（更新前安全备份）、ADR-0017（轻量设置项）、ADR-0050（错误码）、ADR-0078（确认分级）、ADR-0112（壳层归属）、ADR-0157（全量退役 Tauri 与 Android 发布轨）

## 现行决策

1. **发布矩阵、单一 `publish` 与平台签名边界（见 ADR-0157）**：GitHub Actions `nsh-release` 四端矩阵（Linux x64 / macOS arm64 / Windows x64 / Android arm64）并行构建，经单一 `publish` job 汇总单一 GitHub Release（避开多 job 竞态建 Release）；macOS 已签名公证、Android 自签名，Windows/Linux 平台代码签名因证书成本暂缓；macOS Intel 与桌面 arm64 暂缓。
2. **自更新通道与静态清单**：桌面 macOS / Windows NSIS / Linux AppImage 与 Android 均经 `nsh/updater`（`app/state/appUpdate.ts`）查询 GitHub Releases 静态 `nsh-latest.json` + 分离签名 `latest.json.sig`（Linux 非 AppImage 维持打开发布页）；无自建更新服务、无最低强制版本门槛。Android 走 `Updater.java` / `UpdateApkProvider` 直装自更新（见 ADR-0157 决策 5）。
3. **不可逆 Ed25519 更新签名**：更新清单验签基于 Ed25519（`nsh-updater-manifest\0` 域分离前缀 + `nsh.json` 中烧入的 `updater.publicKey`）；**已发行客户端永不可换锁**（私钥 `NSH_SIGNING_PRIVATE_KEY` 离线备份），与平台代码签名正交。自动更新开关与已延后版本属设备本地持久化存储（不随备份迁移），纯壳层归属、不入域/基础设施 crate。
4. **桌面端后台静默下载 + 就绪通知一键升级 + 退出自动安装（2026-12-30 修订）**：
   - 仅限桌面自更新渠道（macOS / Windows / Linux AppImage）；Android 维持提醒与手动确认流程。
   - 在 `gatePhase() === "ready"` 且 `autoUpdateEnabled`（单一开关，默认开启）启用时，启动 15s 后首次检查并每 24h 轮询；发现更高且可安装版本后后台静默下载校验（失败静默记日志、下个周期重试）。
   - 下载就绪后先为当前活动账本创建 `PreUpdateBackup` 并注册 `installOnQuit`，同时弹出右下角常驻非模态卡片通知用户「一键升级」（点击前若存在未保存表单先走未保存确认框，再备份并 `installAndRestart`）；「稍后」按版本号持久化收起卡片，并在侧栏「设置」保留弱提示圆点。
   - 正常退出（`prepareExitSafe`）前若 `installOnQuit` 已就绪，再刷新一次 `PreUpdateBackup`（刷新失败保留就绪时已成功的备份并记日志，不阻塞退出）。因 `nsh/updater` 无取消 `installOnQuit` 的 API，若就绪注册后用户关闭「自动更新」，设置页须如实提示已就绪版本仍将在退出时安装。
5. **旧版内活动账本更新前备份（`PreUpdateBackup`）**：仅覆盖当前活动账本（不占配额、不标脏、首次备份失败不注册 `installOnQuit` / 中止安装）；不推迟到新版启动（防备份失败变成启动打不开），也不遍历未解锁密文库。更新后弹一次性 `updated-modal`。

## 备选与否决

- **自建动态更新服务 / alpha-beta 双通道 / 强制最低版本**：分别引入运维成本或剥夺账本升级控制权，全部否决。
- **新版启动再备份 / 全账本备份**：前者令备份失败阻断启动，后者撞上未解锁 SQLCipher 账本缺口令墙，否决。
