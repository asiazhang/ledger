use crate::boot::passphrase_cache::{
    AndroidBiometryOutcome, RememberMode, account_for, android_storage_key,
    map_android_biometry_code, uses_biometry_gate,
};

#[test]
fn mode_follows_gate_decision() {
    assert_eq!(
        RememberMode::from_gate(uses_biometry_gate(false)),
        RememberMode::Biometry
    );
    assert_eq!(
        RememberMode::from_gate(uses_biometry_gate(true)),
        RememberMode::DevFallback
    );
}

#[test]
fn mode_serializes_to_kebab_case() {
    assert_eq!(
        serde_json::to_value(RememberMode::Biometry).unwrap(),
        "biometry"
    );
    assert_eq!(
        serde_json::to_value(RememberMode::DevFallback).unwrap(),
        "dev-fallback"
    );
}

#[test]
fn account_scopes_by_book_id() {
    assert_eq!(account_for(None), "master-passphrase");
    assert_eq!(
        account_for(Some("3f2a9c4e-8b1d-4c2a-9f3e-5a7b8c9d0e1f")),
        "master-passphrase-3f2a9c4e-8b1d-4c2a-9f3e-5a7b8c9d0e1f"
    );
    assert_eq!(
        account_for(Some("ab12cd34ef56ab12")),
        "master-passphrase-ab12cd34ef56ab12"
    );
}

#[test]
fn android_biometry_code_maps_all_outcomes() {
    assert_eq!(map_android_biometry_code(0), AndroidBiometryOutcome::Passed);
    assert_eq!(
        map_android_biometry_code(1),
        AndroidBiometryOutcome::Cancelled
    );
    assert_eq!(
        map_android_biometry_code(2),
        AndroidBiometryOutcome::Unavailable
    );
    assert_eq!(
        map_android_biometry_code(-1),
        AndroidBiometryOutcome::Unavailable
    );
    assert_eq!(
        map_android_biometry_code(99),
        AndroidBiometryOutcome::Unavailable
    );
}

#[test]
fn android_storage_key_namespaces_service_and_book() {
    assert_eq!(
        android_storage_key(None),
        "com.zhangheng.ledger:master-passphrase"
    );
    assert_eq!(
        android_storage_key(Some("book-1")),
        "com.zhangheng.ledger:master-passphrase-book-1"
    );
}
