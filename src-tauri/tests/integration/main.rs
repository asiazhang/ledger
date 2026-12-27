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

mod cross_book_summary;
mod daily_fx_sync;
mod daily_price_sync;
mod history_backfill;
mod investment_ledger_tab;
mod investment_overview;
mod realized_pnl_summary;
mod session_envelope_resume;
mod sync_trigger_poll;
