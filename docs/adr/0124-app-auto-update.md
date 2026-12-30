# ADR-0124: 跨平台发布矩阵与桌面端 Tauri updater 自动更新

- 状态：部分替代（2026-12-27：Tauri bundler 矩阵、`Tauri updater` 与 `latest.json` 由 [ADR-0157](0157-retire-tauri-full-migration.md) 替代为 `nsh-release`、`nsh/updater` 与 `nsh-latest.json` + `latest.json.sig`；2026-12-30 修订：桌面端交互与 `PreUpdateBackup` 触发时机由本 ADR 末尾「2026-12-30 修订」更新为后台静默下载 + 就绪通知一键升级 + 退出时自动安装；单一 `publish` job、签名私钥离线备份不可换锁与 `PreUpdateBackup` 不占配额原则继续有效）
- 日期：2026-09-16（合并收敛：2026-12-07；桌面静默升级修订：2026-12-30）
- 关联：ADR-0007 / 0016（更新前安全备份）、ADR-0017（轻量设置项）、ADR-0050（错误码）、ADR-0078（确认分级）、ADR-0112（壳层归属）、ADR-0157（全量退役 Tauri）

## 现行决策

1. **发布矩阵、单一 `publish` 与平台签名边界（原 ADR-0066，桌面轨已由 ADR-0157 切至 `nsh-release`）**：GitHub Actions 矩阵并行构建并经单一 `publish` job 汇总单一 GitHub Release（避开多 job 竞态建 Release）；macOS 已签名公证、Android 自签名（ADR-0157），Windows/Linux 平台代码签名因证书成本暂缓；macOS Intel 与桌面 arm64 暂缓。
2. **桌面三平台自更新与静态清单**：macOS / Windows NSIS / Linux AppImage 走 `Tauri updater` 单 stable 通道（deb 与 Android 降级为打开发布页）；查询 GitHub Releases 静态 `latest.json`（端点数组留镜像扩展位），无自建更新服务、无最低强制版本门槛。
3. **不可逆 minisign 更新签名与全询问交互**：公钥烧入应用二进制、**已发行客户端永不可换锁**（私钥离线备份）；与平台代码签名正交；全流程询问确认（新版本至多自动提醒一次），自动检查与已提醒版本属设备本地持久化存储（不随备份迁移）；纯壳层归属、不入域/基础设施 crate。
4. **旧版内活动账本更新前备份（`PreUpdateBackup`）**：用户确认安装后、退出旧版前为当前活动账本创建覆盖式安全备份（不占配额、不标脏、失败中止安装）；不推迟到新版启动（防备份失败变成启动打不开），也不遍历未解锁密文库。
5. **测试夹具密钥边界（#2206）**：测试专用 minisign 私钥不入库，其公钥仅烧入测试夹具 `tauri.conf.json`，可用 `tauri signer generate/sign` 重签版本 `1.2.3` 产物而不触碰生产公钥。

## 备选与否决

- **自建动态更新服务 / `tauri-action` 托管 / alpha-beta 双通道 / 静默安装 / 强制最低版本**：分别引入运维与重写作废成本或剥夺账本升级控制权，全部否决。
- **新版启动再备份 / 全账本备份**：前者令备份失败阻断启动，后者撞上未解锁 SQLCipher 账本缺口令墙，否决。

## 2026-12-30 修订：桌面端后台静默升级（修订决策 3 / 4 与备选否决项）

1. **适用范围**：仅桌面自更新渠道（macOS / Windows / Linux AppImage）；Linux 非 AppImage 维持发布页，Android 因系统安装器限制维持现有提醒与手动确认流程。
2. **后台静默下载 + 就绪通知一键升级 + 退出自动安装**：在 `gatePhase() === "ready"` 且 `autoUpdateEnabled`（单一开关，默认开启，语义升级为「自动更新」）启用时，启动 15s 后首次检查并每 24h 轮询；发现更高且可安装版本后后台静默下载校验（失败静默记日志、下个周期重试，不打扰用户）。下载就绪后先为当前活动账本创建 `PreUpdateBackup` 并注册 `installOnQuit`，同时弹出右下角常驻非模态卡片通知用户「一键升级」（点击前若存在未保存表单先走既有未保存确认框，再备份并 `installAndRestart`）；「稍后」按版本号持久化收起卡片，并在侧栏「设置」项保留弱提示圆点。
3. **退出前备份刷新与不可取消边界**：正常退出（`prepareExitSafe`）前若 `installOnQuit` 已就绪，再刷新一次 `PreUpdateBackup`（刷新失败保留下载就绪时已成功的备份并记日志，不阻塞退出）。因 `nsh/updater` 无取消 `installOnQuit` 的 API，若下载就绪注册后用户关闭「自动更新」，设置页须如实提示已就绪版本仍将在退出时安装。
4. **保留项**：不扫描未解锁密文库、`PreUpdateBackup` 仅覆盖当前活动账本（不占配额、不标脏、首次备份失败不注册 `installOnQuit`）、更新后一次性 `updated-modal` 与更新签名私钥红线全部不变。
