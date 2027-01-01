use crate::EnvelopeMode;
use crate::SyncChannelConfig;
use crate::tests::common::direct;
use crate::trigger::{
    SessionEnvelope, build_channel, configured_channel, record_sync_failure, record_sync_success,
    run_auto_round, sync_failure_alerting,
};
use ledger_infra::settings::{self, SettingKey};
use ledger_integration_test_support as test_support;

#[test]
fn channel_config_roundtrip_through_settings_single_point() {
    let conn = test_support::open();
    assert!(
        configured_channel(&conn).unwrap().is_none(),
        "新库未配置通道"
    );

    let config = SyncChannelConfig {
        endpoint: "https://s3.example.com".into(),
        region: "cn-hangzhou".into(),
        bucket: "ledger".into(),
        prefix: "sync/family".into(),
        access_key: "ak".into(),
        secret_key: "sk".into(),
        path_style: true,
        space_id: "family".into(),
    };
    settings::set(&conn, SettingKey::SyncChannelConfig, &config).unwrap();
    assert_eq!(
        configured_channel(&conn).unwrap().as_ref(),
        Some(&config),
        "读回经同一单点，值与写入一致"
    );
}

#[test]
fn missing_space_id_deserializes_to_default() {
    let config: SyncChannelConfig =
        serde_json::from_str(r#"{"endpoint":"https://s3.example.com"}"#).unwrap();
    assert_eq!(config.space_id, "default");
    assert_eq!(config.endpoint, "https://s3.example.com");
}

#[test]
fn legacy_config_with_retired_backend_keys_still_deserializes() {
    let config: SyncChannelConfig = serde_json::from_str(
        r#"{"backend":"webdav","base_url":"https://dav.example.com/dav/",
            "username":"n","password":"p","space_id":"family"}"#,
    )
    .unwrap();
    assert_eq!(config.space_id, "family", "已识别字段照常取值");
    assert_eq!(config.endpoint, "");
    assert_eq!(config.region, "");
    assert_eq!(config.bucket, "");
    assert_eq!(config.prefix, "");
    assert_eq!(config.access_key, "");
    assert_eq!(config.secret_key, "");
    assert!(!config.path_style);
}

#[test]
fn unknown_config_keys_are_ignored() {
    let config: SyncChannelConfig = serde_json::from_str(
        r#"{"endpoint":"https://s3.example.com","bucket":"ledger","future_option":true}"#,
    )
    .unwrap();
    assert_eq!(config.endpoint, "https://s3.example.com");
    assert_eq!(config.bucket, "ledger");
}

#[test]
fn build_channel_rejects_invalid_space_with_coded_error() {
    let config = SyncChannelConfig {
        endpoint: "https://s3.example.com".into(),
        region: "cn-hangzhou".into(),
        bucket: "ledger".into(),
        access_key: "ak".into(),
        secret_key: "sk".into(),
        space_id: "///".into(),
        ..Default::default()
    };
    let err = match build_channel(&config) {
        Ok(_) => panic!("非法空间应被拒"),
        Err(e) => e,
    };
    assert!(err.is_code("sync-channel.book-id-invalid"), "实际: {err:?}");
}

#[test]
fn session_envelope_follows_session_passphrase() {
    SessionEnvelope::forget();
    assert_eq!(
        SessionEnvelope::current(),
        SessionEnvelope::Plaintext,
        "无会话记忆 = 明文形态（明文库的正常形态）"
    );

    SessionEnvelope::remember(SessionEnvelope::Encrypted("master-pass".into()));
    assert_eq!(
        SessionEnvelope::current(),
        SessionEnvelope::Encrypted("master-pass".into())
    );
    assert!(matches!(
        SessionEnvelope::current().mode(),
        EnvelopeMode::Encrypted { passphrase } if passphrase == "master-pass"
    ));

    SessionEnvelope::forget();
    assert_eq!(SessionEnvelope::current(), SessionEnvelope::Plaintext);
    assert_eq!(
        SessionEnvelope::Plaintext.mode(),
        EnvelopeMode::Plaintext,
        "明文形态对应的信封模式是明文直通"
    );
}

#[test]
fn auto_round_without_channel_is_a_noop() {
    let conn = test_support::open();
    let outcome = run_auto_round(&direct(&conn), &SessionEnvelope::Plaintext).unwrap();
    assert!(outcome.is_none(), "未配置通道：自动轮次零动作");
    assert_eq!(
        settings::get::<Option<String>>(&conn, SettingKey::SyncLastSyncAt, None).unwrap(),
        None,
        "零动作轮次不更新成功时刻"
    );
}

#[test]
fn sync_failure_recording_counts_and_alerts_then_success_clears() {
    let conn = test_support::open();
    for i in 1..=3 {
        record_sync_failure(&conn, Some("sync-channel.transport-failed")).unwrap();
        let count: u32 = settings::get(&conn, SettingKey::SyncConsecutiveFailures, 0).unwrap();
        assert_eq!(count, i, "第 {i} 次失败计数应为 {i}");
        assert_eq!(sync_failure_alerting(count), i >= 3, "第 {i} 次的告警态");
    }
    assert!(
        settings::get::<Option<String>>(&conn, SettingKey::SyncLastFailureAt, None)
            .unwrap()
            .is_some(),
        "应落最近失败时间"
    );
    assert_eq!(
        settings::get::<Option<String>>(&conn, SettingKey::SyncLastFailureCode, None)
            .unwrap()
            .as_deref(),
        Some("sync-channel.transport-failed"),
        "应落最近失败原因码"
    );
    record_sync_success(&conn).unwrap();
    assert_eq!(
        settings::get::<u32>(&conn, SettingKey::SyncConsecutiveFailures, 9).unwrap(),
        0,
        "成功后连续失败应清零"
    );
    assert!(!sync_failure_alerting(0));
    assert!(
        settings::get::<Option<String>>(&conn, SettingKey::SyncLastSyncAt, None)
            .unwrap()
            .is_some(),
        "成功后应有上次同步时刻"
    );
}

#[test]
fn write_after_sync_debounce_runs_one_round_per_burst() {
    let window = std::time::Duration::from_millis(80);

    let (tx, rx) = std::sync::mpsc::channel::<()>();
    tx.send(()).unwrap();
    assert!(
        rx.recv_timeout(window).is_ok(),
        "外层应先消费触发收尾的那个写信号"
    );
    crate::trigger::drain_write_signals(&rx, window);
    assert!(
        rx.try_recv().is_err(),
        "单次写不应残留信号（否则第二轮空转）"
    );

    let (tx, rx) = std::sync::mpsc::channel::<()>();
    tx.send(()).unwrap();
    assert!(rx.recv_timeout(window).is_ok(), "外层先消费首个写信号");
    let late = tx.clone();
    let sender = std::thread::spawn(move || {
        std::thread::sleep(window / 2);
        late.send(()).expect("中途写应可投递");
    });
    crate::trigger::drain_write_signals(&rx, window);
    sender.join().expect("投递线程应结束");
    assert!(
        rx.try_recv().is_err(),
        "窗口中途的写应被吸干合流（不触发第二轮）"
    );

    let (tx, rx) = std::sync::mpsc::channel::<()>();
    tx.send(()).unwrap();
    assert!(rx.recv_timeout(window).is_ok(), "外层先消费首个写信号");
    drop(tx);
    crate::trigger::drain_write_signals(&rx, window);
}

#[test]
fn write_signal_is_delivered_into_the_channel() {
    use std::sync::OnceLock;
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    let slot: OnceLock<std::sync::mpsc::Sender<()>> = OnceLock::new();
    assert!(slot.set(tx).is_ok());

    crate::trigger::notify_write_signal(&slot);
    assert!(
        rx.try_recv().is_ok(),
        "通道在位：本地产出 op 应投递一次写信号"
    );
    assert!(rx.try_recv().is_err(), "一次产出一次信号（不重复投递）");

    let empty: OnceLock<std::sync::mpsc::Sender<()>> = OnceLock::new();
    crate::trigger::notify_write_signal(&empty);
}

use crate::RoundConn;
use crate::channel::SyncRoundReport;
use crate::trigger::sync_now_round_with_latch;
use std::sync::{Arc, Mutex};

fn begin_expect(key: u64) -> crate::trigger::round_gate::RoundHandle {
    match crate::trigger::round_gate::begin_round(key) {
        crate::trigger::round_gate::RoundStart::Began(handle) => handle,
        crate::trigger::round_gate::RoundStart::InFlight(_) => {
            panic!("空闲键上登记应成功")
        }
    }
}

#[test]
fn in_flight_mutex_keys_by_connection_identity() {
    let conn_a = test_support::open();
    let conn_b = test_support::open();
    let key_a = crate::DirectConn::new(&conn_a).round_key();
    let key_b = crate::DirectConn::new(&conn_b).round_key();
    assert_ne!(key_a, key_b, "不同连接是不同库，身份键应不同");

    let handle_a = begin_expect(key_a);
    assert!(matches!(
        crate::trigger::round_gate::begin_round(key_a),
        crate::trigger::round_gate::RoundStart::InFlight(_)
    ));
    let handle_b = begin_expect(key_b);
    handle_a.complete(Ok(SyncRoundReport::default()));
    handle_b.complete(Ok(SyncRoundReport::default()));
}

#[test]
fn auto_round_gives_up_silently_when_connection_lock_is_busy() {
    let conn = Arc::new(Mutex::new(test_support::open()));
    let locks = super::scheduler::AutoRoundConn::new(&conn)
        .with_lock_timeout(std::time::Duration::from_millis(10));

    let held = conn.lock().unwrap();
    let error = locks.with_connection(|_| Ok(())).unwrap_err();
    assert!(
        error.is_code("sync-engine.round-lock-give-up"),
        "拿不到锁应报放弃码，实际 {error:?}"
    );
    let outcome = super::scheduler::run_auto_round(&locks, &SessionEnvelope::Plaintext).unwrap();
    assert!(
        outcome.is_none(),
        "拿不到锁的自动轮次应静默放弃，实际 {outcome:?}"
    );
    drop(held);

    let outcome = super::scheduler::run_auto_round(&locks, &SessionEnvelope::Plaintext).unwrap();
    assert!(outcome.is_none(), "未配置通道：零动作");
}

#[test]
fn auto_round_source_probes_lock_hold_past_threshold() {
    use ledger_infra::test_utils::capture_events;
    use tracing::Level;

    let conn = Arc::new(Mutex::new(test_support::open()));
    let locks = super::scheduler::AutoRoundConn::new(&conn)
        .with_probe_threshold(std::time::Duration::from_millis(20));

    let events = capture_events(|| {
        locks
            .with_connection(|_| {
                std::thread::sleep(std::time::Duration::from_millis(30));
                Ok(())
            })
            .unwrap();
    });
    assert!(
        events.iter().any(|e| e.level == Level::WARN),
        "段内持锁超阈值应记 warn（探针覆盖轮次分段），实际捕获 {events:?}"
    );
}

#[test]
fn sync_now_returns_not_configured_when_config_cleared_inside_gate() {
    use std::sync::atomic::{AtomicBool, Ordering};

    use crate::trigger::PendingWriteLatch;
    use ledger_infra::error::Result;
    use rusqlite::Connection;

    static LATCH: PendingWriteLatch = PendingWriteLatch::new();

    struct ClearConfigConn {
        conn: Arc<Mutex<Connection>>,
        cleared: AtomicBool,
    }

    impl RoundConn for ClearConfigConn {
        fn with_connection<R, F>(&self, use_connection: F) -> Result<R>
        where
            F: FnOnce(&Connection) -> Result<R>,
        {
            if !self.cleared.swap(true, Ordering::SeqCst) {
                let guard = self.conn.lock().unwrap();
                settings::set::<Option<SyncChannelConfig>>(
                    &guard,
                    SettingKey::SyncChannelConfig,
                    &None,
                )
                .unwrap();
            }
            let guard = self.conn.lock().unwrap();
            use_connection(&guard)
        }

        fn round_key(&self) -> u64 {
            Arc::as_ptr(&self.conn) as u64
        }
    }

    let stub = test_support::spawn_s3_stub(test_support::S3StubConfig::new(
        test_support::S3Addressing::PathStyle,
    ));
    let config = stub.channel_config("sync-now-cleared");
    let conn = Arc::new(Mutex::new(test_support::open()));
    {
        let guard = conn.lock().unwrap();
        settings::set(&guard, SettingKey::SyncChannelConfig, &config).unwrap();
    }
    let locks = ClearConfigConn {
        conn: Arc::clone(&conn),
        cleared: AtomicBool::new(false),
    };
    let error = sync_now_round_with_latch(&locks, &EnvelopeMode::Plaintext, &LATCH).unwrap_err();
    assert!(
        error.is_code("sync-channel.not-configured"),
        "持门内配置被清空应映射为未配置错误，实际 {error:?}"
    );
}

#[test]
fn sync_passphrase_slot_and_store_are_isolated_from_session_envelope() {
    use crate::trigger::{
        clear_sync_passphrase, current_sync_passphrase, load_sync_passphrase, store_sync_passphrase,
    };
    use ledger_infra::db::sync_secret_store::{
        MemoryBackend, SyncSecretBackend, scope_test_backend,
    };
    use std::sync::Arc;

    let backend = Arc::new(MemoryBackend::new());
    let _backend_scope = scope_test_backend(Arc::clone(&backend) as Arc<dyn SyncSecretBackend>);
    let _state_scope = super::passphrase::scope_passphrase_state_for_test();

    SessionEnvelope::remember(SessionEnvelope::Encrypted("db-master-pass".into()));
    assert_eq!(current_sync_passphrase(), None);
    assert_eq!(load_sync_passphrase(Some("book-1")), None);

    assert!(store_sync_passphrase("cloud-sync-pass", Some("book-1")));
    assert_eq!(
        current_sync_passphrase(),
        Some("cloud-sync-pass".to_string())
    );
    assert_eq!(
        SessionEnvelope::current(),
        SessionEnvelope::Encrypted("db-master-pass".into())
    );

    assert_eq!(load_sync_passphrase(Some("book-2")), None);
    assert_eq!(
        load_sync_passphrase(Some("book-1")),
        Some("cloud-sync-pass".to_string())
    );

    clear_sync_passphrase(Some("book-1"));
    assert_eq!(current_sync_passphrase(), None);
    assert_eq!(load_sync_passphrase(Some("book-1")), None);
    SessionEnvelope::forget();
}
