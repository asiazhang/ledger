mod channel;
mod passphrase;
mod round_gate;
mod scheduler;
mod secret;
mod session;

pub use channel::DEFAULT_SPACE_ID;
pub use channel::{
    SyncChannel, SyncChannelConfig, build_channel, configured_channel, configured_channel_stored,
    probe_channel,
};
pub use passphrase::{
    clear_sync_passphrase, current_sync_passphrase, forget_sync_passphrase, load_sync_passphrase,
    remember_sync_passphrase, store_sync_passphrase,
};
#[cfg(test)]
pub(crate) use scheduler::sync_now_round_with_latch;
#[cfg(test)]
pub(crate) use scheduler::{PendingWriteLatch, drain_write_signals, notify_write_signal};
pub use scheduler::{
    SyncTriggerContext, TriggerTimings, book_unavailable_error, flush_pending_write_round_with_ctx,
    install_after_write_hook, not_configured_error, record_sync_failure, record_sync_success,
    run_auto_round, run_round_once, start_sync_scheduler_with, start_triggers_with,
    sync_after_write, sync_failure_alerting, sync_now_round, sync_on_start_with,
};
pub use secret::{
    SECRET_STORE_DEGRADED_WARNING, SecretPersist, apply_persist_outcome, apply_remembered_secret,
    clear_sync_secret, current_secret_warning, current_sync_secret, forget_sync_secret,
    load_sync_secret, remember_sync_secret, store_sync_secret,
};
pub use session::SessionEnvelope;

#[cfg(test)]
mod tests;
