use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

use rusqlite::Connection;

use crate::channel::{RoundConn, SyncRoundReport, connection_round_key};
use crate::envelope::EnvelopeMode;
use ledger_infra::db::LOCK_HOLD_PROBE_THRESHOLD;
use ledger_infra::db::boot::BootFailureGate;
use ledger_infra::db::encryption::EncryptionGate;
use ledger_infra::db::now_iso;
use ledger_infra::error::{AppError, Result};
use ledger_infra::events::SignalEmitter;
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
    NotConfigured,
    Skipped,
}

enum ChannelSource<'a> {
    Provided(&'a SyncChannel),
    Configured,
}

fn in_flight_defect_error() -> AppError {
    AppError::Invalid("在途等待未获轮次报告（程序缺陷）".to_string())
}

pub fn run_round_once<S: RoundConn>(
    locks: &S,
    channel: &SyncChannel,
    mode: &EnvelopeMode<'_>,
) -> Result<SyncRoundReport> {
    match run_gated_round(
        locks,
        ChannelSource::Provided(channel),
        mode,
        InFlightPolicy::WaitAndReuse,
        None,
        None,
    )? {
        GatedRound::Ran(report) | GatedRound::Joined(report) => Ok(report),
        GatedRound::Skipped | GatedRound::NotConfigured => Err(in_flight_defect_error()),
    }
}

pub fn sync_now_round<S: RoundConn>(locks: &S, mode: &EnvelopeMode<'_>) -> Result<SyncRoundReport> {
    sync_now_round_with_latch(locks, mode, &WRITE_PENDING)
}

pub(crate) fn sync_now_round_with_latch<S: RoundConn>(
    locks: &S,
    mode: &EnvelopeMode<'_>,
    latch: &PendingWriteLatch,
) -> Result<SyncRoundReport> {
    match run_gated_round(
        locks,
        ChannelSource::Configured,
        mode,
        InFlightPolicy::WaitAndReuse,
        Some(latch),
        None,
    )? {
        GatedRound::Ran(report) | GatedRound::Joined(report) => Ok(report),
        GatedRound::NotConfigured => Err(not_configured_error()),
        GatedRound::Skipped => Err(in_flight_defect_error()),
    }
}

enum AutoRoundOutcome {
    Ran(SyncRoundReport),
    NotConfigured,
    Skipped,
    LockGiveUp,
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
    let mode = session.mode();
    Ok(
        match run_gated_round(
            locks,
            ChannelSource::Configured,
            &mode,
            InFlightPolicy::Skip,
            Some(&WRITE_PENDING),
            None,
        )? {
            GatedRound::Ran(report) => AutoRoundOutcome::Ran(report),
            GatedRound::NotConfigured => AutoRoundOutcome::NotConfigured,
            GatedRound::Skipped | GatedRound::Joined(_) => AutoRoundOutcome::Skipped,
        },
    )
}

fn run_gated_round<S: RoundConn>(
    locks: &S,
    source: ChannelSource<'_>,
    mode: &EnvelopeMode<'_>,
    policy: InFlightPolicy,
    latch: Option<&PendingWriteLatch>,
    cancelled: Option<&AtomicBool>,
) -> Result<GatedRound> {
    match begin_round(locks.round_key()) {
        RoundStart::Began(handle) => {
            let snapshot = latch.map(|latch| latch.snapshot());
            let outcome = execute_gated_round(locks, source, mode, handle)?;
            let confirms = matches!(
                outcome,
                AutoRoundOutcome::Ran(_) | AutoRoundOutcome::NotConfigured
            );
            let is_cancelled = cancelled
                .map(|cancelled| cancelled.load(Ordering::SeqCst))
                .unwrap_or(false);
            if confirms
                && !is_cancelled
                && let (Some(latch), Some(snapshot)) = (latch, snapshot)
            {
                latch.confirm_flushed(snapshot);
            }
            Ok(match outcome {
                AutoRoundOutcome::Ran(report) => GatedRound::Ran(report),
                AutoRoundOutcome::NotConfigured => GatedRound::NotConfigured,
                AutoRoundOutcome::Skipped | AutoRoundOutcome::LockGiveUp => GatedRound::Skipped,
            })
        }
        RoundStart::InFlight(slot) => match policy {
            InFlightPolicy::WaitAndReuse => Ok(GatedRound::Joined(slot.wait()?)),
            InFlightPolicy::Skip => Ok(GatedRound::Skipped),
        },
    }
}

fn execute_gated_round<S: RoundConn>(
    locks: &S,
    source: ChannelSource<'_>,
    mode: &EnvelopeMode<'_>,
    handle: RoundHandle,
) -> Result<AutoRoundOutcome> {
    let provided = match source {
        ChannelSource::Provided(channel) => Some(channel),
        ChannelSource::Configured => None,
    };
    let owned: Option<SyncChannel> = if provided.is_some() {
        None
    } else {
        let config = match locks.with_connection(configured_channel) {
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
        match build_channel(&config) {
            Ok(channel) => Some(channel),
            Err(error) => {
                handle.complete(Err(error.clone()));
                return Err(error);
            }
        }
    };
    let channel: &SyncChannel = match (provided, &owned) {
        (Some(channel), _) => channel,
        (None, Some(channel)) => channel,
        (None, None) => {
            let error = in_flight_defect_error();
            handle.complete(Err(error.clone()));
            return Err(error);
        }
    };
    let outcome = run_round_and_bookkeep(locks, channel, mode);
    handle.complete(outcome.clone());
    match outcome {
        Ok(report) => Ok(AutoRoundOutcome::Ran(report)),
        Err(error) => Err(error),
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

fn current_background_session() -> SessionEnvelope {
    match super::passphrase::current_sync_passphrase() {
        Some(passphrase) => SessionEnvelope::Encrypted(passphrase),
        None => SessionEnvelope::Plaintext,
    }
}

fn run_round_and_bookkeep<S: RoundConn>(
    locks: &S,
    channel: &SyncChannel,
    mode: &EnvelopeMode<'_>,
) -> Result<SyncRoundReport> {
    let enabled = locks.with_connection(ledger_sync_protocol::device::is_enabled)?;
    if !enabled {
        return Ok(SyncRoundReport::default());
    }
    let EnvelopeMode::Encrypted { passphrase } = mode else {
        return Err(AppError::coded(
            "sync-channel.passphrase-required",
            "请设置或输入同步口令后再同步",
        ));
    };
    let row_report = match channel.run_row_round_segmented(
        locks,
        passphrase,
        &crate::envelope::EnvelopeParams::default(),
    ) {
        Ok(report) => report,
        Err(error) => {
            let code = error.code().map(str::to_string);
            if let Err(bookkeep) =
                locks.with_connection(|conn| record_sync_failure(conn, code.as_deref()))
            {
                tracing::warn!(error = %bookkeep, "同步失败状态落库失败（忽略）");
            }
            return Err(error);
        }
    };
    locks.with_connection(record_sync_success)?;
    Ok(SyncRoundReport {
        uploaded_segments: row_report.uploaded_segments,
        uploaded_ops: row_report.uploaded_records,
        downloaded_segments: row_report.downloaded_segments,
        applied: row_report.applied + row_report.deleted,
        skipped: row_report.skipped,
        plaintext_mode: false,
        ..SyncRoundReport::default()
    })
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
    fn with_connection<R, F>(&self, use_connection: F) -> Result<R>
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

#[derive(Clone)]
pub struct SyncTriggerContext {
    pub conn: Arc<Mutex<Connection>>,
    pub encryption_gate: EncryptionGate,
    pub boot_failure_gate: BootFailureGate,
    pub emitter: Arc<dyn SignalEmitter>,
}

pub fn sync_on_start_with(ctx: SyncTriggerContext) {
    std::thread::spawn(move || {
        let session = current_background_session();
        if matches!(session, SessionEnvelope::Plaintext) {
            return;
        }
        run_auto_round_with_emit(&ctx, &ctx.conn, &session);
    });
}

pub fn start_triggers_with(ctx: SyncTriggerContext) {
    #[cfg(desktop)]
    start_sync_scheduler_with(ctx.clone(), TriggerTimings::default());
    #[cfg(mobile)]
    start_sync_scheduler_with(ctx.clone(), TriggerTimings::default());
    sync_on_start_with(ctx);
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

pub fn flush_pending_write_round_with_ctx(ctx: SyncTriggerContext) {
    if !WRITE_PENDING.has_pending() {
        return;
    }
    let session = current_background_session();
    if matches!(session, SessionEnvelope::Plaintext) {
        return;
    }
    let conn = Arc::clone(&ctx.conn);
    let emitter = ctx.emitter;
    let _ = flush_pending_write_round_with(
        AutoRoundConn::new(&conn),
        session,
        &WRITE_PENDING,
        EXIT_FLUSH_TIMEOUT,
        move |report| {
            emit_for(
                emitter.as_ref(),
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
        let mode = session.mode();
        match run_gated_round(
            locks,
            ChannelSource::Configured,
            &mode,
            InFlightPolicy::WaitAndReuse,
            Some(latch),
            Some(cancelled),
        ) {
            Ok(GatedRound::Ran(report)) => {
                if cancelled.load(Ordering::SeqCst) {
                    return false;
                }
                tracing::debug!(
                    applied = report.applied,
                    parked = report.parked,
                    "同步轮次完成"
                );
                on_report(&report);
            }
            Ok(GatedRound::NotConfigured) => {
                if cancelled.load(Ordering::SeqCst) {
                    return false;
                }
                return true;
            }
            Ok(GatedRound::Joined(_)) => {}
            Ok(GatedRound::Skipped) => {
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

pub fn start_sync_scheduler_with(ctx: SyncTriggerContext, timings: TriggerTimings) {
    static SPAWNED: AtomicBool = AtomicBool::new(false);
    if SPAWNED.swap(true, Ordering::SeqCst) {
        return;
    }
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    if WRITE_SIGNAL.set(tx).is_err() {
        tracing::warn!("同步调度已存在写信号通道，写后触发退化为低频轮询");
    }
    let conn = Arc::clone(&ctx.conn);
    std::thread::spawn(move || {
        loop {
            match rx.recv_timeout(timings.poll_interval) {
                Ok(()) => {
                    drain_write_signals(&rx, timings.write_debounce);
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return,
            }
            if ctx.encryption_gate.is_locked() || ctx.boot_failure_gate.is_failed() {
                continue;
            }
            let session = current_background_session();
            if matches!(session, SessionEnvelope::Plaintext) {
                continue;
            }
            run_auto_round_with_emit(&ctx, &conn, &session);
        }
    });
}

fn run_auto_round_with_emit(
    ctx: &SyncTriggerContext,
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
                ctx.emitter.as_ref(),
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
