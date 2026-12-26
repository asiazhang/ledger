# Ledger NSH UI (`apps/nsh-ui`)

基于 `nsh init --template mixed` 结构的并行桌面端 UI 工程（父 spec #2643，ADR-0155）。

## 目录约定

- `nsh.json`：应用元数据、主题（`theme.json`）与本地 `nshm` 依赖（`ext/ledger-native/`）。**禁止**授予回环 `capabilities.network`（`127.0.0.1` / `localhost`）权限；桌面 UI 内部统一经 `nshm` 进程内模块访问 Rust 核心，不调用本地 HTTP API。
- `ext/ledger-native/`：本地 `nshm` Rust crate（独立 `[workspace]`，`nsh-core` / `nsh-base` 版本与当前 `nsh` CLI `0.11.0` 对齐），已通过相对路径接入 `../../../../src-tauri/crates/app-core`（壳无关核心 + 外部 `api_server` 托管，零 `tauri` 依赖）。
- `theme.json` / `theme.ts`：与 `packages/theme` 对齐的设计令牌与语义色。主题判断统一使用响应式 `() => colorScheme() === "dark"`（或 `isDarkColorScheme()`），禁止 `signal(colorScheme() === "dark")` 一次性快照。
- `i18n.ts` / `errors.ts`：无 DOM / 无 Vue 依赖的 i18n 与码化错误映射，直接复用 `packages/i18n/src/locales/{zh-CN,en-US}` JSON 单一来源。
- `types.ts`：直接再导出 `packages/types/src/index` 纯 DTO 类型。
- `money.ts` / `dateUtils.ts` / `overlayRegistry.ts`：自 `prototypes/nsh-tsx-ui-prototype/` 固化的整数分口径、期间解析与弹层抑制注册表。

## 常用命令

```bash
cd apps/nsh-ui
nsh check
nsh test
nsh run
```
