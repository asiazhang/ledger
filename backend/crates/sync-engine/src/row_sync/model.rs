use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;

pub const ROW_SYNC_BATCH_VERSION: u32 = 1;
pub const MAX_SEGMENT_RECORDS: usize = 5_000;
pub const MAX_SEGMENT_RAW_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RowOp {
    Upsert,
    Delete,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChangeRecord {
    pub entity_type: String,
    pub entity_id: String,
    pub op: RowOp,
    pub lww_clock: i64,
    pub device_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub row: Option<BTreeMap<String, JsonValue>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub children: BTreeMap<String, Vec<BTreeMap<String, JsonValue>>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChangeBatch {
    pub version: u32,
    pub device_id: String,
    pub seq: i64,
    pub created_at: String,
    pub records: Vec<ChangeRecord>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RowApplyReport {
    pub applied: usize,
    pub deleted: usize,
    pub skipped: usize,
    pub affected_accounts: Vec<String>,
    pub needs_full_recompute: bool,
}
