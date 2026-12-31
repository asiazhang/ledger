use std::collections::BTreeMap;
use std::sync::Mutex;

use ledger_infra::db::{new_uuid, open_connection_in};
use ledger_sync_protocol::device;
use ledger_sync_protocol::dirty;

use crate::channel::ChannelLayout;
use crate::envelope::EnvelopeParams;
use crate::transport::Transport;

use super::{
    apply_batch, decode_batch, download_latest_row_checkpoint, encode_batch,
    export_pending_batches, run_row_sync_round, upload_row_checkpoint,
    validate_new_sync_passphrase, validate_unlock_sync_passphrase,
};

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

    fn write_file(&self, path: &str, bytes: &[u8]) -> ledger_infra::error::Result<()> {
        self.0
            .lock()
            .unwrap()
            .insert(path.to_string(), bytes.to_vec());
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
