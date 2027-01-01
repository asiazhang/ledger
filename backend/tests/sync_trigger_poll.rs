#![cfg_attr(
    test,
    allow(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::todo,
        clippy::unimplemented,
        clippy::unreachable
    )
)]

use std::sync::Arc;
use std::time::{Duration, Instant};

use ledger_infra::db;
use ledger_infra::db::boot::BootFailureGate;
use ledger_infra::db::encryption::EncryptionGate;
use ledger_infra::settings::{self, SettingKey};
use ledger_integration_test_support::{
    NoopSink, S3Addressing, S3StubConfig, ScratchDir, spawn_s3_stub,
};
use ledger_sync_engine::trigger::{forget_sync_passphrase, remember_sync_passphrase};
use ledger_sync_engine::{
    SyncChannelConfig, SyncTriggerContext, TriggerTimings, start_sync_scheduler_with,
};

#[tokio::test]
async fn poll_interval_elapses_into_a_round() {
    let stub = spawn_s3_stub(S3StubConfig::new(S3Addressing::PathStyle));

    let dir = ScratchDir::new("sync-poll-it");
    let db = db::open_db_in(&dir).unwrap();
    let conn = db.conn.clone();

    {
        let guard = conn.lock().unwrap();
        guard
            .execute("UPDATE sync_state SET enabled = 1 WHERE id = 1", [])
            .unwrap();
        settings::set(
            &guard,
            SettingKey::SyncChannelConfig,
            &SyncChannelConfig {
                endpoint: stub.endpoint.clone(),
                region: stub.region.clone(),
                bucket: stub.bucket.clone(),
                access_key: stub.access_key.clone(),
                secret_key: "test-secret-key".into(),
                prefix: String::new(),
                path_style: true,
                space_id: "family".into(),
            },
        )
        .unwrap();
    }
    remember_sync_passphrase(None, Some("test-sync-pass".into()));

    start_sync_scheduler_with(
        SyncTriggerContext {
            conn: conn.clone(),
            encryption_gate: EncryptionGate::new(false),
            boot_failure_gate: BootFailureGate::new(),
            emitter: Arc::new(NoopSink),
        },
        TriggerTimings {
            poll_interval: Duration::from_millis(200),
            write_debounce: Duration::from_millis(50),
        },
    );

    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let stamped = {
            let guard = conn.lock().unwrap();
            settings::get::<Option<String>>(&guard, SettingKey::SyncLastSyncAt, None)
                .unwrap()
                .is_some()
        };
        if stamped {
            break;
        }
        assert!(
            Instant::now() < deadline,
            "低频轮询未在限时内跑出成功轮次（上次同步时刻未落库）"
        );
        std::thread::sleep(Duration::from_millis(50));
    }
    forget_sync_passphrase();
}
