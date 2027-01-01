# ADR-0124: 跨平台发布矩阵与桌面端自动更新

- 状态：已接受（2027-01-01 按最小干扰原则移除全部主动更新弹窗，详见 #2854）
- 日期：2026-09-16（合并收敛：2026-12-07；桌面静默升级修订：2026-12-30；清理 Tauri 残留：2026-12-31；移除主动弹窗：2027-01-01）
- 关联：ADR-0007 / 0016（更新前安全备份）、ADR-0017（轻量设置项）、ADR-0050（错误码）、ADR-0078（确认分级）、ADR-0112（壳层归属）、ADR-0157（全量退役 Tauri 与 Android 发布轨）

## 现行决策

1. **发布矩阵、单一 `publish` 与平台签名边界（见 ADR-0157）**：GitHub Actions `nsh-release` 四端矩阵（Linux x64 / macOS arm64 / Windows x64 / Android arm64）并行构建，经单一 `publish` job 汇总单一 GitHub Release（避开多 job 竞态建 Release）；macOS 已签名公证、Android 自签名，Windows/Linux 平台代码签名因证书成本暂缓；macOS Intel 与桌面 arm64 暂缓。
2. **自更新通道与静态清单**：桌面 macOS / Windows NSIS / Linux AppImage 与 Android 均经 `nsh/updater`（`app/state/appUpdate.ts`）查询 GitHub Releases 静态 `nsh-latest.json` + 分离签名 `latest.json.sig`（Linux 非 AppImage 维持打开发布页）；无自建更新服务、无最低强制版本门槛。Android 走 `Updater.java` / `UpdateApkProvider` 直装自更新（见 ADR-0157 决策 5）。
3. **不可逆 Ed25519 更新签名**：更新清单验签基于 Ed25519（`nsh-updater-manifest\0` 域分离前缀 + `nsh.json` 中烧入的 `updater.publicKey`）；**已发行客户端永不可换锁**（私钥 `NSH_SIGNING_PRIVATE_KEY` 离线备份），与平台代码签名正交。自动更新开关与已延后版本属设备本地持久化存储（不随备份迁移），纯壳层归属、不入域/基础设施 crate。
4. **非打扰更新提示 + 桌面端静默下载与退出自动安装（2027-01-01 修订，#2854）**：
   - 在 `gatePhase() === "ready"` 且 `autoUpdateEnabled`（单一开关，默认开启）启用时，启动 15s 后首次检查并每 24h 轮询。
   - **禁止任何主动/被动弹出窗口**：移除非桌面端 `remind` 遮罩弹窗、桌面端右下角就绪浮层卡片以及重启后 `updated-modal`；仅在侧边栏「设置」入口、移动端菜单按钮/抽屉「设置」入口与「设置 → 关于」页签显示弱提示圆点。
   - **桌面端**（macOS / Windows / Linux AppImage）：发现更高且可安装版本后后台静默下载校验（失败静默记日志、下个周期重试）；下载就绪后先为当前活动账本创建 `PreUpdateBackup` 并注册 `installOnQuit`，用户主动进入「设置 → 关于」后可查看状态或点击「一键升级」（点击前若存在未保存表单先走未保存确认框，再备份并 `installAndRestart`）。
   - **非桌面端**（如 Android）：保留启动/定时静默检查，发现新版本后不弹窗，仅点亮设置入口圆点并将新版本与 Markdown 更新说明展示在「设置 → 关于」供用户主动下载或忽略（按版本号持久化 `updateRemindedVersion`）。
   - 正常退出（`prepareExitSafe`）前若 `installOnQuit` 已就绪，再刷新一次 `PreUpdateBackup`（刷新失败保留就绪时已成功的备份并记日志，不阻塞退出）。因 `nsh/updater` 无取消 `installOnQuit` 的 API，若就绪注册后用户关闭「自动更新」，设置页须如实提示已就绪版本仍将在退出时安装。
   - 仅当用户主动点击「下载更新」「查看进度」或「继续安装」时，才打开进度/安装确认弹窗。
5. **旧版内活动账本更新前备份（`PreUpdateBackup`）**：仅覆盖当前活动账本（不占配额、不标脏、首次备份失败不注册 `installOnQuit` / 中止安装）；不推迟到新版启动（防备份失败变成启动打不开），也不遍历未解锁密文库。更新后在「设置 → 关于」行内展示一次性已更新说明卡片（Markdown 渲染，确认后持久化 `updateSeenVersion` 并清除圆点）。

## 备选与否决

- **自建动态更新服务 / alpha-beta 双通道 / 强制最低版本**：分别引入运维成本或剥夺账本升级控制权，全部否决。
- **新版启动再备份 / 全账本备份**：前者令备份失败阻断启动，后者撞上未解锁 SQLCipher 账本缺口令墙，否决。
