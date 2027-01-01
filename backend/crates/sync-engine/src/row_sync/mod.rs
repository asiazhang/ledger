pub mod apply;
pub mod bootstrap;
pub mod channel;
pub mod codec;
pub mod export;
pub mod model;
pub mod passphrase;

pub use apply::apply_batch;
pub use bootstrap::{bootstrap_row_sync_from_channel, row_sync_bootstrap_preflight};
pub use channel::{
    PreparedRowCheckpoint, ROW_SYNC_MANIFEST_VERSION, RowCheckpointShard, RowSegmentEntry,
    RowStreamShard, RowSyncRoundReport, download_latest_row_checkpoint,
    download_latest_row_checkpoint_to_file, peek_latest_row_checkpoint,
    prepare_row_checkpoint_snapshot, run_row_sync_round, run_row_sync_round_segmented,
    upload_prepared_row_checkpoint, upload_row_checkpoint,
};
pub use codec::{
    decode_batch, decode_snapshot, encode_batch, encode_snapshot, encode_snapshot_file,
};
pub use export::{ExportedBatch, export_pending_batches};
pub use model::{
    ChangeBatch, ChangeRecord, MAX_SEGMENT_RAW_BYTES, MAX_SEGMENT_RECORDS, ROW_SYNC_BATCH_VERSION,
    RowApplyReport, RowOp,
};
pub use passphrase::{
    SYNC_PASSPHRASE_MIN_LENGTH, validate_new_sync_passphrase, validate_unlock_sync_passphrase,
};

#[cfg(test)]
mod tests;
