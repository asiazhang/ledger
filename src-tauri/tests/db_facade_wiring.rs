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

use ledger_app_core::read_entry::read_entry;
use ledger_app_core::runtime::{AppPaths, AppRuntime};
use ledger_app_core::write_entry::{Outcome, write_entry};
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

fn fresh_runtime() -> (Arc<AppRuntime>, ScratchDir) {
    ledger_accounts::balance::install_balance_refresh_hook();
    ledger_app_core::hooks::install_transaction_wiring();
    let dir = ScratchDir::new("db-facade-wiring-it");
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
    (rt, dir)
}

#[tokio::test(flavor = "multi_thread")]
async fn first_registration_boot_serves_commands_end_to_end() {
    isolate_home();
    let (rt, _dir) = fresh_runtime();
    rt.restart().await.expect("首次登记引导应成功");

    let input = ledger_accounts::AccountInput {
        name: "门面接线账户".into(),
        kind: ledger_accounts::AccountType::Cash,
        currency_code: "CNY".into(),
        initial_balance_cents: Some(12_345),
        credit_limit_cents: None,
        statement_day: None,
        due_day: None,
    };
    let id = write_entry(
        "create_account",
        rt.write_handle().expect("写句柄应可用"),
        Some(rt.emitter.as_ref()),
        WriteOp::CreateAccount,
        move |conn| {
            let id = ledger_accounts::create_account(conn, input)?;
            Ok(Outcome::Evidenced(id, WriteEvidence::None))
        },
    )
    .await
    .expect("写命令应成功");
    let rows = read_entry(
        "list_accounts",
        rt.read_handle().expect("读句柄应可用"),
        ledger_accounts::list_accounts,
    )
    .await
    .expect("读命令应成功");
    assert!(
        rows.iter().any(|a| a.id == id && a.name == "门面接线账户"),
        "读命令应读到写命令落库的账户"
    );
}
