use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::{Arc, Mutex, OnceLock};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use ledger_infra::db::now_iso;
use ledger_infra::error::{AppError, Result};

use ledger_sync_protocol::device;
use ledger_sync_protocol::position as positions;

use super::checkpoint::Checkpoint;
use super::engine;
use super::envelope::{self, EnvelopeMode, EnvelopeParams};
use super::model::SyncOp;
use super::ops;
use super::transport::Transport;

pub const MANIFEST_VERSION: u32 = 2;

pub const MANIFEST_SENTINEL_BYTES: &[u8] = br#"{"version":2,"streams":[],"checkpoint":null}"#;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChannelLayout {
    book_dir: String,
}

impl ChannelLayout {
    pub fn new(book_id: &str) -> Result<Self> {
        let sanitized: String = book_id
            .to_lowercase()
            .chars()
            .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == '-')
            .collect();
        if sanitized.is_empty() {
            return Err(AppError::coded(
                "sync-channel.book-id-invalid",
                "同步空间非法（仅限小写字母、数字与短横线），无法构造同步目录",
            ));
        }
        Ok(Self {
            book_dir: format!("book-{sanitized}"),
        })
    }

    pub fn book_dir(&self) -> String {
        self.book_dir.clone()
    }

    pub fn manifest_path(&self) -> String {
        format!("{}/manifest.json", self.book_dir)
    }

    pub fn manifests_dir(&self) -> String {
        format!("{}/manifests", self.book_dir)
    }

    pub fn manifests_prefix(&self) -> String {
        format!("{}/manifests/", self.book_dir)
    }

    pub fn stream_manifest_path(&self, device_id: &str) -> String {
        format!("{}/stream-{device_id}.json", self.manifests_dir())
    }

    pub fn checkpoint_manifest_path(&self, device_id: &str) -> String {
        format!("{}/checkpoint-{device_id}.json", self.manifests_dir())
    }

    pub fn probe_path(&self) -> String {
        format!("{}/probe/connectivity", self.book_dir)
    }

    pub fn checkpoint_dir(&self) -> String {
        format!("{}/checkpoint", self.book_dir)
    }

    pub fn checkpoint_device_dir(&self, device_id: &str) -> String {
        format!("{}/{}", self.checkpoint_dir(), device_id)
    }

    pub fn streams_dir(&self) -> String {
        format!("{}/streams", self.book_dir)
    }

    pub fn stream_dir(&self, device_id: &str) -> String {
        format!("{}/{}", self.streams_dir(), device_id)
    }

    pub fn stream_file_path(&self, device_id: &str, file: &str) -> String {
        format!("{}/{}", self.stream_dir(device_id), file)
    }

    pub fn segment_path(&self, device_id: &str, first_clock: i64, last_clock: i64) -> String {
        self.stream_file_path(device_id, &segment_file_name(first_clock, last_clock))
    }

    pub fn checkpoint_file_path(&self, file: &str) -> String {
        format!("{}/{}", self.checkpoint_dir(), file)
    }

    pub fn checkpoint_path(&self, generation: i64) -> String {
        format!(
            "{}/{}",
            self.checkpoint_dir(),
            checkpoint_file_name(generation)
        )
    }

    pub fn checkpoint_sync_path(&self, generation: i64) -> String {
        format!(
            "{}/{}",
            self.checkpoint_dir(),
            checkpoint_sync_file_name(generation)
        )
    }

    pub fn checkpoint_path_for(&self, device_id: &str, generation: i64) -> String {
        format!(
            "{}/{}",
            self.checkpoint_device_dir(device_id),
            checkpoint_file_name(generation)
        )
    }

    pub fn checkpoint_sync_path_for(&self, device_id: &str, generation: i64) -> String {
        format!(
            "{}/{}",
            self.checkpoint_device_dir(device_id),
            checkpoint_sync_file_name(generation)
        )
    }
}

fn segment_file_name(first_clock: i64, last_clock: i64) -> String {
    format!("seg-{first_clock:010}-{last_clock:010}.enc")
}

fn checkpoint_file_name(generation: i64) -> String {
    format!("cp-{generation:06}.enc")
}

fn checkpoint_sync_file_name(generation: i64) -> String {
    format!("cp-{generation:06}-sync.enc")
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChannelManifest {
    pub version: u32,
    pub streams: Vec<StreamManifest>,
    pub checkpoint: Option<CheckpointPointer>,
}

impl Default for ChannelManifest {
    fn default() -> Self {
        Self {
            version: MANIFEST_VERSION,
            streams: Vec::new(),
            checkpoint: None,
        }
    }
}

impl ChannelManifest {
    fn normalize(mut self) -> Self {
        self.streams.sort_by(|a, b| a.device_id.cmp(&b.device_id));
        for stream in &mut self.streams {
            stream.segments.sort_by_key(|s| s.first_clock);
        }
        self
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StreamShard {
    pub version: u32,
    pub device_id: String,
    pub segments: Vec<SegmentEntry>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub applied_positions: BTreeMap<String, i64>,
}

impl StreamShard {
    fn parse(bytes: &[u8], expected_device_id: &str) -> Result<Self> {
        check_manifest_version_field(bytes)?;
        let shard: Self =
            serde_json::from_slice(bytes).map_err(|e| manifest_corrupt_error(&e.to_string()))?;
        check_manifest_version(u64::from(shard.version))?;
        if shard.device_id != expected_device_id {
            return Err(manifest_corrupt_error(&format!(
                "流分片 device_id 与文件名不一致: {} != {}",
                shard.device_id, expected_device_id
            )));
        }
        Ok(shard.normalize())
    }

    fn serialize(&self) -> Result<Vec<u8>> {
        serde_json::to_vec_pretty(self)
            .map_err(|e| AppError::Invalid(format!("清单分片序列化失败: {e}")))
    }

    fn normalize(mut self) -> Self {
        self.segments.sort_by_key(|s| s.first_clock);
        self.segments.dedup_by(|a, b| a.file == b.file);
        self
    }

    fn uploaded_through(&self) -> i64 {
        self.segments
            .iter()
            .map(|s| s.last_clock)
            .max()
            .unwrap_or(0)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CheckpointShard {
    pub version: u32,
    pub publisher_device_id: String,
    pub checkpoint: CheckpointPointer,
}

impl CheckpointShard {
    fn parse(bytes: &[u8], expected_publisher_id: &str) -> Result<Self> {
        check_manifest_version_field(bytes)?;
        let shard: Self =
            serde_json::from_slice(bytes).map_err(|e| manifest_corrupt_error(&e.to_string()))?;
        check_manifest_version(u64::from(shard.version))?;
        if shard.publisher_device_id != expected_publisher_id {
            return Err(manifest_corrupt_error(&format!(
                "检查点分片 publisher_device_id 与文件名不一致: {} != {}",
                shard.publisher_device_id, expected_publisher_id
            )));
        }
        Ok(shard)
    }

    fn serialize(&self) -> Result<Vec<u8>> {
        serde_json::to_vec_pretty(self)
            .map_err(|e| AppError::Invalid(format!("检查点分片序列化失败: {e}")))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct AggregatedManifest {
    sentinel_present: bool,
    streams: BTreeMap<String, StreamShard>,
    checkpoints: BTreeMap<String, CheckpointShard>,
}

impl AggregatedManifest {
    fn best_checkpoint(&self) -> Option<(&str, &CheckpointPointer)> {
        self.checkpoints
            .values()
            .map(|shard| (shard.publisher_device_id.as_str(), &shard.checkpoint))
            .max_by(|a, b| checkpoint_rank(a.0, a.1).cmp(&checkpoint_rank(b.0, b.1)))
    }

    fn to_channel_manifest(&self) -> ChannelManifest {
        let streams = self
            .streams
            .values()
            .map(|s| StreamManifest {
                device_id: s.device_id.clone(),
                segments: s.segments.clone(),
                applied_positions: s.applied_positions.clone(),
            })
            .collect();
        let checkpoint = self.best_checkpoint().map(|(_, cp)| cp.clone());
        ChannelManifest {
            version: MANIFEST_VERSION,
            streams,
            checkpoint,
        }
        .normalize()
    }

    fn own_stream_watermark(&self, device_id: &str) -> Option<i64> {
        let mut participants: BTreeSet<&str> = BTreeSet::new();
        for id in self.streams.keys() {
            participants.insert(id.as_str());
        }
        for id in self.checkpoints.keys() {
            participants.insert(id.as_str());
        }
        for stream in self.streams.values() {
            participants.extend(stream.applied_positions.keys().map(String::as_str));
        }
        for cp in self.checkpoints.values() {
            participants.extend(cp.checkpoint.applied_positions.keys().map(String::as_str));
        }
        participants.remove(device_id);
        if participants.is_empty() {
            return None;
        }
        let declared_min = participants
            .iter()
            .map(|p| {
                let stream_decl = self
                    .streams
                    .get(*p)
                    .and_then(|s| s.applied_positions.get(device_id))
                    .copied()
                    .unwrap_or(0);
                let cp_decl = self
                    .checkpoints
                    .get(*p)
                    .and_then(|c| c.checkpoint.applied_positions.get(device_id))
                    .copied()
                    .unwrap_or(0);
                stream_decl.max(cp_decl)
            })
            .fold(i64::MAX, i64::min);
        let covered = self
            .best_checkpoint()
            .and_then(|(_, cp)| cp.applied_positions.get(device_id))
            .copied()?;
        let watermark = declared_min.min(covered);
        (watermark > 0).then_some(watermark)
    }
}

fn checkpoint_rank<'a>(
    publisher_device_id: &'a str,
    pointer: &'a CheckpointPointer,
) -> (u128, usize, &'a str, &'a str, i64) {
    let sum: u128 = pointer
        .applied_positions
        .values()
        .map(|&v| u128::from(v.max(0) as u64))
        .sum();
    let non_zero_streams = pointer
        .applied_positions
        .values()
        .filter(|&&v| v > 0)
        .count();
    (
        sum,
        non_zero_streams,
        pointer.created_at.as_str(),
        publisher_device_id,
        pointer.generation,
    )
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StreamManifest {
    pub device_id: String,
    pub segments: Vec<SegmentEntry>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub applied_positions: BTreeMap<String, i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SegmentEntry {
    pub file: String,
    pub first_clock: i64,
    pub last_clock: i64,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CheckpointPointer {
    pub file: String,
    pub generation: i64,
    pub size: u64,
    pub sha256: String,
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sync_file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sync_size: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sync_sha256: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub applied_positions: BTreeMap<String, i64>,
}

pub trait RoundConn {
    fn with_connection<R, F>(&self, use_connection: F) -> Result<R>
    where
        F: FnOnce(&Connection) -> Result<R>;

    fn round_key(&self) -> u64;
}

pub fn connection_round_key(conn: &std::sync::Mutex<Connection>) -> u64 {
    std::ptr::from_ref(conn) as u64
}

pub struct DirectConn<'a> {
    conn: &'a Connection,
}

impl<'a> DirectConn<'a> {
    pub fn new(conn: &'a Connection) -> Self {
        Self { conn }
    }
}

impl RoundConn for DirectConn<'_> {
    fn with_connection<R, F>(&self, use_connection: F) -> Result<R>
    where
        F: FnOnce(&Connection) -> Result<R>,
    {
        use_connection(self.conn)
    }

    fn round_key(&self) -> u64 {
        std::ptr::from_ref(self.conn) as u64
    }
}

struct RoundCtx<'a, 'p, S: RoundConn> {
    locks: &'a S,
    transport: &'a dyn Transport,
    layout: &'a ChannelLayout,
    mode: &'a EnvelopeMode<'p>,
    options: &'a ChannelOptions,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ChannelOptions {
    pub segment_max_ops: usize,
    pub envelope: EnvelopeParams,
}

impl Default for ChannelOptions {
    fn default() -> Self {
        #[cfg(any(test, feature = "test-utils"))]
        let envelope = EnvelopeParams {
            kdf_iterations: ledger_infra::test_utils::TEST_KDF_ITERATIONS,
        };
        #[cfg(not(any(test, feature = "test-utils")))]
        let envelope = EnvelopeParams::default();
        Self {
            segment_max_ops: 2000,
            envelope,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize)]
pub struct SyncRoundReport {
    pub uploaded_segments: usize,
    pub uploaded_ops: usize,
    pub downloaded_segments: usize,
    pub applied: usize,
    pub deduped: usize,
    pub superseded: usize,
    pub skipped: usize,
    pub parked: usize,
    pub plaintext_mode: bool,
}

pub fn run_round<S: RoundConn>(
    locks: &S,
    transport: &dyn Transport,
    layout: &ChannelLayout,
    mode: &EnvelopeMode<'_>,
) -> Result<SyncRoundReport> {
    run_round_with(locks, transport, layout, mode, &ChannelOptions::default())
}

pub fn run_round_with<S: RoundConn>(
    locks: &S,
    transport: &dyn Transport,
    layout: &ChannelLayout,
    mode: &EnvelopeMode<'_>,
    options: &ChannelOptions,
) -> Result<SyncRoundReport> {
    let (device_id, own_positions) = locks.with_connection(|conn| {
        Ok((
            device::device_id(conn)?,
            position_map(&positions::list(conn)?),
        ))
    })?;
    validate_device_id(&device_id)?;
    transport.ensure_dir(&layout.book_dir())?;
    transport.ensure_dir(&layout.manifests_dir())?;
    transport.ensure_dir(&layout.checkpoint_dir())?;
    transport.ensure_dir(&layout.streams_dir())?;

    let ctx = RoundCtx {
        locks,
        transport,
        layout,
        mode,
        options,
    };
    let mut known_peers: BTreeSet<String> = own_positions.keys().cloned().collect();
    known_peers.insert(device_id.clone());
    let mut aggregated = read_aggregated(transport, layout, &known_peers, true)?;
    let mut report = SyncRoundReport {
        plaintext_mode: mode.is_plaintext(),
        ..SyncRoundReport::default()
    };

    let remote_own = aggregated.streams.get(&device_id).cloned();
    let new_own = build_updated_own_shard(
        &ctx,
        &device_id,
        remote_own.as_ref(),
        &own_positions,
        &mut report,
    )?;
    let should_write_own = match &remote_own {
        Some(prev) => prev != &new_own,
        None => !new_own.segments.is_empty() || !new_own.applied_positions.is_empty(),
    };
    if should_write_own {
        ensure_sentinel(transport, layout, aggregated.sentinel_present)?;
        aggregated.sentinel_present = true;
        transport.write_file(
            &layout.stream_manifest_path(&device_id),
            new_own.serialize()?,
        )?;
        aggregated.streams.insert(device_id.clone(), new_own);
    }

    let manifest = aggregated.to_channel_manifest();
    pull_foreign_streams(&ctx, &device_id, &manifest, &mut report)?;
    truncate_own_stream_to_watermark(&ctx, &aggregated, &device_id);
    Ok(report)
}

fn position_map(rows: &[ledger_sync_protocol::position::StreamPosition]) -> BTreeMap<String, i64> {
    rows.iter()
        .map(|p| (p.device_id.clone(), p.applied_through))
        .collect()
}

fn truncate_own_stream_to_watermark<S: RoundConn>(
    ctx: &RoundCtx<'_, '_, S>,
    aggregated: &AggregatedManifest,
    device_id: &str,
) {
    let Some(watermark) = aggregated.own_stream_watermark(device_id) else {
        return;
    };
    match ctx.locks.with_connection(|conn| {
        super::checkpoint::truncate_stream_before(conn, device_id, watermark)
    }) {
        Ok(deleted) if deleted > 0 => tracing::info!(
            device = %device_id,
            watermark,
            deleted,
            "轮次落库段按安全水位截断本机日志流"
        ),
        Ok(_) => {}
        Err(error) => tracing::warn!(error = %error, watermark, "截断失败（下一轮重试）"),
    }
}

pub fn read_manifest(transport: &dyn Transport, layout: &ChannelLayout) -> Result<ChannelManifest> {
    let aggregated = read_aggregated(transport, layout, &BTreeSet::new(), true)?;
    Ok(aggregated.to_channel_manifest())
}

fn read_aggregated(
    transport: &dyn Transport,
    layout: &ChannelLayout,
    known_peers: &BTreeSet<String>,
    include_streams: bool,
) -> Result<AggregatedManifest> {
    let manifests_prefix = layout.manifests_prefix();
    let keys = transport.list_prefix(&manifests_prefix)?;
    let sentinel_present = check_sentinel(transport, layout)?;
    let mut streams = BTreeMap::new();
    let mut checkpoints = BTreeMap::new();
    for key in keys {
        let Some(name) = key.strip_prefix(&manifests_prefix) else {
            continue;
        };
        if name.contains('/') {
            continue;
        }
        if include_streams
            && let Some(id) = name
                .strip_prefix("stream-")
                .and_then(|rest| rest.strip_suffix(".json"))
        {
            validate_device_id(id)?;
            let bytes = transport
                .read_file(&key)?
                .ok_or_else(|| manifest_corrupt_error(&format!("列举到的流分片缺失: {key}")))?;
            let shard = StreamShard::parse(&bytes, id)?;
            streams.insert(id.to_string(), shard);
        } else if let Some(id) = name
            .strip_prefix("checkpoint-")
            .and_then(|rest| rest.strip_suffix(".json"))
        {
            validate_device_id(id)?;
            let bytes = transport
                .read_file(&key)?
                .ok_or_else(|| manifest_corrupt_error(&format!("列举到的检查点分片缺失: {key}")))?;
            let shard = CheckpointShard::parse(&bytes, id)?;
            checkpoints.insert(id.to_string(), shard);
        }
    }
    if include_streams {
        let mut backfill_peers: BTreeSet<String> = known_peers.clone();
        for (publisher_id, cp_shard) in &checkpoints {
            backfill_peers.insert(publisher_id.clone());
            backfill_peers.extend(cp_shard.checkpoint.applied_positions.keys().cloned());
        }
        for peer_id in backfill_peers {
            if streams.contains_key(&peer_id) || validate_device_id(&peer_id).is_err() {
                continue;
            }
            if let Some(bytes) = transport.read_file(&layout.stream_manifest_path(&peer_id))? {
                let shard = StreamShard::parse(&bytes, &peer_id)?;
                streams.insert(peer_id, shard);
            }
        }
    }
    Ok(AggregatedManifest {
        sentinel_present,
        streams,
        checkpoints,
    })
}

fn check_sentinel(transport: &dyn Transport, layout: &ChannelLayout) -> Result<bool> {
    let Some(bytes) = transport.read_file(&layout.manifest_path())? else {
        return Ok(false);
    };
    check_manifest_version_field(&bytes)?;
    Ok(true)
}

fn ensure_sentinel(
    transport: &dyn Transport,
    layout: &ChannelLayout,
    sentinel_present: bool,
) -> Result<()> {
    if !sentinel_present {
        transport.write_file(&layout.manifest_path(), MANIFEST_SENTINEL_BYTES.to_vec())?;
    }
    Ok(())
}

fn check_manifest_version_field(bytes: &[u8]) -> Result<()> {
    let value: serde_json::Value =
        serde_json::from_slice(bytes).map_err(|e| manifest_corrupt_error(&e.to_string()))?;
    let version = value
        .get("version")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| manifest_corrupt_error("缺少有效 version 字段"))?;
    check_manifest_version(version)
}

fn check_manifest_version(version: u64) -> Result<()> {
    let current = u64::from(MANIFEST_VERSION);
    if version > current {
        return Err(manifest_version_newer_error(version));
    }
    if version < current {
        return Err(manifest_version_legacy_error(version));
    }
    Ok(())
}

fn validate_device_id(device_id: &str) -> Result<()> {
    if device_id.is_empty() || device_id.contains('/') || device_id == "." || device_id == ".." {
        return Err(manifest_corrupt_error(&format!(
            "非法的设备分片标识: {device_id}"
        )));
    }
    Ok(())
}

fn build_updated_own_shard<S: RoundConn>(
    ctx: &RoundCtx<'_, '_, S>,
    device_id: &str,
    remote_own: Option<&StreamShard>,
    local_positions: &BTreeMap<String, i64>,
    report: &mut SyncRoundReport,
) -> Result<StreamShard> {
    let mut segments: BTreeMap<String, SegmentEntry> = remote_own
        .map(|s| {
            s.segments
                .iter()
                .map(|e| (e.file.clone(), e.clone()))
                .collect()
        })
        .unwrap_or_default();
    let uploaded_through = remote_own.map(StreamShard::uploaded_through).unwrap_or(0);
    let own_ops = ctx
        .locks
        .with_connection(|conn| ops::read_own_since(conn, device_id, uploaded_through))?;
    if !own_ops.is_empty() {
        ctx.transport
            .ensure_dir(&ctx.layout.stream_dir(device_id))?;
        for chunk in split_chunks(&own_ops, ctx.options.segment_max_ops) {
            let first = chunk.first().map(|o| o.clock).unwrap_or(0);
            let last = chunk.last().map(|o| o.clock).unwrap_or(0);
            let file = segment_file_name(first, last);
            if segments.contains_key(&file) {
                continue;
            }
            let payload = serde_json::to_vec(&chunk)
                .map_err(|e| AppError::Invalid(format!("段载荷序列化失败: {e}")))?;
            let sealed = envelope::seal(&payload, ctx.mode, &ctx.options.envelope)?;
            let entry = SegmentEntry {
                file: file.clone(),
                first_clock: first,
                last_clock: last,
                size: sealed.len() as u64,
                sha256: sha256_hex(&sealed),
            };
            ctx.transport
                .write_file(&ctx.layout.segment_path(device_id, first, last), sealed)?;
            segments.insert(file, entry);
            report.uploaded_segments += 1;
            report.uploaded_ops += chunk.len();
        }
    }
    let mut applied_positions = remote_own
        .map(|s| s.applied_positions.clone())
        .unwrap_or_default();
    for (peer_id, &local_pos) in local_positions {
        applied_positions
            .entry(peer_id.clone())
            .and_modify(|prev| *prev = (*prev).max(local_pos))
            .or_insert(local_pos);
    }
    Ok(StreamShard {
        version: MANIFEST_VERSION,
        device_id: device_id.to_string(),
        segments: segments.into_values().collect(),
        applied_positions,
    }
    .normalize())
}

fn pull_foreign_streams<S: RoundConn>(
    ctx: &RoundCtx<'_, '_, S>,
    device_id: &str,
    manifest: &ChannelManifest,
    report: &mut SyncRoundReport,
) -> Result<()> {
    let passphrase = match ctx.mode {
        EnvelopeMode::Encrypted { passphrase } => Some(*passphrase),
        EnvelopeMode::Plaintext => None,
    };
    let positions: std::collections::BTreeMap<String, i64> = ctx.locks.with_connection(|conn| {
        manifest
            .streams
            .iter()
            .filter(|stream| stream.device_id != device_id)
            .map(|stream| {
                Ok((
                    stream.device_id.clone(),
                    positions::position_of(conn, &stream.device_id)?.unwrap_or(0),
                ))
            })
            .collect()
    })?;
    for stream in &manifest.streams {
        if stream.device_id == device_id {
            continue;
        }
        let position = positions[&stream.device_id];
        for segment in &stream.segments {
            if segment.last_clock <= position {
                continue;
            }
            let path = ctx
                .layout
                .stream_file_path(&stream.device_id, &segment.file);
            let bytes = ctx
                .transport
                .read_file(&path)?
                .ok_or_else(|| segment_missing_error(&path))?;
            if bytes.len() as u64 != segment.size || sha256_hex(&bytes) != segment.sha256 {
                return Err(segment_corrupt_error(&path));
            }
            let payload = envelope::open(&bytes, passphrase)?;
            let incoming: Vec<SyncOp> = serde_json::from_slice(&payload)
                .map_err(|e| segment_corrupt_error(&format!("{path}: {}", e)))?;
            if incoming.iter().any(|op| op.device_id != stream.device_id) {
                return Err(segment_corrupt_error(&path));
            }
            let reports = ctx
                .locks
                .with_connection(|conn| engine::apply_ops(conn, &incoming))?;
            for item in reports {
                match item.outcome {
                    super::OpOutcome::Applied => report.applied += 1,
                    super::OpOutcome::Deduped => report.deduped += 1,
                    super::OpOutcome::Superseded => report.superseded += 1,
                    super::OpOutcome::Skipped => report.skipped += 1,
                    super::OpOutcome::Parked { .. } => report.parked += 1,
                }
            }
            report.downloaded_segments += 1;
        }
    }
    Ok(())
}

type CheckpointLockMap = HashMap<(String, String), Arc<Mutex<()>>>;

fn checkpoint_publish_lock(book_dir: &str, publisher_device_id: &str) -> Arc<Mutex<()>> {
    static LOCKS: OnceLock<Mutex<CheckpointLockMap>> = OnceLock::new();
    let map = LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    Arc::clone(
        guard
            .entry((book_dir.to_string(), publisher_device_id.to_string()))
            .or_insert_with(|| Arc::new(Mutex::new(()))),
    )
}

pub fn upload_checkpoint(
    transport: &dyn Transport,
    layout: &ChannelLayout,
    publisher_device_id: &str,
    mode: &EnvelopeMode<'_>,
    checkpoint: &Checkpoint,
) -> Result<CheckpointPointer> {
    upload_checkpoint_with(
        transport,
        layout,
        publisher_device_id,
        mode,
        checkpoint,
        &ChannelOptions::default(),
    )
}

pub fn upload_checkpoint_with(
    transport: &dyn Transport,
    layout: &ChannelLayout,
    publisher_device_id: &str,
    mode: &EnvelopeMode<'_>,
    checkpoint: &Checkpoint,
    options: &ChannelOptions,
) -> Result<CheckpointPointer> {
    validate_device_id(publisher_device_id)?;
    let publish_lock = checkpoint_publish_lock(&layout.book_dir(), publisher_device_id);
    let _guard = publish_lock.lock().unwrap_or_else(|e| e.into_inner());

    transport.ensure_dir(&layout.manifests_dir())?;
    transport.ensure_dir(&layout.checkpoint_dir())?;
    transport.ensure_dir(&layout.checkpoint_device_dir(publisher_device_id))?;

    let sentinel_present = check_sentinel(transport, layout)?;
    let existing =
        match transport.read_file(&layout.checkpoint_manifest_path(publisher_device_id))? {
            None => None,
            Some(bytes) => Some(CheckpointShard::parse(&bytes, publisher_device_id)?),
        };
    let new_positions = position_map(&checkpoint.positions);
    if let Some(prev) = &existing {
        for (peer_id, &old_pos) in &prev.checkpoint.applied_positions {
            let new_pos = new_positions.get(peer_id).copied().unwrap_or(0);
            if new_pos < old_pos {
                return Err(checkpoint_stale_error(
                    publisher_device_id,
                    peer_id,
                    new_pos,
                    old_pos,
                ));
            }
        }
    }
    let generation = existing
        .as_ref()
        .map(|s| s.checkpoint.generation)
        .unwrap_or(0)
        + 1;
    ensure_sentinel(transport, layout, sentinel_present)?;

    let sealed = envelope::seal(
        &frame_checkpoint_bundle(checkpoint)?,
        mode,
        &options.envelope,
    )?;
    let sealed_size = sealed.len() as u64;
    let sealed_sha256 = sha256_hex(&sealed);
    transport.write_file(
        &layout.checkpoint_path_for(publisher_device_id, generation),
        sealed,
    )?;
    let (sync_file, sync_size, sync_sha256) = if checkpoint.sync_snapshot.is_empty() {
        (None, None, None)
    } else {
        let sync_sealed = envelope::seal(&checkpoint.sync_snapshot, mode, &options.envelope)?;
        let sync_size_value = sync_sealed.len() as u64;
        let sync_sha256_value = sha256_hex(&sync_sealed);
        transport.write_file(
            &layout.checkpoint_sync_path_for(publisher_device_id, generation),
            sync_sealed,
        )?;
        (
            Some(format!(
                "{publisher_device_id}/{}",
                checkpoint_sync_file_name(generation)
            )),
            Some(sync_size_value),
            Some(sync_sha256_value),
        )
    };
    let pointer = CheckpointPointer {
        file: format!("{publisher_device_id}/{}", checkpoint_file_name(generation)),
        generation,
        size: sealed_size,
        sha256: sealed_sha256,
        created_at: now_iso(),
        sync_file,
        sync_size,
        sync_sha256,
        applied_positions: new_positions,
    };
    let shard = CheckpointShard {
        version: MANIFEST_VERSION,
        publisher_device_id: publisher_device_id.to_string(),
        checkpoint: pointer.clone(),
    };
    transport.write_file(
        &layout.checkpoint_manifest_path(publisher_device_id),
        shard.serialize()?,
    )?;
    tracing::info!(
        book = %layout.book_dir(),
        publisher = %publisher_device_id,
        generation,
        size = pointer.size,
        streams = checkpoint.positions.len(),
        "检查点已发布到同步通道"
    );
    Ok(pointer)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FetchedCheckpoint {
    pub checkpoint: Checkpoint,
    pub sealed: bool,
    pub generation: i64,
    pub size: u64,
}

pub fn peek_checkpoint_pointer(
    transport: &dyn Transport,
    layout: &ChannelLayout,
) -> Result<Option<CheckpointPointer>> {
    let aggregated = read_aggregated(transport, layout, &BTreeSet::new(), false)?;
    Ok(aggregated.best_checkpoint().map(|(_, cp)| cp.clone()))
}

pub fn fetch_checkpoint(
    transport: &dyn Transport,
    layout: &ChannelLayout,
    passphrase: Option<&str>,
) -> Result<FetchedCheckpoint> {
    let aggregated = read_aggregated(transport, layout, &BTreeSet::new(), false)?;
    let (_, pointer) = aggregated.best_checkpoint().ok_or_else(|| {
        AppError::coded("sync-channel.checkpoint-none", "同步通道上还没有检查点快照")
    })?;
    let path = layout.checkpoint_file_path(&pointer.file);
    let bytes = transport
        .read_file(&path)?
        .ok_or_else(|| checkpoint_missing_error(&path))?;
    if bytes.len() as u64 != pointer.size || sha256_hex(&bytes) != pointer.sha256 {
        return Err(checkpoint_corrupt_error(&path));
    }
    let sealed = envelope::is_sealed(&bytes);
    let bundle = envelope::open(&bytes, passphrase)?;
    let mut checkpoint =
        unframe_checkpoint_bundle(&bundle).map_err(|_| checkpoint_corrupt_error(&path))?;
    if let (Some(sync_file), Some(sync_size), Some(sync_sha256)) =
        (&pointer.sync_file, pointer.sync_size, &pointer.sync_sha256)
    {
        let sync_path = layout.checkpoint_file_path(sync_file);
        let sync_bytes = transport
            .read_file(&sync_path)?
            .ok_or_else(|| checkpoint_missing_error(&sync_path))?;
        if sync_bytes.len() as u64 != sync_size || sha256_hex(&sync_bytes) != *sync_sha256 {
            return Err(checkpoint_corrupt_error(&sync_path));
        }
        checkpoint.sync_snapshot = envelope::open(&sync_bytes, passphrase)?;
    }
    Ok(FetchedCheckpoint {
        checkpoint,
        sealed,
        generation: pointer.generation,
        size: pointer.size,
    })
}

#[doc(hidden)]
pub fn frame_checkpoint_bundle(checkpoint: &Checkpoint) -> Result<Vec<u8>> {
    let header = serde_json::json!({
        "positions": checkpoint
            .positions
            .iter()
            .map(|p| {
                serde_json::json!({
                    "device_id": p.device_id,
                    "applied_through": p.applied_through,
                })
            })
            .collect::<Vec<_>>(),
    });
    let header_bytes = serde_json::to_vec(&header)
        .map_err(|e| AppError::Invalid(format!("检查点头序列化失败: {e}")))?;
    let mut bundle = Vec::with_capacity(4 + header_bytes.len() + checkpoint.snapshot.len());
    bundle.extend_from_slice(&(header_bytes.len() as u32).to_le_bytes());
    bundle.extend_from_slice(&header_bytes);
    bundle.extend_from_slice(&checkpoint.snapshot);
    Ok(bundle)
}

fn unframe_checkpoint_bundle(bundle: &[u8]) -> std::result::Result<Checkpoint, ()> {
    if bundle.len() < 4 {
        return Err(());
    }
    let header_len = u32::from_le_bytes(bundle[..4].try_into().map_err(|_| ())?) as usize;
    let header_end = 4usize.checked_add(header_len).ok_or(())?;
    if header_end > bundle.len() {
        return Err(());
    }
    let header: serde_json::Value =
        serde_json::from_slice(&bundle[4..header_end]).map_err(|_| ())?;
    let positions = header
        .get("positions")
        .and_then(|v| v.as_array())
        .ok_or(())?
        .iter()
        .map(|p| -> std::result::Result<super::StreamPosition, ()> {
            Ok(super::StreamPosition {
                device_id: p
                    .get("device_id")
                    .and_then(|v| v.as_str())
                    .ok_or(())?
                    .to_string(),
                applied_through: p
                    .get("applied_through")
                    .and_then(|v| v.as_i64())
                    .ok_or(())?,
            })
        })
        .collect::<std::result::Result<Vec<_>, _>>()?;
    Ok(Checkpoint {
        positions,
        snapshot: bundle[header_end..].to_vec(),
        sync_snapshot: Vec::new(),
    })
}

fn split_chunks(ops: &[SyncOp], max_ops: usize) -> Vec<&[SyncOp]> {
    ops.chunks(max_ops.max(1)).collect()
}

#[doc(hidden)]
pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        hex.push_str(&format!("{byte:02x}"));
    }
    hex
}

fn manifest_corrupt_error(detail: &str) -> AppError {
    AppError::codedp(
        "sync-channel.manifest-corrupt",
        format!("同步清单损坏或无法解析: {detail}"),
        &[detail],
    )
}

fn manifest_version_newer_error(version: u64) -> AppError {
    let v = version.to_string();
    AppError::codedp(
        "sync-channel.manifest-version-newer",
        format!("同步清单来自更新版本的应用（清单版本 {v}），请升级后再同步"),
        &[v.as_str()],
    )
}

fn manifest_version_legacy_error(version: u64) -> AppError {
    let v = version.to_string();
    AppError::codedp(
        "sync-channel.manifest-version-legacy",
        format!("同步通道使用旧版清单格式（版本 {v}），请升级全部设备或重建同步通道"),
        &[v.as_str()],
    )
}

fn checkpoint_stale_error(publisher: &str, peer: &str, new_pos: i64, old_pos: i64) -> AppError {
    let detail = format!("{publisher} on {peer}: {new_pos} < {old_pos}");
    AppError::codedp(
        "sync-channel.checkpoint-stale",
        format!("拒绝用滞后的检查点快照覆盖本机已发布的高水位检查点: {detail}"),
        &[detail.as_str()],
    )
}

fn segment_missing_error(path: &str) -> AppError {
    AppError::codedp(
        "sync-channel.segment-missing",
        format!("同步段文件在通道上缺失（通道可能尚未同步完成），请稍后重试: {path}"),
        &[path],
    )
}

fn segment_corrupt_error(detail: &str) -> AppError {
    AppError::codedp(
        "sync-channel.segment-corrupt",
        format!("同步段文件校验失败（可能未完整上传或已损坏），请重试同步: {detail}"),
        &[detail],
    )
}

fn checkpoint_missing_error(path: &str) -> AppError {
    AppError::codedp(
        "sync-channel.checkpoint-missing",
        format!("同步通道上的检查点文件缺失，请重新发布检查点: {path}"),
        &[path],
    )
}

fn checkpoint_corrupt_error(path: &str) -> AppError {
    AppError::codedp(
        "sync-channel.checkpoint-corrupt",
        format!("检查点快照校验失败（可能未完整上传或已损坏），请重新发布检查点: {path}"),
        &[path],
    )
}
