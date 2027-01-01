use std::collections::{BTreeMap, BTreeSet, HashMap};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use ledger_infra::db::now_iso;
use ledger_infra::error::{AppError, Result};
use ledger_sync_protocol::device;
use ledger_sync_protocol::dirty;
use ledger_sync_protocol::position;

use crate::channel::ChannelLayout;
use crate::envelope::{self, EnvelopeKeyCache, EnvelopeParams, SALT_LEN};
use crate::transport::Transport;

use super::apply::{apply_batch_deferred, refresh_affected_accounts};
use super::codec::{
    decode_batch_with_cache, decode_snapshot_to_writer_with_cache, decode_snapshot_with_cache,
    encode_batch_with_cache, encode_snapshot_file_with_cache,
};
use super::export::export_pending_batches;
use super::model::RowApplyReport;

pub const ROW_SYNC_MANIFEST_VERSION: u32 = 3;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RowSegmentEntry {
    pub seq: i64,
    pub file: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RowStreamShard {
    pub version: u32,
    pub device_id: String,
    pub segments: Vec<RowSegmentEntry>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kdf_salt: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RowCheckpointShard {
    pub version: u32,
    pub publisher_device_id: String,
    pub generation: i64,
    pub file: String,
    pub size: u64,
    pub sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kdf_salt: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RowSyncRoundReport {
    pub uploaded_segments: usize,
    pub uploaded_records: usize,
    pub downloaded_segments: usize,
    pub applied: usize,
    pub deleted: usize,
    pub skipped: usize,
    pub needs_full_recompute: bool,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn encode_kdf_salt(salt: &[u8; SALT_LEN]) -> String {
    let mut out = String::with_capacity(salt.len() * 2);
    for b in salt {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn decode_kdf_salt(raw: &str) -> Result<[u8; SALT_LEN]> {
    if raw.len() != SALT_LEN * 2 {
        return Err(AppError::codedp(
            "sync-channel.manifest-corrupt",
            "同步清单 KDF 盐长度非法",
            &[raw],
        ));
    }
    let mut out = [0u8; SALT_LEN];
    for (idx, pair) in raw.as_bytes().as_chunks::<2>().0.iter().enumerate() {
        let s = std::str::from_utf8(pair).map_err(|_| {
            AppError::codedp(
                "sync-channel.manifest-corrupt",
                "同步清单 KDF 盐编码非法",
                &[raw],
            )
        })?;
        out[idx] = u8::from_str_radix(s, 16).map_err(|_| {
            AppError::codedp(
                "sync-channel.manifest-corrupt",
                "同步清单 KDF 盐格式非法",
                &[raw],
            )
        })?;
    }
    Ok(out)
}

fn resolve_own_kdf_salt(
    primary: Option<&str>,
    fallback: Option<&str>,
) -> Result<([u8; SALT_LEN], String)> {
    if let Some(raw) = primary.or(fallback) {
        let salt = decode_kdf_salt(raw)?;
        return Ok((salt, encode_kdf_salt(&salt)));
    }
    let salt = envelope::generate_device_salt()?;
    let encoded = encode_kdf_salt(&salt);
    Ok((salt, encoded))
}

fn read_own_checkpoint_kdf_salt(
    transport: &dyn Transport,
    layout: &ChannelLayout,
    dev_id: &str,
) -> Result<Option<String>> {
    let path = layout.checkpoint_manifest_path(dev_id);
    let Some(bytes) = transport.read_file(&path)? else {
        return Ok(None);
    };
    let shard: RowCheckpointShard = serde_json::from_slice(&bytes).map_err(|e| {
        AppError::codedp(
            "sync-channel.manifest-corrupt",
            format!("检查点清单损坏: {path}: {e}"),
            &[&e.to_string()],
        )
    })?;
    if let Some(ref salt) = shard.kdf_salt {
        let _ = decode_kdf_salt(salt)?;
    }
    Ok(shard.kdf_salt)
}

fn read_own_shard(
    transport: &dyn Transport,
    layout: &ChannelLayout,
    dev_id: &str,
) -> Result<RowStreamShard> {
    let path = layout.stream_manifest_path(dev_id);
    let Some(bytes) = transport.read_file(&path)? else {
        return Ok(RowStreamShard {
            version: ROW_SYNC_MANIFEST_VERSION,
            device_id: dev_id.to_string(),
            segments: Vec::new(),
            kdf_salt: None,
            updated_at: now_iso(),
        });
    };
    let shard: RowStreamShard = serde_json::from_slice(&bytes).map_err(|e| {
        AppError::codedp(
            "sync-channel.manifest-corrupt",
            format!("同步清单损坏或无法解析: {path}: {e}"),
            &[&e.to_string()],
        )
    })?;
    if shard.version > ROW_SYNC_MANIFEST_VERSION {
        return Err(AppError::codedp(
            "sync-channel.manifest-version-newer",
            format!(
                "同步清单版本 {} 高于当前支持版本 {ROW_SYNC_MANIFEST_VERSION}",
                shard.version
            ),
            &[&shard.version.to_string()],
        ));
    }
    if shard.device_id != dev_id {
        return Err(AppError::codedp(
            "sync-channel.manifest-corrupt",
            format!("同步清单设备标识与文件名不符: {}", shard.device_id),
            &[&shard.device_id],
        ));
    }
    if let Some(ref salt) = shard.kdf_salt {
        let _ = decode_kdf_salt(salt)?;
    }
    Ok(shard)
}

fn list_peer_shards(
    transport: &dyn Transport,
    layout: &ChannelLayout,
    own_dev_id: &str,
) -> Result<Vec<RowStreamShard>> {
    let prefix = layout.manifests_prefix();
    let keys = transport.list_prefix(&prefix)?;
    let mut out = Vec::new();
    for key in keys {
        let Some(name) = key.rsplit('/').next() else {
            continue;
        };
        let Some(dev_id) = name
            .strip_prefix("stream-")
            .and_then(|s| s.strip_suffix(".json"))
        else {
            continue;
        };
        if dev_id == own_dev_id || dev_id.is_empty() {
            continue;
        }
        let Some(bytes) = transport.read_file(&key)? else {
            continue;
        };
        let shard: RowStreamShard = serde_json::from_slice(&bytes).map_err(|e| {
            AppError::codedp(
                "sync-channel.manifest-corrupt",
                format!("对端同步清单损坏: {key}: {e}"),
                &[&e.to_string()],
            )
        })?;
        if shard.version > ROW_SYNC_MANIFEST_VERSION {
            return Err(AppError::codedp(
                "sync-channel.manifest-version-newer",
                format!(
                    "同步清单版本 {} 高于当前支持版本 {ROW_SYNC_MANIFEST_VERSION}",
                    shard.version
                ),
                &[&shard.version.to_string()],
            ));
        }
        if let Some(ref salt) = shard.kdf_salt {
            let _ = decode_kdf_salt(salt)?;
        }
        out.push(shard);
    }
    Ok(out)
}

pub fn run_row_sync_round_segmented<S: crate::channel::RoundConn>(
    locks: &S,
    transport: &dyn Transport,
    layout: &ChannelLayout,
    passphrase: &str,
    params: &EnvelopeParams,
) -> Result<RowSyncRoundReport> {
    let mut key_cache = EnvelopeKeyCache::new();
    run_row_sync_round_segmented_with_cache(
        locks,
        transport,
        layout,
        passphrase,
        params,
        &mut key_cache,
    )
}

pub(crate) fn run_row_sync_round_segmented_with_cache<S: crate::channel::RoundConn>(
    locks: &S,
    transport: &dyn Transport,
    layout: &ChannelLayout,
    passphrase: &str,
    params: &EnvelopeParams,
    key_cache: &mut EnvelopeKeyCache,
) -> Result<RowSyncRoundReport> {
    if passphrase.is_empty() {
        return Err(AppError::coded(
            "sync-channel.passphrase-required",
            "请设置或输入同步口令后再同步",
        ));
    }
    let (dev_id, exported, peer_positions) = locks.with_connection(|conn| {
        let dev_id = device::device_id(conn)?;
        let exported = export_pending_batches(conn)?;
        let positions: BTreeMap<String, i64> = position::list(conn)?
            .into_iter()
            .map(|p| (p.device_id, p.applied_through))
            .collect();
        Ok((dev_id, exported, positions))
    })?;

    let mut report = RowSyncRoundReport::default();
    let mut uploaded_entries = Vec::new();
    if !exported.is_empty() {
        let mut shard = read_own_shard(transport, layout, &dev_id)?;
        let cp_salt = if shard.kdf_salt.is_none() {
            read_own_checkpoint_kdf_salt(transport, layout, &dev_id)?
        } else {
            None
        };
        let (device_salt, kdf_salt_hex) =
            resolve_own_kdf_salt(shard.kdf_salt.as_deref(), cp_salt.as_deref())?;
        shard.kdf_salt = Some(kdf_salt_hex);
        let mut by_seq: BTreeMap<i64, RowSegmentEntry> = shard
            .segments
            .into_iter()
            .map(|seg| (seg.seq, seg))
            .collect();
        for item in exported {
            let file_name = format!("seg-{:06}.enc", item.batch.seq);
            let sealed =
                encode_batch_with_cache(&item.batch, passphrase, &device_salt, params, key_cache)?;
            let path = layout.stream_file_path(&dev_id, &file_name);
            let entry = RowSegmentEntry {
                seq: item.batch.seq,
                file: file_name,
                size: sealed.len() as u64,
                sha256: sha256_hex(&sealed),
            };
            transport.write_file(&path, sealed)?;
            by_seq.insert(entry.seq, entry);
            report.uploaded_records += item.batch.records.len();
            uploaded_entries.extend(item.dirty_entries);
            report.uploaded_segments += 1;
        }
        shard.segments = by_seq.into_values().collect();
        shard.updated_at = now_iso();
        let shard_bytes = serde_json::to_vec_pretty(&shard)
            .map_err(|e| AppError::Invalid(format!("同步清单序列化失败: {e}")))?;
        transport.write_file(&layout.stream_manifest_path(&dev_id), shard_bytes)?;
    }

    let peer_shards = list_peer_shards(transport, layout, &dev_id)?;
    let mut downloaded_batches = Vec::new();
    for shard in peer_shards {
        let last_seen = peer_positions.get(&shard.device_id).copied().unwrap_or(0);
        for seg in shard.segments {
            if seg.seq <= last_seen {
                continue;
            }
            let path = layout.stream_file_path(&shard.device_id, &seg.file);
            let bytes = transport.read_file(&path)?.ok_or_else(|| {
                AppError::codedp(
                    "sync-channel.segment-missing",
                    format!("同步段文件缺失: {path}"),
                    &[&path],
                )
            })?;
            if bytes.len() as u64 != seg.size || sha256_hex(&bytes) != seg.sha256 {
                return Err(AppError::codedp(
                    "sync-channel.segment-corrupt",
                    format!("同步段文件校验失败: {path}"),
                    &[&path],
                ));
            }
            let batch = decode_batch_with_cache(&bytes, Some(passphrase), key_cache)?;
            if batch.device_id != shard.device_id {
                return Err(AppError::codedp(
                    "sync-channel.segment-corrupt",
                    format!("同步段设备标识不匹配: {path}"),
                    &[&path],
                ));
            }
            downloaded_batches.push(batch);
            report.downloaded_segments += 1;
        }
    }

    if !uploaded_entries.is_empty() || !downloaded_batches.is_empty() {
        locks.with_connection(|conn| {
            if !uploaded_entries.is_empty() {
                dirty::clear_entries_through(conn, &uploaded_entries)?;
            }
            let mut cols_cache = HashMap::new();
            let mut round_affected = BTreeSet::new();
            let loop_result: Result<()> = (|| {
                for batch in &downloaded_batches {
                    let apply_report: RowApplyReport =
                        apply_batch_deferred(conn, batch, &mut cols_cache)?;
                    round_affected.extend(apply_report.affected_accounts);
                    report.applied += apply_report.applied;
                    report.deleted += apply_report.deleted;
                    report.skipped += apply_report.skipped;
                    report.needs_full_recompute |= apply_report.needs_full_recompute;
                }
                Ok(())
            })();
            if !round_affected.is_empty() {
                let refresh_result = refresh_affected_accounts(conn, &round_affected);
                loop_result?;
                refresh_result?;
            } else {
                loop_result?;
            }
            Ok(())
        })?;
    }

    Ok(report)
}

fn is_main_encrypted(conn: &Connection) -> Result<bool> {
    let mut stmt = conn.prepare("PRAGMA database_list")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let name: String = row.get(1)?;
        if name == "main" {
            let file: String = row.get(2)?;
            if file.is_empty() {
                return Ok(false);
            }
            return Ok(
                ledger_infra::db::encryption::probe_file_kind(std::path::Path::new(&file))?
                    == ledger_infra::db::encryption::DbFileKind::Encrypted,
            );
        }
    }
    Ok(false)
}

pub struct PreparedRowCheckpoint {
    dev_id: String,
    path: std::path::PathBuf,
}

impl PreparedRowCheckpoint {
    pub fn dev_id(&self) -> &str {
        &self.dev_id
    }

    pub fn path(&self) -> &std::path::Path {
        &self.path
    }
}

impl Drop for PreparedRowCheckpoint {
    fn drop(&mut self) {
        ledger_infra::fs_util::cleanup(&self.path);
    }
}

pub fn prepare_row_checkpoint_snapshot(conn: &Connection) -> Result<PreparedRowCheckpoint> {
    let started = std::time::Instant::now();
    let dev_id = device::device_id(conn)?;
    let tmp_path =
        std::env::temp_dir().join(format!("ledger-row-cp-{}.db", ledger_infra::db::new_uuid()));
    let export_result = (|| -> Result<()> {
        if is_main_encrypted(conn)? {
            let user_version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
            let escaped = tmp_path.to_string_lossy().replace('\'', "''");
            conn.execute_batch(&format!(
                "ATTACH DATABASE '{escaped}' AS export_plain KEY ''"
            ))?;
            let inner = (|| -> Result<()> {
                conn.execute_batch("SELECT sqlcipher_export('export_plain')")?;
                conn.execute_batch(&format!(
                    "PRAGMA export_plain.user_version = {user_version}"
                ))?;
                Ok(())
            })();
            let detach = conn.execute_batch("DETACH DATABASE export_plain");
            inner?;
            detach?;
        } else {
            conn.execute(
                "VACUUM INTO ?1",
                rusqlite::params![tmp_path.to_string_lossy()],
            )?;
        }
        Ok(())
    })();
    if let Err(error) = export_result {
        ledger_infra::fs_util::cleanup(&tmp_path);
        return Err(error);
    }
    let raw_size = match std::fs::metadata(&tmp_path) {
        Ok(metadata) => metadata.len(),
        Err(error) => {
            ledger_infra::fs_util::cleanup(&tmp_path);
            return Err(error.into());
        }
    };
    tracing::info!(
        device = %dev_id,
        raw_size,
        elapsed_ms = started.elapsed().as_millis(),
        "行同步检查点快照已导出到临时文件"
    );
    Ok(PreparedRowCheckpoint {
        dev_id,
        path: tmp_path,
    })
}

pub fn upload_prepared_row_checkpoint(
    dev_id: &str,
    snapshot_path: &std::path::Path,
    transport: &dyn Transport,
    layout: &ChannelLayout,
    passphrase: &str,
    params: &EnvelopeParams,
) -> Result<RowCheckpointShard> {
    let mut key_cache = EnvelopeKeyCache::new();
    upload_prepared_row_checkpoint_with_cache(
        dev_id,
        snapshot_path,
        transport,
        layout,
        passphrase,
        params,
        &mut key_cache,
    )
}

pub(crate) fn upload_prepared_row_checkpoint_with_cache(
    dev_id: &str,
    snapshot_path: &std::path::Path,
    transport: &dyn Transport,
    layout: &ChannelLayout,
    passphrase: &str,
    params: &EnvelopeParams,
    key_cache: &mut EnvelopeKeyCache,
) -> Result<RowCheckpointShard> {
    if passphrase.is_empty() {
        return Err(AppError::coded(
            "sync-channel.passphrase-required",
            "请设置或输入同步口令后再发布快照",
        ));
    }
    let shard_path = layout.checkpoint_manifest_path(dev_id);
    let existing_cp = transport
        .read_file(&shard_path)?
        .and_then(|bytes| serde_json::from_slice::<RowCheckpointShard>(&bytes).ok());
    let next_gen = existing_cp
        .as_ref()
        .map(|old| old.generation + 1)
        .unwrap_or(1);
    let primary_salt = existing_cp.and_then(|old| old.kdf_salt);
    let stream_salt = if primary_salt.is_none() {
        read_own_shard(transport, layout, dev_id)?.kdf_salt
    } else {
        None
    };
    let (device_salt, kdf_salt_hex) =
        resolve_own_kdf_salt(primary_salt.as_deref(), stream_salt.as_deref())?;

    let started = std::time::Instant::now();
    let raw_size = std::fs::metadata(snapshot_path)?.len();
    let sealed = encode_snapshot_file_with_cache(
        snapshot_path,
        passphrase,
        &device_salt,
        params,
        key_cache,
    )?;
    let sealed_size = sealed.len() as u64;
    let sealed_sha256 = sha256_hex(&sealed);
    let file_name = format!("cp-{next_gen:06}.enc");
    let obj_path = layout.checkpoint_path_for(dev_id, next_gen);
    transport.write_file(&obj_path, sealed)?;

    let shard = RowCheckpointShard {
        version: ROW_SYNC_MANIFEST_VERSION,
        publisher_device_id: dev_id.to_string(),
        generation: next_gen,
        file: file_name,
        size: sealed_size,
        sha256: sealed_sha256,
        kdf_salt: Some(kdf_salt_hex),
        created_at: now_iso(),
    };
    let shard_bytes = serde_json::to_vec_pretty(&shard)
        .map_err(|e| AppError::Invalid(format!("检查点清单序列化失败: {e}")))?;
    transport.write_file(&shard_path, shard_bytes)?;
    tracing::info!(
        device = %dev_id,
        generation = next_gen,
        raw_size,
        sealed_size = shard.size,
        elapsed_ms = started.elapsed().as_millis(),
        "行同步检查点快照已上传"
    );
    Ok(shard)
}

pub fn run_row_sync_round(
    conn: &Connection,
    transport: &dyn Transport,
    layout: &ChannelLayout,
    passphrase: &str,
    params: &EnvelopeParams,
) -> Result<RowSyncRoundReport> {
    let mut key_cache = EnvelopeKeyCache::new();
    run_row_sync_round_with_cache(conn, transport, layout, passphrase, params, &mut key_cache)
}

pub(crate) fn run_row_sync_round_with_cache(
    conn: &Connection,
    transport: &dyn Transport,
    layout: &ChannelLayout,
    passphrase: &str,
    params: &EnvelopeParams,
    key_cache: &mut EnvelopeKeyCache,
) -> Result<RowSyncRoundReport> {
    if passphrase.is_empty() {
        return Err(AppError::coded(
            "sync-channel.passphrase-required",
            "请设置或输入同步口令后再同步",
        ));
    }
    let dev_id = device::device_id(conn)?;
    let mut report = RowSyncRoundReport::default();

    let exported = export_pending_batches(conn)?;
    if !exported.is_empty() {
        let mut shard = read_own_shard(transport, layout, &dev_id)?;
        let cp_salt = if shard.kdf_salt.is_none() {
            read_own_checkpoint_kdf_salt(transport, layout, &dev_id)?
        } else {
            None
        };
        let (device_salt, kdf_salt_hex) =
            resolve_own_kdf_salt(shard.kdf_salt.as_deref(), cp_salt.as_deref())?;
        shard.kdf_salt = Some(kdf_salt_hex);
        let mut by_seq: BTreeMap<i64, RowSegmentEntry> = shard
            .segments
            .into_iter()
            .map(|seg| (seg.seq, seg))
            .collect();
        let mut uploaded_entries = Vec::new();
        for item in exported {
            let file_name = format!("seg-{:06}.enc", item.batch.seq);
            let sealed =
                encode_batch_with_cache(&item.batch, passphrase, &device_salt, params, key_cache)?;
            let path = layout.stream_file_path(&dev_id, &file_name);
            let entry = RowSegmentEntry {
                seq: item.batch.seq,
                file: file_name,
                size: sealed.len() as u64,
                sha256: sha256_hex(&sealed),
            };
            transport.write_file(&path, sealed)?;
            by_seq.insert(entry.seq, entry);
            report.uploaded_records += item.batch.records.len();
            uploaded_entries.extend(item.dirty_entries);
            report.uploaded_segments += 1;
        }
        shard.segments = by_seq.into_values().collect();
        shard.updated_at = now_iso();
        let shard_bytes = serde_json::to_vec_pretty(&shard)
            .map_err(|e| AppError::Invalid(format!("同步清单序列化失败: {e}")))?;
        transport.write_file(&layout.stream_manifest_path(&dev_id), shard_bytes)?;
        dirty::clear_entries_through(conn, &uploaded_entries)?;
    }

    let peer_shards = list_peer_shards(transport, layout, &dev_id)?;
    let mut cols_cache = HashMap::new();
    let mut round_affected = BTreeSet::new();
    let loop_result: Result<()> = (|| {
        for shard in peer_shards {
            let last_seen = position::position_of(conn, &shard.device_id)?.unwrap_or(0);
            for seg in shard.segments {
                if seg.seq <= last_seen {
                    continue;
                }
                let path = layout.stream_file_path(&shard.device_id, &seg.file);
                let bytes = transport.read_file(&path)?.ok_or_else(|| {
                    AppError::codedp(
                        "sync-channel.segment-missing",
                        format!("同步段文件缺失: {path}"),
                        &[&path],
                    )
                })?;
                if bytes.len() as u64 != seg.size || sha256_hex(&bytes) != seg.sha256 {
                    return Err(AppError::codedp(
                        "sync-channel.segment-corrupt",
                        format!("同步段文件校验失败: {path}"),
                        &[&path],
                    ));
                }
                let batch = decode_batch_with_cache(&bytes, Some(passphrase), key_cache)?;
                if batch.device_id != shard.device_id {
                    return Err(AppError::codedp(
                        "sync-channel.segment-corrupt",
                        format!("同步段设备标识不匹配: {path}"),
                        &[&path],
                    ));
                }
                let apply_report: RowApplyReport =
                    apply_batch_deferred(conn, &batch, &mut cols_cache)?;
                round_affected.extend(apply_report.affected_accounts);
                report.downloaded_segments += 1;
                report.applied += apply_report.applied;
                report.deleted += apply_report.deleted;
                report.skipped += apply_report.skipped;
                report.needs_full_recompute |= apply_report.needs_full_recompute;
            }
        }
        Ok(())
    })();
    if !round_affected.is_empty() {
        let refresh_result = refresh_affected_accounts(conn, &round_affected);
        loop_result?;
        refresh_result?;
    } else {
        loop_result?;
    }

    Ok(report)
}

pub fn upload_row_checkpoint(
    conn: &Connection,
    transport: &dyn Transport,
    layout: &ChannelLayout,
    passphrase: &str,
    params: &EnvelopeParams,
) -> Result<RowCheckpointShard> {
    if passphrase.is_empty() {
        return Err(AppError::coded(
            "sync-channel.passphrase-required",
            "请设置或输入同步口令后再发布快照",
        ));
    }
    let prepared = prepare_row_checkpoint_snapshot(conn)?;
    upload_prepared_row_checkpoint(
        prepared.dev_id(),
        prepared.path(),
        transport,
        layout,
        passphrase,
        params,
    )
}

fn check_row_checkpoint_version(bytes: &[u8]) -> Result<()> {
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(bytes) else {
        return Ok(());
    };
    let Some(version) = value.get("version").and_then(serde_json::Value::as_u64) else {
        return Ok(());
    };
    if version > u64::from(ROW_SYNC_MANIFEST_VERSION) {
        let v = version.to_string();
        return Err(AppError::codedp(
            "sync-channel.manifest-version-newer",
            format!("同步清单来自更新版本的应用（清单版本 {v}），请升级后再同步"),
            &[v.as_str()],
        ));
    }
    if version < u64::from(ROW_SYNC_MANIFEST_VERSION) {
        let v = version.to_string();
        return Err(AppError::codedp(
            "sync-channel.manifest-version-legacy",
            format!("同步通道使用旧版清单格式（版本 {v}），请升级全部设备或重建同步通道"),
            &[v.as_str()],
        ));
    }
    Ok(())
}

pub fn peek_latest_row_checkpoint(
    transport: &dyn Transport,
    layout: &ChannelLayout,
) -> Result<Option<RowCheckpointShard>> {
    let prefix = layout.manifests_prefix();
    let keys = transport.list_prefix(&prefix)?;
    let mut best: Option<RowCheckpointShard> = None;
    for key in keys {
        let Some(relative) = key.strip_prefix(&prefix) else {
            continue;
        };
        if relative.contains('/') {
            continue;
        }
        let Some(dev_id) = relative
            .strip_prefix("checkpoint-")
            .and_then(|s| s.strip_suffix(".json"))
        else {
            continue;
        };
        if dev_id.is_empty() {
            continue;
        }
        let Some(bytes) = transport.read_file(&key)? else {
            continue;
        };
        check_row_checkpoint_version(&bytes)?;
        let shard: RowCheckpointShard = serde_json::from_slice(&bytes).map_err(|e| {
            AppError::codedp(
                "sync-channel.manifest-corrupt",
                format!("检查点清单损坏: {key}: {e}"),
                &[&e.to_string()],
            )
        })?;
        if shard.publisher_device_id != dev_id {
            return Err(AppError::codedp(
                "sync-channel.manifest-corrupt",
                format!(
                    "检查点清单设备标识与文件名不符: {}",
                    shard.publisher_device_id
                ),
                &[&shard.publisher_device_id],
            ));
        }
        if let Some(ref salt) = shard.kdf_salt {
            let _ = decode_kdf_salt(salt)?;
        }
        let replace = match &best {
            None => true,
            Some(cur) => {
                (
                    shard.created_at.as_str(),
                    shard.generation,
                    shard.publisher_device_id.as_str(),
                ) > (
                    cur.created_at.as_str(),
                    cur.generation,
                    cur.publisher_device_id.as_str(),
                )
            }
        };
        if replace {
            best = Some(shard);
        }
    }
    Ok(best)
}

fn fetch_latest_sealed_checkpoint(
    transport: &dyn Transport,
    layout: &ChannelLayout,
    passphrase: &str,
) -> Result<(RowCheckpointShard, Vec<u8>)> {
    if passphrase.is_empty() {
        return Err(AppError::coded(
            "sync-channel.passphrase-required",
            "请输入同步口令",
        ));
    }
    let shard = peek_latest_row_checkpoint(transport, layout)?.ok_or_else(|| {
        AppError::coded("sync-channel.checkpoint-none", "同步通道上还没有检查点快照")
    })?;
    let path = layout.checkpoint_path_for(&shard.publisher_device_id, shard.generation);
    let sealed = transport.read_file(&path)?.ok_or_else(|| {
        AppError::codedp(
            "sync-channel.checkpoint-missing",
            format!("检查点文件缺失: {path}"),
            &[&path],
        )
    })?;
    if sealed.len() as u64 != shard.size || sha256_hex(&sealed) != shard.sha256 {
        return Err(AppError::codedp(
            "sync-channel.checkpoint-corrupt",
            format!("检查点文件校验失败: {path}"),
            &[&path],
        ));
    }
    Ok((shard, sealed))
}

pub fn download_latest_row_checkpoint(
    transport: &dyn Transport,
    layout: &ChannelLayout,
    passphrase: &str,
) -> Result<(RowCheckpointShard, Vec<u8>)> {
    let started = std::time::Instant::now();
    let (shard, sealed) = fetch_latest_sealed_checkpoint(transport, layout, passphrase)?;
    let sealed_size = sealed.len() as u64;
    let mut key_cache = EnvelopeKeyCache::new();
    let raw = decode_snapshot_with_cache(sealed, Some(passphrase), &mut key_cache)?;
    tracing::info!(
        device = %shard.publisher_device_id,
        generation = shard.generation,
        sealed_size,
        raw_size = raw.len() as u64,
        elapsed_ms = started.elapsed().as_millis(),
        "行同步检查点快照已下载到内存"
    );
    Ok((shard, raw))
}

pub fn download_latest_row_checkpoint_to_file(
    transport: &dyn Transport,
    layout: &ChannelLayout,
    passphrase: &str,
    dest_path: &std::path::Path,
) -> Result<RowCheckpointShard> {
    let started = std::time::Instant::now();
    let (shard, sealed) = fetch_latest_sealed_checkpoint(transport, layout, passphrase)?;
    let sealed_size = sealed.len() as u64;
    let mut dest = std::fs::File::create(dest_path)?;
    let mut key_cache = EnvelopeKeyCache::new();
    let raw_size = match decode_snapshot_to_writer_with_cache(
        sealed,
        Some(passphrase),
        &mut dest,
        &mut key_cache,
    ) {
        Ok(raw_size) => raw_size,
        Err(error) => {
            drop(dest);
            ledger_infra::fs_util::cleanup(dest_path);
            return Err(error);
        }
    };
    tracing::info!(
        device = %shard.publisher_device_id,
        generation = shard.generation,
        sealed_size,
        raw_size,
        elapsed_ms = started.elapsed().as_millis(),
        "行同步检查点快照已下载到临时文件"
    );
    Ok(shard)
}
