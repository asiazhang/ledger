use std::io::{self, Read, Write};
use std::path::Path;

use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;

use ledger_infra::error::{AppError, Result};

use crate::envelope::{self, EnvelopeKeyCache, EnvelopeParams, SALT_LEN};

use super::model::{ChangeBatch, ROW_SYNC_BATCH_VERSION};

pub fn encode_batch(
    batch: &ChangeBatch,
    passphrase: &str,
    params: &EnvelopeParams,
) -> Result<Vec<u8>> {
    let device_salt = envelope::generate_device_salt()?;
    let mut cache = EnvelopeKeyCache::new();
    encode_batch_with_cache(batch, passphrase, &device_salt, params, &mut cache)
}

pub(crate) fn encode_batch_with_cache(
    batch: &ChangeBatch,
    passphrase: &str,
    device_salt: &[u8; SALT_LEN],
    params: &EnvelopeParams,
    cache: &mut EnvelopeKeyCache,
) -> Result<Vec<u8>> {
    let raw = serde_json::to_vec(batch)
        .map_err(|e| AppError::Invalid(format!("行变更批次序列化失败: {e}")))?;
    let compressed = gzip_compress(&raw)?;
    envelope::seal_encrypted_owned_with_cache(compressed, passphrase, device_salt, params, cache)
}

pub fn decode_batch(sealed: &[u8], passphrase: Option<&str>) -> Result<ChangeBatch> {
    let mut cache = EnvelopeKeyCache::new();
    decode_batch_with_cache(sealed, passphrase, &mut cache)
}

pub(crate) fn decode_batch_with_cache(
    sealed: &[u8],
    passphrase: Option<&str>,
    cache: &mut EnvelopeKeyCache,
) -> Result<ChangeBatch> {
    let compressed = envelope::open_sealed_only_with_cache(sealed, passphrase, cache)?;
    let raw = gzip_decompress(&compressed)?;
    let batch: ChangeBatch = serde_json::from_slice(&raw).map_err(|e| {
        AppError::codedp(
            "sync-channel.segment-corrupt",
            format!("行变更批次解析失败: {e}"),
            &[&e.to_string()],
        )
    })?;
    if batch.version != ROW_SYNC_BATCH_VERSION {
        return Err(AppError::coded(
            "sync-channel.manifest-version-newer",
            format!(
                "同步分段版本 {} 高于当前应用支持版本 {ROW_SYNC_BATCH_VERSION}",
                batch.version
            ),
        ));
    }
    Ok(batch)
}

pub fn encode_snapshot_file(
    snapshot_path: &Path,
    passphrase: &str,
    params: &EnvelopeParams,
) -> Result<Vec<u8>> {
    let device_salt = envelope::generate_device_salt()?;
    let mut cache = EnvelopeKeyCache::new();
    encode_snapshot_file_with_cache(snapshot_path, passphrase, &device_salt, params, &mut cache)
}

pub(crate) fn encode_snapshot_file_with_cache(
    snapshot_path: &Path,
    passphrase: &str,
    device_salt: &[u8; SALT_LEN],
    params: &EnvelopeParams,
    cache: &mut EnvelopeKeyCache,
) -> Result<Vec<u8>> {
    let compressed = gzip_compress_file(snapshot_path)?;
    envelope::seal_encrypted_owned_with_cache(compressed, passphrase, device_salt, params, cache)
}

pub fn decode_snapshot(sealed: Vec<u8>, passphrase: Option<&str>) -> Result<Vec<u8>> {
    let mut cache = EnvelopeKeyCache::new();
    decode_snapshot_with_cache(sealed, passphrase, &mut cache)
}

pub(crate) fn decode_snapshot_with_cache(
    sealed: Vec<u8>,
    passphrase: Option<&str>,
    cache: &mut EnvelopeKeyCache,
) -> Result<Vec<u8>> {
    let compressed = envelope::open_sealed_only_owned_with_cache(sealed, passphrase, cache)?;
    gzip_decompress(&compressed)
}

pub fn decode_snapshot_to_writer(
    sealed: Vec<u8>,
    passphrase: Option<&str>,
    writer: &mut dyn Write,
) -> Result<u64> {
    let mut cache = EnvelopeKeyCache::new();
    decode_snapshot_to_writer_with_cache(sealed, passphrase, writer, &mut cache)
}

pub(crate) fn decode_snapshot_to_writer_with_cache(
    sealed: Vec<u8>,
    passphrase: Option<&str>,
    writer: &mut dyn Write,
    cache: &mut EnvelopeKeyCache,
) -> Result<u64> {
    let compressed = envelope::open_sealed_only_owned_with_cache(sealed, passphrase, cache)?;
    let mut decoder = GzDecoder::new(&compressed[..]);
    let mut buffer = vec![0u8; 64 * 1024];
    let mut written: u64 = 0;
    loop {
        let read = decoder.read(&mut buffer).map_err(|e| {
            AppError::codedp(
                "sync-channel.segment-corrupt",
                format!("同步载荷解压失败: {e}"),
                &[&e.to_string()],
            )
        })?;
        if read == 0 {
            break;
        }
        writer
            .write_all(&buffer[..read])
            .map_err(|e| AppError::Io(format!("同步快照写入失败: {e}")))?;
        written += read as u64;
    }
    Ok(written)
}

fn gzip_compress(raw: &[u8]) -> Result<Vec<u8>> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(raw)
        .map_err(|e| AppError::Io(format!("同步载荷压缩失败: {e}")))?;
    encoder
        .finish()
        .map_err(|e| AppError::Io(format!("同步载荷压缩收尾失败: {e}")))
}

fn gzip_compress_file(snapshot_path: &Path) -> Result<Vec<u8>> {
    let file = std::fs::File::open(snapshot_path)
        .map_err(|e| AppError::Io(format!("同步快照读取失败: {e}")))?;
    let mut reader = io::BufReader::with_capacity(64 * 1024, file);
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    io::copy(&mut reader, &mut encoder)
        .map_err(|e| AppError::Io(format!("同步载荷压缩失败: {e}")))?;
    encoder
        .finish()
        .map_err(|e| AppError::Io(format!("同步载荷压缩收尾失败: {e}")))
}

fn gzip_decompress(compressed: &[u8]) -> Result<Vec<u8>> {
    let mut decoder = GzDecoder::new(compressed);
    let mut raw = Vec::new();
    decoder.read_to_end(&mut raw).map_err(|e| {
        AppError::codedp(
            "sync-channel.segment-corrupt",
            format!("同步载荷解压失败: {e}"),
            &[&e.to_string()],
        )
    })?;
    Ok(raw)
}
