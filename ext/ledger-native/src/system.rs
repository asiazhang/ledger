use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use ledger_app_core::ledger_backup as backup;
use ledger_app_core::ledger_backup::LOCK_TIMEOUT as BACKUP_LOCK_TIMEOUT;
use ledger_app_core::ledger_currencies::current_base_currency;
use ledger_app_core::ledger_infra::db::book_registry;
use ledger_app_core::ledger_infra::db::data_location::{self, DB_FILE_NAME};
use ledger_app_core::ledger_infra::db::encryption::{self, DbFileKind, probe_file_kind};
use ledger_app_core::ledger_infra::db::passphrase_cache::{self, CacheLoad};
use ledger_app_core::ledger_infra::db::{self, LockOutcome, probe_lock_hold, run_db};
use ledger_app_core::ledger_infra::error::{AppError, Result as AppResult};
use ledger_app_core::ledger_infra::events::SignalEmitter;
use ledger_app_core::ledger_infra::settings::{self, SettingKey};
use ledger_app_core::ledger_infra::signals::{WriteEvidence, WriteOp, emit_for};
use ledger_app_core::ledger_sync_engine::channel::RoundConn;
use ledger_app_core::ledger_sync_engine::trigger::{
    DEFAULT_SPACE_ID, SECRET_STORE_DEGRADED_WARNING, apply_persist_outcome,
    apply_remembered_secret, book_unavailable_error, build_channel, clear_sync_passphrase,
    configured_channel, configured_channel_stored, current_secret_warning, current_sync_passphrase,
    not_configured_error, probe_channel, remember_sync_passphrase, store_sync_passphrase,
    store_sync_secret, sync_failure_alerting,
};
use ledger_app_core::ledger_sync_engine::{
    BootstrapConnSegments, SessionEnvelope, SyncChannelConfig,
};
use ledger_app_core::ledger_sync_protocol::device::device_id;
use ledger_app_core::logger;
use ledger_app_core::runtime::AppRuntime;
use ledger_app_core::rusqlite::Connection;
use ledger_app_core::write_entry::{Outcome, SegmentLock, write_entry_segmented};
use nsh_core::JsonValue;
use nsh_core::prelude::*;
use serde::{Deserialize, Serialize};

use crate::support::{
    check_gate, finish_json, finish_unit, from_json, gated_read, gated_write, to_js_error,
};

#[derive(Debug, Serialize)]
struct EncryptionStatus {
    locked: bool,
    file_encrypted: bool,
}

#[derive(Debug, Serialize)]
struct UnlockOutcome {
    relocated: bool,
}

#[derive(Debug, Clone, Copy, Serialize)]
struct RememberPassphraseSupport {
    supported: bool,
    mode: passphrase_cache::RememberMode,
}

async fn do_unlock(rt: &Arc<AppRuntime>, passphrase: &str) -> AppResult<UnlockOutcome> {
    let db_path = rt.active_db_path();
    let pass = passphrase.to_string();
    let (conn, read_conns) = run_db("unlock_encryption_core", move || {
        let conn = encryption::unlock_db_file(&db_path, &pass)?;
        let read_conns =
            db::open_readonly_pool_with_passphrase(&db_path, &pass, db::READ_POOL_SIZE)?;
        Ok((conn, read_conns))
    })
    .await?;
    let unlock_book = rt.active_book_id();
    ledger_app_core::ledger_sync_engine::load_sync_secret(&conn, unlock_book.as_deref());
    let _ = ledger_app_core::ledger_sync_engine::load_sync_passphrase(unlock_book.as_deref());
    rt.resume_business_surface(
        SessionEnvelope::Encrypted(passphrase.to_string()),
        conn,
        read_conns,
    )?;
    crate::agent::sync_active_book_fingerprint(rt).await;

    let mut relocated = false;
    let pending = rt.current_boot().and_then(|boot| boot.deferred_relocation);
    if let Some(target_dir) = pending {
        let source = rt.active_db_path();
        let target = target_dir.join(DB_FILE_NAME);
        let pass = passphrase.to_string();
        match run_db("unlock_deferred_relocation", move || {
            data_location::relocate_with_key(&source, &target, &pass)
        })
        .await
        {
            Ok(()) => {
                relocated = true;
                tracing::info!(target = %target_dir.display(), "解锁后搬迁完成，待重启接管目标位置");
            }
            Err(e) => {
                tracing::warn!(error = %e, "解锁后搬迁失败，保持当前位置运行");
            }
        }
    }
    Ok(UnlockOutcome { relocated })
}

pub(crate) async fn lock_runtime_surface(rt: &AppRuntime) -> AppResult<()> {
    rt.gate.set_locked(true);
    SessionEnvelope::forget();
    ledger_app_core::ledger_sync_engine::forget_sync_secret();
    crate::agent::teardown_current_agent_sessions(rt).await;
    rt.placeholder_db()
}

#[module]
#[doc = "数据库加密、解锁与主口令缓存模块。"]
pub struct LedgerEncryption;

#[module]
impl LedgerEncryption {
    #[doc = "查询数据库锁定与文件加密状态。"]
    pub async fn get_encryption_status() -> Result<JsonValue, JsError> {
        let rt = check_gate("get_encryption_status").map_err(to_js_error)?;
        let locked = rt.gate.is_locked();
        let db_path = rt.active_db_path();
        finish_json(
            run_db("get_encryption_status", move || {
                let file_encrypted =
                    encryption::probe_file_kind(&db_path)? == DbFileKind::Encrypted;
                Ok(EncryptionStatus {
                    locked,
                    file_encrypted,
                })
            })
            .await,
        )
    }

    #[doc = "使用主口令解锁已加密数据库。"]
    pub async fn unlock_encryption(passphrase: String) -> Result<JsonValue, JsError> {
        let rt = check_gate("unlock_encryption").map_err(to_js_error)?;
        if !rt.gate.is_locked() {
            return Err(to_js_error(AppError::coded(
                "encryption.not-locked",
                "应用未处于锁定状态，无需解锁",
            )));
        }
        finish_json(do_unlock(&rt, &passphrase).await)
    }

    #[doc = "使用本机缓存的主口令解锁数据库。"]
    pub async fn unlock_with_remembered_passphrase() -> Result<JsonValue, JsError> {
        let rt = check_gate("unlock_with_remembered_passphrase").map_err(to_js_error)?;
        if !rt.gate.is_locked() {
            return Err(to_js_error(AppError::coded(
                "encryption.not-locked",
                "应用未处于锁定状态，无需解锁",
            )));
        }
        let book = rt.active_book_id();
        let cached = run_db("read_remembered_passphrase", move || {
            passphrase_cache::load(book.as_deref())
        })
        .await
        .map_err(to_js_error)?;
        match cached {
            CacheLoad::Found(passphrase) => match do_unlock(&rt, &passphrase).await {
                Ok(outcome) => finish_json(Ok(outcome)),
                Err(e) if e.is_code("encryption.passphrase-incorrect") => {
                    let book = rt.active_book_id();
                    let _ = run_db("clear_stale_remembered_passphrase", move || {
                        passphrase_cache::delete(book.as_deref())
                    })
                    .await;
                    Err(to_js_error(e))
                }
                Err(e) => Err(to_js_error(e)),
            },
            CacheLoad::NotFound => Err(to_js_error(AppError::coded(
                "encryption.remember-no-cache",
                "本机没有缓存的主口令，请手动输入",
            ))),
            CacheLoad::Cancelled => Err(to_js_error(AppError::coded(
                "encryption.remember-biometric-cancelled",
                "生物认证已取消，请手动输入主口令",
            ))),
        }
    }

    #[doc = "立即锁定当前已加密账本并清理活跃 Agent 会话与临时令牌。"]
    pub async fn lock_encryption() -> Result<(), JsError> {
        let rt = check_gate("lock_encryption").map_err(to_js_error)?;
        let db_path = rt.active_db_path();
        let file_encrypted = run_db("lock_encryption_probe", move || {
            Ok(encryption::probe_file_kind(&db_path)? == DbFileKind::Encrypted)
        })
        .await
        .map_err(to_js_error)?;
        if !file_encrypted {
            return Err(to_js_error(AppError::coded(
                "encryption.not-enabled",
                "当前账本未启用加密，无法锁定",
            )));
        }
        lock_runtime_surface(&rt).await.map_err(to_js_error)
    }

    #[doc = "为当前数据库启用加密。"]
    pub async fn enable_encryption(passphrase: String) -> Result<(), JsError> {
        let rt = check_gate("enable_encryption").map_err(to_js_error)?;
        rt.ensure_unlocked().map_err(to_js_error)?;
        let db_path = rt.active_db_path();
        run_db("enable_encryption", move || {
            encryption::enable_encryption_for_file(&db_path, &passphrase)
        })
        .await
        .map_err(to_js_error)?;
        crate::agent::teardown_current_agent_sessions(&rt).await;
        rt.detach_read_conn();
        Ok(())
    }

    #[doc = "校验主口令并关闭当前数据库加密。"]
    pub async fn disable_encryption(passphrase: String) -> Result<(), JsError> {
        let rt = check_gate("disable_encryption").map_err(to_js_error)?;
        rt.ensure_unlocked().map_err(to_js_error)?;
        let db_path = rt.active_db_path();
        run_db("disable_encryption", move || {
            encryption::disable_encryption_for_file(&db_path, &passphrase)
        })
        .await
        .map_err(to_js_error)?;
        let book = rt.active_book_id();
        let _ = run_db("clear_remember_after_disable", move || {
            passphrase_cache::delete(book.as_deref())
        })
        .await;
        SessionEnvelope::remember(SessionEnvelope::Plaintext);
        rt.detach_read_conn();
        Ok(())
    }

    #[doc = "修改当前数据库主口令。"]
    pub async fn change_encryption_passphrase(
        passphrase: String,
        new_passphrase: String,
    ) -> Result<(), JsError> {
        let rt = check_gate("change_encryption_passphrase").map_err(to_js_error)?;
        rt.ensure_unlocked().map_err(to_js_error)?;
        let db_path = rt.active_db_path();
        run_db("change_encryption_passphrase", move || {
            encryption::change_passphrase_for_file(&db_path, &passphrase, &new_passphrase)
        })
        .await
        .map_err(to_js_error)?;
        crate::agent::teardown_current_agent_sessions(&rt).await;
        rt.detach_read_conn();
        Ok(())
    }

    #[doc = "忘记主口令时备份旧库并重置为明文新库，返回备份路径。"]
    pub async fn reset_after_forgotten_passphrase() -> Result<String, JsError> {
        let rt = check_gate("reset_after_forgotten_passphrase").map_err(to_js_error)?;
        if !rt.gate.is_locked() {
            return Err(to_js_error(AppError::coded(
                "encryption.not-locked",
                "应用未处于锁定状态，无需重置",
            )));
        }
        crate::agent::teardown_current_agent_sessions(&rt).await;
        let db_path = rt.active_db_path();
        let bak_path = db_path.with_extension("db.bak");
        let (conn, read_conns) = run_db("reset_after_forgotten_passphrase", move || {
            let conn = encryption::reset_encrypted_db_file(&db_path)?;
            let read_conns = db::open_readonly_pool(&db_path, db::READ_POOL_SIZE)?;
            Ok((conn, read_conns))
        })
        .await
        .map_err(to_js_error)?;
        let book = rt.active_book_id();
        let _ = run_db("clear_remember_after_reset", move || {
            passphrase_cache::delete(book.as_deref())
        })
        .await;
        let reset_book = rt.active_book_id();
        let _ = run_db("clear_sync_secret_after_reset", move || {
            ledger_app_core::ledger_sync_engine::clear_sync_secret(reset_book.as_deref());
            clear_sync_passphrase(reset_book.as_deref());
            Ok(())
        })
        .await;
        rt.resume_business_surface(SessionEnvelope::Plaintext, conn, read_conns)
            .map_err(to_js_error)?;
        crate::agent::sync_active_book_fingerprint(&rt).await;
        Ok(bak_path.to_string_lossy().into_owned())
    }

    #[doc = "查询当前平台是否支持记住主口令及其模式。"]
    pub async fn get_remember_passphrase_support() -> Result<JsonValue, JsError> {
        let _rt = check_gate("get_remember_passphrase_support").map_err(to_js_error)?;
        finish_json(Ok(RememberPassphraseSupport {
            supported: passphrase_cache::supported(),
            mode: passphrase_cache::current_mode(),
        }))
    }

    #[doc = "将当前账本主口令保存到本机缓存。"]
    pub async fn set_remember_passphrase(passphrase: String) -> Result<(), JsError> {
        let rt = check_gate("set_remember_passphrase").map_err(to_js_error)?;
        rt.ensure_unlocked().map_err(to_js_error)?;
        let book = rt.active_book_id();
        finish_unit(
            run_db("set_remember_passphrase", move || {
                passphrase_cache::store(&passphrase, book.as_deref())
            })
            .await,
        )
    }

    #[doc = "清除本机缓存的当前账本主口令。"]
    pub async fn clear_remember_passphrase() -> Result<(), JsError> {
        let rt = check_gate("clear_remember_passphrase").map_err(to_js_error)?;
        rt.ensure_unlocked().map_err(to_js_error)?;
        let book = rt.active_book_id();
        finish_unit(
            run_db("clear_remember_passphrase", move || {
                passphrase_cache::delete(book.as_deref())
            })
            .await,
        )
    }
}

#[module]
#[doc = "多账本注册表管理模块。"]
pub struct LedgerBook;

#[module]
impl LedgerBook {
    #[doc = "查询已登记账本列表。"]
    pub async fn list_books() -> Result<JsonValue, JsError> {
        let rt = check_gate("list_books").map_err(to_js_error)?;
        let default_dir = rt.default_data_dir().to_path_buf();
        let boot = rt.current_boot();
        finish_json(
            run_db("list_books", move || {
                Ok(data_location::gather_book_list(&default_dir, boot.as_ref()))
            })
            .await,
        )
    }

    #[doc = "创建并登记新账本。"]
    pub async fn create_book(name: String) -> Result<JsonValue, JsError> {
        let rt = check_gate("create_book").map_err(to_js_error)?;
        let default_dir = rt.default_data_dir().to_path_buf();
        let boot = rt.current_boot();
        finish_json(
            run_db("create_book", move || {
                data_location::mutable_registry(boot.as_ref())?;
                book_registry::create_book_entry(&default_dir, &name)
            })
            .await,
        )
    }

    #[doc = "创建并登记演示账本。"]
    pub async fn create_demo_book() -> Result<JsonValue, JsError> {
        let rt = check_gate("create_demo_book").map_err(to_js_error)?;
        let default_dir = rt.default_data_dir().to_path_buf();
        let boot = rt.current_boot();
        finish_json(
            run_db("create_demo_book", move || {
                data_location::mutable_registry(boot.as_ref())?;
                let book = book_registry::create_book_entry_with_kind(
                    &default_dir,
                    crate::demo::DEMO_BOOK_NAME,
                    Some(book_registry::DEMO_BOOK_KIND),
                )?;
                if let Err(err) = crate::demo::install_demo_snapshot(&book.dir) {
                    let _ = book_registry::remove_book_entry(&default_dir, &book.id);
                    return Err(err);
                }
                Ok(book)
            })
            .await,
        )
    }

    #[doc = "将演示账本恢复为内置快照数据。"]
    pub async fn reset_demo_book() -> Result<JsonValue, JsError> {
        let rt = check_gate("reset_demo_book").map_err(to_js_error)?;
        let lookup_dir = rt.default_data_dir().to_path_buf();
        let lookup_boot = rt.current_boot();
        let book = run_db("find_demo_book", move || {
            data_location::mutable_registry(lookup_boot.as_ref())?;
            book_registry::find_demo_book(&lookup_dir)?.ok_or_else(|| {
                AppError::coded("book.demo-not-found", "演示账本不存在，请先创建演示账本")
            })
        })
        .await
        .map_err(to_js_error)?;

        let is_active = rt.active_book_id().as_deref() == Some(book.id.as_str());
        if !is_active {
            let book_dir = book.dir.clone();
            run_db("reset_demo_book", move || {
                crate::demo::install_demo_snapshot(&book_dir)
            })
            .await
            .map_err(to_js_error)?;
            return finish_json(Ok(book));
        }

        crate::agent::teardown_current_agent_sessions(&rt).await;
        let rt_for_db = rt.clone();
        let book_dir = book.dir.clone();
        run_db("reset_active_demo_book", move || {
            let mut detached = false;
            let install_res = crate::demo::install_demo_snapshot_with(&book_dir, || {
                rt_for_db.placeholder_db()?;
                detached = true;
                Ok(())
            });
            if !detached {
                return install_res;
            }
            let reopen_res = (|| -> ledger_app_core::ledger_infra::error::Result<()> {
                let conn = db::open_connection_in(&book_dir)?;
                let read_conns = db::open_readonly_pool_in(&book_dir, db::READ_POOL_SIZE)?;
                rt_for_db.swap_or_init_db_state(conn, read_conns)
            })();
            install_res?;
            reopen_res
        })
        .await
        .map_err(to_js_error)?;
        finish_json(Ok(book))
    }

    #[doc = "登记已有账本目录。"]
    pub async fn register_existing_book(dir: String) -> Result<JsonValue, JsError> {
        let rt = check_gate("register_existing_book").map_err(to_js_error)?;
        let default_dir = rt.default_data_dir().to_path_buf();
        let boot = rt.current_boot();
        finish_json(
            run_db("register_existing_book", move || {
                data_location::mutable_registry(boot.as_ref())?;
                book_registry::register_existing_book_entry(&default_dir, Path::new(&dir))
            })
            .await,
        )
    }

    #[doc = "切换当前激活账本。"]
    pub async fn switch_book(id: String) -> Result<JsonValue, JsError> {
        let rt = check_gate("switch_book").map_err(to_js_error)?;
        let default_dir = rt.default_data_dir().to_path_buf();
        let boot = rt.current_boot();
        let switched = run_db("switch_book", move || {
            data_location::mutable_registry(boot.as_ref())?;
            book_registry::switch_active_book(&default_dir, &id)
        })
        .await
        .map_err(to_js_error)?;
        crate::agent::teardown_current_agent_sessions(&rt).await;
        finish_json(Ok(switched))
    }

    #[doc = "重命名指定账本。"]
    pub async fn rename_book(id: String, name: String) -> Result<JsonValue, JsError> {
        let rt = check_gate("rename_book").map_err(to_js_error)?;
        let default_dir = rt.default_data_dir().to_path_buf();
        let boot = rt.current_boot();
        finish_json(
            run_db("rename_book", move || {
                data_location::mutable_registry(boot.as_ref())?;
                book_registry::rename_book_entry(&default_dir, &id, &name)
            })
            .await,
        )
    }

    #[doc = "从注册表移除指定账本。"]
    pub async fn remove_book(id: String) -> Result<(), JsError> {
        let rt = check_gate("remove_book").map_err(to_js_error)?;
        let default_dir = rt.default_data_dir().to_path_buf();
        let boot = rt.current_boot();
        finish_unit(
            run_db("remove_book", move || {
                data_location::mutable_registry(boot.as_ref())?;
                book_registry::remove_book_entry(&default_dir, &id)
            })
            .await,
        )
    }
}

#[module]
#[doc = "数据目录位置查看与迁移模块。"]
pub struct LedgerDataLocation;

#[module]
impl LedgerDataLocation {
    #[doc = "查询当前数据目录位置信息。"]
    pub async fn get_data_location_info() -> Result<JsonValue, JsError> {
        let rt = check_gate("get_data_location_info").map_err(to_js_error)?;
        let default_dir = rt.default_data_dir().to_path_buf();
        let boot = rt.current_boot();
        finish_json(
            run_db("get_data_location_info", move || {
                Ok(data_location::gather_info_from_boot(
                    &default_dir,
                    boot.as_ref(),
                ))
            })
            .await,
        )
    }

    #[doc = "校验并提交数据目录迁移变更。"]
    pub async fn submit_data_location_change(
        target_dir: String,
        adopt_existing: bool,
    ) -> Result<JsonValue, JsError> {
        let rt = check_gate("submit_data_location_change").map_err(to_js_error)?;
        let default_dir = rt.default_data_dir().to_path_buf();
        let boot = rt.current_boot();
        finish_json(
            run_db("submit_data_location_change", move || {
                data_location::ensure_relocation_settled(boot.as_ref())?;
                let trimmed = target_dir.trim();
                if trimmed.is_empty() {
                    return Err(AppError::coded(
                        "data-location.dir-required",
                        "目标目录不能为空",
                    ));
                }
                data_location::validate_and_commit(&default_dir, Path::new(trimmed), adopt_existing)
            })
            .await,
        )
    }

    #[doc = "将账本数据目录恢复为默认位置。"]
    pub async fn restore_default_data_location(adopt_existing: bool) -> Result<JsonValue, JsError> {
        let rt = check_gate("restore_default_data_location").map_err(to_js_error)?;
        let default_dir = rt.default_data_dir().to_path_buf();
        let boot = rt.current_boot();
        finish_json(
            run_db("restore_default_data_location", move || {
                data_location::ensure_relocation_settled(boot.as_ref())?;
                data_location::validate_and_commit(&default_dir, &default_dir, adopt_existing)
            })
            .await,
        )
    }
}

#[derive(Debug, Serialize)]
struct AutoBackupSettingsState {
    enabled: bool,
    last_backup_at: Option<String>,
    consecutive_failures: u32,
    failure_alerting: bool,
}

#[module]
#[doc = "数据库备份、恢复与自动备份设置模块。"]
pub struct LedgerBackup;

#[module]
impl LedgerBackup {
    #[doc = "创建手动数据库备份到目标路径。"]
    pub async fn create_backup(target_path: String) -> Result<JsonValue, JsError> {
        let rt = check_gate("create_backup").map_err(to_js_error)?;
        let db = rt.write_handle().map_err(to_js_error)?;
        let app_version = rt.app_version.clone();
        finish_json(
            db.run_raw("create_backup", move |conn| {
                let target = backup::managed_command_target(Path::new(&target_path), conn)?;
                backup::backup_db_to(conn, &target, &app_version, backup::BackupKind::Manual)
            })
            .await,
        )
    }

    #[doc = "从指定备份文件恢复数据库。"]
    pub async fn restore_backup(
        backup_path: String,
        passphrase: Option<String>,
    ) -> Result<JsonValue, JsError> {
        let rt = check_gate("restore_backup").map_err(to_js_error)?;
        let conn = rt.try_db_state().map(|state| state.conn.clone());
        let read_conns = rt.try_db_state().map(|state| state.read_conns.clone());
        let db_dir = rt.effective_db_dir();
        let safety_dir = rt.default_data_dir().to_path_buf();
        finish_json(
            run_db("restore_backup", move || {
                let db_path = db_dir.join(DB_FILE_NAME);
                let expected = backup::expected_schema_version()?;
                let _guard = match &conn {
                    Some(conn) => Some(conn.lock().map_err(|e| AppError::Db(e.to_string()))?),
                    None => None,
                };
                let result = backup::restore_db_from(
                    Path::new(&backup_path),
                    &db_path,
                    &safety_dir,
                    expected,
                    passphrase.as_deref(),
                );
                if result.is_ok()
                    && let Some(read_conns) = &read_conns
                    && let Err(e) = db::placeholderize_read_conn_slots(read_conns)
                {
                    tracing::error!(error = %e, "恢复后读连接换出失败，重启前读命令将持续报错");
                }
                result
            })
            .await,
        )
    }

    #[doc = "读取备份文件元数据与预期 schema 版本。"]
    pub async fn get_backup_meta(path: String) -> Result<JsonValue, JsError> {
        let _rt = check_gate("get_backup_meta").map_err(to_js_error)?;
        finish_json(
            run_db("get_backup_meta", move || {
                let mut summary = backup::probe_backup_meta(Path::new(&path))?;
                summary.expected_schema_version = backup::expected_schema_version().ok();
                Ok(summary)
            })
            .await,
        )
    }

    #[doc = "列出指定目录下属于当前账本作用域的受管备份。"]
    pub async fn list_backups(dir: String) -> Result<JsonValue, JsError> {
        gated_read(
            "list_backups",
            move |conn| match backup::BackupScope::of_conn(conn)? {
                Some(scope) => backup::list_managed_backups(Path::new(&dir), Some(&scope)),
                None => Ok(Vec::new()),
            },
        )
        .await
    }

    #[doc = "计算当前账本的只读指纹。"]
    pub async fn get_book_fingerprint() -> Result<JsonValue, JsError> {
        gated_read("get_book_fingerprint", backup::book_fingerprint_readonly).await
    }

    #[doc = "查询当前设备 ID。"]
    pub async fn get_device_id() -> Result<JsonValue, JsError> {
        gated_read("get_device_id", |conn| Ok(backup::source_device_id(conn))).await
    }

    #[doc = "按保留上限清理指定目录中的受管备份。"]
    pub async fn prune_backups(dir: String, keep: i64) -> Result<JsonValue, JsError> {
        let rt = check_gate("prune_backups").map_err(to_js_error)?;
        let handle = rt.read_handle().map_err(to_js_error)?;
        let result =
            ledger_app_core::read_entry::read_entry("prune_backups", handle, move |conn| {
                let keep = usize::try_from(keep).map_err(|_| {
                    AppError::codedp(
                        "backup.keep-invalid",
                        format!("备份保留上限非法: {keep}"),
                        &[&keep.to_string()],
                    )
                })?;
                match backup::BackupScope::of_conn(conn)? {
                    Some(scope) => {
                        backup::prune_managed_backups(Path::new(&dir), keep, Some(&scope))
                    }
                    None => Ok(backup::PruneResult {
                        kept: 0,
                        deleted: Vec::new(),
                        failed: Vec::new(),
                    }),
                }
            })
            .await
            .map_err(to_js_error)?;
        let emitter: Arc<dyn SignalEmitter> = rt.emitter.clone();
        emit_for(emitter.as_ref(), WriteOp::PruneBackups, WriteEvidence::None);
        finish_json(Ok(result))
    }

    #[doc = "设置自动备份目录，必要时触发首次兜底备份。"]
    pub async fn set_auto_backup_dir(dir: String) -> Result<(), JsError> {
        let rt = check_gate("set_auto_backup_dir").map_err(to_js_error)?;
        let trimmed = dir.trim();
        let normalized = (!trimmed.is_empty()).then(|| trimmed.to_string());
        let claim = {
            let prefs = backup::shared_prefs();
            prefs.set_dir(normalized.clone());
            prefs.claim_first_fallback()
        };
        if normalized.is_none() || !claim {
            return Ok(());
        }
        finish_unit(
            run_db("set_auto_backup_dir", move || {
                let Ok(conn) = rt.write_handle() else {
                    return Ok(());
                };
                let version = rt.app_version.clone();
                let outcome =
                    conn.run_raw_blocking_within("backup.first-fallback", BACKUP_LOCK_TIMEOUT, {
                        move |conn| {
                            let _ = backup::run_first_backup(
                                conn,
                                normalized.as_deref(),
                                &version,
                                chrono::Utc::now(),
                            );
                            Ok(())
                        }
                    });
                if matches!(outcome, LockOutcome::Abandoned) {
                    tracing::warn!("首次兜底等待数据库连接超时，放弃本轮兜底");
                }
                Ok(())
            })
            .await,
        )
    }

    #[doc = "查询自动备份启用状态与失败告警信息。"]
    pub async fn get_auto_backup_state() -> Result<JsonValue, JsError> {
        gated_read("get_auto_backup_state", |conn| {
            let s = backup::get_state(conn)?;
            Ok(AutoBackupSettingsState {
                enabled: s.enabled,
                last_backup_at: s.last_backup_at,
                consecutive_failures: s.consecutive_failures,
                failure_alerting: backup::failure_alerting(s.consecutive_failures),
            })
        })
        .await
    }

    #[doc = "启用或关闭自动备份。"]
    pub async fn set_auto_backup_enabled(enabled: bool) -> Result<(), JsError> {
        let rt = check_gate("set_auto_backup_enabled").map_err(to_js_error)?;
        let db = rt.write_handle().map_err(to_js_error)?;
        finish_unit(
            db.run_raw("set_auto_backup_enabled", move |conn| {
                settings::set(conn, SettingKey::AutoBackupEnabled, &enabled)
            })
            .await,
        )
    }
}

#[derive(Debug, Serialize)]
struct SyncChannelConfigState {
    space_id: String,
    endpoint: String,
    region: String,
    bucket: String,
    prefix: String,
    access_key: String,
    has_secret: bool,
    secret_warning: Option<String>,
    path_style: bool,
    configured: bool,
}

#[derive(Debug, Default, Deserialize)]
struct SyncChannelConfigInput {
    space_id: Option<String>,
    #[serde(default)]
    endpoint: String,
    #[serde(default)]
    region: String,
    #[serde(default)]
    bucket: String,
    #[serde(default)]
    prefix: String,
    #[serde(default)]
    access_key: String,
    #[serde(default)]
    secret_key: String,
    #[serde(default)]
    path_style: bool,
}

#[derive(Debug, Serialize)]
struct SyncStatusState {
    device_id: String,
    channel_configured: bool,
    has_sync_passphrase: bool,
    last_sync_at: Option<String>,
    parked_count: usize,
    library_encrypted: bool,
    last_failure_at: Option<String>,
    last_failure_code: Option<String>,
    consecutive_failures: u32,
    failure_alerting: bool,
}

#[derive(Debug, Serialize)]
struct SyncCheckpointInfoState {
    generation: i64,
    size: u64,
    created_at: String,
}

#[derive(Debug, Serialize)]
struct SyncCheckpointPublished {
    generation: i64,
    size: u64,
    plaintext_mode: bool,
}

#[derive(Debug, Serialize)]
struct SyncBootstrapOutcome {
    generation: i64,
    size: u64,
    reencrypted: bool,
}

struct SegmentRoundConn<'a> {
    lock: &'a SegmentLock<'a>,
    key: u64,
}

impl RoundConn for SegmentRoundConn<'_> {
    fn with_connection<R, F>(&self, use_connection: F) -> AppResult<R>
    where
        F: FnOnce(&Connection) -> AppResult<R>,
    {
        self.lock.with_connection(use_connection)
    }

    fn round_key(&self) -> u64 {
        self.key
    }
}

struct MainConnSegments {
    conn: Arc<Mutex<Connection>>,
}

impl BootstrapConnSegments for MainConnSegments {
    fn with_conn<T>(&self, use_conn: impl FnOnce(&mut Connection) -> AppResult<T>) -> AppResult<T> {
        let hold_started = Instant::now();
        let mut conn = self.conn.lock().map_err(|e| AppError::Db(e.to_string()))?;
        let result = use_conn(&mut conn);
        probe_lock_hold(hold_started.elapsed());
        result
    }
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

fn ensure_secure_endpoint(config: &SyncChannelConfig) -> AppResult<()> {
    let endpoint = config.endpoint.trim();
    if endpoint.is_empty() || endpoint.to_ascii_lowercase().starts_with("https://") {
        return Ok(());
    }
    Err(AppError::coded(
        "sync-channel.endpoint-insecure",
        "同步通道端点必须使用 https 地址",
    ))
}

fn resolve_sync_passphrase(book: Option<&str>, passphrase: Option<String>) -> AppResult<String> {
    let resolved = match passphrase.filter(|p| !p.is_empty()) {
        Some(pass) => pass,
        None => match current_sync_passphrase() {
            Some(pass) if !pass.is_empty() => pass,
            _ => {
                match ledger_app_core::ledger_infra::db::sync_secret_store::load_passphrase(book) {
                    Ok(Some(pass)) if !pass.is_empty() => {
                        remember_sync_passphrase(book, Some(pass.clone()));
                        pass
                    }
                    _ => {
                        return Err(AppError::coded(
                            "sync-channel.passphrase-required",
                            "请设置或输入同步口令后再同步",
                        ));
                    }
                }
            }
        },
    };
    ledger_app_core::ledger_sync_engine::row_sync::validate_unlock_sync_passphrase(&resolved)?;
    Ok(resolved)
}

fn base64url_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i];
        let b1 = if i + 1 < input.len() { input[i + 1] } else { 0 };
        let b2 = if i + 2 < input.len() { input[i + 2] } else { 0 };
        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if i + 1 < input.len() {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        }
        if i + 2 < input.len() {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        }
        i += 3;
    }
    out
}

fn encode_sync_pairing_uri(config: &SyncChannelConfig) -> AppResult<String> {
    ensure_secure_endpoint(config)?;
    let endpoint = config.endpoint.trim();
    let bucket = config.bucket.trim();
    let access_key = config.access_key.trim();
    if endpoint.is_empty()
        || bucket.is_empty()
        || access_key.is_empty()
        || config.secret_key.is_empty()
    {
        return Err(AppError::coded(
            "sync-pairing.config-incomplete",
            "同步通道配置不完整，请先补齐并保存端点、桶名与访问密钥后再导出配对码",
        ));
    }
    let space_id = {
        let trimmed = config.space_id.trim();
        if trimmed.is_empty() {
            DEFAULT_SPACE_ID
        } else {
            trimmed
        }
    };
    let payload = serde_json::json!({
        "space_id": space_id,
        "endpoint": endpoint,
        "region": config.region.trim(),
        "bucket": bucket,
        "prefix": config.prefix.trim(),
        "access_key": access_key,
        "secret_key": config.secret_key,
        "path_style": config.path_style,
    });
    let json_bytes = serde_json::to_vec(&payload)
        .map_err(|e| AppError::Invalid(format!("配对载荷序列化失败: {e}")))?;
    Ok(format!(
        "ledger-sync://pair/v1?payload={}",
        base64url_encode(&json_bytes)
    ))
}

#[module]
#[doc = "同步通道配置、手工同步与检查点模块。"]
pub struct LedgerSyncChannel;

#[module]
impl LedgerSyncChannel {
    #[doc = "查询同步通道状态、设备 ID 与失败计数。"]
    pub async fn get_sync_status() -> Result<JsonValue, JsError> {
        let rt = check_gate("get_sync_status").map_err(to_js_error)?;
        let db = rt.write_handle().map_err(to_js_error)?;
        let db_path = rt.active_db_path();
        finish_json(
            db.run_raw("get_sync_status", move |conn| {
                let consecutive_failures: u32 =
                    settings::get(conn, SettingKey::SyncConsecutiveFailures, 0)?;
                Ok(SyncStatusState {
                    device_id: device_id(conn)?,
                    channel_configured: configured_channel(conn)?.is_some(),
                    has_sync_passphrase: current_sync_passphrase().is_some(),
                    last_sync_at: settings::get(conn, SettingKey::SyncLastSyncAt, None)?,
                    parked_count: 0,
                    library_encrypted: probe_file_kind(&db_path)? == DbFileKind::Encrypted,
                    last_failure_at: settings::get(conn, SettingKey::SyncLastFailureAt, None)?,
                    last_failure_code: settings::get(conn, SettingKey::SyncLastFailureCode, None)?,
                    consecutive_failures,
                    failure_alerting: sync_failure_alerting(consecutive_failures),
                })
            })
            .await,
        )
    }

    #[doc = "立即执行一轮同步通道同步。"]
    pub async fn sync_now(passphrase: Option<String>) -> Result<JsonValue, JsError> {
        let rt = check_gate("sync_now").map_err(to_js_error)?;
        let _conn = Arc::clone(&rt.db_state().map_err(to_js_error)?.conn);
        let book = rt.active_book_id();
        let db = rt.write_handle().map_err(to_js_error)?;
        let emitter: Arc<dyn SignalEmitter> = rt.emitter.clone();
        finish_json(
            write_entry_segmented(
                "sync_now",
                db,
                Some(emitter.as_ref()),
                WriteOp::SyncRound,
                move |lock| {
                    if book.is_none() {
                        return Err(book_unavailable_error().into());
                    }
                    let passphrase = resolve_sync_passphrase(book.as_deref(), passphrase)?;
                    let config = lock
                        .with_connection(configured_channel)?
                        .ok_or_else(not_configured_error)?;
                    let channel = build_channel(&config)?;
                    let pass_clone = passphrase.clone();
                    lock.with_connection(|conn| {
                        if !ledger_app_core::ledger_sync_protocol::device::is_enabled(conn)? {
                            ledger_app_core::ledger_sync_engine::row_sync::validate_new_sync_passphrase(&pass_clone)?;
                            ledger_app_core::ledger_sync_protocol::device::set_enabled(conn, true)?;
                            ledger_app_core::ledger_sync_protocol::dirty::mark_all_existing_rows(conn)?;
                        }
                        Ok(())
                    })?;
                    let locks = SegmentRoundConn { lock, key: 0 };
                    let report = channel.run_row_round_segmented(
                        &locks,
                        &passphrase,
                        &ledger_app_core::ledger_sync_engine::envelope::EnvelopeParams::default(),
                    )?;
                    lock.with_connection(|conn| {
                        settings::set(conn, SettingKey::SyncLastSyncAt, &db::now_iso())?;
                        settings::set(conn, SettingKey::SyncConsecutiveFailures, &0u32)
                    })?;
                    let _ = store_sync_passphrase(&passphrase, book.as_deref());
                    let changed = report.applied > 0 || report.deleted > 0;
                    Ok(Outcome::Evidenced(
                        serde_json::json!({
                            "uploaded_segments": report.uploaded_segments,
                            "downloaded_segments": report.downloaded_segments,
                            "applied": report.applied,
                            "deleted": report.deleted,
                            "skipped": report.skipped,
                        }),
                        WriteEvidence::LedgerApplied(changed),
                    ))
                },
            )
            .await,
        )
    }

    #[doc = "清除本账本保存的同步口令。"]
    pub async fn clear_sync_passphrase() -> Result<(), JsError> {
        let rt = check_gate("clear_sync_passphrase").map_err(to_js_error)?;
        let book = rt.active_book_id();
        finish_unit(
            run_db("clear_sync_passphrase", move || {
                ledger_app_core::ledger_sync_engine::clear_sync_passphrase(book.as_deref());
                Ok(())
            })
            .await,
        )
    }

    #[doc = "查询待人工处理的同步暂存操作列表。"]
    pub async fn get_parked_ops() -> Result<JsonValue, JsError> {
        gated_read(
            "get_parked_ops",
            |_conn| Ok(Vec::<serde_json::Value>::new()),
        )
        .await
    }

    #[doc = "导出当前已保存的同步通道配对 URI（仅含通道配置，不含同步口令）。"]
    pub async fn export_sync_pairing_uri() -> Result<String, JsError> {
        let rt = check_gate("export_sync_pairing_uri").map_err(to_js_error)?;
        let read_conn = rt.read_handle().map_err(to_js_error)?;
        let config =
            ledger_app_core::read_entry::read_entry("export_sync_pairing_uri", read_conn, |conn| {
                let mut cfg = configured_channel(conn)?.ok_or_else(not_configured_error)?;
                apply_remembered_secret(&mut cfg);
                Ok(cfg)
            })
            .await
            .map_err(to_js_error)?;
        encode_sync_pairing_uri(&config).map_err(to_js_error)
    }

    #[doc = "查询当前同步通道配置及密钥状态。"]
    pub async fn get_sync_channel_config() -> Result<JsonValue, JsError> {
        gated_read("get_sync_channel_config", |conn| {
            Ok(match configured_channel_stored(conn)? {
                Some(config) => {
                    let mut effective = config.clone();
                    apply_remembered_secret(&mut effective);
                    let has_secret = !effective.secret_key.is_empty();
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

    #[doc = "校验并保存同步通道配置。"]
    pub async fn set_sync_channel_config(config: JsonValue) -> Result<(), JsError> {
        let rt = check_gate("set_sync_channel_config").map_err(to_js_error)?;
        let config: SyncChannelConfigInput = from_json(config).map_err(to_js_error)?;
        let book = rt.active_book_id();
        let db = rt.write_handle().map_err(to_js_error)?;
        finish_unit(
            run_db("set_sync_channel_config", move || {
                let mut config = normalize_channel_config(config);
                ensure_secure_endpoint(&config)?;
                let input_secret = config.secret_key.clone();
                db.run_raw_blocking("set_sync_channel_config", move |conn| {
                    let mut effective = config.clone();
                    apply_remembered_secret(&mut effective);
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
            .await,
        )
    }

    #[doc = "探测同步通道配置连通性。"]
    pub async fn test_sync_channel_connection(config: JsonValue) -> Result<(), JsError> {
        let _rt = check_gate("test_sync_channel_connection").map_err(to_js_error)?;
        let config: SyncChannelConfigInput = from_json(config).map_err(to_js_error)?;
        finish_unit(
            run_db("test_sync_channel_connection", move || {
                let mut config = normalize_channel_config(config);
                ensure_secure_endpoint(&config)?;
                apply_remembered_secret(&mut config);
                probe_channel(&config)
            })
            .await,
        )
    }

    #[doc = "查询远端同步通道最新检查点信息。"]
    pub async fn get_sync_channel_checkpoint() -> Result<JsonValue, JsError> {
        let rt = check_gate("get_sync_channel_checkpoint").map_err(to_js_error)?;
        let read_conn = rt.read_handle().map_err(to_js_error)?;
        let config = ledger_app_core::read_entry::read_entry(
            "get_sync_channel_checkpoint",
            read_conn,
            |conn| configured_channel(conn)?.ok_or_else(not_configured_error),
        )
        .await
        .map_err(to_js_error)?;
        finish_json(
            run_db("get_sync_channel_checkpoint", move || {
                let channel = build_channel(&config)?;
                Ok(channel
                    .peek_latest_row_checkpoint()?
                    .map(|p| SyncCheckpointInfoState {
                        generation: p.generation,
                        size: p.size,
                        created_at: p.created_at,
                    }))
            })
            .await,
        )
    }

    #[doc = "创建并上传当前账本的同步检查点。"]
    pub async fn publish_sync_checkpoint(passphrase: Option<String>) -> Result<JsonValue, JsError> {
        let rt = check_gate("publish_sync_checkpoint").map_err(to_js_error)?;
        let read_conn = rt.read_handle().map_err(to_js_error)?;
        let db = rt.write_handle().map_err(to_js_error)?;
        let book = rt.active_book_id();
        let config =
            ledger_app_core::read_entry::read_entry("publish_sync_checkpoint", read_conn, |conn| {
                configured_channel(conn)?.ok_or_else(not_configured_error)
            })
            .await
            .map_err(to_js_error)?;
        finish_json(
            run_db("publish_sync_checkpoint", move || {
                if book.is_none() {
                    return Err(book_unavailable_error());
                }
                let channel = build_channel(&config)?;
                let passphrase = resolve_sync_passphrase(book.as_deref(), passphrase)?;
                let prepared = db.run_raw_blocking(
                    "publish_sync_checkpoint",
                    ledger_app_core::ledger_sync_engine::row_sync::prepare_row_checkpoint_snapshot,
                )?;
                let shard = channel.upload_prepared_row_checkpoint(
                    prepared.dev_id(),
                    prepared.path(),
                    &passphrase,
                    &ledger_app_core::ledger_sync_engine::envelope::EnvelopeParams::default(),
                )?;
                let _ = store_sync_passphrase(&passphrase, book.as_deref());
                Ok(SyncCheckpointPublished {
                    generation: shard.generation,
                    size: shard.size,
                    plaintext_mode: false,
                })
            })
            .await,
        )
    }

    #[doc = "从同步通道检查点引导恢复本地账本。"]
    pub async fn bootstrap_sync_from_channel(
        passphrase: Option<String>,
    ) -> Result<JsonValue, JsError> {
        let rt = check_gate("bootstrap_sync_from_channel").map_err(to_js_error)?;
        let read_conn = rt.read_handle().map_err(to_js_error)?;
        let config = ledger_app_core::read_entry::read_entry(
            "bootstrap_sync_from_channel",
            read_conn,
            |conn| configured_channel(conn)?.ok_or_else(not_configured_error),
        )
        .await
        .map_err(to_js_error)?;
        let conn = Arc::clone(&rt.db_state().map_err(to_js_error)?.conn);
        let db_path = rt.active_db_path();
        let book = rt.active_book_id();
        finish_json(
            run_db("bootstrap_sync_from_channel", move || {
                let channel = build_channel(&config)?;
                let resolved = resolve_sync_passphrase(book.as_deref(), passphrase)?;
                let segments = MainConnSegments { conn };
                let outcome = channel.bootstrap_row_sync_from_channel(
                    &segments,
                    &db_path,
                    Some(resolved.as_str()),
                )?;
                let _ = store_sync_passphrase(&resolved, book.as_deref());
                Ok(SyncBootstrapOutcome {
                    generation: outcome.generation,
                    size: outcome.size,
                    reencrypted: outcome.reencrypted,
                })
            })
            .await,
        )
    }
}

#[derive(Debug, Serialize)]
struct LogLevelState {
    level: String,
}

#[derive(Debug, Serialize)]
struct BaseCurrencyState {
    code: String,
}

#[module]
#[doc = "日志级别与本位币设置模块。"]
pub struct LedgerSettings;

#[module]
impl LedgerSettings {
    #[doc = "查询当前持久化的日志级别。"]
    pub async fn get_log_level() -> Result<JsonValue, JsError> {
        gated_read("get_log_level", |conn| {
            let level = logger::persisted_level(conn);
            Ok(LogLevelState {
                level: level.directive().to_string(),
            })
        })
        .await
    }

    #[doc = "设置并持久化日志级别。"]
    pub async fn set_log_level(level: String) -> Result<(), JsError> {
        let rt = check_gate("set_log_level").map_err(to_js_error)?;
        let db = rt.write_handle().map_err(to_js_error)?;
        finish_unit(
            db.run_raw("set_log_level", move |conn| {
                logger::set_persisted_level(conn, &level)
            })
            .await,
        )
    }

    #[doc = "查询当前本位币 ISO 代码。"]
    pub async fn get_base_currency() -> Result<JsonValue, JsError> {
        gated_read("get_base_currency", |conn| {
            Ok(BaseCurrencyState {
                code: current_base_currency(conn)?,
            })
        })
        .await
    }

    #[doc = "设置当前本位币 ISO 代码。"]
    pub async fn set_base_currency(code: String) -> Result<JsonValue, JsError> {
        gated_write("set_base_currency", WriteOp::SetBaseCurrency, move |conn| {
            ledger_app_core::ledger_currencies::set_base_currency(conn, &code)?;
            Ok(Outcome::Silent(BaseCurrencyState { code }))
        })
        .await
    }
}

#[cfg(all(test, not(any(target_os = "android", target_os = "ios"))))]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::lock_runtime_surface;
    use crate::support::{AGENT_APPROVAL_REQUEST_EVENT, NativeEventBus};
    use axum::body::Body;
    use axum::http::{Method, Request, StatusCode};
    use ledger_app_core::api_server::{SessionWriteMode, build_router};
    use ledger_app_core::runtime::{AppPaths, AppRuntime, BootPhase};
    use std::fs;
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};
    use tower::ServiceExt;

    #[test]
    fn lock_runtime_surface_locks_gate_revokes_session_tokens_and_denies_pending_approvals() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!(
            "ledger-native-lock-surface-{}-{nanos}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let bus = Arc::new(NativeEventBus::new());
        let app_rt = Arc::new(AppRuntime::new(
            AppPaths {
                default_data_dir: root.clone(),
                log_dir: root.join("logs"),
            },
            "0.1.0",
            bus.clone(),
            bus.clone(),
            bus.clone(),
        ));
        assert_eq!(app_rt.initialize().unwrap(), BootPhase::Ready);

        let callback_bus = Arc::clone(&bus);
        app_rt.write_gate.set_callback(Some(Arc::new(move |req| {
            callback_bus.push_approval_request(&req);
        })));
        app_rt
            .session_tokens
            .set_active_book_fingerprint(Some("fp-lock-test".to_owned()));
        let token = app_rt.session_tokens.issue("sess-lock-1", "fp-lock-test");
        app_rt
            .session_tokens
            .set_write_mode("sess-lock-1", SessionWriteMode::Confirm);

        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let router = build_router(app_rt.api_state().unwrap());
            let cursor = bus.latest_seq();
            let r_pending = router.clone();
            let t_pending = token.clone();
            let pending = tokio::spawn(async move {
                r_pending
                    .oneshot(
                        Request::builder()
                            .method(Method::POST)
                            .uri("/api/v1/accounts")
                            .header("Host", "127.0.0.1:9527")
                            .header("Authorization", format!("Bearer {t_pending}"))
                            .header("Content-Type", "application/json")
                            .body(Body::from(
                                serde_json::json!({
                                    "name": "锁前",
                                    "type": "cash",
                                    "currency_code": "CNY",
                                    "initial_balance_cents": 0,
                                })
                                .to_string(),
                            ))
                            .unwrap(),
                    )
                    .await
                    .unwrap()
            });
            let ev = bus.wait_events_after(cursor, 2_000).await;
            assert!(
                ev.events
                    .iter()
                    .any(|e| e.event == AGENT_APPROVAL_REQUEST_EVENT)
            );

            lock_runtime_surface(&app_rt).await.unwrap();

            assert!(app_rt.gate.is_locked());
            assert_eq!(app_rt.session_tokens.active_count(), 0);
            assert_eq!(app_rt.write_gate.pending_count(), 0);
            let denied = pending.await.unwrap();
            assert_eq!(denied.status(), StatusCode::FORBIDDEN);

            let after_lock = router
                .oneshot(
                    Request::builder()
                        .uri("/api/v1/accounts")
                        .header("Host", "127.0.0.1:9527")
                        .header("Authorization", format!("Bearer {token}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(after_lock.status(), StatusCode::UNAUTHORIZED);
        });

        let _ = fs::remove_dir_all(&root);
    }

    fn xml_escape(s: &str) -> String {
        s.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
    }

    async fn spawn_local_s3() -> String {
        use axum::extract::{Path as AxumPath, Query, State};
        use axum::http::header::CONTENT_TYPE;
        use axum::response::IntoResponse;
        use axum::routing::{get, put};
        use std::collections::BTreeMap;
        use std::sync::Mutex;

        type Store = Arc<Mutex<BTreeMap<String, Vec<u8>>>>;

        async fn list_or_get_root(
            State(store): State<Store>,
            AxumPath(_bucket): AxumPath<String>,
            Query(params): Query<BTreeMap<String, String>>,
        ) -> impl IntoResponse {
            let prefix = params.get("prefix").cloned().unwrap_or_default();
            let keys: Vec<String> = store
                .lock()
                .unwrap()
                .keys()
                .filter(|k| k.starts_with(&prefix))
                .cloned()
                .collect();
            let mut xml = format!(
                r#"<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>ledger-test</Name><Prefix>{}</Prefix><IsTruncated>false</IsTruncated>"#,
                xml_escape(&prefix)
            );
            for key in keys {
                xml.push_str("<Contents><Key>");
                xml.push_str(&xml_escape(&key));
                xml.push_str("</Key><Size>0</Size></Contents>");
            }
            xml.push_str("</ListBucketResult>");
            (StatusCode::OK, [(CONTENT_TYPE, "application/xml")], xml)
        }

        async fn get_object(
            State(store): State<Store>,
            AxumPath((_bucket, key)): AxumPath<(String, String)>,
        ) -> impl IntoResponse {
            match store.lock().unwrap().get(&key).cloned() {
                Some(bytes) => (StatusCode::OK, bytes).into_response(),
                None => (
                    StatusCode::NOT_FOUND,
                    [(CONTENT_TYPE, "application/xml")],
                    "<Error><Code>NoSuchKey</Code><Message>Not Found</Message></Error>".to_string(),
                )
                    .into_response(),
            }
        }

        async fn put_object(
            State(store): State<Store>,
            AxumPath((_bucket, key)): AxumPath<(String, String)>,
            body: axum::body::Bytes,
        ) -> impl IntoResponse {
            store.lock().unwrap().insert(key, body.to_vec());
            StatusCode::OK
        }

        let store: Store = Arc::new(Mutex::new(BTreeMap::new()));
        let app = axum::Router::new()
            .route("/{bucket}", get(list_or_get_root))
            .route("/{bucket}/", get(list_or_get_root))
            .route("/{bucket}/{*key}", put(put_object).get(get_object))
            .with_state(store);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        format!("http://{addr}")
    }

    #[test]
    fn sync_channel_checkpoint_query_and_bootstrap_use_row_sync_v3() {
        use super::{LedgerSyncChannel, SettingKey, SyncChannelConfig, build_channel, settings};
        use crate::support::set_runtime;
        use ledger_app_core::ledger_infra::db::{new_uuid, open_connection_in};
        use ledger_app_core::ledger_sync_engine::envelope::EnvelopeParams;
        use ledger_app_core::ledger_sync_engine::row_sync::prepare_row_checkpoint_snapshot;
        use ledger_app_core::ledger_sync_protocol::device;

        let rt = tokio::runtime::Runtime::new().unwrap();
        let endpoint = rt.block_on(spawn_local_s3());
        let config = SyncChannelConfig {
            space_id: "native-v3".to_string(),
            endpoint,
            region: "us-east-1".to_string(),
            bucket: "ledger-test".to_string(),
            prefix: String::new(),
            access_key: "ak".to_string(),
            secret_key: "sk".to_string(),
            path_style: true,
        };
        let channel = build_channel(&config).unwrap();
        let pass = "native v3 passphrase";
        let params = EnvelopeParams {
            kdf_iterations: 1000,
        };

        let root = std::env::temp_dir().join(format!("ledger-native-v3-cp-{}", new_uuid()));
        let dir_a = root.join("a");
        let dir_b = root.join("b");
        fs::create_dir_all(&dir_a).unwrap();
        fs::create_dir_all(&dir_b).unwrap();

        let conn_a = open_connection_in(&dir_a).unwrap();
        conn_a
            .execute(
                "UPDATE sync_state SET enabled = 1, device_id = 'dev-native-a' WHERE id = 1",
                [],
            )
            .unwrap();
        conn_a
            .execute(
                "INSERT INTO accounts (id, name, type, currency_code, initial_balance_cents, device_id, created_at, updated_at) \
                 VALUES ('acc-n1', '原生账户', 'cash', 'CNY', 25000, 'dev-native-a', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
        let prepared = prepare_row_checkpoint_snapshot(&conn_a).unwrap();
        let published = channel
            .upload_prepared_row_checkpoint(prepared.dev_id(), prepared.path(), pass, &params)
            .unwrap();
        assert_eq!(published.generation, 1);

        let bus = Arc::new(NativeEventBus::new());
        let app_rt = Arc::new(AppRuntime::new(
            AppPaths {
                default_data_dir: dir_b.clone(),
                log_dir: dir_b.join("logs"),
            },
            "0.1.0",
            bus.clone(),
            bus.clone(),
            bus,
        ));
        assert_eq!(app_rt.initialize().unwrap(), BootPhase::Ready);
        {
            let db_state = app_rt.db_state().unwrap();
            let guard = db_state.conn.lock().unwrap();
            settings::set(&guard, SettingKey::SyncChannelConfig, &config).unwrap();
        }
        set_runtime(Arc::clone(&app_rt)).unwrap();

        rt.block_on(async {
            let peeked = LedgerSyncChannel::get_sync_channel_checkpoint()
                .await
                .expect("v3 检查点查询必须成功");
            assert_eq!(peeked["generation"].as_i64(), Some(published.generation));
            assert_eq!(peeked["size"].as_u64(), Some(published.size));
            assert_eq!(
                peeked["created_at"].as_str(),
                Some(published.created_at.as_str())
            );

            let outcome = LedgerSyncChannel::bootstrap_sync_from_channel(Some(pass.to_string()))
                .await
                .expect("v3 检查点引导必须成功");
            assert_eq!(outcome["generation"].as_i64(), Some(1));
            assert_eq!(outcome["size"].as_u64(), Some(published.size));
            assert_eq!(outcome["reencrypted"].as_bool(), Some(false));
        });

        let db_state = app_rt.db_state().unwrap();
        let guard = db_state.conn.lock().unwrap();
        let acc_count: i64 = guard
            .query_row(
                "SELECT COUNT(*) FROM accounts WHERE id = 'acc-n1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(acc_count, 1);
        let dev_b = device::device_id(&guard).unwrap();
        assert_ne!(dev_b, "dev-native-a");
        drop(guard);
        drop(app_rt);
        drop(conn_a);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn encode_sync_pairing_uri_enforces_https_and_excludes_passphrase() {
        use super::{SyncChannelConfig, encode_sync_pairing_uri};

        let insecure = SyncChannelConfig {
            space_id: "default".to_string(),
            endpoint: "http://s3.example.com".to_string(),
            region: "auto".to_string(),
            bucket: "b".to_string(),
            prefix: String::new(),
            access_key: "ak".to_string(),
            secret_key: "sk".to_string(),
            path_style: false,
        };
        assert!(encode_sync_pairing_uri(&insecure).is_err());

        let valid = SyncChannelConfig {
            endpoint: "https://s3.example.com".to_string(),
            ..insecure
        };
        let uri = encode_sync_pairing_uri(&valid).unwrap();
        let payload = uri
            .strip_prefix("ledger-sync://pair/v1?payload=")
            .expect("URI 前缀须为 ledger-sync://pair/v1?payload=");
        assert!(!payload.contains("passphrase"));
        assert!(!payload.contains('='));
    }
}
