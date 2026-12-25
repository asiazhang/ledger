mod channel;
mod round_gate;
mod scheduler;
mod session;

pub use channel::DEFAULT_SPACE_ID;
pub use channel::{
    SyncChannel, SyncChannelConfig, build_channel, configured_channel, configured_channel_stored,
    probe_channel,
};
#[cfg(test)]
pub(crate) use scheduler::{
    PendingWriteLatch, drain_write_signals, flush_pending_write_round_with, notify_write_signal,
};
pub use scheduler::{
    TriggerTimings, book_unavailable_error, flush_pending_write_round, install_after_write_hook,
    not_configured_error, record_sync_failure, record_sync_success, run_auto_round, run_round_once,
    start_sync_scheduler, start_sync_scheduler_with, start_triggers, sync_after_write,
    sync_failure_alerting, sync_now_round, sync_on_start,
};
#[cfg(test)]
pub(crate) use scheduler::sync_now_round_with_latch;
pub use session::{SessionEnvelope, current_sync_secret, forget_sync_secret, remember_sync_secret};

#[cfg(test)]
mod tests;
