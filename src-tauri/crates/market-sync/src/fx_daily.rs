use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use ledger_infra::error::Result;

use super::fx::{FX_SYNC_GATE, FxSyncChannels, FxSyncReport, sync_fx_rates_guarded};
use super::lane::{LaneContext, LaneTimings, start_daily_lane};
use super::session::FacadeWriteSession;

pub struct DailyFxSyncChannelsSlot(pub Arc<tokio::sync::Mutex<FxSyncChannels>>);

pub fn start_daily_fx_sync_with(ctx: LaneContext, timings: LaneTimings) {
    static SPAWNED: AtomicBool = AtomicBool::new(false);
    start_daily_lane(ctx, &SPAWNED, timings, run_daily_fx_sync_round);
}

async fn run_daily_fx_sync_round(ctx: LaneContext) {
    let result = match &ctx.fx_channels {
        Some(shared) => {
            let mut channels = shared.lock().await;
            drive_round(&ctx, &mut channels).await
        }
        None => match FxSyncChannels::production() {
            Ok(mut channels) => drive_round(&ctx, &mut channels).await,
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

async fn drive_round(ctx: &LaneContext, channels: &mut FxSyncChannels) -> Result<FxSyncReport> {
    let session = FacadeWriteSession::new(ctx.write_handle.clone(), "daily_fx_sync");
    sync_fx_rates_guarded(&FX_SYNC_GATE, &session, channels, &mut |_| {}).await
}
