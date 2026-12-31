use std::collections::HashSet;

use ledger_infra::error::{AppError, Result};

pub const SYNC_PASSPHRASE_MIN_LENGTH: usize = 8;

const COMMON_WEAK_PASSPHRASES: &[&str] = &[
    "password",
    "12345678",
    "123456789",
    "1234567890",
    "qwerty123",
    "abcdefgh",
    "00000000",
    "88888888",
];

pub fn validate_new_sync_passphrase(passphrase: &str) -> Result<()> {
    if passphrase.is_empty() {
        return Err(AppError::coded(
            "sync-channel.passphrase-required",
            "请设置同步口令后再开启同步",
        ));
    }
    if passphrase.chars().count() < SYNC_PASSPHRASE_MIN_LENGTH {
        return Err(AppError::coded(
            "sync-channel.passphrase-too-short",
            format!("同步口令至少需要 {SYNC_PASSPHRASE_MIN_LENGTH} 个字符"),
        ));
    }
    let unique: HashSet<char> = passphrase.chars().collect();
    if unique.len() == 1 {
        return Err(AppError::coded(
            "sync-channel.passphrase-too-weak",
            "同步口令不能全部为重复字符",
        ));
    }
    let lower = passphrase.to_ascii_lowercase();
    if COMMON_WEAK_PASSPHRASES.contains(&lower.as_str()) {
        return Err(AppError::coded(
            "sync-channel.passphrase-too-weak",
            "同步口令过于常见，请换用更长的短语",
        ));
    }
    Ok(())
}

pub fn validate_unlock_sync_passphrase(passphrase: &str) -> Result<()> {
    if passphrase.is_empty() {
        return Err(AppError::coded(
            "sync-channel.passphrase-required",
            "请输入同步口令",
        ));
    }
    Ok(())
}
