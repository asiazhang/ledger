use std::io::{self, Read, Write};
use std::path::Path;

use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;

use ledger_infra::error::{AppError, Result};

use crate::envelope::{self, EnvelopeParams};

use super::model::{ChangeBatch, ROW_SYNC_BATCH_VERSION};

pub fn encode_batch(
    batch: &ChangeBatch,
    passphrase: &str,
    params: &EnvelopeParams,
) -> Result<Vec<u8>> {
    let raw = serde_json::to_vec(batch)
        .map_err(|e| AppError::Invalid(format!("行变更批次序列化失败: {e}")))?;
    let compressed = gzip_compress(&raw)?;
    envelope::seal_encrypted_owned(compressed, passphrase, params)
}

pub fn decode_batch(sealed: &[u8], passphrase: Option<&str>) -> Result<ChangeBatch> {
    let compressed = envelope::open_sealed_only(sealed, passphrase)?;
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

pub fn encode_snapshot(
    sqlite_bytes: &[u8],
    passphrase: &str,
    params: &EnvelopeParams,
) -> Result<Vec<u8>> {
    let compressed = gzip_compress(sqlite_bytes)?;
    envelope::seal_encrypted_owned(compressed, passphrase, params)
}

pub fn encode_snapshot_file(
    snapshot_path: &Path,
    passphrase: &str,
    params: &EnvelopeParams,
) -> Result<Vec<u8>> {
    let compressed = gzip_compress_file(snapshot_path)?;
    envelope::seal_encrypted_owned(compressed, passphrase, params)
}

pub fn decode_snapshot(sealed: Vec<u8>, passphrase: Option<&str>) -> Result<Vec<u8>> {
    let compressed = envelope::open_sealed_only_owned(sealed, passphrase)?;
    gzip_decompress(&compressed)
}

pub fn decode_snapshot_to_writer(
    sealed: Vec<u8>,
    passphrase: Option<&str>,
    writer: &mut dyn Write,
) -> Result<u64> {
    let compressed = envelope::open_sealed_only_owned(sealed, passphrase)?;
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
