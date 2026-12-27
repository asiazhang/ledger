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
    FIXED_NOW, ScratchDir, ScratchFile, assert_op_write_failure, block_op_writes,
    extract_check_in_literals, isolate_home, merge_extra_backup_meta, read_scalar_i64,
    seed_account, seed_exchange_rate, seed_exchange_rate_with_source, seed_fund_market_price,
    seed_fx_history_weeks, seed_fx_rate_history, seed_instrument, seed_investment_setup,
    seed_market_price, seed_price_history, unblock_op_writes,
};
pub use s3::{
    S3Addressing, S3Deny, S3Gate, S3ObservedRequest, S3Stub, S3StubConfig, spawn_s3_stub,
};

use std::future::Future;
use std::path::Path;

use rusqlite::Connection;

pub fn block_on<F: Future>(future: F) -> F::Output {
    ledger_test_support::block_on(future)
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
