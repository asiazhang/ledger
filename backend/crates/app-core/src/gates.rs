use ledger_infra::db;
use ledger_infra::db::boot::BootFailureGate;
use ledger_infra::db::encryption::EncryptionGate;
use ledger_infra::error::{AppError, Result};

pub const LOCKED_ALLOWED_COMMANDS: &[&str] = &[
    "get_boot_status",
    "get_encryption_status",
    "get_api_server_status",
    "unlock_encryption",
    "unlock_with_remembered_passphrase",
    "get_remember_passphrase_support",
    "reset_after_forgotten_passphrase",
    "get_backup_meta",
    "restore_backup",
    "restart_app",
    "confirm_window_close",
];

pub const BOOT_FAILURE_ALLOWED_COMMANDS: &[&str] = &[
    "get_boot_status",
    "reset_after_startup_failure",
    "get_backup_meta",
    "get_encryption_status",
    "restore_backup",
    "list_books",
    "switch_book",
    "restart_app",
    "confirm_window_close",
];

pub fn encryption_locked_error() -> AppError {
    AppError::coded("encryption.locked", "应用已锁定，请先解锁后再操作")
}

pub fn check_command_gate(
    cmd: &str,
    gate: &EncryptionGate,
    boot_gate: &BootFailureGate,
) -> Result<()> {
    if boot_gate.is_failed() && !BOOT_FAILURE_ALLOWED_COMMANDS.contains(&cmd) {
        return Err(db::boot::gate_rejection_error());
    }
    if gate.is_locked() && !LOCKED_ALLOWED_COMMANDS.contains(&cmd) {
        return Err(encryption_locked_error());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allowlists_match_expected_counts() {
        assert_eq!(LOCKED_ALLOWED_COMMANDS.len(), 11);
        assert_eq!(BOOT_FAILURE_ALLOWED_COMMANDS.len(), 9);
        assert!(LOCKED_ALLOWED_COMMANDS.contains(&"get_api_server_status"));
        assert!(!BOOT_FAILURE_ALLOWED_COMMANDS.contains(&"get_api_server_status"));
        assert!(BOOT_FAILURE_ALLOWED_COMMANDS.contains(&"list_books"));
        assert!(BOOT_FAILURE_ALLOWED_COMMANDS.contains(&"switch_book"));
    }

    #[test]
    fn gate_rejects_disallowed_commands_with_stable_codes() {
        let locked = EncryptionGate::new(true);
        let ok_boot = BootFailureGate::new();
        let err = check_command_gate("list_accounts", &locked, &ok_boot).unwrap_err();
        assert!(err.is_code("encryption.locked"));
        assert!(check_command_gate("get_encryption_status", &locked, &ok_boot).is_ok());

        let unlocked = EncryptionGate::new(false);
        let failed_boot = BootFailureGate::new();
        failed_boot.set_failed(Some("boot.db-unreadable"));
        let err = check_command_gate("list_accounts", &unlocked, &failed_boot).unwrap_err();
        assert!(err.code().is_some());
        assert!(check_command_gate("reset_after_startup_failure", &unlocked, &failed_boot).is_ok());
    }
}
