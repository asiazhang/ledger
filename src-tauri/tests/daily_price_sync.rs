#![cfg_attr(
    test,
    allow(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::todo,
        clippy::unimplemented,
        clippy::unreachable
    )
)]

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use ledger_app_core::write_entry::{Outcome, SegmentedFailure, write_entry_segmented_async};
use ledger_infra::db;
use ledger_infra::events::{self, SignalEmitter};
use ledger_infra::signals::{WriteEvidence, WriteOp};
use ledger_integration_test_support::{ScratchDir, seed_instrument};
use ledger_market_sync::{
    BulkFetchSurfaces, DailyPriceRefreshChannelsSlot, FacadeWriteSession, LaneContext, LaneSpawner,
    LaneTimings, QuoteItem, SyncFetchChannels, WriteWitness, do_incremental_sync_channels,
    start_daily_price_refresh_with,
};

struct PriceSignalCounter(Arc<Mutex<usize>>);

impl SignalEmitter for PriceSignalCounter {
    fn post(&self, event: &'static str) {
        if event == events::PRICES_CHANGED {
            *self.0.lock().unwrap() += 1;
        }
    }
}

fn test_spawner() -> LaneSpawner {
    Arc::new(|task| {
        std::thread::spawn(move || {
            if let Ok(runtime) = tokio::runtime::Runtime::new() {
                runtime.block_on(task);
            }
        });
    })
}

struct SyncChannelsSlot(Arc<tokio::sync::Mutex<SyncFetchChannels>>);

const POLL_INTERVAL: Duration = Duration::from_millis(300);

fn gated_daily_refresh_channels(
    entered: std::sync::mpsc::Sender<()>,
    release: std::sync::mpsc::Receiver<()>,
    quote_calls: Arc<std::sync::atomic::AtomicUsize>,
) -> DailyPriceRefreshChannelsSlot {
    let channels = SyncFetchChannels {
        fetch_quotes: Box::new(move |_queries| {
            quote_calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            entered.send(()).expect("在途通知应可送达");
            release
                .recv_timeout(Duration::from_secs(10))
                .expect("测试应放行后台抓取");
            Box::pin(async move {
                Ok(vec![QuoteItem {
                    code: "600519".into(),
                    name: "贵州茅台".into(),
                    price_cents: Some(130_000),
                    price_date: None,
                }])
            })
        }),
        fetch_kline: Box::new(|_| {
            Box::pin(async {
                unreachable!("现价刷新不发逐只 K 线请求（issue #1377）")
            })
        }),
        fetch_nav_history: Box::new(|_| {
            Box::pin(async {
                unreachable!("测试现场无基金标的，净值通道不应被触达")
            })
        }),
        fetch_fund_name: Box::new(|_| {
            Box::pin(async {
                unreachable!("测试现场无基金标的，名称通道不应被触达")
            })
        }),
        confirm_money_fund_form: Box::new(|_| Box::pin(async { Ok(false) })),
        bulk: BulkFetchSurfaces::absent(),
    };
    DailyPriceRefreshChannelsSlot(Arc::new(tokio::sync::Mutex::new(channels)))
}

fn frontend_sync_channels() -> SyncChannelsSlot {
    let channels = SyncFetchChannels {
        fetch_quotes: Box::new(|_| {
            Box::pin(async move {
                Ok(vec![QuoteItem {
                    code: "600519".into(),
                    name: "贵州茅台".into(),
                    price_cents: Some(130_280),
                    price_date: None,
                }])
            })
        }),
        fetch_kline: Box::new(|_| {
            Box::pin(async {
                unreachable!("现价刷新不发逐只 K 线请求（issue #1377）")
            })
        }),
        fetch_nav_history: Box::new(|_| {
            Box::pin(async {
                unreachable!("测试现场无基金标的，净值通道不应被触达")
            })
        }),
        fetch_fund_name: Box::new(|_| {
            Box::pin(async {
                unreachable!("测试现场无基金标的，名称通道不应被触达")
            })
        }),
        confirm_money_fund_form: Box::new(|_| Box::pin(async { Ok(false) })),
        bulk: BulkFetchSurfaces::absent(),
    };
    SyncChannelsSlot(Arc::new(tokio::sync::Mutex::new(channels)))
}

#[test]
fn startup_wiring_refreshes_prices_and_frontend_sync_stays_unblocked() {
    ledger_backup::install_after_commit_hook();
    ledger_app_core::hooks::install_transaction_wiring();

    let dir = ScratchDir::new("daily-price-refresh-it");
    let db = db::open_db_in(&dir).unwrap();
    let conn = db.conn.clone();
    {
        let guard = conn.lock().unwrap();
        seed_instrument(&guard, "inst-1", "600519", "贵州茅台", "CNY", "sh");
    }

    let (entered_tx, entered_rx) = std::sync::mpsc::channel();
    let (release_tx, release_rx) = std::sync::mpsc::channel();
    let quote_calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let daily_slot = gated_daily_refresh_channels(entered_tx, release_rx, quote_calls.clone());
    let frontend_slot = frontend_sync_channels();

    let price_signals: Arc<Mutex<usize>> = Arc::new(Mutex::new(0));
    let signal_emitter = Arc::new(PriceSignalCounter(price_signals.clone()));

    start_daily_price_refresh_with(
        LaneContext {
            write_handle: db.write_handle(),
            encryption_gate: ledger_infra::db::encryption::EncryptionGate::new(false),
            boot_failure_gate: ledger_infra::db::boot::BootFailureGate::new(),
            channels_slot: Some(Arc::new(daily_slot)),
            fx_channels: None,
            progress_emitter: None,
            backfill_emitter: None,
            signal_emitter: Some(signal_emitter.clone()),
            spawner: Some(test_spawner()),
        },
        LaneTimings {
            startup_delay: Duration::from_millis(100),
            window_poll: POLL_INTERVAL,
        },
    );

    entered_rx
        .recv_timeout(Duration::from_secs(10))
        .expect("每日现价刷新应到达批量报价抓取点");

    {
        let write = db.write_handle();
        let session_write = write.clone();
        let channels = frontend_slot.0.clone();
        let emitter = signal_emitter.clone();
        let result = ledger_integration_test_support::block_on(write_entry_segmented_async(
            "sync_instrument_info",
            write,
            Some(emitter.as_ref()),
            WriteOp::SyncInstrumentInfo,
            async move {
                let session = FacadeWriteSession::new(session_write, "sync_instrument_info");
                let mut progress = |_| {};
                let mut channels = channels.lock().await;
                let mut witness = WriteWitness::default();
                do_incremental_sync_channels(&session, &mut channels, &mut progress, &mut witness)
                    .await
                    .map(|result| {
                        let evidence = WriteEvidence::PriceWritten(witness.any_written());
                        Outcome::Evidenced(result, evidence)
                    })
                    .map_err(|error| SegmentedFailure {
                        error,
                        evidence: WriteEvidence::PriceWritten(witness.any_written()),
                    })
            },
        ));
        match result {
            Ok(result) => {
                assert_eq!(
                    result.synced, 1,
                    "前台同步照常刷现价（后台在途不拒绝前台动作）"
                );
            }
            Err(err) => panic!("后台在途时前台同步不应被拒绝：{err}"),
        }
    }

    release_tx.send(()).expect("放行应成功");
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let price: Option<i64> = {
            let guard = conn.lock().unwrap();
            guard
                .query_row(
                    "SELECT price_cents FROM market_prices WHERE instrument_id='inst-1'",
                    [],
                    |r| r.get(0),
                )
                .ok()
        };
        if price == Some(130_000) {
            break;
        }
        assert!(
            Instant::now() < deadline,
            "启动接线未在限时内刷出现价（market_prices 未被后台写入覆盖）"
        );
        std::thread::sleep(Duration::from_millis(50));
    }

    let history_rows: i64 = {
        let guard = conn.lock().unwrap();
        guard
            .query_row(
                "SELECT count(*) FROM price_history WHERE instrument_id='inst-1'",
                [],
                |r| r.get(0),
            )
            .unwrap()
    };
    assert_eq!(
        history_rows, 0,
        "现价刷新不落任何历史点（含已有历史序列之外的单点）"
    );

    let signal_deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let delivered = *price_signals.lock().unwrap();
        if delivered >= 2 {
            break;
        }
        assert!(
            Instant::now() < signal_deadline,
            "前台同步与后台每日刷新的实际写入各自发价格失效信号：限时内只到达 {delivered} 次"
        );
        std::thread::sleep(Duration::from_millis(10));
    }

    wait_poll_cycles(2, POLL_INTERVAL, || {
        quote_calls.load(std::sync::atomic::Ordering::SeqCst) == 1
    });
    assert_eq!(
        quote_calls.load(std::sync::atomic::Ordering::SeqCst),
        1,
        "同一自然日窗口内巡检到期不得重跑第二轮"
    );
}

fn wait_poll_cycles(cycles: u32, interval: Duration, still_silent: impl Fn() -> bool) {
    let step = interval / 4;
    let deadline = Instant::now() + interval * cycles;
    while Instant::now() < deadline {
        if !still_silent() {
            return;
        }
        std::thread::sleep(step);
    }
}
