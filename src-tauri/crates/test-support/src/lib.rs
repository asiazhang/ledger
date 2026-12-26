#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::todo,
    clippy::unimplemented,
    clippy::unreachable
)]

pub mod scan;
pub mod snapshot_probe;

mod assert;
mod home_isolation;
mod op_write_failure;
mod scratch;
mod seed;
mod zip_meta;

pub use assert::{extract_check_in_literals, read_scalar_i64};
pub use home_isolation::isolate_home;
pub use op_write_failure::{assert_op_write_failure, block_op_writes, unblock_op_writes};
pub use scratch::{ScratchDir, ScratchFile};
pub use seed::{
    seed_account, seed_exchange_rate, seed_exchange_rate_with_source, seed_fund_market_price,
    seed_fx_history_weeks, seed_fx_rate_history, seed_instrument, seed_investment_setup,
    seed_market_price, seed_price_history,
};
pub use zip_meta::merge_extra_backup_meta;

use std::future::Future;
use std::path::Path;

use rusqlite::Connection;

pub const FIXED_NOW: &str = "2026-01-01T00:00:00Z";

pub fn block_on<F: Future>(future: F) -> F::Output {
    ledger_infra::test_utils::block_on(future)
}

pub fn open_bare() -> Connection {
    ledger_infra::db::open_in_memory_initialized().expect("打开并初始化内存测试库")
}

pub fn open_file_bare(db_dir: &Path) -> Connection {
    ledger_infra::db::open_connection_in(db_dir).expect("打开并初始化文件测试库")
}

pub fn open_file_scratch_bare(tag: &str) -> (Connection, ScratchDir) {
    let dir = ScratchDir::new(tag);
    let conn = open_file_bare(dir.path());
    (conn, dir)
}
