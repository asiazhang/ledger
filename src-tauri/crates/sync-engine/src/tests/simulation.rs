use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex as StdMutex, mpsc};
use std::thread;
use std::time::Duration;

use proptest::prelude::*;
use rusqlite::Connection;

use crate::channel::{
    ChannelLayout, ChannelManifest, ChannelOptions, ConnSegment, RoundConn, fetch_checkpoint,
    read_manifest, run_round, run_round_with, upload_checkpoint, upload_checkpoint_with,
};
use crate::envelope::{EnvelopeMode, EnvelopeParams};
use crate::tests::common::{MemoryTransport, direct, make_expense, read_transaction};
use crate::transport::Transport;
use crate::trigger::{
    PendingWriteLatch, SessionEnvelope, flush_pending_write_round_with, run_auto_round,
};
use crate::{
    DomainCommand, SyncOp, apply_ops, bootstrap_from_checkpoint, create_checkpoint,
    ops_after_positions, parked_ops, read_ops, stream_positions, truncate_stream_before,
};
use ledger_infra::error::{AppError, Result};
use ledger_infra::settings::{self, SettingKey};
use ledger_sync_protocol::position;
use ledger_transaction::TransactionCommand;
use ledger_transaction::write::protocol;
use tauri_app_lib::test_support::{self, assert_balance_cache_matches_realtime, seed_account};

const SIM_ACCOUNTS: [&str; 2] = ["acc-1", "acc-2"];
const SIM_BOOK_ID: &str = "0197abcd-0000-7000-8000-000000002528";
const DEV_COUNT: usize = 3;

fn sim_layout() -> ChannelLayout {
    ChannelLayout::new(SIM_BOOK_ID).unwrap()
}

fn sim_options() -> ChannelOptions {
    ChannelOptions {
        segment_max_ops: 1,
        envelope: EnvelopeParams {
            kdf_iterations: 2_000,
        },
    }
}

fn device_id_of(conn: &Connection) -> String {
    ledger_sync_protocol::device::device_id(conn).unwrap()
}

fn seed_sim_accounts(conn: &Connection) {
    seed_account(conn, "acc-1", "现金", "cash", "CNY", 100_000);
    seed_account(conn, "acc-2", "银行", "bank", "CNY", 200_000);
    ledger_accounts::balance::refresh_all_account_balances(conn).unwrap();
}

fn position_of_stream(conn: &Connection, device_id: &str) -> i64 {
    position::position_of(conn, device_id).unwrap().unwrap_or(0)
}

fn own_stream_log_len(conn: &Connection, device_id: &str) -> i64 {
    conn.query_row(
        "SELECT COUNT(*) FROM sync_ops WHERE device_id = ?1",
        [device_id],
        |r| r.get(0),
    )
    .unwrap()
}

fn min_own_clock(conn: &Connection, device_id: &str) -> Option<i64> {
    conn.query_row(
        "SELECT MIN(clock) FROM sync_ops WHERE device_id = ?1",
        [device_id],
        |r| r.get(0),
    )
    .unwrap()
}

fn is_known_at(conn: &Connection, device_id: &str, clock: i64) -> bool {
    ledger_sync_protocol::op::is_known_at(conn, device_id, clock).unwrap()
}

fn manifest_of(transport: &dyn Transport, layout: &ChannelLayout) -> Option<ChannelManifest> {
    let manifest = read_manifest(transport, layout).ok()?;
    if manifest.streams.is_empty() && manifest.checkpoint.is_none() {
        None
    } else {
        Some(manifest)
    }
}

fn manifest_checkpoint_covered(
    transport: &dyn Transport,
    layout: &ChannelLayout,
    device_id: &str,
) -> i64 {
    manifest_of(transport, layout)
        .and_then(|m| m.checkpoint)
        .and_then(|cp| cp.applied_positions.get(device_id).copied())
        .unwrap_or(0)
}

fn is_manifest_participant(
    transport: &dyn Transport,
    layout: &ChannelLayout,
    device_id: &str,
) -> bool {
    let Some(manifest) = manifest_of(transport, layout) else {
        return false;
    };
    manifest
        .streams
        .iter()
        .any(|s| s.device_id == device_id || s.applied_positions.contains_key(device_id))
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct LiveTxn {
    kind: String,
    amount_cents: i64,
    currency_code: String,
    account_id: String,
    note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct BusinessSnapshot {
    txns: Vec<(String, i64, Option<LiveTxn>)>,
    balances: Vec<(String, i64)>,
}

fn business_snapshot(conn: &Connection) -> BusinessSnapshot {
    let mut stmt = conn
        .prepare(
            "SELECT id, kind, amount_cents, currency_code, account_id, note, is_deleted \
             FROM transactions ORDER BY id ASC",
        )
        .unwrap();
    let txns = stmt
        .query_map([], |r| {
            let id: String = r.get(0)?;
            let kind: String = r.get(1)?;
            let amount_cents: i64 = r.get(2)?;
            let currency_code: String = r.get(3)?;
            let account_id: String = r.get(4)?;
            let note: Option<String> = r.get(5)?;
            let is_deleted: i64 = r.get(6)?;
            let live = (is_deleted == 0).then_some(LiveTxn {
                kind,
                amount_cents,
                currency_code,
                account_id,
                note,
            });
            Ok((id, is_deleted, live))
        })
        .unwrap()
        .collect::<std::result::Result<Vec<_>, _>>()
        .unwrap();
    let mut bstmt = conn
        .prepare(
            "SELECT account_id, balance_cents FROM account_balance_cache ORDER BY account_id ASC",
        )
        .unwrap();
    let balances = bstmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<std::result::Result<Vec<_>, _>>()
        .unwrap();
    BusinessSnapshot { txns, balances }
}

struct PauseGate {
    manifest_path: String,
    armed: AtomicBool,
    entered_tx: StdMutex<Option<mpsc::Sender<()>>>,
    release_rx: StdMutex<Option<mpsc::Receiver<()>>>,
}

impl PauseGate {
    fn new(manifest_path: String) -> (Arc<Self>, mpsc::Receiver<()>, mpsc::Sender<()>) {
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        (
            Arc::new(Self {
                manifest_path,
                armed: AtomicBool::new(true),
                entered_tx: StdMutex::new(Some(entered_tx)),
                release_rx: StdMutex::new(Some(release_rx)),
            }),
            entered_rx,
            release_tx,
        )
    }
}

struct InterceptTransport {
    inner: Arc<MemoryTransport>,
    pause_on_write: Option<Arc<PauseGate>>,
    pause_on_read: Option<Arc<PauseGate>>,
}

impl InterceptTransport {
    fn plain(inner: Arc<MemoryTransport>) -> Self {
        Self {
            inner,
            pause_on_write: None,
            pause_on_read: None,
        }
    }

    fn pause_manifest_write(inner: Arc<MemoryTransport>, gate: Arc<PauseGate>) -> Self {
        Self {
            inner,
            pause_on_write: Some(gate),
            pause_on_read: None,
        }
    }

    fn pause_after_manifest_read(inner: Arc<MemoryTransport>, gate: Arc<PauseGate>) -> Self {
        Self {
            inner,
            pause_on_write: None,
            pause_on_read: Some(gate),
        }
    }

    fn trigger(gate: &PauseGate, path: &str) {
        if path == gate.manifest_path && gate.armed.swap(false, Ordering::SeqCst) {
            if let Some(tx) = gate.entered_tx.lock().unwrap().take() {
                let _ = tx.send(());
            }
            if let Some(rx) = gate.release_rx.lock().unwrap().take() {
                let _ = rx.recv_timeout(Duration::from_secs(5));
            }
        }
    }
}

impl Transport for InterceptTransport {
    fn ensure_dir(&self, path: &str) -> Result<()> {
        self.inner.ensure_dir(path)
    }

    fn read_file(&self, path: &str) -> Result<Option<Vec<u8>>> {
        let out = self.inner.read_file(path)?;
        if let Some(gate) = &self.pause_on_read {
            Self::trigger(gate, path);
        }
        Ok(out)
    }

    fn write_file(&self, path: &str, bytes: &[u8]) -> Result<()> {
        if let Some(gate) = &self.pause_on_write {
            Self::trigger(gate, path);
        }
        self.inner.write_file(path, bytes)
    }

    fn list_prefix(&self, prefix: &str) -> Result<Vec<String>> {
        self.inner.list_prefix(prefix)
    }
}

#[derive(Default)]
struct FaultyTransport {
    inner: MemoryTransport,
    fail_next_read: AtomicBool,
    fail_next_write: AtomicBool,
}

impl FaultyTransport {
    fn arm_read_failure(&self) {
        self.fail_next_read.store(true, Ordering::SeqCst);
    }

    fn arm_write_failure(&self) {
        self.fail_next_write.store(true, Ordering::SeqCst);
    }

    fn clear_faults(&self) {
        self.fail_next_read.store(false, Ordering::SeqCst);
        self.fail_next_write.store(false, Ordering::SeqCst);
    }
}

impl Transport for FaultyTransport {
    fn ensure_dir(&self, path: &str) -> Result<()> {
        self.inner.ensure_dir(path)
    }

    fn read_file(&self, path: &str) -> Result<Option<Vec<u8>>> {
        if path.contains("/streams/") && self.fail_next_read.swap(false, Ordering::SeqCst) {
            return Err(AppError::coded(
                "sync-channel.network-failed",
                "injected segment read failure",
            ));
        }
        self.inner.read_file(path)
    }

    fn write_file(&self, path: &str, bytes: &[u8]) -> Result<()> {
        if path.contains("/streams/") && self.fail_next_write.swap(false, Ordering::SeqCst) {
            return Err(AppError::coded(
                "sync-channel.network-failed",
                "injected segment write failure",
            ));
        }
        self.inner.write_file(path, bytes)
    }

    fn list_prefix(&self, prefix: &str) -> Result<Vec<String>> {
        self.inner.list_prefix(prefix)
    }
}

struct BlockingRoundConn {
    conn: Arc<StdMutex<Connection>>,
    read_calls: AtomicUsize,
    pause_on_read_call: usize,
    entered_tx: StdMutex<Option<mpsc::Sender<()>>>,
    release_rx: StdMutex<Option<mpsc::Receiver<()>>>,
}

impl RoundConn for BlockingRoundConn {
    fn with_connection<R, F>(&self, segment: ConnSegment, use_connection: F) -> Result<R>
    where
        F: FnOnce(&Connection) -> Result<R>,
    {
        if segment == ConnSegment::Read {
            let call = self.read_calls.fetch_add(1, Ordering::SeqCst) + 1;
            if call == self.pause_on_read_call {
                if let Some(tx) = self.entered_tx.lock().unwrap().take() {
                    let _ = tx.send(());
                }
                if let Some(rx) = self.release_rx.lock().unwrap().take() {
                    let _ = rx.recv_timeout(Duration::from_secs(5));
                }
            }
        }
        let guard = self.conn.lock().unwrap();
        use_connection(&guard)
    }

    fn round_key(&self) -> u64 {
        Arc::as_ptr(&self.conn) as u64
    }
}

#[test]
fn probe_concurrent_stream_writes_preserve_both_streams_and_positions() {
    let mem = Arc::new(MemoryTransport::new());
    let layout = sim_layout();
    let mode = EnvelopeMode::Plaintext;

    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_sim_accounts(&conn_a);
    seed_sim_accounts(&conn_b);
    let dev_a = device_id_of(&conn_a);
    let dev_b = device_id_of(&conn_b);
    protocol::create(&conn_a, make_expense("acc-1", 1000, "a1")).unwrap();
    protocol::create(&conn_b, make_expense("acc-1", 2000, "b1")).unwrap();

    let (gate, entered_rx, release_tx) = PauseGate::new(layout.stream_manifest_path(&dev_a));
    let transport_a = InterceptTransport::pause_manifest_write(Arc::clone(&mem), gate);
    let transport_b = InterceptTransport::plain(Arc::clone(&mem));

    let layout_thread = layout.clone();
    thread::scope(|s| {
        let handle_a = s.spawn(move || {
            run_round(&direct(&conn_a), &transport_a, &layout_thread, &mode).unwrap();
        });
        entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();

        run_round(&direct(&conn_b), &transport_b, &layout, &mode).unwrap();
        let after_b = manifest_of(mem.as_ref(), &layout).unwrap();
        assert_eq!(after_b.streams.len(), 1);
        assert_eq!(after_b.streams[0].device_id, dev_b);
        assert_eq!(after_b.streams[0].applied_positions.get(&dev_b), Some(&1));

        release_tx.send(()).unwrap();
        handle_a.join().unwrap();
    });

    let after_a = manifest_of(mem.as_ref(), &sim_layout()).unwrap();
    let ids: BTreeSet<_> = after_a
        .streams
        .iter()
        .map(|s| s.device_id.as_str())
        .collect();
    assert!(ids.contains(dev_a.as_str()));
    assert!(ids.contains(dev_b.as_str()));
    let stream_a = after_a
        .streams
        .iter()
        .find(|s| s.device_id == dev_a)
        .unwrap();
    let stream_b = after_a
        .streams
        .iter()
        .find(|s| s.device_id == dev_b)
        .unwrap();
    assert_eq!(stream_a.applied_positions.get(&dev_a), Some(&1));
    assert_eq!(stream_b.applied_positions.get(&dev_b), Some(&1));
}

#[test]
fn probe_concurrent_stream_and_checkpoint_writes_preserve_checkpoint_pointer() {
    let mem = Arc::new(MemoryTransport::new());
    let layout = sim_layout();
    let mode = EnvelopeMode::Plaintext;

    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_sim_accounts(&conn_a);
    seed_sim_accounts(&conn_b);
    let dev_a = device_id_of(&conn_a);
    let dev_b = device_id_of(&conn_b);
    protocol::create(&conn_a, make_expense("acc-1", 1000, "a1")).unwrap();

    let (gate, entered_rx, release_tx) = PauseGate::new(layout.stream_manifest_path(&dev_a));
    let transport_a = InterceptTransport::pause_manifest_write(Arc::clone(&mem), gate);

    let layout_thread = layout.clone();
    thread::scope(|s| {
        let handle_a = s.spawn(move || {
            run_round(&direct(&conn_a), &transport_a, &layout_thread, &mode).unwrap();
        });
        entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();

        let cp = create_checkpoint(&conn_b).unwrap();
        let pointer = upload_checkpoint(mem.as_ref(), &layout, &dev_b, &mode, &cp).unwrap();
        assert_eq!(pointer.generation, 1);
        assert!(
            manifest_of(mem.as_ref(), &layout)
                .unwrap()
                .checkpoint
                .is_some()
        );

        release_tx.send(()).unwrap();
        handle_a.join().unwrap();
    });

    let after_a = manifest_of(mem.as_ref(), &layout).unwrap();
    assert!(after_a.checkpoint.is_some());
    assert!(after_a.streams.iter().any(|s| s.device_id == dev_a));
}

#[test]
fn probe_concurrent_round_with_truncation_preserves_op_for_new_device() {
    let mem = Arc::new(MemoryTransport::new());
    let layout = sim_layout();
    let mode = EnvelopeMode::Plaintext;

    let conn_a = test_support::open();
    let conn_b = test_support::open();
    let conn_c = test_support::open();
    let conn_d = test_support::open();
    for conn in [&conn_a, &conn_b, &conn_c, &conn_d] {
        seed_sim_accounts(conn);
    }
    let dev_a = device_id_of(&conn_a);
    let dev_b = device_id_of(&conn_b);
    let tx_a =
        protocol::create(&conn_a, make_expense("acc-1", 1234, "lost-after-truncate")).unwrap();
    protocol::create(&conn_c, make_expense("acc-2", 500, "c-op")).unwrap();

    let (gate, entered_rx, release_tx) = PauseGate::new(layout.manifest_path());
    let transport_c = InterceptTransport::pause_after_manifest_read(Arc::clone(&mem), gate);

    let layout_thread = layout.clone();
    let conn_c = thread::scope(|s| {
        let handle_c = s.spawn(move || {
            run_round(&direct(&conn_c), &transport_c, &layout_thread, &mode).unwrap();
            conn_c
        });
        entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();

        run_round(&direct(&conn_a), mem.as_ref(), &layout, &mode).unwrap();
        run_round(&direct(&conn_b), mem.as_ref(), &layout, &mode).unwrap();
        run_round(&direct(&conn_b), mem.as_ref(), &layout, &mode).unwrap();
        upload_checkpoint(
            mem.as_ref(),
            &layout,
            &dev_b,
            &mode,
            &create_checkpoint(&conn_b).unwrap(),
        )
        .unwrap();
        run_round(&direct(&conn_a), mem.as_ref(), &layout, &mode).unwrap();
        assert_eq!(own_stream_log_len(&conn_a, &dev_a), 0);

        release_tx.send(()).unwrap();
        handle_c.join().unwrap()
    });

    let after_c = manifest_of(mem.as_ref(), &layout).unwrap();
    assert!(after_c.checkpoint.is_some());
    assert!(after_c.streams.iter().any(|s| s.device_id == dev_a));

    for _ in 0..2 {
        for conn in [&conn_a, &conn_b, &conn_c, &conn_d] {
            run_round(&direct(conn), mem.as_ref(), &layout, &mode).unwrap();
        }
    }

    assert!(read_transaction(&conn_a, &tx_a.id).is_some());
    assert!(read_transaction(&conn_b, &tx_a.id).is_some());
    assert!(read_transaction(&conn_c, &tx_a.id).is_some());
    assert!(read_transaction(&conn_d, &tx_a.id).is_some());
    let snap_a = business_snapshot(&conn_a);
    assert_eq!(business_snapshot(&conn_b), snap_a);
    assert_eq!(business_snapshot(&conn_c), snap_a);
    assert_eq!(business_snapshot(&conn_d), snap_a);
}

#[test]
fn probe_aggregated_positions_stay_monotonic_across_stale_writes() {
    let mem = MemoryTransport::new();
    let layout = sim_layout();
    let mode = EnvelopeMode::Plaintext;

    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_sim_accounts(&conn_a);
    seed_sim_accounts(&conn_b);
    let dev_a = device_id_of(&conn_a);
    let dev_b = device_id_of(&conn_b);

    protocol::create(&conn_a, make_expense("acc-1", 1000, "a1")).unwrap();
    protocol::create(&conn_a, make_expense("acc-1", 2000, "a2")).unwrap();
    run_round(&direct(&conn_a), &mem, &layout, &mode).unwrap();
    run_round(&direct(&conn_b), &mem, &layout, &mode).unwrap();
    run_round(&direct(&conn_b), &mem, &layout, &mode).unwrap();

    let before = manifest_of(&mem, &layout).unwrap();
    let b_pos_before = before
        .streams
        .iter()
        .find(|s| s.device_id == dev_b)
        .unwrap()
        .applied_positions
        .get(&dev_a)
        .copied();
    assert_eq!(b_pos_before, Some(2));

    conn_b
        .execute(
            "UPDATE sync_stream_positions SET applied_through = 1 WHERE device_id = ?1",
            [&dev_a],
        )
        .unwrap();
    protocol::create(&conn_b, make_expense("acc-1", 3000, "b-after-rollback")).unwrap();
    run_round(&direct(&conn_b), &mem, &layout, &mode).unwrap();

    let after = manifest_of(&mem, &layout).unwrap();
    let b_stream = after.streams.iter().find(|s| s.device_id == dev_b).unwrap();
    assert_eq!(b_stream.applied_positions.get(&dev_a), Some(&2));
    assert_eq!(b_stream.applied_positions.get(&dev_b), Some(&1));

    protocol::create(&conn_a, make_expense("acc-1", 4000, "a3")).unwrap();
    run_round(&direct(&conn_a), &mem, &layout, &mode).unwrap();
    let after_a = manifest_of(&mem, &layout).unwrap();
    assert_eq!(
        after_a
            .streams
            .iter()
            .find(|s| s.device_id == dev_b)
            .unwrap()
            .applied_positions
            .get(&dev_a),
        Some(&2)
    );
}

#[test]
fn probe_stale_checkpoint_never_hijacks_best_checkpoint_or_regresses_watermark() {
    let mem = MemoryTransport::new();
    let layout = sim_layout();
    let mode = EnvelopeMode::Plaintext;

    let conn_a = test_support::open();
    let conn_b = test_support::open();
    let conn_c = test_support::open();
    for conn in [&conn_a, &conn_b, &conn_c] {
        seed_sim_accounts(conn);
    }
    let dev_a = device_id_of(&conn_a);
    let dev_b = device_id_of(&conn_b);
    let dev_c = device_id_of(&conn_c);

    protocol::create(&conn_a, make_expense("acc-1", 1000, "a1")).unwrap();
    run_round(&direct(&conn_a), &mem, &layout, &mode).unwrap();
    run_round(&direct(&conn_c), &mem, &layout, &mode).unwrap();
    let stale_cp_c = create_checkpoint(&conn_c).unwrap();

    protocol::create(&conn_a, make_expense("acc-1", 2000, "a2")).unwrap();
    protocol::create(&conn_a, make_expense("acc-1", 3000, "a3")).unwrap();
    run_round(&direct(&conn_a), &mem, &layout, &mode).unwrap();
    run_round(&direct(&conn_b), &mem, &layout, &mode).unwrap();
    run_round(&direct(&conn_b), &mem, &layout, &mode).unwrap();

    let high_cp_b = create_checkpoint(&conn_b).unwrap();
    let pointer_b = upload_checkpoint(&mem, &layout, &dev_b, &mode, &high_cp_b).unwrap();
    assert_eq!(pointer_b.applied_positions.get(&dev_a), Some(&3));

    let pointer_c = upload_checkpoint(&mem, &layout, &dev_c, &mode, &stale_cp_c).unwrap();
    assert_eq!(pointer_c.applied_positions.get(&dev_a), Some(&1));

    let aggregated = manifest_of(&mem, &layout).unwrap();
    assert_eq!(aggregated.checkpoint.as_ref().unwrap().file, pointer_b.file);
    let fetched = fetch_checkpoint(&mem, &layout, None).unwrap();
    assert_eq!(
        fetched
            .checkpoint
            .positions
            .iter()
            .find(|p| p.device_id == dev_a)
            .map(|p| p.applied_through),
        Some(3)
    );

    let err = upload_checkpoint(&mem, &layout, &dev_b, &mode, &stale_cp_c).unwrap_err();
    assert!(
        err.is_code("sync-channel.checkpoint-stale"),
        "实际: {err:?}"
    );
    let after_refused = manifest_of(&mem, &layout).unwrap();
    assert_eq!(
        after_refused.checkpoint.as_ref().unwrap().file,
        pointer_b.file
    );
    assert_eq!(after_refused.checkpoint.as_ref().unwrap().generation, 1);

    run_round(&direct(&conn_c), &mem, &layout, &mode).unwrap();
    run_round(&direct(&conn_c), &mem, &layout, &mode).unwrap();
    run_round(&direct(&conn_a), &mem, &layout, &mode).unwrap();
    assert_eq!(own_stream_log_len(&conn_a, &dev_a), 0);
}

#[test]
fn probe_concurrent_checkpoint_publish_isolates_generation_paths() {
    use std::sync::Barrier;

    let mem = Arc::new(MemoryTransport::new());
    let layout = sim_layout();
    let mode = EnvelopeMode::Plaintext;

    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_sim_accounts(&conn_a);
    seed_sim_accounts(&conn_b);
    let dev_a = device_id_of(&conn_a);
    let dev_b = device_id_of(&conn_b);
    protocol::create(&conn_a, make_expense("acc-1", 1000, "a1")).unwrap();
    protocol::create(&conn_b, make_expense("acc-1", 2000, "b1")).unwrap();

    let cp_a = create_checkpoint(&conn_a).unwrap();
    let cp_b = create_checkpoint(&conn_b).unwrap();
    let barrier = Arc::new(Barrier::new(2));

    let (ptr_a, ptr_b) = thread::scope(|s| {
        let mem_a = Arc::clone(&mem);
        let mem_b = Arc::clone(&mem);
        let layout_a = layout.clone();
        let layout_b = layout.clone();
        let dev_a_ref = dev_a.as_str();
        let dev_b_ref = dev_b.as_str();
        let bar_a = Arc::clone(&barrier);
        let bar_b = Arc::clone(&barrier);
        let ta = s.spawn(move || {
            bar_a.wait();
            upload_checkpoint(mem_a.as_ref(), &layout_a, dev_a_ref, &mode, &cp_a).unwrap()
        });
        let tb = s.spawn(move || {
            bar_b.wait();
            upload_checkpoint(mem_b.as_ref(), &layout_b, dev_b_ref, &mode, &cp_b).unwrap()
        });
        (ta.join().unwrap(), tb.join().unwrap())
    });

    assert_eq!(ptr_a.generation, 1);
    assert_eq!(ptr_b.generation, 1);
    assert_ne!(ptr_a.file, ptr_b.file);
    assert!(ptr_a.file.starts_with(&format!("{dev_a}/cp-000001")));
    assert!(ptr_b.file.starts_with(&format!("{dev_b}/cp-000001")));
    assert!(
        mem.read_file(&layout.checkpoint_manifest_path(&dev_a))
            .unwrap()
            .is_some()
    );
    assert!(
        mem.read_file(&layout.checkpoint_manifest_path(&dev_b))
            .unwrap()
            .is_some()
    );
    assert!(
        mem.read_file(&layout.checkpoint_file_path(&ptr_a.file))
            .unwrap()
            .is_some()
    );
    assert!(
        mem.read_file(&layout.checkpoint_file_path(&ptr_b.file))
            .unwrap()
            .is_some()
    );
}

#[test]
fn probe_same_device_concurrent_round_and_checkpoint_do_not_clobber_shards() {
    let mem = Arc::new(MemoryTransport::new());
    let layout = sim_layout();
    let mode = EnvelopeMode::Plaintext;

    let conn_a = test_support::open();
    seed_sim_accounts(&conn_a);
    let dev_a = device_id_of(&conn_a);
    protocol::create(&conn_a, make_expense("acc-1", 1000, "a1")).unwrap();
    let cp_a = create_checkpoint(&conn_a).unwrap();

    let (gate, entered_rx, release_tx) = PauseGate::new(layout.stream_manifest_path(&dev_a));
    let transport_round = InterceptTransport::pause_manifest_write(Arc::clone(&mem), gate);
    let transport_cp = InterceptTransport::plain(Arc::clone(&mem));

    thread::scope(|s| {
        let layout_round = layout.clone();
        let hr = s.spawn(move || {
            run_round(&direct(&conn_a), &transport_round, &layout_round, &mode).unwrap();
        });
        entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();

        upload_checkpoint(&transport_cp, &layout, &dev_a, &mode, &cp_a).unwrap();
        release_tx.send(()).unwrap();
        hr.join().unwrap();
    });

    let aggregated = manifest_of(mem.as_ref(), &layout).unwrap();
    assert!(aggregated.streams.iter().any(|s| s.device_id == dev_a));
    assert!(aggregated.checkpoint.is_some());
    assert!(
        mem.read_file(&layout.stream_manifest_path(&dev_a))
            .unwrap()
            .is_some()
    );
    assert!(
        mem.read_file(&layout.checkpoint_manifest_path(&dev_a))
            .unwrap()
            .is_some()
    );
}

#[test]
fn probe_in_flight_auto_round_flushes_new_local_write() {
    static LATCH: PendingWriteLatch = PendingWriteLatch::new();

    struct CountingKeyConn {
        conn: Arc<StdMutex<Connection>>,
        read_calls: Arc<AtomicUsize>,
    }

    impl RoundConn for CountingKeyConn {
        fn with_connection<R, F>(&self, segment: ConnSegment, use_connection: F) -> Result<R>
        where
            F: FnOnce(&Connection) -> Result<R>,
        {
            if segment == ConnSegment::Read {
                self.read_calls.fetch_add(1, Ordering::SeqCst);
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
    let config = stub.channel_config("probe-exit-flush");
    let conn = Arc::new(StdMutex::new(test_support::open()));
    {
        let guard = conn.lock().unwrap();
        seed_sim_accounts(&guard);
        settings::set(&guard, SettingKey::SyncChannelConfig, &config).unwrap();
        protocol::create(&guard, make_expense("acc-1", 1000, "t1")).unwrap();
    }

    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let bg_conn = Arc::clone(&conn);

    let bg = thread::spawn(move || {
        let locks = BlockingRoundConn {
            conn: bg_conn,
            read_calls: AtomicUsize::new(0),
            pause_on_read_call: 4,
            entered_tx: StdMutex::new(Some(entered_tx)),
            release_rx: StdMutex::new(Some(release_rx)),
        };
        run_auto_round(&locks, &SessionEnvelope::Plaintext).unwrap()
    });

    entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();

    let dev_id = {
        let guard = conn.lock().unwrap();
        let dev_id = device_id_of(&guard);
        protocol::create(&guard, make_expense("acc-1", 2000, "t2-after-bg-snapshot")).unwrap();
        LATCH.mark();
        dev_id
    };

    let flush_read_calls = Arc::new(AtomicUsize::new(0));
    let flush_locks = CountingKeyConn {
        conn: Arc::clone(&conn),
        read_calls: Arc::clone(&flush_read_calls),
    };
    let (flush_done_tx, flush_done_rx) = mpsc::channel();
    let flush = thread::spawn(move || {
        let drained = flush_pending_write_round_with(
            flush_locks,
            SessionEnvelope::Plaintext,
            &LATCH,
            Duration::from_secs(5),
            |_| {},
        );
        let _ = flush_done_tx.send(drained);
        drained
    });

    thread::sleep(Duration::from_millis(80));
    assert!(
        flush_done_rx.try_recv().is_err(),
        "在途轮次未结束时冲刷不得 Skip 提前返回"
    );
    assert_eq!(
        flush_read_calls.load(Ordering::SeqCst),
        0,
        "在途轮次未结束时补跑不得并发进入数据库读段"
    );

    release_tx.send(()).unwrap();
    let bg_report = bg.join().unwrap().unwrap();
    assert_eq!(bg_report.uploaded_ops, 1);

    let flush_drained = flush.join().unwrap();
    assert!(flush_drained);
    assert!(!LATCH.has_pending());

    let local_config: crate::SyncChannelConfig =
        serde_json::from_value(serde_json::to_value(&config).unwrap()).unwrap();
    let channel = crate::build_channel(&local_config).unwrap();
    let manifest = manifest_of(channel.transport(), channel.layout()).unwrap();
    let stream = manifest
        .streams
        .iter()
        .find(|s| s.device_id == dev_id)
        .unwrap();
    assert_eq!(stream.segments.last().unwrap().last_clock, 2);
}

#[test]
fn probe_superseded_parked_op_is_resolved_after_position_advances() {
    let conn_a = test_support::open();
    let conn_b = test_support::open();
    let conn_c = test_support::open();
    for conn in [&conn_a, &conn_b, &conn_c] {
        seed_sim_accounts(conn);
    }
    let dev_a = device_id_of(&conn_a);

    let tx = protocol::create(&conn_a, make_expense("acc-1", 1000, "a-create")).unwrap();
    protocol::update(&conn_a, &tx.id, make_expense("acc-1", 2000, "a-update-1")).unwrap();
    protocol::update(&conn_a, &tx.id, make_expense("acc-1", 3000, "a-update-2")).unwrap();

    let ops_a = read_ops(&conn_a).unwrap();
    let op_create = ops_a[0].clone();
    let op_u1 = ops_a[1].clone();
    let op_u2 = ops_a[2].clone();

    apply_ops(&conn_c, std::slice::from_ref(&op_u1)).unwrap();
    assert_eq!(parked_ops(&conn_c).unwrap().len(), 1);
    assert_eq!(parked_ops(&conn_c).unwrap()[0].op_id, op_u1.op_id);
    assert_eq!(position_of_stream(&conn_c, &dev_a), 0);

    apply_ops(&conn_c, &[op_create, op_u2]).unwrap();
    assert_eq!(position_of_stream(&conn_c, &dev_a), 1);

    let reports = apply_ops(&conn_c, std::slice::from_ref(&op_u1)).unwrap();
    assert_eq!(reports[0].outcome, crate::OpOutcome::Superseded);
    assert_eq!(position_of_stream(&conn_c, &dev_a), 3);
    let parked = parked_ops(&conn_c).unwrap();
    assert_eq!(parked.len(), 0);
    assert!(is_known_at(&conn_c, &dev_a, op_u1.clock));
}

#[test]
fn probe_sequential_edit_from_lower_clock_device_converges() {
    let mem = MemoryTransport::new();
    let layout = sim_layout();
    let mode = EnvelopeMode::Plaintext;

    let conn_a = test_support::open();
    let conn_b = test_support::open();
    seed_sim_accounts(&conn_a);
    seed_sim_accounts(&conn_b);

    let tx = protocol::create(&conn_a, make_expense("acc-1", 1000, "a-1")).unwrap();
    protocol::update(&conn_a, &tx.id, make_expense("acc-1", 2000, "a-2")).unwrap();
    protocol::update(&conn_a, &tx.id, make_expense("acc-1", 3000, "a-3")).unwrap();

    run_round(&direct(&conn_a), &mem, &layout, &mode).unwrap();
    run_round(&direct(&conn_b), &mem, &layout, &mode).unwrap();
    assert_eq!(
        read_transaction(&conn_b, &tx.id).unwrap().amount_cents,
        3000
    );

    protocol::update(&conn_b, &tx.id, make_expense("acc-1", 9999, "b-after-sync")).unwrap();

    for _ in 0..2 {
        run_round(&direct(&conn_b), &mem, &layout, &mode).unwrap();
        run_round(&direct(&conn_a), &mem, &layout, &mode).unwrap();
    }

    assert!(parked_ops(&conn_a).unwrap().is_empty());
    assert!(parked_ops(&conn_b).unwrap().is_empty());
    assert_eq!(
        stream_positions(&conn_a).unwrap(),
        stream_positions(&conn_b).unwrap()
    );
    assert_eq!(
        read_ops(&conn_a).unwrap().len(),
        read_ops(&conn_b).unwrap().len()
    );
    assert_eq!(
        read_transaction(&conn_a, &tx.id).unwrap().amount_cents,
        9999
    );
    assert_eq!(
        read_transaction(&conn_b, &tx.id).unwrap().amount_cents,
        9999
    );
    assert_eq!(business_snapshot(&conn_a), business_snapshot(&conn_b));
}

#[test]
fn probe_concurrent_lower_key_op_after_truncation_stays_superseded() {
    let conn_1 = test_support::open();
    let conn_2 = test_support::open();
    seed_sim_accounts(&conn_1);
    seed_sim_accounts(&conn_2);
    let dev_2 = device_id_of(&conn_2);

    let tx = protocol::create(&conn_2, make_expense("acc-1", 1000, "init")).unwrap();
    let init_ops = read_ops(&conn_2).unwrap();
    apply_ops(&conn_1, &init_ops).unwrap();

    protocol::update(&conn_2, &tx.id, make_expense("acc-1", 2000, "w-2")).unwrap();
    protocol::update(&conn_2, &tx.id, make_expense("acc-1", 3000, "w-3")).unwrap();
    protocol::update(&conn_2, &tx.id, make_expense("acc-1", 4000, "winner")).unwrap();

    protocol::update(&conn_1, &tx.id, make_expense("acc-1", 1111, "loser")).unwrap();
    let dev_1 = device_id_of(&conn_1);
    let loser_op = read_ops(&conn_1)
        .unwrap()
        .into_iter()
        .find(|op| op.device_id == dev_1)
        .unwrap();
    assert!(loser_op.lww_clock < 4);

    truncate_stream_before(&conn_2, &dev_2, 4).unwrap();
    assert!(read_ops(&conn_2).unwrap().is_empty());

    let reports = apply_ops(&conn_2, std::slice::from_ref(&loser_op)).unwrap();
    assert_eq!(reports[0].outcome, crate::OpOutcome::Superseded);
    assert_eq!(
        read_transaction(&conn_2, &tx.id).unwrap().amount_cents,
        4000
    );
    assert_eq!(
        read_transaction(&conn_2, &tx.id).unwrap().note.as_deref(),
        Some("winner")
    );
    assert_balance_cache_matches_realtime(&conn_2);
}

#[derive(Debug, Clone)]
enum SimStep {
    CreateTxn {
        dev: usize,
        acc: usize,
        amount_cents: i64,
        note_tag: u16,
    },
    UpdateTxn {
        dev: usize,
        txn_pick: usize,
        acc: usize,
        amount_cents: i64,
        note_tag: u16,
    },
    DeleteTxn {
        dev: usize,
        txn_pick: usize,
    },
    SyncRound {
        dev: usize,
    },
    SyncRoundFailOnce {
        dev: usize,
        fail_read: bool,
    },
    PublishCheckpoint {
        dev: usize,
    },
    RedeliverOldOps {
        to: usize,
        from: usize,
        count: usize,
    },
    InjectOutOfOrderOps {
        to: usize,
        rotate: usize,
        skip_first: bool,
    },
    InjectSchemaAheadOp {
        to: usize,
        from: usize,
    },
    VerifyCheckpointBootstrap,
}

fn step_strategy() -> impl Strategy<Value = SimStep> {
    prop_oneof![
        4 => (0..DEV_COUNT, 0..SIM_ACCOUNTS.len(), 100i64..50_000, 0u16..1000)
            .prop_map(|(dev, acc, amount_cents, note_tag)| SimStep::CreateTxn { dev, acc, amount_cents, note_tag }),
        4 => (0..DEV_COUNT, 0usize..12, 0..SIM_ACCOUNTS.len(), 100i64..50_000, 0u16..1000)
            .prop_map(|(dev, txn_pick, acc, amount_cents, note_tag)| SimStep::UpdateTxn { dev, txn_pick, acc, amount_cents, note_tag }),
        2 => (0..DEV_COUNT, 0usize..12)
            .prop_map(|(dev, txn_pick)| SimStep::DeleteTxn { dev, txn_pick }),
        5 => (0..DEV_COUNT).prop_map(|dev| SimStep::SyncRound { dev }),
        1 => (0..DEV_COUNT, any::<bool>()).prop_map(|(dev, fail_read)| SimStep::SyncRoundFailOnce { dev, fail_read }),
        2 => (0..DEV_COUNT).prop_map(|dev| SimStep::PublishCheckpoint { dev }),
        2 => (0..DEV_COUNT, 0..DEV_COUNT, 1usize..6)
            .prop_map(|(to, from, count)| SimStep::RedeliverOldOps { to, from, count }),
        3 => (0..DEV_COUNT, 0usize..8, any::<bool>())
            .prop_map(|(to, rotate, skip_first)| SimStep::InjectOutOfOrderOps { to, rotate, skip_first }),
        1 => (0..DEV_COUNT, 0..DEV_COUNT)
            .prop_map(|(to, from)| SimStep::InjectSchemaAheadOp { to, from }),
        1 => Just(SimStep::VerifyCheckpointBootstrap),
    ]
}

fn convergence_step_strategy() -> impl Strategy<Value = SimStep> {
    prop_oneof![
        4 => (0..DEV_COUNT, 0..SIM_ACCOUNTS.len(), 100i64..50_000, 0u16..1000)
            .prop_map(|(dev, acc, amount_cents, note_tag)| SimStep::CreateTxn { dev, acc, amount_cents, note_tag }),
        5 => (0..DEV_COUNT, 0usize..8, 0..SIM_ACCOUNTS.len(), 100i64..50_000, 0u16..1000)
            .prop_map(|(dev, txn_pick, acc, amount_cents, note_tag)| SimStep::UpdateTxn { dev, txn_pick, acc, amount_cents, note_tag }),
        2 => (0..DEV_COUNT, 0usize..8)
            .prop_map(|(dev, txn_pick)| SimStep::DeleteTxn { dev, txn_pick }),
        5 => (0..DEV_COUNT).prop_map(|dev| SimStep::SyncRound { dev }),
        1 => (0..DEV_COUNT, any::<bool>()).prop_map(|(dev, fail_read)| SimStep::SyncRoundFailOnce { dev, fail_read }),
        2 => (0..DEV_COUNT).prop_map(|dev| SimStep::PublishCheckpoint { dev }),
        2 => (0..DEV_COUNT, 0..DEV_COUNT, 1usize..6)
            .prop_map(|(to, from, count)| SimStep::RedeliverOldOps { to, from, count }),
        3 => (0..DEV_COUNT, 0usize..8, any::<bool>())
            .prop_map(|(to, rotate, skip_first)| SimStep::InjectOutOfOrderOps { to, rotate, skip_first }),
        1 => Just(SimStep::VerifyCheckpointBootstrap),
    ]
}

struct SimWorld {
    conns: [Connection; DEV_COUNT],
    dev_ids: [String; DEV_COUNT],
    transport: FaultyTransport,
    layout: ChannelLayout,
    options: ChannelOptions,
    txns: Vec<String>,
    op_archive: BTreeMap<String, SyncOp>,
    max_clock_seen: [i64; DEV_COUNT],
    synthetic_parked_ids: BTreeSet<String>,
    checkpoint_sources: Vec<(usize, BusinessSnapshot)>,
    allow_delete_vs_update_parking: bool,
}

impl SimWorld {
    fn new(allow_delete_vs_update_parking: bool) -> Self {
        let conns = [
            test_support::open(),
            test_support::open(),
            test_support::open(),
        ];
        for conn in &conns {
            seed_sim_accounts(conn);
        }
        let dev_ids = [
            device_id_of(&conns[0]),
            device_id_of(&conns[1]),
            device_id_of(&conns[2]),
        ];
        Self {
            conns,
            dev_ids,
            transport: FaultyTransport::default(),
            layout: sim_layout(),
            options: sim_options(),
            txns: Vec::new(),
            op_archive: BTreeMap::new(),
            max_clock_seen: [0; DEV_COUNT],
            synthetic_parked_ids: BTreeSet::new(),
            checkpoint_sources: Vec::new(),
            allow_delete_vs_update_parking,
        }
    }

    fn record_archive(&mut self, dev: usize) {
        let dev_id = &self.dev_ids[dev];
        for op in read_ops(&self.conns[dev]).unwrap() {
            if op.device_id == *dev_id && op.clock > self.max_clock_seen[dev] {
                self.max_clock_seen[dev] = op.clock;
            }
            self.op_archive.entry(op.op_id.clone()).or_insert(op);
        }
    }

    fn own_ops_archived(&self, dev: usize) -> Vec<SyncOp> {
        let dev_id = &self.dev_ids[dev];
        let mut ops: Vec<_> = self
            .op_archive
            .values()
            .filter(|op| op.device_id == *dev_id)
            .cloned()
            .collect();
        ops.sort_by_key(|op| op.clock);
        ops
    }

    fn device_index(&self, dev_id: &str) -> Option<usize> {
        self.dev_ids.iter().position(|id| id == dev_id)
    }

    fn txn_has_non_delete_op_from_other_dev(&self, txn_id: &str, actor: usize) -> bool {
        let actor_id = &self.dev_ids[actor];
        self.op_archive.values().any(|op| {
            matches!(
                &op.command,
                DomainCommand::Transaction(TransactionCommand::Update { id, .. })
                    if id == txn_id && op.device_id != *actor_id
            )
        })
    }

    fn txn_has_any_delete_op(&self, txn_id: &str) -> bool {
        self.op_archive.values().any(|op| {
            matches!(
                &op.command,
                DomainCommand::Transaction(TransactionCommand::Delete { id }) if id == txn_id
            )
        })
    }

    fn canonical_deleted_txns(&self) -> BTreeSet<String> {
        let mut latest: BTreeMap<String, ((i64, String), bool)> = BTreeMap::new();
        for op in self.op_archive.values() {
            let (id, is_delete) = match &op.command {
                DomainCommand::Transaction(TransactionCommand::Create { id, .. }) => {
                    (id.clone(), false)
                }
                DomainCommand::Transaction(TransactionCommand::Update { id, .. }) => {
                    (id.clone(), false)
                }
                DomainCommand::Transaction(TransactionCommand::Delete { id }) => (id.clone(), true),
                _ => continue,
            };
            let key = (op.lww_clock, op.device_id.clone());
            match latest.get(&id) {
                Some((prev_key, _)) if *prev_key >= key => {}
                _ => {
                    latest.insert(id, (key, is_delete));
                }
            }
        }
        latest
            .into_iter()
            .filter_map(|(id, (_, is_delete))| is_delete.then_some(id))
            .collect()
    }

    fn step(&mut self, step: &SimStep) -> std::result::Result<(), TestCaseError> {
        match *step {
            SimStep::CreateTxn {
                dev,
                acc,
                amount_cents,
                note_tag,
            } => {
                let created = protocol::create(
                    &self.conns[dev],
                    make_expense(SIM_ACCOUNTS[acc], amount_cents, &format!("n-{note_tag}")),
                )
                .unwrap();
                self.txns.push(created.id);
                self.record_archive(dev);
            }
            SimStep::UpdateTxn {
                dev,
                txn_pick,
                acc,
                amount_cents,
                note_tag,
            } => {
                if self.txns.is_empty() {
                    return Ok(());
                }
                let tid = self.txns[txn_pick % self.txns.len()].clone();
                if !self.allow_delete_vs_update_parking && self.txn_has_any_delete_op(&tid) {
                    return Ok(());
                }
                let _ = protocol::update(
                    &self.conns[dev],
                    &tid,
                    make_expense(SIM_ACCOUNTS[acc], amount_cents, &format!("u-{note_tag}")),
                );
                self.record_archive(dev);
            }
            SimStep::DeleteTxn { dev, txn_pick } => {
                if self.txns.is_empty() {
                    return Ok(());
                }
                let tid = self.txns[txn_pick % self.txns.len()].clone();
                if !self.allow_delete_vs_update_parking
                    && self.txn_has_non_delete_op_from_other_dev(&tid, dev)
                {
                    return Ok(());
                }
                let _ = protocol::delete(&self.conns[dev], &tid);
                self.record_archive(dev);
            }
            SimStep::SyncRound { dev } => {
                let protected_parked_ids = self.parked_ids_pinned_for_source(dev);
                let covered =
                    manifest_checkpoint_covered(&self.transport, &self.layout, &self.dev_ids[dev]);
                let before_min = min_own_clock(&self.conns[dev], &self.dev_ids[dev]);
                let before_len = own_stream_log_len(&self.conns[dev], &self.dev_ids[dev]);
                let _ = run_round_with(
                    &direct(&self.conns[dev]),
                    &self.transport,
                    &self.layout,
                    &EnvelopeMode::Plaintext,
                    &self.options,
                );
                let after_len = own_stream_log_len(&self.conns[dev], &self.dev_ids[dev]);
                if after_len < before_len {
                    let after_min = min_own_clock(&self.conns[dev], &self.dev_ids[dev]);
                    let truncated_through = match after_min {
                        Some(c) => c - 1,
                        None => self.max_clock_seen[dev],
                    };
                    prop_assert!(
                        truncated_through <= covered,
                        "device {} truncated through {} (prev_min={:?}) > checkpoint covered {}",
                        dev,
                        truncated_through,
                        before_min,
                        covered
                    );
                    for op_id in protected_parked_ids {
                        let still_exists: bool = self.conns[dev]
                            .query_row(
                                "SELECT EXISTS(SELECT 1 FROM sync_ops WHERE op_id = ?1)",
                                [&op_id],
                                |r| r.get(0),
                            )
                            .unwrap();
                        prop_assert!(
                            still_exists,
                            "source device {} truncated peer-parked op {}",
                            dev,
                            op_id
                        );
                    }
                }
            }
            SimStep::SyncRoundFailOnce { dev, fail_read } => {
                let before_len = own_stream_log_len(&self.conns[dev], &self.dev_ids[dev]);
                if fail_read {
                    self.transport.arm_read_failure();
                } else {
                    self.transport.arm_write_failure();
                }
                let outcome = run_round_with(
                    &direct(&self.conns[dev]),
                    &self.transport,
                    &self.layout,
                    &EnvelopeMode::Plaintext,
                    &self.options,
                );
                self.transport.clear_faults();
                if outcome.is_err() {
                    let after_len = own_stream_log_len(&self.conns[dev], &self.dev_ids[dev]);
                    prop_assert_eq!(after_len, before_len, "failed round must not truncate");
                }
            }
            SimStep::PublishCheckpoint { dev } => {
                let cp = create_checkpoint(&self.conns[dev]).unwrap();
                let snap = business_snapshot(&self.conns[dev]);
                let outcome = upload_checkpoint_with(
                    &self.transport,
                    &self.layout,
                    &self.dev_ids[dev],
                    &EnvelopeMode::Plaintext,
                    &cp,
                    &self.options,
                );
                match outcome {
                    Ok(_) => self.checkpoint_sources.push((dev, snap)),
                    Err(err) if err.is_code("sync-channel.checkpoint-stale") => {}
                    Err(err) => panic!("unexpected checkpoint upload error: {err:?}"),
                }
            }
            SimStep::RedeliverOldOps { to, from, count } => {
                let archived = self.own_ops_archived(from);
                if archived.is_empty() {
                    return Ok(());
                }
                let slice = &archived[..count.min(archived.len())];
                apply_ops(&self.conns[to], slice).unwrap();
            }
            SimStep::InjectOutOfOrderOps {
                to,
                rotate,
                skip_first,
            } => {
                let mut ops: Vec<_> = self.op_archive.values().cloned().collect();
                if ops.is_empty() {
                    return Ok(());
                }
                ops.reverse();
                let len = ops.len();
                ops.rotate_left(rotate % len);
                let batch: Vec<_> = if skip_first && ops.len() > 1 {
                    ops.into_iter().skip(1).collect()
                } else {
                    ops
                };
                apply_ops(&self.conns[to], &batch).unwrap();
            }
            SimStep::InjectSchemaAheadOp { to, from } => {
                if to == from {
                    return Ok(());
                }
                let archived = self.own_ops_archived(from);
                let Some(mut op) = archived.last().cloned() else {
                    return Ok(());
                };
                let synthetic_clock = self.max_clock_seen[from] + 10_000;
                op.op_id = format!("ahead-{}-{}", op.device_id, synthetic_clock);
                op.schema_version += 100;
                op.clock = synthetic_clock;
                self.synthetic_parked_ids.insert(op.op_id.clone());
                apply_ops(&self.conns[to], &[op]).unwrap();
            }
            SimStep::VerifyCheckpointBootstrap => {
                if let Ok(fetched) = fetch_checkpoint(&self.transport, &self.layout, None) {
                    let mut fresh = test_support::open();
                    bootstrap_from_checkpoint(&mut fresh, &fetched.checkpoint, None).unwrap();
                    assert_balance_cache_matches_realtime(&fresh);
                    let fresh_snap = business_snapshot(&fresh);
                    prop_assert!(
                        self.checkpoint_sources
                            .iter()
                            .any(|(_, expected_snap)| expected_snap == &fresh_snap),
                        "point-in-time checkpoint bootstrap mismatch"
                    );
                }
            }
        }
        self.assert_step_invariants()
    }

    fn parked_ids_pinned_for_source(&self, src: usize) -> Vec<String> {
        let src_id = &self.dev_ids[src];
        let Some(manifest) = manifest_of(&self.transport, &self.layout) else {
            return Vec::new();
        };
        let mut pinned = Vec::new();
        for peer in 0..DEV_COUNT {
            if peer == src {
                continue;
            }
            let peer_id = &self.dev_ids[peer];
            if !is_manifest_participant(&self.transport, &self.layout, peer_id) {
                continue;
            }
            let declared = manifest
                .streams
                .iter()
                .find(|s| s.device_id == *peer_id)
                .and_then(|s| s.applied_positions.get(src_id))
                .copied()
                .unwrap_or(0);
            for parked in parked_ops(&self.conns[peer]).unwrap() {
                if parked.device_id != *src_id || self.synthetic_parked_ids.contains(&parked.op_id)
                {
                    continue;
                }
                if ledger_sync_protocol::op::is_known(&self.conns[peer], &parked.op_id).unwrap() {
                    continue;
                }
                let present_on_src: bool = self.conns[src]
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM sync_ops WHERE op_id = ?1)",
                        [&parked.op_id],
                        |r| r.get(0),
                    )
                    .unwrap();
                if present_on_src && declared < parked.clock {
                    pinned.push(parked.op_id);
                }
            }
        }
        pinned
    }

    fn assert_step_invariants(&self) -> std::result::Result<(), TestCaseError> {
        for dev in 0..DEV_COUNT {
            assert_balance_cache_matches_realtime(&self.conns[dev]);

            for parked in parked_ops(&self.conns[dev]).unwrap() {
                let pos = position_of_stream(&self.conns[dev], &parked.device_id);
                prop_assert!(
                    pos < parked.clock,
                    "device {} applied_through {} crossed parked op {} at clock {}",
                    dev,
                    pos,
                    parked.op_id,
                    parked.clock
                );
            }

            for sp in stream_positions(&self.conns[dev]).unwrap() {
                for clock in 1..=sp.applied_through {
                    if self.device_index(&sp.device_id) == Some(dev) {
                        continue;
                    }
                    prop_assert!(
                        is_known_at(&self.conns[dev], &sp.device_id, clock),
                        "device {} position {} skipped missing op at clock {} from {}",
                        dev,
                        sp.applied_through,
                        clock,
                        sp.device_id
                    );
                }
            }
        }
        Ok(())
    }

    fn quiesce_and_assert_final(&mut self) -> std::result::Result<(), TestCaseError> {
        self.transport.clear_faults();
        for _ in 0..3 {
            for dev in 0..DEV_COUNT {
                run_round_with(
                    &direct(&self.conns[dev]),
                    &self.transport,
                    &self.layout,
                    &EnvelopeMode::Plaintext,
                    &self.options,
                )
                .unwrap();
            }
        }
        self.assert_step_invariants()?;

        let all_parked_empty =
            (0..DEV_COUNT).all(|d| parked_ops(&self.conns[d]).unwrap().is_empty());
        let snaps: Vec<_> = (0..DEV_COUNT)
            .map(|d| business_snapshot(&self.conns[d]))
            .collect();

        if all_parked_empty {
            prop_assert_eq!(
                &snaps[0],
                &snaps[1],
                "dev 0 and dev 1 diverged at quiescence"
            );
            prop_assert_eq!(
                &snaps[1],
                &snaps[2],
                "dev 1 and dev 2 diverged at quiescence"
            );
        }

        let deleted_txns = self.canonical_deleted_txns();
        for tid in &deleted_txns {
            let deleted_at = self
                .op_archive
                .values()
                .filter_map(|op| match &op.command {
                    DomainCommand::Transaction(TransactionCommand::Delete { id }) if id == tid => {
                        Some((op.lww_clock, op.device_id.clone()))
                    }
                    _ => None,
                })
                .max();
            let Some(delete_key) = deleted_at else {
                continue;
            };
            let earlier_ops: Vec<_> = self
                .op_archive
                .values()
                .filter(|op| match &op.command {
                    DomainCommand::Transaction(TransactionCommand::Create { id, .. })
                    | DomainCommand::Transaction(TransactionCommand::Update { id, .. }) => {
                        id == tid && (op.lww_clock, op.device_id.clone()) < delete_key
                    }
                    _ => false,
                })
                .cloned()
                .collect();
            for (dev, conn) in self.conns.iter().enumerate() {
                if let Some(row) = read_transaction(conn, tid)
                    && row.is_deleted == 1
                {
                    if !earlier_ops.is_empty() {
                        apply_ops(conn, &earlier_ops).unwrap();
                    }
                    let after = read_transaction(conn, tid).unwrap();
                    prop_assert_eq!(
                        after.is_deleted,
                        1,
                        "deleted txn {} resurrected on dev {}",
                        tid,
                        dev
                    );
                }
            }
        }

        if all_parked_empty && !self.checkpoint_sources.is_empty() {
            let fetched = fetch_checkpoint(&self.transport, &self.layout, None).unwrap();
            let mut fresh = test_support::open();
            bootstrap_from_checkpoint(&mut fresh, &fetched.checkpoint, None).unwrap();
            let all_ops: Vec<_> = self.op_archive.values().cloned().collect();
            let pending = ops_after_positions(&fresh, &all_ops).unwrap();
            apply_ops(&fresh, &pending).unwrap();
            assert_balance_cache_matches_realtime(&fresh);
            let fresh_snap = business_snapshot(&fresh);
            prop_assert_eq!(
                &fresh_snap,
                &snaps[0],
                "checkpoint bootstrap + delta replay diverged from converged state"
            );
        }

        Ok(())
    }
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 24,
        max_shrink_iters: 200,
        ..ProptestConfig::default()
    })]

    #[test]
    fn proptest_3dev_convergence_no_resurrection_and_checkpoint_equivalence(
        steps in prop::collection::vec(convergence_step_strategy(), 50..=120)
    ) {
        let mut world = SimWorld::new(false);
        for step in &steps {
            world.step(step)?;
        }
        world.quiesce_and_assert_final()?;
    }

    #[test]
    fn proptest_3dev_parked_op_pins_position_and_truncation(
        steps in prop::collection::vec(step_strategy(), 50..=100)
    ) {
        let mut world = SimWorld::new(true);
        for step in &steps {
            world.step(step)?;
        }
        world.quiesce_and_assert_final()?;
    }
}
