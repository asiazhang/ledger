use aws_lc_rs::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
use aws_lc_rs::hkdf::{HKDF_SHA256, KeyType, Salt};
use aws_lc_rs::pbkdf2::PBKDF2_HMAC_SHA512;
use aws_lc_rs::rand::{SecureRandom, SystemRandom};
use sha2::{Digest, Sha256};

use ledger_infra::db;
use ledger_infra::error::{AppError, Result};

const MAGIC: &[u8; 4] = b"LSE2";
const LEGACY_MAGIC: &[u8; 4] = b"LSE1";

const VERSION: u8 = 1;

pub const SALT_LEN: usize = 16;

const NONCE_LEN: usize = 12;

const KEY_LEN: usize = 32;

const HKDF_INFO: &[u8] = b"ledger-lse2-aes256gcm-v1";

const VERSION_OFFSET: usize = MAGIC.len();
const ITERATIONS_OFFSET: usize = VERSION_OFFSET + 1;
const DEVICE_SALT_OFFSET: usize = ITERATIONS_OFFSET + 4;
const ENVELOPE_SALT_OFFSET: usize = DEVICE_SALT_OFFSET + SALT_LEN;
const NONCE_OFFSET: usize = ENVELOPE_SALT_OFFSET + SALT_LEN;
const HEADER_LEN: usize = NONCE_OFFSET + NONCE_LEN;

const TAG_LEN: usize = 16;

const MAX_KEY_CACHE_ENTRIES: usize = 32;

pub const DEFAULT_KDF_ITERATIONS: u32 = 256_000;

struct DekKeyLen;

impl KeyType for DekKeyLen {
    fn len(&self) -> usize {
        KEY_LEN
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct KekCacheKey {
    passphrase_digest: [u8; 32],
    device_salt: [u8; SALT_LEN],
    iterations: u32,
}

#[derive(Debug, Default)]
pub struct EnvelopeKeyCache {
    entries: Vec<(KekCacheKey, [u8; KEY_LEN])>,
    #[cfg(test)]
    pbkdf2_calls: usize,
}

impl EnvelopeKeyCache {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn clear(&mut self) {
        for (_, key) in &mut self.entries {
            key.fill(0);
        }
        self.entries.clear();
    }

    #[cfg(test)]
    pub(crate) fn pbkdf2_call_count(&self) -> usize {
        self.pbkdf2_calls
    }

    fn derive_kek(
        &mut self,
        passphrase: &str,
        device_salt: &[u8; SALT_LEN],
        iterations: u32,
    ) -> Result<[u8; KEY_LEN]> {
        let non_zero_iter = std::num::NonZeroU32::new(iterations)
            .ok_or_else(|| envelope_corrupt("信封 KDF 参数非法"))?;
        let passphrase_digest: [u8; 32] = Sha256::digest(passphrase.as_bytes()).into();
        let cache_key = KekCacheKey {
            passphrase_digest,
            device_salt: *device_salt,
            iterations,
        };
        if let Some((_, kek)) = self.entries.iter().find(|(k, _)| *k == cache_key) {
            return Ok(*kek);
        }
        let mut kek = [0u8; KEY_LEN];
        aws_lc_rs::pbkdf2::derive(
            PBKDF2_HMAC_SHA512,
            non_zero_iter,
            device_salt,
            passphrase.as_bytes(),
            &mut kek,
        );
        #[cfg(test)]
        {
            self.pbkdf2_calls += 1;
        }
        if self.entries.len() >= MAX_KEY_CACHE_ENTRIES {
            self.entries[0].1.fill(0);
            self.entries.remove(0);
        }
        self.entries.push((cache_key, kek));
        Ok(kek)
    }
}

impl Drop for EnvelopeKeyCache {
    fn drop(&mut self) {
        self.clear();
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EnvelopeParams {
    pub kdf_iterations: u32,
}

impl Default for EnvelopeParams {
    fn default() -> Self {
        Self {
            kdf_iterations: DEFAULT_KDF_ITERATIONS,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EnvelopeMode<'a> {
    Plaintext,
    Encrypted { passphrase: &'a str },
}

impl EnvelopeMode<'_> {
    pub fn is_plaintext(&self) -> bool {
        matches!(self, Self::Plaintext)
    }
}

pub fn generate_device_salt() -> Result<[u8; SALT_LEN]> {
    let mut salt = [0u8; SALT_LEN];
    SystemRandom::new()
        .fill(&mut salt)
        .map_err(|_| AppError::Invalid("信封盐随机源不可用".to_string()))?;
    Ok(salt)
}

pub fn is_sealed(bytes: &[u8]) -> bool {
    bytes.starts_with(MAGIC)
}

pub fn is_legacy_sealed(bytes: &[u8]) -> bool {
    bytes.starts_with(LEGACY_MAGIC)
}

pub fn seal(payload: &[u8], mode: &EnvelopeMode<'_>, params: &EnvelopeParams) -> Result<Vec<u8>> {
    let EnvelopeMode::Encrypted { passphrase } = mode else {
        return Ok(payload.to_vec());
    };
    if passphrase.is_empty() {
        return Err(AppError::coded(
            "encryption.passphrase-empty",
            "主口令不能为空",
        ));
    }
    let mut owned = Vec::with_capacity(HEADER_LEN + payload.len() + TAG_LEN);
    owned.extend_from_slice(payload);
    seal_encrypted_owned(owned, passphrase, params)
}

pub fn open_sealed_only(envelope: &[u8], passphrase: Option<&str>) -> Result<Vec<u8>> {
    let mut cache = EnvelopeKeyCache::new();
    open_sealed_only_with_cache(envelope, passphrase, &mut cache)
}

pub fn open_sealed_only_with_cache(
    envelope: &[u8],
    passphrase: Option<&str>,
    cache: &mut EnvelopeKeyCache,
) -> Result<Vec<u8>> {
    if is_legacy_sealed(envelope) {
        return Err(legacy_version_error());
    }
    if !is_sealed(envelope) {
        return Err(plaintext_rejected_error());
    }
    open_owned_with_cache(envelope.to_vec(), passphrase, cache)
}

pub fn open_sealed_only_owned(envelope: Vec<u8>, passphrase: Option<&str>) -> Result<Vec<u8>> {
    let mut cache = EnvelopeKeyCache::new();
    open_sealed_only_owned_with_cache(envelope, passphrase, &mut cache)
}

pub fn open_sealed_only_owned_with_cache(
    envelope: Vec<u8>,
    passphrase: Option<&str>,
    cache: &mut EnvelopeKeyCache,
) -> Result<Vec<u8>> {
    if is_legacy_sealed(&envelope) {
        return Err(legacy_version_error());
    }
    if !is_sealed(&envelope) {
        return Err(plaintext_rejected_error());
    }
    open_owned_with_cache(envelope, passphrase, cache)
}

fn legacy_version_error() -> AppError {
    AppError::coded(
        "sync-channel.envelope-version-legacy",
        "同步信封为旧版 LSE1 格式，请在来源设备升级并重新发布检查点后再同步",
    )
}

fn plaintext_rejected_error() -> AppError {
    AppError::coded(
        "sync-channel.envelope-plaintext-rejected",
        "同步通道存在未加密数据，已拒绝读取",
    )
}

pub fn seal_encrypted(
    payload: &[u8],
    passphrase: &str,
    params: &EnvelopeParams,
) -> Result<Vec<u8>> {
    seal(payload, &EnvelopeMode::Encrypted { passphrase }, params)
}

pub fn seal_encrypted_owned(
    payload: Vec<u8>,
    passphrase: &str,
    params: &EnvelopeParams,
) -> Result<Vec<u8>> {
    let device_salt = generate_device_salt()?;
    let mut cache = EnvelopeKeyCache::new();
    seal_encrypted_owned_with_cache(payload, passphrase, &device_salt, params, &mut cache)
}

pub fn seal_encrypted_owned_with_cache(
    mut payload: Vec<u8>,
    passphrase: &str,
    device_salt: &[u8; SALT_LEN],
    params: &EnvelopeParams,
    cache: &mut EnvelopeKeyCache,
) -> Result<Vec<u8>> {
    if passphrase.is_empty() {
        return Err(AppError::coded(
            "encryption.passphrase-empty",
            "主口令不能为空",
        ));
    }
    let mut envelope_salt = [0u8; SALT_LEN];
    let mut nonce_bytes = [0u8; NONCE_LEN];
    let rng = SystemRandom::new();
    rng.fill(&mut envelope_salt)
        .map_err(|_| AppError::Invalid("信封盐随机源不可用".to_string()))?;
    rng.fill(&mut nonce_bytes)
        .map_err(|_| AppError::Invalid("信封 nonce 随机源不可用".to_string()))?;
    let kek = cache.derive_kek(passphrase, device_salt, params.kdf_iterations)?;
    let dek = derive_dek(&kek, &envelope_salt)?;
    let header = header_bytes(
        params.kdf_iterations,
        device_salt,
        &envelope_salt,
        &nonce_bytes,
    );
    let sealing_key = LessSafeKey::new(
        UnboundKey::new(&AES_256_GCM, &dek)
            .map_err(|_| AppError::Invalid("信封密钥初始化失败".to_string()))?,
    );
    payload.reserve_exact(HEADER_LEN + TAG_LEN);
    payload.splice(0..0, header.iter().copied());
    let nonce = Nonce::try_assume_unique_for_key(&nonce_bytes)
        .map_err(|_| AppError::Invalid("信封 nonce 非法".to_string()))?;
    let tag = sealing_key
        .seal_in_place_separate_tag(nonce, Aad::from(&header[..]), &mut payload[HEADER_LEN..])
        .map_err(|_| AppError::Invalid("信封加密失败".to_string()))?;
    payload.extend_from_slice(tag.as_ref());
    Ok(payload)
}

pub fn open_owned(envelope: Vec<u8>, passphrase: Option<&str>) -> Result<Vec<u8>> {
    let mut cache = EnvelopeKeyCache::new();
    open_owned_with_cache(envelope, passphrase, &mut cache)
}

pub fn open_owned_with_cache(
    mut envelope: Vec<u8>,
    passphrase: Option<&str>,
    cache: &mut EnvelopeKeyCache,
) -> Result<Vec<u8>> {
    if is_legacy_sealed(&envelope) {
        return Err(legacy_version_error());
    }
    if !is_sealed(&envelope) {
        return Ok(envelope);
    }
    if envelope.len() < HEADER_LEN + TAG_LEN {
        return Err(envelope_corrupt("信封长度不足"));
    }
    if envelope[VERSION_OFFSET] != VERSION {
        return Err(envelope_corrupt("信封版本未知"));
    }
    let iterations = u32::from_le_bytes(
        envelope[ITERATIONS_OFFSET..DEVICE_SALT_OFFSET]
            .try_into()
            .map_err(|_| envelope_corrupt("信封头损坏"))?,
    );
    let mut header = [0u8; HEADER_LEN];
    header.copy_from_slice(&envelope[..HEADER_LEN]);
    let mut device_salt = [0u8; SALT_LEN];
    device_salt.copy_from_slice(&envelope[DEVICE_SALT_OFFSET..ENVELOPE_SALT_OFFSET]);
    let mut envelope_salt = [0u8; SALT_LEN];
    envelope_salt.copy_from_slice(&envelope[ENVELOPE_SALT_OFFSET..NONCE_OFFSET]);
    let nonce_bytes: [u8; NONCE_LEN] = envelope[NONCE_OFFSET..HEADER_LEN]
        .try_into()
        .map_err(|_| envelope_corrupt("信封头损坏"))?;
    if iterations == 0 {
        return Err(envelope_corrupt("信封 KDF 参数非法"));
    }
    let passphrase = passphrase.ok_or_else(|| {
        AppError::coded(
            "sync-channel.passphrase-required",
            "同步通道上有加密数据，需要主口令才能读取",
        )
    })?;
    let kek = cache.derive_kek(passphrase, &device_salt, iterations)?;
    let dek = derive_dek(&kek, &envelope_salt)?;
    let opening_key = LessSafeKey::new(
        UnboundKey::new(&AES_256_GCM, &dek)
            .map_err(|_| AppError::Invalid("信封密钥初始化失败".to_string()))?,
    );
    envelope.drain(..HEADER_LEN);
    let nonce = Nonce::try_assume_unique_for_key(&nonce_bytes)
        .map_err(|_| AppError::Invalid("信封 nonce 非法".to_string()))?;
    let plaintext_len = opening_key
        .open_in_place(nonce, Aad::from(&header[..]), &mut envelope)
        .map_err(|_| db::encryption::passphrase_incorrect_error())?
        .len();
    envelope.truncate(plaintext_len);
    Ok(envelope)
}

pub fn open(envelope: &[u8], passphrase: Option<&str>) -> Result<Vec<u8>> {
    open_owned(envelope.to_vec(), passphrase)
}

fn derive_dek(kek: &[u8; KEY_LEN], envelope_salt: &[u8; SALT_LEN]) -> Result<[u8; KEY_LEN]> {
    let prk = Salt::new(HKDF_SHA256, envelope_salt).extract(kek);
    let okm = prk
        .expand(&[HKDF_INFO], DekKeyLen)
        .map_err(|_| AppError::Invalid("信封子密钥派生失败".to_string()))?;
    let mut dek = [0u8; KEY_LEN];
    okm.fill(&mut dek)
        .map_err(|_| AppError::Invalid("信封子密钥输出失败".to_string()))?;
    Ok(dek)
}

fn header_bytes(
    iterations: u32,
    device_salt: &[u8; SALT_LEN],
    envelope_salt: &[u8; SALT_LEN],
    nonce: &[u8; NONCE_LEN],
) -> [u8; HEADER_LEN] {
    let mut header = [0u8; HEADER_LEN];
    header[..MAGIC.len()].copy_from_slice(MAGIC);
    header[VERSION_OFFSET] = VERSION;
    header[ITERATIONS_OFFSET..DEVICE_SALT_OFFSET].copy_from_slice(&iterations.to_le_bytes());
    header[DEVICE_SALT_OFFSET..ENVELOPE_SALT_OFFSET].copy_from_slice(device_salt);
    header[ENVELOPE_SALT_OFFSET..NONCE_OFFSET].copy_from_slice(envelope_salt);
    header[NONCE_OFFSET..HEADER_LEN].copy_from_slice(nonce);
    header
}

fn envelope_corrupt(detail: &str) -> AppError {
    AppError::codedp(
        "sync-channel.envelope-corrupt",
        format!("同步信封损坏，无法解析：{detail}"),
        &[detail],
    )
}
