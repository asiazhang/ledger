# Ledger NSH UI（`app/`）

基于 `nsh init --template mixed` 结构的桌面端 UI 工程（父 spec #2643，ADR-0155；Tauri 已全量退役，ADR-0157）。应用根已迁至仓根（官方「放在更大项目里的应用」布局，#2764）：`nsh.json` / `nsh.lock` / `ext/` / `locales/` / `assets/` 位于仓根，TSX 代码平铺于 `app/`（无 `src/` 层）。

## 目录约定

- `/nsh.json`：应用元数据，`"entry": "app/App.tsx"`、`"theme": "app/theme.json"`，并登记本地 `nshm` 依赖（`ext/ledger-native/`）。**禁止**授予回环 `capabilities.network`（`127.0.0.1` / `localhost`）权限；桌面 UI 内部统一经 `nshm` 进程内模块访问 Rust 核心，不调用本地 HTTP API。
- `/ext/ledger-native/`：本地 `nshm` Rust crate（独立 `[workspace]`，`nsh-core` / `nsh-base` 版本与当前 `nsh` CLI `0.11.1` 对齐），已通过相对路径接入 `../../backend/crates/app-core`（壳无关核心 + 外部 `api_server` 托管，零壳依赖）。
- `theme.json` / `theme.ts`：设计令牌与语义色。主题判断统一使用响应式 `() => colorScheme() === "dark"`（或 `isDarkColorScheme()`），禁止 `signal(colorScheme() === "dark")` 一次性快照。
- `/locales/` / `errors.ts`：官方 `rust-i18n` 格式翻译（`locales/<domain>.zh-Hans.json` / `locales/<domain>.en.json`，`%{name}` 占位符）经 `nsh/i18n` 的 `t` / `setLocale` 单一驱动；`errors.ts` 把码化错误的后端参数映射为 `%{0}` 位置参数并保留缺失回退。语言偏好类型与旧值（`zh-CN` → `zh-Hans`、`en-US` → `en`）兼容映射位于 `state/appStore.ts`。
- `types/`：纯 DTO 类型（入口 `types/index.ts`）。
- `money.ts` / `dateUtils.ts` / `overlayRegistry.ts`：固化的整数分口径、期间解析与弹层抑制注册表。跨域内核文件（另含 `api.ts`、`theme.ts`、`errors.ts`）平铺于 `app/` 根；业务目录统一收拢于 `views/<domain>/`，基础设施目录为 `components/`、`shell/`、`state/`、`types/`。

## 常用命令

在仓根执行（`nsh.json` 的 entry 指向 `app/App.tsx`，测试只在 `app/` 内发现）：

```bash
nsh check
nsh test
nsh run
```
