use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use rusqlite::Connection;
use tauri::{AppHandle, Manager, Runtime};

use crate::channel::{
    ChannelOptions, ConnSegment, RoundConn, SyncRoundReport, connection_round_key,
};
use crate::envelope::EnvelopeMode;
use ledger_infra::db::LOCK_HOLD_PROBE_THRESHOLD;
use ledger_infra::db::boot::BootFailureGate;
use ledger_infra::db::encryption::EncryptionGate;
use ledger_infra::db::{DbState, now_iso};
use ledger_infra::error::{AppError, Result};
use ledger_infra::settings::{self, SettingKey};
use ledger_infra::signals::{WriteEvidence, WriteOp, emit_for};

use super::channel::{SyncChannel, build_channel, configured_channel};
use super::round_gate::{RoundStart, begin_round};
use super::session::SessionEnvelope;

const POLL_INTERVAL: Duration = Duration::from_secs(10 * 60);

const WRITE_DEBOUNCE: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TriggerTimings {
    pub poll_interval: Duration,
    pub write_debounce: Duration,
}

impl Default for TriggerTimings {
    fn default() -> Self {
        Self {
            poll_interval: POLL_INTERVAL,
            write_debounce: WRITE_DEBOUNCE,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum InFlightPolicy {
    WaitAndReuse,
    Skip,
}

enum GatedRound {
    Ran(SyncRoundReport),
    Joined(SyncRoundReport),
    Skipped,
}

pub fn run_round_once<S: RoundConn>(
    locks: &S,
    channel: &SyncChannel,
    mode: &EnvelopeMode<'_>,
) -> Result<SyncRoundReport> {
    match run_round_gated(locks, channel, mode, InFlightPolicy::WaitAndReuse) {
        Ok(GatedRound::Ran(report)) | Ok(GatedRound::Joined(report)) => Ok(report),
        Ok(GatedRound::Skipped) => Err(AppError::Invalid(
            "在途等待未获轮次报告（程序缺陷）".to_string(),
        )),
        Err(error) => Err(error),
    }
}

pub fn run_auto_round<S: RoundConn>(
    locks: &S,
    session: &SessionEnvelope,
) -> Result<Option<SyncRoundReport>> {
    match run_auto_round_inner(locks, session) {
        Err(error) if is_round_lock_give_up(&error) => Ok(None),
        other => other,
    }
}

fn run_auto_round_inner<S: RoundConn>(
    locks: &S,
    session: &SessionEnvelope,
) -> Result<Option<SyncRoundReport>> {
    let Some(config) = locks.with_connection(ConnSegment::Read, configured_channel)? else {
        return Ok(None);
    };
    let channel = build_channel(&config)?;
    Ok(
        match run_round_gated(locks, &channel, &session.mode(), InFlightPolicy::Skip)? {
            GatedRound::Ran(report) | GatedRound::Joined(report) => Some(report),
            GatedRound::Skipped => None,
        },
    )
}

fn run_round_gated<S: RoundConn>(
    locks: &S,
    channel: &SyncChannel,
    mode: &EnvelopeMode<'_>,
    policy: InFlightPolicy,
) -> Result<GatedRound> {
    match begin_round(locks.round_key()) {
        RoundStart::Began(handle) => {
            let outcome = run_round_and_bookkeep(locks, channel, mode);
            handle.complete(outcome.clone());
            match outcome {
                Ok(report) => Ok(GatedRound::Ran(report)),
                Err(error) => Err(error),
            }
        }
        RoundStart::InFlight(slot) => match policy {
            InFlightPolicy::WaitAndReuse => Ok(GatedRound::Joined(slot.wait()?)),
            InFlightPolicy::Skip => Ok(GatedRound::Skipped),
        },
    }
}

pub const SYNC_FAILURE_ALERT_THRESHOLD: u32 = 3;

pub fn sync_failure_alerting(consecutive_failures: u32) -> bool {
    consecutive_failures >= SYNC_FAILURE_ALERT_THRESHOLD
}

pub fn record_sync_failure(conn: &Connection, code: Option<&str>) -> Result<()> {
    if code == Some(ROUND_LOCK_GIVE_UP) {
        return Ok(());
    }
    let prev: u32 = settings::get(conn, SettingKey::SyncConsecutiveFailures, 0)?;
    let next = prev.saturating_add(1);
    settings::set(conn, SettingKey::SyncConsecutiveFailures, &next)?;
    settings::set(conn, SettingKey::SyncLastFailureAt, &now_iso())?;
    settings::set(
        conn,
        SettingKey::SyncLastFailureCode,
        &code.map(str::to_string),
    )?;
    if prev < SYNC_FAILURE_ALERT_THRESHOLD && sync_failure_alerting(next) {
        tracing::warn!(
            count = next,
            code = code.unwrap_or_default(),
            "自动同步连续失败达提示阈值，同步状态可查"
        );
    }
    Ok(())
}

pub fn record_sync_success(conn: &Connection) -> Result<()> {
    settings::set(conn, SettingKey::SyncLastSyncAt, &now_iso())?;
    settings::set(conn, SettingKey::SyncConsecutiveFailures, &0u32)?;
    settings::clear(conn, SettingKey::SyncLastFailureAt)?;
    settings::clear(conn, SettingKey::SyncLastFailureCode)?;
    Ok(())
}

fn run_round_and_bookkeep<S: RoundConn>(
    locks: &S,
    channel: &SyncChannel,
    mode: &EnvelopeMode<'_>,
) -> Result<SyncRoundReport> {
    let report = match channel.run_round(locks, mode, &ChannelOptions::default()) {
        Ok(report) => report,
        Err(error) => {
            let code = error.code().map(str::to_string);
            if let Err(bookkeep) = locks.with_connection(ConnSegment::Bookkeep, |conn| {
                record_sync_failure(conn, code.as_deref())
            }) {
                tracing::warn!(error = %bookkeep, "同步失败状态落库失败（忽略）");
            }
            return Err(error);
        }
    };
    locks.with_connection(ConnSegment::Bookkeep, record_sync_success)?;
    Ok(report)
}

fn round_lock_give_up_error() -> AppError {
    AppError::coded(
        ROUND_LOCK_GIVE_UP,
        "连接锁在时限内不可得，放弃本轮同步（下一轮重试）",
    )
}

const ROUND_LOCK_GIVE_UP: &str = "sync-engine.round-lock-give-up";

fn is_round_lock_give_up(error: &AppError) -> bool {
    error.is_code(ROUND_LOCK_GIVE_UP)
}

pub(crate) struct AutoRoundConn {
    conn: Arc<Mutex<Connection>>,
    lock_timeout: Duration,
    probe_threshold: Duration,
}

impl AutoRoundConn {
    pub(crate) fn new(conn: &Arc<Mutex<Connection>>) -> Self {
        Self {
            conn: Arc::clone(conn),
            lock_timeout: ledger_backup::LOCK_TIMEOUT,
            probe_threshold: LOCK_HOLD_PROBE_THRESHOLD,
        }
    }

    #[cfg(test)]
    pub(crate) fn with_lock_timeout(mut self, timeout: Duration) -> Self {
        self.lock_timeout = timeout;
        self
    }

    #[cfg(test)]
    pub(crate) fn with_probe_threshold(mut self, threshold: Duration) -> Self {
        self.probe_threshold = threshold;
        self
    }
}

impl RoundConn for AutoRoundConn {
    fn with_connection<R, F>(&self, _segment: ConnSegment, use_connection: F) -> Result<R>
    where
        F: FnOnce(&Connection) -> Result<R>,
    {
        let hold_started = Instant::now();
        let Some(guard) = ledger_backup::lock_conn_within(&self.conn, self.lock_timeout) else {
            return Err(round_lock_give_up_error());
        };
        let result = use_connection(&guard);
        ledger_infra::db::probe_lock_hold_within(hold_started.elapsed(), self.probe_threshold);
        result
    }

    fn round_key(&self) -> u64 {
        connection_round_key(&self.conn)
    }
}

pub fn sync_on_start<R: Runtime>(app: &AppHandle<R>) {
    let conn = Arc::clone(&app.state::<DbState>().conn);
    let handle = app.clone();
    std::thread::spawn(move || {
        run_auto_round_with_emit(&handle, &conn, &SessionEnvelope::current());
    });
}

pub fn start_triggers<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(desktop)]
    start_sync_scheduler(app);
    #[cfg(mobile)]
    start_sync_scheduler(app);
    sync_on_start(app);
}

pub(crate) fn drain_write_signals(rx: &std::sync::mpsc::Receiver<()>, window: Duration) {
    loop {
        match rx.recv_timeout(window) {
            Ok(()) => continue,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => return,
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return,
        }
    }
}

static WRITE_SIGNAL: std::sync::OnceLock<std::sync::mpsc::Sender<()>> = std::sync::OnceLock::new();

pub fn install_after_write_hook() {
    let installed = ledger_sync_protocol::op::install_after_write_hook(sync_after_write);
    if !installed {
        tracing::debug!("写后钩子已安装，忽略重复登记（先装者优先）");
    }
}

static WRITE_PENDING: AtomicBool = AtomicBool::new(false);

const EXIT_FLUSH_TIMEOUT: Duration = Duration::from_secs(3);

fn mark_write_pending() {
    WRITE_PENDING.store(true, Ordering::SeqCst);
}

fn take_write_pending() -> bool {
    WRITE_PENDING.swap(false, Ordering::SeqCst)
}

pub fn flush_pending_write_round<R: Runtime>(app: &AppHandle<R>) {
    if !take_write_pending() {
        return;
    }
    let conn = Arc::clone(&app.state::<DbState>().conn);
    let handle = app.clone();
    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    std::thread::spawn(move || {
        run_auto_round_with_emit(&handle, &conn, &SessionEnvelope::current());
        let _ = done_tx.send(());
    });
    if done_rx.recv_timeout(EXIT_FLUSH_TIMEOUT).is_err() {
        tracing::warn!("退出冲刷同步轮次超时，放行退出（下次启动轮询补跑）");
    }
}

pub fn sync_after_write() {
    mark_write_pending();
    notify_write_signal(&WRITE_SIGNAL);
}

pub(crate) fn notify_write_signal(slot: &std::sync::OnceLock<std::sync::mpsc::Sender<()>>) {
    if let Some(tx) = slot.get() {
        let _ = tx.send(());
    }
}

pub fn start_sync_scheduler<R: Runtime>(app: &AppHandle<R>) {
    start_sync_scheduler_with(app, TriggerTimings::default());
}

pub fn start_sync_scheduler_with<R: Runtime>(app: &AppHandle<R>, timings: TriggerTimings) {
    static SPAWNED: AtomicBool = AtomicBool::new(false);
    if SPAWNED.swap(true, Ordering::SeqCst) {
        return;
    }
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    if WRITE_SIGNAL.set(tx).is_err() {
        tracing::warn!("同步调度已存在写信号通道，写后触发退化为低频轮询");
    }
    let conn = Arc::clone(&app.state::<DbState>().conn);
    let gate = EncryptionGate::clone(&app.state::<EncryptionGate>());
    let boot_gate = BootFailureGate::clone(&app.state::<BootFailureGate>());
    let handle = app.clone();
    std::thread::spawn(move || {
        loop {
            match rx.recv_timeout(timings.poll_interval) {
                Ok(()) => {
                    drain_write_signals(&rx, timings.write_debounce);
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return,
            }
            if gate.is_locked() || boot_gate.is_failed() {
                continue;
            }
            WRITE_PENDING.store(false, Ordering::SeqCst);
            run_auto_round_with_emit(&handle, &conn, &SessionEnvelope::current());
        }
    });
}

fn run_auto_round_with_emit<R: Runtime>(
    app: &AppHandle<R>,
    conn: &Arc<Mutex<Connection>>,
    session: &SessionEnvelope,
) {
    let locks = AutoRoundConn::new(conn);
    match run_auto_round(&locks, session) {
        Ok(Some(report)) => {
            tracing::debug!(
                applied = report.applied,
                parked = report.parked,
                "同步轮次完成"
            );
            emit_for(
                app,
                WriteOp::SyncRound,
                WriteEvidence::LedgerApplied(report.applied > 0),
            );
        }
        Ok(None) => {}
        Err(e) => tracing::warn!(error = %e, "同步轮次失败（静默，等下一轮）"),
    }
}

pub fn not_configured_error() -> AppError {
    AppError::coded(
        "sync-channel.not-configured",
        "同步通道尚未配置，请先在设置中填写同步通道信息",
    )
}

pub fn book_unavailable_error() -> AppError {
    AppError::coded(
        "sync-channel.book-unavailable",
        "账本注册表不可用，无法确定同步范围",
    )
}

#[cfg(test)]
mod exit_flush_tests {
    use super::*;

    #[test]
    fn pending_write_latch_set_and_taken_once() {
        let _ = take_write_pending();
        assert!(!take_write_pending());
        mark_write_pending();
        assert!(take_write_pending());
        assert!(!take_write_pending());
    }
}
