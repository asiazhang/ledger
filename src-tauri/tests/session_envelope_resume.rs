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

use std::sync::Arc;

use ledger_app_core::runtime::{AppPaths, AppRuntime};
use ledger_infra::db::{self, encryption, run_db};
use ledger_infra::events::{EventSink, SignalEmitter};
use ledger_integration_test_support::{ScratchDir, isolate_home};
use ledger_market_sync::{BackfillProgressEmitter, ProgressEmitter, SyncProgress};
use ledger_sync_engine::SessionEnvelope;

struct NoopSink;

impl SignalEmitter for NoopSink {
    fn post(&self, _event: &'static str) {}
}

impl EventSink for NoopSink {
    fn emit_usize(&self, _event: &'static str, _payload: usize) {}
}

impl ProgressEmitter for NoopSink {
    fn emit_progress(&self, _progress: SyncProgress) {}
}

impl BackfillProgressEmitter for NoopSink {
    fn emit_backfill_progress(&self, _progress: SyncProgress) {}
}

fn make_runtime(dir: &ScratchDir) -> Arc<AppRuntime> {
    let sink = Arc::new(NoopSink);
    Arc::new(AppRuntime::new(
        AppPaths {
            default_data_dir: dir.path().to_path_buf(),
            log_dir: dir.join("logs"),
        },
        env!("CARGO_PKG_VERSION"),
        sink.clone(),
        sink.clone(),
        sink,
    ))
}

fn locked_encrypted_runtime(tag: &str, passphrase: &str) -> (Arc<AppRuntime>, ScratchDir) {
    let dir = ScratchDir::new(&format!("sessionenv-it-{tag}"));
    let rt = make_runtime(&dir);
    rt.register_boot(db::data_location::boot(&dir));
    rt.gate.set_locked(true);
    let db_path = dir.join(db::data_location::DB_FILE_NAME);
    drop(db::open_db_in(&dir).unwrap());
    encryption::enable_encryption_for_file(&db_path, passphrase).unwrap();
    rt.placeholder_db().unwrap();
    (rt, dir)
}

fn failed_runtime() -> (Arc<AppRuntime>, ScratchDir) {
    let dir = ScratchDir::new("sessionenv-it-failed");
    let rt = make_runtime(&dir);
    rt.register_boot(db::data_location::boot(&dir));
    rt.boot_gate.set_failed(None);
    rt.placeholder_db().unwrap();
    (rt, dir)
}

async fn unlock(rt: &AppRuntime, passphrase: &str) -> ledger_infra::error::Result<()> {
    let db_path = rt.active_db_path();
    let pass = passphrase.to_string();
    let (conn, read_conn) = run_db("unlock_encryption_core", move || {
        let conn = encryption::unlock_db_file(&db_path, &pass)?;
        let read_conn = db::open_connection_readonly_with_passphrase(&db_path, &pass)?;
        Ok((conn, read_conn))
    })
    .await?;
    ledger_sync_engine::load_sync_secret(&conn, rt.active_book_id().as_deref());
    rt.resume_business_surface(
        SessionEnvelope::Encrypted(passphrase.to_string()),
        conn,
        read_conn,
    )
}

async fn reset_after_forgotten_passphrase(rt: &AppRuntime) -> ledger_infra::error::Result<String> {
    let db_path = rt.active_db_path();
    let bak_path = db_path.with_extension("db.bak");
    let (conn, read_conn) = run_db("reset_after_forgotten_passphrase", move || {
        let conn = encryption::reset_encrypted_db_file(&db_path)?;
        let read_conn = db::open_connection_readonly(&db_path)?;
        Ok((conn, read_conn))
    })
    .await?;
    let reset_book = rt.active_book_id();
    let _ = run_db("clear_sync_secret_after_reset", move || {
        ledger_sync_engine::clear_sync_secret(reset_book.as_deref());
        Ok(())
    })
    .await;
    rt.resume_business_surface(SessionEnvelope::Plaintext, conn, read_conn)?;
    Ok(bak_path.to_string_lossy().into_owned())
}

#[tokio::test(flavor = "multi_thread")]
async fn resume_surfaces_declare_session_envelope_in_signature() {
    isolate_home();

    {
        let (rt, _dir) = locked_encrypted_runtime("unlock", "解锁主口令");
        unlock(&rt, "解锁主口令").await.expect("解锁应成功");
        assert_eq!(
            SessionEnvelope::current(),
            SessionEnvelope::Encrypted("解锁主口令".into()),
            "解锁成功后本会话信封应记入密文形态（resume 签名声明，自动轮次据此封包）"
        );
    }

    {
        let (rt, _dir) = locked_encrypted_runtime("forgot-reset", "待重置主口令");
        let bak_path = reset_after_forgotten_passphrase(&rt)
            .await
            .expect("忘记口令重置应成功");
        assert!(
            bak_path.ends_with("ledger.db.bak"),
            "忘记口令重置应回传副本路径: {bak_path}"
        );
        assert_eq!(
            SessionEnvelope::current(),
            SessionEnvelope::Plaintext,
            "忘记口令重置后本会话信封应记入明文形态（新库是明文空库、形态已知，\
             不再清空等待重新记入）"
        );
    }

    {
        let (rt, _dir) = failed_runtime();
        SessionEnvelope::remember(SessionEnvelope::Encrypted("旧会话口令".into()));
        let bak_path = rt
            .reset_after_startup_failure()
            .await
            .expect("启动失败重置应成功");
        assert!(
            bak_path.ends_with("ledger.db.bak"),
            "启动失败重置应回传副本路径: {bak_path}"
        );
        assert_eq!(
            SessionEnvelope::current(),
            SessionEnvelope::Plaintext,
            "启动失败重置后本会话信封应记入明文形态（新库是明文空库，声明的不变量）"
        );
    }
}
