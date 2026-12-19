use rusqlite::Connection;
use serde::Serialize;
use serde::de::DeserializeOwned;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SettingKey {
    AutoBackupEnabled,
    AutoBackupDirty,
    AutoBackupLastBackupAt,
    AutoBackupConsecutiveFailures,
    AutoBackupNextDueAt,
    LogLevel,
    LedgerBaseCurrency,
    SyncChannelConfig,
    SyncLastSyncAt,
    SyncConsecutiveFailures,
    SyncLastFailureAt,
    SyncLastFailureCode,
    BookFingerprint,
}

impl SettingKey {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::AutoBackupEnabled => "auto_backup.enabled",
            Self::AutoBackupDirty => "auto_backup.dirty",
            Self::AutoBackupLastBackupAt => "auto_backup.last_backup_at",
            Self::AutoBackupConsecutiveFailures => "auto_backup.consecutive_failures",
            Self::AutoBackupNextDueAt => "auto_backup.next_due_at",
            Self::LogLevel => "logging.level",
            Self::LedgerBaseCurrency => "ledger.base_currency",
            Self::SyncChannelConfig => "sync.channel.config",
            Self::SyncLastSyncAt => "sync.last_sync_at",
            Self::SyncConsecutiveFailures => "sync.consecutive_failures",
            Self::SyncLastFailureAt => "sync.last_failure_at",
            Self::SyncLastFailureCode => "sync.last_failure_code",
            Self::BookFingerprint => "book.fingerprint",
        }
    }
}

pub fn get<T: DeserializeOwned>(
    conn: &Connection,
    key: SettingKey,
    default: T,
) -> crate::error::Result<T> {
    let row: std::result::Result<String, _> = conn.query_row(
        "SELECT value FROM app_settings WHERE key = ?1",
        [key.as_str()],
        |row| row.get(0),
    );
    match row {
        Ok(json) => serde_json::from_str(&json).map_err(crate::error::AppError::from),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(default),
        Err(e) => Err(e.into()),
    }
}

pub fn set<T: Serialize>(
    conn: &Connection,
    key: SettingKey,
    value: &T,
) -> crate::error::Result<()> {
    let json = serde_json::to_string(value)?;
    conn.execute(
        "INSERT INTO app_settings(key, value) VALUES(?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        rusqlite::params![key.as_str(), json],
    )?;
    Ok(())
}

pub fn clear(conn: &Connection, key: SettingKey) -> crate::error::Result<()> {
    conn.execute("DELETE FROM app_settings WHERE key = ?1", [key.as_str()])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn_without_app_settings() -> rusqlite::Connection {
        let c = tauri_app_lib::test_support::open();
        c.execute("DROP TABLE app_settings", [])
            .expect("删除 app_settings");
        c
    }

    #[test]
    fn get_missing_table_propagates_error() {
        let c = conn_without_app_settings();
        assert!(get(&c, SettingKey::LogLevel, "info".to_string()).is_err());
    }

    #[test]
    fn set_missing_table_propagates_error() {
        let c = conn_without_app_settings();
        assert!(set(&c, SettingKey::AutoBackupDirty, &true).is_err());
    }

    #[test]
    fn clear_missing_table_propagates_error() {
        let c = conn_without_app_settings();
        assert!(clear(&c, SettingKey::LogLevel).is_err());
    }

    #[test]
    fn get_wrong_schema_table_propagates_error() {
        let c = tauri_app_lib::test_support::open();
        c.execute("DROP TABLE app_settings", [])
            .expect("删除 app_settings");
        c.execute("CREATE TABLE app_settings(key TEXT PRIMARY KEY)", [])
            .expect("建错schema表");
        assert!(get(&c, SettingKey::LogLevel, "info".to_string()).is_err());
    }

    #[test]
    fn keys_are_feature_dot_name() {
        assert_eq!(
            SettingKey::AutoBackupEnabled.as_str(),
            "auto_backup.enabled"
        );
        assert_eq!(SettingKey::AutoBackupDirty.as_str(), "auto_backup.dirty");
        assert_eq!(
            SettingKey::AutoBackupLastBackupAt.as_str(),
            "auto_backup.last_backup_at"
        );
        assert_eq!(
            SettingKey::AutoBackupNextDueAt.as_str(),
            "auto_backup.next_due_at"
        );
        assert_eq!(SettingKey::LogLevel.as_str(), "logging.level");
        assert_eq!(SettingKey::BookFingerprint.as_str(), "book.fingerprint");
    }
}
