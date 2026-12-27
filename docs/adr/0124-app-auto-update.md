# ADR-0124: 跨平台发布矩阵与桌面端 Tauri updater 自动更新

- 状态：部分替代（2026-12-27：Tauri bundler 矩阵、`Tauri updater` 与 `latest.json` 由 [ADR-0157](0157-retire-tauri-full-migration.md) 替代为 `nsh-release`、`nsh/updater` 与 `nsh-latest.json` + `latest.json.sig`；单一 `publish` job、签名私钥离线备份不可换锁、全询问交互与 `PreUpdateBackup` 更新前安全备份原则继续有效）
- 日期：2026-09-16（合并收敛：2026-12-07）
- 关联：ADR-0007 / 0016（更新前安全备份）、ADR-0017（轻量设置项）、ADR-0050（错误码）、ADR-0074（Android 发布）、ADR-0078（确认分级）、ADR-0112（壳层归属）、ADR-0157（全量退役 Tauri）

## 现行决策

1. **发布矩阵、单一 `publish` 与平台签名边界（原 ADR-0066）**：GitHub Actions 矩阵并行构建（macOS arm64 DMG+`.app.tar.gz`、Windows x64 NSIS 不用 MSI、Linux x64 `.deb` + AppImage）并经单一 `publish` job 汇总单一 GitHub Release（不用 `tauri-action`，避开多 job 竞态建 Release）；macOS 已签名公证、Android 自签名（ADR-0074），Windows/Linux 平台代码签名因证书成本暂缓行；macOS Intel 与桌面 arm64 暂缓。
2. **桌面三平台自更新与静态清单**：macOS / Windows NSIS / Linux AppImage 走 `Tauri updater` 单 stable 通道（deb 与 Android 降级为打开发布页）；查询 GitHub Releases 静态 `latest.json`（端点数组留镜像扩展位），无自建更新服务、无最低强制版本门槛。
3. **不可逆 minisign 更新签名与全询问交互**：公钥烧入应用二进制、**已发行客户端永不可换锁**（私钥离线备份）；与平台代码签名正交；全流程询问确认（新版本至多自动提醒一次），自动检查与已提醒版本属设备 `localStorage`（不随备份迁移）；纯壳层归属、不入域/基础设施 crate。
4. **旧版内活动账本更新前备份（`PreUpdateBackup`）**：用户确认安装后、退出旧版前为当前活动账本创建覆盖式安全备份（不占配额、不标脏、失败中止安装）；不推迟到新版启动（防备份失败变成启动打不开），也不遍历未解锁密文库。
5. **测试夹具密钥边界（#2206）**：测试专用 minisign 私钥不入库，其公钥仅烧入测试夹具 `tauri.conf.json`，可用 `tauri signer generate/sign` 重签版本 `1.2.3` 产物而不触碰生产公钥。

## 备选与否决

- **自建动态更新服务 / `tauri-action` 托管 / alpha-beta 双通道 / 静默安装 / 强制最低版本**：分别引入运维与重写作废成本或剥夺账本升级控制权，全部否决。
- **新版启动再备份 / 全账本备份**：前者令备份失败阻断启动，后者撞上未解锁 SQLCipher 账本缺口令墙，否决。
