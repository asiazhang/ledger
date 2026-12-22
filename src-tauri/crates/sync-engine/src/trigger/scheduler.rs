use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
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
use super::round_gate::{RoundHandle, RoundStart, begin_round};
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

enum AutoRoundOutcome {
    Ran(SyncRoundReport),
    NotConfigured,
    Skipped,
    LockGiveUp,
}

impl AutoRoundOutcome {
    fn confirms_pending_write(&self) -> bool {
        matches!(self, Self::Ran(_) | Self::NotConfigured)
    }
}

pub fn run_auto_round<S: RoundConn>(
    locks: &S,
    session: &SessionEnvelope,
) -> Result<Option<SyncRoundReport>> {
    match run_auto_round_detailed(locks, session)? {
        AutoRoundOutcome::Ran(report) => Ok(Some(report)),
        AutoRoundOutcome::NotConfigured
        | AutoRoundOutcome::Skipped
        | AutoRoundOutcome::LockGiveUp => Ok(None),
    }
}

fn run_auto_round_detailed<S: RoundConn>(
    locks: &S,
    session: &SessionEnvelope,
) -> Result<AutoRoundOutcome> {
    match run_auto_round_inner(locks, session) {
        Err(error) if is_round_lock_give_up(&error) => Ok(AutoRoundOutcome::LockGiveUp),
        other => other,
    }
}

fn run_auto_round_inner<S: RoundConn>(
    locks: &S,
    session: &SessionEnvelope,
) -> Result<AutoRoundOutcome> {
    let Some(config) = locks.with_connection(ConnSegment::Read, configured_channel)? else {
        return Ok(AutoRoundOutcome::NotConfigured);
    };
    let channel = build_channel(&config)?;
    Ok(
        match run_round_gated(locks, &channel, &session.mode(), InFlightPolicy::Skip)? {
            GatedRound::Ran(report) | GatedRound::Joined(report) => AutoRoundOutcome::Ran(report),
            GatedRound::Skipped => AutoRoundOutcome::Skipped,
        },
    )
}

fn run_configured_round_with_handle<S: RoundConn>(
    locks: &S,
    session: &SessionEnvelope,
    handle: RoundHandle,
) -> Result<AutoRoundOutcome> {
    let config = match locks.with_connection(ConnSegment::Read, configured_channel) {
        Ok(Some(config)) => config,
        Ok(None) => {
            handle.complete(Ok(SyncRoundReport::default()));
            return Ok(AutoRoundOutcome::NotConfigured);
        }
        Err(error) => {
            handle.complete(Err(error.clone()));
            return Err(error);
        }
    };
    let channel = match build_channel(&config) {
        Ok(channel) => channel,
        Err(error) => {
            handle.complete(Err(error.clone()));
            return Err(error);
        }
    };
    let outcome = run_round_and_bookkeep(locks, &channel, &session.mode());
    handle.complete(outcome.clone());
    match outcome {
        Ok(report) => Ok(AutoRoundOutcome::Ran(report)),
        Err(error) => Err(error),
    }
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

pub(crate) struct PendingWriteLatch {
    dirty: AtomicU64,
    flushed: AtomicU64,
}

impl PendingWriteLatch {
    pub(crate) const fn new() -> Self {
        Self {
            dirty: AtomicU64::new(0),
            flushed: AtomicU64::new(0),
        }
    }

    pub(crate) fn mark(&self) {
        self.dirty.fetch_add(1, Ordering::SeqCst);
    }

    pub(crate) fn snapshot(&self) -> u64 {
        self.dirty.load(Ordering::SeqCst)
    }

    pub(crate) fn has_pending(&self) -> bool {
        self.dirty.load(Ordering::SeqCst) > self.flushed.load(Ordering::SeqCst)
    }

    pub(crate) fn confirm_flushed(&self, up_to: u64) {
        self.flushed.fetch_max(up_to, Ordering::SeqCst);
    }
}

static WRITE_PENDING: PendingWriteLatch = PendingWriteLatch::new();

const EXIT_FLUSH_TIMEOUT: Duration = Duration::from_secs(3);

fn mark_write_pending() {
    WRITE_PENDING.mark();
}

pub fn flush_pending_write_round<R: Runtime>(app: &AppHandle<R>) {
    if !WRITE_PENDING.has_pending() {
        return;
    }
    let conn = Arc::clone(&app.state::<DbState>().conn);
    let handle = app.clone();
    let _ = flush_pending_write_round_with(
        AutoRoundConn::new(&conn),
        SessionEnvelope::current(),
        &WRITE_PENDING,
        EXIT_FLUSH_TIMEOUT,
        move |report| {
            emit_for(
                &handle,
                WriteOp::SyncRound,
                WriteEvidence::LedgerApplied(report.applied > 0),
            );
        },
    );
}

pub(crate) fn flush_pending_write_round_with<S, F>(
    locks: S,
    session: SessionEnvelope,
    latch: &'static PendingWriteLatch,
    timeout: Duration,
    mut on_report: F,
) -> bool
where
    S: RoundConn + Send + 'static,
    F: FnMut(&SyncRoundReport) + Send + 'static,
{
    if !latch.has_pending() {
        return true;
    }
    let cancelled = Arc::new(AtomicBool::new(false));
    let worker_cancelled = Arc::clone(&cancelled);
    let (done_tx, done_rx) = std::sync::mpsc::channel::<bool>();
    std::thread::spawn(move || {
        let drained =
            drain_pending_write_rounds(&locks, &session, latch, &worker_cancelled, &mut on_report);
        let _ = done_tx.send(drained);
    });
    match done_rx.recv_timeout(timeout) {
        Ok(drained) => drained,
        Err(_) => {
            cancelled.store(true, Ordering::SeqCst);
            tracing::warn!("退出冲刷同步轮次超时，放行退出（下次启动轮询补跑）");
            false
        }
    }
}

fn drain_pending_write_rounds<S, F>(
    locks: &S,
    session: &SessionEnvelope,
    latch: &PendingWriteLatch,
    cancelled: &AtomicBool,
    on_report: &mut F,
) -> bool
where
    S: RoundConn,
    F: FnMut(&SyncRoundReport),
{
    loop {
        if cancelled.load(Ordering::SeqCst) {
            return false;
        }
        if !latch.has_pending() {
            return true;
        }
        match begin_round(locks.round_key()) {
            RoundStart::Began(handle) => {
                let snapshot = latch.snapshot();
                match run_configured_round_with_handle(locks, session, handle) {
                    Ok(AutoRoundOutcome::Ran(report)) => {
                        if cancelled.load(Ordering::SeqCst) {
                            return false;
                        }
                        latch.confirm_flushed(snapshot);
                        tracing::debug!(
                            applied = report.applied,
                            parked = report.parked,
                            "同步轮次完成"
                        );
                        on_report(&report);
                    }
                    Ok(AutoRoundOutcome::NotConfigured) => {
                        if cancelled.load(Ordering::SeqCst) {
                            return false;
                        }
                        latch.confirm_flushed(snapshot);
                        return true;
                    }
                    Ok(AutoRoundOutcome::Skipped | AutoRoundOutcome::LockGiveUp) => {
                        return false;
                    }
                    Err(error) if is_round_lock_give_up(&error) => {
                        return false;
                    }
                    Err(error) => {
                        tracing::warn!(error = %error, "同步轮次失败（静默，等下一轮）");
                        return false;
                    }
                }
            }
            RoundStart::InFlight(slot) => {
                let _ = slot.wait();
            }
        }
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
            let snapshot = WRITE_PENDING.snapshot();
            if run_auto_round_with_emit(&handle, &conn, &SessionEnvelope::current())
                .is_some_and(|outcome| outcome.confirms_pending_write())
            {
                WRITE_PENDING.confirm_flushed(snapshot);
            }
        }
    });
}

fn run_auto_round_with_emit<R: Runtime>(
    app: &AppHandle<R>,
    conn: &Arc<Mutex<Connection>>,
    session: &SessionEnvelope,
) -> Option<AutoRoundOutcome> {
    let locks = AutoRoundConn::new(conn);
    match run_auto_round_detailed(&locks, session) {
        Ok(AutoRoundOutcome::Ran(report)) => {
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
            Some(AutoRoundOutcome::Ran(report))
        }
        Ok(other) => Some(other),
        Err(e) => {
            tracing::warn!(error = %e, "同步轮次失败（静默，等下一轮）");
            None
        }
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
    fn pending_write_latch_clears_only_confirmed_snapshot() {
        let latch = PendingWriteLatch::new();
        assert!(!latch.has_pending());
        latch.mark();
        let snap1 = latch.snapshot();
        assert!(latch.has_pending());
        latch.mark();
        latch.confirm_flushed(snap1);
        assert!(latch.has_pending());
        let snap2 = latch.snapshot();
        latch.confirm_flushed(snap2);
        assert!(!latch.has_pending());
    }
}
