use std::sync::Arc;

use tauri::{AppHandle, Emitter, Manager, Runtime};

use ledger_infra::db::DbState;
use ledger_infra::db::boot::BootFailureGate;
use ledger_infra::db::encryption::EncryptionGate;
use ledger_infra::events::{EventSink, SignalEmitter};
use ledger_market_sync::{
    BackfillChannelsSlot, BackfillProgressEmitter, DailyFxSyncChannelsSlot,
    DailyPriceRefreshChannelsSlot, FX_SYNC_PROGRESS, FxProgressEmitter, FxSyncProgress,
    HISTORY_BACKFILL_PROGRESS, INSTRUMENT_SYNC_PROGRESS, LaneContext, LaneTimings, ProgressEmitter,
    SyncProgress,
};

pub fn post_emit_with<R: Runtime>(app: &AppHandle<R>, action: impl FnOnce() + Send + 'static) {
    let _ = app.run_on_main_thread(action);
}

pub struct TauriEmitter<R: Runtime>(pub AppHandle<R>);

impl<R: Runtime> SignalEmitter for TauriEmitter<R> {
    fn post(&self, event: &'static str) {
        let handle = self.0.clone();
        post_emit_with(&self.0, move || {
            let _ = handle.emit(event, ());
        });
    }
}

impl<R: Runtime> EventSink for TauriEmitter<R> {
    fn emit_usize(&self, event: &'static str, payload: usize) {
        let handle = self.0.clone();
        post_emit_with(&self.0, move || {
            let _ = handle.emit(event, payload);
        });
    }
}

pub fn init_event_sink<R: Runtime>(app: &AppHandle<R>) {
    ledger_infra::events::init_event_sink(Arc::new(TauriEmitter(app.clone())));
}

impl<R: Runtime> FxProgressEmitter for TauriEmitter<R> {
    fn emit_fx_progress(&self, progress: FxSyncProgress) {
        let handle = self.0.clone();
        post_emit_with(&self.0, move || {
            let _ = handle.emit(FX_SYNC_PROGRESS, progress);
        });
    }
}

impl<R: Runtime> ProgressEmitter for TauriEmitter<R> {
    fn emit_progress(&self, progress: SyncProgress) {
        let handle = self.0.clone();
        post_emit_with(&self.0, move || {
            let _ = handle.emit(INSTRUMENT_SYNC_PROGRESS, progress);
        });
    }
}

impl<R: Runtime> BackfillProgressEmitter for TauriEmitter<R> {
    fn emit_backfill_progress(&self, progress: SyncProgress) {
        let handle = self.0.clone();
        post_emit_with(&self.0, move || {
            let _ = handle.emit(HISTORY_BACKFILL_PROGRESS, progress);
        });
    }
}

pub fn backup_runtime_context<R: Runtime>(
    app: &AppHandle<R>,
) -> ledger_backup::BackupRuntimeContext {
    ledger_backup::BackupRuntimeContext {
        write_handle: app.state::<DbState>().write_handle(),
        encryption_gate: EncryptionGate::clone(&app.state::<EncryptionGate>()),
        boot_failure_gate: BootFailureGate::clone(&app.state::<BootFailureGate>()),
        package_version: app.package_info().version.to_string(),
    }
}

pub fn start_scheduler<R: Runtime>(app: &AppHandle<R>) {
    ledger_backup::start_scheduler_with(backup_runtime_context(app));
}

pub fn exit_fallback<R: Runtime>(app: &AppHandle<R>) {
    ledger_backup::exit_fallback_with(backup_runtime_context(app));
}

pub fn sync_trigger_context<R: Runtime>(
    app: &AppHandle<R>,
) -> ledger_sync_engine::SyncTriggerContext {
    ledger_sync_engine::SyncTriggerContext {
        conn: Arc::clone(&app.state::<DbState>().conn),
        encryption_gate: EncryptionGate::clone(&app.state::<EncryptionGate>()),
        boot_failure_gate: BootFailureGate::clone(&app.state::<BootFailureGate>()),
        emitter: Arc::new(TauriEmitter(app.clone())),
    }
}

pub fn start_triggers<R: Runtime>(app: &AppHandle<R>) {
    ledger_sync_engine::start_triggers_with(sync_trigger_context(app));
}

pub fn flush_pending_write_round<R: Runtime>(app: &AppHandle<R>) {
    ledger_sync_engine::flush_pending_write_round_with_ctx(sync_trigger_context(app));
}

fn lane_base<R: Runtime>(app: &AppHandle<R>) -> LaneContext {
    LaneContext {
        write_handle: app.state::<DbState>().write_handle(),
        encryption_gate: EncryptionGate::clone(&app.state::<EncryptionGate>()),
        boot_failure_gate: BootFailureGate::clone(&app.state::<BootFailureGate>()),
        channels_slot: None,
        fx_channels: None,
        progress_emitter: Some(Arc::new(TauriEmitter(app.clone()))),
        backfill_emitter: Some(Arc::new(TauriEmitter(app.clone()))),
        signal_emitter: Some(Arc::new(TauriEmitter(app.clone()))),
        spawner: Some(Arc::new(|task| {
            tauri::async_runtime::spawn(task);
        })),
    }
}

pub fn history_lane_context<R: Runtime>(app: &AppHandle<R>) -> LaneContext {
    let mut ctx = lane_base(app);
    if let Some(slot) = app.try_state::<BackfillChannelsSlot>() {
        ctx.channels_slot = Some(Arc::new(BackfillChannelsSlot(slot.0.clone())));
    }
    ctx
}

pub fn daily_lane_context<R: Runtime>(app: &AppHandle<R>) -> LaneContext {
    let mut ctx = lane_base(app);
    if let Some(slot) = app.try_state::<DailyPriceRefreshChannelsSlot>() {
        ctx.channels_slot = Some(Arc::new(DailyPriceRefreshChannelsSlot(slot.0.clone())));
    }
    ctx
}

pub fn fx_lane_context<R: Runtime>(app: &AppHandle<R>) -> LaneContext {
    let mut ctx = lane_base(app);
    if let Some(slot) = app.try_state::<DailyFxSyncChannelsSlot>() {
        ctx.fx_channels = Some(slot.0.clone());
    }
    ctx
}

pub fn start_history_backfill<R: Runtime>(app: &AppHandle<R>) {
    ledger_market_sync::start_history_backfill_with(
        history_lane_context(app),
        LaneTimings::default(),
    );
}

pub fn start_daily_price_refresh<R: Runtime>(app: &AppHandle<R>) {
    ledger_market_sync::start_daily_price_refresh_with(
        daily_lane_context(app),
        LaneTimings::default(),
    );
}

pub fn start_daily_fx_sync<R: Runtime>(app: &AppHandle<R>) {
    ledger_market_sync::start_daily_fx_sync_with(fx_lane_context(app), LaneTimings::default());
}
