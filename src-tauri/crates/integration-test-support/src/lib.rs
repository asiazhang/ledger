#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::todo,
    clippy::unimplemented,
    clippy::unreachable
)]

mod assert;
pub mod channel;
pub mod s3;
#[cfg(test)]
mod tests;

pub use assert::assert_balance_cache_matches_realtime;
pub use channel::{publish_raw_legacy_checkpoint, publish_raw_segment};
pub use ledger_test_support::scan;
pub use ledger_test_support::snapshot_probe;
pub use ledger_test_support::{
    FIXED_NOW, ScratchDir, ScratchFile, assert_op_write_failure, block_on, block_op_writes,
    extract_check_in_literals, isolate_home, merge_extra_backup_meta, read_scalar_i64,
    seed_account, seed_exchange_rate, seed_exchange_rate_with_source, seed_fund_market_price,
    seed_fx_history_weeks, seed_fx_rate_history, seed_instrument, seed_investment_setup,
    seed_market_price, seed_price_history, unblock_op_writes,
};
pub use s3::{
    S3Addressing, S3Deny, S3Gate, S3ObservedRequest, S3Stub, S3StubConfig, spawn_s3_stub,
};

use std::path::Path;
use std::sync::Arc;

use ledger_app_core::ledger_infra::events::{EventSink, SignalEmitter};
use ledger_app_core::ledger_market_sync::{
    BackfillProgressEmitter, LaneSpawner, ProgressEmitter, SyncProgress,
};
use ledger_app_core::runtime::{AppPaths, AppRuntime};
use rusqlite::Connection;

pub struct NoopSink;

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

pub fn new_test_runtime(data_dir: &Path, app_version: &str) -> Arc<AppRuntime> {
    let sink = Arc::new(NoopSink);
    Arc::new(AppRuntime::new(
        AppPaths {
            default_data_dir: data_dir.to_path_buf(),
            log_dir: data_dir.join("logs"),
        },
        app_version,
        sink.clone(),
        sink.clone(),
        sink,
    ))
}

pub fn test_lane_spawner() -> LaneSpawner {
    Arc::new(|task| {
        std::thread::spawn(move || {
            if let Ok(runtime) = tokio::runtime::Runtime::new() {
                runtime.block_on(task);
            }
        });
    })
}

pub fn open() -> Connection {
    install_test_wiring();
    ledger_test_support::open_bare()
}

pub fn open_file(db_dir: &Path) -> Connection {
    install_test_wiring();
    ledger_test_support::open_file_bare(db_dir)
}

pub fn open_file_scratch(tag: &str) -> (Connection, ScratchDir) {
    let dir = ScratchDir::new(tag);
    let conn = open_file(dir.path());
    (conn, dir)
}

pub fn install_test_wiring() {
    ledger_backup::install_after_commit_hook();
    ledger_sync_engine::trigger::install_after_write_hook();
    ledger_accounts::balance::install_balance_refresh_hook();
    ledger_scheduled::install_plan_source_hook();
    ledger_scheduled::auto_run::register_after_occurrence_hook(
        ledger_backup::occurrence_dirty_hook,
    );
    ledger_loan::auto_run::register_after_occurrence_hook(ledger_backup::occurrence_dirty_hook);
    ledger_backup::register_catch_up_hook(ledger_scheduled::auto_run::catch_up_hook);
    ledger_backup::register_catch_up_hook(ledger_loan::auto_run::catch_up_hook);
    ledger_app_core::hooks::install_transaction_wiring();
}
