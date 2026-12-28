use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use ledger_infra::events::SignalEmitter;

use super::channels::SyncFetchChannels;
use super::channels::do_incremental_sync_channels;
use super::lane::{
    LaneContext, LaneId, LaneProgressEmitter, LaneRound, LaneRoundFuture, LaneTimings,
    progress_forwarder, run_background_lane_round, start_daily_lane,
};
use super::model::{SyncInstrumentInfoResult, WriteWitness};
use super::progress::{ProgressEmitter, SyncProgress};
use super::session::FacadeWriteSession;

pub fn start_daily_price_refresh_with(
    ctx: LaneContext,
    channels: Arc<tokio::sync::Mutex<SyncFetchChannels>>,
    progress_emitter: Arc<dyn ProgressEmitter>,
    signal_emitter: Arc<dyn SignalEmitter>,
    timings: LaneTimings,
) {
    static SPAWNED: AtomicBool = AtomicBool::new(false);
    start_daily_lane(ctx, &SPAWNED, timings, move |core| {
        let channels = Arc::clone(&channels);
        let progress_emitter = Arc::clone(&progress_emitter);
        let signal_emitter = Arc::clone(&signal_emitter);
        async move {
            run_daily_refresh_round(core, channels, progress_emitter, signal_emitter).await
        }
    });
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

async fn run_daily_refresh_round(
    ctx: LaneContext,
    channels: Arc<tokio::sync::Mutex<SyncFetchChannels>>,
    progress_emitter: Arc<dyn ProgressEmitter>,
    signal_emitter: Arc<dyn SignalEmitter>,
) {
    let result = run_background_lane_round(
        &ctx,
        LaneId::DailyPriceRefresh,
        &channels,
        &LaneProgressEmitter::Daily(progress_emitter),
        &signal_emitter,
        DailyRefreshRound,
    )
    .await;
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
