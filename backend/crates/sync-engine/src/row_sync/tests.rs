use std::collections::BTreeMap;
use std::sync::Mutex;

use ledger_infra::db::{new_uuid, open_connection_in};
use ledger_sync_protocol::device;
use ledger_sync_protocol::dirty;

use crate::channel::ChannelLayout;
use crate::envelope::EnvelopeParams;
use crate::transport::Transport;

use super::{
    ROW_SYNC_MANIFEST_VERSION, RowCheckpointShard, apply_batch, bootstrap_row_sync_from_channel,
    decode_batch, download_latest_row_checkpoint, encode_batch, export_pending_batches,
    peek_latest_row_checkpoint, run_row_sync_round, upload_row_checkpoint,
    validate_new_sync_passphrase, validate_unlock_sync_passphrase,
};
use crate::checkpoint::BootstrapConnSegments;
use ledger_infra::db::connection::DB_FILE_NAME;
use ledger_infra::db::open_connection_with_passphrase;

struct MemTransport(Mutex<BTreeMap<String, Vec<u8>>>);

impl MemTransport {
    fn new() -> Self {
        Self(Mutex::new(BTreeMap::new()))
    }
}

impl Transport for MemTransport {
    fn ensure_dir(&self, _path: &str) -> ledger_infra::error::Result<()> {
        Ok(())
    }

    fn read_file(&self, path: &str) -> ledger_infra::error::Result<Option<Vec<u8>>> {
        Ok(self.0.lock().unwrap().get(path).cloned())
    }

    fn write_file(&self, path: &str, bytes: Vec<u8>) -> ledger_infra::error::Result<()> {
        self.0.lock().unwrap().insert(path.to_string(), bytes);
        Ok(())
    }

    fn list_prefix(&self, prefix: &str) -> ledger_infra::error::Result<Vec<String>> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .keys()
            .filter(|k| k.starts_with(prefix))
            .cloned()
            .collect())
    }
}

const FIXED_NOW: &str = "2026-06-01T00:00:00Z";

struct ScratchDir(std::path::PathBuf);

impl ScratchDir {
    fn new(tag: &str) -> Self {
        let path = std::env::temp_dir().join(format!("ledger-row-sync-{tag}-{}", new_uuid()));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    fn path(&self) -> &std::path::Path {
        &self.0
    }
}

impl Drop for ScratchDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn test_params() -> EnvelopeParams {
    EnvelopeParams {
        kdf_iterations: 1000,
    }
}

fn setup_enabled_db(tag: &str, dev_id: &str) -> (ScratchDir, rusqlite::Connection) {
    let dir = ScratchDir::new(&format!("row-sync-{tag}"));
    let conn = open_connection_in(dir.path()).unwrap();
    conn.execute(
        "UPDATE sync_state SET enabled = 1, device_id = ?1 WHERE id = 1",
        [dev_id],
    )
    .unwrap();
    (dir, conn)
}

fn seed_account_raw(conn: &rusqlite::Connection, id: &str, name: &str, initial_cents: i64) {
    ledger_integration_test_support::seed_account(conn, id, name, "cash", "CNY", initial_cents);
}

fn seed_tx_raw(
    conn: &rusqlite::Connection,
    id: &str,
    acc_id: &str,
    cents: i64,
    dev_id: &str,
    note: &str,
) {
    conn.execute(
        &format!(
            "INSERT INTO transactions (id, kind, date, amount_cents, amount_native_cents, currency_code, account_id, note, device_id, created_at, updated_at) \
             VALUES ('{id}', 'expense', '2026-01-01', {cents}, {cents}, 'CNY', '{acc_id}', '{note}', '{dev_id}', '{FIXED_NOW}', '{FIXED_NOW}')"
        ),
        [],
    )
    .unwrap();
}

#[test]
fn two_devices_offline_adds_merge_and_recompute_balances_without_echo() {
    let (_da, conn_a) = setup_enabled_db("a", "dev-a");
    let (_db, conn_b) = setup_enabled_db("b", "dev-b");

    seed_account_raw(&conn_a, "acc-1", "现金", 10_000);
    let init_batches = export_pending_batches(&conn_a).unwrap();
    assert_eq!(init_batches.len(), 1);
    let sealed_init =
        encode_batch(&init_batches[0].batch, "my strong pass", &test_params()).unwrap();
    dirty::clear_entries_through(&conn_a, &init_batches[0].dirty_entries).unwrap();
    let decoded_init = decode_batch(&sealed_init, Some("my strong pass")).unwrap();
    apply_batch(&conn_b, &decoded_init).unwrap();
    assert!(
        dirty::is_empty(&conn_b).unwrap(),
        "应用远端批次后 sync_dirty 必须为空防回环"
    );

    seed_tx_raw(&conn_a, "tx-a", "acc-1", 1_500, "dev-a", "午饭");
    seed_tx_raw(&conn_b, "tx-b", "acc-1", 2_000, "dev-b", "房租");

    let batches_a = export_pending_batches(&conn_a).unwrap();
    let batches_b = export_pending_batches(&conn_b).unwrap();
    dirty::clear_entries_through(&conn_a, &batches_a[0].dirty_entries).unwrap();
    dirty::clear_entries_through(&conn_b, &batches_b[0].dirty_entries).unwrap();

    let sealed_a = encode_batch(&batches_a[0].batch, "my strong pass", &test_params()).unwrap();
    let sealed_b = encode_batch(&batches_b[0].batch, "my strong pass", &test_params()).unwrap();

    apply_batch(
        &conn_b,
        &decode_batch(&sealed_a, Some("my strong pass")).unwrap(),
    )
    .unwrap();
    apply_batch(
        &conn_a,
        &decode_batch(&sealed_b, Some("my strong pass")).unwrap(),
    )
    .unwrap();

    assert!(dirty::is_empty(&conn_a).unwrap());
    assert!(dirty::is_empty(&conn_b).unwrap());

    let bal_a = ledger_accounts::balance::cached_balance(&conn_a, "acc-1").unwrap();
    let bal_b = ledger_accounts::balance::cached_balance(&conn_b, "acc-1").unwrap();
    assert_eq!(bal_a, 6_500);
    assert_eq!(bal_b, 6_500);
}

#[test]
fn child_rows_follow_parent_lww_and_late_delete_cannot_resurrect() {
    let (_da, conn_a) = setup_enabled_db("child-a", "dev-a");
    let (_db, conn_b) = setup_enabled_db("child-b", "dev-b");

    seed_account_raw(&conn_a, "acc-1", "现金", 10_000);
    seed_tx_raw(&conn_a, "tx-1", "acc-1", 300, "dev-a", "原备注");
    conn_a
        .execute(
            "INSERT INTO transaction_fundings (transaction_id, sort, account_id, amount_cents) VALUES ('tx-1', 0, 'acc-1', 300)",
            [],
        )
        .unwrap();
    let first = export_pending_batches(&conn_a).unwrap();
    dirty::clear_entries_through(&conn_a, &first[0].dirty_entries).unwrap();
    apply_batch(&conn_b, &first[0].batch).unwrap();

    let count_fundings = |c: &rusqlite::Connection| -> i64 {
        c.query_row(
            "SELECT COUNT(*) FROM transaction_fundings WHERE transaction_id = 'tx-1'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    };
    assert_eq!(count_fundings(&conn_b), 1);

    conn_a
        .execute("DELETE FROM transactions WHERE id = 'tx-1'", [])
        .unwrap();
    let del_batch = export_pending_batches(&conn_a).unwrap();
    dirty::clear_entries_through(&conn_a, &del_batch[0].dirty_entries).unwrap();
    apply_batch(&conn_b, &del_batch[0].batch).unwrap();

    let tx_count_b: i64 = conn_b
        .query_row(
            "SELECT COUNT(*) FROM transactions WHERE id = 'tx-1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(tx_count_b, 0);
    assert_eq!(count_fundings(&conn_b), 0);

    let replayed_old = apply_batch(&conn_b, &first[0].batch).unwrap();
    assert_eq!(replayed_old.applied, 0);
    let still_gone: i64 = conn_b
        .query_row(
            "SELECT COUNT(*) FROM transactions WHERE id = 'tx-1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(still_gone, 0, "迟到的旧 upsert 不得复活已删除记录");
}

#[test]
fn plaintext_segment_is_rejected_and_passphrase_rules_enforced() {
    let (_d, conn) = setup_enabled_db("enc", "dev-a");
    seed_account_raw(&conn, "acc-1", "现金", 0);
    let batches = export_pending_batches(&conn).unwrap();
    let plain_json = serde_json::to_vec(&batches[0].batch).unwrap();

    let err = decode_batch(&plain_json, Some("valid pass 123")).unwrap_err();
    assert_eq!(err.code(), Some("sync-channel.envelope-plaintext-rejected"));

    let sealed = encode_batch(&batches[0].batch, "valid pass 123", &test_params()).unwrap();
    let wrong_err = decode_batch(&sealed, Some("wrong pass 999")).unwrap_err();
    assert_eq!(wrong_err.code(), Some("encryption.passphrase-incorrect"));

    assert!(validate_new_sync_passphrase("").is_err());
    assert!(validate_new_sync_passphrase("short").is_err());
    assert!(validate_new_sync_passphrase("aaaaaaaa").is_err());
    assert!(validate_new_sync_passphrase("password").is_err());
    assert!(validate_new_sync_passphrase("12345678").is_err());
    assert!(validate_new_sync_passphrase("correct horse battery staple").is_ok());

    assert!(validate_unlock_sync_passphrase("").is_err());
    assert!(validate_unlock_sync_passphrase("old").is_ok());
}

#[test]
fn batch_import_3000_transactions_packs_single_compressed_segment() {
    let (_d, conn) = setup_enabled_db("bulk", "dev-a");
    seed_account_raw(&conn, "acc-1", "现金", 0);
    let tx = conn.unchecked_transaction().unwrap();
    for i in 0..3_000 {
        seed_tx_raw(
            &tx,
            &format!("tx-{i}"),
            "acc-1",
            100 + i,
            "dev-a",
            "批量账单",
        );
    }
    tx.commit().unwrap();

    let batches = export_pending_batches(&conn).unwrap();
    assert_eq!(batches.len(), 1);
    assert_eq!(batches[0].batch.records.len(), 3_001);

    let raw_json_len = serde_json::to_vec(&batches[0].batch).unwrap().len();
    let sealed = encode_batch(&batches[0].batch, "bulk secret phrase", &test_params()).unwrap();
    assert!(
        sealed.len() < raw_json_len / 3,
        "先压缩再加密应显著缩小体积"
    );

    dirty::clear_entries_through(&conn, &batches[0].dirty_entries).unwrap();
    assert!(
        dirty::is_empty(&conn).unwrap(),
        "推送清空后 sync_dirty 必须归零"
    );
}

#[test]
fn disabled_sync_produces_zero_dirty_rows() {
    let dir = ScratchDir::new("row-sync-disabled");
    let conn = open_connection_in(dir.path()).unwrap();
    assert!(!device::is_enabled(&conn).unwrap());
    seed_account_raw(&conn, "acc-1", "现金", 500);
    seed_tx_raw(&conn, "tx-1", "acc-1", 100, "local", "单机");
    assert!(dirty::is_empty(&conn).unwrap());
}

#[test]
fn end_to_end_channel_round_and_single_db_checkpoint() {
    let (_da, conn_a) = setup_enabled_db("ch-a", "dev-a");
    let (_db, conn_b) = setup_enabled_db("ch-b", "dev-b");
    let transport = MemTransport::new();
    let layout = ChannelLayout::new("book-space").unwrap();
    let pass = "my sync passphrase";

    seed_account_raw(&conn_a, "acc-1", "工资卡", 50_000);
    seed_tx_raw(&conn_a, "tx-a1", "acc-1", 1_200, "dev-a", "早餐");
    let rep_a = run_row_sync_round(&conn_a, &transport, &layout, pass, &test_params()).unwrap();
    assert_eq!(rep_a.uploaded_segments, 1);
    assert!(dirty::is_empty(&conn_a).unwrap());

    let rep_b = run_row_sync_round(&conn_b, &transport, &layout, pass, &test_params()).unwrap();
    assert_eq!(rep_b.downloaded_segments, 1);
    assert_eq!(rep_b.applied, 2);
    assert_eq!(
        ledger_accounts::balance::cached_balance(&conn_b, "acc-1").unwrap(),
        48_800
    );
    assert!(dirty::is_empty(&conn_b).unwrap());

    let shard = upload_row_checkpoint(&conn_a, &transport, &layout, pass, &test_params()).unwrap();
    assert_eq!(shard.generation, 1);
    let (_downloaded_shard, raw_sqlite) =
        download_latest_row_checkpoint(&transport, &layout, pass).unwrap();
    assert!(raw_sqlite.starts_with(b"SQLite format 3\0"));

    let wrong_cp = download_latest_row_checkpoint(&transport, &layout, "wrong passphrase");
    assert_eq!(
        wrong_cp.unwrap_err().code(),
        Some("encryption.passphrase-incorrect")
    );
}

struct DirectBootstrapConn(std::cell::RefCell<rusqlite::Connection>);

impl BootstrapConnSegments for DirectBootstrapConn {
    fn with_conn<T>(
        &self,
        use_conn: impl FnOnce(&mut rusqlite::Connection) -> ledger_infra::error::Result<T>,
    ) -> ledger_infra::error::Result<T> {
        let mut conn = self.0.borrow_mut();
        use_conn(&mut conn)
    }
}

#[test]
fn peek_latest_row_checkpoint_selects_newest_and_validates_manifest() {
    let transport = MemTransport::new();
    let layout = ChannelLayout::new("peek-space").unwrap();
    assert!(
        peek_latest_row_checkpoint(&transport, &layout)
            .unwrap()
            .is_none()
    );

    let shard_a = RowCheckpointShard {
        version: ROW_SYNC_MANIFEST_VERSION,
        publisher_device_id: "dev-a".to_string(),
        generation: 1,
        file: "cp-000001.enc".to_string(),
        size: 100,
        sha256: "abc".to_string(),
        kdf_salt: None,
        created_at: "2026-06-01T00:00:00Z".to_string(),
    };
    let shard_b = RowCheckpointShard {
        version: ROW_SYNC_MANIFEST_VERSION,
        publisher_device_id: "dev-b".to_string(),
        generation: 2,
        file: "cp-000002.enc".to_string(),
        size: 200,
        sha256: "def".to_string(),
        kdf_salt: None,
        created_at: "2026-06-02T00:00:00Z".to_string(),
    };
    transport
        .write_file(
            &layout.checkpoint_manifest_path("dev-a"),
            serde_json::to_vec(&shard_a).unwrap(),
        )
        .unwrap();
    transport
        .write_file(
            &layout.checkpoint_manifest_path("dev-b"),
            serde_json::to_vec(&shard_b).unwrap(),
        )
        .unwrap();
    transport
        .write_file(
            &format!("{}sub/checkpoint-dev-z.json", layout.manifests_prefix()),
            b"not-json".to_vec(),
        )
        .unwrap();

    let peeked = peek_latest_row_checkpoint(&transport, &layout)
        .unwrap()
        .unwrap();
    assert_eq!(peeked, shard_b);

    let v2_legacy = serde_json::json!({
        "version": 2,
        "publisher_device_id": "dev-c",
        "checkpoint": { "generation": 9, "size": 300 }
    });
    transport
        .write_file(
            &layout.checkpoint_manifest_path("dev-c"),
            serde_json::to_vec(&v2_legacy).unwrap(),
        )
        .unwrap();
    assert_eq!(
        peek_latest_row_checkpoint(&transport, &layout)
            .unwrap_err()
            .code(),
        Some("sync-channel.manifest-version-legacy")
    );

    let transport_corrupt = MemTransport::new();
    transport_corrupt
        .write_file(
            &layout.checkpoint_manifest_path("dev-c"),
            b"{not-json".to_vec(),
        )
        .unwrap();
    assert_eq!(
        peek_latest_row_checkpoint(&transport_corrupt, &layout)
            .unwrap_err()
            .code(),
        Some("sync-channel.manifest-corrupt")
    );

    let transport_newer = MemTransport::new();
    let newer = RowCheckpointShard {
        version: ROW_SYNC_MANIFEST_VERSION + 1,
        ..shard_a.clone()
    };
    transport_newer
        .write_file(
            &layout.checkpoint_manifest_path("dev-a"),
            serde_json::to_vec(&newer).unwrap(),
        )
        .unwrap();
    assert_eq!(
        peek_latest_row_checkpoint(&transport_newer, &layout)
            .unwrap_err()
            .code(),
        Some("sync-channel.manifest-version-newer")
    );

    let transport_mismatch = MemTransport::new();
    transport_mismatch
        .write_file(
            &layout.checkpoint_manifest_path("dev-wrong"),
            serde_json::to_vec(&shard_a).unwrap(),
        )
        .unwrap();
    assert_eq!(
        peek_latest_row_checkpoint(&transport_mismatch, &layout)
            .unwrap_err()
            .code(),
        Some("sync-channel.manifest-corrupt")
    );
}

#[test]
fn bootstrap_row_sync_v3_end_to_end_and_subsequent_incremental_sync() {
    let (_da, conn_a) = setup_enabled_db("boot-a", "dev-a");
    let dir_b = ScratchDir::new("boot-b");
    let conn_b = open_connection_in(dir_b.path()).unwrap();
    let transport = MemTransport::new();
    let layout = ChannelLayout::new("boot-space").unwrap();
    let pass = "bootstrap strong pass";

    seed_account_raw(&conn_a, "acc-1", "工资卡", 50_000);
    seed_tx_raw(&conn_a, "tx-a1", "acc-1", 1_200, "dev-a", "早餐");
    ledger_accounts::balance::refresh_all_account_balances(&conn_a).unwrap();
    run_row_sync_round(&conn_a, &transport, &layout, pass, &test_params()).unwrap();
    let published =
        upload_row_checkpoint(&conn_a, &transport, &layout, pass, &test_params()).unwrap();
    let clock_a_at_cp = device::current_lww_clock(&conn_a).unwrap();

    let peeked = peek_latest_row_checkpoint(&transport, &layout)
        .unwrap()
        .unwrap();
    assert_eq!(peeked.generation, published.generation);
    assert_eq!(peeked.size, published.size);

    let segments_b = DirectBootstrapConn(std::cell::RefCell::new(conn_b));
    let outcome = bootstrap_row_sync_from_channel(
        &segments_b,
        &dir_b.path().join(DB_FILE_NAME),
        &transport,
        &layout,
        Some(pass),
    )
    .unwrap();
    assert_eq!(outcome.generation, 1);
    assert_eq!(outcome.size, published.size);
    assert!(!outcome.reencrypted);

    {
        let conn_b = segments_b.0.borrow();
        let dev_b = device::device_id(&conn_b).unwrap();
        assert_ne!(dev_b, "dev-a");
        assert!(device::current_lww_clock(&conn_b).unwrap() >= clock_a_at_cp);
        assert!(dirty::is_empty(&conn_b).unwrap());
        assert_eq!(
            ledger_accounts::balance::cached_balance(&conn_b, "acc-1").unwrap(),
            48_800
        );
    }

    seed_tx_raw(&conn_a, "tx-a2", "acc-1", 800, "dev-a", "午餐");
    run_row_sync_round(&conn_a, &transport, &layout, pass, &test_params()).unwrap();

    {
        let conn_b = segments_b.0.borrow();
        let rep_b = run_row_sync_round(&conn_b, &transport, &layout, pass, &test_params()).unwrap();
        assert_eq!(rep_b.applied, 1);
        assert_eq!(
            ledger_accounts::balance::cached_balance(&conn_b, "acc-1").unwrap(),
            48_000
        );
        let dev_b = device::device_id(&conn_b).unwrap();
        seed_tx_raw(&conn_b, "tx-b1", "acc-1", 500, &dev_b, "咖啡");
        let rep_b_push =
            run_row_sync_round(&conn_b, &transport, &layout, pass, &test_params()).unwrap();
        assert_eq!(rep_b_push.uploaded_segments, 1);
    }

    let rep_a_pull =
        run_row_sync_round(&conn_a, &transport, &layout, pass, &test_params()).unwrap();
    assert_eq!(rep_a_pull.applied, 1);
    assert_eq!(
        ledger_accounts::balance::cached_balance(&conn_a, "acc-1").unwrap(),
        47_500
    );
}

#[test]
fn bootstrap_row_sync_preflight_rejects_dirty_sync_state_and_user_data() {
    let (_da, conn_a) = setup_enabled_db("pf-a", "dev-a");
    let transport = MemTransport::new();
    let layout = ChannelLayout::new("pf-space").unwrap();
    let pass = "preflight strong pass";
    seed_account_raw(&conn_a, "acc-1", "现金", 1_000);
    upload_row_checkpoint(&conn_a, &transport, &layout, pass, &test_params()).unwrap();

    for (tag, setup_sql, expected_code) in [
        (
            "positions",
            format!("INSERT INTO sync_peer_positions (device_id, last_seq, updated_at) VALUES ('dev-x', 1, '{FIXED_NOW}')"),
            "sync-engine.bootstrap-not-fresh",
        ),
        (
            "dirty",
            "INSERT INTO sync_dirty (entity_type, entity_id, op, change_seq) VALUES ('accounts', 'acc-x', 'upsert', 1)".to_string(),
            "sync-engine.bootstrap-not-fresh",
        ),
        (
            "stamps",
            "INSERT INTO sync_row_stamps (entity_type, entity_id, max_lww_clock, max_device_id) VALUES ('accounts', 'acc-x', 1, 'dev-x')".to_string(),
            "sync-engine.bootstrap-not-fresh",
        ),
    ] {
        let dir = ScratchDir::new(&format!("pf-{tag}"));
        let conn = open_connection_in(dir.path()).unwrap();
        conn.execute(&setup_sql, []).unwrap();
        let segments = DirectBootstrapConn(std::cell::RefCell::new(conn));
        let err = bootstrap_row_sync_from_channel(
            &segments,
            &dir.path().join(DB_FILE_NAME),
            &transport,
            &layout,
            Some(pass),
        )
        .unwrap_err();
        assert_eq!(err.code(), Some(expected_code), "case={tag}");
    }

    let dir_data = ScratchDir::new("pf-data");
    let conn_data = open_connection_in(dir_data.path()).unwrap();
    seed_account_raw(&conn_data, "acc-local", "本地账户", 200);
    let segments = DirectBootstrapConn(std::cell::RefCell::new(conn_data));
    let err = bootstrap_row_sync_from_channel(
        &segments,
        &dir_data.path().join(DB_FILE_NAME),
        &transport,
        &layout,
        Some(pass),
    )
    .unwrap_err();
    assert_eq!(err.code(), Some("sync-channel.bootstrap-library-not-empty"));
}

fn setup_encrypted_db(
    tag: &str,
    passphrase: &str,
) -> (ScratchDir, std::path::PathBuf, rusqlite::Connection) {
    let dir = ScratchDir::new(tag);
    let db_path = dir.path().join(DB_FILE_NAME);
    drop(open_connection_in(dir.path()).unwrap());
    ledger_infra::db::encryption::enable_encryption_for_file(&db_path, passphrase).unwrap();
    let conn = open_connection_with_passphrase(&db_path, passphrase).unwrap();
    (dir, db_path, conn)
}

#[test]
fn bootstrap_row_sync_enforces_passphrase_and_encryption_contracts() {
    let transport = MemTransport::new();
    let layout = ChannelLayout::new("enc-boot-space").unwrap();
    let sync_pass = "secret bootstrap sync pass";
    let local_master_a = "local master alpha";
    let local_master_b = "local master beta";

    let (_da, conn_plain_src) = setup_enabled_db("enc-src-plain", "dev-plain");
    seed_account_raw(&conn_plain_src, "acc-p", "明文源", 3_000);
    ledger_accounts::balance::refresh_all_account_balances(&conn_plain_src).unwrap();
    upload_row_checkpoint(
        &conn_plain_src,
        &transport,
        &layout,
        sync_pass,
        &test_params(),
    )
    .unwrap();

    let dir_empty = ScratchDir::new("enc-empty-pass");
    let segments_empty = DirectBootstrapConn(std::cell::RefCell::new(
        open_connection_in(dir_empty.path()).unwrap(),
    ));
    assert_eq!(
        bootstrap_row_sync_from_channel(
            &segments_empty,
            &dir_empty.path().join(DB_FILE_NAME),
            &transport,
            &layout,
            None,
        )
        .unwrap_err()
        .code(),
        Some("sync-channel.passphrase-required")
    );
    assert_eq!(
        bootstrap_row_sync_from_channel(
            &segments_empty,
            &dir_empty.path().join(DB_FILE_NAME),
            &transport,
            &layout,
            Some("wrong passphrase"),
        )
        .unwrap_err()
        .code(),
        Some("encryption.passphrase-incorrect")
    );

    let (_dir_enc_tgt, enc_tgt_path, enc_tgt_conn) =
        setup_encrypted_db("enc-tgt-decoupled", local_master_b);
    let segments_enc_tgt = DirectBootstrapConn(std::cell::RefCell::new(enc_tgt_conn));
    let outcome_plain_to_enc = bootstrap_row_sync_from_channel(
        &segments_enc_tgt,
        &enc_tgt_path,
        &transport,
        &layout,
        Some(sync_pass),
    )
    .unwrap();
    assert!(!outcome_plain_to_enc.reencrypted);
    assert_eq!(
        ledger_accounts::balance::cached_balance(&segments_enc_tgt.0.borrow(), "acc-p").unwrap(),
        3_000
    );
    drop(segments_enc_tgt);
    assert_eq!(
        ledger_infra::db::encryption::probe_file_kind(&enc_tgt_path).unwrap(),
        ledger_infra::db::encryption::DbFileKind::Encrypted
    );
    let reopened_enc = open_connection_with_passphrase(&enc_tgt_path, local_master_b).unwrap();
    assert_eq!(
        ledger_accounts::balance::cached_balance(&reopened_enc, "acc-p").unwrap(),
        3_000
    );

    let transport_enc = MemTransport::new();
    let (_dir_enc_src, _enc_src_path, enc_src_conn) = setup_encrypted_db("enc-src", local_master_a);
    enc_src_conn
        .execute(
            "UPDATE sync_state SET enabled = 1, device_id = 'dev-enc' WHERE id = 1",
            [],
        )
        .unwrap();
    seed_account_raw(&enc_src_conn, "acc-e", "密文源", 9_000);
    ledger_accounts::balance::refresh_all_account_balances(&enc_src_conn).unwrap();
    upload_row_checkpoint(
        &enc_src_conn,
        &transport_enc,
        &layout,
        sync_pass,
        &test_params(),
    )
    .unwrap();

    let (_downloaded_shard, downloaded_raw) =
        download_latest_row_checkpoint(&transport_enc, &layout, sync_pass).unwrap();
    let check_dir = ScratchDir::new("enc-inner-check");
    let check_path = check_dir.path().join("inner.db");
    std::fs::write(&check_path, &downloaded_raw).unwrap();
    assert_eq!(
        ledger_infra::db::encryption::probe_file_kind(&check_path).unwrap(),
        ledger_infra::db::encryption::DbFileKind::Plaintext
    );

    let (_dir_other_enc, other_enc_path, other_enc_conn) =
        setup_encrypted_db("enc-tgt-other-master", local_master_b);
    let segments_other = DirectBootstrapConn(std::cell::RefCell::new(other_enc_conn));
    let outcome_enc_to_enc = bootstrap_row_sync_from_channel(
        &segments_other,
        &other_enc_path,
        &transport_enc,
        &layout,
        Some(sync_pass),
    )
    .unwrap();
    assert!(!outcome_enc_to_enc.reencrypted);
    assert_eq!(
        ledger_accounts::balance::cached_balance(&segments_other.0.borrow(), "acc-e").unwrap(),
        9_000
    );
    drop(segments_other);
    let reopened_other = open_connection_with_passphrase(&other_enc_path, local_master_b).unwrap();
    assert_eq!(
        ledger_accounts::balance::cached_balance(&reopened_other, "acc-e").unwrap(),
        9_000
    );

    let dir_plain_tgt = ScratchDir::new("enc-tgt-stays-plain");
    let plain_tgt_path = dir_plain_tgt.path().join(DB_FILE_NAME);
    let segments_plain_tgt = DirectBootstrapConn(std::cell::RefCell::new(
        open_connection_in(dir_plain_tgt.path()).unwrap(),
    ));
    let outcome_plain = bootstrap_row_sync_from_channel(
        &segments_plain_tgt,
        &plain_tgt_path,
        &transport_enc,
        &layout,
        Some(sync_pass),
    )
    .unwrap();
    assert!(!outcome_plain.reencrypted);
    drop(segments_plain_tgt);
    assert_eq!(
        ledger_infra::db::encryption::probe_file_kind(&plain_tgt_path).unwrap(),
        ledger_infra::db::encryption::DbFileKind::Plaintext
    );

    let transport_legacy = MemTransport::new();
    super::upload_prepared_row_checkpoint(
        "dev-legacy",
        &_enc_src_path,
        &transport_legacy,
        &layout,
        sync_pass,
        &test_params(),
    )
    .unwrap();
    let dir_legacy = ScratchDir::new("enc-tgt-legacy-reject");
    let segments_legacy = DirectBootstrapConn(std::cell::RefCell::new(
        open_connection_in(dir_legacy.path()).unwrap(),
    ));
    let legacy_err = bootstrap_row_sync_from_channel(
        &segments_legacy,
        &dir_legacy.path().join(DB_FILE_NAME),
        &transport_legacy,
        &layout,
        Some(sync_pass),
    )
    .unwrap_err();
    assert_eq!(
        legacy_err.code(),
        Some("sync-channel.checkpoint-double-encrypted")
    );
}

#[test]
fn checkpoint_snapshot_file_pipeline_roundtrips_large_payload() {
    let transport = MemTransport::new();
    let layout = ChannelLayout::new("book-file-cp").unwrap();
    let pass = "file-cp-passphrase";
    let dir = ScratchDir::new("file-cp");
    let mut raw = Vec::with_capacity(2 * 1024 * 1024 + 123);
    let mut state: u64 = 0x9e37_79b9_7f4a_7c15;
    while raw.len() < 2 * 1024 * 1024 + 123 {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        raw.extend_from_slice(&state.to_le_bytes());
    }
    raw.truncate(2 * 1024 * 1024 + 123);
    let raw_path = dir.path().join("raw.db");
    std::fs::write(&raw_path, &raw).unwrap();
    let shard = super::upload_prepared_row_checkpoint(
        "dev-file",
        &raw_path,
        &transport,
        &layout,
        pass,
        &test_params(),
    )
    .unwrap();
    let stored = transport
        .read_file(&layout.checkpoint_path_for("dev-file", shard.generation))
        .unwrap()
        .unwrap();
    assert_eq!(stored.len() as u64, shard.size);
    let expected_sha256 = {
        use sha2::Digest as _;
        use std::fmt::Write as _;
        let mut out = String::new();
        for byte in sha2::Sha256::digest(&stored) {
            let _ = write!(&mut out, "{byte:02x}");
        }
        out
    };
    assert_eq!(expected_sha256, shard.sha256);
    let dest_path = dir.path().join("restored.db");
    let downloaded =
        super::download_latest_row_checkpoint_to_file(&transport, &layout, pass, &dest_path)
            .unwrap();
    assert_eq!(downloaded.generation, shard.generation);
    assert_eq!(std::fs::read(&dest_path).unwrap(), raw);
    let (_shard_vec, raw_vec) =
        super::download_latest_row_checkpoint(&transport, &layout, pass).unwrap();
    assert_eq!(raw_vec, raw);
}

#[test]
fn prepared_checkpoint_snapshot_is_sqlite_file_and_guard_cleans_up() {
    let (_dir, conn) = setup_enabled_db("prepared-file", "dev-prepared");
    let prepared = super::prepare_row_checkpoint_snapshot(&conn).unwrap();
    assert_eq!(prepared.dev_id(), "dev-prepared");
    let path = prepared.path().to_path_buf();
    let mut header = [0u8; 16];
    use std::io::Read as _;
    std::fs::File::open(&path)
        .unwrap()
        .read_exact(&mut header)
        .unwrap();
    assert_eq!(&header, b"SQLite format 3\0");
    drop(prepared);
    assert!(!path.exists(), "临时快照文件须随守卫析构清理");
}

thread_local! {
    static TRACE_SQL: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
}

fn record_sql_trace(event: rusqlite::trace::TraceEvent<'_>) {
    if let rusqlite::trace::TraceEvent::Stmt(_, sql) = event {
        TRACE_SQL.with(|log| log.borrow_mut().push(sql.to_string()));
    }
}

fn trace_statements<T>(
    conn: &mut rusqlite::Connection,
    f: impl FnOnce(&rusqlite::Connection) -> T,
) -> (T, Vec<String>) {
    TRACE_SQL.with(|log| log.borrow_mut().clear());
    conn.trace_v2(
        rusqlite::trace::TraceEventCodes::SQLITE_TRACE_STMT,
        Some(record_sql_trace),
    )
    .unwrap();
    let result = f(conn);
    conn.trace_v2(
        rusqlite::trace::TraceEventCodes::empty(),
        None::<fn(rusqlite::trace::TraceEvent<'_>)>,
    )
    .unwrap();
    let sqls = TRACE_SQL.with(|log| std::mem::take(&mut *log.borrow_mut()));
    (result, sqls)
}

fn count_sql_prefix(sqls: &[String], prefix: &str) -> usize {
    sqls.iter().filter(|sql| sql.starts_with(prefix)).count()
}

fn count_sql_contains(sqls: &[String], needle: &str) -> usize {
    sqls.iter().filter(|sql| sql.contains(needle)).count()
}

fn assert_all_cached_match_computed(conn: &rusqlite::Connection, account_ids: &[&str]) {
    for id in account_ids {
        let cached = ledger_accounts::balance::cached_balance(conn, id).unwrap();
        let computed = ledger_accounts::balance::compute_balance(conn, id).unwrap();
        assert_eq!(cached, computed, "account={id}");
    }
}

struct MutexRoundConn(std::sync::Mutex<rusqlite::Connection>);

impl crate::channel::RoundConn for MutexRoundConn {
    fn with_connection<R, F>(&self, use_connection: F) -> ledger_infra::error::Result<R>
    where
        F: FnOnce(&rusqlite::Connection) -> ledger_infra::error::Result<R>,
    {
        let conn = self.0.lock().unwrap();
        use_connection(&conn)
    }

    fn round_key(&self) -> u64 {
        crate::channel::connection_round_key(&self.0)
    }
}

struct FailOnPathTransport {
    inner: MemTransport,
    fail_substring: String,
}

impl Transport for FailOnPathTransport {
    fn ensure_dir(&self, path: &str) -> ledger_infra::error::Result<()> {
        self.inner.ensure_dir(path)
    }

    fn read_file(&self, path: &str) -> ledger_infra::error::Result<Option<Vec<u8>>> {
        if path.contains(&self.fail_substring) {
            return Err(ledger_infra::error::AppError::Io(format!(
                "injected read failure for {path}"
            )));
        }
        self.inner.read_file(path)
    }

    fn write_file(&self, path: &str, bytes: Vec<u8>) -> ledger_infra::error::Result<()> {
        self.inner.write_file(path, bytes)
    }

    fn list_prefix(&self, prefix: &str) -> ledger_infra::error::Result<Vec<String>> {
        self.inner.list_prefix(prefix)
    }
}

#[test]
fn export_and_apply_query_table_info_once_per_table() {
    let (_da, mut conn_a) = setup_enabled_db("schema-cache-a", "dev-a");
    let (_db, mut conn_b) = setup_enabled_db("schema-cache-b", "dev-b");

    seed_account_raw(&conn_a, "acc-1", "现金", 10_000);
    for i in 0..5 {
        let tx_id = format!("tx-sc-{i}");
        seed_tx_raw(&conn_a, &tx_id, "acc-1", 100 + i, "dev-a", "测试");
        conn_a
            .execute(
                "INSERT INTO transaction_fundings (transaction_id, sort, account_id, amount_cents) VALUES (?1, 0, 'acc-1', ?2)",
                rusqlite::params![tx_id, 100 + i],
            )
            .unwrap();
    }

    let (exported, export_sqls) =
        trace_statements(&mut conn_a, |conn| export_pending_batches(conn).unwrap());
    assert_eq!(exported.len(), 1);
    assert_eq!(
        count_sql_prefix(&export_sqls, "PRAGMA table_info(transactions)"),
        1
    );
    assert_eq!(
        count_sql_prefix(&export_sqls, "PRAGMA table_info(transaction_fundings)"),
        1
    );
    assert_eq!(
        count_sql_prefix(&export_sqls, "PRAGMA table_info(accounts)"),
        1
    );

    let (report, apply_sqls) = trace_statements(&mut conn_b, |conn| {
        apply_batch(conn, &exported[0].batch).unwrap()
    });
    assert_eq!(report.applied, 6);
    assert!(!report.needs_full_recompute);
    assert_eq!(
        count_sql_prefix(&apply_sqls, "PRAGMA table_info(transactions)"),
        1
    );
    assert_eq!(
        count_sql_prefix(&apply_sqls, "PRAGMA table_info(transaction_fundings)"),
        1
    );
    assert_eq!(
        count_sql_prefix(&apply_sqls, "PRAGMA table_info(accounts)"),
        1
    );
}

#[test]
fn export_byte_counter_splits_segments_at_max_segment_raw_bytes() {
    let (_da, conn_a) = setup_enabled_db("byte-split", "dev-a");
    seed_account_raw(&conn_a, "acc-1", "现金", 0);
    let big_note = "a".repeat(1_500_000);
    for i in 0..4 {
        seed_tx_raw(
            &conn_a,
            &format!("tx-big-{i}"),
            "acc-1",
            100 + i,
            "dev-a",
            &big_note,
        );
    }

    let batches = export_pending_batches(&conn_a).unwrap();
    assert_eq!(batches.len(), 2);
    for item in &batches {
        let total: usize = item
            .batch
            .records
            .iter()
            .map(|r| serde_json::to_vec(r).unwrap().len())
            .sum();
        assert!(total <= super::MAX_SEGMENT_RAW_BYTES);
    }
    let total_records: usize = batches.iter().map(|b| b.batch.records.len()).sum();
    assert_eq!(total_records, 5);
}

#[test]
fn apply_transaction_reassign_funding_and_delete_refresh_old_and_new_accounts() {
    let (_da, conn_a) = setup_enabled_db("txn-aff-a", "dev-a");
    let (_db, mut conn_b) = setup_enabled_db("txn-aff-b", "dev-b");
    let accounts = ["acc-1", "acc-2", "acc-3", "acc-4", "acc-5"];
    for id in accounts {
        seed_account_raw(&conn_a, id, id, 10_000);
    }
    let init = export_pending_batches(&conn_a).unwrap();
    dirty::clear_entries_through(&conn_a, &init[0].dirty_entries).unwrap();
    apply_batch(&conn_b, &init[0].batch).unwrap();

    conn_a
        .execute(
            "INSERT INTO transactions (id, kind, date, amount_cents, amount_native_cents, currency_code, account_id, to_account_id, note, device_id, created_at, updated_at) \
             VALUES ('tx-mv', 'transfer', '2026-01-01', 1000, 1000, 'CNY', 'acc-1', 'acc-2', '初始', 'dev-a', ?1, ?1)",
            [FIXED_NOW],
        )
        .unwrap();
    conn_a
        .execute(
            "INSERT INTO transaction_fundings (transaction_id, sort, account_id, amount_cents) VALUES ('tx-mv', 0, 'acc-3', 500)",
            [],
        )
        .unwrap();
    let batch_insert = export_pending_batches(&conn_a).unwrap();
    dirty::clear_entries_through(&conn_a, &batch_insert[0].dirty_entries).unwrap();
    let (rep_insert, insert_sqls) = trace_statements(&mut conn_b, |conn| {
        apply_batch(conn, &batch_insert[0].batch).unwrap()
    });
    assert!(!rep_insert.needs_full_recompute);
    assert_eq!(
        count_sql_contains(&insert_sqls, "INSERT INTO account_balance_cache"),
        1
    );
    assert_eq!(count_sql_contains(&insert_sqls, "WHERE true"), 0);
    assert_all_cached_match_computed(&conn_b, &accounts);

    conn_a
        .execute(
            "UPDATE transactions SET account_id = 'acc-4', to_account_id = NULL, funding_account_id = NULL, updated_at = '2026-01-02T00:00:00Z' WHERE id = 'tx-mv'",
            [],
        )
        .unwrap();
    conn_a
        .execute(
            "DELETE FROM transaction_fundings WHERE transaction_id = 'tx-mv'",
            [],
        )
        .unwrap();
    conn_a
        .execute(
            "INSERT INTO transaction_fundings (transaction_id, sort, account_id, amount_cents) VALUES ('tx-mv', 0, 'acc-5', 700)",
            [],
        )
        .unwrap();
    let batch_update = export_pending_batches(&conn_a).unwrap();
    dirty::clear_entries_through(&conn_a, &batch_update[0].dirty_entries).unwrap();
    let (rep_update, update_sqls) = trace_statements(&mut conn_b, |conn| {
        apply_batch(conn, &batch_update[0].batch).unwrap()
    });
    assert!(!rep_update.needs_full_recompute);
    assert_eq!(
        count_sql_contains(&update_sqls, "INSERT INTO account_balance_cache"),
        1
    );
    assert_eq!(count_sql_contains(&update_sqls, "WHERE true"), 0);
    assert_all_cached_match_computed(&conn_b, &accounts);

    conn_a
        .execute("DELETE FROM transactions WHERE id = 'tx-mv'", [])
        .unwrap();
    let batch_delete = export_pending_batches(&conn_a).unwrap();
    dirty::clear_entries_through(&conn_a, &batch_delete[0].dirty_entries).unwrap();
    let (rep_delete, delete_sqls) = trace_statements(&mut conn_b, |conn| {
        apply_batch(conn, &batch_delete[0].batch).unwrap()
    });
    assert!(!rep_delete.needs_full_recompute);
    assert_eq!(
        count_sql_contains(&delete_sqls, "INSERT INTO account_balance_cache"),
        1
    );
    assert_eq!(count_sql_contains(&delete_sqls, "WHERE true"), 0);
    assert_all_cached_match_computed(&conn_b, &accounts);
}

#[test]
fn apply_fx_currency_and_settings_do_not_trigger_balance_refresh() {
    let (_da, conn_a) = setup_enabled_db("meta-a", "dev-a");
    let (_db, mut conn_b) = setup_enabled_db("meta-b", "dev-b");
    seed_account_raw(&conn_a, "acc-1", "现金", 5_000);
    let init = export_pending_batches(&conn_a).unwrap();
    dirty::clear_entries_through(&conn_a, &init[0].dirty_entries).unwrap();
    apply_batch(&conn_b, &init[0].batch).unwrap();

    conn_a
        .execute(
            "INSERT OR REPLACE INTO currencies (code, name, symbol, decimal_places) VALUES ('ZZZ', '测试币', 'Z', 2)",
            [],
        )
        .unwrap();
    conn_a
        .execute(
            "INSERT OR REPLACE INTO exchange_rates (id, base_code, quote_code, rate, priced_at, source, updated_at, device_id) VALUES ('fx-zzz-1', 'ZZZ', 'CNY', 7.5, ?1, 'manual', ?1, 'dev-a')",
            [FIXED_NOW],
        )
        .unwrap();
    conn_a
        .execute(
            "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('ledger.base_currency', 'CNY')",
            [],
        )
        .unwrap();
    let batch = export_pending_batches(&conn_a).unwrap();
    assert_eq!(batch.len(), 1);
    let (report, sqls) = trace_statements(&mut conn_b, |conn| {
        apply_batch(conn, &batch[0].batch).unwrap()
    });
    assert_eq!(report.applied, 3);
    assert!(!report.needs_full_recompute);
    assert_eq!(
        count_sql_contains(&sqls, "INSERT INTO account_balance_cache"),
        0
    );
}

#[test]
fn multi_batch_round_merges_balance_refresh_and_handles_partial_failure() {
    let (_da, conn_a) = setup_enabled_db("round-merge-a", "dev-a");
    let (_db, mut conn_b) = setup_enabled_db("round-merge-b", "dev-b");
    let transport = MemTransport::new();
    let layout = ChannelLayout::new("merge-space").unwrap();
    let pass = "merge round pass";

    seed_account_raw(&conn_a, "acc-1", "现金", 10_000);
    run_row_sync_round(&conn_a, &transport, &layout, pass, &test_params()).unwrap();
    run_row_sync_round(&conn_b, &transport, &layout, pass, &test_params()).unwrap();

    seed_tx_raw(&conn_a, "tx-seg-2", "acc-1", 1_000, "dev-a", "seg2");
    run_row_sync_round(&conn_a, &transport, &layout, pass, &test_params()).unwrap();
    seed_tx_raw(&conn_a, "tx-seg-3", "acc-1", 2_500, "dev-a", "seg3");
    run_row_sync_round(&conn_a, &transport, &layout, pass, &test_params()).unwrap();

    let (rep_b, sqls_b) = trace_statements(&mut conn_b, |conn| {
        run_row_sync_round(conn, &transport, &layout, pass, &test_params()).unwrap()
    });
    assert_eq!(rep_b.downloaded_segments, 2);
    assert_eq!(rep_b.applied, 2);
    assert!(!rep_b.needs_full_recompute);
    assert_eq!(
        count_sql_contains(&sqls_b, "INSERT INTO account_balance_cache"),
        1
    );
    assert_all_cached_match_computed(&conn_b, &["acc-1"]);

    let (_dc, conn_c) = setup_enabled_db("round-merge-c", "dev-c");
    let locks_c = MutexRoundConn(std::sync::Mutex::new(conn_c));
    let (rep_c, sqls_c) = {
        let mut guard = locks_c.0.lock().unwrap();
        guard
            .trace_v2(
                rusqlite::trace::TraceEventCodes::SQLITE_TRACE_STMT,
                Some(record_sql_trace),
            )
            .unwrap();
        TRACE_SQL.with(|log| log.borrow_mut().clear());
        drop(guard);
        let rep = super::run_row_sync_round_segmented(
            &locks_c,
            &transport,
            &layout,
            pass,
            &test_params(),
        )
        .unwrap();
        let mut guard = locks_c.0.lock().unwrap();
        guard
            .trace_v2(
                rusqlite::trace::TraceEventCodes::empty(),
                None::<fn(rusqlite::trace::TraceEvent<'_>)>,
            )
            .unwrap();
        let sqls = TRACE_SQL.with(|log| std::mem::take(&mut *log.borrow_mut()));
        (rep, sqls)
    };
    assert_eq!(rep_c.downloaded_segments, 3);
    assert!(!rep_c.needs_full_recompute);
    assert_eq!(
        count_sql_contains(&sqls_c, "INSERT INTO account_balance_cache"),
        1
    );
    assert_all_cached_match_computed(&locks_c.0.lock().unwrap(), &["acc-1"]);

    let (_dd, conn_d) = setup_enabled_db("round-partial-d", "dev-d");
    let transport_partial = MemTransport::new();
    let layout_partial = ChannelLayout::new("partial-space").unwrap();
    let (_de, conn_e) = setup_enabled_db("round-partial-e", "dev-e");
    seed_account_raw(&conn_e, "acc-p", "现金", 10_000);
    seed_tx_raw(&conn_e, "tx-p1", "acc-p", 1_200, "dev-e", "p1");
    run_row_sync_round(
        &conn_e,
        &transport_partial,
        &layout_partial,
        pass,
        &test_params(),
    )
    .unwrap();
    seed_tx_raw(&conn_e, "tx-p2", "acc-p", 800, "dev-e", "p2");
    run_row_sync_round(
        &conn_e,
        &transport_partial,
        &layout_partial,
        pass,
        &test_params(),
    )
    .unwrap();

    let failing_transport = FailOnPathTransport {
        inner: transport_partial,
        fail_substring: "seg-000002.enc".to_string(),
    };
    let err = run_row_sync_round(
        &conn_d,
        &failing_transport,
        &layout_partial,
        pass,
        &test_params(),
    )
    .unwrap_err();
    assert!(err.to_string().contains("injected read failure"));
    assert_eq!(
        ledger_accounts::balance::cached_balance(&conn_d, "acc-p").unwrap(),
        8_800
    );
    assert_all_cached_match_computed(&conn_d, &["acc-p"]);
}

#[test]
fn row_sync_reuses_per_device_kdf_salt_and_caches_kek_across_segments() {
    let (_da, conn_a) = setup_enabled_db("salt-a", "dev-a");
    let (_db, conn_b) = setup_enabled_db("salt-b", "dev-b");
    let transport = MemTransport::new();
    let layout = ChannelLayout::new("salt-space").unwrap();
    let pass = "salt reuse strong pass";

    seed_account_raw(&conn_a, "acc-1", "现金", 10_000);
    let mut upload_cache = crate::envelope::EnvelopeKeyCache::new();
    for i in 0..5 {
        seed_tx_raw(&conn_a, &format!("tx-{i}"), "acc-1", 100, "dev-a", "n");
        let rep = super::channel::run_row_sync_round_with_cache(
            &conn_a,
            &transport,
            &layout,
            pass,
            &test_params(),
            &mut upload_cache,
        )
        .unwrap();
        assert_eq!(rep.uploaded_segments, 1);
    }
    assert_eq!(upload_cache.pbkdf2_call_count(), 1);

    let own_stream_bytes = transport
        .read_file(&layout.stream_manifest_path("dev-a"))
        .unwrap()
        .unwrap();
    let own_stream: super::RowStreamShard = serde_json::from_slice(&own_stream_bytes).unwrap();
    let stream_salt = own_stream.kdf_salt.clone().expect("stream shard kdf_salt");

    let prepared = super::prepare_row_checkpoint_snapshot(&conn_a).unwrap();
    let mut cp_cache = crate::envelope::EnvelopeKeyCache::new();
    let cp_shard = super::channel::upload_prepared_row_checkpoint_with_cache(
        prepared.dev_id(),
        prepared.path(),
        &transport,
        &layout,
        pass,
        &test_params(),
        &mut cp_cache,
    )
    .unwrap();
    assert_eq!(cp_shard.kdf_salt.as_deref(), Some(stream_salt.as_str()));

    let mut download_cache = crate::envelope::EnvelopeKeyCache::new();
    let rep_b = super::channel::run_row_sync_round_with_cache(
        &conn_b,
        &transport,
        &layout,
        pass,
        &test_params(),
        &mut download_cache,
    )
    .unwrap();
    assert_eq!(rep_b.downloaded_segments, 5);
    assert_eq!(download_cache.pbkdf2_call_count(), 1);

    let (_dc, conn_c) = setup_enabled_db("salt-c", "dev-c");
    seed_account_raw(&conn_c, "acc-c", "储蓄", 5_000);
    let prepared_c = super::prepare_row_checkpoint_snapshot(&conn_c).unwrap();
    let cp_c = super::upload_prepared_row_checkpoint(
        prepared_c.dev_id(),
        prepared_c.path(),
        &transport,
        &layout,
        pass,
        &test_params(),
    )
    .unwrap();
    let cp_c_salt = cp_c.kdf_salt.expect("checkpoint shard kdf_salt");
    run_row_sync_round(&conn_c, &transport, &layout, pass, &test_params()).unwrap();
    let stream_c_bytes = transport
        .read_file(&layout.stream_manifest_path("dev-c"))
        .unwrap()
        .unwrap();
    let stream_c: super::RowStreamShard = serde_json::from_slice(&stream_c_bytes).unwrap();
    assert_eq!(stream_c.kdf_salt.as_deref(), Some(cp_c_salt.as_str()));
}

#[test]
fn row_sync_rejects_corrupt_kdf_salt_in_manifest() {
    let transport = MemTransport::new();
    let layout = ChannelLayout::new("bad-salt-space").unwrap();
    let bad_cp = RowCheckpointShard {
        version: ROW_SYNC_MANIFEST_VERSION,
        publisher_device_id: "dev-bad".to_string(),
        generation: 1,
        file: "cp-000001.enc".to_string(),
        size: 100,
        sha256: "abc".to_string(),
        kdf_salt: Some("not-valid-hex".to_string()),
        created_at: "2026-06-01T00:00:00Z".to_string(),
    };
    transport
        .write_file(
            &layout.checkpoint_manifest_path("dev-bad"),
            serde_json::to_vec(&bad_cp).unwrap(),
        )
        .unwrap();
    assert_eq!(
        peek_latest_row_checkpoint(&transport, &layout)
            .unwrap_err()
            .code(),
        Some("sync-channel.manifest-corrupt")
    );
}
