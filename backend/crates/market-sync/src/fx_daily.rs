use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use ledger_infra::error::Result;

use super::fx::{FX_SYNC_GATE, FxSyncChannels, FxSyncReport, sync_fx_rates_guarded};
use super::lane::{LaneContext, LaneTimings, start_daily_lane};
use super::session::FacadeWriteSession;

pub fn start_daily_fx_sync_with(
    ctx: LaneContext,
    fx_channels: Arc<tokio::sync::Mutex<FxSyncChannels>>,
    timings: LaneTimings,
) {
    static SPAWNED: AtomicBool = AtomicBool::new(false);
    start_daily_lane(ctx, &SPAWNED, timings, move |core| {
        let fx_channels = Arc::clone(&fx_channels);
        async move { run_daily_fx_sync_round(core, fx_channels).await }
    });
}

async fn run_daily_fx_sync_round(
    ctx: LaneContext,
    fx_channels: Arc<tokio::sync::Mutex<FxSyncChannels>>,
) {
    let result = {
        let mut channels = fx_channels.lock().await;
        drive_round(&ctx, &mut channels).await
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

async fn drive_round(ctx: &LaneContext, channels: &mut FxSyncChannels) -> Result<FxSyncReport> {
    let session = FacadeWriteSession::new(ctx.write_handle.clone(), "daily_fx_sync");
    sync_fx_rates_guarded(&FX_SYNC_GATE, &session, channels, &mut |_| {}).await
}
