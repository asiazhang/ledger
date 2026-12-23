use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{AppHandle, Manager, Runtime};

use crate::commands::encryption::{active_book_id, active_db_path};
use crate::shell_support::read_entry::read_entry;
use crate::shell_support::write_entry::{Outcome, SegmentLock, write_entry_segmented};
use ledger_infra::db::encryption::{DbFileKind, probe_file_kind, verify_source_passphrase};
use ledger_infra::db::passphrase_cache::{self, CacheLoad};
use ledger_infra::db::sync_secret_store;
use ledger_infra::db::{DbState, probe_lock_hold, run_db};
use ledger_infra::error::{AppError, Result};
use ledger_infra::settings::{self, SettingKey};
use ledger_infra::signals::{WriteEvidence, WriteOp};
use ledger_sync_engine::channel::{ConnSegment, RoundConn};
use ledger_sync_engine::trigger::{
    DEFAULT_SPACE_ID, book_unavailable_error, build_channel, configured_channel,
    configured_channel_stored, current_sync_secret, forget_sync_secret, not_configured_error,
    probe_channel, remember_sync_secret, run_round_once, sync_failure_alerting,
};
use ledger_sync_engine::{
    EnvelopeMode, SessionEnvelope, SyncChannelConfig, SyncRoundReport, bootstrap_from_channel,
    connection_round_key, create_checkpoint, parked_ops,
};
use ledger_sync_protocol::device::device_id;

#[derive(Debug, Serialize)]
pub struct SyncChannelConfigState {
    pub space_id: String,
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub prefix: String,
    pub access_key: String,
    pub has_secret: bool,
    pub secret_warning: Option<String>,
    pub path_style: bool,
    pub configured: bool,
}

pub(crate) const SECRET_STORE_DEGRADED_WARNING: &str = "sync-channel.secret-store-degraded";
pub(crate) const SECRET_LOAD_FAILED_WARNING: &str = "sync-channel.secret-load-failed";

static SECRET_STORAGE_WARNING: Mutex<Option<String>> = Mutex::new(None);

fn set_secret_warning(warning: Option<&str>) {
    if let Ok(mut guard) = SECRET_STORAGE_WARNING.lock() {
        *guard = warning.map(str::to_string);
    }
}

fn current_secret_warning() -> Option<String> {
    SECRET_STORAGE_WARNING
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or(None)
}

fn degrade_keeps_plain(mac_or_windows: bool, is_release: bool) -> bool {
    !mac_or_windows || !is_release
}

fn plaintext_degrade_allowed() -> bool {
    degrade_keeps_plain(
        cfg!(any(target_os = "macos", target_os = "windows")),
        !cfg!(debug_assertions),
    )
}

fn apply_persist_outcome(config: &mut SyncChannelConfig, persist: &SecretPersist) {
    match persist {
        SecretPersist::Stored => config.secret_key.clear(),
        SecretPersist::Degraded { keeps_plain: true } => {}
        SecretPersist::Degraded { keeps_plain: false } => config.secret_key.clear(),
    }
}

enum SecretPersist {
    Stored,
    Degraded { keeps_plain: bool },
}

fn store_sync_secret(secret: &str, book: Option<&str>) -> SecretPersist {
    match sync_secret_store::store(secret, book) {
        Ok(()) => {
            remember_sync_secret(Some(secret.to_string()));
            set_secret_warning(None);
            SecretPersist::Stored
        }
        Err(error) => {
            tracing::warn!(code = SECRET_STORE_DEGRADED_WARNING, error = %error, "同步密钥无法写入系统凭据存储，降级保留");
            remember_sync_secret(Some(secret.to_string()));
            set_secret_warning(Some(SECRET_STORE_DEGRADED_WARNING));
            SecretPersist::Degraded {
                keeps_plain: plaintext_degrade_allowed(),
            }
        }
    }
}

pub fn load_sync_secret(conn: &Connection, book: Option<&str>) {
    forget_sync_secret();
    let stored = match configured_channel_stored(conn) {
        Ok(stored) => stored,
        Err(error) => {
            tracing::warn!(code = SECRET_LOAD_FAILED_WARNING, error = %error, "同步通道配置读取失败，密钥加载跳过");
            set_secret_warning(Some(SECRET_LOAD_FAILED_WARNING));
            return;
        }
    };
    let Some(mut config) = stored else {
        set_secret_warning(None);
        return;
    };
    if !config.secret_key.is_empty() {
        let legacy_secret = config.secret_key.clone();
        let persist = store_sync_secret(&legacy_secret, book);
        let was_stored = matches!(persist, SecretPersist::Stored);
        apply_persist_outcome(&mut config, &persist);
        if (was_stored || config.secret_key.is_empty())
            && let Err(error) = settings::set(conn, SettingKey::SyncChannelConfig, &config)
        {
            tracing::warn!(code = SECRET_LOAD_FAILED_WARNING, error = %error, "同步密钥迁入凭据存储后 settings 回写失败");
            set_secret_warning(Some(SECRET_LOAD_FAILED_WARNING));
        }
        return;
    }
    match sync_secret_store::load(book) {
        Ok(Some(secret)) => {
            remember_sync_secret(Some(secret));
            set_secret_warning(None);
        }
        Ok(None) => {
            set_secret_warning(None);
        }
        Err(error) => {
            tracing::warn!(code = SECRET_LOAD_FAILED_WARNING, error = %error, "同步密钥无法从系统凭据存储读取");
            set_secret_warning(Some(SECRET_LOAD_FAILED_WARNING));
        }
    }
}

pub fn load_sync_secret_for_active_book<R: Runtime>(app: &AppHandle<R>) {
    let book = active_book_id(app);
    let conn = app.state::<DbState>().conn.clone();
    match conn.lock() {
        Ok(guard) => load_sync_secret(&guard, book.as_deref()),
        Err(poisoned) => load_sync_secret(&poisoned.into_inner(), book.as_deref()),
    }
}

#[derive(Debug, Default, Deserialize)]
pub struct SyncChannelConfigInput {
    pub space_id: Option<String>,
    #[serde(default)]
    pub endpoint: String,
    #[serde(default)]
    pub region: String,
    #[serde(default)]
    pub bucket: String,
    #[serde(default)]
    pub prefix: String,
    #[serde(default)]
    pub access_key: String,
    #[serde(default)]
    pub secret_key: String,
    #[serde(default)]
    pub path_style: bool,
}

#[derive(Debug, Serialize)]
pub struct SyncStatusState {
    pub device_id: String,
    pub channel_configured: bool,
    pub last_sync_at: Option<String>,
    pub parked_count: usize,
    pub library_encrypted: bool,
    pub last_failure_at: Option<String>,
    pub last_failure_code: Option<String>,
    pub consecutive_failures: u32,
    pub failure_alerting: bool,
}

#[tauri::command]
pub async fn get_sync_status<R: Runtime>(app: AppHandle<R>) -> Result<SyncStatusState> {
    let db = app.state::<DbState>().write_handle();
    let db_path = active_db_path(&app)?;
    db.run_raw("get_sync_status", move |conn| {
        let consecutive_failures: u32 =
            settings::get(conn, SettingKey::SyncConsecutiveFailures, 0)?;
        Ok(SyncStatusState {
            device_id: device_id(conn)?,
            channel_configured: configured_channel(conn)?.is_some(),
            last_sync_at: settings::get(conn, SettingKey::SyncLastSyncAt, None)?,
            parked_count: parked_ops(conn)?.len(),
            library_encrypted: probe_file_kind(&db_path)? == DbFileKind::Encrypted,
            last_failure_at: settings::get(conn, SettingKey::SyncLastFailureAt, None)?,
            last_failure_code: settings::get(conn, SettingKey::SyncLastFailureCode, None)?,
            consecutive_failures,
            failure_alerting: sync_failure_alerting(consecutive_failures),
        })
    })
    .await
}

#[tauri::command]
pub async fn sync_now<R: Runtime>(
    app: AppHandle<R>,
    passphrase: Option<String>,
) -> Result<SyncRoundReport> {
    let conn = app.state::<DbState>().conn.clone();
    let db_path = active_db_path(&app)?;
    let book = active_book_id(&app);
    let round_key = connection_round_key(&conn);
    let db = app.state::<DbState>().write_handle();
    write_entry_segmented(
        "sync_now",
        db,
        Some(&app),
        WriteOp::SyncRound,
        move |lock| {
            let config = lock
                .with_connection(configured_channel)?
                .ok_or_else(not_configured_error)?;
            if book.is_none() {
                return Err(book_unavailable_error().into());
            }
            let channel = build_channel(&config)?;
            let passphrase_holder = resolve_passphrase(&db_path, book.as_deref(), passphrase)?;
            let mode = match passphrase_holder {
                Some(ref passphrase) => EnvelopeMode::Encrypted { passphrase },
                None => EnvelopeMode::Plaintext,
            };
            let locks = SegmentRoundConn {
                lock,
                key: round_key,
            };
            let report = run_round_once(&locks, &channel, &mode)?;
            match &passphrase_holder {
                Some(passphrase) => {
                    SessionEnvelope::remember(SessionEnvelope::Encrypted(passphrase.clone()))
                }
                None => SessionEnvelope::remember(SessionEnvelope::Plaintext),
            }
            Ok(Outcome::Evidenced(
                report,
                WriteEvidence::LedgerApplied(report.applied > 0),
            ))
        },
    )
    .await
}

struct SegmentRoundConn<'a> {
    lock: &'a SegmentLock<'a>,
    key: u64,
}

impl RoundConn for SegmentRoundConn<'_> {
    fn with_connection<R, F>(&self, _segment: ConnSegment, use_connection: F) -> Result<R>
    where
        F: FnOnce(&Connection) -> Result<R>,
    {
        self.lock.with_connection(use_connection)
    }

    fn round_key(&self) -> u64 {
        self.key
    }
}

#[tauri::command]
pub async fn get_parked_ops<R: Runtime>(app: AppHandle<R>) -> Result<Vec<ParkedOpState>> {
    let conn = app.state::<DbState>().read_handle();
    read_entry("get_parked_ops", conn, move |conn| {
        Ok(parked_ops(conn)?
            .into_iter()
            .map(ParkedOpState::from)
            .collect())
    })
    .await
}

#[derive(Debug, Serialize)]
pub struct ParkedOpState {
    pub op_id: String,
    pub device_id: String,
    pub entity: String,
    pub entity_id: String,
    pub code: String,
    pub params: Vec<String>,
    pub message: String,
    pub parked_at: String,
}

impl From<ledger_sync_engine::ParkedOp> for ParkedOpState {
    fn from(op: ledger_sync_engine::ParkedOp) -> Self {
        Self {
            op_id: op.op_id,
            device_id: op.device_id,
            entity: op.entity,
            entity_id: op.entity_id,
            code: op.code,
            params: op.params,
            message: op.message,
            parked_at: op.parked_at,
        }
    }
}

#[tauri::command]
pub async fn get_sync_channel_config<R: Runtime>(
    app: AppHandle<R>,
) -> Result<SyncChannelConfigState> {
    let conn = app.state::<DbState>().read_handle();
    read_entry("get_sync_channel_config", conn, move |conn| {
        Ok(match configured_channel_stored(conn)? {
            Some(config) => {
                let has_secret = !config.secret_key.is_empty()
                    || current_sync_secret().is_some_and(|secret| !secret.is_empty());
                let secret_warning = if config.secret_key.is_empty() {
                    current_secret_warning()
                } else {
                    Some(SECRET_STORE_DEGRADED_WARNING.to_string())
                };
                SyncChannelConfigState {
                    space_id: config.space_id,
                    endpoint: config.endpoint,
                    region: config.region,
                    bucket: config.bucket,
                    prefix: config.prefix,
                    access_key: config.access_key,
                    has_secret,
                    secret_warning,
                    path_style: config.path_style,
                    configured: true,
                }
            }
            None => SyncChannelConfigState {
                space_id: String::new(),
                endpoint: String::new(),
                region: String::new(),
                bucket: String::new(),
                prefix: String::new(),
                access_key: String::new(),
                has_secret: false,
                secret_warning: current_secret_warning(),
                path_style: false,
                configured: false,
            },
        })
    })
    .await
}

#[tauri::command]
pub async fn set_sync_channel_config<R: Runtime>(
    app: AppHandle<R>,
    config: SyncChannelConfigInput,
) -> Result<()> {
    let book = active_book_id(&app);
    let db = app.state::<DbState>().write_handle();
    run_db("set_sync_channel_config", move || {
        let mut config = normalize_channel_config(config);
        ensure_secure_endpoint(&config)?;
        let input_secret = config.secret_key.clone();
        db.run_raw_blocking("set_sync_channel_config", move |conn| {
            let mut effective = config.clone();
            if effective.secret_key.is_empty() {
                effective.secret_key = current_sync_secret().unwrap_or_default();
            }
            if effective.secret_key.is_empty()
                && let Some(stored) = configured_channel_stored(conn)?
                && !stored.secret_key.is_empty()
            {
                effective.secret_key = stored.secret_key;
            }
            build_channel(&effective)?;
            if !input_secret.is_empty() {
                let persist = store_sync_secret(&input_secret, book.as_deref());
                apply_persist_outcome(&mut config, &persist);
            } else if let Some(stored) = configured_channel_stored(conn)?
                && !stored.secret_key.is_empty()
            {
                config.secret_key = stored.secret_key;
            }
            settings::set(conn, SettingKey::SyncChannelConfig, &config)
        })
    })
    .await
}

#[tauri::command]
pub async fn test_sync_channel_connection(config: SyncChannelConfigInput) -> Result<()> {
    run_db("test_sync_channel_connection", move || {
        let mut config = normalize_channel_config(config);
        ensure_secure_endpoint(&config)?;
        if config.secret_key.is_empty() {
            config.secret_key = current_sync_secret().unwrap_or_default();
        }
        probe_channel(&config)
    })
    .await
}

fn normalize_channel_config(input: SyncChannelConfigInput) -> SyncChannelConfig {
    SyncChannelConfig {
        space_id: input
            .space_id
            .unwrap_or_else(|| DEFAULT_SPACE_ID.to_string()),
        endpoint: input.endpoint,
        region: input.region,
        bucket: input.bucket,
        prefix: input.prefix,
        access_key: input.access_key,
        secret_key: input.secret_key,
        path_style: input.path_style,
    }
}

fn ensure_secure_endpoint(config: &SyncChannelConfig) -> Result<()> {
    let endpoint = config.endpoint.trim();
    if endpoint.is_empty() || endpoint.to_ascii_lowercase().starts_with("https://") {
        return Ok(());
    }
    Err(AppError::coded(
        "sync-channel.endpoint-insecure",
        "同步通道端点必须使用 https 地址",
    ))
}

fn resolve_passphrase(
    db_path: &std::path::Path,
    book: Option<&str>,
    passphrase: Option<String>,
) -> Result<Option<String>> {
    if probe_file_kind(db_path)? != DbFileKind::Encrypted {
        return Ok(None);
    }
    let passphrase = match passphrase {
        Some(passphrase) => passphrase,
        None => match passphrase_cache::load(book)? {
            CacheLoad::Found(passphrase) => passphrase,
            CacheLoad::NotFound | CacheLoad::Cancelled => {
                return Err(AppError::coded(
                    "sync-channel.passphrase-required",
                    "同步通道上有加密数据，需要主口令才能读取",
                ));
            }
        },
    };
    verify_source_passphrase(db_path, &passphrase)?;
    Ok(Some(passphrase))
}

#[derive(Debug, Serialize)]
pub struct SyncCheckpointInfoState {
    pub generation: i64,
    pub size: u64,
    pub created_at: String,
}

#[tauri::command]
pub async fn get_sync_channel_checkpoint<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Option<SyncCheckpointInfoState>> {
    let read_conn = app.state::<DbState>().read_handle();
    let config = read_entry("get_sync_channel_checkpoint", read_conn, move |conn| {
        configured_channel(conn)?.ok_or_else(not_configured_error)
    })
    .await?;
    run_db("get_sync_channel_checkpoint", move || {
        let channel = build_channel(&config)?;
        Ok(channel
            .checkpoint_pointer()?
            .map(|p| SyncCheckpointInfoState {
                generation: p.generation,
                size: p.size,
                created_at: p.created_at,
            }))
    })
    .await
}

#[derive(Debug, Serialize)]
pub struct SyncCheckpointPublished {
    pub generation: i64,
    pub size: u64,
    pub plaintext_mode: bool,
}

#[tauri::command]
pub async fn publish_sync_checkpoint<R: Runtime>(
    app: AppHandle<R>,
    passphrase: Option<String>,
) -> Result<SyncCheckpointPublished> {
    let read_conn = app.state::<DbState>().read_handle();
    let db = app.state::<DbState>().write_handle();
    let db_path = active_db_path(&app)?;
    let book = active_book_id(&app);

    let config = read_entry("publish_sync_checkpoint", read_conn, |conn| {
        configured_channel(conn)?.ok_or_else(not_configured_error)
    })
    .await?;

    run_db("publish_sync_checkpoint", move || {
        if book.is_none() {
            return Err(book_unavailable_error());
        }
        let channel = build_channel(&config)?;
        let passphrase_holder = resolve_passphrase(&db_path, book.as_deref(), passphrase)?;
        let mode = match &passphrase_holder {
            Some(passphrase) => EnvelopeMode::Encrypted { passphrase },
            None => EnvelopeMode::Plaintext,
        };
        let (publisher_device_id, checkpoint) = db
            .run_raw_blocking("publish_sync_checkpoint", |conn| {
                Ok((device_id(conn)?, create_checkpoint(conn)?))
            })?;
        let pointer = channel.upload_checkpoint(&publisher_device_id, &checkpoint, &mode)?;
        Ok(SyncCheckpointPublished {
            generation: pointer.generation,
            size: pointer.size,
            plaintext_mode: mode.is_plaintext(),
        })
    })
    .await
}

#[derive(Debug, Serialize)]
pub struct SyncBootstrapOutcome {
    pub generation: i64,
    pub size: u64,
    pub reencrypted: bool,
}

#[tauri::command]
pub async fn bootstrap_sync_from_channel<R: Runtime>(
    app: AppHandle<R>,
    passphrase: Option<String>,
) -> Result<SyncBootstrapOutcome> {
    let read_conn = app.state::<DbState>().read_handle();
    let config = read_entry("bootstrap_sync_from_channel", read_conn, move |conn| {
        configured_channel(conn)?.ok_or_else(not_configured_error)
    })
    .await?;
    let conn = app.state::<DbState>().conn.clone();
    let db_path = active_db_path(&app)?;
    run_db("bootstrap_sync_from_channel", move || {
        let channel = build_channel(&config)?;
        let segments = MainConnSegments { conn };
        let outcome = bootstrap_from_channel(&segments, &db_path, &channel, passphrase.as_deref())?;
        Ok(SyncBootstrapOutcome {
            generation: outcome.generation,
            size: outcome.size,
            reencrypted: outcome.reencrypted,
        })
    })
    .await
}

struct MainConnSegments {
    conn: Arc<Mutex<Connection>>,
}

impl ledger_sync_engine::BootstrapConnSegments for MainConnSegments {
    fn with_conn<T>(&self, use_conn: impl FnOnce(&mut Connection) -> Result<T>) -> Result<T> {
        let hold_started = Instant::now();
        let mut conn = self.conn.lock().map_err(|e| AppError::Db(e.to_string()))?;
        let result = use_conn(&mut conn);
        probe_lock_hold(hold_started.elapsed());
        result
    }
}

#[cfg(test)]
mod tests {
    use super::degrade_keeps_plain;

    #[test]
    fn plaintext_degrade_matrix() {
        assert!(
            degrade_keeps_plain(false, true),
            "Linux 发布构建允许降级保留"
        );
        assert!(
            degrade_keeps_plain(false, false),
            "Linux 开发构建允许降级保留"
        );
        assert!(
            degrade_keeps_plain(true, false),
            "macOS/Windows 开发构建允许降级保留"
        );
        assert!(
            !degrade_keeps_plain(true, true),
            "macOS/Windows 发布构建不得走明文降级"
        );
    }
}
