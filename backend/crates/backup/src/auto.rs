use std::collections::HashMap;
use std::path::Path;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, TryLockError};
use std::time::{Duration, Instant};

use chrono::{DateTime, Local, NaiveDate, Offset, TimeZone, Utc};
use rusqlite::Connection;

use ledger_infra::db::boot::BootFailureGate;
use ledger_infra::db::encryption::EncryptionGate;
use ledger_infra::db::{self, DbReadHandle, DbWriteHandle, LockOutcome};
use ledger_infra::error::{self, AppError};
use ledger_infra::settings::{self, SettingKey};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BackupDecision {
    BackupNow,
    Clean,
    AlreadyBackedUpToday,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AutoBackupState {
    pub enabled: bool,
    pub dirty: bool,
    pub last_backup_at: Option<String>,
    pub consecutive_failures: u32,
}

impl Default for AutoBackupState {
    fn default() -> Self {
        Self {
            enabled: true,
            dirty: false,
            last_backup_at: None,
            consecutive_failures: 0,
        }
    }
}

pub fn due_decision<Tz: TimeZone>(
    dirty: bool,
    last_backup_at: Option<DateTime<Utc>>,
    now_local: DateTime<Tz>,
) -> BackupDecision {
    if !dirty {
        return BackupDecision::Clean;
    }
    if backed_up_today(last_backup_at, now_local) {
        BackupDecision::AlreadyBackedUpToday
    } else {
        BackupDecision::BackupNow
    }
}

fn backed_up_today<Tz: TimeZone>(
    last_backup_at: Option<DateTime<Utc>>,
    now_local: DateTime<Tz>,
) -> bool {
    match last_backup_at {
        None => false,
        Some(last) => {
            let offset = now_local.offset().fix();
            last.with_timezone(&offset).date_naive() >= now_local.date_naive()
        }
    }
}

fn anchor_of(state: &AutoBackupState) -> Option<DateTime<Utc>> {
    state.last_backup_at.as_deref().and_then(parse_iso)
}

fn to_local(now: DateTime<Utc>) -> DateTime<Local> {
    now.with_timezone(&Local)
}

pub const FAILURE_ALERT_THRESHOLD: u32 = 3;

pub fn failure_alerting(consecutive_failures: u32) -> bool {
    consecutive_failures >= FAILURE_ALERT_THRESHOLD
}

pub fn get_state(conn: &Connection) -> error::Result<AutoBackupState> {
    let def = AutoBackupState::default();
    Ok(AutoBackupState {
        enabled: settings::get(conn, SettingKey::AutoBackupEnabled, def.enabled)?,
        dirty: settings::get(conn, SettingKey::AutoBackupDirty, def.dirty)?,
        last_backup_at: settings::get(
            conn,
            SettingKey::AutoBackupLastBackupAt,
            def.last_backup_at,
        )?,
        consecutive_failures: settings::get(
            conn,
            SettingKey::AutoBackupConsecutiveFailures,
            def.consecutive_failures,
        )?,
    })
}

pub fn set_state(conn: &Connection, state: &AutoBackupState) -> error::Result<()> {
    settings::set(conn, SettingKey::AutoBackupEnabled, &state.enabled)?;
    settings::set(conn, SettingKey::AutoBackupDirty, &state.dirty)?;
    settings::set(
        conn,
        SettingKey::AutoBackupLastBackupAt,
        &state.last_backup_at,
    )?;
    settings::set(
        conn,
        SettingKey::AutoBackupConsecutiveFailures,
        &state.consecutive_failures,
    )?;
    if state.dirty {
        record_dirty_cache(conn);
    } else {
        clear_dirty_cache(conn);
    }
    shared_coordinator().reset_hints();
    Ok(())
}

static DIRTY_CACHE: OnceLock<Mutex<HashMap<String, u64>>> = OnceLock::new();

fn dirty_cache() -> &'static Mutex<HashMap<String, u64>> {
    DIRTY_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn with_dirty_cache<R>(
    conn: &Connection,
    f: impl FnOnce(&mut HashMap<String, u64>, &str, u64) -> R,
) -> Option<R> {
    let path = conn.path().filter(|p| !p.is_empty())?;
    let epoch = db::db_epoch();
    let mut cache = dirty_cache().lock().unwrap_or_else(|e| e.into_inner());
    cache.retain(|_, cached_epoch| *cached_epoch == epoch);
    Some(f(&mut cache, path, epoch))
}

fn is_dirty_cached(conn: &Connection) -> bool {
    with_dirty_cache(conn, |cache, path, epoch| {
        cache.get(path).copied() == Some(epoch)
    })
    .unwrap_or(false)
}

fn record_dirty_cache(conn: &Connection) {
    with_dirty_cache(conn, |cache, path, epoch| {
        cache.insert(path.to_string(), epoch);
    });
}

fn clear_dirty_cache(conn: &Connection) {
    with_dirty_cache(conn, |cache, path, _| {
        cache.remove(path);
    });
}

fn mark_dirty(conn: &Connection) -> error::Result<()> {
    settings::set(conn, SettingKey::AutoBackupDirty, &true)?;
    record_dirty_cache(conn);
    Ok(())
}

fn mark_dirty_ignoring_failure(conn: &Connection) {
    if is_dirty_cached(conn) {
        return;
    }
    if let Err(e) = mark_dirty(conn) {
        tracing::warn!(error = %e, "写库成功但置脏失败（忽略）");
    }
}

pub fn after_commit_hook(conn: &Connection) {
    mark_dirty_ignoring_failure(conn);
    notify_due_backup();
}

pub fn install_after_commit_hook() {
    db::register_after_commit_hook(after_commit_hook);
}

pub fn occurrence_dirty_hook(conn: &Connection) {
    mark_dirty_ignoring_failure(conn);
    notify_due_backup();
}

pub fn notify_due_backup() {
    shared_coordinator().notify_due();
}

type CatchUpHook = fn(&Connection) -> usize;

static CATCH_UP_HOOKS: OnceLock<Mutex<Vec<CatchUpHook>>> = OnceLock::new();

pub fn register_catch_up_hook(hook: CatchUpHook) {
    let hooks = CATCH_UP_HOOKS.get_or_init(|| Mutex::new(Vec::new()));
    let mut guard = hooks.lock().unwrap_or_else(|e| e.into_inner());
    if !guard.contains(&hook) {
        guard.push(hook);
    }
}

fn run_catch_up_hook(conn: &Connection) -> usize {
    let hooks: Vec<CatchUpHook> = match CATCH_UP_HOOKS.get() {
        Some(hooks) => hooks.lock().unwrap_or_else(|e| e.into_inner()).clone(),
        None => Vec::new(),
    };
    if hooks.is_empty() {
        tracing::error!("追补触发钩子未注册：到期追补本轮被跳过（壳层启动接线缺失）");
        return 0;
    }
    let executed: usize = hooks.iter().map(|hook| hook(conn)).sum();
    if executed > 0 {
        ledger_infra::events::emit_scheduled_catch_up_current(executed);
    }
    executed
}

pub fn mark_clean(conn: &Connection, now: &str) -> error::Result<()> {
    settings::set(conn, SettingKey::AutoBackupDirty, &false)?;
    settings::set(conn, SettingKey::AutoBackupConsecutiveFailures, &0_u32)?;
    settings::set(
        conn,
        SettingKey::AutoBackupLastBackupAt,
        &Some(now.to_string()),
    )?;
    clear_dirty_cache(conn);
    shared_coordinator().reset_backoff();
    Ok(())
}

pub fn reset(conn: &Connection, now: &str) -> error::Result<()> {
    mark_clean(conn, now)
}

pub const AUTO_BACKUP_PREFIX: &str = "ledger-auto-";

const CHECK_INTERVAL_SECS: u64 = 10 * 60;
pub const LOCK_TIMEOUT: Duration = Duration::from_secs(5);
const BACKOFF_BASE: Duration = Duration::from_secs(30);
const BACKOFF_MAX: Duration = Duration::from_secs(30 * 60);

pub(crate) fn failure_backoff(consecutive_failures: u32) -> Duration {
    if consecutive_failures == 0 {
        return Duration::ZERO;
    }
    let shift = consecutive_failures.saturating_sub(1).min(6);
    BACKOFF_BASE.saturating_mul(1_u32 << shift).min(BACKOFF_MAX)
}

pub fn auto_backup_file_name<Tz: TimeZone>(now: DateTime<Tz>, book: Option<&str>) -> String
where
    Tz::Offset: std::fmt::Display,
{
    super::engine::managed_backup_file_name(
        AUTO_BACKUP_PREFIX,
        &now.format("%Y%m%d-%H%M%S").to_string(),
        book,
    )
}

fn parse_iso(s: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(s)
        .ok()
        .map(|t| t.with_timezone(&Utc))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AttemptOutcome {
    Performed { path: String },
    Skipped(SkipReason),
    Failed { reason: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SkipReason {
    Disabled,
    DirMissing,
    NotDue,
    AlreadyBackedUpToday,
    Clean,
    ListNotEmpty,
    BackedOff,
    Busy,
    BookSwitched,
}

fn perform_backup(
    conn: &Connection,
    dir: &str,
    app_version: &str,
    now: DateTime<Utc>,
) -> error::Result<String> {
    let scope = super::engine::BackupScope::of_conn(conn)?;
    let file_name = auto_backup_file_name(
        now.with_timezone(&Local),
        scope.as_ref().map(super::engine::BackupScope::book_tag),
    );
    let target = super::engine::managed_write_target(Path::new(dir), &file_name, conn)?;
    let path =
        super::engine::backup_db_to(conn, &target, app_version, super::engine::BackupKind::Auto)?
            .path;
    mark_clean(conn, &db::iso_at(now))?;
    Ok(path)
}

fn effective_dir(dir: Option<&str>) -> Option<&str> {
    dir.map(str::trim).filter(|d| !d.is_empty())
}

fn failed(reason: AppError) -> AttemptOutcome {
    AttemptOutcome::Failed {
        reason: reason.to_string(),
    }
}

fn gate(conn: &Connection, dir: Option<&str>) -> Result<(AutoBackupState, String), AttemptOutcome> {
    let state = get_state(conn).map_err(failed)?;
    if !state.enabled {
        return Err(AttemptOutcome::Skipped(SkipReason::Disabled));
    }
    let Some(dir) = effective_dir(dir) else {
        return Err(AttemptOutcome::Skipped(SkipReason::DirMissing));
    };
    Ok((state, dir.to_string()))
}

fn record_failure(conn: &Connection) -> Option<u32> {
    let prev: u32 = match settings::get(conn, SettingKey::AutoBackupConsecutiveFailures, 0) {
        Ok(v) => v,
        Err(e) => {
            tracing::warn!(error = %e, "读取连续失败计数失败，本次不累加");
            return None;
        }
    };
    let next = prev.saturating_add(1);
    if let Err(e) = settings::set(conn, SettingKey::AutoBackupConsecutiveFailures, &next) {
        tracing::warn!(error = %e, "写入连续失败计数失败（忽略）");
        return None;
    }
    if prev < FAILURE_ALERT_THRESHOLD && failure_alerting(next) {
        tracing::warn!(count = next, "自动备份连续失败达提示阈值，通知前端呈现");
        notify_threshold_crossing();
    }
    Some(next)
}

fn emit_backups_changed() {
    ledger_infra::events::emit_backups_changed_current();
    #[cfg(test)]
    BACKUPS_CHANGED_EMISSIONS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
}

fn notify_threshold_crossing() {
    emit_backups_changed();
    #[cfg(test)]
    THRESHOLD_ALERT_EMISSIONS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
}

#[cfg(test)]
static THRESHOLD_ALERT_EMISSIONS: std::sync::atomic::AtomicU32 =
    std::sync::atomic::AtomicU32::new(0);

#[cfg(test)]
static BACKUPS_CHANGED_EMISSIONS: std::sync::atomic::AtomicU32 =
    std::sync::atomic::AtomicU32::new(0);

#[cfg(test)]
pub(crate) static TEST_GLOBAL_LOCK: Mutex<()> = Mutex::new(());

fn classify_result(
    conn: &Connection,
    trigger: &str,
    performed: error::Result<String>,
) -> AttemptOutcome {
    match performed {
        Ok(path) => {
            tracing::info!(trigger, path = %path, "自动备份完成");
            emit_backups_changed();
            AttemptOutcome::Performed { path }
        }
        Err(e) => {
            tracing::warn!(trigger, error = %e, "自动备份失败，保留脏标记待下周期重试");
            record_failure(conn);
            AttemptOutcome::Failed {
                reason: e.to_string(),
            }
        }
    }
}

pub fn run_due_backup(
    conn: &Connection,
    dir: Option<&str>,
    app_version: &str,
    now: DateTime<Utc>,
) -> AttemptOutcome {
    let (state, dir) = match gate(conn, dir) {
        Ok(v) => v,
        Err(outcome) => return outcome,
    };
    let last = anchor_of(&state);
    match due_decision(state.dirty, last, to_local(now)) {
        BackupDecision::BackupNow => {}
        BackupDecision::Clean => return AttemptOutcome::Skipped(SkipReason::NotDue),
        BackupDecision::AlreadyBackedUpToday => {
            tracing::debug!(
                trigger = "due",
                "今天已自动备份，日界门静默跳过（先到先触发）"
            );
            return AttemptOutcome::Skipped(SkipReason::AlreadyBackedUpToday);
        }
    }
    classify_result(conn, "due", perform_backup(conn, &dir, app_version, now))
}

pub fn run_exit_backup(
    conn: &Connection,
    dir: Option<&str>,
    app_version: &str,
    now: DateTime<Utc>,
) -> AttemptOutcome {
    let (state, dir) = match gate(conn, dir) {
        Ok(v) => v,
        Err(outcome) => return outcome,
    };
    let last = anchor_of(&state);
    match due_decision(state.dirty, last, to_local(now)) {
        BackupDecision::BackupNow => {}
        BackupDecision::Clean => return AttemptOutcome::Skipped(SkipReason::Clean),
        BackupDecision::AlreadyBackedUpToday => {
            tracing::debug!(trigger = "exit", "今天已自动备份，日界门静默跳过");
            return AttemptOutcome::Skipped(SkipReason::AlreadyBackedUpToday);
        }
    }
    classify_result(conn, "exit", perform_backup(conn, &dir, app_version, now))
}

pub fn run_first_backup(
    conn: &Connection,
    dir: Option<&str>,
    app_version: &str,
    now: DateTime<Utc>,
) -> AttemptOutcome {
    let (state, dir) = match gate(conn, dir) {
        Ok(v) => v,
        Err(outcome) => return outcome,
    };
    let scoped_list = match super::engine::BackupScope::of_conn(conn) {
        Ok(Some(scope)) => super::engine::list_managed_backups(Path::new(&dir), Some(&scope)),
        Ok(None) => Ok(Vec::new()),
        Err(e) => Err(e),
    };
    match scoped_list {
        Ok(list) if !list.is_empty() => {
            return AttemptOutcome::Skipped(SkipReason::ListNotEmpty);
        }
        Ok(_) => {}
        Err(e) => return failed(e),
    }
    let last = anchor_of(&state);
    if backed_up_today(last, to_local(now)) {
        tracing::debug!(trigger = "first", "今天已自动备份，日界门静默跳过首次兜底");
        return AttemptOutcome::Skipped(SkipReason::AlreadyBackedUpToday);
    }
    classify_result(conn, "first", perform_backup(conn, &dir, app_version, now))
}

static SHARED_PREFS: OnceLock<Arc<PrefsState>> = OnceLock::new();

pub fn shared_prefs() -> Arc<PrefsState> {
    SHARED_PREFS
        .get_or_init(|| Arc::new(PrefsState::default()))
        .clone()
}

#[derive(Default)]
pub struct PrefsState {
    pub dir: Arc<Mutex<Option<String>>>,
    first_fallback_claimed: AtomicBool,
}

impl PrefsState {
    fn lock_dir(&self) -> MutexGuard<'_, Option<String>> {
        self.dir.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn set_dir(&self, dir: Option<String>) {
        let changed = {
            let mut guard = self.lock_dir();
            let changed = *guard != dir;
            *guard = dir;
            changed
        };
        if changed {
            let coord = shared_coordinator();
            coord.reset_backoff();
            if self.snapshot_dir().is_some_and(|d| !d.trim().is_empty()) {
                coord.notify_due();
            }
        }
    }

    pub fn snapshot_dir(&self) -> Option<String> {
        self.lock_dir().clone()
    }

    pub fn claim_first_fallback(&self) -> bool {
        !self.first_fallback_claimed.swap(true, Ordering::SeqCst)
    }
}

#[derive(Debug, Clone, Copy)]
struct BackedUpDay {
    epoch: u64,
    date: NaiveDate,
}

#[derive(Debug, Clone, Copy)]
struct BackoffEntry {
    epoch: u64,
    failures: u32,
    retry_at: Instant,
}

#[derive(Debug, Default)]
struct CoordinatorState {
    due_requested: bool,
    backed_up_on: Option<BackedUpDay>,
    backoff: Option<BackoffEntry>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CoordinatorGate {
    Proceed,
    AlreadyBackedUpToday,
    BackedOff,
}

#[derive(Default)]
pub(crate) struct BackupCoordinator {
    state: Mutex<CoordinatorState>,
    wakeup: Condvar,
}

impl BackupCoordinator {
    pub(crate) fn notify_due(&self) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if !state.due_requested {
            state.due_requested = true;
            self.wakeup.notify_one();
        }
    }

    pub(crate) fn wait_for_next(&self, timeout: Duration) -> bool {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if state.due_requested {
            state.due_requested = false;
            return true;
        }
        let (mut state, _) = self
            .wakeup
            .wait_timeout(state, timeout)
            .unwrap_or_else(|e| e.into_inner());
        if state.due_requested {
            state.due_requested = false;
            true
        } else {
            false
        }
    }

    #[cfg(test)]
    pub(crate) fn take_due_request(&self) -> bool {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        std::mem::take(&mut state.due_requested)
    }

    pub(crate) fn check_gate(
        &self,
        epoch: u64,
        today_local: NaiveDate,
        now: Instant,
    ) -> CoordinatorGate {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(day) = state.backed_up_on {
            if day.epoch != epoch {
                state.backed_up_on = None;
            } else if day.date >= today_local {
                return CoordinatorGate::AlreadyBackedUpToday;
            }
        }
        if let Some(entry) = state.backoff {
            if entry.epoch != epoch {
                state.backoff = None;
            } else if now < entry.retry_at {
                return CoordinatorGate::BackedOff;
            }
        }
        CoordinatorGate::Proceed
    }

    pub(crate) fn record_backed_up(&self, epoch: u64, date: NaiveDate) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.backed_up_on = Some(BackedUpDay { epoch, date });
        state.backoff = None;
    }

    pub(crate) fn record_failure(&self, epoch: u64, failures: u32, now: Instant) {
        let delay = failure_backoff(failures);
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.backoff = (delay > Duration::ZERO).then_some(BackoffEntry {
            epoch,
            failures,
            retry_at: now + delay,
        });
    }

    pub(crate) fn escalate_failure(&self, epoch: u64, now: Instant) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let prev = state
            .backoff
            .filter(|entry| entry.epoch == epoch)
            .map_or(0, |entry| entry.failures);
        let next = prev.saturating_add(1);
        let delay = failure_backoff(next);
        state.backoff = (delay > Duration::ZERO).then_some(BackoffEntry {
            epoch,
            failures: next,
            retry_at: now + delay,
        });
    }

    pub(crate) fn reset_backoff(&self) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.backoff = None;
    }

    pub(crate) fn reset_hints(&self) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.backed_up_on = None;
        state.backoff = None;
    }
}

static SHARED_COORDINATOR: OnceLock<Arc<BackupCoordinator>> = OnceLock::new();

pub(crate) fn shared_coordinator() -> Arc<BackupCoordinator> {
    SHARED_COORDINATOR
        .get_or_init(|| Arc::new(BackupCoordinator::default()))
        .clone()
}

pub fn lock_conn_with_timeout(conn: &Arc<Mutex<Connection>>) -> Option<MutexGuard<'_, Connection>> {
    lock_conn_within(conn, LOCK_TIMEOUT)
}

pub fn lock_conn_within(
    conn: &Arc<Mutex<Connection>>,
    timeout: Duration,
) -> Option<MutexGuard<'_, Connection>> {
    let deadline = Instant::now() + timeout;
    loop {
        match conn.try_lock() {
            Ok(guard) => return Some(guard),
            Err(TryLockError::Poisoned(_)) => {
                tracing::warn!("数据库连接锁损坏，跳过本轮自动备份");
                return None;
            }
            Err(TryLockError::WouldBlock) => {
                if Instant::now() >= deadline {
                    tracing::warn!(
                        timeout_ms = timeout.as_millis() as u64,
                        "等待数据库锁超时，跳过本轮自动备份"
                    );
                    return None;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    }
}

static SCHEDULER_SPAWNED: AtomicBool = AtomicBool::new(false);

struct DueBackupMeta {
    db_path: std::path::PathBuf,
    file_name: String,
    fingerprint: String,
    device_id: Option<String>,
    schema_version: i64,
}

enum PrepareStep {
    Skip(SkipReason),
    Failed { reason: String, failures: u32 },
    NeedFileBackup(DueBackupMeta),
    ReadyToPackage(super::engine::PreparedBackup),
}

fn prepare_due_step(
    conn: &Connection,
    dir: &str,
    version: &str,
    now: DateTime<Utc>,
) -> PrepareStep {
    let state = match gate(conn, Some(dir)) {
        Ok((state, _)) => state,
        Err(AttemptOutcome::Skipped(reason)) => return PrepareStep::Skip(reason),
        Err(AttemptOutcome::Failed { reason }) => {
            let failures = record_failure(conn).unwrap_or(1);
            return PrepareStep::Failed { reason, failures };
        }
        Err(AttemptOutcome::Performed { .. }) => return PrepareStep::Skip(SkipReason::NotDue),
    };
    let last = anchor_of(&state);
    match due_decision(state.dirty, last, to_local(now)) {
        BackupDecision::BackupNow => {}
        BackupDecision::Clean => return PrepareStep::Skip(SkipReason::NotDue),
        BackupDecision::AlreadyBackedUpToday => {
            tracing::debug!(
                trigger = "due",
                "今天已自动备份，日界门静默跳过（先到先触发）"
            );
            return PrepareStep::Skip(SkipReason::AlreadyBackedUpToday);
        }
    }
    let meta = (|| -> error::Result<(String, Option<String>, i64, Option<std::path::PathBuf>)> {
        let fingerprint = super::identity::book_fingerprint(conn)?;
        let device_id = super::identity::source_device_id(conn);
        let schema_version = super::engine::schema_version(conn)?;
        let db_path = conn
            .path()
            .filter(|p| !p.is_empty())
            .map(std::path::PathBuf::from);
        Ok((fingerprint, device_id, schema_version, db_path))
    })();
    let (fingerprint, device_id, schema_version, db_path) = match meta {
        Ok(m) => m,
        Err(e) => {
            tracing::warn!(trigger = "due", error = %e, "自动备份准备失败，保留脏标记待退避后重试");
            let failures = record_failure(conn).unwrap_or(1);
            return PrepareStep::Failed {
                reason: e.to_string(),
                failures,
            };
        }
    };
    let file_name = auto_backup_file_name(now.with_timezone(&Local), Some(&fingerprint));
    if let Some(db_path) = db_path {
        return PrepareStep::NeedFileBackup(DueBackupMeta {
            db_path,
            file_name,
            fingerprint,
            device_id,
            schema_version,
        });
    }
    let prepared = (|| -> error::Result<super::engine::PreparedBackup> {
        let target = super::engine::managed_write_target_for_device(
            Path::new(dir),
            &file_name,
            device_id.as_deref(),
        )?;
        let prepared = super::engine::prepared_backup_from_meta(
            &target,
            version,
            super::engine::BackupKind::Auto,
            schema_version,
            fingerprint,
            device_id,
        )?;
        super::engine::vacuum_snapshot_into(conn, &prepared.tmp_db)?;
        Ok(prepared)
    })();
    match prepared {
        Ok(prepared) => PrepareStep::ReadyToPackage(prepared),
        Err(e) => {
            tracing::warn!(trigger = "due", error = %e, "自动备份快照失败，保留脏标记待退避后重试");
            let failures = record_failure(conn).unwrap_or(1);
            PrepareStep::Failed {
                reason: e.to_string(),
                failures,
            }
        }
    }
}

fn finalize_due_failure(
    ctx: &BackupRuntimeContext,
    coordinator: &BackupCoordinator,
    start_epoch: u64,
    err: AppError,
    monotonic_now: Instant,
) -> AttemptOutcome {
    let reason = err.to_string();
    tracing::warn!(trigger = "due", error = %reason, "自动备份失败，保留脏标记待退避后重试");
    let outcome = ctx.write_handle.run_raw_blocking_within(
        "backup.scheduler-round",
        LOCK_TIMEOUT,
        move |conn| {
            if db::db_epoch() != start_epoch {
                return Ok(None);
            }
            Ok(record_failure(conn))
        },
    );
    if let LockOutcome::Ran(Ok(Some(failures))) = outcome {
        coordinator.record_failure(start_epoch, failures, monotonic_now);
    } else {
        coordinator.escalate_failure(start_epoch, monotonic_now);
    }
    AttemptOutcome::Failed { reason }
}

pub(crate) fn run_background_due_round(
    ctx: &BackupRuntimeContext,
    coordinator: &BackupCoordinator,
    dir: Option<&str>,
    now: DateTime<Utc>,
    monotonic_now: Instant,
) -> AttemptOutcome {
    let Some(dir) = effective_dir(dir).map(str::to_string) else {
        return AttemptOutcome::Skipped(SkipReason::DirMissing);
    };
    let start_epoch = db::db_epoch();
    let today_local = to_local(now).date_naive();
    match coordinator.check_gate(start_epoch, today_local, monotonic_now) {
        CoordinatorGate::Proceed => {}
        CoordinatorGate::AlreadyBackedUpToday => {
            return AttemptOutcome::Skipped(SkipReason::AlreadyBackedUpToday);
        }
        CoordinatorGate::BackedOff => {
            return AttemptOutcome::Skipped(SkipReason::BackedOff);
        }
    }

    let version = ctx.package_version.clone();
    let dir_for_prepare = dir.clone();
    let prepare_outcome = ctx.write_handle.run_raw_blocking_within(
        "backup.scheduler-round",
        LOCK_TIMEOUT,
        move |conn| Ok(prepare_due_step(conn, &dir_for_prepare, &version, now)),
    );

    let prepared = match prepare_outcome {
        LockOutcome::Abandoned => return AttemptOutcome::Skipped(SkipReason::Busy),
        LockOutcome::Ran(Err(error)) => {
            tracing::warn!(trigger = "due", error = %error, "自动备份准备作业失败");
            return AttemptOutcome::Failed {
                reason: error.to_string(),
            };
        }
        LockOutcome::Ran(Ok(PrepareStep::Skip(reason))) => {
            if reason == SkipReason::AlreadyBackedUpToday {
                coordinator.record_backed_up(start_epoch, today_local);
            }
            return AttemptOutcome::Skipped(reason);
        }
        LockOutcome::Ran(Ok(PrepareStep::Failed { reason, failures })) => {
            coordinator.record_failure(start_epoch, failures, monotonic_now);
            return AttemptOutcome::Failed { reason };
        }
        LockOutcome::Ran(Ok(PrepareStep::ReadyToPackage(prepared))) => prepared,
        LockOutcome::Ran(Ok(PrepareStep::NeedFileBackup(meta))) => {
            let prepared = (|| -> error::Result<super::engine::PreparedBackup> {
                super::engine::ensure_source_snapshotable_path(&meta.db_path)?;
                let target = super::engine::managed_write_target_for_device(
                    Path::new(&dir),
                    &meta.file_name,
                    meta.device_id.as_deref(),
                )?;
                super::engine::prepared_backup_from_meta(
                    &target,
                    &ctx.package_version,
                    super::engine::BackupKind::Auto,
                    meta.schema_version,
                    meta.fingerprint,
                    meta.device_id,
                )
            })();
            let prepared = match prepared {
                Ok(p) => p,
                Err(err) => {
                    return finalize_due_failure(ctx, coordinator, start_epoch, err, monotonic_now);
                }
            };
            let tmp_db = prepared.tmp_db.clone();
            let snapshot_outcome =
                ctx.read_handle
                    .run_blocking_within("backup.snapshot", LOCK_TIMEOUT, move |conn| {
                        super::engine::vacuum_snapshot_into(conn, &tmp_db)
                    });
            match snapshot_outcome {
                LockOutcome::Abandoned => return AttemptOutcome::Skipped(SkipReason::Busy),
                LockOutcome::Ran(Err(err)) => {
                    return finalize_due_failure(ctx, coordinator, start_epoch, err, monotonic_now);
                }
                LockOutcome::Ran(Ok(())) => prepared,
            }
        }
    };

    if db::db_epoch() != start_epoch {
        return AttemptOutcome::Skipped(SkipReason::BookSwitched);
    }

    let expected_fp = prepared.fingerprint.clone();
    let package_result = super::engine::package_backup(&prepared);
    drop(prepared);

    let backup = match package_result {
        Ok(result) => result,
        Err(err) => {
            return finalize_due_failure(ctx, coordinator, start_epoch, err, monotonic_now);
        }
    };

    let path = backup.path.clone();
    let iso_now = db::iso_at(now);
    let finalize_outcome = ctx.write_handle.run_raw_blocking_within(
        "backup.scheduler-round",
        LOCK_TIMEOUT,
        move |conn| {
            if db::db_epoch() != start_epoch {
                return Ok(false);
            }
            let current_fp = super::identity::book_fingerprint_readonly(conn)?;
            if current_fp.as_deref() != Some(expected_fp.as_str()) {
                return Ok(false);
            }
            mark_clean(conn, &iso_now)?;
            Ok(true)
        },
    );
    match finalize_outcome {
        LockOutcome::Ran(Ok(true)) => {
            coordinator.record_backed_up(start_epoch, today_local);
            tracing::info!(trigger = "due", path = %path, "自动备份完成");
            emit_backups_changed();
            AttemptOutcome::Performed { path }
        }
        LockOutcome::Ran(Ok(false)) => AttemptOutcome::Skipped(SkipReason::BookSwitched),
        LockOutcome::Abandoned => AttemptOutcome::Skipped(SkipReason::Busy),
        LockOutcome::Ran(Err(error)) => {
            tracing::warn!(trigger = "due", error = %error, "自动备份完成后清脏失败");
            AttemptOutcome::Failed {
                reason: error.to_string(),
            }
        }
    }
}

fn log_timed_outcome(trigger: &str, outcome: LockOutcome<()>) {
    match outcome {
        LockOutcome::Abandoned => {
            tracing::warn!(
                trigger,
                timeout_ms = LOCK_TIMEOUT.as_millis() as u64,
                "等待数据库连接超时，跳过本轮"
            );
        }
        LockOutcome::Ran(Ok(())) => {}
        LockOutcome::Ran(Err(error)) => {
            tracing::warn!(trigger, error = %error, "本轮备份作业失败，跳过本轮");
        }
    }
}

#[derive(Clone)]
pub struct BackupRuntimeContext {
    pub write_handle: DbWriteHandle,
    pub read_handle: DbReadHandle,
    pub encryption_gate: EncryptionGate,
    pub boot_failure_gate: BootFailureGate,
    pub package_version: String,
}

pub fn start_scheduler_with(ctx: BackupRuntimeContext) {
    if SCHEDULER_SPAWNED.swap(true, Ordering::SeqCst) {
        return;
    }
    let dir_mirror = Arc::clone(&shared_prefs().dir);
    let coordinator = shared_coordinator();
    let spawn_result = std::thread::Builder::new()
        .name("auto-backup".to_string())
        .spawn(move || {
            let interval = Duration::from_secs(CHECK_INTERVAL_SECS);
            let mut next_periodic = Instant::now() + interval;
            loop {
                let remaining = next_periodic.saturating_duration_since(Instant::now());
                let due_woke = coordinator.wait_for_next(remaining);
                let periodic_due = Instant::now() >= next_periodic;
                if periodic_due {
                    next_periodic = Instant::now() + interval;
                }
                if ctx.encryption_gate.is_locked() || ctx.boot_failure_gate.is_failed() {
                    continue;
                }
                if due_woke || periodic_due {
                    let dir = dir_mirror.lock().unwrap_or_else(|e| e.into_inner()).clone();
                    let _ = run_background_due_round(
                        &ctx,
                        &coordinator,
                        dir.as_deref(),
                        Utc::now(),
                        Instant::now(),
                    );
                }
                if periodic_due {
                    let outcome = ctx.write_handle.run_raw_blocking_within(
                        "backup.scheduler-round",
                        LOCK_TIMEOUT,
                        move |conn| {
                            run_catch_up_hook(conn);
                            Ok(())
                        },
                    );
                    log_timed_outcome("scheduler-round", outcome);
                }
            }
        });
    if let Err(e) = spawn_result {
        SCHEDULER_SPAWNED.store(false, Ordering::SeqCst);
        tracing::error!(error = %e, "自动备份后台线程启动失败");
    }
}

pub fn exit_fallback_with(ctx: BackupRuntimeContext) {
    let conn = ctx.write_handle;
    let dir = shared_prefs().snapshot_dir();
    let version = ctx.package_version;
    let outcome = conn.run_raw_blocking_within("backup.exit-fallback", LOCK_TIMEOUT, move |conn| {
        run_exit_backup(conn, dir.as_deref(), &version, Utc::now());
        Ok(())
    });
    log_timed_outcome("exit-fallback", outcome);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn() -> rusqlite::Connection {
        ledger_test_support::open_bare()
    }

    fn ts(s: &str) -> chrono::DateTime<chrono::Utc> {
        chrono::DateTime::parse_from_rfc3339(s)
            .expect("合法 ISO 时间")
            .with_timezone(&chrono::Utc)
    }

    mod decision_table {
        use super::*;
        use chrono::FixedOffset;

        fn local_at(s: &str) -> DateTime<FixedOffset> {
            DateTime::parse_from_rfc3339(s).expect("合法 ISO 时间")
        }

        #[test]
        fn first_backup_when_never_backed_up() {
            let now = local_at("2026-02-17T10:00:00+08:00");
            assert_eq!(due_decision(true, None, now), BackupDecision::BackupNow);
            assert_eq!(due_decision(false, None, now), BackupDecision::Clean);
        }

        #[test]
        fn clean_means_no_backup() {
            let now = local_at("2026-02-17T10:00:00+08:00");
            assert_eq!(
                due_decision(false, Some(ts("2026-02-15T00:00:00Z")), now),
                BackupDecision::Clean
            );
        }

        #[test]
        fn already_backed_up_today_skips() {
            let now = local_at("2026-02-17T23:45:00+08:00");
            let anchor = ts("2026-02-16T16:15:00Z");
            assert_eq!(
                due_decision(true, Some(anchor), now),
                BackupDecision::AlreadyBackedUpToday
            );
            assert_eq!(
                due_decision(true, Some(now.with_timezone(&Utc)), now),
                BackupDecision::AlreadyBackedUpToday
            );
        }

        #[test]
        fn backed_up_yesterday_is_due_again() {
            let now = local_at("2026-02-18T00:30:00+08:00");
            let anchor = ts("2026-02-17T15:30:00Z");
            assert_eq!(
                due_decision(true, Some(anchor), now),
                BackupDecision::BackupNow
            );
        }

        #[test]
        fn clock_rollback_is_safe_side_skip() {
            let now = local_at("2026-02-17T10:00:00+08:00");
            let anchor = ts("2026-02-18T02:00:00Z");
            assert_eq!(
                due_decision(true, Some(anchor), now),
                BackupDecision::AlreadyBackedUpToday
            );
        }
    }

    #[test]
    fn get_state_defaults_when_keys_missing() {
        let c = conn();
        let state = get_state(&c).expect("读默认状态");
        assert_eq!(state, AutoBackupState::default());
    }

    #[test]
    fn get_state_errors_when_table_missing() {
        let c = ledger_test_support::open_bare();
        c.execute("DROP TABLE app_settings", [])
            .expect("删除 app_settings");
        assert!(get_state(&c).is_err());
    }

    #[test]
    fn set_then_get_roundtrip() {
        let c = conn();
        let want = AutoBackupState {
            enabled: false,
            dirty: true,
            last_backup_at: Some(String::from("2026-02-17T08:00:00Z")),
            consecutive_failures: 5,
        };
        set_state(&c, &want).expect("写状态");
        assert_eq!(get_state(&c).expect("读回状态"), want);
    }

    #[test]
    fn mark_clean_resets_dirty_and_anchors_time() {
        let c = conn();
        mark_dirty(&c).expect("置脏");
        mark_clean(&c, "2026-02-17T09:30:00Z").expect("置洁");
        let state = get_state(&c).expect("读状态");
        assert!(!state.dirty);
        assert_eq!(
            state.last_backup_at,
            Some(String::from("2026-02-17T09:30:00Z"))
        );
    }

    #[test]
    fn failure_alerting_threshold_boundary() {
        for n in [0_u32, 1, 2] {
            assert!(!failure_alerting(n), "{n} 次连续失败不应提示");
        }
        for n in [
            FAILURE_ALERT_THRESHOLD,
            FAILURE_ALERT_THRESHOLD + 1,
            u32::MAX,
        ] {
            assert!(failure_alerting(n), "{n} 次连续失败应提示");
        }
    }

    #[test]
    fn reset_clears_dirty_and_reanchors() {
        let c = conn();
        set_state(
            &c,
            &AutoBackupState {
                enabled: false,
                dirty: true,
                last_backup_at: Some(String::from("2026-02-10T00:00:00Z")),
                consecutive_failures: 2,
            },
        )
        .expect("写脏状态");
        reset(&c, "2026-02-17T10:00:00Z").expect("重置");
        let state = get_state(&c).expect("读状态");
        assert!(!state.dirty);
        assert!(!state.enabled);
        assert_eq!(
            state.consecutive_failures, 0,
            "恢复后失败计数清零（全新起点）"
        );
        assert_eq!(
            state.last_backup_at,
            Some(String::from("2026-02-17T10:00:00Z"))
        );
    }
}

#[cfg(test)]
mod scheduler_tests {
    use super::*;
    use ledger_test_support::ScratchDir;
    use std::fs;

    fn conn() -> rusqlite::Connection {
        ledger_test_support::open_bare()
    }

    fn temp_dir(tag: &str) -> ScratchDir {
        ScratchDir::new(&format!("auto-test-{tag}"))
    }

    fn now_at(s: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(s)
            .expect("合法 ISO 时间")
            .with_timezone(&Utc)
    }

    fn local_utc(y: i32, m: u32, d: u32, hh: u32, mm: u32) -> DateTime<Utc> {
        use chrono::TimeZone;
        Local
            .with_ymd_and_hms(y, m, d, hh, mm, 0)
            .single()
            .expect("无歧义本地时刻")
            .with_timezone(&Utc)
    }

    fn local_noon_days_ago_utc(days_ago: u64) -> DateTime<Utc> {
        use chrono::TimeZone;
        let date = Local::now().date_naive() - chrono::Days::new(days_ago);
        Local
            .from_local_datetime(&date.and_hms_opt(12, 0, 0).unwrap())
            .earliest()
            .expect("本地正午可解析")
            .with_timezone(&Utc)
    }

    #[test]
    fn file_name_uses_local_time_of_injected_instant() {
        let tz = chrono::FixedOffset::east_opt(8 * 3600).expect("固定偏移");
        assert_eq!(
            auto_backup_file_name(now_at("2026-02-17T09:30:00Z").with_timezone(&tz), None),
            "ledger-auto-20260217-173000.db.zip"
        );
        assert_eq!(
            auto_backup_file_name(now_at("2026-02-17T16:30:00Z").with_timezone(&tz), None),
            "ledger-auto-20260218-003000.db.zip"
        );
        assert_eq!(
            auto_backup_file_name(
                now_at("2026-02-17T09:30:00Z").with_timezone(&tz),
                Some("book-a")
            ),
            "ledger-auto-20260217-173000-book-a.db.zip"
        );
    }

    #[test]
    fn due_backup_performs_and_marks_clean() {
        let c = conn();
        let dir = temp_dir("due-perform");
        mark_dirty(&c).expect("置脏");
        let outcome = run_due_backup(
            &c,
            Some(dir.to_str().unwrap()),
            "0.2.0",
            now_at("2026-02-17T12:00:00Z"),
        );
        match &outcome {
            AttemptOutcome::Performed { path } => {
                assert!(Path::new(path).is_file(), "产物文件应存在");
                assert_eq!(
                    Path::new(path).file_name().unwrap().to_str().unwrap(),
                    format!(
                        "ledger-auto-{}.db.zip",
                        now_at("2026-02-17T12:00:00Z")
                            .with_timezone(&Local)
                            .format("%Y%m%d-%H%M%S")
                    )
                );
                assert_eq!(
                    crate::read_backup_kind(Path::new(path)).unwrap(),
                    crate::BackupKind::Auto
                );
            }
            other => panic!("应执行备份，实际 {other:?}"),
        }
        let state = get_state(&c).expect("读状态");
        assert!(!state.dirty, "成功后应清真");
        assert_eq!(
            state.last_backup_at,
            Some(String::from("2026-02-17T12:00:00Z"))
        );
    }

    #[test]
    fn product_lands_in_device_subdir() {
        let c = conn();
        let dir = temp_dir("device-subdir");
        mark_dirty(&c).expect("置脏");
        let device = crate::identity::source_device_id(&c).expect("工厂库可取设备标识");
        let outcome = run_due_backup(
            &c,
            Some(dir.to_str().unwrap()),
            "0.2.0",
            now_at("2026-02-17T12:00:00Z"),
        );
        match &outcome {
            AttemptOutcome::Performed { path } => {
                assert_eq!(
                    Path::new(path).parent().unwrap(),
                    dir.join(&device),
                    "产物应落在设备子目录内"
                );
                assert!(Path::new(path).is_file(), "产物文件应存在");
            }
            other => panic!("应执行备份，实际 {other:?}"),
        }
    }

    #[test]
    fn due_backup_skips_when_already_backed_up_today() {
        let c = conn();
        let dir = temp_dir("due-same-day");
        set_state(
            &c,
            &AutoBackupState {
                enabled: true,
                dirty: true,
                last_backup_at: Some(db::iso_at(local_utc(2026, 2, 17, 8, 0))),
                consecutive_failures: 0,
            },
        )
        .expect("写状态");
        let outcome = run_due_backup(
            &c,
            Some(dir.to_str().unwrap()),
            "0.2.0",
            local_utc(2026, 2, 17, 20, 0),
        );
        assert_eq!(
            outcome,
            AttemptOutcome::Skipped(SkipReason::AlreadyBackedUpToday)
        );
        assert!(
            fs::read_dir(&dir).expect("列目录").next().is_none(),
            "不应产生文件"
        );
        let state = get_state(&c).expect("读状态");
        assert!(state.dirty, "跳过不清脏，次日补上");
        assert_eq!(
            state.last_backup_at,
            Some(db::iso_at(local_utc(2026, 2, 17, 8, 0))),
            "跳过不前移锚点"
        );
    }

    #[test]
    fn due_backup_recovers_next_local_day() {
        let c = conn();
        let dir = temp_dir("due-next-day");
        set_state(
            &c,
            &AutoBackupState {
                enabled: true,
                dirty: true,
                last_backup_at: Some(db::iso_at(local_noon_days_ago_utc(1))),
                consecutive_failures: 0,
            },
        )
        .expect("写状态");
        let now = local_noon_days_ago_utc(0);
        let outcome = run_due_backup(&c, Some(dir.to_str().unwrap()), "0.2.0", now);
        assert!(
            matches!(outcome, AttemptOutcome::Performed { .. }),
            "跨本地日后有变动应恢复备份，实际 {outcome:?}"
        );
        let state = get_state(&c).expect("读状态");
        assert_eq!(
            state.last_backup_at,
            Some(db::iso_at(now)),
            "成功后锚点前移到本次备份时刻"
        );
    }

    #[test]
    fn failure_retry_same_day_succeeds() {
        let c = conn();
        let dir = temp_dir("failure-retry");
        mark_dirty(&c).expect("置脏");
        let missing_root = ScratchDir::new("auto-missing");
        let missing = missing_root.join("nested");
        let first = run_due_backup(&c, Some(missing.to_str().unwrap()), "0.2.0", Utc::now());
        assert!(
            matches!(first, AttemptOutcome::Failed { .. }),
            "实际 {first:?}"
        );
        assert!(get_state(&c).unwrap().dirty, "失败必须保留脏标记");
        let second = run_due_backup(&c, Some(dir.to_str().unwrap()), "0.2.0", Utc::now());
        assert!(
            matches!(second, AttemptOutcome::Performed { .. }),
            "同日重试应可行，实际 {second:?}"
        );
        let state = get_state(&c).expect("读状态");
        assert!(
            !state.dirty && state.last_backup_at.is_some(),
            "重试成功后清真并记锚点"
        );
    }

    #[test]
    fn due_backup_silent_skip_without_dir() {
        let c = conn();
        mark_dirty(&c).expect("置脏");
        for dir in [None, Some(""), Some("   ")] {
            let outcome = run_due_backup(&c, dir, "0.2.0", now_at("2026-02-17T12:00:00Z"));
            assert_eq!(outcome, AttemptOutcome::Skipped(SkipReason::DirMissing));
        }
        let state = get_state(&c).unwrap();
        assert!(
            state.dirty && state.last_backup_at.is_none(),
            "静默跳过不改状态"
        );
    }

    #[test]
    fn disabled_means_skip_everywhere() {
        let c = conn();
        let dir = temp_dir("disabled");
        mark_dirty(&c).expect("置脏");
        settings::set(&c, SettingKey::AutoBackupEnabled, &false).expect("关开关");
        assert_eq!(
            run_due_backup(
                &c,
                Some(dir.to_str().unwrap()),
                "0.2.0",
                now_at("2026-02-17T12:00:00Z")
            ),
            AttemptOutcome::Skipped(SkipReason::Disabled)
        );
        assert_eq!(
            run_exit_backup(
                &c,
                Some(dir.to_str().unwrap()),
                "0.2.0",
                now_at("2026-02-17T12:00:00Z")
            ),
            AttemptOutcome::Skipped(SkipReason::Disabled)
        );
        assert_eq!(
            run_first_backup(
                &c,
                Some(dir.to_str().unwrap()),
                "0.2.0",
                now_at("2026-02-17T12:00:00Z")
            ),
            AttemptOutcome::Skipped(SkipReason::Disabled)
        );
        assert!(fs::read_dir(&dir).expect("列目录").next().is_none());
    }

    #[test]
    fn failure_keeps_dirty() {
        let c = conn();
        let missing_root = ScratchDir::new("auto-missing");
        let missing = missing_root.join("nested");
        mark_dirty(&c).expect("置脏");
        let outcome = run_due_backup(
            &c,
            Some(missing.to_str().unwrap()),
            "0.2.0",
            now_at("2026-02-17T12:00:00Z"),
        );
        assert!(
            matches!(outcome, AttemptOutcome::Failed { .. }),
            "实际 {outcome:?}"
        );
        let state = get_state(&c).unwrap();
        assert!(state.dirty, "失败必须保留脏标记");
        assert_eq!(state.last_backup_at, None);
    }

    #[test]
    fn consecutive_failures_accumulate_to_threshold() {
        let _serial = TEST_GLOBAL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let c = conn();
        let missing_root = ScratchDir::new("auto-fail-count");
        let missing = missing_root.join("nested");
        mark_dirty(&c).expect("置脏");
        for n in 1..=FAILURE_ALERT_THRESHOLD {
            let outcome = run_due_backup(
                &c,
                Some(missing.to_str().unwrap()),
                "0.2.0",
                now_at("2026-02-17T12:00:00Z"),
            );
            assert!(
                matches!(outcome, AttemptOutcome::Failed { .. }),
                "第 {n} 次应失败，实际 {outcome:?}"
            );
            let state = get_state(&c).expect("读状态");
            assert_eq!(state.consecutive_failures, n, "失败一次累加一");
            assert_eq!(
                failure_alerting(state.consecutive_failures),
                n >= FAILURE_ALERT_THRESHOLD,
                "达阈值起为提示态"
            );
            assert!(state.dirty, "计数写入不得清脏或置脏");
            assert_eq!(state.last_backup_at, None, "计数写入不记锚点");
            assert!(state.enabled, "计数写入不动开关");
        }
    }

    #[test]
    fn success_resets_failure_counter() {
        let _serial = TEST_GLOBAL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let c = conn();
        let missing_root = ScratchDir::new("auto-fail-reset");
        let missing = missing_root.join("nested");
        mark_dirty(&c).expect("置脏");
        for _ in 0..FAILURE_ALERT_THRESHOLD {
            run_due_backup(
                &c,
                Some(missing.to_str().unwrap()),
                "0.2.0",
                now_at("2026-02-17T12:00:00Z"),
            );
        }
        assert!(
            failure_alerting(get_state(&c).expect("读状态").consecutive_failures),
            "前置：已达提示态"
        );
        let dir = temp_dir("failure-reset");
        let outcome = run_due_backup(
            &c,
            Some(dir.to_str().unwrap()),
            "0.2.0",
            now_at("2026-02-17T13:00:00Z"),
        );
        assert!(
            matches!(outcome, AttemptOutcome::Performed { .. }),
            "实际 {outcome:?}"
        );
        let state = get_state(&c).expect("读状态");
        assert_eq!(state.consecutive_failures, 0, "成功后计数清零");
        assert!(!failure_alerting(state.consecutive_failures), "提示态解除");
    }

    #[test]
    fn threshold_crossing_emits_notification_once() {
        let _serial = TEST_GLOBAL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let c = conn();
        let missing_root = ScratchDir::new("auto-cross-emit");
        let missing = missing_root.join("nested");
        mark_dirty(&c).expect("置脏");
        THRESHOLD_ALERT_EMISSIONS.store(0, std::sync::atomic::Ordering::Relaxed);
        for n in 1..=(FAILURE_ALERT_THRESHOLD + 1) {
            let outcome = run_due_backup(
                &c,
                Some(missing.to_str().unwrap()),
                "0.2.0",
                now_at("2026-02-17T12:00:00Z"),
            );
            assert!(
                matches!(outcome, AttemptOutcome::Failed { .. }),
                "第 {n} 次应失败，实际 {outcome:?}"
            );
            let expected = u32::from(n >= FAILURE_ALERT_THRESHOLD);
            assert_eq!(
                THRESHOLD_ALERT_EMISSIONS.load(std::sync::atomic::Ordering::Relaxed),
                expected,
                "第 {n} 次失败后应累计通知 {expected} 次（恰跨越时一次，不重复发）"
            );
        }
    }

    static FAKE_CATCH_UP_EXECUTED: std::sync::atomic::AtomicUsize =
        std::sync::atomic::AtomicUsize::new(0);

    fn fake_catch_up_hook(_conn: &Connection) -> usize {
        FAKE_CATCH_UP_EXECUTED.load(std::sync::atomic::Ordering::Relaxed)
    }

    #[test]
    fn catch_up_round_emits_notice_only_when_executed_positive() {
        let _serial = TEST_GLOBAL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let c = conn();
        register_catch_up_hook(fake_catch_up_hook);
        ledger_infra::test_utils::reset_scheduled_catch_up_emissions();

        FAKE_CATCH_UP_EXECUTED.store(3, std::sync::atomic::Ordering::Relaxed);
        assert_eq!(run_catch_up_hook(&c), 3, "钩子回传的已执行期次数应透出");
        assert_eq!(
            ledger_infra::test_utils::scheduled_catch_up_emissions(),
            1,
            "已执行期次大于零应发出知情事件（删除回传接线即红）"
        );
        assert_eq!(
            ledger_infra::test_utils::scheduled_catch_up_last_executed(),
            3,
            "知情事件载荷应为已执行期次数"
        );

        FAKE_CATCH_UP_EXECUTED.store(0, std::sync::atomic::Ordering::Relaxed);
        assert_eq!(run_catch_up_hook(&c), 0);
        assert_eq!(
            ledger_infra::test_utils::scheduled_catch_up_emissions(),
            1,
            "已执行期次为零不应发出知情事件（零噪音）"
        );
    }

    #[test]
    fn exit_backup_performs_when_today_not_backed_up() {
        let c = conn();
        let dir = temp_dir("exit-next-day");
        set_state(
            &c,
            &AutoBackupState {
                enabled: true,
                dirty: true,
                last_backup_at: Some(db::iso_at(local_noon_days_ago_utc(1))),
                consecutive_failures: 0,
            },
        )
        .expect("写状态");
        let outcome = run_exit_backup(&c, Some(dir.to_str().unwrap()), "0.2.0", Utc::now());
        assert!(matches!(outcome, AttemptOutcome::Performed { .. }));
    }

    #[test]
    fn exit_backup_skips_when_clean() {
        let c = conn();
        let dir = temp_dir("exit-clean");
        let outcome = run_exit_backup(
            &c,
            Some(dir.to_str().unwrap()),
            "0.2.0",
            now_at("2026-02-17T12:00:00Z"),
        );
        assert_eq!(outcome, AttemptOutcome::Skipped(SkipReason::Clean));
        assert!(fs::read_dir(&dir).expect("列目录").next().is_none());
    }

    #[test]
    fn first_fallback_only_once_while_list_empty() {
        let c = conn();
        let dir = temp_dir("first-fallback");
        let d = dir.to_str().unwrap();
        let first = run_first_backup(&c, Some(d), "0.2.0", now_at("2026-02-17T08:00:00Z"));
        assert!(
            matches!(first, AttemptOutcome::Performed { .. }),
            "首次应兜底，实际 {first:?}"
        );
        let again = run_first_backup(&c, Some(d), "0.2.0", now_at("2026-02-17T09:00:00Z"));
        assert_eq!(again, AttemptOutcome::Skipped(SkipReason::ListNotEmpty));
    }

    #[test]
    fn first_fallback_counts_manual_backups() {
        let c = conn();
        ledger_infra::settings::set(
            &c,
            ledger_infra::settings::SettingKey::BookFingerprint,
            &"fp-manual-stub".to_string(),
        )
        .expect("预置固化指纹");
        let dir = temp_dir("first-manual");
        fs::write(
            dir.join("ledger-backup-20260101-000000-fp-manual-stub.db.zip"),
            b"stub",
        )
        .expect("造本账手动备份占位");
        let outcome = run_first_backup(
            &c,
            Some(dir.to_str().unwrap()),
            "0.2.0",
            now_at("2026-02-17T08:00:00Z"),
        );
        assert_eq!(outcome, AttemptOutcome::Skipped(SkipReason::ListNotEmpty));
        assert!(
            fs::read_dir(&dir).expect("列目录").count() == 1,
            "不应新增文件"
        );
    }

    fn scheduled_state(c: rusqlite::Connection) -> ledger_infra::db::DbState {
        let conn = Arc::new(Mutex::new(c));
        ledger_infra::db::DbState {
            read_conns: vec![Arc::clone(&conn)],
            conn,
        }
    }

    #[test]
    fn timed_round_gives_up_while_connection_is_busy() {
        let c = conn();
        mark_dirty(&c).expect("置脏");
        let dir = temp_dir("timed-round-busy");
        let state = scheduled_state(c);
        let handle = state.write_handle();
        let hold = state.conn.lock().expect("测试应拿到写槽");
        let (done_tx, done_rx) = std::sync::mpsc::channel();
        std::thread::scope(|scope| {
            let handle = &handle;
            let dir_for_job = dir.to_str().unwrap().to_string();
            scope.spawn(move || {
                let outcome = handle.run_raw_blocking_within(
                    "backup.scheduler-round",
                    Duration::from_millis(50),
                    move |conn| {
                        Ok(run_due_backup(
                            conn,
                            Some(dir_for_job.as_str()),
                            "0.2.0",
                            Utc::now(),
                        ))
                    },
                );
                let _ = done_tx.send(outcome);
            });
            let outcome = done_rx
                .recv_timeout(Duration::from_secs(2))
                .expect("弃权应在时限附近返回：作业体若未被局限时放弃，这里拿不到结果");
            assert!(
                matches!(outcome, LockOutcome::Abandoned),
                "等连接超时本轮应放弃（零执行），实际 {outcome:?}"
            );
        });
        drop(hold);
        assert!(
            get_state(&state.conn.lock().expect("取回写槽"))
                .expect("读状态")
                .dirty,
            "放弃本轮不得复位脏标记（保留给下个周期重试）"
        );
        assert!(
            fs::read_dir(&dir).expect("列目录").next().is_none(),
            "放弃本轮不得产生备份产物"
        );
        let out =
            handle.run_raw_blocking_within("backup.scheduler-round", Duration::from_secs(5), {
                let dir = dir.to_str().unwrap().to_string();
                move |conn| {
                    Ok(run_due_backup(
                        conn,
                        Some(dir.as_str()),
                        "0.2.0",
                        Utc::now(),
                    ))
                }
            });
        match out {
            LockOutcome::Ran(Ok(AttemptOutcome::Performed { path })) => {
                assert!(std::path::Path::new(&path).exists(), "重试应落下产物");
            }
            other => panic!("连接空闲后的下一轮应正常执行，实际 {other:?}"),
        }
        assert!(
            !get_state(&state.conn.lock().expect("取回写槽"))
                .expect("读状态")
                .dirty,
            "成功备份应复位脏标记"
        );
    }
}

#[cfg(test)]
mod book_scope_tests {
    use super::*;
    use ledger_test_support::ScratchDir;
    use std::fs;

    fn conn() -> rusqlite::Connection {
        ledger_test_support::open_bare()
    }

    fn now_at(s: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(s)
            .expect("合法 ISO 时间")
            .with_timezone(&Utc)
    }

    fn temp_dir(tag: &str) -> ScratchDir {
        ScratchDir::new(&format!("auto-scope-{tag}"))
    }

    #[test]
    fn first_fallback_is_scoped_per_book() {
        let c = conn();
        let dir = temp_dir("per-book");
        fs::write(
            dir.join("ledger-auto-20260101-000000-foreign.db.zip"),
            b"stub",
        )
        .expect("造不可归属的存量产物");
        let outcome = run_first_backup(
            &c,
            Some(dir.to_str().unwrap()),
            "0.2.0",
            now_at("2026-02-17T08:00:00Z"),
        );
        match &outcome {
            AttemptOutcome::Performed { path } => {
                let name = Path::new(path).file_name().unwrap().to_str().unwrap();
                let expected = format!(
                    "ledger-auto-{}.db.zip",
                    now_at("2026-02-17T08:00:00Z")
                        .with_timezone(&Local)
                        .format("%Y%m%d-%H%M%S")
                );
                assert_eq!(name, expected, "产物命名按本地时间渲染（空库退化无标识）");
            }
            other => panic!("本账应有自己的首次兜底，实际 {other:?}"),
        }
        let again = run_first_backup(
            &c,
            Some(dir.to_str().unwrap()),
            "0.2.0",
            now_at("2026-02-17T09:00:00Z"),
        );
        assert_eq!(again, AttemptOutcome::Skipped(SkipReason::ListNotEmpty));
    }
}

#[cfg(test)]
mod async_due_tests {
    use super::*;
    use ledger_test_support::ScratchDir;
    use std::fs;
    use std::sync::atomic::AtomicUsize;

    fn file_db_state(tag: &str) -> (ScratchDir, db::DbState) {
        let dir = ScratchDir::new(&format!("auto-async-db-{tag}"));
        let state = db::open_db_in(&dir).expect("应能打开文件库");
        (dir, state)
    }

    fn encrypted_file_db_state(tag: &str, passphrase: &str) -> (ScratchDir, db::DbState) {
        let (plain_conn, dir) =
            ledger_test_support::open_file_scratch_bare(&format!("auto-async-enc-{tag}"));
        drop(plain_conn);
        let path = dir.join("ledger.db");
        db::encryption::enable_encryption_for_file(&path, passphrase).expect("加密测试库");
        let conn = db::open_connection_with_passphrase(&path, passphrase).expect("开加密写库");
        let reads = db::open_readonly_pool_with_passphrase(&path, passphrase, db::READ_POOL_SIZE)
            .expect("开加密只读池");
        let state = db::DbState::from_parts(conn, reads).expect("构造 DbState");
        (dir, state)
    }

    fn backup_ctx(state: &db::DbState) -> BackupRuntimeContext {
        BackupRuntimeContext {
            write_handle: state.write_handle(),
            read_handle: state.read_handle(),
            encryption_gate: EncryptionGate::new(false),
            boot_failure_gate: BootFailureGate::new(),
            package_version: "0.2.0".to_string(),
        }
    }

    fn count_files_recursive(dir: &Path) -> usize {
        let Ok(entries) = fs::read_dir(dir) else {
            return 0;
        };
        let mut count = 0;
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                count += count_files_recursive(&path);
            } else {
                count += 1;
            }
        }
        count
    }

    #[test]
    fn failure_backoff_exponential_and_capped() {
        assert_eq!(failure_backoff(0), Duration::ZERO);
        assert_eq!(failure_backoff(1), Duration::from_secs(30));
        assert_eq!(failure_backoff(2), Duration::from_secs(60));
        assert_eq!(failure_backoff(3), Duration::from_secs(120));
        assert_eq!(failure_backoff(4), Duration::from_secs(240));
        assert_eq!(failure_backoff(5), Duration::from_secs(480));
        assert_eq!(failure_backoff(6), Duration::from_secs(960));
        assert_eq!(failure_backoff(7), Duration::from_secs(1800));
        assert_eq!(failure_backoff(100), Duration::from_secs(1800));
    }

    #[test]
    fn after_commit_hook_marks_dirty_and_schedules_without_running_backup_sync() {
        let _serial = TEST_GLOBAL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        install_after_commit_hook();
        let (_db_dir, state) = file_db_state("hook-async");
        let backup_dir = ScratchDir::new("auto-async-hook-out");
        let coord = shared_coordinator();
        let _ = coord.take_due_request();
        shared_prefs().set_dir(Some(backup_dir.to_string_lossy().into_owned()));
        let _ = coord.take_due_request();

        {
            let guard = state.conn.lock().expect("取写槽");
            db::write_locked(&guard, |_conn| Ok(())).expect("写提交应成功");
            assert!(
                get_state(&guard).expect("读状态").dirty,
                "提交后置脏应立即落库（删除 register_after_commit_hook 或 mark_dirty 即红）"
            );
        }

        assert!(
            coord.take_due_request(),
            "提交后应触发异步到期备份调度信号（删除 notify_due_backup 即红）"
        );
        assert_eq!(
            count_files_recursive(&backup_dir),
            0,
            "after_commit_hook 不得在 db-write 提交路径同步创建备份包"
        );
        shared_prefs().set_dir(None);
    }

    #[test]
    fn repeated_writes_coalesce_dirty_app_settings_io() {
        let _serial = TEST_GLOBAL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let (_db_dir, state) = file_db_state("coalesce");
        let app_settings_sql = Arc::new(AtomicUsize::new(0));
        let counter = Arc::clone(&app_settings_sql);
        {
            let mut guard = state.conn.lock().expect("取写槽");
            let _ = guard.trace_v2(
                rusqlite::trace::TraceEventCodes::SQLITE_TRACE_STMT,
                Some(move |event: rusqlite::trace::TraceEvent<'_>| {
                    if let rusqlite::trace::TraceEvent::Stmt(_, sql) = event
                        && sql.contains("app_settings")
                    {
                        counter.fetch_add(1, Ordering::Relaxed);
                    }
                }),
            );
            let before_first = guard.total_changes();
            after_commit_hook(&guard);
            assert_eq!(
                guard.total_changes() - before_first,
                1,
                "首次提交应写入 auto_backup.dirty"
            );
            let sql_after_first = app_settings_sql.load(Ordering::Relaxed);
            let changes_after_first = guard.total_changes();
            for _ in 0..10 {
                after_commit_hook(&guard);
            }
            assert_eq!(
                guard.total_changes() - changes_after_first,
                0,
                "已脏状态下重复提交不应再次写入 app_settings"
            );
            assert_eq!(
                app_settings_sql.load(Ordering::Relaxed) - sql_after_first,
                0,
                "已脏状态下重复提交不应触发 app_settings 读写风暴"
            );

            mark_clean(&guard, "2026-02-17T10:00:00Z").expect("置洁");
            let changes_after_clean = guard.total_changes();
            after_commit_hook(&guard);
            assert_eq!(
                guard.total_changes() - changes_after_clean,
                1,
                "mark_clean 后下一笔提交应重新持久化 dirty"
            );

            db::bump_db_epoch_for_test();
            let changes_after_epoch = guard.total_changes();
            after_commit_hook(&guard);
            assert_eq!(
                guard.total_changes() - changes_after_epoch,
                1,
                "db_epoch 递增（切库/恢复）后应使脏缓存失效并重新落库"
            );
        }
    }

    #[test]
    fn async_due_round_backs_up_via_read_handle_and_marks_clean() {
        let _serial = TEST_GLOBAL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let (_db_dir, state) = file_db_state("read-handle");
        let backup_dir = ScratchDir::new("auto-async-read-out");
        let ctx = backup_ctx(&state);
        let coord = BackupCoordinator::default();
        let now = DateTime::parse_from_rfc3339("2026-02-17T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let mono = Instant::now();
        {
            let guard = state.conn.lock().expect("取写槽");
            mark_dirty(&guard).expect("置脏");
        }
        BACKUPS_CHANGED_EMISSIONS.store(0, Ordering::Relaxed);
        let outcome = run_background_due_round(&ctx, &coord, backup_dir.to_str(), now, mono);
        match &outcome {
            AttemptOutcome::Performed { path } => {
                assert!(Path::new(path).is_file(), "后台备份产物应存在");
                assert_eq!(
                    crate::read_backup_kind(Path::new(path)).expect("读取备份类型"),
                    crate::BackupKind::Auto
                );
                let meta = crate::probe_backup_meta(Path::new(path)).expect("探测备份元信息");
                assert!(!meta.encrypted, "明文库产物应标为未加密");
            }
            other => panic!("应执行后台自动备份，实际 {other:?}"),
        }
        assert_eq!(
            BACKUPS_CHANGED_EMISSIONS.load(Ordering::Relaxed),
            1,
            "后台备份完成后应发出 ledger:backups-changed"
        );
        let st = get_state(&state.conn.lock().expect("取写槽")).expect("读状态");
        assert!(!st.dirty, "完成后应清脏");
        assert_eq!(st.last_backup_at, Some(db::iso_at(now)));
        assert_eq!(st.consecutive_failures, 0);

        {
            let guard = state.conn.lock().expect("取写槽");
            mark_dirty(&guard).expect("再次置脏");
        }
        let second = run_background_due_round(
            &ctx,
            &coord,
            backup_dir.to_str(),
            now + chrono::Duration::minutes(5),
            mono + Duration::from_secs(300),
        );
        assert_eq!(
            second,
            AttemptOutcome::Skipped(SkipReason::AlreadyBackedUpToday)
        );
        assert_eq!(count_files_recursive(&backup_dir), 1);
    }

    #[test]
    fn async_due_round_encrypted_db_snapshots_via_read_handle() {
        let _serial = TEST_GLOBAL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let (_db_dir, state) = encrypted_file_db_state("enc", "test-passphrase-2830");
        let backup_dir = ScratchDir::new("auto-async-enc-out");
        let ctx = backup_ctx(&state);
        let coord = BackupCoordinator::default();
        let now = DateTime::parse_from_rfc3339("2026-02-17T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        {
            let guard = state.conn.lock().expect("取写槽");
            mark_dirty(&guard).expect("置脏");
        }
        let outcome =
            run_background_due_round(&ctx, &coord, backup_dir.to_str(), now, Instant::now());
        match &outcome {
            AttemptOutcome::Performed { path } => {
                assert!(Path::new(path).is_file(), "加密库后台备份产物应存在");
                let meta = crate::probe_backup_meta(Path::new(path)).expect("探测加密备份元信息");
                assert!(meta.encrypted, "加密库产物应标为已加密");
            }
            other => panic!("加密库应通过只读连接完成 VACUUM INTO 备份，实际 {other:?}"),
        }
        assert!(
            !get_state(&state.conn.lock().expect("取写槽"))
                .unwrap()
                .dirty
        );
    }

    #[test]
    fn async_due_round_applies_backoff_and_alerts_at_threshold() {
        let _serial = TEST_GLOBAL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let (_db_dir, state) = file_db_state("backoff");
        let missing_root = ScratchDir::new("auto-async-missing");
        let missing = missing_root.join("nested");
        let ctx = backup_ctx(&state);
        let coord = BackupCoordinator::default();
        let now = DateTime::parse_from_rfc3339("2026-02-17T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let mut mono = Instant::now();
        {
            let guard = state.conn.lock().expect("取写槽");
            mark_dirty(&guard).expect("置脏");
        }
        THRESHOLD_ALERT_EMISSIONS.store(0, Ordering::Relaxed);

        for n in 1..=FAILURE_ALERT_THRESHOLD {
            let outcome = run_background_due_round(&ctx, &coord, missing.to_str(), now, mono);
            assert!(
                matches!(outcome, AttemptOutcome::Failed { .. }),
                "第 {n} 次应失败，实际 {outcome:?}"
            );
            let st = get_state(&state.conn.lock().expect("取写槽")).expect("读状态");
            assert_eq!(st.consecutive_failures, n);
            assert_eq!(
                THRESHOLD_ALERT_EMISSIONS.load(Ordering::Relaxed),
                u32::from(n >= FAILURE_ALERT_THRESHOLD)
            );
            let throttled = run_background_due_round(
                &ctx,
                &coord,
                missing.to_str(),
                now,
                mono + Duration::from_secs(1),
            );
            assert_eq!(
                throttled,
                AttemptOutcome::Skipped(SkipReason::BackedOff),
                "失败后退避窗口内不得重试"
            );
            let st_after = get_state(&state.conn.lock().expect("取写槽")).expect("读状态");
            assert_eq!(st_after.consecutive_failures, n, "退避跳过不应累加失败计数");
            mono += failure_backoff(n);
        }

        let valid_dir = ScratchDir::new("auto-async-recovered");
        coord.reset_backoff();
        let recovered = run_background_due_round(&ctx, &coord, valid_dir.to_str(), now, mono);
        assert!(
            matches!(recovered, AttemptOutcome::Performed { .. }),
            "恢复目录并重置退避后应立即成功，实际 {recovered:?}"
        );
        let final_state = get_state(&state.conn.lock().expect("取写槽")).expect("读状态");
        assert!(!final_state.dirty);
        assert_eq!(final_state.consecutive_failures, 0);
        assert!(!failure_alerting(final_state.consecutive_failures));
    }

    #[test]
    fn raw_write_bypass_does_not_mark_dirty_and_manual_backup_does_not_satisfy_gate() {
        let _serial = TEST_GLOBAL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let (_db_dir, state) = file_db_state("invariants");
        let backup_dir = ScratchDir::new("auto-async-invariants-out");
        let ctx = backup_ctx(&state);
        let coord = BackupCoordinator::default();
        let _ = shared_coordinator().take_due_request();

        ledger_test_support::block_on(ctx.write_handle.run_raw("bypass-test", |conn| {
            settings::set(conn, SettingKey::AutoBackupEnabled, &true)
        }))
        .expect("run_raw 旁路应成功");
        assert!(
            !get_state(&state.conn.lock().expect("取写槽"))
                .unwrap()
                .dirty,
            "run_raw 旁路写入不得置脏"
        );
        assert!(
            !shared_coordinator().take_due_request(),
            "run_raw 旁路写入不得触发到期备份调度"
        );

        let now = DateTime::parse_from_rfc3339("2026-02-17T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        {
            let guard = state.conn.lock().expect("取写槽");
            let manual_target = backup_dir.join("ledger-backup-manual.db.zip");
            crate::backup_db_to(&guard, &manual_target, "0.2.0", crate::BackupKind::Manual)
                .expect("手动备份应成功");
            mark_dirty(&guard).expect("置脏");
        }
        let outcome =
            run_background_due_round(&ctx, &coord, backup_dir.to_str(), now, Instant::now());
        assert!(
            matches!(outcome, AttemptOutcome::Performed { .. }),
            "手动备份不得抵扣当日自动备份配额，实际 {outcome:?}"
        );
    }

    #[test]
    fn coordinator_escalates_backoff_when_failure_count_unavailable() {
        let coord = BackupCoordinator::default();
        let now = Instant::now();
        coord.record_failure(7, 2, now);
        assert_eq!(
            coord.check_gate(7, Local::now().date_naive(), now + Duration::from_secs(59)),
            CoordinatorGate::BackedOff
        );
        coord.escalate_failure(7, now);
        assert_eq!(
            coord.check_gate(7, Local::now().date_naive(), now + Duration::from_secs(119)),
            CoordinatorGate::BackedOff
        );
        assert_eq!(
            coord.check_gate(7, Local::now().date_naive(), now + Duration::from_secs(120)),
            CoordinatorGate::Proceed
        );
    }

    #[test]
    fn coordinator_wakes_background_thread_on_write_commit() {
        let _serial = TEST_GLOBAL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let coord = Arc::new(BackupCoordinator::default());
        let waiter = Arc::clone(&coord);
        let handle = std::thread::spawn(move || waiter.wait_for_next(Duration::from_secs(5)));
        std::thread::sleep(Duration::from_millis(20));
        let started = Instant::now();
        coord.notify_due();
        let woke = handle.join().expect("等待线程不应 panic");
        assert!(woke, "notify_due 应立即唤醒等待中的后台线程");
        assert!(started.elapsed() < Duration::from_secs(1));
    }
}
