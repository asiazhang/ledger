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

use std::path::Path;
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};

use ledger_app_core::read_entry::{read_entry, read_entry_on_write};
use ledger_app_core::runtime::{AppPaths, AppRuntime};
use ledger_app_core::write_entry::{Outcome, write_entry};
use ledger_backup::{BackupKind, backup_db_to, expected_schema_version, restore_db_from};
use ledger_infra::db::{self, encryption, run_db};
use ledger_infra::events::{EventSink, SignalEmitter};
use ledger_infra::signals::{WriteEvidence, WriteOp};
use ledger_integration_test_support::{ScratchDir, isolate_home};
use ledger_market_sync::{BackfillProgressEmitter, ProgressEmitter, SyncProgress};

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

fn readonly_runtime(tag: &str, locked: bool) -> (Arc<AppRuntime>, ScratchDir) {
    let dir = ScratchDir::new(&format!("readonly-it-{tag}"));
    ledger_app_core::hooks::install_transaction_wiring();
    ledger_accounts::balance::install_balance_refresh_hook();
    let sink = Arc::new(NoopSink);
    let rt = Arc::new(AppRuntime::new(
        AppPaths {
            default_data_dir: dir.path().to_path_buf(),
            log_dir: dir.join("logs"),
        },
        env!("CARGO_PKG_VERSION"),
        sink.clone(),
        sink.clone(),
        sink,
    ));
    rt.register_boot(db::data_location::boot(&dir));
    let (conn, read_conn) = (
        db::open_connection_in(&dir).unwrap(),
        db::open_connection_readonly_in(&dir).unwrap(),
    );
    rt.swap_or_init_db_state(conn, read_conn).unwrap();
    rt.gate.set_locked(locked);
    (rt, dir)
}

async fn seed_account(rt: &AppRuntime, name: &str, cents: i64) -> String {
    let input = ledger_accounts::AccountInput {
        name: name.into(),
        kind: ledger_accounts::AccountType::Cash,
        currency_code: "CNY".into(),
        initial_balance_cents: Some(cents),
        credit_limit_cents: None,
        statement_day: None,
        due_day: None,
    };
    write_entry(
        "create_account",
        rt.write_handle().unwrap(),
        Some(rt.emitter.as_ref()),
        WriteOp::CreateAccount,
        move |conn| {
            let id = ledger_accounts::create_account(conn, input)?;
            Ok(Outcome::Evidenced(id, WriteEvidence::None))
        },
    )
    .await
    .expect("建户应成功")
}

async fn list_accounts(
    rt: &AppRuntime,
) -> ledger_infra::error::Result<Vec<ledger_accounts::Account>> {
    read_entry(
        "list_accounts",
        rt.read_handle().unwrap(),
        ledger_accounts::list_accounts,
    )
    .await
}

async fn list_accounts_within(rt: &AppRuntime, limit: Duration) -> Vec<ledger_accounts::Account> {
    tokio::time::timeout(limit, list_accounts(rt))
        .await
        .expect("读命令应在限时内返回（读不得被写者闸门无界阻挡）")
        .expect("读命令应成功（读连接应指向真实库）")
}

async fn dashboard_overview(
    rt: &AppRuntime,
) -> ledger_infra::error::Result<ledger_dashboard::DashboardOverview> {
    read_entry_on_write(
        "dashboard_overview",
        rt.write_handle().unwrap(),
        ledger_dashboard::query_dashboard_overview,
    )
    .await
}

async fn create_backup(rt: &AppRuntime, target: &Path) -> ledger_infra::error::Result<()> {
    let target = target.to_path_buf();
    let version = rt.app_version.clone();
    rt.write_handle()
        .unwrap()
        .run_raw("create_backup", move |conn| {
            backup_db_to(conn, &target, &version, BackupKind::Manual)?;
            Ok(())
        })
        .await
}

async fn restore_backup(rt: &AppRuntime, backup_path: &Path) -> ledger_infra::error::Result<()> {
    let backup_path = backup_path.to_path_buf();
    let db_path = rt.active_db_path();
    let safety_dir = rt.default_data_dir().to_path_buf();
    let state = rt.db_state().unwrap();
    let conn = state.conn.clone();
    run_db("restore_backup", move || {
        let expected = expected_schema_version()?;
        let _guard = conn.lock().unwrap();
        restore_db_from(&backup_path, &db_path, &safety_dir, expected, None)
    })
    .await?;
    rt.detach_read_conn();
    Ok(())
}

async fn enable_encryption(rt: &AppRuntime, passphrase: &str) -> ledger_infra::error::Result<()> {
    let db_path = rt.active_db_path();
    let pass = passphrase.to_string();
    run_db("enable_encryption", move || {
        encryption::enable_encryption_for_file(&db_path, &pass)
    })
    .await?;
    rt.detach_read_conn();
    Ok(())
}

async fn unlock_encryption(rt: &AppRuntime, passphrase: &str) -> ledger_infra::error::Result<()> {
    let db_path = rt.active_db_path();
    let pass = passphrase.to_string();
    let (conn, read_conn) = run_db("unlock_encryption_core", move || {
        let conn = encryption::unlock_db_file(&db_path, &pass)?;
        let read_conn = db::open_connection_readonly_with_passphrase(&db_path, &pass)?;
        Ok((conn, read_conn))
    })
    .await?;
    rt.resume_business_surface(
        ledger_sync_engine::SessionEnvelope::Encrypted(passphrase.to_string()),
        conn,
        read_conn,
    )
}

#[tokio::test(flavor = "multi_thread")]
async fn read_returns_while_long_write_holds_connection_lock() {
    isolate_home();
    let (rt, _dir) = readonly_runtime("ro-blocking", false);
    seed_account(&rt, "已提交账户", 12_345).await;

    let write_conn = rt.db_state().unwrap().conn.clone();
    let (locked_tx, locked_rx) = mpsc::channel::<()>();
    let (read_done_tx, read_done_rx) = mpsc::channel::<()>();
    let writer = std::thread::spawn(move || {
        let conn = write_conn.lock().unwrap();
        conn.execute_batch("BEGIN IMMEDIATE").unwrap();
        locked_tx.send(()).unwrap();
        let _ = read_done_rx.recv_timeout(Duration::from_secs(10));
        conn.execute_batch("ROLLBACK").unwrap();
    });
    locked_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("写事务应在限时内在途");

    let started = Instant::now();
    let rows = list_accounts_within(&rt, Duration::from_secs(2)).await;
    assert!(
        started.elapsed() < Duration::from_secs(2),
        "读应在写事务在途时即时返回，实际耗时 {:?}",
        started.elapsed()
    );
    assert_eq!(rows.len(), 1, "应读到当前已提交数据（不含在途写入）");
    assert_eq!(rows[0].name, "已提交账户");

    read_done_tx
        .send(())
        .expect("读完成信号应可送达（写线程不应提前收场）");
    writer.join().expect("写事务线程应正常收尾");
}

#[tokio::test(flavor = "multi_thread")]
async fn lazy_write_read_command_stays_on_write_connection() {
    isolate_home();
    let (rt, _dir) = readonly_runtime("ro-lazy-write", false);
    let overview = dashboard_overview(&rt).await.expect("仪表盘应可读");
    let _ = overview;
    seed_account(&rt, "缓存失效账户", 999).await;
    dashboard_overview(&rt)
        .await
        .expect("缓存失效后的仪表盘读应成功（甄别路由到写连接，不得走只读连接）");
}

#[tokio::test(flavor = "multi_thread")]
async fn unlock_swaps_in_read_connection_pair() {
    isolate_home();
    let (rt, dir) = readonly_runtime("ro-unlock", true);
    let db_path = dir.join(db::data_location::DB_FILE_NAME);
    drop(db::open_db_in(&dir).unwrap());
    encryption::enable_encryption_for_file(&db_path, "主口令").unwrap();
    rt.placeholder_db().unwrap();

    unlock_encryption(&rt, "主口令").await.expect("解锁应成功");

    seed_account(&rt, "解锁后账户", 5_000).await;
    let rows = list_accounts_within(&rt, Duration::from_secs(2)).await;
    let names: Vec<&str> = rows.iter().map(|a| a.name.as_str()).collect();
    assert_eq!(names, vec!["解锁后账户"], "解锁后读连接应读到真实库数据");
}

#[tokio::test(flavor = "multi_thread")]
async fn file_replacement_swaps_read_conn_out_then_reboot_swaps_pair_back_in() {
    isolate_home();
    let (rt, dir) = readonly_runtime("ro-replace", false);
    let db_path = dir.join(db::data_location::DB_FILE_NAME);

    let target = dir.join("manual-backup.zip");
    seed_account(&rt, "备份时账户", 1_000).await;
    create_backup(&rt, &target).await.expect("备份应成功");
    seed_account(&rt, "备份后账户", 2_000).await;

    restore_backup(&rt, &target).await.expect("恢复应成功");
    let stale_read = tokio::time::timeout(Duration::from_secs(2), list_accounts(&rt))
        .await
        .expect("换出后读命令应即时返回（不被写者闸门阻挡）");
    assert!(
        stale_read.is_err(),
        "恢复后、重引导前读连接应已换出：读必须报错而非拿到旧库数据，实际 {stale_read:?}"
    );

    rt.restart().await.expect("重引导应成功");
    let rows = list_accounts_within(&rt, Duration::from_secs(2)).await;
    let names: Vec<&str> = rows.iter().map(|a| a.name.as_str()).collect();
    assert_eq!(
        names,
        vec!["备份时账户"],
        "重引导后读连接应读到恢复结果（新库文件成对换入）"
    );

    enable_encryption(&rt, "新口令")
        .await
        .expect("加密转换应成功");
    assert_eq!(
        encryption::probe_file_kind(&db_path).unwrap(),
        encryption::DbFileKind::Encrypted,
        "转换产物应为密文库"
    );
    let stale_read = tokio::time::timeout(Duration::from_secs(2), list_accounts(&rt))
        .await
        .expect("换出后读命令应即时返回（不被写者闸门阻挡）");
    assert!(
        stale_read.is_err(),
        "转换后、重引导前读连接应已换出：读必须报错而非拿到旧库数据，实际 {stale_read:?}"
    );

    rt.restart().await.expect("重引导应成功");
    let status = rt.get_boot_status();
    assert_eq!(status.phase, "locked", "密文库重引导应落解锁屏");
    let locked_read = tokio::time::timeout(Duration::from_secs(2), list_accounts(&rt))
        .await
        .expect("锁定期间读命令应即时返回");
    assert!(
        locked_read.is_err(),
        "锁定期间读连接是占位形态：读必须报错而非任何库数据，实际 {locked_read:?}"
    );
    unlock_encryption(&rt, "新口令").await.expect("解锁应成功");
    let rows = list_accounts_within(&rt, Duration::from_secs(2)).await;
    let names: Vec<&str> = rows.iter().map(|a| a.name.as_str()).collect();
    assert_eq!(
        names,
        vec!["备份时账户"],
        "解锁后读连接应读到转换前的原样数据"
    );
}
