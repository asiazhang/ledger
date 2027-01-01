use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock, RwLock};

use rusqlite::Connection;
use serde::Serialize;

use crate::hooks::bootstrap_runtime_hooks;
use crate::logger;
use ledger_backup::BackupRuntimeContext;
use ledger_infra::db::book_registry;
use ledger_infra::db::boot::{
    BOOT_DB_NORMALIZE_FAILED, BOOT_DB_UNREADABLE, BootDisposition, BootFailureGate, BootPlan,
};
use ledger_infra::db::data_location::{self, Boot, DB_FILE_NAME};
use ledger_infra::db::encryption::EncryptionGate;
use ledger_infra::db::{
    DbReadHandle, DbState, DbWriteHandle, READ_POOL_SIZE, install_facade, open_connection_in,
    open_placeholder_read_pool, open_readonly_pool_in, reset_db_file, run_db,
};
use ledger_infra::error::{AppError, Result};
use ledger_infra::events::{EventSink, init_event_sink};
use ledger_market_sync::{
    BackfillProgressEmitter, FxSyncChannels, LaneContext, LaneSpawner, LaneTimings,
    ProgressEmitter, SyncFetchChannels,
};

fn lane_spawner() -> LaneSpawner {
    Arc::new(|task| {
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(task);
        } else {
            std::thread::spawn(move || {
                if let Ok(runtime) = tokio::runtime::Runtime::new() {
                    runtime.block_on(task);
                }
            });
        }
    })
}
use ledger_sync_engine::{SessionEnvelope, SyncTriggerContext};

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub default_data_dir: PathBuf,
    pub log_dir: PathBuf,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BootPhase {
    Ready,
    AwaitUnlock,
    Failed,
}

impl BootPhase {
    pub fn as_str(self) -> &'static str {
        match self {
            BootPhase::Ready => "ready",
            BootPhase::AwaitUnlock => "locked",
            BootPhase::Failed => "failed",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct BootStatus {
    pub phase: &'static str,
    pub error_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_detail: Option<String>,
}

pub struct AppRuntime {
    pub paths: AppPaths,
    pub app_version: String,
    boot: RwLock<Option<Boot>>,
    db: OnceLock<DbState>,
    pub gate: EncryptionGate,
    pub boot_gate: BootFailureGate,
    pub emitter: Arc<dyn EventSink>,
    pub progress: Arc<dyn ProgressEmitter>,
    pub backfill_progress: Arc<dyn BackfillProgressEmitter>,
    pub auto_update_enabled: AtomicBool,
    #[cfg(feature = "api-server")]
    pub session_tokens: crate::api_server::SessionTokenRegistry,
    #[cfg(feature = "api-server")]
    pub write_gate: crate::api_server::WriteGate,
    #[cfg(feature = "api-server")]
    pub api_server_state: crate::api_server::ApiServerState,
}

impl AppRuntime {
    pub fn new(
        paths: AppPaths,
        app_version: impl Into<String>,
        emitter: Arc<dyn EventSink>,
        progress: Arc<dyn ProgressEmitter>,
        backfill_progress: Arc<dyn BackfillProgressEmitter>,
    ) -> Self {
        Self {
            paths,
            app_version: app_version.into(),
            boot: RwLock::new(None),
            db: OnceLock::new(),
            gate: EncryptionGate::new(false),
            boot_gate: BootFailureGate::new(),
            emitter,
            progress,
            backfill_progress,
            auto_update_enabled: AtomicBool::new(true),
            #[cfg(feature = "api-server")]
            session_tokens: crate::api_server::SessionTokenRegistry::new(),
            #[cfg(feature = "api-server")]
            write_gate: crate::api_server::WriteGate::new(),
            #[cfg(feature = "api-server")]
            api_server_state: crate::api_server::ApiServerState::default(),
        }
    }

    pub fn initialize(&self) -> Result<BootPhase> {
        logger::init_in(self.paths.log_dir.clone());
        bootstrap_runtime_hooks();
        init_event_sink(Arc::clone(&self.emitter));
        match self.boot_sequence() {
            Ok(phase) => {
                tracing::info!(phase = phase.as_str(), "启动引导序列完成");
                Ok(phase)
            }
            Err(e) => {
                self.recover_boot_failure(&e)?;
                Ok(BootPhase::Failed)
            }
        }
    }

    pub fn current_boot(&self) -> Option<Boot> {
        self.boot.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn register_boot(&self, boot: Boot) {
        let mut guard = self.boot.write().unwrap_or_else(|e| e.into_inner());
        *guard = Some(boot);
    }

    pub fn default_data_dir(&self) -> &Path {
        &self.paths.default_data_dir
    }

    pub fn effective_db_dir(&self) -> PathBuf {
        let boot = self.current_boot();
        data_location::effective_db_dir(boot.as_ref(), &self.paths.default_data_dir)
    }

    pub fn active_db_path(&self) -> PathBuf {
        let db_dir = match self.current_boot() {
            Some(boot) => boot.db_dir,
            None => self.paths.default_data_dir.clone(),
        };
        db_dir.join(DB_FILE_NAME)
    }

    pub fn active_book_id(&self) -> Option<String> {
        self.current_boot()
            .and_then(|boot| boot.registry)
            .map(|registry| registry.active_id)
    }

    pub fn ensure_unlocked(&self) -> Result<()> {
        if self.gate.is_locked() {
            return Err(crate::gates::encryption_locked_error());
        }
        Ok(())
    }

    pub fn db_state(&self) -> Result<&DbState> {
        self.db
            .get()
            .ok_or_else(|| AppError::Db("数据库状态尚未初始化".to_string()))
    }

    pub fn try_db_state(&self) -> Option<&DbState> {
        self.db.get()
    }

    pub fn write_handle(&self) -> Result<DbWriteHandle> {
        Ok(self.db_state()?.write_handle())
    }

    pub fn read_handle(&self) -> Result<DbReadHandle> {
        Ok(self.db_state()?.read_handle())
    }

    pub fn swap_or_init_db_state(
        &self,
        conn: Connection,
        read_conns: Vec<Connection>,
    ) -> Result<()> {
        if let Some(existing) = self.db.get() {
            return existing.swap_pair(conn, read_conns);
        }
        let state = DbState::from_parts(conn, read_conns)?;
        install_facade(&state.slots())?;
        if self.db.set(state).is_err() {
            return Err(AppError::Db("数据库状态并发初始化冲突".to_string()));
        }
        Ok(())
    }

    pub fn placeholder_db(&self) -> Result<()> {
        let conn = ledger_infra::db::open_in_memory()?;
        let read_conns = open_placeholder_read_pool(READ_POOL_SIZE)?;
        self.swap_or_init_db_state(conn, read_conns)
    }

    pub fn detach_read_conn(&self) {
        if let Some(state) = self.db.get()
            && let Err(e) = state.placeholderize_read_conn()
        {
            tracing::error!(error = %e, "读连接换出失败，重启前读命令将持续报错");
        }
    }

    fn load_sync_secret_for_active_book(&self) {
        let Some(state) = self.db.get() else {
            return;
        };
        let book = self.active_book_id();
        match state.conn.lock() {
            Ok(guard) => ledger_sync_engine::load_sync_secret(&guard, book.as_deref()),
            Err(poisoned) => {
                ledger_sync_engine::load_sync_secret(&poisoned.into_inner(), book.as_deref())
            }
        }
        let _ = ledger_sync_engine::load_sync_passphrase(book.as_deref());
    }

    pub fn boot_sequence(&self) -> Result<BootPhase> {
        let default_dir = self.paths.default_data_dir.clone();
        std::fs::create_dir_all(&default_dir).map_err(|e| AppError::Io(e.to_string()))?;
        let BootPlan { boot, disposition } = ledger_infra::db::boot::plan_boot(&default_dir);
        if let Some(reason) = &boot.fallback_reason {
            tracing::warn!(reason = %reason, "DataLocation 引导发生回退，已改用默认数据目录");
        }
        let db_dir = boot.db_dir.clone();
        self.register_boot(boot);
        let disposition = disposition?;
        match disposition {
            BootDisposition::AwaitUnlock => {
                self.gate.set_locked(true);
                self.placeholder_db()?;
                tracing::info!(db_dir = %db_dir.display(), "检测到密文库，等待解锁");
                Ok(BootPhase::AwaitUnlock)
            }
            BootDisposition::OpenPlaintext | BootDisposition::NormalizePlaintext => {
                if disposition == BootDisposition::NormalizePlaintext {
                    normalize_plaintext_db_file(&db_dir)?;
                }
                let conn = open_connection_in(&db_dir)?;
                let read_conns = open_readonly_pool_in(&db_dir, READ_POOL_SIZE)?;
                self.swap_or_init_db_state(conn, read_conns)?;
                self.gate.set_locked(false);
                self.load_sync_secret_for_active_book();
                self.boot_gate.clear();
                if let Some(state) = self.db.get() {
                    logger::apply_persisted_level_in(state)?;
                }
                tracing::info!(db_dir = %db_dir.display(), "数据库初始化完成");
                Ok(BootPhase::Ready)
            }
            BootDisposition::Unreadable => Err(AppError::coded(
                BOOT_DB_UNREADABLE,
                "数据库文件无法打开（文件可能已损坏）",
            )),
        }
    }

    pub fn recover_boot_failure(&self, error: &AppError) -> Result<()> {
        tracing::error!(error = %error, "数据库初始化失败，登记启动失败状态，交由前端失败恢复屏接管");
        self.boot_gate
            .set_failed_with_detail(error.code(), Some(&error.to_string()));
        self.placeholder_db()
    }

    pub fn try_boot_sequence(&self) -> BootPhase {
        match self.boot_sequence() {
            Ok(phase) => phase,
            Err(e) => {
                if let Err(recover_err) = self.recover_boot_failure(&e) {
                    tracing::error!(error = %recover_err, "占位内存库登记失败，保持启动失败态");
                }
                BootPhase::Failed
            }
        }
    }

    pub fn get_boot_status(&self) -> BootStatus {
        let phase = if self.boot_gate.is_failed() {
            BootPhase::Failed
        } else if self.gate.is_locked() {
            BootPhase::AwaitUnlock
        } else {
            BootPhase::Ready
        };
        BootStatus {
            phase: phase.as_str(),
            error_code: (phase == BootPhase::Failed).then(|| self.boot_gate.failure_code()),
            error_detail: (phase == BootPhase::Failed)
                .then(|| self.boot_gate.failure_detail())
                .flatten(),
        }
    }

    pub fn resume_business_surface(
        &self,
        session: SessionEnvelope,
        conn: Connection,
        read_conns: Vec<Connection>,
    ) -> Result<()> {
        SessionEnvelope::remember(session);
        self.swap_or_init_db_state(conn, read_conns)?;
        self.gate.set_locked(false);
        if let Some(state) = self.db.get() {
            logger::apply_persisted_level_in(state)?;
        }
        self.start_core_background_services();
        Ok(())
    }

    pub fn backup_context(&self) -> Result<BackupRuntimeContext> {
        Ok(BackupRuntimeContext {
            write_handle: self.write_handle()?,
            read_handle: self.read_handle()?,
            encryption_gate: self.gate.clone(),
            boot_failure_gate: self.boot_gate.clone(),
            package_version: self.app_version.clone(),
        })
    }

    pub fn sync_trigger_context(&self) -> Result<SyncTriggerContext> {
        Ok(SyncTriggerContext {
            conn: Arc::clone(&self.db_state()?.conn),
            encryption_gate: self.gate.clone(),
            boot_failure_gate: self.boot_gate.clone(),
            emitter: Arc::clone(&self.emitter) as Arc<dyn ledger_infra::events::SignalEmitter>,
        })
    }

    fn active_book_is_demo(&self) -> bool {
        self.current_boot()
            .and_then(|boot| boot.registry)
            .and_then(|registry| registry.active().map(book_registry::is_demo_book))
            .unwrap_or(false)
    }

    pub fn start_core_background_services(&self) {
        let Ok(state) = self.db_state() else {
            return;
        };
        if !self.active_book_is_demo() {
            ledger_backup::start_scheduler_with(BackupRuntimeContext {
                write_handle: state.write_handle(),
                read_handle: state.read_handle(),
                encryption_gate: self.gate.clone(),
                boot_failure_gate: self.boot_gate.clone(),
                package_version: self.app_version.clone(),
            });
            ledger_sync_engine::start_triggers_with(SyncTriggerContext {
                conn: Arc::clone(&state.conn),
                encryption_gate: self.gate.clone(),
                boot_failure_gate: self.boot_gate.clone(),
                emitter: Arc::clone(&self.emitter) as Arc<dyn ledger_infra::events::SignalEmitter>,
            });
        }
        let lane_ctx = LaneContext {
            write_handle: state.write_handle(),
            encryption_gate: self.gate.clone(),
            boot_failure_gate: self.boot_gate.clone(),
            spawner: lane_spawner(),
        };
        let signal_emitter: Arc<dyn ledger_infra::events::SignalEmitter> =
            Arc::clone(&self.emitter) as Arc<dyn ledger_infra::events::SignalEmitter>;
        match SyncFetchChannels::production_backfill() {
            Ok(channels) => ledger_market_sync::start_history_backfill_with(
                lane_ctx.clone(),
                Arc::new(tokio::sync::Mutex::new(channels)),
                Arc::clone(&self.backfill_progress),
                Arc::clone(&signal_emitter),
                LaneTimings::default(),
            ),
            Err(error) => {
                tracing::warn!(%error, "价格历史后台补全通道构建失败，本通道本次启动跳过")
            }
        }
        match SyncFetchChannels::production_backfill() {
            Ok(channels) => ledger_market_sync::start_daily_price_refresh_with(
                lane_ctx.clone(),
                Arc::new(tokio::sync::Mutex::new(channels)),
                Arc::clone(&self.progress),
                Arc::clone(&signal_emitter),
                LaneTimings::default(),
            ),
            Err(error) => {
                tracing::warn!(%error, "每日现价刷新通道构建失败，本通道本次启动跳过")
            }
        }
        match FxSyncChannels::production() {
            Ok(channels) => ledger_market_sync::start_daily_fx_sync_with(
                lane_ctx,
                Arc::new(tokio::sync::Mutex::new(channels)),
                LaneTimings::default(),
            ),
            Err(error) => tracing::warn!(%error, "每日汇率同步通道构建失败，本通道本次启动跳过"),
        }
    }

    pub fn prepare_exit(&self) {
        if self.active_book_is_demo() {
            return;
        }
        if let Ok(sync_ctx) = self.sync_trigger_context() {
            ledger_sync_engine::flush_pending_write_round_with_ctx(sync_ctx);
        }
        if let Ok(backup_ctx) = self.backup_context() {
            ledger_backup::exit_fallback_with(backup_ctx);
        }
    }

    pub async fn restart(self: &Arc<Self>) -> Result<BootPhase> {
        let rt = Arc::clone(self);
        SessionEnvelope::forget();
        ledger_sync_engine::forget_sync_secret();
        let phase = run_db("restart_app", move || Ok(rt.try_boot_sequence())).await?;
        if phase == BootPhase::Ready {
            self.start_core_background_services();
        }
        Ok(phase)
    }

    pub async fn reset_after_startup_failure(&self) -> Result<String> {
        if !self.boot_gate.is_failed() {
            return Err(AppError::coded(
                "boot.not-failed",
                "应用未处于启动失败状态，无需重置",
            ));
        }
        let db_dir = self.effective_db_dir();
        let bak_path = db_dir.join(DB_FILE_NAME).with_extension("db.bak");
        let (conn, read_conns) = run_db("reset_after_startup_failure", move || {
            let conn = reset_db_file(&db_dir)?;
            let read_conns = open_readonly_pool_in(&db_dir, READ_POOL_SIZE)?;
            Ok((conn, read_conns))
        })
        .await?;
        let reset_book = self.active_book_id();
        let _ = run_db("clear_sync_secret_after_startup_reset", move || {
            ledger_sync_engine::clear_sync_secret(reset_book.as_deref());
            ledger_sync_engine::clear_sync_passphrase(reset_book.as_deref());
            Ok(())
        })
        .await;
        self.resume_business_surface(SessionEnvelope::Plaintext, conn, read_conns)?;
        self.boot_gate.clear();
        Ok(bak_path.to_string_lossy().into_owned())
    }

    pub fn set_auto_update_enabled(&self, enabled: bool) {
        self.auto_update_enabled.store(enabled, Ordering::SeqCst);
    }

    pub fn is_auto_update_enabled(&self) -> bool {
        self.auto_update_enabled.load(Ordering::SeqCst)
    }

    #[cfg(feature = "api-server")]
    pub fn api_state(&self) -> Result<crate::api_server::ApiState> {
        let db = self.db_state()?;
        Ok(crate::api_server::ApiState {
            conn: Arc::clone(&db.conn),
            read_conns: db.read_conns.clone(),
            emitter: Some(Arc::clone(&self.emitter) as Arc<dyn ledger_infra::events::SignalEmitter>),
            fund_fetch: None,
            stock_fetch: None,
            lock_gate: self.gate.clone(),
            boot_gate: self.boot_gate.clone(),
            session_tokens: self.session_tokens.clone(),
            write_gate: self.write_gate.clone(),
        })
    }

    #[cfg(feature = "api-server")]
    pub fn start_api_server<F>(&self, on_status: F)
    where
        F: Fn(crate::api_server::ApiServerStatus) + Send + Sync + 'static,
    {
        let Ok(state) = self.db_state() else {
            return;
        };
        crate::api_server::start_http_server_with(
            Arc::clone(&state.conn),
            state.read_conns.clone(),
            self.gate.clone(),
            self.boot_gate.clone(),
            self.session_tokens.clone(),
            self.write_gate.clone(),
            self.api_server_state.clone(),
            Arc::clone(&self.emitter) as Arc<dyn ledger_infra::events::SignalEmitter>,
            on_status,
        );
    }
}

pub fn normalize_plaintext_db_file(db_dir: &Path) -> Result<()> {
    let db_path = db_dir.join(DB_FILE_NAME);
    ledger_infra::db::encryption::normalize_plaintext_db_file(&db_path).map_err(|e| {
        tracing::error!(error = %e, "外来形态明文库归一化失败，原库保持原样");
        AppError::coded(
            BOOT_DB_NORMALIZE_FAILED,
            "账本库文件形态异常，无法自动修复；请重启应用重试，或从备份文件恢复",
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use ledger_infra::db::migrate::BOOT_SCHEMA_AHEAD;
    use ledger_infra::db::schema_guard::BOOT_SCHEMA_DRIFT;
    use ledger_market_sync::SyncProgress;

    struct NoopSink;

    impl ledger_infra::events::SignalEmitter for NoopSink {
        fn post(&self, _event: &'static str) {}
    }

    impl EventSink for NoopSink {
        fn emit_usize(&self, _event: &'static str, _payload: usize) {}
    }

    impl ProgressEmitter for NoopSink {
        fn emit_progress(&self, _progress: SyncProgress) {}
    }

    impl BackfillProgressEmitter for NoopSink {
        fn emit_backfill_progress(&self, _progress: SyncProgress) {}
    }

    #[test]
    fn boot_status_reports_the_recorded_failure_code() {
        let dir = std::env::temp_dir().join(format!(
            "ledger-boot-status-{}",
            ledger_infra::db::new_uuid()
        ));
        let sink = Arc::new(NoopSink);
        let rt = AppRuntime::new(
            AppPaths {
                default_data_dir: dir.clone(),
                log_dir: dir.join("logs"),
            },
            env!("CARGO_PKG_VERSION"),
            sink.clone(),
            sink.clone(),
            sink,
        );

        let status = rt.get_boot_status();
        assert_eq!(status.phase, "ready");
        assert_eq!(status.error_code, None);
        assert_eq!(status.error_detail, None);

        rt.boot_gate.set_failed(Some(BOOT_SCHEMA_DRIFT));
        let status = rt.get_boot_status();
        assert_eq!(status.phase, "failed");
        assert_eq!(status.error_code.as_deref(), Some("boot.schema-drift"));
        assert_eq!(status.error_detail, None);

        rt.boot_gate
            .set_failed_with_detail(None, Some("database disk image is malformed"));
        let status = rt.get_boot_status();
        assert_eq!(status.phase, "failed");
        assert_eq!(status.error_code.as_deref(), Some("boot.db-unreadable"));
        assert_eq!(
            status.error_detail.as_deref(),
            Some("database disk image is malformed")
        );
    }

    #[test]
    fn schema_ahead_db_fails_open_with_coded_error() {
        struct CleanupDir(PathBuf);
        impl Drop for CleanupDir {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let dir = std::env::temp_dir().join(format!(
            "ledger-schema-ahead-{}",
            ledger_infra::db::new_uuid()
        ));
        let _cleanup = CleanupDir(dir.clone());
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join(DB_FILE_NAME);
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.pragma_update(None, "user_version", 9999).unwrap();
        }
        let err = open_connection_in(&dir).unwrap_err();
        assert_eq!(err.code(), Some(BOOT_SCHEMA_AHEAD));
        let conn = Connection::open(&db_path).unwrap();
        let kept: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(kept, 9999, "超前库 user_version 应原样保留");
    }
}
