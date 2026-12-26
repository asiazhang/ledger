use std::sync::Arc;
use std::sync::atomic::AtomicBool;

#[cfg(feature = "tauri-runtime")]
use tauri::{AppHandle, Manager, Runtime};

#[cfg(feature = "tauri-runtime")]
use ledger_infra::db::DbState;
use ledger_infra::db::DbWriteHandle;
use ledger_infra::db::boot::BootFailureGate;
use ledger_infra::db::encryption::EncryptionGate;
use ledger_infra::error::Result;

use super::fx::{FX_SYNC_GATE, FxSyncChannels, FxSyncReport, sync_fx_rates_guarded};
use super::lane::{LaneTimings, start_daily_lane_with};
use super::session::FacadeWriteSession;

pub struct DailyFxSyncChannelsSlot(pub Arc<tokio::sync::Mutex<FxSyncChannels>>);

#[derive(Clone)]
pub struct DailyFxContext {
    pub write: DbWriteHandle,
    pub gate: EncryptionGate,
    pub boot_gate: BootFailureGate,
    pub channels: Option<Arc<tokio::sync::Mutex<FxSyncChannels>>>,
}

static DAILY_FX_SPAWNED: AtomicBool = AtomicBool::new(false);

pub fn start_daily_fx_sync_ctx(ctx: DailyFxContext, timings: LaneTimings) {
    let gate = ctx.gate.clone();
    let boot_gate = ctx.boot_gate.clone();
    start_daily_lane_with(
        ctx,
        gate,
        boot_gate,
        &DAILY_FX_SPAWNED,
        timings,
        run_daily_fx_sync_round,
    );
}

#[cfg(feature = "tauri-runtime")]
pub fn start_daily_fx_sync<R: Runtime>(app: &AppHandle<R>) {
    start_daily_fx_sync_with(app, LaneTimings::default());
}

#[cfg(feature = "tauri-runtime")]
pub fn start_daily_fx_sync_with<R: Runtime>(app: &AppHandle<R>, timings: LaneTimings) {
    let ctx = DailyFxContext {
        write: app.state::<DbState>().write_handle(),
        gate: EncryptionGate::clone(&app.state::<EncryptionGate>()),
        boot_gate: BootFailureGate::clone(&app.state::<BootFailureGate>()),
        channels: app
            .try_state::<DailyFxSyncChannelsSlot>()
            .map(|slot| slot.0.clone()),
    };
    start_daily_fx_sync_ctx(ctx, timings);
}

async fn run_daily_fx_sync_round(ctx: DailyFxContext) {
    let result = match &ctx.channels {
        Some(shared) => {
            let mut channels = shared.lock().await;
            drive_round(&ctx.write, &mut channels).await
        }
        None => match FxSyncChannels::production() {
            Ok(mut channels) => drive_round(&ctx.write, &mut channels).await,
            Err(error) => Err(error),
        },
    };
    match result {
        Ok(report) if report.persist.points == 0 => {
            tracing::debug!("每日汇率同步完成：零落库点（零痕迹跳过或数据已是最新）");
        }
        Ok(report) => tracing::info!(
            full_backfilled = report.full_backfilled,
            pairs = report.persist.pairs,
            points = report.persist.points,
            earliest = report.persist.earliest.as_deref().unwrap_or("-"),
            manual_protected = report.persist.manual_protected,
            "后台每日汇率同步完成"
        ),
        Err(error) => {
            tracing::warn!(%error, "后台每日汇率同步失败（已有汇率不受影响，静默等下一自然日窗口）")
        }
    }
}

async fn drive_round(write: &DbWriteHandle, channels: &mut FxSyncChannels) -> Result<FxSyncReport> {
    let session = FacadeWriteSession::new(write.clone(), "daily_fx_sync");
    sync_fx_rates_guarded(&FX_SYNC_GATE, &session, channels, &mut |_| {}).await
}
