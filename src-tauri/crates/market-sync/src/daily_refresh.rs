use std::sync::Arc;
use std::sync::atomic::AtomicBool;

#[cfg(feature = "tauri-runtime")]
use tauri::{AppHandle, Runtime};

use super::channels::SyncFetchChannels;
use super::channels::do_incremental_sync_channels;
#[cfg(feature = "tauri-runtime")]
use super::lane::{LaneChannelsSlot, lane_context_from_app};
use super::lane::{
    LaneContext, LaneId, LaneRound, LaneRoundFuture, LaneTimings, progress_forwarder,
    run_background_lane_round_with, start_daily_lane_with,
};
use super::model::{SyncInstrumentInfoResult, WriteWitness};
use super::progress::SyncProgress;
use super::session::FacadeWriteSession;

pub struct DailyPriceRefreshChannelsSlot(pub Arc<tokio::sync::Mutex<SyncFetchChannels>>);

#[cfg(feature = "tauri-runtime")]
impl LaneChannelsSlot for DailyPriceRefreshChannelsSlot {
    fn shared(&self) -> Arc<tokio::sync::Mutex<SyncFetchChannels>> {
        self.0.clone()
    }
}

static DAILY_REFRESH_SPAWNED: AtomicBool = AtomicBool::new(false);

pub fn start_daily_price_refresh_ctx(ctx: LaneContext, timings: LaneTimings) {
    let gate = ctx.gate.clone();
    let boot_gate = ctx.boot_gate.clone();
    start_daily_lane_with(
        ctx,
        gate,
        boot_gate,
        &DAILY_REFRESH_SPAWNED,
        timings,
        run_daily_refresh_round,
    );
}

#[cfg(feature = "tauri-runtime")]
pub fn start_daily_price_refresh<R: Runtime>(app: &AppHandle<R>) {
    start_daily_price_refresh_with(app, LaneTimings::default());
}

#[cfg(feature = "tauri-runtime")]
pub fn start_daily_price_refresh_with<R: Runtime>(app: &AppHandle<R>, timings: LaneTimings) {
    start_daily_price_refresh_ctx(
        lane_context_from_app::<R, DailyPriceRefreshChannelsSlot>(app),
        timings,
    );
}

struct DailyRefreshRound;

impl LaneRound for DailyRefreshRound {
    type Stats = SyncInstrumentInfoResult;

    fn run<'a>(
        &'a self,
        session: &'a FacadeWriteSession,
        channels: &'a mut SyncFetchChannels,
        progress: &'a mut (dyn FnMut(SyncProgress) + Send),
        witness: &'a mut WriteWitness,
    ) -> LaneRoundFuture<'a, Self::Stats> {
        Box::pin(async move {
            let mut forward = progress_forwarder(progress);
            do_incremental_sync_channels(session, channels, &mut forward, witness).await
        })
    }
}

async fn run_daily_refresh_round(ctx: LaneContext) {
    let result =
        run_background_lane_round_with(&ctx, LaneId::DailyPriceRefresh, DailyRefreshRound).await;
    match result {
        Ok(stats) if stats.written == 0 && stats.renamed == 0 => {
            tracing::debug!("每日现价刷新完成：全部已是最新，零写入");
        }
        Ok(stats) => tracing::info!(
            synced = stats.synced,
            written = stats.written,
            renamed = stats.renamed,
            skipped = stats.skipped,
            "后台每日现价刷新完成"
        ),
        Err(_) => {}
    }
}
