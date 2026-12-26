# NSH UI 后端接缝与解耦盘点（#2645）

- 日期：2026-12-26（Asia/Shanghai）
- 父 spec：#2643；阻塞下游：#2648（`nshm` Rust 后端模块与壳无关核心解耦）
- 依据决策：ADR-0155（提议中，2026-12-26 修订后口径）、ADR-0112（后端分层约束）、ADR-0050（错误本地化契约）、ADR-0125（异步运行时与锁预算）、ADR-0147（本地 HTTP API 威胁模型）、ADR-0090（AI 契约双投影）、ADR-0074（Android 维持 Tauri）
- 核对基线：`src-tauri/src/commands/` 共 **33 个命令文件、188 个 `#[tauri::command]`**（全部为裸 `#[tauri::command]`，无带参注解变体；`rg` 核对见 §7）

> [!IMPORTANT]
> **决策覆盖声明**：前期立桩报告 [nsh-tsx-stake-2638-report.md](./nsh-tsx-stake-2638-report.md) 曾建议「维持本地 HTTP API，不建 `nshm` 桥」；该建议已被 #2643 / ADR-0155 正式覆盖。**桌面端 `apps/nsh-ui/` 内部完全零 HTTP API 调用**，所有内部业务读写与控制统一经 `nshm` Rust 后端模块（`apps/nsh-ui/ext/<name>-native/`）以 `#[native_module]` `async fn` 进程内直调 Rust 域 crate；`src-tauri/src/api_server/` 仅服务外部 AI 客户端，不承担桌面 UI 内部协议。

---

## 1. 全量命令分类总览（188 个）

| 分类 | 命令文件数 | 命令数 | 目标通道 | 备注 |
|---|---:|---:|---|---|
| 核心记账、报表与参考数据 | 12 | 54 | `nshm` | 全走 `read_entry` / `read_entry_on_write` / `write_entry` |
| 投资与行情同步 | 2 | 25 | `nshm` | 含 4 个分段/异步外网查价入口（禁持锁联网） |
| 外延规划与档案域 | 7 | 52 | `nshm` | 定时/贷款/保司/保单/物品/实物资产/养老 |
| 加密、多账本、数据目录与引导 | 4 | 22 | `nshm` | 含高敏口令、钥匙串、文件级搬迁与原子双槽切换 |
| 备份恢复、多端同步与设置 | 5 | 26 | `nshm` | 含 `backup.*` 30s 锁预算、S3 同步与 AI 状态/提示词 |
| 壳层 / 混合能力（`nsh/desktop`） | 3 | 9 | `nsh/desktop` + `nshm` | 更新、日志目录/文件管理器、窗口关闭拦截 |
| **合计** | **33** | **188** | — | 与 `rg -c '^#\[tauri::command\]$' src-tauri/src/commands/` 完全一致 |

### 1.1 `nshm` 后端模块暴露与命名约束

- **运行时模型**：所有涉及 SQLite、文件系统、钥匙串或网络的命令一律以 `#[native_module]` `async fn` 暴露（返回 JS Promise，阻塞 I/O 与 SQLite 在后台 DB 线程执行，严禁阻塞 UI 主线程）。少量纯内存/构建常量读（如 `app_build_info`、`get_api_server_status`、`get_ai_prompt`、`get_update_surface`、`set_auto_execution_enabled`）可按 NSH 绑定规范维持同步或统一 `async fn`；`log_frontend_error` 仅写 `tracing`，无 DB 接触。
- **持久化路径**：默认数据目录与日志目录在 `nshm` 侧统一来自 `nsh_core::data_dir()`（严禁落入 `cache_dir()`），与 Tauri 侧 `app.path().app_data_dir()` / `app.path().app_log_dir()` 通过壳无关 `AppPaths` 参数解耦注入（见 §4.2）。
- **类型单一权威**：依赖 `nsh check` 从 Rust 签名自动生成 `.nsh/types` TypeScript 声明；TSX 端只写薄异步封装层（latest-wins / 取消 + `errorMessage(e)` 按 ADR-0050 映射）。
- **无双份业务逻辑**：`nshm` crate 与 Tauri `commands/` 层均只做「参数接缝 + 门控校验 + 调用共享壳无关核心 + 事件转发」，不复制域规则或编排逻辑。

---

## 2. `nshm` 模块分组全量命令清单（179 个纯 `nshm` + 9 个混合/壳层 = 188）

### 2.1 核心记账、报表与参考数据（54）

| 模块文件 | 数量 | 复用的 crate 入口 | 读写/锁通道 | 全量命令 |
|---|---:|---|---|---|
| `accounts.rs` | 9 | `ledger-accounts`, `ledger-infra` | 读 2(`read_entry`) / 延迟写后读 1(`read_entry_on_write`) / 写 6(`write_entry`) | `list_accounts`, `create_account` (`CreateAccount`), `delete_account` (`DeleteAccount`), `update_account` (`UpdateAccount`), `archive_account` (`ArchiveAccount`), `unarchive_account` (`UnarchiveAccount`), `adjust_account_balance` (`AdjustAccountBalance`), `list_account_balances`, `audit_balance_cache` (write slot) |
| `categories.rs` | 5 | `ledger-categories`, `ledger-infra` | 读 1 / 写 4 | `list_categories`, `create_category` (`CreateCategory`), `update_category` (`UpdateCategory`), `reorder_categories` (`ReorderCategories`), `delete_category` (`DeleteCategory`) |
| `merchants.rs` | 5 | `ledger-merchants`, `ledger-infra` | 读 2 / 写 3 | `list_merchants`, `list_merchant_transaction_counts`, `create_merchant` (`CreateMerchant`), `update_merchant` (`UpdateMerchant`), `delete_merchant` (`DeleteMerchant`) |
| `currencies.rs` | 1 | `ledger-currencies`, `ledger-infra` | 读 1 | `list_currencies` |
| `transactions.rs` | 8 | `ledger-transaction`, `ledger-infra` | 读 3 / 写 5 | `list_transactions`, `create_transaction` (`CreateTransaction`), `create_transactions` (`BatchCreateTransactions`), `update_transaction` (`UpdateTransaction`), `delete_transaction` (`DeleteTransaction`), `delete_transactions` (`BatchDeleteTransactions`), `get_transaction`, `get_transaction_order_summary` |
| `search.rs` | 1 | `ledger-transaction`, `ledger-infra` | 读 1 | `search_transactions` |
| `dashboard.rs` | 1 | `ledger-dashboard`, `ledger-infra` | 延迟写后读 1(`read_entry_on_write`) | `dashboard_overview` (write slot) |
| `reports.rs` | 10 | `ledger-reports`, `ledger-infra` | 读 10 | `monthly_summary`, `merchant_shares`, `report_date_range`, `category_shares`, `spending_rhythm`, `account_flow_summary`, `cash_flow_sankey`, `fixed_vs_variable`, `balance_sheet`, `net_worth_trend` |
| `budget.rs` | 6 | `ledger-budget`, `ledger-infra` | 读 3 / 写 3 | `list_budgets`, `create_budget` (`CreateBudget`), `update_budget` (`UpdateBudget`), `delete_budget` (`DeleteBudget`), `budget_progress`, `budget_annual_summary` |
| `savings_goal.rs` | 6 | `ledger-savings-goal`, `ledger-infra` | 读 1 / 写 5 | `savings_goal_progress`, `create_savings_goal` (`CreateSavingsGoal`), `update_savings_goal` (`UpdateSavingsGoal`), `archive_savings_goal` (`ArchiveSavingsGoal`), `unarchive_savings_goal` (`UnarchiveSavingsGoal`), `delete_savings_goal` (`DeleteSavingsGoal`) |
| `cross_book_summary.rs` | 1 | `ledger-infra` (`book_registry`), 壳层 `cross_book_summary` | `run_db` + `read_entry` | `cross_book_investment_summary`（须依赖 `AppPaths.default_data_dir`；需将 `src-tauri/src/cross_book_summary.rs` 抽入共享壳无关模块） |
| `financial_freedom.rs` | 1 | `ledger-investment`, `ledger-infra` | 读 1 | `financial_freedom` |

### 2.2 投资与行情同步（25）

| 模块文件 | 数量 | 复用的 crate 入口 | 读写/锁通道 | 全量命令 |
|---|---:|---|---|---|
| `investment.rs` | 23 | `ledger-investment`, `ledger-currencies`, `ledger-market-sync`, `ledger-infra` | 读 15(`read_entry`) / 写 8(`write_entry`，其中 2 个锁外 async 拉行情后入 `write_entry`) | `list_holdings`, `investment_overview`, `instrument_price_staleness`, `portfolio_value_trend`, `realized_pnl_summary`, `cumulative_pnl_summary`, `cumulative_pnl_native_total`, `money_weighted_return_summary`, `list_exchange_rates`, `create_exchange_rate` (`CreateExchangeRate`), `list_market_prices`, `create_market_price` (`CreateMarketPrice`), `list_instruments`, `delete_instrument` (`DeleteInstrument`), `update_instrument_manual` (`UpdateInstrumentManual`), `list_investment_transactions`, `get_transaction_trade`, `get_transaction_convert`, `get_transaction_split`, `add_fund_by_code` (`AddFundByCode`, 先 `fetch_fund_quote_production`), `add_instrument_by_code` (`AddInstrumentByCode`, 先 `fetch_stock_quote_production`), `create_instrument` (`CreateInstrument`), `record_manual_price` (`RecordManualPrice`) |
| `sync.rs` | 2 | `ledger-market-sync`, `ledger-infra` | 分段异步写 1(`write_entry_segmented_async`) / 限流异步写 1(`sync_fx_rates_guarded`) | `sync_instrument_info` (`SyncInstrumentInfo`, 进度事件 `ledger:instrument-sync-progress`), `sync_exchange_rates` (进度事件 `ledger:fx-sync-progress`) |

### 2.3 外延规划与档案域（52）

| 模块文件 | 数量 | 复用的 crate 入口 | 读写/锁通道 | 全量命令 |
|---|---:|---|---|---|
| `scheduled.rs` | 9 | `ledger-scheduled`, `ledger-loan`, `ledger-infra` | 读 3 / 写 5 / 纯开关 1 | `create_scheduled_transaction` (`CreateScheduledTransaction`), `list_scheduled_transactions`, `get_scheduled_transaction_detail`, `update_scheduled_transaction_status` (`UpdateScheduledTransactionStatus`), `update_scheduled_subscription` (`UpdateScheduledSubscription`), `execute_scheduled_occurrence` (`ExecuteScheduledOccurrence`), `expand_scheduled_occurrences` (`ExpandScheduledOccurrences`), `subscription_spend_overview`, `set_auto_execution_enabled`（同步原子开关，同时切换 `ledger_scheduled::auto_run` 与 `ledger_loan::auto_run`） |
| `loan.rs` | 18 | `ledger-loan`, `ledger-infra` | 读 4 / 写 14 | `list_loans`, `get_loan`, `preview_prepayment`, `preview_create_loan`, `create_loan` (`CreateLoan`), `change_default_payment_account` (`ChangeLoanDefaultPaymentAccount`), `delete_loan` (`DeleteLoan`), `pay_occurrence` (`PayLoanOccurrence`), `cancel_paid_occurrence` (`CancelPaidLoanOccurrence`), `add_rate_change` (`AddLoanRateChange`), `revoke_rate_change` (`RevokeLoanRateChange`), `execute_prepayment` (`ExecuteLoanPrepayment`), `revoke_prepayment` (`RevokeLoanPrepayment`), `settle_loan` (`SettleLoan`), `repair_missing_leg` (`RepairLoanMissingLeg`), `repair_amount_drift` (`RepairLoanAmountDrift`), `revoke_residual_leg` (`RevokeLoanResidualLeg`), `repair_prepayment_missing_leg` (`RepairLoanPrepaymentMissingLeg`) |
| `insurer.rs` | 4 | `ledger-policy`, `ledger-infra` | 读 1 / 写 3 | `list_insurers`, `create_insurer` (`CreateInsurer`), `update_insurer` (`UpdateInsurer`), `delete_insurer` (`DeleteInsurer`) |
| `policy.rs` | 5 | `ledger-policy`, `ledger-infra` | 读 2 / 写 3 | `list_policies`, `list_policy_stats`, `create_policy` (`CreatePolicy`), `update_policy` (`UpdatePolicy`), `delete_policy` (`DeletePolicy`) |
| `item.rs` | 6 | `ledger-item`, `ledger-infra` | 读 2 / 写 4 | `list_items`, `calculate_item_cost`, `create_item` (`CreateItem`), `update_item` (`UpdateItem`), `dispose_item` (`DisposeItem`), `delete_item` (`DeleteItem`) |
| `physical_asset.rs` | 7 | `ledger-physical-asset`, `ledger-infra` | 读 2 / 写 5 | `list_physical_assets`, `get_physical_asset`, `create_physical_asset` (`CreatePhysicalAsset`), `update_physical_asset` (`UpdatePhysicalAsset`), `dispose_physical_asset` (`DisposePhysicalAsset`), `delete_physical_asset` (`DeletePhysicalAsset`), `update_physical_asset_valuation` (`UpdatePhysicalAssetValuation`) |
| `pension.rs` | 3 | `ledger-pension`, `ledger-infra` | 读 2 / 写 1 | `get_pension_profile`, `estimate_pension`, `save_pension_profile` (`SavePensionProfile`) |

### 2.4 加密、多账本、数据目录与启动引导（22）

| 模块文件 | 数量 | 复用的 crate 入口 | 读写/锁通道 | 全量命令 |
|---|---:|---|---|---|
| `boot.rs` | 3 | `ledger-infra` (`db::boot`, `data_location`), `ledger-sync-engine` | 状态读 1 / `run_db` 重引导 2 | `get_boot_status`（白名单双通）, `restart_app`（白名单双通；**语义变化**：后端原位重引导并重启后台服务，前端状态树由 NSH 自行重置而非 reload WebView）, `reset_after_startup_failure`（仅 `BOOT_FAILURE_ALLOWED_COMMANDS`） |
| `encryption.rs` | 10 | `ledger-infra` (`db::encryption`, `passphrase_cache`, `data_location`), `ledger-sync-engine` | `run_db` + `DbState::swap_pair` / `placeholderize_read_conn` | `get_encryption_status`（双通）, `unlock_encryption`（`LOCKED`）, `unlock_with_remembered_passphrase`（`LOCKED`）, `enable_encryption`, `disable_encryption`, `change_encryption_passphrase`, `reset_after_forgotten_passphrase`（`LOCKED`）, `get_remember_passphrase_support`（`LOCKED`）, `set_remember_passphrase`, `clear_remember_passphrase` |
| `book.rs` | 6 | `ledger-infra` (`book_registry`, `data_location`) | `run_db` + `AppPaths.default_data_dir` | `list_books`, `create_book`, `register_existing_book`, `switch_book`, `rename_book`, `remove_book` |
| `data_location.rs` | 3 | `ledger-infra` (`data_location`) | `run_db` + `AppPaths.default_data_dir` | `get_data_location_info`, `submit_data_location_change`, `restore_default_data_location` |

### 2.5 备份恢复、多端同步与系统设置（26）

| 模块文件 | 数量 | 复用的 crate 入口 | 读写/锁通道 | 全量命令 |
|---|---:|---|---|---|
| `backup.rs` | 10 | `ledger-backup`, `ledger-infra` | 30s 锁预算（`backup.` 及显式前缀） | `create_backup` (`run_raw`), `restore_backup`（双通；`run_db` + `replace_read_conn_slot` 换出占位读槽）, `get_backup_meta`（双通；`run_db`）, `list_backups` (`read_entry`), `get_book_fingerprint` (`read_entry`), `get_device_id` (`read_entry`), `prune_backups` (`read_entry` + `PruneBackups`), `set_auto_backup_dir` (`run_db` + 首次兜底), `get_auto_backup_state` (`read_entry`), `set_auto_backup_enabled` (`run_raw`) |
| `sync_channel.rs` | 9 | `ledger-sync-engine`, `ledger-sync-protocol`, `ledger-infra` | `run_raw` / `read_entry` / `run_db` / `write_entry_segmented` | `get_sync_status`, `sync_now` (`SyncRound`, 分段取锁), `get_parked_ops`, `get_sync_channel_config`, `set_sync_channel_config`, `test_sync_channel_connection`, `get_sync_channel_checkpoint`, `publish_sync_checkpoint`, `bootstrap_sync_from_channel` |
| `settings.rs` | 4 | `ledger-currencies`, `ledger-infra`, `logger` | 读 2 / `run_raw` 1 / 写 1 | `get_log_level`, `set_log_level`, `get_base_currency`, `set_base_currency` (`SetBaseCurrency`) |
| `ai.rs` | 2 | 壳层 `api_server` 状态（`ApiToken`, `ApiServerState`）+ `EncryptionGate` | 内存状态读 2 | `get_ai_prompt`（**唯一**将内存 Bearer 令牌拼入 `prompts/ledger-api.md` 返回给 AI 提示词页展示的入口，严禁经 HTTP 返回）, `get_api_server_status`（`LOCKED` 白名单） |
| `app_info.rs` | 1 | 构建元信息（`CARGO_PKG_VERSION` 等） | 纯内存读 1 | `app_build_info` |

### 2.6 壳层 / 混合能力命令（9，由 `nsh/desktop` 主导或协作）

| 模块文件 | 数量 | 现有命令 | `nsh/desktop` / `nshm` 分工方案 |
|---|---:|---|---|
| `app_update.rs` | 5 | `check_for_updates`, `download_update`, `install_update`, `set_auto_update_enabled`, `get_update_surface` | 检查/下载/验签/安装/重启优先走 `nsh/desktop` 内置签名更新器；**必须保留的协作点**：安装前经 `nshm` 执行 `ledger_backup::create_pre_update_backup`（`update.pre-update-backup` 30s 锁预算），备份失败立即中止安装（维持 `update.backup-failed` 语义）；`get_update_surface` 对齐 NSH 打包形态（AppImage/deb/rpm/Flatpak/macOS/Windows）。 |
| `logs.rs` | 3 | `open_log_dir`, `log_frontend_error`, `reveal_in_file_manager` | `open_log_dir` / `reveal_in_file_manager` 改走 `nsh/desktop` 系统文件管理器能力（`log_dir` 路径由 `nshm` 提供单一源）；`log_frontend_error` 保留在 `nshm`，写入同一 Rust `tracing` 滚动日志文件。 |
| `window_close.rs` | 1 | `confirm_window_close`（双通） | 窗口关闭拦截、确认与关闭改走 `nsh/desktop` 窗口生命周期 API；进程退出前仍须触发 `ledger_sync_engine::flush_pending_write_round` 与 `ledger_backup::exit_fallback`（由 `nshm` 暴露或宿主退出钩子执行）。 |

---

## 3. 无 `#[tauri::command]` 对应的 OS 壳能力映射（→ `nsh/desktop`）

以下能力在现有 Vue + Tauri 端直接经 `@tauri-apps/*` 或 Tauri 插件提供，迁移时全部映射到 `nsh/desktop`（**Android 继续走 Tauri，ADR-0074**）：

| 现有 Tauri 插件 / API | 当前前端/壳层使用处 | `nsh/desktop` 映射与说明 |
|---|---|---|
| `tauri-plugin-dialog` (`open` / `save`) | `src/backup/useBackup.ts`, `useRestoreFromFile.ts`, `src/settings/useBookSwitcher.ts`, `DataLocationSettings.vue`, `StartupFailureScreen.vue` / `UnlockScreen.vue` | 原生文件/目录选择与保存对话框；启动失败弹窗改由 `nsh/desktop` 原生对话框或应用内错误屏呈现。 |
| `tauri-plugin-opener` (`openUrl` / `open_path` / `reveal_item_in_dir`) | `AboutSettings.vue`, `StartupFailureScreen.vue`, `useAppUpdate.ts`, `commands/logs.rs` | 外部 URL 与本地路径打开、文件管理器定位。 |
| `tauri-plugin-window-state` | `src-tauri/src/lib.rs` | 窗口尺寸/位置/最大化状态持久化。 |
| `tauri-plugin-single-instance` | `src-tauri/src/lib.rs` 首插件 + `focus_main_window` | 单实例锁与再次启动唤起主窗口。 |
| `tauri-plugin-process` | `src-tauri/src/lib.rs` | 更新安装后重启/退出控制。 |
| `tauri-plugin-updater` | `src-tauri/src/app_update.rs`, `capabilities/desktop-updater.json`, `tauri.conf.json` | NSH 内置签名更新器；保留 minisign 公钥校验与更新前备份契约。 |
| 系统托盘（规划新增） | 当前桌面端尚未注册托盘（由 #2649 交付） | `nsh/desktop` 原生托盘图标与菜单。 |
| 桌面通知（规划新增） | 当前未接入系统通知 | `nsh/desktop` 原生通知能力。 |
| 全局快捷键（规划新增） | 当前仅窗口内快捷键 | `nsh/desktop` 全局快捷键（Linux 走 XDG portal，需在 Wayland 真机验证）。 |
| Android 系统返回键 (`onBackButtonPress`) | `src/composables/useSystemBack.ts`, `capabilities/android-back-exit.json` | **非目标**——保留在 Tauri Android 轨（ADR-0074）。 |

---

## 4. 后端壳无关核心解耦清单

### 4.1 含 `tauri` 运行时依赖的 4 个 workspace crate

全仓 `src-tauri/crates/*/Cargo.toml` 核查结果：20 个 crate 均仅在 `[dev-dependencies]` 中引用 `tauri-app`（测试夹具 `test_support`），`ledger-sync-protocol` 完全零 Tauri 依赖；**仅以下 4 个 crate 在 `[dependencies]` 直接依赖 `tauri = { version = "2", features = ["tracing"] }`**。且非测试代码的 `tauri::` 引用面极窄（仅 9 个源文件）：

> [!NOTE]
> **§4.1 口径修订（ADR-0156，2026-12-26）**：下表原建议在 4 个 crate 内保留 optional `tauri-runtime = ["dep:tauri"]` feature；现已修订为**从这 4 个 crate 中彻底移除 `tauri` 依赖（不留 optional feature）**，将 `AppHandle<R>` 适配集中迁入独立壳层 crate `ledger-tauri-adapter`（以 newtype `TauriEmitter` 实现），`run_db` / `start_daily_lane` 迁至 `tokio`，并同步拆分 `ledger-test-support`。

| Crate | 非测试 `tauri::` 命中文件 | 具体耦合点 | 解耦方案（ADR-0156：彻底清零 `tauri`，迁入 `ledger-tauri-adapter`） |
|---|---|---|---|
| `ledger-infra` | `src/events.rs`<br>`src/db/runtime.rs` | 1) `events.rs`：`OnceLock<AppHandle>`、`post_emit_with`、`impl SignalEmitter for AppHandle<R>`、`emit_backups_changed(app)`、`emit_scheduled_catch_up_current(executed)`。<br>2) `db/runtime.rs`：`run_db` 硬编码 `tauri::async_runtime::spawn_blocking`。 | 1) 保留既有 `SignalEmitter`，新增单一最小 `EventSink`（覆盖带 payload 事件 `emit_usize`），`EVENT_APP` 改为 `OnceLock<Arc<dyn EventSink>>`；将 `post_emit_with` 与 `TauriEmitter(AppHandle<R>)` 的 `SignalEmitter`/`EventSink` 实现迁入独立壳层 crate `ledger-tauri-adapter`。<br>2) `run_db` 改用 `tokio::task::spawn_blocking`（`ledger-infra/Cargo.toml` 补 `tokio` `rt` feature），避免绑定 `tauri` 运行时。<br>3) 从 `ledger-infra/Cargo.toml` **彻底移除 `tauri` 依赖**（不保留 optional feature）。 |
| `ledger-backup` | `src/auto.rs` (`L474`, `L508`) | `start_scheduler<R: Runtime>(app: &AppHandle<R>)` 与 `exit_fallback(app: &AppHandle)`，仅借 `app.state::<DbState>()`, `app.state::<EncryptionGate>()`, `app.state::<BootFailureGate>()`, `app.package_info().version`。 | 新增壳无关 `BackupRuntimeContext { db: DbWriteHandle, gate: EncryptionGate, boot_gate: BootFailureGate, app_version: String }`，抽离 `start_scheduler_with(ctx)` 与 `exit_fallback_with(ctx)`；`AppHandle` 包装迁入 `ledger-tauri-adapter`，从 `ledger-backup/Cargo.toml` 彻底移除 `tauri`。 |
| `ledger-market-sync` | `src/progress.rs`<br>`src/lane.rs`<br>`src/history.rs`<br>`src/daily_refresh.rs`<br>`src/fx_daily.rs` | 1) `progress.rs`：`impl FxProgressEmitter / ProgressEmitter / BackfillProgressEmitter for AppHandle<R>`。<br>2) `lane.rs`：`start_daily_lane` 硬编码 `tauri::async_runtime::spawn` 及 `app.state::<DbState/Gate/BootFailureGate>()`、`app.try_state::<S>()`、`emit_for(app, ...)`。<br>3) `history.rs` / `daily_refresh.rs` / `fx_daily.rs`：仅透传 `AppHandle<R>` 与通道槽位。 | 1) 三个进度 trait 保持壳无关，`AppHandle` 适配迁入 `ledger-tauri-adapter`（newtype `TauriEmitter`）。<br>2) 抽象 `LaneContext { write: DbWriteHandle, gate: EncryptionGate, boot_gate: BootFailureGate, emitter: Arc<dyn SignalEmitter>, progress_sink: Arc<dyn LaneProgressSink>, channels: Option<...> }`，后台调度改用 `tokio::spawn`（`ledger-market-sync/Cargo.toml` 补 `tokio` `rt` feature）。<br>3) 三个 `start_*` 函数提供壳无关 `start_*_with(ctx, timings)`，`AppHandle` 包装迁入 `ledger-tauri-adapter`，从 `ledger-market-sync/Cargo.toml` 彻底移除 `tauri`。 |
| `ledger-sync-engine` | `src/trigger/scheduler.rs` (`L7`) | `sync_on_start`, `start_triggers`, `flush_pending_write_round`, `start_sync_scheduler(_with)`, `run_auto_round_with_emit` 借 `app.state::<DbState/Gate/BootFailureGate>()` 与 `emit_for(app, ...)`。 | 抽象 `SyncTriggerContext { conn: Arc<Mutex<Connection>>, gate: EncryptionGate, boot_gate: BootFailureGate, emitter: Arc<dyn SignalEmitter> }`，抽离 `start_triggers_with(ctx, timings)`、`sync_on_start_with(ctx)`、`flush_pending_write_round_with_ctx(ctx)`（内部已存在纯核心 `flush_pending_write_round_with`）；`AppHandle` 包装迁入 `ledger-tauri-adapter`，从 `ledger-sync-engine/Cargo.toml` 彻底移除 `tauri`。 |

### 4.2 `src-tauri/src/` 壳编排解耦清单

建议在壳层新增轻量共享 crate `ledger-app-core`（归 **Shell 层**，落地时须同步在 `scripts/check-structure.ts` 登记 `LAYER` / `CRATES` 规则；按 ADR-0112 不得将业务口径或仅壳层编排沉入 `ledger-infra`）承载以下编排，Tauri（含 Android）与 `apps/nsh-ui/ext/<name>-native/` 均为薄宿主：

| 编排项 | 现有位置 | 依赖的 Tauri 概念 | 壳无关解耦方案 |
|---|---|---|---|
| 启动引导 `boot_sequence` / `recover_boot_failure` / `try_boot_sequence` | `src-tauri/src/commands/boot.rs` | `AppHandle::manage/state/try_state`, `app.path().app_data_dir()` | 抽离 `AppRuntime { paths: AppPaths, boot: RwLock<Option<Boot>>, db: OnceLock<DbState>, gate: EncryptionGate, boot_gate: BootFailureGate, api_token: ApiToken, api_server_state: ApiServerState, auto_update: AutoUpdateSwitch, emitter: Arc<dyn EventSink> }`；启动引导仅接收 `&AppRuntime`（`paths.default_data_dir` 由宿主注入：Tauri 用 `app_data_dir()`，`nshm` 用 `nsh_core::data_dir()`）。 |
| 钩子接线 `transaction_wiring::install_all` + `lib.rs` 启动接线 | `src-tauri/src/transaction_wiring.rs`, `src-tauri/src/lib.rs:161-183` | 无（仅调用各域 `install_*_hook` 与 `register_lock_hold_budget`） | 将 `install_all()`、备份后置钩子、30s 锁预算注册（清单见 `src-tauri/src/lib.rs:163-171`）、`sync_engine::install_after_write_hook`、`balance_refresh_hook`、`scheduled`/`loan` occurrence 与 catch-up 钩子统一收口为单一幂等函数 `bootstrap_runtime_hooks()`，Tauri 与 `nshm` 启动时各调一次。 |
| 门禁白名单 `LOCKED_ALLOWED_COMMANDS` / `BOOT_FAILURE_ALLOWED_COMMANDS` | `src-tauri/src/lib.rs:62-84` | 字符串命令名仅在 `logged_invoke_handler` 中比对 | 抽离共享常量（或操作枚举 `ShellCommandGate`）及统一拦截函数 `check_command_gate(cmd, &gate, &boot_gate) -> Result<()>`，确保 Tauri IPC 与 `nshm` 暴露面执行**完全一致**的 11 个锁定白名单与 7 个启动失败白名单。**同步扩展** `signals_cross_check.rs` 守门覆盖 `nshm` 导出函数。 |
| 事件总线 `events`（11 个命名事件） | `ledger-infra/src/events.rs`, `market-sync/src/progress.rs`, `app_update.rs`, `api_server/state.rs`, `window_close.rs` | `tauri::Emitter`, `run_on_main_thread` | 统一复用 `SignalEmitter` + §4.1 最小 `EventSink`（Tauri 实现转 `app.emit`；`nshm` 实现转 push-first 订阅通道向 QuickJS 推送失效信号，对齐 ADR-0044）。全量事件清单：`ledger:changed`, `ledger:backups-changed`, `ledger:prices-changed`, `ledger:scheduled-catch-up`, `ledger:instrument-sync-progress`, `ledger:history-backfill-progress`, `ledger:fx-sync-progress`, `ledger:api-server-status`, `ledger:update-available`, `ledger:update-download-progress`, `window:close-requested`（最后 3 个在 `nsh` 中可由 `nsh/desktop` 原生状态/回调承担）。 |
| 读写入口仪式 `write_entry` / `write_entry_segmented` / `write_entry_segmented_async` / `read_entry` / `read_entry_on_write` | `src-tauri/src/shell_support/write_entry.rs`, `read_entry.rs` | 生产代码本身**已零 `tauri::` 依赖**（仅单测调用 `tauri::async_runtime::block_on`） | 直接随壳无关核心共享；仅将单测改为 `tokio::runtime` / `futures::block_on`。注意 `signals_cross_check.rs` 须同步扫描 `nshm` 导出函数，禁止绕过 `write_entry` 或漏传 `WriteOp`。 |
| 日志与脱敏 `logger` / `redact` | `src-tauri/src/shell_support/logger.rs`, `redact.rs` | `logger::init(&AppHandle)`（仅取 `app_log_dir()`），`apply_persisted_level_via_state`（取 `DbState`） | `logger::init_in(log_dir: PathBuf)`、`apply_persisted_level_in(db: &DbState)`；`nshm` 参数脱敏复用 `redact_passphrase_payload`，严禁口令进日志。 |
| 跨账本汇总 `cross_book_summary` | `src-tauri/src/cross_book_summary.rs` | 无（仅命令壳取 `default_data_dir`） | 上移/并入共享壳无关核心，供 Tauri 与 `nshm` 共用。 |
| 后台服务拉起 `start_background_services` | `src-tauri/src/lib.rs:86-93` | 依次调用 `ledger_backup`, `ledger_sync_engine`, `ledger_market_sync`, `app_update` | 除 `app_update::start_auto_update_check`（桌面更新归宿主 / `nsh/desktop`）外，其余 5 个后台服务收口为 `start_core_background_services(&AppRuntime)`。 |

---

## 5. 外部 `api_server` 边界说明（ADR-0090 / ADR-0147）

- **唯一职责**：`src-tauri/src/api_server/`（监听 `127.0.0.1:9527`，当前 51 条 Axum 路由、14 个能力域模块 slug：`core`, `orders`, `lending`, `credit`, `investment`, `investment/convert`, `investment/split`, `investment/dividend`, `insurance`, `item`, `savings-goal`, `budget`, `physical-asset`, `pension`）**仅保留为外部 AI 导入等本地外部客户端通道**。
- **内部零 HTTP 调用硬约束**：
  - `apps/nsh-ui/` TSX 前端代码严禁向 `127.0.0.1:9527` / `localhost:9527` / `api_server` 发起任何 HTTP 请求。
  - `apps/nsh-ui/nsh.json` **不授予回环 `capabilities.network` 权限**，从运行时能力门上阻断误调用。
- **共享同一后端状态与门控**：桌面端由 `nshm` 后端宿主（与 Tauri 宿主一致）调用壳无关化后的 `api_server::start_http_server(ctx)` 拉起服务，直接复用同一份 `DbState`（`conn` / `read_conn` 双槽位）、`EncryptionGate`、`BootFailureGate`、`EventSink`（仅转发 `ledger:api-server-status` 与写后失效信号）和 `ApiToken`（启动期 256 位内存随机令牌）。注：`start_http_server`（`router.rs:380`）在独立 OS 线程上自建 `tokio::runtime::Runtime::new()`，与主异步运行时隔离（仅共享状态与连接槽位）。
- **解耦改动点**：`src-tauri/src/api_server/router.rs` 目前仅 `start_http_server` 与 `emit_api_server_status` 引用 `tauri::AppHandle` / `tauri::Emitter`；改为接收 `Arc<dyn SignalEmitter>` 与 `on_status` 回调（`serve_on_addr` 已是壳无关签名）。
- **令牌下发单点**：仅经 `nshm` 暴露的 `get_ai_prompt` 将当前内存令牌拼入 `prompts/ledger-api.md` 返回给 AI 提示词页展示；`api_server` 自身永不返回、不落盘、不写日志。

---

## 6. 涉及现有 ADR / 契约的变更点标注

### 6.1 错误码契约（ADR-0050）

- **无新增破坏性变更，wire 契约保持只增不改**：`AppError` 仍以手写 `Serialize` 输出 `{ kind, message, code?, params? }`（`message` 保持中文权威文本）。
- **待同步核对点**：
  1. 现有壳层直出的 13 个码字（16 处调用点，分布于 `lib.rs`, `boot.rs`, `encryption.rs`, `backup.rs`, `data_location.rs`, `cross_book_summary.rs`, `sync_channel.rs`, `shell_support/logger.rs`）在抽离至共享核心后必须保持完全相同的码字（`encryption.locked`, `encryption.not-locked`, `encryption.remember-no-cache`, `encryption.remember-biometric-cancelled`, `boot.db-unreadable`, `boot.db-normalize-failed`, `boot.not-failed`, `backup.keep-invalid`, `data-location.dir-required`, `book.registry-unavailable`, `sync-channel.endpoint-insecure`, `sync-channel.passphrase-required`, `settings.log-level-invalid`）。
  2. `nshm` 导出函数的错误返回须直接序列化 `AppError` JSON（或等价结构化对象），严禁退化为裸字符串导致 `errorMessage(e)` 丢失 `code`/`params` 插值。
  3. 若 `nsh/desktop` 接管更新流程后不再经过 `src-tauri/src/app_update.rs`，须将更新层错误（`update.unreachable`, `update.manifest-invalid`, `update.download-failed`, `update.signature-invalid`, `update.install-failed`, `update.backup-failed` 等）映射到既有 ADR-0050 i18n 码表，避免前端出现未本地化裸错误。

### 6.2 异步运行时、双连接槽位与锁预算（ADR-0125）

- **`run_db` 与后台调度运行时来源**：`ledger-infra::db::run_db`（原 `tauri::async_runtime::spawn_blocking`）与 `ledger-market-sync::lane::start_daily_lane`（原 `tauri::async_runtime::spawn`）须迁至 `tokio` 运行时（两 crate `Cargo.toml` 当前均未开 `tokio` `rt` feature，落地时需补齐）并确保 `nshm` 宿主存在可用 Tokio runtime handle；`api_server::start_http_server`（`router.rs:380`）继续在独立线程持有自己的 `tokio::runtime::Runtime::new()`，与 `nshm` 仅共享 `DbState` 与门控而非 Tokio 运行时。`DbSlotPair`、`swap-epoch`、5s `busy_timeout` 与非 WAL 约束不变。
- **单写者与只读 fail-closed**：`nshm` 与被托管的 `api_server` 必须共享同一个 `DbState`（`conn` / `read_conn`），严禁 `nshm` 与 `api_server` 各自打开同一数据库文件导致锁争用或代次分裂。
- **锁持有预算注册**：`src-tauri/src/lib.rs:163-171` 登记的 6 条 30s 锁预算前缀必须在共享 `bootstrap_runtime_hooks()` 中统一注册，确保 `nshm` 路径与 Tauri 路径告警阈值一致。
- **迟滞与线程隔离**：`nshm` 导出函数内严禁使用 `block_on` 阻塞 QuickJS 宿主线程；`add_fund_by_code` / `add_instrument_by_code` / `sync_instrument_info` / `sync_exchange_rates` / `sync_now` 必须维持锁外异步联网、分段取锁。
- **延迟写后读例外保持现状**：IPC 命令侧保持 2 个例外（`dashboard_overview`、`audit_balance_cache`）；外部 `api_server` 侧另有 2 处 `read_entry_on_write` 调用（`api_server/handlers/accounts.rs:248` 余额缓存体检镜像、`api_server/handlers/transactions.rs:137` `batch` 的 `dry_run`）。
- **退出冲刷**：宿主退出时须调用 `flush_pending_write_round`（3s 超时）与 `exit_fallback`，避免未冲刷同步轮次或退出兜底备份丢失。

### 6.3 本地 HTTP API 威胁模型（ADR-0147）

- **威胁边界收紧（正向收益）**：原 ADR-0147 的启动期 256 位随机令牌、常量时间比较、Host 白名单（`127.0.0.1` / `localhost`）与拒绝任意 `Origin` 头全部维持不变；由于 `apps/nsh-ui/` 完全不再调用 `api_server` 且不申请回环 `capabilities.network`，**彻底消除将外部 AI 通道耦合进桌面 UI 内部协议的风险**。
- **须补充的文档/守门同步点**（待 #2648 落地时随 ADR-0155 生效同步更新 ADR-0147 §4）：
  1. 将 ADR-0147 §4「范围：Tauri IPC、端口与基础路径不在本决策范围」扩展注明 **`nshm` 进程内通道同样不在 HTTP API 鉴权范围**。
  2. 新增 `apps/nsh-ui/` 源码与 `nsh.json` 静态守门：禁止出现 `127.0.0.1:9527` / `localhost:9527` / `api_server` 请求与回环 `capabilities.network` 授权（允许 AI 提示词页仅作只读展示文案/状态）。
  3. 确保 `api_server` 启动顺序不变：`generate_api_token()` 必须先于 `start_http_server()` 完成；鉴权中间件仍在 `startup_gate_middleware`（锁定门/启动失败门）**外层**。

---

## 7. 验收核对记录（`rg` 实测）

- 命令总数核对：
  - `rg -c '^#\[tauri::command\]$' src-tauri/src/commands/ | awk -F: '{s+=$2} END {print "TOTAL=" s}'` → **`TOTAL=188`**（33 个文件，排除 `mod.rs`）
  - `rg -n '#\[tauri::command\(' src-tauri/` → **无命中**（无带参注解变体）
  - 注：`rg -n '#\[tauri::command' src-tauri/src/` 命中 189 行，多出的 1 行为 `src-tauri/src/signals_cross_check.rs:188` 的守门扫描锚点字符串。
- Crate 运行时 `tauri` 依赖核对（`tomllib` 解析 `Cargo.toml`）：
  - `[dependencies]` 含 `tauri`（**4 个**）：`ledger-infra`, `ledger-backup`, `ledger-market-sync`, `ledger-sync-engine`
  - 仅 `[dev-dependencies]` 含 `tauri-app`（20 个）：上述 4 个及其余 16 个域 crate（`ledger-sync-protocol` 完全无 Tauri 依赖）
- 非测试 `tauri::` 命中文件（9 个）：
  - `ledger-infra`: `src/events.rs`, `src/db/runtime.rs`
  - `ledger-backup`: `src/auto.rs`
  - `ledger-market-sync`: `src/progress.rs`, `src/lane.rs`, `src/history.rs`, `src/daily_refresh.rs`, `src/fx_daily.rs`
  - `ledger-sync-engine`: `src/trigger/scheduler.rs`
- `api_server` 规模核对：
  - `rg -c '\.route\(' src-tauri/src/api_server/router.rs` → **51** 条路由登记（含动态循环注册的模块契约与知识端点）
  - `src-tauri/src/api_server/modules.rs` → **14** 个能力域模块 slug
- 现有 `api_server` 前端引用（仅状态展示，无 HTTP 请求）：
  - `src/views/AiPromptView.vue:11` (`DEFAULT_API_ADDRESS = "127.0.0.1:9527"`)
  - `packages/api/src/settings.ts:21` (`invoke("get_api_server_status")`)
