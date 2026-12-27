# NSH UI P5 终验、Linux 打包抽检与 Tauri 切换评估报告（#2656）

- 日期：2026-12-27（Asia/Shanghai）
- 基线提交：`3e7e0a39`（`feat(nsh-ui): 迁移投资、跨账本汇总、预算与储蓄目标域 (#2654) (#2688)`）
- 框架与运行环境：`nsh 0.11.0 (02c8f4f)`，Linux Wayland / Hyprland / GTK4（**未设置任何 DMA-BUF 规避环境变量**）
- 关联：父 spec #2643、ADR-0155、ADR-0147、ADR-0124、#2644 延后核验项

## 0. 切换结论（Switchover Decision）

**建议：暂缓将默认桌面发布轨切换至 `apps/nsh-ui/`（Conditional No-Go），当前维持 `src/` Vue 3 + Tauri 2 生产发布轨，不退役 `src/` 桌面入口。**

`apps/nsh-ui/` 已证明核心功能、零内部 HTTP 架构隔离、50 万笔库渲染与内存表现、Linux `.tar.gz`/`.deb` 打包均可行且表现健康；但在满足下列阻断项并完成跨端人工终验前，尚不具备替代 Tauri 桌面轨的条件：

1. **内置自动更新闭环缺失**：`nsh 0.11.0` 已提供 `nsh/updater`，但 `apps/nsh-ui/` 尚未配置 `nsh.json` `"updater"` 或接入 `checkForUpdate` / `downloadUpdate` / `installAndRestart`（且需串联 `create_pre_update_backup`）。
2. **AppImage 打包失败**：`apps/nsh-ui/nsh.json` 缺少 `"icon"` 字段，导致 `nsh package --target linux --format appimage` 报错中止。
3. **设置页数据安全与同步交互缺口**：`SettingsDataTab.tsx` 的备份恢复仍缺 `RestoreConfirmModal` + `getBackupMeta` 预检；多端同步缺双设备初始化（`bootstrapSyncFromChannel` / `getSyncChannelCheckpoint`）与加密/失败告警条；加密标签缺确认弹窗、强度校验与自动解锁管理。
4. **环境延后项与人工走查未完成**：macOS / Windows 真机 `nsh run` 与安装包抽检（承接 #2644）、Linux `flatpak-builder` 实包构建、双设备 S3 对象存储互通测试、以及全量关键用户旅程与 Tauri 版的人工对照走查尚未执行。

（本次同时修复了一处审查发现的真实数据读取缺陷，见 §3.3。）

## 1. 静态门禁与自动化测试

| 检查项 | 结果 | 关键证据 |
| --- | --- | --- |
| `bun scripts/check-nsh-ui-isolation.ts` | PASS | 无 `capabilities.network`、无回环配置、无 `tauri` 依赖、无内部 HTTP 调用 |
| `bun test scripts/check-nsh-ui-isolation.test.ts` | PASS | `2 pass, 0 fail` |
| `nsh check`（`apps/nsh-ui/`） | PASS | `0` type errors（1 条 `ledger-native` 缺少 doc comment 提示） |
| `nsh test`（`apps/nsh-ui/`） | PASS | `48 passed, 0 failed`（含全部域与壳测试，冷编译 + 执行耗时 `7m 0s`） |
| `cargo test --manifest-path apps/nsh-ui/ext/ledger-native/Cargo.toml` | PASS | `6 passed, 0 failed`（`0.31s`，含 `bootstrap_and_api_server_auth_isolation` 与门禁白名单一致性） |
| `cargo tree --manifest-path apps/nsh-ui/ext/ledger-native/Cargo.toml -i tauri` | PASS | 未匹配到 `tauri` 包，零 `tauri` 依赖确认 |

注：`nsh test` debug 构建下输出多条 `a signal was written in an effect` 提醒（如 `overlayRegistry.ts`、`MoneyInput.tsx`、`UnifiedPeriodPicker.tsx`、`TransactionModal.tsx` 等），不影响功能通过，建议后续按需收敛为 `computed`/`linkedSignal`。

## 2. 50 万笔 `ledger-perf.db` 性能回归

### 2.1 数据集

- 命令：`ledger-perf generate --seed 42 --transactions 500000 --end-date 2025-12-31`（输出至隔离 scratch 目录）
- 规模：`582 MB` 主库（`494,982` 笔未删除交易、软删 `5,018`、转账 `38,042`、退款 `10,136`、购买项 `99,954` 行、`20` 标的、`5,240` `price_history`、`3,061` 标的交易、`6` 预算、`8` 定时计划、`786` `fx_rate_history`）+ `2` 本附属账本（各 `2,000` 笔）

### 2.2 打包后 Release `Ledger` 二进制实机冷启动与 `VmRSS`（Wayland / GTK4，无 DMA-BUF 规避变量）

| 指标 | 空库（新用户首启） | 50 万笔 `ledger-perf.db`（582 MB） | 说明 |
| --- | ---: | ---: | --- |
| 启动 → GTK4 初始化 | — | `~103 ms` | `16:09:16.086` → `16:09:16.189` |
| 启动 → `api_server` 就绪 | — | `~1.43 s` | `16:09:16.086` → `16:09:17.511` |
| 启动 → 首屏 `net_worth_trend` 完成 | — | `~2.86 s` | `16:09:18.945`（出现连接锁超阈值告警 `hold_ms=1293 threshold_ms=1000`） |
| 稳态 `VmRSS` | `244.2 MB` | `275.9 MB` | 较空库仅增 `+31.7 MB` |
| 峰值 `VmHWM` | `244.2 MB` | `296.1 MB` | `44` 线程，6s/8s 稳定无爬升 |

### 2.3 16 项核心查询基准（`ledger-perf bench`，debug 构建，warmup 2 × iterations 10）

| 基准 | min (ms) | avg (ms) | p95 (ms) | 规模备注 |
| --- | ---: | ---: | ---: | --- |
| 列表首页分页 | `73.82` | `78.81` | `89.05` | 每页 20 行，共 494,982 笔 |
| 深分页 | `233.00` | `253.01` | `319.72` | OFFSET 494,980 ▲ |
| 账户日期筛选列表 | `3.00` | `3.07` | `3.16` | 首账户 1 年区间，1,976 笔 |
| 全账户实时余额 | `0.68` | `0.72` | `0.78` | 50 个账户 |
| 月度汇总 | `1142.25` | `1236.58` | `1387.62` | 60 个月 ▲ |
| 分类占比 | `1097.57` | `1167.12` | `1245.47` | 106 个分类 ▲ |
| 商户占比 | `984.20` | `1130.43` | `1280.37` | 800 个商户 ▲ |
| 备注搜索拼音过滤 | `580.52` | `632.19` | `708.43` | 「咖啡」全库命中 18,568 条 ▲ |
| 商品名搜索 | `1008.06` | `1089.01` | `1373.02` | 「猫粮」命中 502 笔 ▲ |
| 净资产总览 | `428.99` | `444.87` | `500.47` | 跨币种折算余额+持仓 ▲ |
| 持仓列表 | `8.09` | `10.05` | `11.16` | `v_holdings`，66 条 |
| 时点持仓 | `47.54` | `52.42` | `62.94` | 全组合 @2025-12-31 |
| 投资组合趋势 | `122.43` | `130.68` | `140.42` | 262 周点 ▲ |
| 资金加权收益率 | `114.61` | `120.54` | `127.33` | 66 标的（含 XIRR） ▲ |
| 财务自由度 | `4.26` | `4.64` | `5.15` | 覆盖 135.3 年 |
| 跨账本投资汇总 | `57.70` | `60.22` | `61.96` | 3/3 本计入 |

注：`ledger-perf bench` 为主仓预构建 debug 二进制，反映后端 SQLite 查询下限而非最终 UI 帧耗；真正需关注的是 release 实机下首屏 `net_worth_trend` `hold_ms=1293` 超过 1s 锁阈值。

## 3. Linux 打包抽检与内置更新器现状

### 3.1 `nsh package --target linux`（release runner 编译耗时 `8m 36s`）

| 格式 | 状态 | 产物 / 证据 |
| --- | --- | --- |
| 目录 + `.tar.gz` | PASS | `Ledger` 可执行文件（`62 MB`）+ `nsh/bundle.nshc`（`1.6 MB`）+ `.desktop` + `.metainfo.xml`；归档 `Ledger.tar.gz`（`27 MB`） |
| Debian (`.deb`) | PASS | `ledger_0.12.0_amd64.deb`（`27,885,616 B`，合法 `!<arch>\n` magic；纯 Rust 打包，无需 `dpkg-deb`） |
| Flatpak | 部分通过 | 成功生成 `flatpak/com.openledger.desktop.nsh.yml`（`org.gnome.Platform` `'49'`）；因本机未安装 `flatpak-builder`，未产出 `.flatpak` 实包 |
| AppImage | **FAIL** | 报错：`error an AppImage needs an icon: set "icon" in nsh.json`（配置缺口） |
| macOS / Windows | 延后未测 | 本机为 Linux，无 macOS/Windows 真机（承接 #2644 延后项） |

备注：生成的 Flatpak manifest `finish-args` 包含 `--share=network`（符合外部行情/S3 同步需求），同时 `apps/nsh-ui/nsh.json` 自身零 `capabilities.network` 授权。

### 3.2 内置自动更新器冒烟

- `nsh 0.11.0` 已导出完整 `nsh/updater` 模块（`checkForUpdate`、`downloadUpdate`、`installAndRestart`、`installOnQuit`、`promptForUpdate`、`shellInfo`，见 `.nsh/types/nsh/updater.d.ts`）。
- `apps/nsh-ui/` **尚未接入**：
  - `apps/nsh-ui/nsh.json` 无 `"updater"` 配置项；
  - `autoUpdateEnabled` 仅写入 `AppRuntime.auto_update_enabled`，`is_auto_update_enabled()` 全仓未被读取；
  - `LedgerRuntime.getUpdateSurface()` 未被前端调用；
  - `create_pre_update_backup` 仅作手动按钮暴露，尚未接入更新安装流水线。

### 3.3 生产安全基线核查

| 维度 | 状态 | 证据与发现 |
| --- | --- | --- |
| 零内部 HTTP & 无回环授权 | PASS | `check-nsh-ui-isolation.ts` 通过；`nsh.json` 无 `capabilities.network`；`ledger-native` 无 `tauri` 依赖 |
| 本地 `api_server` 隔离（ADR-0147） | PASS | 打包 release 实机探测：仅监听 `127.0.0.1:9527`；无令牌 `401`、伪造 `Host` `403`、伪造 `Origin` `403`；单测验证启动期 64-hex 随机令牌与共享 `EncryptionGate` / `BootFailureGate` |
| SQLCipher 加密流程 | **已修缺陷 + 待补 UX** | 后端 `system.rs:180,198,215` 在启用/关闭/改密后调用 `detach_read_conn()`，而 `SettingsDataTab.tsx` 此前未调用 `restartBackendAndProbe()`，导致后续读请求命中空占位库。**本次已修复并补回归测试**（范围外修复）。仍缺确认弹窗、二次输入、强度条与自动解锁管理 |
| 备份与恢复闭环 | **已修缺陷 + 待补 UX** | 后端 `system.rs:499-504` 在 `restore_backup` 后替换 `read_conn` 为空内存库，而 `SettingsDataTab.tsx` 此前未调用 `restartBackendAndProbe()`。**本次已修复**（范围外修复）。`UnlockScreen` 已接 `RestoreConfirmModal`，但 `SettingsDataTab.tsx` 仍缺确认弹窗、`getBackupMeta` 预检与备份列表视图 |
| 多端同步 | 后端 PASS / UI 缺口 / 双设备待测 | 后端 `ensure_secure_endpoint` 强制 HTTPS、密钥走 `store_sync_secret` 且不回显明文；但 `SettingsDataTab.tsx` 未接 `bootstrapSyncFromChannel`、`getSyncChannelCheckpoint`、`space_id`、加密警告与连续失败告警条；真实双设备 S3 互通待人工复测 |

## 4. 与 Tauri 版平价差异与工程踩坑盘点

- **路由覆盖**：24 个命名路由全部对齐，无顶层缺失视图；但 `RouteContent.tsx` 未直接列出 `"reports"`（经 `ViewPlaceholder.tsx:46-48,188` 特判渲染 `<ReportsView />`），且 `ViewPlaceholder.tsx:135-184` 残留不可达的 `"settings"` 死分支。
- **已知踩坑（#2643 / ADR-0155）**：
  - `signal(colorScheme() === "dark")` 一次性快照：0 违规。
  - `keymap.bind` 大写特殊键：0 违规（全小写）。
  - `onCompositionChange` 空 `e.text` 覆写：0 违规。
  - 叠层 `overlayRegistry` 注册：自定义浮层均通过 `AppDialog`/`AppPopover`/`useOverlay`/`createOverlayToken` 接入；仅原生 `Menu.popup`（`Sidebar.tsx`、`GroupMoreView.tsx`）未登记令牌（次要备注）。
- **其他非阻断缺口（建议后续拆单）**：
  - `SettingsView` 通用页主题缺 `"system"` 选项，账本卡缺重命名/移除/注册既有账本。
  - `SettingsView` 关于页缺平台/协议/版权/外链与复制诊断信息。
  - `AiPromptView.tsx` 缺提示词剪贴板复制按钮（`copyDiagnostics` 仅显示提示文本，未写剪贴板）。
  - 缺单实例防重开守卫（Tauri 端为 `tauri-plugin-single-instance`）。
  - 缺 `ScheduledCatchUpNoticeHost`、`UpdateReminderHost`、`GlobalBusyBar`、`GlobalErrorBanner`。
  - `SettingsDataTab.tsx` 缺 `revealInFinder`。
  - `ledger-native/Cargo.toml` 中 `nsh-base` 存在未使用依赖警告。

## 5. 切换前待办清单（供维护者评审）

- [ ] **阻断**：在 `apps/nsh-ui/nsh.json` 配置 `"icon"` 与 `"updater"`，接入 `nsh/updater` 并串联 `create_pre_update_backup`（对照 ADR-0124）。
- [ ] **阻断**：`SettingsDataTab.tsx` 补齐 `RestoreConfirmModal` + `getBackupMeta` 预检、双设备同步引导 UI（`bootstrapSyncFromChannel` / `getSyncChannelCheckpoint`）与加密/失败告警条、加密流程确认弹窗与强度校验。
- [ ] **待人工/跨端**：macOS 与 Windows 真机 `nsh run` 与安装包抽检（#2644 延后项），记录控件/字体/阴影/滚动条差异。
- [ ] **待人工**：安装 `flatpak-builder` 完成 `.flatpak` 实包构建与 AppImage 复测。
- [ ] **待人工**：使用两台设备与真实 S3/MinIO 通道验证多端同步互通与冲突/回放闭环。
- [ ] **待人工**：对照 Tauri 桌面版人工走查全部关键用户旅程，完成切换评审后另立 ADR 决定默认桌面轨切换与 `src/` 桌面入口退役时点。
- [ ] **优化**：排查 50 万笔库下首屏 `net_worth_trend` `hold_ms=1293` 锁持有时长。
