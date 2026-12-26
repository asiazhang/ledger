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

pub mod channel;
pub mod checkpoint;
pub mod command;
pub mod engine;
pub mod envelope;
pub mod model;
pub mod ops;
pub mod parked;
pub mod registry;
pub mod transport;
pub mod trigger;

pub use channel::{
    ChannelLayout, ChannelManifest, ChannelOptions, CheckpointPointer, CheckpointShard, DirectConn,
    FetchedCheckpoint, MANIFEST_SENTINEL_BYTES, MANIFEST_VERSION, RoundConn, SegmentEntry,
    StreamManifest, StreamShard, SyncRoundReport, connection_round_key, fetch_checkpoint,
    read_manifest, run_round, run_round_with, upload_checkpoint, upload_checkpoint_with,
};
pub use checkpoint::{
    BootstrapConnSegments, BootstrapOutcome, Checkpoint, bootstrap_from_channel,
    bootstrap_from_checkpoint, create_checkpoint, truncate_stream_before,
};
pub use command::DomainCommand;
pub use engine::{
    ApplyReport, OpOutcome, apply_ops, ingest_ops, ops_after_positions, parked_ops, read_ops,
    stream_positions, total_order,
};
pub use envelope::EnvelopeMode;
pub use ledger_sync_protocol::position::StreamPosition;
pub use model::SyncOp;
pub use parked::ParkedOp;
pub use transport::{
    Transport,
    s3::{S3Config, S3Transport},
};
pub use trigger::{
    SECRET_STORE_DEGRADED_WARNING, SecretPersist, SessionEnvelope, SyncChannel, SyncChannelConfig,
    SyncTriggerContext, TriggerTimings, apply_persist_outcome, apply_remembered_secret,
    build_channel, clear_sync_secret, configured_channel, configured_channel_stored,
    current_secret_warning, current_sync_secret, flush_pending_write_round_with_ctx,
    forget_sync_secret, load_sync_secret, probe_channel, record_sync_failure, record_sync_success,
    remember_sync_secret, run_auto_round, run_round_once, start_sync_scheduler_ctx,
    start_triggers_with, store_sync_secret, sync_after_write, sync_failure_alerting,
    sync_now_round, sync_on_start_with,
};
#[cfg(feature = "tauri-runtime")]
pub use trigger::{
    flush_pending_write_round, start_sync_scheduler, start_sync_scheduler_with, start_triggers,
    sync_on_start,
};

#[cfg(test)]
mod tests;
